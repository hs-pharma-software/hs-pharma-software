/** MAVIN.pk's own billing of its tenants: settings, invoices, payments,
 * reminders and reports (Super Admin only). Paying an invoice in full renews
 * the tenant's package by the invoice's days, once.
 *
 * The same rules run inside MAVIN for Windows on the Super Admin's own copy
 * when there is no internet (desktop/src/core/adminBilling.ts), and what was
 * done there is applied here again (applyOps). So: relative imports only, and
 * nothing of the server beyond these files. */
import { randomUUID } from "node:crypto";
import { HttpError } from "./httpError";
import {
  MESSAGE_KINDS, PAYMENT_METHODS, addDays, computeTotals, isYmd, parseSettings, planCharge, round2,
  type BillingSettings, type BillingTenant, type InvoiceLine, type PlatformInvoice, type PlatformPayment, type Term,
} from "../lib/platformBilling";

/** The database, on the server or on the computer. */
export interface Sql {
  execute(sql: string, args?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowsAffected: number }>;
  /** All statements in one transaction; rows affected per statement. */
  batch(statements: { sql: string; args?: unknown[] }[]): Promise<number[]>;
}
export interface Caller { userId: string; role: string; platformRole?: string | null }

/** Invoices made without internet are counted apart, so their numbers on
 * MAVIN.pk never push the website's own numbering ahead. */
export const OFFLINE_NO_FROM = 900_000_000;
/** The number an invoice made offline prints with: it never changes. */
export const OFFLINE_NUMBER = /^[^\n]{0,12}OFF[0-9A-F]{2}-\d{3,}$/;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null || v === "" ? null : String(v));
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const iso = (now: Date) => now.toISOString();
/** Today in Pakistan, where MAVIN.pk bills. */
export const billingDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(now);

function superAdmin(caller: Caller) {
  if (caller.role !== "super_admin" || caller.platformRole) throw new HttpError(403, "Only MAVIN.pk (Super Admin) can do this.");
}

// ── Settings ──────────────────────────────────────────────────────────────

async function readSettings(sql: Sql): Promise<BillingSettings> {
  const r = (await sql.execute(`SELECT value FROM platform_settings WHERE key = 'billing'`)).rows[0];
  let raw: unknown = null;
  try { raw = r ? JSON.parse(String(r.value)) : null; } catch { /* unreadable: the defaults */ }
  return parseSettings(raw);
}

export async function getSettings(sql: Sql, caller: Caller) {
  superAdmin(caller);
  return readSettings(sql);
}

export async function saveSettings(sql: Sql, caller: Caller, input: unknown, now = new Date()) {
  superAdmin(caller);
  const s = parseSettings(input);
  await sql.execute(
    `INSERT INTO platform_settings (key, value, updated_at) VALUES ('billing', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [JSON.stringify(s), iso(now)],
  );
  return s;
}

// ── Tenants ───────────────────────────────────────────────────────────────

const TENANTS = `SELECT t.id, t.name, t.owner_name, t.phone, t.email, t.address, t.business_type, t.subscription_plan_id, t.subscription_status,
    t.subscription_expires_at, t.is_active, t.created_at, p.name AS plan_name, p.price, p.duration_days, p.annual_enabled, p.annual_discount_pct
  FROM tenants t LEFT JOIN subscription_plans p ON p.id = t.subscription_plan_id AND p.deleted_at IS NULL
  WHERE t.deleted_at IS NULL`;

function tenantOf(r: Row): BillingTenant {
  return {
    id: String(r.id), name: String(r.name), ownerName: str(r.owner_name), phone: str(r.phone), email: str(r.email), address: str(r.address), businessType: str(r.business_type),
    planId: str(r.subscription_plan_id), planName: str(r.plan_name), planPrice: Number(r.price ?? 0), planDays: Number(r.duration_days ?? 0),
    annualEnabled: Number(r.annual_enabled ?? 1), annualDiscountPct: r.annual_discount_pct == null ? null : Number(r.annual_discount_pct),
    status: String(r.subscription_status ?? ""), expiresAt: str(r.subscription_expires_at), active: Number(r.is_active ?? 1) === 1, createdAt: String(r.created_at ?? ""),
    pending: 0, pendingCount: 0, overdue: 0, remindedAt: null,
  };
}

export async function listTenants(sql: Sql, caller: Caller, now = new Date()): Promise<BillingTenant[]> {
  superAdmin(caller);
  const today = billingDay(now);
  const tenants = (await sql.execute(`${TENANTS} ORDER BY t.name`)).rows.map(tenantOf);
  const due = (await sql.execute(
    `SELECT tenant_id, SUM(total - paid) AS pending, COUNT(*) AS n, SUM(CASE WHEN due_date < ? THEN total - paid ELSE 0 END) AS overdue
     FROM platform_invoices WHERE status = 'pending' GROUP BY tenant_id`, [today],
  )).rows;
  const reminded = (await sql.execute(`SELECT tenant_id, MAX(created_at) AS at FROM platform_reminders GROUP BY tenant_id`)).rows;
  const byDue = new Map(due.map((r) => [String(r.tenant_id), r]));
  const byReminder = new Map(reminded.map((r) => [String(r.tenant_id), String(r.at)]));
  return tenants.map((t) => ({
    ...t,
    pending: round2(Number(byDue.get(t.id)?.pending ?? 0)),
    pendingCount: Number(byDue.get(t.id)?.n ?? 0),
    overdue: round2(Number(byDue.get(t.id)?.overdue ?? 0)),
    remindedAt: byReminder.get(t.id) ?? null,
  }));
}

async function oneTenant(sql: Sql, id: unknown): Promise<BillingTenant> {
  const r = typeof id === "string" && id ? (await sql.execute(`${TENANTS} AND t.id = ?`, [id])).rows[0] : null;
  if (!r) throw new HttpError(404, "Tenant not found.");
  return tenantOf(r);
}

// ── Invoices ──────────────────────────────────────────────────────────────

function invoiceOf(r: Row): PlatformInvoice {
  let lines: InvoiceLine[] = [];
  try { lines = JSON.parse(String(r.lines)) as InvoiceLine[]; } catch { /* shown without lines */ }
  return {
    id: String(r.id), number: String(r.number), tenantId: String(r.tenant_id), tenantName: String(r.tenant_name), tenantOwner: str(r.tenant_owner),
    tenantPhone: str(r.tenant_phone), tenantEmail: str(r.tenant_email), tenantAddress: str(r.tenant_address), issueDate: String(r.issue_date), dueDate: String(r.due_date),
    planName: str(r.plan_name), renewDays: Number(r.renew_days), lines, subtotal: Number(r.subtotal), discount: Number(r.discount), taxPct: Number(r.tax_pct), tax: Number(r.tax),
    total: Number(r.total), paid: Number(r.paid), status: String(r.status) as PlatformInvoice["status"], notes: str(r.notes), renewedTo: str(r.renewed_to),
    paidAt: str(r.paid_at), cancelReason: str(r.cancel_reason), createdAt: String(r.created_at),
  };
}
const paymentOf = (r: Row): PlatformPayment => ({
  id: String(r.id), invoiceId: String(r.invoice_id), tenantId: String(r.tenant_id), amount: Number(r.amount), method: String(r.method),
  reference: str(r.reference), paidOn: String(r.paid_on), note: str(r.note),
});

async function oneInvoice(sql: Sql, id: unknown): Promise<PlatformInvoice> {
  const r = typeof id === "string" && id ? (await sql.execute(`SELECT * FROM platform_invoices WHERE id = ?`, [id])).rows[0] : null;
  if (!r) throw new HttpError(404, "Invoice not found.");
  return invoiceOf(r);
}

export const INVOICE_LIMIT = 500;

export async function listInvoices(sql: Sql, caller: Caller, f: { status?: unknown; q?: unknown }, now = new Date()) {
  superAdmin(caller);
  const where: string[] = [], args: unknown[] = [];
  const status = clean(f.status, 10);
  if (status === "pending" || status === "paid" || status === "cancelled") { where.push("status = ?"); args.push(status); }
  if (status === "overdue") { where.push("status = 'pending' AND due_date < ?"); args.push(billingDay(now)); }
  const q = clean(f.q, 60);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    where.push(`(number LIKE ? ESCAPE '\\' OR tenant_name LIKE ? ESCAPE '\\' OR tenant_owner LIKE ? ESCAPE '\\' OR tenant_phone LIKE ? ESCAPE '\\')`);
    args.push(like, like, like, like);
  }
  const rows = (await sql.execute(
    `SELECT * FROM platform_invoices ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY issue_date DESC, created_at DESC, invoice_no DESC LIMIT ${INVOICE_LIMIT}`, args,
  )).rows.map(invoiceOf);
  const sums = (await sql.execute(
    `SELECT COUNT(*) AS n, COALESCE(SUM(total - paid), 0) AS pending, COALESCE(SUM(CASE WHEN due_date < ? THEN total - paid ELSE 0 END), 0) AS overdue,
       COALESCE(SUM(CASE WHEN due_date < ? THEN 1 ELSE 0 END), 0) AS overdue_n FROM platform_invoices WHERE status = 'pending'`,
    [billingDay(now), billingDay(now)],
  )).rows[0];
  return {
    invoices: rows,
    totals: { pendingCount: Number(sums?.n ?? 0), pending: round2(Number(sums?.pending ?? 0)), overdueCount: Number(sums?.overdue_n ?? 0), overdue: round2(Number(sums?.overdue ?? 0)) },
  };
}

export async function getInvoice(sql: Sql, caller: Caller, id: unknown) {
  superAdmin(caller);
  const invoice = await oneInvoice(sql, id);
  const payments = (await sql.execute(`SELECT * FROM platform_payments WHERE invoice_id = ? ORDER BY created_at`, [invoice.id])).rows.map(paymentOf);
  const tenant = (await sql.execute(`${TENANTS} AND t.id = ?`, [invoice.tenantId])).rows[0];
  return { invoice, payments, settings: await readSettings(sql), tenant: tenant ? tenantOf(tenant) : null };
}

export interface NewInvoice {
  tenantId?: unknown; term?: unknown; lines?: unknown; discount?: unknown; taxPct?: unknown; issueDate?: unknown; dueDate?: unknown; renewDays?: unknown; notes?: unknown;
}

function linesOf(raw: unknown): InvoiceLine[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 20) throw new HttpError(400, "An invoice has 1 to 20 lines.");
  return raw.map((l) => {
    const o = (l ?? {}) as Row;
    const description = clean(o.description, 160), qty = Number(o.qty), rate = Number(o.rate);
    if (!description) throw new HttpError(400, "Every line needs a description.");
    if (!(qty > 0 && qty <= 10_000)) throw new HttpError(400, `Enter a quantity for "${description}".`);
    if (!(rate >= 0 && rate <= 100_000_000)) throw new HttpError(400, `Enter a rate for "${description}".`);
    return { description, qty: round2(qty), rate: round2(rate) };
  });
}

/** `fixed`: the id (and, made offline, the printed number) chosen where the invoice was made. */
export interface Fixed { id?: string; number?: string }

async function makeInvoice(sql: Sql, caller: Caller, s: BillingSettings, input: NewInvoice, now: Date, fixed: Fixed = {}): Promise<PlatformInvoice> {
  const t = await oneTenant(sql, input.tenantId);
  const term: Term = input.term === "year" ? "year" : input.term === "custom" ? "custom" : "plan";
  const charge = term === "custom" ? null : planCharge(t, term);
  if (term !== "custom" && !charge) throw new HttpError(409, term === "year" ? `${t.name}'s plan has no yearly price.` : `${t.name} has no package. Choose "Custom" and enter the amount.`);
  const lines = input.lines === undefined && charge ? [charge.line] : linesOf(input.lines);
  const discount = Number(input.discount ?? 0);
  if (!(discount >= 0)) throw new HttpError(400, "The discount cannot be negative.");
  const totals = computeTotals(lines, discount, input.taxPct === undefined ? s.invoice.taxPct : Number(input.taxPct));
  if (!(totals.total > 0)) throw new HttpError(400, "The invoice total must be more than zero.");
  const today = billingDay(now);
  const issue = isYmd(input.issueDate) ? input.issueDate : today;
  const due = isYmd(input.dueDate) ? input.dueDate : addDays(issue, s.invoice.dueDays);
  if (due < issue) throw new HttpError(400, "The due date is before the invoice date.");
  const renewDays = Math.round(Number(input.renewDays ?? charge?.days ?? 0));
  if (!(renewDays >= 0 && renewDays <= 3660)) throw new HttpError(400, "Renewal days must be between 0 and 3660.");
  const id = fixed.id ?? randomUUID(), at = iso(now);
  const offline = fixed.number && OFFLINE_NUMBER.test(fixed.number) ? fixed.number : null;
  const first = offline ? OFFLINE_NO_FROM : s.invoice.startNo;
  // The number is taken in the same statement, so two invoices never share one.
  await sql.execute(
    `INSERT INTO platform_invoices (id, invoice_no, number, tenant_id, tenant_name, tenant_owner, tenant_phone, tenant_email, tenant_address,
       issue_date, due_date, plan_id, plan_name, renew_days, lines, subtotal, discount, tax_pct, tax, total, paid, status, notes, created_by, created_at, updated_at)
     SELECT ?, n, COALESCE(?, ? || printf('%04d', n)), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'pending', ?, ?, ?, ?
     FROM (SELECT MAX(?, COALESCE(MAX(invoice_no), 0) + 1) AS n FROM platform_invoices WHERE invoice_no ${offline ? ">=" : "<"} ${OFFLINE_NO_FROM})`,
    [id, offline, s.invoice.prefix, t.id, t.name, t.ownerName, t.phone, t.email, t.address, issue, due, term === "custom" ? null : t.planId, term === "custom" ? null : t.planName,
      renewDays, JSON.stringify(lines), totals.subtotal, totals.discount, totals.taxPct, totals.tax, totals.total, clean(input.notes, 500) || null, caller.userId, at, at, first],
  );
  return oneInvoice(sql, id);
}

export async function createInvoice(sql: Sql, caller: Caller, input: NewInvoice, now = new Date(), fixed: Fixed = {}) {
  superAdmin(caller);
  return makeInvoice(sql, caller, await readSettings(sql), input, now, fixed);
}

/** Tenants whose package ends within `withinDays` (or has ended) and who have
 * no unpaid renewal invoice yet, with what each would be charged. */
export async function bulkPreview(sql: Sql, caller: Caller, input: { withinDays?: unknown }, now = new Date()) {
  superAdmin(caller);
  const days = Math.max(0, Math.min(90, Math.round(Number(input.withinDays ?? 15)) || 0));
  const today = billingDay(now), last = addDays(today, days);
  const open = new Set((await sql.execute(`SELECT DISTINCT tenant_id FROM platform_invoices WHERE status = 'pending' AND renew_days > 0`)).rows.map((r) => String(r.tenant_id)));
  const all = await listTenants(sql, caller, now);
  const due = all.filter((t) => t.active && t.expiresAt && t.expiresAt.slice(0, 10) <= last);
  return {
    withinDays: days,
    ready: due.flatMap((t) => {
      const c = planCharge(t, "plan");
      return c && c.line.rate > 0 && !open.has(t.id) ? [{ tenantId: t.id, name: t.name, planName: t.planName!, expiresAt: t.expiresAt!, amount: c.line.rate, days: c.days }] : [];
    }).sort((a, b) => a.expiresAt.localeCompare(b.expiresAt)),
    invoiced: due.filter((t) => open.has(t.id)).length,
    noPrice: due.filter((t) => !open.has(t.id) && !((planCharge(t, "plan")?.line.rate ?? 0) > 0)).map((t) => t.name),
  };
}

export async function bulkCreate(sql: Sql, caller: Caller, input: { tenantIds?: unknown; withinDays?: unknown }, now = new Date()) {
  superAdmin(caller);
  const ids = Array.isArray(input.tenantIds) ? input.tenantIds.filter((x): x is string => typeof x === "string") : [];
  if (!ids.length || ids.length > 100) throw new HttpError(400, "Choose 1 to 100 tenants at a time.");
  // Worked out again: a tenant invoiced meanwhile is not invoiced twice.
  const ready = new Set((await bulkPreview(sql, caller, input, now)).ready.map((r) => r.tenantId));
  const s = await readSettings(sql);
  const made: PlatformInvoice[] = [];
  for (const tenantId of ids) if (ready.has(tenantId)) made.push(await makeInvoice(sql, caller, s, { tenantId, term: "plan" }, now));
  return { created: made.length, skipped: ids.length - made.length };
}

// ── Payments ──────────────────────────────────────────────────────────────

export async function recordPayment(sql: Sql, caller: Caller, id: unknown, input: { amount?: unknown; method?: unknown; reference?: unknown; paidOn?: unknown; note?: unknown }, now = new Date(), fixed: Fixed = {}) {
  superAdmin(caller);
  const inv = await oneInvoice(sql, id);
  if (inv.status !== "pending") throw new HttpError(409, inv.status === "paid" ? "This invoice is already paid." : "This invoice is cancelled.");
  const amount = round2(Number(input.amount));
  const balance = round2(inv.total - inv.paid);
  if (!(amount > 0)) throw new HttpError(400, "Enter the amount received.");
  if (amount > balance + 0.001) throw new HttpError(400, `Only Rs ${balance.toLocaleString("en-PK")} is pending on this invoice.`);
  const method = (PAYMENT_METHODS as readonly string[]).includes(String(input.method)) ? String(input.method) : null;
  if (!method) throw new HttpError(400, "Choose how it was paid.");
  const paidOn = isYmd(input.paidOn) ? input.paidOn : billingDay(now);
  if (paidOn > billingDay(now)) throw new HttpError(400, "The payment date is in the future.");
  const full = amount >= balance - 0.001;
  const payment = fixed.id ?? randomUUID(), at = iso(now);

  const statements: { sql: string; args: unknown[] }[] = [
    // Only while the invoice still has this much pending (a second click adds nothing).
    { sql: `INSERT INTO platform_payments (id, invoice_id, tenant_id, amount, method, reference, paid_on, note, created_by, created_at)
            SELECT ?, id, tenant_id, ?, ?, ?, ?, ?, ?, ? FROM platform_invoices WHERE id = ? AND status = 'pending' AND paid = ?`,
      args: [payment, amount, method, clean(input.reference, 80) || null, paidOn, clean(input.note, 300) || null, caller.userId, at, inv.id, inv.paid] },
    { sql: `UPDATE platform_invoices SET paid = ?, status = ?, paid_at = ?, updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM platform_payments WHERE id = ?)`,
      args: [full ? inv.total : round2(inv.paid + amount), full ? "paid" : "pending", full ? at : null, at, inv.id, payment] },
  ];

  let renewedTo: string | null = null;
  if (full && inv.renewDays > 0) {
    const row = (await sql.execute(`SELECT subscription_expires_at FROM tenants WHERE id = ? AND deleted_at IS NULL`, [inv.tenantId])).rows[0];
    if (row) {
      const before = str(row.subscription_expires_at);
      // From the end of the current package, or from now when it has already ended.
      const from = Math.max(now.getTime(), before ? Date.parse(before) || 0 : 0);
      renewedTo = new Date(from + inv.renewDays * 86_400_000).toISOString();
      statements.push(
        { sql: `UPDATE tenants SET subscription_status = 'active', subscription_expires_at = ?, subscription_started_at = ?,
                  subscription_plan_id = COALESCE((SELECT plan_id FROM platform_invoices WHERE id = ?), subscription_plan_id), updated_at = ?
                WHERE id = ? AND EXISTS (SELECT 1 FROM platform_payments WHERE id = ?)`,
          args: [renewedTo, at, inv.id, at, inv.tenantId, payment] },
        { sql: `UPDATE platform_invoices SET renewed_from = ?, renewed_to = ? WHERE id = ? AND EXISTS (SELECT 1 FROM platform_payments WHERE id = ?)`,
          args: [before, renewedTo, inv.id, payment] },
      );
    }
  }
  const affected = await sql.batch(statements);
  if (!affected[0]) throw new HttpError(409, "This invoice changed meanwhile. Open it again.");
  return { invoice: await oneInvoice(sql, inv.id), renewedTo };
}

/** Takes back the invoice's latest payment (entered by mistake). The package
 * goes back too, unless it was changed again since. */
/** `expected`: the payment meant, when asked from a copy that may be behind. */
export async function reversePayment(sql: Sql, caller: Caller, id: unknown, reason: unknown, now = new Date(), expected?: string) {
  superAdmin(caller);
  const why = clean(reason, 200);
  if (!why) throw new HttpError(400, "Say why the payment is being removed.");
  const inv = await oneInvoice(sql, id);
  const last = (await sql.execute(`SELECT * FROM platform_payments WHERE invoice_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, [inv.id])).rows[0];
  if (!last) throw new HttpError(409, "This invoice has no payment.");
  if (expected && String(last.id) !== expected) throw new HttpError(409, "Another payment was recorded after the one being removed. Open the invoice again.");
  const at = iso(now);
  const saved = (await sql.execute(`SELECT renewed_from, renewed_to FROM platform_invoices WHERE id = ?`, [inv.id])).rows[0];
  const to = str(saved?.renewed_to), from = str(saved?.renewed_from);
  const statements: { sql: string; args: unknown[] }[] = [
    { sql: `DELETE FROM platform_payments WHERE id = ?`, args: [String(last.id)] },
    { sql: `UPDATE platform_invoices SET paid = MAX(0, ROUND(paid - ?, 2)), status = 'pending', paid_at = NULL, renewed_from = NULL, renewed_to = NULL,
              notes = TRIM(COALESCE(notes, '') || char(10) || ?), updated_at = ? WHERE id = ?`,
      args: [Number(last.amount), `Payment of ${Number(last.amount)} removed ${billingDay(now)}: ${why}`, at, inv.id] },
  ];
  let packageRestored = false;
  if (to) {
    const t = (await sql.execute(`SELECT subscription_expires_at FROM tenants WHERE id = ?`, [inv.tenantId])).rows[0];
    if (str(t?.subscription_expires_at) === to) {
      statements.push({ sql: `UPDATE tenants SET subscription_expires_at = ?, updated_at = ? WHERE id = ? AND subscription_expires_at = ?`, args: [from, at, inv.tenantId, to] });
      packageRestored = true;
    }
  }
  await sql.batch(statements);
  return { invoice: await oneInvoice(sql, inv.id), packageRestored, renewed: Boolean(to) };
}

export async function cancelInvoice(sql: Sql, caller: Caller, id: unknown, reason: unknown, now = new Date()) {
  superAdmin(caller);
  const why = clean(reason, 200);
  if (!why) throw new HttpError(400, "Say why the invoice is being cancelled.");
  const inv = await oneInvoice(sql, id);
  const r = await sql.execute(`UPDATE platform_invoices SET status = 'cancelled', cancelled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending' AND paid = 0`, [iso(now), why, iso(now), inv.id]);
  if (!r.rowsAffected) throw new HttpError(409, "Only an invoice with nothing paid can be cancelled. Remove its payments first.");
  return oneInvoice(sql, inv.id);
}

export async function logReminder(sql: Sql, caller: Caller, input: { tenantId?: unknown; invoiceId?: unknown; kind?: unknown }, now = new Date(), fixed: Fixed = {}) {
  superAdmin(caller);
  const t = await oneTenant(sql, input.tenantId);
  const kind = MESSAGE_KINDS.find((k) => k.id === input.kind)?.id;
  if (!kind) throw new HttpError(400, "Unknown message.");
  await sql.execute(`INSERT OR IGNORE INTO platform_reminders (id, tenant_id, invoice_id, kind, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [fixed.id ?? randomUUID(), t.id, clean(input.invoiceId, 60) || null, kind, caller.userId, iso(now)]);
  return { at: iso(now) };
}

// ── Dashboard and reports ─────────────────────────────────────────────────

/** The month `back` months before the day's month, as "2026-11". */
const monthBefore = (day: string, back: number) => {
  const d = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 - back, 1));
  return d.toISOString().slice(0, 7);
};

export async function overview(sql: Sql, caller: Caller, now = new Date()) {
  superAdmin(caller);
  const today = billingDay(now);
  const months = Array.from({ length: 12 }, (_, i) => monthBefore(today, 11 - i));
  const received = (await sql.execute(`SELECT substr(paid_on, 1, 7) AS m, SUM(amount) AS amount FROM platform_payments WHERE paid_on >= ? GROUP BY m`, [`${months[0]}-01`])).rows;
  const by = new Map(received.map((r) => [String(r.m), round2(Number(r.amount))]));
  const { totals } = await listInvoices(sql, caller, { status: "pending" }, now);
  const accounts = (await sql.execute(`SELECT COALESCE(SUM(is_active), 0) AS active, COUNT(*) AS n FROM users WHERE deleted_at IS NULL`)).rows[0];
  const plans = Number((await sql.execute(`SELECT COUNT(*) AS n FROM subscription_plans WHERE deleted_at IS NULL`)).rows[0]?.n ?? 0);
  return {
    today,
    tenants: await listTenants(sql, caller, now),
    totals,
    revenue: months.map((m) => ({ month: m, amount: by.get(m) ?? 0 })),
    accounts: { active: Number(accounts?.active ?? 0), inactive: Number(accounts?.n ?? 0) - Number(accounts?.active ?? 0) },
    plans,
    settings: await readSettings(sql),
  };
}

export async function reports(sql: Sql, caller: Caller, input: { from?: unknown; to?: unknown }, now = new Date()) {
  superAdmin(caller);
  const today = billingDay(now);
  const from = isYmd(input.from) ? input.from : `${today.slice(0, 7)}-01`;
  const to = isYmd(input.to) ? input.to : today;
  if (to < from) throw new HttpError(400, "The end date is before the start date.");
  const payments = (await sql.execute(
    `SELECT p.*, i.number, i.tenant_name, i.plan_name FROM platform_payments p JOIN platform_invoices i ON i.id = p.invoice_id
     WHERE p.paid_on BETWEEN ? AND ? ORDER BY p.paid_on, p.created_at LIMIT 5000`, [from, to],
  )).rows.map((r) => ({ ...paymentOf(r), number: String(r.number), tenantName: String(r.tenant_name), planName: str(r.plan_name) }));
  const issued = (await sql.execute(`SELECT * FROM platform_invoices WHERE issue_date BETWEEN ? AND ? ORDER BY issue_date, invoice_no LIMIT 5000`, [from, to])).rows.map(invoiceOf);
  const pending = (await sql.execute(`SELECT * FROM platform_invoices WHERE status = 'pending' ORDER BY due_date LIMIT 5000`)).rows.map(invoiceOf);
  return { from, to, today, payments, issued, pending, tenants: await listTenants(sql, caller, now) };
}

// ── Without internet (MAVIN for Windows) ──────────────────────────────────

/** One change made on the Super Admin's computer. `id` names what it creates,
 * so applying it twice (a lost answer) changes nothing more. */
export interface BillingOp {
  opId: string;
  /** When it was done there. */
  at: string;
  action: "saveSettings" | "create" | "pay" | "reversePayment" | "cancel" | "reminder";
  /** What the screen sent. */
  input: Record<string, unknown>;
  /** The new invoice's, payment's or reminder's id; for reversePayment, the payment meant. */
  id: string;
  /** An invoice made offline: its printed number. */
  number?: string;
}
export type OpResult = { opId: string; ok: true; result: unknown } | { opId: string; ok: false; status: number; error: string };

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_OPS = 100;

async function applyOne(sql: Sql, caller: Caller, op: BillingOp, now: Date): Promise<unknown> {
  const input = op.input;
  // The time it was done, never later than now.
  const when = Number.isFinite(Date.parse(op.at)) && Date.parse(op.at) < now.getTime() ? new Date(op.at) : now;
  const exists = async (table: "platform_invoices" | "platform_payments", id: string) =>
    Boolean((await sql.execute(`SELECT 1 AS n FROM ${table} WHERE id = ?`, [id])).rows[0]);
  if (op.action === "saveSettings") return saveSettings(sql, caller, input.settings, when);
  if (!ID.test(op.id)) throw new HttpError(400, "This change has no id.");
  switch (op.action) {
    case "create":
      if (await exists("platform_invoices", op.id)) return oneInvoice(sql, op.id);
      return createInvoice(sql, caller, input, when, { id: op.id, number: op.number });
    case "pay": {
      if (await exists("platform_payments", op.id)) {
        const invoice = await oneInvoice(sql, input.id);
        return { invoice, renewedTo: invoice.renewedTo };
      }
      return recordPayment(sql, caller, input.id, input, when, { id: op.id });
    }
    case "reversePayment":
      if (!(await exists("platform_payments", op.id))) return { invoice: await oneInvoice(sql, input.id), renewed: false, packageRestored: false };
      return reversePayment(sql, caller, input.id, input.reason, when, op.id);
    case "cancel": {
      const invoice = await oneInvoice(sql, input.id);
      return invoice.status === "cancelled" ? invoice : cancelInvoice(sql, caller, input.id, input.reason, when);
    }
    case "reminder": return logReminder(sql, caller, input, when, { id: op.id });
    default: throw new HttpError(400, "Unknown change.");
  }
}

/** Applies the changes in the order they were made; each is answered on its own. */
export async function applyOps(sql: Sql, caller: Caller, ops: unknown, now = new Date()): Promise<OpResult[]> {
  superAdmin(caller);
  if (!Array.isArray(ops) || !ops.length || ops.length > MAX_OPS) throw new HttpError(400, `Send 1 to ${MAX_OPS} changes at a time.`);
  const out: OpResult[] = [];
  for (const raw of ops) {
    const o = (raw ?? {}) as Partial<BillingOp>;
    const op = { ...o, opId: String(o.opId ?? ""), id: String(o.id ?? ""), at: String(o.at ?? ""), input: (o.input ?? {}) as Record<string, unknown> } as BillingOp;
    try {
      out.push({ opId: op.opId, ok: true, result: await applyOne(sql, caller, op, now) });
    } catch (e) {
      // A database failure is not an answer: the computer sends the change again.
      if (!(e instanceof HttpError)) throw e;
      out.push({ opId: op.opId, ok: false, status: e.status, error: e.message });
    }
  }
  return out;
}

/** Everything the Super Admin's computer needs to work on its own. */
export async function snapshot(sql: Sql, caller: Caller, now = new Date()) {
  superAdmin(caller);
  const rows = async (q: string) => (await sql.execute(q)).rows;
  const accounts = (await rows(`SELECT COALESCE(SUM(is_active), 0) AS active, COUNT(*) AS n FROM users WHERE deleted_at IS NULL`))[0];
  return {
    at: iso(now),
    settings: await readSettings(sql),
    tenants: await rows(`SELECT id, name, owner_name, phone, email, address, business_type, subscription_plan_id, subscription_status, subscription_started_at, subscription_expires_at, is_active, created_at, updated_at FROM tenants WHERE deleted_at IS NULL`),
    plans: await rows(`SELECT id, name, price, duration_days, annual_enabled, annual_discount_pct FROM subscription_plans WHERE deleted_at IS NULL`),
    invoices: await rows(`SELECT * FROM platform_invoices ORDER BY invoice_no DESC LIMIT 20000`),
    payments: await rows(`SELECT * FROM platform_payments ORDER BY created_at DESC LIMIT 40000`),
    reminders: await rows(`SELECT r.* FROM platform_reminders r WHERE r.created_at = (SELECT MAX(x.created_at) FROM platform_reminders x WHERE x.tenant_id = r.tenant_id)`),
    accounts: { active: Number(accounts?.active ?? 0), total: Number(accounts?.n ?? 0) },
  };
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>;
