/** Platform staff. They see shops, money and machine health; there is no route to a customer's file. */
import { randomUUID } from "node:crypto";
import { requirePlatform } from "./auth.ts";
import type { Session } from "./auth.ts";
import { limits } from "./config.ts";
import type { Db } from "./db.ts";
import { audit, bad, conflict, missing, text, uuid, whole } from "./util.ts";

export async function listShops(db: Db, s: Session) {
  requirePlatform(s, "operations", "finance", "support");
  return db.query(
    `SELECT t.id, t.name, t.approval, t.approval_note, t.billing_cycle, t.created_at, p.name AS plan,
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
