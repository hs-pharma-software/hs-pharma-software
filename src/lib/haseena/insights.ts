/** What "Ask Haseena" may look up about the business: read-only figures, and
 * only those the signed-in login can open. The answers go to the AI service, so
 * phone numbers are never included, nor any patient's name. */
import { dbSelect } from "../db";
import { requireCurrentTenantId } from "../repo/base";
import { can } from "../actionPermissions";
import { useAuthStore } from "@/store/authStore";
import { localDate } from "../localDate";
import { familyOf, type Family } from "./family";
import { canOpen, searchRecords } from "./search";
import { maySeePatients, receivables, REMINDER_PAGE } from "./money";
import { keepsStock, REORDER_PAGE, stockUsage, suggest, WINDOW_DAYS } from "./supply";
import { SALES } from "./briefing";

const DENIED = "This login is not allowed to see that.";
const HEALTH: Family[] = ["hospital", "clinic", "lab", "radiology"];
const treatsPatients = () => HEALTH.includes(familyOf(useAuthStore.getState().currentTenant?.businessType));
const n = (v: unknown) => Number(v ?? 0) || 0;
const round = (v: number) => Math.round(v * 100) / 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function period(from: string, to: string, today = localDate()): { from: string; to: string } {
  const a = DATE.test(from) ? from : today;
  const b = DATE.test(to) ? to : today;
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

/** Sales, bills and expenses between two dates; profit for a shop when this login may see purchase rates. */
export async function figures(typeId: string, from: string, to: string): Promise<string> {
  const p = period(from, to);
  const q = SALES[familyOf(typeId)];
  if (!canOpen(q.page)) return DENIED;
  const t = requireCurrentTenantId();
  const [sales] = await dbSelect<{ total: number; bills: number }>(q.sql.replace(/substr\((\w+), 1, 10\) = \?/, "substr($1, 1, 10) BETWEEN ? AND ?"), [t, p.from, p.to]);
  const lines = [`From ${p.from} to ${p.to}: ${q.label} Rs ${round(n(sales?.total))} (${n(sales?.bills)} bills).`];
  if (canOpen("/expenses")) {
    const [e] = await dbSelect<{ total: number }>(`SELECT SUM(amount) AS total FROM expenses WHERE tenant_id = ? AND deleted_at IS NULL AND substr(date, 1, 10) BETWEEN ? AND ?`, [t, p.from, p.to]);
    lines.push(`Expenses recorded: Rs ${round(n(e?.total))}.`);
  }
  if (familyOf(typeId) === "retail" && canOpen("/reports") && can("invoice.purchase_rate")) {
    const [g] = await dbSelect<{ profit: number }>(
      `SELECT SUM((CASE WHEN i.is_return = 0 THEN 1 ELSE -1 END) * (COALESCE(ii.total, ii.qty * ii.sale_price) - COALESCE(ii.qty, 0) * COALESCE(ii.purchase_price, 0))) AS profit
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
       WHERE i.tenant_id = ? AND ii.tenant_id = ? AND i.deleted_at IS NULL AND ii.deleted_at IS NULL AND COALESCE(i.is_memorized, 0) = 0 AND COALESCE(i.is_quotation, 0) = 0
         AND substr(i.date, 1, 10) BETWEEN ? AND ?`,
      [t, t, p.from, p.to]
    );
    lines.push(`Gross profit on the items sold (before bill discounts and expenses): Rs ${round(n(g?.profit))}.`);
  }
  lines.push(`Source: ${familyOf(typeId) === "banquet" ? "booking payments" : "bills"} and expenses saved in MAVIN.pk, ${p.from} to ${p.to}.`);
  return lines.join("\n");
}

/** What sold: name, quantity, amount and (where cost is known and allowed) profit. */
const ITEMS: Partial<Record<Family, string>> = {
  retail: `SELECT p.name, SUM(s.sign * ii.qty) AS qty, SUM(s.sign * COALESCE(ii.total, ii.qty * ii.sale_price)) AS amount, SUM(s.sign * (COALESCE(ii.total, ii.qty * ii.sale_price) - ii.qty * COALESCE(ii.{cost}, 0))) AS profit
    FROM invoice_items ii JOIN (SELECT id, CASE WHEN is_return = 0 THEN 1 ELSE -1 END AS sign FROM invoices WHERE tenant_id = ?1 AND deleted_at IS NULL AND COALESCE(is_memorized, 0) = 0 AND COALESCE(is_quotation, 0) = 0 AND substr(date, 1, 10) BETWEEN ?2 AND ?3) s ON s.id = ii.invoice_id
    JOIN products p ON p.id = ii.product_id WHERE ii.tenant_id = ?4 AND ii.deleted_at IS NULL GROUP BY p.id`,
  distributor: `SELECT i.name, SUM(CASE WHEN d.doc_type = 'sale' THEN i.qty ELSE -i.qty END) AS qty, SUM(CASE WHEN d.doc_type = 'sale' THEN i.line_total ELSE -i.line_total END) AS amount, SUM((CASE WHEN d.doc_type = 'sale' THEN 1 ELSE -1 END) * (i.line_total - COALESCE(i.sales_tax, 0) - COALESCE(i.cost, 0) * (i.qty + COALESCE(i.bonus_qty, 0)))) AS profit
    FROM dist_doc_items i JOIN dist_docs d ON d.id = i.doc_id AND d.tenant_id = i.tenant_id WHERE d.tenant_id = ?1 AND d.deleted_at IS NULL AND d.doc_type IN ('sale', 'sale_return') AND substr(d.date, 1, 10) BETWEEN ?2 AND ?3 AND i.tenant_id = ?4 AND i.deleted_at IS NULL GROUP BY i.name`,
  electric: `SELECT i.name, SUM(CASE WHEN d.doc_type = 'sale' THEN i.qty ELSE -i.qty END) AS qty, SUM(CASE WHEN d.doc_type = 'sale' THEN i.line_total ELSE -i.line_total END) AS amount, SUM((CASE WHEN d.doc_type = 'sale' THEN 1 ELSE -1 END) * (i.line_total - COALESCE(i.tax, 0) - COALESCE(i.cost, 0) * COALESCE(i.base_qty, i.qty))) AS profit
    FROM es_doc_items i JOIN es_docs d ON d.id = i.doc_id AND d.tenant_id = i.tenant_id WHERE d.tenant_id = ?1 AND d.deleted_at IS NULL AND d.doc_type IN ('sale', 'sale_return') AND substr(d.date, 1, 10) BETWEEN ?2 AND ?3 AND i.tenant_id = ?4 AND i.deleted_at IS NULL GROUP BY i.name`,
  restaurant: `SELECT i.name, SUM(i.qty) AS qty, SUM(i.line_total) AS amount, NULL AS profit
    FROM rest_order_items i JOIN rest_orders o ON o.id = i.order_id AND o.tenant_id = i.tenant_id WHERE o.tenant_id = ?1 AND o.deleted_at IS NULL AND o.status <> 'cancelled' AND o.invoice_no IS NOT NULL AND substr(o.invoiced_at, 1, 10) BETWEEN ?2 AND ?3 AND i.tenant_id = ?4 AND i.deleted_at IS NULL AND i.parent_item_id IS NULL GROUP BY i.name`,
  hospital: `SELECT description AS name, SUM(qty) AS qty, SUM(amount) AS amount, NULL AS profit FROM hospital_charges
    WHERE tenant_id = ?1 AND deleted_at IS NULL AND substr(charge_date, 1, 10) BETWEEN ?2 AND ?3 AND tenant_id = ?4 GROUP BY description`,
};

export async function topItems(typeId: string, from: string, to: string, by: string): Promise<string> {
  const family = familyOf(typeId);
  const sql = ITEMS[family];
  if (!sql) return "Item sales are not kept for this kind of business.";
  if (!canOpen(SALES[family].page) || (family === "hospital" && !maySeePatients(family))) return DENIED;
  const money = by === "profit" && can("invoice.purchase_rate") && family !== "restaurant" && family !== "hospital";
  // A shop's cost sits on the bill line: leave it out unless the profit is wanted.
  const query = money ? sql.replace("{cost}", "purchase_price") : sql.replace("COALESCE(ii.{cost}, 0)", "0");
  const order = money ? "profit" : by === "quantity" ? "qty" : "amount";
  const p = period(from, to);
  const t = requireCurrentTenantId();
  const rows = await dbSelect<{ name: string; qty: number; amount: number; profit: number | null }>(
    `SELECT * FROM (${query.replace(/\?[1-4]/g, "?")}) ORDER BY ${order} DESC LIMIT 15`, [t, p.from, p.to, t]);
  if (!rows.length) return `Nothing was sold from ${p.from} to ${p.to}.`;
  const head = by === "profit" && !money ? "Profit is not available to this login or business; ranked by amount.\n" : "";
  return head + `Top items ${p.from} to ${p.to}:\n` + rows.map((r, i) => `${i + 1}. ${r.name}: quantity ${round(n(r.qty))}, amount Rs ${round(n(r.amount))}${money ? `, profit Rs ${round(n(r.profit))}` : ""}`).join("\n")
    + `\nSource: ${family === "hospital" ? "patient charges" : "bill lines"} saved in MAVIN.pk, ${p.from} to ${p.to}.`;
}

export async function moneyOwed(typeId: string): Promise<string> {
  if (!canOpen(REMINDER_PAGE[familyOf(typeId)])) return DENIED;
  const dues = await receivables(typeId, localDate());
  if (!dues.length) return "Nobody owes the business money.";
  const total = dues.reduce((s, d) => s + d.balance, 0);
  const source = `\nSource: unpaid balances saved in MAVIN.pk, as of ${localDate()}.`;
  if (HEALTH.includes(familyOf(typeId))) return `${dues.length} people owe Rs ${round(total)} in total. Patient names are not shared with the assistant: they are listed on the Payment Reminders page.${source}`;
  return `${dues.length} people owe Rs ${round(total)} in total. Largest:\n` + dues.slice(0, 20).map((d) => `- ${d.name}: Rs ${d.balance} (${d.about}${d.since ? `, since ${d.since}` : ""})`).join("\n") + source;
}

export async function stockNeeds(typeId: string, days: string): Promise<string> {
  if (!keepsStock(typeId)) return "This kind of business keeps no stock here.";
  if (!canOpen(REORDER_PAGE[familyOf(typeId)]!)) return DENIED;
  const cover = Math.min(90, Math.max(1, Math.round(n(days)) || 7));
  const need = suggest(await stockUsage(typeId), cover);
  const source = `\nSource: stock now and what went out in the last ${WINDOW_DAYS} days, as of ${localDate()}. Suggested quantities are estimates to check before ordering.`;
  if (!need.length) return `Stock covers the next ${cover} days at the speed of the last ${WINDOW_DAYS} days.${source}`;
  return `${need.length} items need ordering to cover ${cover} days. Soonest to run out:\n` +
    need.slice(0, 20).map((s) => `- ${s.name}: ${s.stock} in stock, ${round(s.used)} went out in ${WINDOW_DAYS} days, order ${s.order}${s.supplierName ? ` from ${s.supplierName}` : ""}`).join("\n") + source;
}

export async function expiringStock(typeId: string, days: string): Promise<string> {
  if (familyOf(typeId) !== "retail") return "Expiry dates are looked up for shops and pharmacies only.";
  if (!canOpen("/stock")) return DENIED;
  const within = Math.min(720, Math.max(0, Math.round(n(days)) || 90));
  const until = new Date();
  until.setDate(until.getDate() + within);
  const rows = await dbSelect<{ name: string; batch_no: string | null; expiry_date: string; qty: number }>(
    `SELECT p.name, b.batch_no, b.expiry_date, b.qty FROM product_batches b JOIN products p ON p.id = b.product_id
     WHERE b.tenant_id = ? AND b.deleted_at IS NULL AND b.qty > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date <> '' AND date(b.expiry_date) <= ? ORDER BY b.expiry_date LIMIT 30`,
    [requireCurrentTenantId(), localDate(until)]);
  const source = `\nSource: batch expiry dates in stock, up to ${localDate(until)}.`;
  if (!rows.length) return `Nothing in stock expires within ${within} days.${source}`;
  return rows.map((r) => `- ${r.name} (batch ${r.batch_no ?? "-"}): ${r.qty} expire ${r.expiry_date.slice(0, 10)}`).join("\n") + source;
}

export async function findRecords(query: string): Promise<string> {
  const found = await searchRecords(query);
  const health = treatsPatients();
  const hits = found.hits.filter((h) => !health || (h.kind !== "patient" && h.kind !== "visit"));
  if (!hits.length && health) return "Patient records are not shared with the assistant. Use the search box (Ctrl+K) instead.";
  if (!hits.length) return `Nothing found for "${query}".`;
  // The second line can carry a phone number: leave those out.
  return hits.slice(0, 20).map((h) => `- [${h.kind}] ${h.title}${health || h.kind === "customer" || h.kind === "supplier" || h.kind === "booking" ? "" : ` · ${h.sub}`}${h.value ? ` · ${h.value}` : ""}${h.note ? ` · ${h.note}` : ""}`).join("\n");
}
