/** Alerts for the owner: deleted records, large discounts, refunds and day
 * closings, worked out from what is already recorded. */
import { dbSelect } from "../db";
import { requireCurrentTenantId } from "../repo/base";
import { familyOf, type Family } from "./family";

export type AlertKind = "deleted" | "discount" | "refund" | "closing";

export interface Alert {
  /** Stable, so one event is announced once. */
  id: string;
  kind: AlertKind;
  title: string;
  detail: string;
  /** When it happened (ISO date and time). */
  at: string;
  page: string;
}

export interface AlertRules {
  kinds: Record<AlertKind, boolean>;
  /** A discount of at least this percent, or this many rupees, is large. */
  discountPct: number;
  discountRs: number;
}

export const DEFAULT_ALERT_RULES: AlertRules = { kinds: { deleted: true, discount: true, refund: true, closing: true }, discountPct: 15, discountRs: 1000 };

const n = (v: unknown) => Number(v ?? 0) || 0;
const s = (v: unknown) => (v == null ? "" : String(v));
const rs = (v: unknown) => `Rs ${Math.round(n(v)).toLocaleString("en-PK")}`;
type Row = Record<string, unknown>;

interface Query { kind: AlertKind; page: string; sql: string; args: (t: string, since: string, r: AlertRules) => unknown[]; alert: (r: Row) => { title: string; detail: string } }

const DELETED: Query = {
  kind: "deleted", page: "/utilities/delete-history",
  sql: `SELECT id, created_at AS at, delete_from, delete_by, reason FROM delete_history WHERE tenant_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT 30`,
  args: (t, since) => [t, since],
  alert: (r) => ({ title: `${s(r.delete_from) || "A record"} deleted`, detail: [r.delete_by ? `by ${s(r.delete_by)}` : "", s(r.reason)].filter(Boolean).join(" · ") }),
};

const discountText = (r: Row) => ({ title: `Large discount: ${rs(r.discount)}`, detail: `Bill #${s(r.no)} of ${rs(r.total)}` });

/** `amount` and `gross` are expressions on the bill's own columns. */
const discounts = (page: string, table: string, no: string, amount: string, gross: string, where: string): Query => ({
  kind: "discount", page,
  sql: `SELECT id, created_at AS at, ${no} AS no, total, ${amount} AS discount FROM ${table}
        WHERE tenant_id = ? AND deleted_at IS NULL AND created_at > ? AND ${where}
          AND (${amount} >= ? OR (${amount} > 0 AND ${amount} * 100.0 >= ? * ${gross})) ORDER BY created_at DESC LIMIT 20`,
  args: (t, since, r) => [t, since, r.discountRs, r.discountPct],
  alert: discountText,
});

const refunds = (page: string, table: string, no: string, where: string): Query => ({
  kind: "refund", page,
  sql: `SELECT id, created_at AS at, ${no} AS no, total FROM ${table} WHERE tenant_id = ? AND deleted_at IS NULL AND created_at > ? AND ${where} ORDER BY created_at DESC LIMIT 20`,
  args: (t, since) => [t, since],
  alert: (r) => ({ title: `Sale returned: ${rs(Math.abs(n(r.total)))}`, detail: `Return #${s(r.no)}` }),
});

// On a shop's bill the discount is in two parts: a percentage of the total and an amount.
const INVOICE_OFF = "(COALESCE(discount_rs, 0) + COALESCE(total, 0) * COALESCE(discount_pct, 0) / 100.0)";
const invoiceQueries: Query[] = [
  discounts("/invoices", "invoices", "invoice_no", INVOICE_OFF, "COALESCE(total, 0)", "COALESCE(is_return, 0) = 0 AND COALESCE(is_quotation, 0) = 0"),
  refunds("/invoices/returns", "invoices", "invoice_no", "is_return = 1"),
];

const cashClosing: Query = {
  kind: "closing", page: "/hospital/finance/closings",
  sql: `SELECT id, created_at AS at, closing_no, user_name, net_total, counted_cash, difference FROM hospital_cash_closings WHERE tenant_id = ? AND deleted_at IS NULL AND created_at > ? ORDER BY created_at DESC LIMIT 20`,
  args: (t, since) => [t, since],
  alert: (r) => ({ title: `Day closed by ${s(r.user_name)}`, detail: `${s(r.closing_no)} · ${rs(r.net_total)}${n(r.difference) ? ` · cash ${n(r.difference) < 0 ? "short" : "over"} by ${rs(Math.abs(n(r.difference)))}` : ""}` }),
};

const BY_FAMILY: Record<Family, Query[]> = {
  retail: invoiceQueries,
  clinic: invoiceQueries,
  lab: invoiceQueries,
  radiology: [...invoiceQueries, cashClosing],
  hospital: [...invoiceQueries, cashClosing],
  distributor: [
    discounts("/dist/invoices", "dist_docs", "doc_no", "COALESCE(discount, 0)", "COALESCE(gross, 0)", "doc_type = 'sale'"),
    refunds("/dist/invoices", "dist_docs", "doc_no", "doc_type = 'sale_return'"),
  ],
  electric: [
    discounts("/electric/sales", "es_docs", "doc_no", "COALESCE(discount, 0)", "COALESCE(gross, 0)", "doc_type = 'sale'"),
    refunds("/electric/returns", "es_docs", "doc_no", "doc_type = 'sale_return'"),
  ],
  restaurant: [
    discounts("/restaurant/orders", "rest_orders", "order_no", "COALESCE(discount, 0)", "COALESCE(gross, 0)", "status <> 'cancelled' AND refund_of IS NULL"),
    refunds("/restaurant/orders", "rest_orders", "order_no", "refund_of IS NOT NULL"),
  ],
  banquet: [],
};

/** Events after `since` (an ISO date and time), newest first. */
export async function loadAlerts(typeId: string, since: string, rules: AlertRules = DEFAULT_ALERT_RULES): Promise<{ alerts: Alert[]; failed: boolean }> {
  const t = requireCurrentTenantId();
  const queries = [DELETED, ...BY_FAMILY[familyOf(typeId)]].filter((q) => rules.kinds[q.kind]);
  const results = await Promise.allSettled(queries.map(async (q) =>
    (await dbSelect<Row>(q.sql, q.args(t, since, rules))).map((r): Alert => ({ id: `${q.kind}:${s(r.id)}`, kind: q.kind, at: s(r.at), page: q.page, ...q.alert(r) }))));
  return {
    alerts: results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])).sort((a, b) => b.at.localeCompare(a.at)),
    failed: results.some((r) => r.status === "rejected"),
  };
}
