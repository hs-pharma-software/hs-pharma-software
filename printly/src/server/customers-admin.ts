/** Super Admin: customer accounts. Counts, money and contact details only; never a customer's files. */
import { requirePlatform } from "./auth.ts";
import type { Session } from "./auth.ts";
import type { Db } from "./db.ts";
import { balanceOf, normalPhone } from "./wallet.ts";
import { audit, bad, conflict, hashPassword, missing, shortCode, text, uuid } from "./util.ts";

/** A paying customer: a print paid for while signed in, or money really added to the wallet. */
const PAID = `(EXISTS (SELECT 1 FROM orders o WHERE o.customer_id=c.id AND o.pay_state='paid') OR EXISTS (SELECT 1 FROM topups t WHERE t.customer_id=c.id AND t.status='approved'))`;

export async function listCustomers(db: Db, s: Session, search: unknown) {
  requirePlatform(s, "operations", "finance", "support");
  const q = typeof search === "string" ? search.trim().slice(0, 40) : "";
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  return db.query(
    `SELECT c.id, c.public_id, c.name, c.phone, c.created_at, c.suspended_at, c.premium_at, ${PAID} AS paid,
       coalesce((SELECT sum(amount_paisa) FROM wallet_entries w WHERE w.customer_id=c.id),0)::bigint AS balance_paisa
     FROM customers c
     WHERE $1 = '' OR c.name ILIKE $2 OR c.phone LIKE $2 OR c.public_id ILIKE $2
     ORDER BY c.created_at DESC LIMIT 100`,
    [q, like],
  );
}

export async function getCustomer(db: Db, s: Session, customerId: string) {
  requirePlatform(s, "operations", "finance", "support");
  const id = uuid(customerId, "Customer");
  const [c] = await db.query(
    `SELECT c.id, c.public_id, c.name, c.phone, c.created_at, c.suspended_at, c.suspended_note, c.premium_at, ${PAID} AS paid,
       (SELECT name || ' (' || public_id || ')' FROM customers r WHERE r.id=c.referred_by) AS invited_by,
       (SELECT count(*)::int FROM customers r WHERE r.referred_by=c.id) AS invited
     FROM customers c WHERE c.id=$1`,
    [id],
  );
  if (!c) throw missing("That customer");
  const [orders] = await db.query(
    "SELECT count(*)::int AS total, coalesce(sum(total_paisa) FILTER (WHERE pay_state='paid'),0)::bigint AS paid_paisa FROM orders WHERE customer_id=$1",
    [id],
  );
  return {
    ...c,
    balancePaisa: await balanceOf(db, id),
    orders,
    recentOrders: await db.query(
      "SELECT o.created_at, o.total_paisa, o.pay_method, o.pay_state, b.name AS shop FROM orders o JOIN branches b ON b.id=o.branch_id WHERE o.customer_id=$1 ORDER BY o.created_at DESC LIMIT 10",
      [id],
    ),
    topups: await db.query("SELECT created_at, method, amount_paisa, reference, status FROM topups WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 10", [id]),
  };
}

export async function editCustomer(db: Db, s: Session, customerId: string, input: any) {
  requirePlatform(s, "operations");
  const id = uuid(customerId, "Customer");
  const name = text(input?.name, "Name", { max: 80 });
  const phone = normalPhone(input?.phone);
  await db.tx(async (q) => {
    if (!(await q.query("SELECT 1 FROM customers WHERE id=$1 FOR UPDATE", [id])).length) throw missing("That customer");
    if ((await q.query("SELECT 1 FROM customers WHERE phone=$1 AND id<>$2", [phone, id])).length) throw conflict("Another account already uses this number.", "phone_taken");
    await q.query("UPDATE customers SET name=$2, phone=$3 WHERE id=$1", [id, name, phone]);
    await audit(q, null, s.userId, "customer.edited", id);
  });
}

/** Premium customers: the app leaves the PrintLey logo off the prints they make. Only operations staff can change it. */
export async function setPremium(db: Db, s: Session, customerId: string, input: any) {
  requirePlatform(s, "operations");
  const id = uuid(customerId, "Customer");
  const on = input?.premium === true;
  const rows = await db.query("UPDATE customers SET premium_at = CASE WHEN $2 THEN coalesce(premium_at, now()) END WHERE id=$1 RETURNING id", [id, on]);
  if (!rows.length) throw missing("That customer");
  await audit(db, null, s.userId, on ? "customer.premium_on" : "customer.premium_off", id);
}

/** Suspending signs the customer out everywhere and stops new sign-ins. */
export async function decideCustomer(db: Db, s: Session, customerId: string, input: any) {
  requirePlatform(s, "operations");
  const id = uuid(customerId, "Customer");
  const suspend = input?.suspend === true;
  const note = text(input?.note, "Reason", { max: 300, optional: !suspend });
  const rows = await db.query("UPDATE customers SET suspended_at = CASE WHEN $2 THEN now() END, suspended_note = CASE WHEN $2 THEN $3 END WHERE id=$1 RETURNING id", [id, suspend, note || null]);
  if (!rows.length) throw missing("That customer");
  if (suspend) await db.query("DELETE FROM customer_sessions WHERE customer_id=$1", [id]);
  await audit(db, null, s.userId, suspend ? "customer.suspended" : "customer.reactivated", id, { note });
}

/** A temporary password, shown once to the person who asks. The customer changes it in the app. */
export async function resetCustomerPassword(db: Db, s: Session, customerId: string) {
  requirePlatform(s, "operations", "finance", "support");
  const [c] = await db.query("SELECT id, name, public_id FROM customers WHERE id=$1", [uuid(customerId, "Customer")]);
  if (!c) throw missing("That customer");
  const password = shortCode(8);
  await db.query("UPDATE customers SET password_hash=$2 WHERE id=$1", [c.id, await hashPassword(password)]);
  await db.query("DELETE FROM customer_sessions WHERE customer_id=$1", [c.id]);
  await audit(db, null, s.userId, "customer.password_reset", c.id, { customer: c.public_id });
  return { name: c.name, userId: c.public_id, password };
}

/** The same for a shop's owner or staff login. They must choose their own password at the next sign-in. */
export async function resetShopPassword(db: Db, s: Session, tenantId: string, input: any) {
  requirePlatform(s, "operations", "support");
  const tenant = uuid(tenantId, "Shop");
  const email = text(input?.email, "Login", { max: 120 }).toLowerCase();
  const [u] = await db.query(
    "SELECT u.id, u.name, u.email FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.tenant_id=$1 AND lower(u.email)=$2",
    [tenant, email],
  );
  if (!u) throw bad("That login doesn't belong to this shop.");
  const password = shortCode(8);
  await db.tx(async (q) => {
    await q.query("UPDATE users SET password_hash=$2, must_change_password=true WHERE id=$1", [u.id, await hashPassword(password)]);
    await q.query("DELETE FROM sessions WHERE user_id=$1", [u.id]);
    await audit(q, tenant, s.userId, "user.password_reset", u.id, { login: u.email });
  });
  return { name: u.name, login: u.email, password };
}
