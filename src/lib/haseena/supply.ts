/** How fast stock is going and what to order, for businesses that keep stock. */
import { dbSelect } from "../db";
import { requireCurrentTenantId } from "../repo/base";
import { notServiceSql } from "../pra/services";
import { localDate } from "../localDate";
import { familyOf, type Family } from "./family";

export interface Usage {
  id: string;
  name: string;
  detail: string;
  stock: number;
  /** Sold or used in the period looked at (returns taken off). */
  used: number;
  unit: string;
  /** The level set to reorder at, 0 when none is set. */
  reorderLevel: number;
  supplierId: string | null;
  supplierName: string | null;
  supplierPhone: string | null;
  /** Last purchase rate. */
  cost: number;
  packing: number | null;
  uomId: string | null;
}

export interface Suggestion extends Usage {
  /** Days the stock lasts at this speed; null when nothing is going out. */
  daysLeft: number | null;
  order: number;
}

export const WINDOW_DAYS = 30;

const num = (v: unknown) => Number(v ?? 0) || 0;
const str = (v: unknown) => (v == null ? "" : String(v));
const since = (today: string, days: number) => { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() - days); return localDate(d); };

type Raw = Record<string, unknown>;
const usage = (r: Raw): Usage => ({
  id: str(r.id), name: str(r.name), detail: str(r.detail), stock: num(r.stock), used: Math.max(0, num(r.used)), unit: str(r.unit),
  reorderLevel: num(r.reorder_level), supplierId: r.supplier_id ? str(r.supplier_id) : null, supplierName: r.supplier_name ? str(r.supplier_name) : null,
  supplierPhone: r.supplier_phone ? str(r.supplier_phone) : null, cost: num(r.cost), packing: r.packing == null ? null : num(r.packing), uomId: r.uom_id ? str(r.uom_id) : null,
});

/** A shop: what sold, what is on the shelf, and who delivered it last. */
async function retail(t: string, from: string): Promise<Usage[]> {
  const [sold, stock, bought, products] = await Promise.all([
    dbSelect<Raw>(
      `SELECT ii.product_id AS id, SUM((CASE WHEN i.is_return = 0 THEN 1 ELSE -1 END) * (COALESCE(ii.qty, 0) + COALESCE(ii.bonus_qty, 0))) AS used
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
       WHERE i.tenant_id = ? AND ii.tenant_id = ? AND i.deleted_at IS NULL AND ii.deleted_at IS NULL AND COALESCE(i.is_memorized, 0) = 0
         AND COALESCE(i.is_quotation, 0) = 0 AND substr(i.date, 1, 10) > ? GROUP BY ii.product_id`,
      [t, t, from]
    ),
    dbSelect<Raw>(`SELECT product_id AS id, SUM(qty) AS stock FROM product_batches WHERE tenant_id = ? AND deleted_at IS NULL GROUP BY product_id`, [t]),
    dbSelect<Raw>(
      `SELECT pi.product_id AS id, pu.supplier_id, s.name AS supplier_name, s.phone AS supplier_phone, pi.purchase_price AS cost
       FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id LEFT JOIN suppliers s ON s.id = pu.supplier_id AND s.tenant_id = pu.tenant_id
       WHERE pu.tenant_id = ? AND pi.tenant_id = ? AND pu.deleted_at IS NULL AND pi.deleted_at IS NULL AND COALESCE(pu.is_return, 0) = 0
       ORDER BY pu.date, pu.created_at`,
      [t, t]
    ),
    // Products this business sold or has bought: not the whole shared catalogue.
    dbSelect<Raw>(
      `SELECT p.id, p.name, p.company_name AS detail, p.max_stock_qty, p.packing, p.base_unit_id AS uom_id, u.name AS unit
       FROM products p LEFT JOIN uoms u ON u.id = p.base_unit_id
       WHERE p.deleted_at IS NULL AND ${notServiceSql("p")} AND p.id IN (
         SELECT product_id FROM product_batches WHERE tenant_id = ? AND deleted_at IS NULL
         UNION SELECT product_id FROM invoice_items WHERE tenant_id = ? AND deleted_at IS NULL)`,
      [t, t]
    ),
  ]);
  const used = new Map(sold.map((r) => [str(r.id), num(r.used)]));
  const have = new Map(stock.map((r) => [str(r.id), num(r.stock)]));
  const last = new Map(bought.map((r) => [str(r.id), r]));
  return products.map((p) => {
    const id = str(p.id);
    const b = last.get(id);
    // The same line as the dashboard's low-stock list: a fifth of the shelf maximum.
    return usage({ ...p, stock: have.get(id) ?? 0, used: used.get(id) ?? 0, reorder_level: num(p.max_stock_qty) * 0.2, supplier_id: b?.supplier_id, supplier_name: b?.supplier_name, supplier_phone: b?.supplier_phone, cost: b?.cost });
  });
}

async function distributor(t: string, from: string): Promise<Usage[]> {
  return (await dbSelect<Raw>(
    `SELECT p.id, p.name, p.brand AS detail, p.stock, p.unit, p.reorder_level, p.cost, c.id AS supplier_id, c.name AS supplier_name, c.phone AS supplier_phone,
       (SELECT SUM((CASE WHEN d.doc_type = 'sale' THEN 1 ELSE -1 END) * (i.qty + COALESCE(i.bonus_qty, 0))) FROM dist_doc_items i JOIN dist_docs d ON d.id = i.doc_id AND d.tenant_id = i.tenant_id
        WHERE i.tenant_id = p.tenant_id AND i.product_id = p.id AND i.deleted_at IS NULL AND d.deleted_at IS NULL AND d.doc_type IN ('sale', 'sale_return') AND substr(d.date, 1, 10) > ?) AS used
     FROM dist_products p LEFT JOIN dist_companies c ON c.id = p.company_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND COALESCE(p.is_active, 1) = 1`,
    [from, t]
  )).map(usage);
}

async function electric(t: string, from: string): Promise<Usage[]> {
  return (await dbSelect<Raw>(
    `SELECT p.id, p.name, p.brand AS detail, p.stock, p.unit, p.reorder_level, p.cost, s.id AS supplier_id, s.name AS supplier_name, s.phone AS supplier_phone,
       (SELECT SUM((CASE WHEN d.doc_type = 'sale' THEN 1 ELSE -1 END) * COALESCE(i.base_qty, i.qty)) FROM es_doc_items i JOIN es_docs d ON d.id = i.doc_id AND d.tenant_id = i.tenant_id
        WHERE i.tenant_id = p.tenant_id AND i.product_id = p.id AND i.deleted_at IS NULL AND d.deleted_at IS NULL AND d.doc_type IN ('sale', 'sale_return') AND substr(d.date, 1, 10) > ?) AS used
     FROM es_products p LEFT JOIN suppliers s ON s.id = p.supplier_id AND s.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND COALESCE(p.is_active, 1) = 1`,
    [from, t]
  )).map(usage);
}

async function restaurant(t: string, from: string): Promise<Usage[]> {
  return (await dbSelect<Raw>(
    `SELECT g.id, g.name, 'Ingredient' AS detail, g.stock, g.unit, g.reorder_level, g.cost,
       (SELECT -SUM(m.qty) FROM rest_stock_moves m WHERE m.tenant_id = g.tenant_id AND m.ingredient_id = g.id AND m.deleted_at IS NULL
          AND m.reason IN ('sale', 'reversal', 'wastage') AND substr(m.created_at, 1, 10) > ?) AS used
     FROM rest_ingredients g WHERE g.tenant_id = ? AND g.deleted_at IS NULL AND COALESCE(g.is_active, 1) = 1`,
    [from, t]
  )).map(usage);
}

async function hospital(t: string, from: string): Promise<Usage[]> {
  return (await dbSelect<Raw>(
    `SELECT x.store || '|' || x.k AS id, x.name, REPLACE(x.store, '_', ' ') AS detail, x.stock, x.used, '' AS unit, 0 AS reorder_level,
       v.id AS supplier_id, v.name AS supplier_name, v.phone AS supplier_phone, last.unit_cost AS cost
     FROM (
       SELECT store, COALESCE(product_id, LOWER(product_name)) AS k, MAX(product_name) AS name, SUM(qty) AS stock,
              -SUM(CASE WHEN kind = 'issue' AND substr(date, 1, 10) > ? THEN qty ELSE 0 END) AS used
       FROM hospital_store_stock WHERE tenant_id = ? AND deleted_at IS NULL GROUP BY store, k
     ) x
     LEFT JOIN hospital_store_stock last ON last.id = (SELECT r.id FROM hospital_store_stock r WHERE r.tenant_id = ? AND r.store = x.store AND COALESCE(r.product_id, LOWER(r.product_name)) = x.k
        AND r.kind = 'receipt' AND r.deleted_at IS NULL ORDER BY r.date DESC, r.created_at DESC LIMIT 1)
     LEFT JOIN suppliers v ON v.id = last.vendor_id AND v.tenant_id = ?`,
    [from, t, t, t]
  )).map(usage);
}

const LOADERS: Partial<Record<Family, (t: string, from: string) => Promise<Usage[]>>> = { retail, distributor, electric, restaurant, hospital };

export const keepsStock = (typeId: string): boolean => Boolean(LOADERS[familyOf(typeId)]);

export async function stockUsage(typeId: string, today: string = localDate()): Promise<Usage[]> {
  const load = LOADERS[familyOf(typeId)];
  return load ? load(requireCurrentTenantId(), since(today, WINDOW_DAYS)) : [];
}

/** What to order so the stock lasts `coverDays`, at the last month's speed
 * (or up to the reorder level, whichever is more). Soonest to run out first. */
export function suggest(items: Usage[], coverDays: number, windowDays = WINDOW_DAYS): Suggestion[] {
  const out: Suggestion[] = [];
  for (const u of items) {
    const perDay = u.used / windowDays;
    const low = u.reorderLevel > 0 && u.stock <= u.reorderLevel;
    if (perDay <= 0 && !low) continue;
    const target = Math.max(perDay * coverDays, low ? u.reorderLevel * 2 : 0);
    const order = Math.ceil(target - Math.max(0, u.stock) - 1e-9);
    if (order <= 0) continue;
    out.push({ ...u, order, daysLeft: perDay > 0 ? Math.floor(Math.max(0, u.stock) / perDay) : null });
  }
  return out.sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999) || b.used - a.used || a.name.localeCompare(b.name));
}

export const REORDER_PAGE: Partial<Record<Family, string>> = {
  retail: "/purchases/reorder", distributor: "/dist/reorder", electric: "/electric/reorder", restaurant: "/restaurant/reorder", hospital: "/hospital/reorder",
};

/** The order as a message for a supplier. */
export function orderText(business: string, supplier: string | null, lines: { name: string; order: number; unit: string }[]): string {
  return [
    `Order from ${business}${supplier ? ` to ${supplier}` : ""}:`,
    ...lines.map((l, i) => `${i + 1}. ${l.name} — ${l.order}${l.unit ? ` ${l.unit}` : ""}`),
    "Please confirm availability and rates. Thank you.",
  ].join("\n");
}
