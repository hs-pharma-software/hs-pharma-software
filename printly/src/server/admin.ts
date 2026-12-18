/** Platform staff. They see shops, money and machine health; there is no route to a customer's file. */
import { randomUUID } from "node:crypto";
import { OFFICE_APPS } from "../office.ts";
import { SHOP_TOOLS } from "../shop-tools.ts";
import { checkLogin, requirePlatform } from "./auth.ts";
import type { Session } from "./auth.ts";
import { limits } from "./config.ts";
import type { Db } from "./db.ts";
import { installFont, removeFont, searchCatalogue } from "./fonts.ts";
import { kioskState, newPairingCode } from "./shop.ts";
import { audit, bad, conflict, missing, text, uuid, whole } from "./util.ts";

export async function listShops(db: Db, s: Session) {
  requirePlatform(s, "operations", "finance", "support");
  return db.query(
    `SELECT t.id, t.name, t.approval, t.approval_note, t.billing_cycle, t.created_at, t.premium_at, p.name AS plan,
       b.city, b.address, b.phone, b.slug, u.name AS owner, u.email,
       i.id AS invoice_id, i.number AS invoice_number, i.amount_paisa, i.status AS invoice_status
     FROM tenants t
     JOIN plans p ON p.id=t.plan_id
     JOIN LATERAL (SELECT * FROM branches WHERE tenant_id=t.id ORDER BY created_at LIMIT 1) b ON true
     JOIN LATERAL (SELECT u.* FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=t.id AND m.role='owner' LIMIT 1) u ON true
     LEFT JOIN LATERAL (SELECT * FROM subscription_invoices WHERE tenant_id=t.id ORDER BY created_at DESC LIMIT 1) i ON true
     ORDER BY (t.approval='pending') DESC, t.created_at DESC LIMIT 200`,
  );
}

/** Everything staff need to help one shop. Counts and settings only: no customer files or names. */
export async function getShop(db: Db, s: Session, tenantId: string) {
  requirePlatform(s, "operations", "finance", "support");
  const id = uuid(tenantId, "Shop");
  const [shop] = await db.query(
    `SELECT t.id, t.name, t.approval, t.approval_note, t.plan_id, t.billing_cycle, t.referral_code, t.created_at, t.premium_at, t.shop_code, t.tools_off, t.office_apps, p.name AS plan
     FROM tenants t JOIN plans p ON p.id=t.plan_id WHERE t.id=$1`,
    [id],
  );
  if (!shop) throw missing("That shop");
  const branches = await db.query("SELECT id, name, slug, city, province, address, phone, paused FROM branches WHERE tenant_id=$1 ORDER BY created_at", [id]);
  const people = await db.query(
    "SELECT u.name, u.email, u.phone, m.role, m.active FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1 ORDER BY (m.role='owner') DESC, u.name",
    [id],
  );
  const [subscription] = await db.query("SELECT status, starts_at, ends_at FROM subscriptions WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 1", [id]);
  const invoices = await db.query("SELECT id, number, amount_paisa, status, reference, created_at, paid_at FROM subscription_invoices WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 12", [id]);
  const computers = await db.query(
    `SELECT a.id, a.name, a.version, a.last_seen_at, (a.last_seen_at > now() - make_interval(secs => $2)) AS online
     FROM agents a JOIN branches b ON b.id=a.branch_id WHERE b.tenant_id=$1 AND a.revoked_at IS NULL ORDER BY a.created_at`,
    [id, limits.agentOfflineSeconds],
  );
  const printers = await db.query(
    `SELECT p.id, p.system_name, p.health, p.enabled FROM printers p JOIN branches b ON b.id=p.branch_id
     JOIN agents a ON a.id=p.agent_id WHERE b.tenant_id=$1 AND a.revoked_at IS NULL ORDER BY p.system_name`,
    [id],
  );
  const [orders] = await db.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE o.created_at > now() - interval '30 days')::int AS month
     FROM orders o JOIN branches b ON b.id=o.branch_id WHERE b.tenant_id=$1`,
    [id],
  );
  const checks = branches.length ? (await kioskState(db, branches[0].id)).checks : [];
  return { ...shop, branches, people, subscription: subscription ?? null, invoices, computers, printers, orders, checks };
}

/** A connection code for the shop's computer, made by staff helping the shop set it up. */
export async function createShopPairingCode(db: Db, s: Session, tenantId: string) {
  requirePlatform(s, "operations");
  const id = uuid(tenantId, "Shop");
  const [branch] = await db.query<{ id: string }>("SELECT id FROM branches WHERE tenant_id=$1 ORDER BY created_at LIMIT 1", [id]);
  if (!branch) throw missing("That shop");
  return newPairingCode(db, id, branch.id, s.userId);
}

/** Corrects a shop's details. The QR address stays the same, so printed posters keep working. */
export async function editShop(db: Db, s: Session, tenantId: string, input: any) {
  requirePlatform(s, "operations");
  const id = uuid(tenantId, "Shop");
  const name = text(input?.name, "Shop name", { max: 100 });
  const ownerName = text(input?.ownerName, "Owner name", { max: 100 });
  const email = checkLogin(input?.email);
  const phone = text(input?.phone, "Mobile / WhatsApp number", { max: 20 });
  if (!/^\+?[0-9 -]{10,16}$/.test(phone)) throw bad("Enter a valid mobile number.");
  const city = text(input?.city, "City", { max: 60 });
  const address = text(input?.address, "Address", { max: 300 });
  const planId = text(input?.planId, "Plan", { max: 40 });
  const cycle = input?.billingCycle === "yearly" ? "yearly" : "monthly";

  await db.tx(async (q) => {
    const [tenant] = await q.query("SELECT name, plan_id, billing_cycle FROM tenants WHERE id=$1 FOR UPDATE", [id]);
    if (!tenant) throw missing("That shop");
    const [plan] = await q.query("SELECT * FROM plans WHERE id=$1", [planId]);
    if (!plan) throw bad("Choose a plan from the list.");
    const [owner] = await q.query("SELECT u.id, u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1 AND m.role='owner' LIMIT 1", [id]);
    if (owner) {
      if ((await q.query("SELECT 1 FROM users WHERE email=$1 AND id<>$2", [email, owner.id])).length) throw conflict("Another account already uses this email.", "email_taken");
      await q.query("UPDATE users SET name=$2, email=$3, phone=$4 WHERE id=$1", [owner.id, ownerName, email, phone]);
    }
    await q.query("UPDATE tenants SET name=$2, plan_id=$3, billing_cycle=$4 WHERE id=$1", [id, name, planId, cycle]);
    const [branch] = await q.query("SELECT id, name FROM branches WHERE tenant_id=$1 ORDER BY created_at LIMIT 1", [id]);
    if (branch) {
      // A branch that was given its own name keeps it.
      await q.query("UPDATE branches SET name=$2, city=$3, address=$4, phone=$5 WHERE id=$1", [branch.id, branch.name === tenant.name ? name : branch.name, city, address, phone]);
    }
    // An invoice still waiting for payment follows the new plan. Paid ones are history.
    if (tenant.plan_id !== planId || tenant.billing_cycle !== cycle) {
      const due = await q.query("UPDATE subscription_invoices SET amount_paisa=$2 WHERE tenant_id=$1 AND status='due' RETURNING subscription_id", [
        id, cycle === "yearly" ? plan.yearly_paisa : plan.monthly_paisa,
      ]);
      for (const invoice of due) await q.query("UPDATE subscriptions SET plan_id=$2 WHERE id=$1 AND status='pending_payment'", [invoice.subscription_id, planId]);
    }
    await audit(q, id, s.userId, "shop.edited", id, { name, plan: planId, cycle, emailChanged: !!owner && owner.email !== email });
  });
}

/** Which scan and PDF tools the shop may use. */
export async function setShopTools(db: Db, s: Session, tenantId: string, input: any) {
  requirePlatform(s, "operations");
  const id = uuid(tenantId, "Shop");
  if (!Array.isArray(input?.off)) throw bad("Choose the tools from the list.");
  const off = SHOP_TOOLS.map((t) => t.id).filter((t) => input.off.includes(t));
  const rows = await db.query("UPDATE tenants SET tools_off = ARRAY(SELECT jsonb_array_elements_text($2::jsonb)) WHERE id=$1 RETURNING id", [id, JSON.stringify(off)]);
  if (!rows.length) throw missing("That shop");
  await audit(db, id, s.userId, "shop.tools", id, { off });
}

/** Which Mavin Office apps (Docs, Sheets, Slides) the shop may use. */
export async function setShopOffice(db: Db, s: Session, tenantId: string, input: any) {
  requirePlatform(s, "operations");
  const id = uuid(tenantId, "Shop");
  if (!Array.isArray(input?.apps)) throw bad("Choose the apps from the list.");
  const apps = OFFICE_APPS.map((a) => a.id).filter((a) => input.apps.includes(a));
  const rows = await db.query("UPDATE tenants SET office_apps = ARRAY(SELECT jsonb_array_elements_text($2::jsonb)) WHERE id=$1 RETURNING id", [id, JSON.stringify(apps)]);
  if (!rows.length) throw missing("That shop");
  await audit(db, id, s.userId, "shop.office", id, { apps });
}

/** The font library, for Super Admin: what is kept, and a search of the free fonts that could be added. */
export async function fontSearch(db: Db, s: Session, query: string) {
  requirePlatform(s, "operations");
  const kept = await db.query("SELECT f.id, f.family, f.category, f.scripts, f.licence, f.stands_for, (SELECT count(*)::int FROM font_files x WHERE x.font_id=f.id) AS files FROM fonts f ORDER BY f.family");
  return { kept, ...(query.trim() ? await searchCatalogue(db, query.trim()) : { found: [] }) };
}

export async function fontInstall(db: Db, s: Session, input: any) {
  requirePlatform(s, "operations");
  const id = text(input?.id, "Font", { max: 60 });
  await installFont(db, id);
  await audit(db, null, s.userId, "font.added", id);
}

export async function fontRemove(db: Db, s: Session, id: string) {
  requirePlatform(s, "operations");
  await removeFont(db, text(id, "Font", { max: 60 }));
  await audit(db, null, s.userId, "font.removed", id);
}

export async function decideShop(db: Db, s: Session, tenantId: string, input: any) {
  requirePlatform(s, "operations");
  const decision = input?.decision;
  if (!["approved", "rejected", "suspended"].includes(decision)) throw bad("Choose approve, reject or suspend.");
  const note = text(input?.note, "Note", { max: 300, optional: decision === "approved" });
  const rows = await db.query("UPDATE tenants SET approval=$2, approval_note=$3 WHERE id=$1 RETURNING id", [uuid(tenantId, "Shop"), decision, note || null]);
  if (!rows.length) throw missing("That shop");
  await audit(db, tenantId, s.userId, `shop.${decision}`, tenantId, { note });
}

/** The subscription starts the day its payment is recorded. */
export async function markInvoicePaid(db: Db, s: Session, invoiceId: string, reference: unknown) {
  requirePlatform(s, "finance");
  const ref = text(reference, "Payment reference", { max: 100 });
  await db.tx(async (q) => {
    const [invoice] = await q.query("UPDATE subscription_invoices SET status='paid', paid_at=now(), reference=$2 WHERE id=$1 AND status='due' RETURNING *", [uuid(invoiceId, "Invoice"), ref]);
    if (!invoice) throw conflict("This invoice isn't waiting for payment.");
    const [tenant] = await q.query("SELECT billing_cycle FROM tenants WHERE id=$1", [invoice.tenant_id]);
    await q.query(
      `UPDATE subscriptions SET status='active', starts_at=now(),
         ends_at = now() + CASE WHEN $2 = 'yearly' THEN interval '1 year' ELSE interval '1 month' END WHERE id=$1`,
      [invoice.subscription_id, tenant.billing_cycle],
    );
    await q.query("INSERT INTO ledger_entries (id, book, tenant_id, kind, amount_paisa, source_id) VALUES ($1,'platform_subscription',$2,'subscription',$3,$4)", [
      randomUUID(), invoice.tenant_id, invoice.amount_paisa, invoice.id,
    ]);
    await audit(q, invoice.tenant_id, s.userId, "subscription.paid", invoice.id, { reference: ref });
  });
}

export const publicPlans = (db: Db) => db.query("SELECT id, name, monthly_paisa, yearly_paisa, max_printers, max_branches, max_staff, features FROM plans WHERE active ORDER BY sort");

export async function savePlan(db: Db, s: Session, planId: string, input: any) {
  requirePlatform(s);
  const limit = (v: unknown, label: string) => whole(v, label, -1, 10_000);
  const rows = await db.query("UPDATE plans SET name=$2, monthly_paisa=$3, yearly_paisa=$4, max_printers=$5, max_branches=$6, max_staff=$7 WHERE id=$1 RETURNING id", [
    planId, text(input.name, "Name", { max: 40 }), whole(input.monthlyPaisa, "Monthly price", 0, 100_000_000), whole(input.yearlyPaisa, "Yearly price", 0, 1_000_000_000),
    limit(input.maxPrinters, "Printers"), limit(input.maxBranches, "Branches"), limit(input.maxStaff, "Staff"),
  ]);
  if (!rows.length) throw missing("That plan");
  await audit(db, null, s.userId, "plan.saved", planId);
}

export async function platformHealth(db: Db, s: Session) {
  requirePlatform(s, "operations", "support");
  const agents = await db.query(
    `SELECT a.id, a.name, a.version, a.last_seen_at, b.name AS shop, (a.last_seen_at > now() - make_interval(secs => $1)) AS online
     FROM agents a JOIN branches b ON b.id=a.branch_id WHERE a.revoked_at IS NULL ORDER BY a.last_seen_at DESC NULLS LAST LIMIT 200`,
    [limits.agentOfflineSeconds],
  );
  const [jobs] = await db.query(
    `SELECT count(*) FILTER (WHERE state='needs_attention')::int AS attention, count(*) FILTER (WHERE state='failed')::int AS failed,
            count(*) FILTER (WHERE state='queued' AND created_at < now() - interval '10 minutes')::int AS stuck FROM print_jobs`,
  );
  return { agents, jobs };
}

export async function auditTrail(db: Db, s: Session) {
  requirePlatform(s, "operations", "finance");
  return db.query("SELECT a.id, a.action, a.target, a.created_at, t.name AS shop FROM audit_events a LEFT JOIN tenants t ON t.id=a.tenant_id ORDER BY a.id DESC LIMIT 200");
}
