import { dbSelect } from "../db";
import { useAuthStore } from "../../store/authStore";
import { sharedCatalogGroupsFor, sharedCatalogWhereClause } from "../catalogAccess";
import { localDate } from "../localDate";
import { nextDay } from "../dayBounds";
import { notServiceSql, splitYearTax, type YearTaxReturn, type YearTaxSale } from "../pra/services";
import { CARRIED_PRODUCTS } from "../carriedProducts";
import { cachedForHours } from "../cachedForHours";
import { maySeePurchases } from "../purchaseAccess";

function currentTenantId(): string | null {
  return useAuthStore.getState().currentTenant?.id ?? null;
}

function currentBusinessType(): string | null {
  return useAuthStore.getState().currentTenant?.businessType ?? null;
}

/** Returns a properly-scoped product WHERE clause + params for the current
 * tenant: includes their own products + only the shared catalog groups they
 * are allowed to see (e.g. general_store tenants only see general_store
 * shared catalog, not the pharma catalog). */
/** Which products this business sees. With `alias`, the columns are those
 * of that table (a query joining batches or units, which also have tenant_id,
 * would otherwise be ambiguous). */
function productScopeClause(tenantId: string, alias?: string) {
  const s = sharedCatalogWhereClause(tenantId, sharedCatalogGroupsFor(currentBusinessType()));
  // "+column": the query's own words choose the index, not this filter.
  return alias ? { ...s, clause: s.clause.replace(/\b(tenant_id|catalog_group)\b/g, `+${alias}.$1`) } : s;
}

export interface LowStockRow {
  id: string;
  name: string;
  avail_qty: number;
  max_stock_qty: number | null;
}

/** Flags products at or below a low-stock threshold: their own
 * `max_stock_qty * 0.2` when set, else a flat fallback of 10 units.
 * Only products the business carries (its own, or ones it has had stock of): a
 * catalogue medicine it never stocked is not "low". */
export async function getLowStockProducts(limit = 8): Promise<LowStockRow[]> {
  const tenantId = currentTenantId() ?? "";
  const { clause, params } = productScopeClause(tenantId, "p");
  return dbSelect<LowStockRow>(
    `
    SELECT * FROM (
      SELECT p.id, p.name,
             COALESCE((SELECT SUM(qty) FROM product_batches WHERE product_id = p.id AND tenant_id = ? AND deleted_at IS NULL), 0) AS avail_qty,
             p.max_stock_qty
      FROM products p
      WHERE p.id IN (${CARRIED_PRODUCTS}) AND p.deleted_at IS NULL AND (${clause}) AND ${notServiceSql("p")}
    )
    WHERE avail_qty <= COALESCE(max_stock_qty * 0.2, 10)
    ORDER BY avail_qty ASC
    LIMIT ?
  `,
    [tenantId, tenantId, tenantId, ...params, limit]
  );
}

export interface ExpiringBatchRow {
  id: string;
  product_name: string;
  batch_no: string | null;
  expiry_date: string;
  qty: number;
}

export async function getExpiringSoonBatches(days = 180, limit = 12): Promise<ExpiringBatchRow[]> {
  // The cutoff on this computer's calendar (the database's date('now') is UTC).
  const until = new Date();
  until.setDate(until.getDate() + days);
  return dbSelect<ExpiringBatchRow>(
    `
    SELECT pb.id, p.name AS product_name, pb.batch_no, pb.expiry_date, pb.qty
    FROM product_batches pb
    JOIN products p ON p.id = pb.product_id AND (p.tenant_id = pb.tenant_id OR p.tenant_id IS NULL)
    WHERE pb.deleted_at IS NULL AND pb.tenant_id = ? AND pb.qty > 0 AND pb.expiry_date IS NOT NULL
      AND date(pb.expiry_date) <= ?
    ORDER BY pb.expiry_date ASC
    LIMIT ?
  `,
    [currentTenantId(), localDate(until), limit]
  );
}

export interface RecentInvoiceRow {
  id: string;
  invoice_no: number | null;
  /** Desktop app: the offline sale's reference (no number until sent). */
  offline_ref: string | null;
  date: string;
  customer_name: string;
  total: number;
  balance: number;
}

export async function getRecentInvoices(limit = 6): Promise<RecentInvoiceRow[]> {
  return dbSelect<RecentInvoiceRow>(
    `
    SELECT i.id, i.invoice_no, i.offline_ref, i.date, COALESCE(c.name, 'Walk-in') AS customer_name, i.total, i.balance
    FROM invoices i
    LEFT JOIN customers c ON c.id = i.customer_id
    WHERE i.deleted_at IS NULL AND i.tenant_id = ? AND i.is_return = 0 AND i.is_memorized = 0 AND i.is_quotation = 0
    ORDER BY i.created_at DESC
    LIMIT ?
  `,
    [currentTenantId(), limit]
  );
}

export interface TopProductRow {
  id: string;
  name: string;
  qty: number;
  sales: number;
}

/** Nets returns out of qty/sales per product. */
export async function getTopSellingProducts(limit = 5): Promise<TopProductRow[]> {
  return dbSelect<TopProductRow>(
    `
    SELECT p.id, p.name,
           SUM(CASE WHEN i.is_return = 0 THEN ii.qty ELSE -ii.qty END) AS qty,
           SUM(CASE WHEN i.is_return = 0 THEN ii.sale_price * ii.qty ELSE -ii.sale_price * ii.qty END) AS sales
    FROM invoice_items ii
    JOIN invoices i ON i.id = ii.invoice_id
    JOIN products p ON p.id = ii.product_id AND (p.tenant_id = ii.tenant_id OR p.tenant_id IS NULL)
    WHERE i.deleted_at IS NULL AND ii.deleted_at IS NULL AND i.tenant_id = ? AND i.is_memorized = 0 AND i.is_quotation = 0
    GROUP BY p.id
    HAVING sales > 0
    ORDER BY sales DESC
    LIMIT ?
  `,
    [currentTenantId(), limit]
  );
}

export interface InventoryUnitRow {
  unit_type: string;
  product_count: number;
  total_qty: number;
}

/** Groups the products the business carries, and their stock, by unit type. */
export async function getInventoryByUnitType(): Promise<InventoryUnitRow[]> {
  const tenantId = currentTenantId() ?? "";
  const { clause, params } = productScopeClause(tenantId, "p");
  return dbSelect<InventoryUnitRow>(
    `
    SELECT
      COALESCE(su.name, u.name, 'Other') AS unit_type,
      COUNT(DISTINCT p.id) AS product_count,
      COALESCE(SUM(pb.qty), 0) AS total_qty
    FROM products p
    LEFT JOIN uoms su ON su.id = p.secondary_unit_id
    LEFT JOIN uoms u  ON u.id  = p.base_unit_id
    LEFT JOIN product_batches pb
           ON pb.product_id = p.id AND pb.tenant_id = ? AND pb.deleted_at IS NULL
    WHERE p.id IN (${CARRIED_PRODUCTS}) AND p.deleted_at IS NULL AND (${clause}) AND ${notServiceSql("p")}
    GROUP BY COALESCE(su.name, u.name, 'Other')
    ORDER BY product_count DESC
    LIMIT 8
  `,
    [tenantId, tenantId, tenantId, ...params]
  );
}

export interface InventoryCategoryRow {
  category: string;
  product_count: number;
  total_qty: number;
}

/** Groups the products the business carries, and their stock, by category. */
export async function getInventoryByCategory(): Promise<InventoryCategoryRow[]> {
  const tenantId = currentTenantId() ?? "";
  const { clause, params } = productScopeClause(tenantId, "p");
  return dbSelect<InventoryCategoryRow>(
    `
    SELECT
      COALESCE(c.name, 'Uncategorized') AS category,
      COUNT(DISTINCT p.id) AS product_count,
      COALESCE(SUM(pb.qty), 0) AS total_qty
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN product_batches pb
           ON pb.product_id = p.id AND pb.tenant_id = ? AND pb.deleted_at IS NULL
    WHERE p.id IN (${CARRIED_PRODUCTS}) AND p.deleted_at IS NULL AND (${clause}) AND ${notServiceSql("p")}
    GROUP BY COALESCE(c.name, 'Uncategorized')
    ORDER BY product_count DESC
    LIMIT 8
  `,
    [tenantId, tenantId, tenantId, ...params]
  );
}

/** Counts products visible to the current tenant: own rows + allowed shared catalog.
 * The catalogue's share is counted once in 12 hours on each computer: counting
 * it reads every one of its products. */
export async function countProducts(): Promise<number> {
  const tenantId = currentTenantId() ?? "";
  const count = async (where: string, params: unknown[]) =>
    Number((await dbSelect<{ n: number }>(`SELECT COUNT(*) as n FROM products WHERE ${where} AND deleted_at IS NULL AND ${notServiceSql()}`, params))[0]?.n ?? 0);
  const own = await count("tenant_id = ?", [tenantId]);
  if (!sharedCatalogGroupsFor(currentBusinessType()).length) return own;
  const { clause, params } = productScopeClause(tenantId);
  const catalogue = await cachedForHours(`catalogueCount.${tenantId}`, 12, () => count(`tenant_id IS NULL AND (${clause})`, params));
  return own + catalogue;
}

/** Contractors with PRA: the sales tax of a calendar year, net of returns.
 * GST = General and Medicine invoices (FBR); PST = PRA invoices. */
export async function getYearTaxTotals(year: number = new Date().getFullYear()): Promise<{ gst: number; pst: number }> {
  const t = currentTenantId();
  const range = [t, t, `${year}-01-01`, `${year + 1}-01-01`];
  const billed = `i.deleted_at IS NULL AND ii.deleted_at IS NULL AND i.tenant_id = ? AND ii.tenant_id = ? AND COALESCE(i.is_memorized, 0) = 0
    AND COALESCE(i.is_quotation, 0) = 0 AND i.date >= ? AND i.date < ?`;
  const [sales, returns] = await Promise.all([
    dbSelect<YearTaxSale>(
      `SELECT i.invoice_type, COALESCE(SUM(ii.tax_rs), 0) AS tax FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
       WHERE ${billed} AND COALESCE(i.is_return, 0) = 0 GROUP BY i.invoice_type`,
      range
    ),
    dbSelect<YearTaxReturn>(
      `SELECT i.invoice_type, ii.qty,
              (SELECT SUM(o.tax_rs) FROM invoice_items o WHERE o.invoice_id = i.original_invoice_id AND o.product_id = ii.product_id AND o.deleted_at IS NULL) AS orig_tax,
              (SELECT SUM(o.qty) FROM invoice_items o WHERE o.invoice_id = i.original_invoice_id AND o.product_id = ii.product_id AND o.deleted_at IS NULL) AS orig_qty
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
       WHERE ${billed} AND COALESCE(i.is_return, 0) = 1`,
      range
    ),
  ]);
  return splitYearTax(sales, returns);
}

export interface TodaySummary {
  sales: number;
  invoiceCount: number;
  expenses: number;
  /** Null for a login without access to purchases: the figure would be wrong without them. */
  cashIn: number | null;
  cashOut: number | null;
}

/** Today's figures. "Today" is the business's own (local) date, as invoices
 * are saved with it; the database's date('now') is UTC and was a day behind
 * in Pakistan until 5 am. Money in = payments taken on today's sales,
 * payments received from customers and cash-register receipts; money out =
 * payments on today's purchases, refunds on returns, payments to suppliers /
 * staff, today's expenses and cash-register payments. */
export async function getTodaySummary(today: string = localDate()): Promise<TodaySummary> {
  const t = currentTenantId();
  const day = `date >= ? AND date < ?`;
  const dayArgs = [today, nextDay(today)];
  const one = async (sql: string, params: unknown[]) => Number((await dbSelect<{ n: number | null }>(sql, params))[0]?.n ?? 0) || 0;
  // A login without purchases is refused those reads: they are not asked, and the cash figures that need them are left out.
  const purchases = maySeePurchases();
  const [salesRows, expenses, register, salePaid, refunds, purchasePaid, purchaseRefunds, received, paidOut] = await Promise.all([
    dbSelect<{ sales: number | null; n: number | null }>(
      `SELECT COALESCE(SUM(CASE WHEN COALESCE(is_return, 0) = 0 THEN COALESCE(total, 0) ELSE -COALESCE(total, 0) END), 0) AS sales,
              COALESCE(SUM(CASE WHEN COALESCE(is_return, 0) = 0 THEN 1 ELSE 0 END), 0) AS n
       FROM invoices
       WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_memorized, 0) = 0 AND COALESCE(is_quotation, 0) = 0 AND ${day}`,
      [t, ...dayArgs]
    ),
    one(`SELECT COALESCE(SUM(amount), 0) AS n FROM expenses WHERE deleted_at IS NULL AND tenant_id = ? AND ${day}`, [t, ...dayArgs]),
    dbSelect<{ cash_in: number | null; cash_out: number | null }>(
      `SELECT COALESCE(SUM(CASE WHEN transaction_type = 'in' THEN amount ELSE 0 END), 0) AS cash_in,
              COALESCE(SUM(CASE WHEN transaction_type = 'out' THEN amount ELSE 0 END), 0) AS cash_out
       FROM cash_register_entries WHERE deleted_at IS NULL AND tenant_id = ? AND ${day}`,
      [t, ...dayArgs]
    ),
    one(`SELECT COALESCE(SUM(paid), 0) AS n FROM invoices WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_return, 0) = 0
         AND COALESCE(is_memorized, 0) = 0 AND COALESCE(is_quotation, 0) = 0 AND ${day}`, [t, ...dayArgs]),
    one(`SELECT COALESCE(SUM(paid), 0) AS n FROM invoices WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_return, 0) = 1
         AND COALESCE(is_quotation, 0) = 0 AND ${day}`, [t, ...dayArgs]),
    purchases ? one(`SELECT COALESCE(SUM(paid_amount), 0) AS n FROM purchases WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_return, 0) = 0 AND ${day}`, [t, ...dayArgs]) : 0,
    purchases ? one(`SELECT COALESCE(SUM(paid_amount), 0) AS n FROM purchases WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_return, 0) = 1 AND ${day}`, [t, ...dayArgs]) : 0,
    one(`SELECT COALESCE(SUM(paid_amount), 0) AS n FROM ledger_adjustments WHERE deleted_at IS NULL AND tenant_id = ? AND party_type = 'customer' AND ${day}`, [t, ...dayArgs]),
    one(`SELECT COALESCE(SUM(paid_amount), 0) AS n FROM ledger_adjustments WHERE deleted_at IS NULL AND tenant_id = ? AND party_type IN ('supplier', 'staff') AND ${day}`, [t, ...dayArgs]),
  ]);
  const cashIn = Number(register[0]?.cash_in ?? 0) + salePaid + purchaseRefunds + received;
  const cashOut = Number(register[0]?.cash_out ?? 0) + refunds + purchasePaid + paidOut + expenses;
  return {
    sales: Number(salesRows[0]?.sales ?? 0),
    invoiceCount: Number(salesRows[0]?.n ?? 0),
    expenses,
    cashIn: purchases ? cashIn : null,
    cashOut: purchases ? cashOut : null,
  };
}