/** Today's briefing: the few numbers and warnings each kind of business should
 * see first. Only what the signed-in login may open. */
import { dbSelect } from "../db";
import { requireCurrentTenantId } from "../repo/base";
import { localDate } from "../localDate";
import { familyOf, type Family } from "./family";
import { canOpen } from "./search";
import { receivables, REMINDER_PAGE } from "./money";
import { keepsStock, REORDER_PAGE, stockUsage, suggest } from "./supply";

export interface Tile { id: string; label: string; value: string; sub: string; tone: "good" | "warn" | "bad" | "plain"; page?: string }
export interface Warning { id: string; title: string; items: { name: string; right: string }[]; more: number; page?: string; pageLabel?: string; tone: "warn" | "bad" | "plain" }
export interface Briefing { tiles: Tile[]; warnings: Warning[]; failed: boolean }

const n = (v: unknown) => Number(v ?? 0) || 0;
export const money = (v: number) => `Rs ${Math.round(v).toLocaleString("en-PK")}`;
const addDays = (day: string, days: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + days); return localDate(d); };
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

interface Sales { page: string; label: string; sql: string }

/** A day's sales (returns taken off) per business type. `?` is the tenant, then the day. */
export const SALES: Record<Family, Sales> = {
  retail: invoiceSales("/invoices", "sale"),
  hospital: invoiceSales("/invoices", "billing"),
  clinic: invoiceSales("/invoices", "billing"),
  lab: invoiceSales("/lab/bills", "billing"),
  radiology: invoiceSales("/hospital/radiology", "billing"),
  distributor: { page: "/dist/invoices", label: "sale", sql: `SELECT SUM(CASE WHEN doc_type = 'sale' THEN total ELSE -total END) AS total, SUM(doc_type = 'sale') AS bills FROM dist_docs WHERE tenant_id = ? AND deleted_at IS NULL AND doc_type IN ('sale', 'sale_return') AND substr(date, 1, 10) = ?` },
  electric: { page: "/electric/sales", label: "sale", sql: `SELECT SUM(CASE WHEN doc_type = 'sale' THEN total ELSE -total END) AS total, SUM(doc_type = 'sale') AS bills FROM es_docs WHERE tenant_id = ? AND deleted_at IS NULL AND doc_type IN ('sale', 'sale_return') AND substr(date, 1, 10) = ?` },
  restaurant: { page: "/restaurant/reports", label: "sale", sql: `SELECT SUM(total) AS total, SUM(refund_of IS NULL) AS bills FROM rest_orders WHERE tenant_id = ? AND deleted_at IS NULL AND status <> 'cancelled' AND invoice_no IS NOT NULL AND substr(invoiced_at, 1, 10) = ?` },
  banquet: { page: "/banquet/reports", label: "received", sql: `SELECT SUM(amount) AS total, COUNT(*) AS bills FROM banquet_payments WHERE tenant_id = ? AND deleted_at IS NULL AND substr(date, 1, 10) = ?` },
};

function invoiceSales(page: string, label: string): Sales {
  return { page, label, sql: `SELECT SUM(CASE WHEN COALESCE(is_return, 0) = 0 THEN total ELSE -total END) AS total, SUM(COALESCE(is_return, 0) = 0) AS bills FROM invoices WHERE tenant_id = ? AND deleted_at IS NULL AND COALESCE(is_memorized, 0) = 0 AND COALESCE(is_quotation, 0) = 0 AND substr(date, 1, 10) = ?` };
}

export async function daySales(typeId: string, day: string): Promise<{ total: number; bills: number }> {
  const q = SALES[familyOf(typeId)];
  const [r] = await dbSelect<{ total: number | null; bills: number | null }>(q.sql, [requireCurrentTenantId(), day]);
  return { total: n(r?.total), bills: n(r?.bills) };
}

/** Work waiting today, per business type: [id, label, page, SQL]. `?` tenant, then the day when used twice. */
const WAITING: Partial<Record<Family, { id: string; label: string; sub: string; page: string; sql: string; day?: boolean }[]>> = {
  hospital: [
    { id: "opd", label: "Visits today", sub: "OPD and emergency", page: "/hospital/episodes", day: true, sql: `SELECT COUNT(*) AS n FROM hospital_episodes WHERE tenant_id = ? AND deleted_at IS NULL AND type <> 'ipd' AND status <> 'cancelled' AND substr(date, 1, 10) = ?` },
    { id: "ipd", label: "Admitted now", sub: "inpatients", page: "/hospital/ipd", sql: `SELECT COUNT(*) AS n FROM hospital_episodes WHERE tenant_id = ? AND deleted_at IS NULL AND type = 'ipd' AND status = 'open'` },
  ],
  clinic: [{ id: "appts", label: "Appointments today", sub: "booked", page: "/clinic/appointments", day: true, sql: `SELECT COUNT(*) AS n FROM clinic_appointments WHERE tenant_id = ? AND deleted_at IS NULL AND status NOT IN ('cancelled', 'no_show') AND substr(date, 1, 10) = ?` }],
  lab: [{ id: "tests", label: "Tests waiting", sub: "not yet reported", page: "/lab/samples", sql: `SELECT COUNT(*) AS n FROM clinic_orders WHERE tenant_id = ? AND deleted_at IS NULL AND kind = 'lab' AND status IN ('ordered', 'collected', 'performed')` }],
  radiology: [{ id: "scans", label: "Scans waiting", sub: "not yet reported", page: "/hospital/radiology/reporting", sql: `SELECT COUNT(*) AS n FROM hospital_imaging_orders WHERE tenant_id = ? AND deleted_at IS NULL AND status IN ('pending', 'in_progress', 'performed')` }],
  restaurant: [{ id: "open", label: "Open orders", sub: "not yet billed", page: "/restaurant/orders", sql: `SELECT COUNT(*) AS n FROM rest_orders WHERE tenant_id = ? AND deleted_at IS NULL AND status NOT IN ('cancelled') AND invoice_no IS NULL` }],
  banquet: [{ id: "events", label: "Events this week", sub: "next 7 days", page: "/banquet/calendar", day: true, sql: `SELECT COUNT(*) AS n FROM banquet_bookings WHERE tenant_id = ? AND deleted_at IS NULL AND status <> 'cancelled' AND substr(event_date, 1, 10) BETWEEN ?1 AND ?2` }],
};

async function expiring(t: string, until: string) {
  return dbSelect<{ name: string; expiry: string; qty: number }>(
    `SELECT p.name, b.expiry_date AS expiry, b.qty FROM product_batches b JOIN products p ON p.id = b.product_id
     WHERE b.tenant_id = ? AND b.deleted_at IS NULL AND b.qty > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date <> '' AND date(b.expiry_date) <= ?
     ORDER BY b.expiry_date LIMIT 200`,
    [t, until]
  );
}

export async function loadBriefing(typeId: string, today: string = localDate()): Promise<Briefing> {
  const t = requireCurrentTenantId();
  const family = familyOf(typeId);
  const tiles: Tile[] = [];
  const warnings: Warning[] = [];
  let failed = false;
  const safe = async (work: () => Promise<void>) => { try { await work(); } catch (e) { failed = true; console.error("Briefing", e); } };
  const sales = SALES[family];
  const parts: Promise<void>[] = [];

  if (canOpen(sales.page)) parts.push(safe(async () => {
    const [y, now] = await Promise.all([daySales(typeId, addDays(today, -1)), daySales(typeId, today)]);
    tiles.push(
      { id: "yesterday", label: `Yesterday's ${sales.label}`, value: money(y.total), sub: plural(y.bills, family === "banquet" ? "payment" : "bill"), tone: "plain", page: sales.page },
      { id: "today", label: `Today so far`, value: money(now.total), sub: plural(now.bills, family === "banquet" ? "payment" : "bill"), tone: "good", page: sales.page },
    );
  }));

  for (const w of WAITING[family] ?? []) {
    if (!canOpen(w.page)) continue;
    parts.push(safe(async () => {
      const args = w.sql.includes("?2") ? [t, today, addDays(today, 6)] : w.day ? [t, today] : [t];
      const [r] = await dbSelect<{ n: number }>(w.sql.replace("?1", "?").replace("?2", "?"), args);
      tiles.push({ id: w.id, label: w.label, value: String(n(r?.n)), sub: w.sub, tone: "plain", page: w.page });
    }));
  }

  const duesPage = REMINDER_PAGE[family];
  if (canOpen(duesPage)) parts.push(safe(async () => {
    const dues = await receivables(typeId, today);
    const total = dues.reduce((s, d) => s + d.balance, 0);
    tiles.push({ id: "dues", label: "To collect", value: money(total), sub: plural(dues.length, "person").replace("persons", "people"), tone: total > 0 ? "warn" : "good", page: duesPage });
    if (dues.length) warnings.push({ id: "dues", title: "Largest balances to collect", tone: "plain", page: duesPage, pageLabel: "Send reminders", more: Math.max(0, dues.length - 3), items: dues.slice(0, 3).map((d) => ({ name: d.name, right: money(d.balance) })) });
  }));

  const orderPage = REORDER_PAGE[family];
  if (keepsStock(typeId) && orderPage && canOpen(orderPage)) parts.push(safe(async () => {
    const need = suggest(await stockUsage(typeId, today), 7);
    const urgent = need.filter((s) => s.daysLeft === null || s.daysLeft <= 3 || s.stock <= 0);
    tiles.push({ id: "low", label: "Running out", value: String(urgent.length), sub: "within 3 days", tone: urgent.length ? "bad" : "good", page: orderPage });
    if (urgent.length) warnings.push({ id: "low", title: "Order these first", tone: "bad", page: orderPage, pageLabel: "Smart reorder", more: Math.max(0, urgent.length - 4), items: urgent.slice(0, 4).map((s) => ({ name: s.name, right: s.stock <= 0 ? "out of stock" : `${s.stock} left` })) });
  }));

  if (family === "retail" && canOpen("/stock")) parts.push(safe(async () => {
    const soon = await expiring(t, addDays(today, 90));
    const past = soon.filter((b) => b.expiry.slice(0, 10) < today).length;
    tiles.push({ id: "expiry", label: "Expiring", value: String(soon.length), sub: past ? `${past} already expired` : "within 90 days", tone: past ? "bad" : soon.length ? "warn" : "good", page: "/stock" });
    if (soon.length) warnings.push({ id: "expiry", title: "Expiring soonest", tone: "warn", page: "/stock", pageLabel: "See stock", more: Math.max(0, soon.length - 4), items: soon.slice(0, 4).map((b) => ({ name: b.name, right: `${b.expiry.slice(0, 10)} · ${n(b.qty)}` })) });
  }));

  await Promise.all(parts);
  const order = ["yesterday", "today", "opd", "ipd", "appts", "tests", "scans", "open", "events", "dues", "low", "expiry"];
  const by = (id: string) => order.indexOf(id);
  return { tiles: tiles.sort((a, b) => by(a.id) - by(b.id)), warnings: warnings.sort((a, b) => ["low", "expiry", "dues"].indexOf(a.id) - ["low", "expiry", "dues"].indexOf(b.id)), failed };
}
