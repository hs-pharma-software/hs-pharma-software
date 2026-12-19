/** What the MAVIN Business Android app (Flutter, mobile/) reads.
 *
 * - bootstrap: who is signed in, the business, its sections (the same menu the
 *   web shows this login, from config/navFilter.ts), branches and the few
 *   settings the app needs. The app builds its navigation from this; the
 *   server still checks every request on its own.
 * - products: a paged search (name or barcode) with the available quantity
 *   and the latest sale price, the way the Stock page works them out; and one
 *   product with its batches.
 *
 * Product reads go through `run` (runForCaller in production): the same
 * policy check, business and branch scoping and hidden purchase prices as
 * the web. */
import { visibleNavFor } from "../config/navFilter";
import { sharedCatalogGroupsFor, sharedCatalogWhereClause, type SharedCatalogGroup } from "../lib/catalogAccess";
import { businessType } from "../config/businessTypes";
import { CARRIED_PRODUCTS } from "../lib/carriedProducts";
import { nextDay } from "../lib/dayBounds";
import { HttpError } from "./db";
import { allowedModules } from "./appMenu";
import { screens } from "./appScreens";
import { branchContext } from "./branches";
import { callerCan, costHidden, type Caller } from "./sqlPolicy";
import type { Sql } from "./subSupers";
import type { Res, Runner } from "./appDocs";

if (typeof window !== "undefined") throw new Error("src/server is server-only code.");

type Row = Record<string, unknown>;
const rowsOf = (r: Res | undefined): Row[] => (r ? r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]]))) : []);
const num = (v: unknown) => Number(v) || 0;
const strOrNull = (v: unknown) => (v == null || v === "" ? null : String(v));
/** A JSON list of action ids (tenants.denied_actions). Not lib/actionPermissions: that file pulls the page's store (React) into server routes. */
const jsonIds = (v: unknown): string[] => {
  try {
    const x = JSON.parse(String(v ?? "[]"));
    return Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : [];
  } catch {
    return [];
  }
};

/** Sections the app shows as its own screens; every other section opens the web screen inside the app. */
export const NATIVE_SECTIONS = ["dashboard", "invoices", "purchase", "stock", "products"] as const;

export interface AppSection { key: string; label: string; path: string; native: boolean; children: { key: string | null; label: string; path: string }[] }

export interface AppBootstrap {
  user: { id: string; name: string; role: string };
  business: { id: string; name: string; type: string; typeLabel: string; subscriptionStatus: string | null; subscriptionExpiresAt: string | null; logo: string | null };
  /** The web menu this login sees, in order. */
  sections: AppSection[];
  /** Staff: the actions the owner turned off; the business's own (Super Admin) turned-off actions too. */
  deniedActions: string[];
  /** Purchase prices hidden from this login. */
  costHidden: boolean;
  branches: { list: { id: string; name: string; isMain: boolean; status: string }[]; active: string | null; canSwitch: boolean };
  settings: { billoriEnabled: boolean; currency: "PKR" };
  /** Opt-in actions the app offers only when allowed (the server checks again). */
  can: { extraDiscount: boolean };
  /** Website pages of this business type that the app draws itself (/api/app/screen). */
  screens: string[];
}

/** Everything the app needs after sign-in, in one call. */
export async function appBootstrap(sql: Sql, caller: Caller, requestedBranch: string | null): Promise<AppBootstrap> {
  if (!caller.tenantId) throw new HttpError(403, "This login is not attached to a business.");
  const T = caller.tenantId;
  const tenant = (await sql.execute(`SELECT * FROM tenants WHERE id = ?`, [T])).rows[0] as Row | undefined;
  if (!tenant) throw new HttpError(404, "Business not found.");
  const plan = tenant.subscription_plan_id
    ? ((await sql.execute(`SELECT allowed_modules FROM subscription_plans WHERE id = ?`, [tenant.subscription_plan_id])).rows[0] as Row | undefined)
    : undefined;
  const keys = ["print_logo", "billori_enabled", "pra_server_managed"];
  const settings = new Map(
    ((await sql.execute(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => "?").join(", ")})`, keys.map((k) => `${T}::${k}`))).rows as Row[])
      .map((r) => [String(r.key).slice(T.length + 2), String(r.value ?? "")]),
  );
  const user = (await sql.execute(`SELECT display_name, username FROM users WHERE id = ?`, [caller.userId])).rows[0] as Row | undefined;

  const type = businessType(strOrNull(tenant.business_type));
  const nav = visibleNavFor(type.id, allowedModules(tenant, plan), caller.role === "staff" ? caller.permissions ?? null : null, { pra: settings.get("pra_server_managed") === "true", eprocurement: Number(tenant.eprocurement_allowed) === 1 });
  const native = new Set<string>(NATIVE_SECTIONS);
  const sections: AppSection[] = nav.map((n) => ({
    key: n.moduleKey, label: n.label, path: n.href, native: native.has(n.moduleKey),
    children: (n.children ?? []).map((c) => ({ key: c.moduleKey ?? null, label: c.label, path: c.href })),
  }));

  const ctx = await branchContext(sql, caller, requestedBranch).catch((e) => {
    // A business from before branches (no branches table): one branch, nothing to switch.
    if (/no such (table|column)/i.test(String((e as Error)?.message))) return null;
    throw e;
  });
  const logo = settings.get("print_logo") || null;
  return {
    user: { id: caller.userId, name: String(user?.display_name || user?.username || ""), role: caller.role },
    business: {
      id: T, name: String(tenant.name ?? ""), type: type.id, typeLabel: type.label,
      subscriptionStatus: strOrNull(tenant.subscription_status), subscriptionExpiresAt: strOrNull(tenant.subscription_expires_at),
      logo: logo && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(logo) ? logo : null,
    },
    sections,
    deniedActions: [...new Set([...(caller.actions ?? []), ...(caller.tenantDeniedActions ?? []), ...jsonIds(tenant.denied_actions)])],
    costHidden: costHidden(caller),
    branches: ctx
      ? { list: ctx.branches.map((b) => ({ id: b.id, name: b.name, isMain: Boolean(b.isMain), status: String(b.status) })), active: ctx.active, canSwitch: ctx.branches.length > 1 }
      : { list: [], active: null, canSwitch: false },
    // Anything but "false" is on (the same rule as the server's assistant route).
    settings: { billoriEnabled: settings.get("billori_enabled") !== "false", currency: "PKR" },
    can: { extraDiscount: callerCan(caller, "customer.extra_discount") },
    screens: screens.pathsFor(type.id),
  };
}

// ── Products ──────────────────────────────────────────────────────────────

export interface AppProductRow { id: string; name: string; barcode: string | null; qty: number; packing: number; unit: string | null; salePrice: number }
export interface AppProductPage { rows: AppProductRow[]; offset: number; nextOffset: number | null }

export const PRODUCT_PAGE = 50;

/** Latest sale price per product (the Stock page's rule: the newest price-list row). */
const LATEST_PRICE = `SELECT product_id, sale_price, mrp, MAX(created_at) AS at FROM price_list WHERE deleted_at IS NULL AND tenant_id = ? GROUP BY product_id`;

/** Products of the business (its own, and shared catalogue items it holds stock of), by name or barcode, a page at a time. */
export async function listProducts(run: Runner, tenantId: string, q: { search?: string | null; offset?: number; limit?: number }): Promise<AppProductPage> {
  const term = (q.search ?? "").trim().slice(0, 80);
  const limit = Math.min(100, Math.max(1, Math.floor(q.limit ?? PRODUCT_PAGE)));
  const offset = Math.max(0, Math.floor(q.offset ?? 0));
  const like = `%${term}%`;
  const [r] = await run([{
    sql: `SELECT p.id, p.name, p.barcode, COALESCE(p.packing, 1) AS packing, u.name AS unit,
                 COALESCE(SUM(CASE WHEN pb.qty > 0 THEN pb.qty ELSE 0 END), 0) AS qty,
                 COALESCE(pl.sale_price, 0) AS sale_price
          FROM products p
          LEFT JOIN product_batches pb ON pb.product_id = p.id AND pb.tenant_id = ? AND pb.deleted_at IS NULL
          LEFT JOIN uoms u ON u.id = p.base_unit_id
          LEFT JOIN (${LATEST_PRICE}) pl ON pl.product_id = p.id
          WHERE p.id IN (${CARRIED_PRODUCTS}) AND p.deleted_at IS NULL AND (+p.tenant_id = ? OR (+p.tenant_id IS NULL AND pb.id IS NOT NULL))
            AND COALESCE(p.product_classification, '') <> 'pra_service'
            ${term ? "AND (p.name LIKE ? OR p.barcode LIKE ?)" : ""}
          GROUP BY p.id
          ORDER BY p.name COLLATE NOCASE ASC
          LIMIT ? OFFSET ?`,
    args: [tenantId, tenantId, tenantId, tenantId, tenantId, ...(term ? [like, like] : []), limit + 1, offset],
  }], false);
  const rows = rowsOf(r);
  const more = rows.length > limit;
  return {
    rows: rows.slice(0, limit).map((x) => ({
      id: String(x.id), name: String(x.name ?? ""), barcode: strOrNull(x.barcode), qty: num(x.qty), packing: num(x.packing) || 1, unit: strOrNull(x.unit), salePrice: num(x.sale_price),
    })),
    offset,
    nextOffset: more ? offset + limit : null,
  };
}

export interface AppProductDetail {
  id: string; name: string; barcode: string | null; company: string | null; category: string | null;
  packing: number; unit: string | null; salePrice: number; mrp: number; qty: number;
  /** Null when purchase prices are hidden from this login. */
  batches: { id: string; batchNo: string | null; expiry: string | null; qty: number; purchasePrice: number | null }[];
}

export async function productDetail(run: Runner, tenantId: string, id: string): Promise<AppProductDetail> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(400, "Invalid product.");
  const [p, b] = await run([
    {
      sql: `SELECT p.id, p.name, p.barcode, p.company_name, COALESCE(p.packing, 1) AS packing, u.name AS unit, c.name AS category,
                   COALESCE(pl.sale_price, 0) AS sale_price, COALESCE(pl.mrp, 0) AS mrp
            FROM products p
            LEFT JOIN uoms u ON u.id = p.base_unit_id
            LEFT JOIN categories c ON c.id = p.category_id AND (c.tenant_id = ? OR c.tenant_id IS NULL)
            LEFT JOIN (${LATEST_PRICE}) pl ON pl.product_id = p.id
            WHERE p.id = ? AND p.deleted_at IS NULL AND (p.tenant_id = ? OR p.tenant_id IS NULL)`,
      args: [tenantId, tenantId, id, tenantId],
    },
    {
      sql: `SELECT id, batch_no, expiry_date, qty, purchase_price FROM product_batches
            WHERE product_id = ? AND tenant_id = ? AND deleted_at IS NULL AND qty > 0
            ORDER BY COALESCE(expiry_date, '9999-12-31') ASC`,
      args: [id, tenantId],
    },
  ], false);
  const row = rowsOf(p)[0];
  if (!row) throw new HttpError(404, "Product not found.");
  const batches = rowsOf(b);
  return {
    id: String(row.id), name: String(row.name ?? ""), barcode: strOrNull(row.barcode), company: strOrNull(row.company_name), category: strOrNull(row.category),
    packing: num(row.packing) || 1, unit: strOrNull(row.unit), salePrice: num(row.sale_price), mrp: num(row.mrp),
    qty: batches.reduce((t, x) => t + num(x.qty), 0),
    batches: batches.map((x) => ({
      id: String(x.id), batchNo: strOrNull(x.batch_no), expiry: strOrNull(x.expiry_date), qty: num(x.qty),
      // Removed by the server for logins without purchase prices: absent means hidden.
      purchasePrice: "purchase_price" in x ? num(x.purchase_price) : null,
    })),
  };
}

// ── Home (the web Dashboard's figures, lib/repo/dashboard.ts) ────────────

export interface AppDashboard {
  today: string;
  summary: { sales: number; invoiceCount: number; expenses: number; cashIn: number; cashOut: number };
  lowStock: { id: string; name: string; qty: number }[];
  expiring: { id: string; product: string; batchNo: string | null; expiry: string; qty: number }[];
  recentInvoices: { id: string; invoiceNo: number | null; date: string; customer: string; total: number; balance: number }[];
  /** The web Dashboard's second row and footer: what customers owe, what is owed to suppliers, and counts. */
  totals: { receivable: number; payable: number; products: number; customers: number; suppliers: number };
  topSelling: { id: string; name: string; qty: number; sales: number }[];
}

/** Opening balance + unpaid bills - payments received/made (lib/repo/ledger.ts getTotalPartyBalance). */
export const partyBalance = (table: "customers" | "suppliers") => {
  const trade = table === "customers" ? "invoices" : "purchases";
  const fk = table === "customers" ? "customer_id" : "supplier_id";
  const party = table === "customers" ? "customer" : "supplier";
  return `SELECT COALESCE(SUM(COALESCE(p.opening_balance, 0)
            + COALESCE((SELECT SUM(CASE WHEN is_return = 0 THEN balance ELSE -balance END) FROM ${trade} WHERE ${fk} = p.id AND tenant_id = ? AND deleted_at IS NULL${table === "customers" ? " AND is_quotation = 0" : ""}), 0)
            - COALESCE((SELECT SUM(paid_amount) FROM ledger_adjustments WHERE tenant_id = ? AND party_type = '${party}' AND party_id = p.id AND deleted_at IS NULL), 0)), 0) AS n,
          COUNT(*) AS c
          FROM ${table} p WHERE p.deleted_at IS NULL AND p.tenant_id = ?`;
};

/** The shared catalogue's size for a business: counted once an hour on each
 * server, not on every visit to the app's Dashboard (counting reads every product). */
export const catalogueCounts = new Map<string, { at: number; n: number }>();
const CATALOGUE_COUNT_MS = 3_600_000;

/** Today's figures, low stock, batches expiring within 180 days and the latest invoices: the same rules as the web Dashboard. */
export async function appDashboard(run: Runner, caller: Caller, today: string): Promise<AppDashboard> {
  const T = caller.tenantId;
  if (!T) throw new HttpError(403, "This login is not attached to a business.");
  if (caller.role === "staff" && Array.isArray(caller.permissions) && !caller.permissions.includes("dashboard")) {
    throw new HttpError(403, "Your login has no access to the Dashboard. Ask the owner to allow it.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new HttpError(400, "Invalid date.");
  const catalog = sharedCatalogWhereClause(T, sharedCatalogGroupsFor(caller.businessType));
  const until = new Date(`${today}T00:00:00Z`);
  until.setUTCDate(until.getUTCDate() + 180);
  const day = `date >= ? AND date < ?`;
  const dayArgs = [today, nextDay(today)];
  const shared = sharedCatalogGroupsFor(caller.businessType).length > 0;
  const countKey = `${T}:${caller.businessType ?? ""}`;
  const counted = catalogueCounts.get(countKey);
  const fresh = counted && Date.now() - counted.at < CATALOGUE_COUNT_MS ? counted.n : null;
  const service = `COALESCE(product_classification, '') <> 'pra_service'`;
  const res = await run([
    { sql: `SELECT COALESCE(SUM(CASE WHEN COALESCE(is_return, 0) = 0 THEN COALESCE(total, 0) ELSE -COALESCE(total, 0) END), 0) AS sales,
                   COALESCE(SUM(CASE WHEN COALESCE(is_return, 0) = 0 THEN 1 ELSE 0 END), 0) AS n
            FROM invoices WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_memorized, 0) = 0 AND COALESCE(is_quotation, 0) = 0 AND ${day}`, args: [T, ...dayArgs] },
    { sql: `SELECT COALESCE(SUM(amount), 0) AS n FROM expenses WHERE deleted_at IS NULL AND tenant_id = ? AND ${day}`, args: [T, ...dayArgs] },
    { sql: `SELECT COALESCE(SUM(CASE WHEN transaction_type = 'in' THEN amount ELSE 0 END), 0) AS cash_in,
                   COALESCE(SUM(CASE WHEN transaction_type = 'out' THEN amount ELSE 0 END), 0) AS cash_out
            FROM cash_register_entries WHERE deleted_at IS NULL AND tenant_id = ? AND ${day}`, args: [T, ...dayArgs] },
    { sql: `SELECT COALESCE(SUM(paid), 0) AS n FROM invoices WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_return, 0) = 0
            AND COALESCE(is_memorized, 0) = 0 AND COALESCE(is_quotation, 0) = 0 AND ${day}`, args: [T, ...dayArgs] },
    { sql: `SELECT COALESCE(SUM(paid), 0) AS n FROM invoices WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_return, 0) = 1
            AND COALESCE(is_quotation, 0) = 0 AND ${day}`, args: [T, ...dayArgs] },
    { sql: `SELECT COALESCE(SUM(paid_amount), 0) AS n FROM purchases WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_return, 0) = 0 AND ${day}`, args: [T, ...dayArgs] },
    { sql: `SELECT COALESCE(SUM(paid_amount), 0) AS n FROM purchases WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_return, 0) = 1 AND ${day}`, args: [T, ...dayArgs] },
    { sql: `SELECT COALESCE(SUM(paid_amount), 0) AS n FROM ledger_adjustments WHERE deleted_at IS NULL AND tenant_id = ? AND party_type = 'customer' AND ${day}`, args: [T, ...dayArgs] },
    { sql: `SELECT COALESCE(SUM(paid_amount), 0) AS n FROM ledger_adjustments WHERE deleted_at IS NULL AND tenant_id = ? AND party_type IN ('supplier', 'staff') AND ${day}`, args: [T, ...dayArgs] },
    { sql: `SELECT * FROM (
              SELECT p.id, p.name, p.max_stock_qty,
                     COALESCE((SELECT SUM(qty) FROM product_batches WHERE product_id = p.id AND tenant_id = ? AND deleted_at IS NULL), 0) AS avail_qty
              FROM products p
              WHERE p.deleted_at IS NULL AND p.tenant_id = ? AND COALESCE(p.product_classification, '') <> 'pra_service'
            ) WHERE avail_qty <= COALESCE(max_stock_qty * 0.2, 10) ORDER BY avail_qty ASC LIMIT 8`, args: [T, T] },
    { sql: `SELECT pb.id, p.name AS product_name, pb.batch_no, pb.expiry_date, pb.qty
            FROM product_batches pb
            JOIN products p ON p.id = pb.product_id AND (p.tenant_id = pb.tenant_id OR p.tenant_id IS NULL)
            WHERE pb.deleted_at IS NULL AND pb.tenant_id = ? AND pb.qty > 0 AND pb.expiry_date IS NOT NULL AND date(pb.expiry_date) <= ?
            ORDER BY pb.expiry_date ASC LIMIT 12`, args: [T, until.toISOString().slice(0, 10)] },
    { sql: `SELECT i.id, i.invoice_no, i.date, COALESCE(c.name, 'Walk-in') AS customer_name, i.total, i.balance
            FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id
            WHERE i.deleted_at IS NULL AND i.tenant_id = ? AND i.is_return = 0 AND i.is_memorized = 0 AND i.is_quotation = 0
            ORDER BY i.created_at DESC LIMIT 6`, args: [T] },
    { sql: partyBalance("customers"), args: [T, T, T] },
    { sql: partyBalance("suppliers"), args: [T, T, T] },
    // The web's countProducts: the business's own and the shared catalogue its type may use.
    {
      sql: `SELECT (SELECT COUNT(*) FROM products WHERE tenant_id = ? AND deleted_at IS NULL AND ${service}) AS n,
              ${!shared ? "0" : fresh !== null ? "?" : `(SELECT COUNT(*) FROM products WHERE tenant_id IS NULL AND deleted_at IS NULL AND ${catalog.clause} AND ${service})`} AS catalogue`,
      args: [T, ...(!shared ? [] : fresh !== null ? [fresh] : catalog.params)],
    },
    { sql: `SELECT p.id, p.name,
                   SUM(CASE WHEN i.is_return = 0 THEN ii.qty ELSE -ii.qty END) AS qty,
                   SUM(CASE WHEN i.is_return = 0 THEN ii.sale_price * ii.qty ELSE -ii.sale_price * ii.qty END) AS sales
            FROM invoice_items ii
            JOIN invoices i ON i.id = ii.invoice_id
            JOIN products p ON p.id = ii.product_id AND (p.tenant_id = ii.tenant_id OR p.tenant_id IS NULL)
            WHERE i.deleted_at IS NULL AND ii.deleted_at IS NULL AND i.tenant_id = ? AND i.is_memorized = 0 AND i.is_quotation = 0
            GROUP BY p.id HAVING sales > 0 ORDER BY sales DESC LIMIT 5`, args: [T] },
  ], false);
  const n = (i: number, col = "n") => num(rowsOf(res[i])[0]?.[col]);
  if (shared && fresh === null) catalogueCounts.set(countKey, { at: Date.now(), n: n(14, "catalogue") });
  const expenses = n(1);
  return {
    today,
    summary: {
      sales: n(0, "sales"), invoiceCount: n(0), expenses,
      cashIn: n(2, "cash_in") + n(3) + n(6) + n(7),
      cashOut: n(2, "cash_out") + n(4) + n(5) + n(8) + expenses,
    },
    lowStock: rowsOf(res[9]).map((x) => ({ id: String(x.id), name: String(x.name ?? ""), qty: num(x.avail_qty) })),
    expiring: rowsOf(res[10]).map((x) => ({ id: String(x.id), product: String(x.product_name ?? ""), batchNo: strOrNull(x.batch_no), expiry: String(x.expiry_date), qty: num(x.qty) })),
    recentInvoices: rowsOf(res[11]).map((x) => ({ id: String(x.id), invoiceNo: x.invoice_no == null ? null : num(x.invoice_no), date: String(x.date ?? ""), customer: String(x.customer_name), total: num(x.total), balance: num(x.balance) })),
    totals: { receivable: n(12), payable: n(13), products: n(14) + n(14, "catalogue"), customers: n(12, "c"), suppliers: n(13, "c") },
    topSelling: rowsOf(res[15]).map((x) => ({ id: String(x.id), name: String(x.name ?? ""), qty: num(x.qty), sales: num(x.sales) })),
  };
}

// ── Sales (invoice list and one invoice) ─────────────────────────────────

export interface AppInvoiceRow { id: string; invoiceNo: number | null; date: string; customer: string; payable: number; paid: number; balance: number; fbrNo: string | null }
export interface AppInvoicePage { rows: AppInvoiceRow[]; offset: number; nextOffset: number | null }

const invoiceRow = (x: Row): AppInvoiceRow => ({
  id: String(x.id), invoiceNo: x.invoice_no == null ? null : num(x.invoice_no), date: String(x.date ?? ""), customer: String(x.customer_name ?? "Walk-in"),
  payable: num(x.payable), paid: num(x.paid), balance: num(x.balance), fbrNo: strOrNull(x.fbr_invoice_no),
});

/** Sale invoices (no returns, held or quotations), newest first; search by invoice number or customer. */
export async function listInvoices(run: Runner, tenantId: string, q: { search?: string | null; offset?: number; limit?: number; status?: string | null }): Promise<AppInvoicePage> {
  const term = (q.search ?? "").trim().replace(/^#/, "").slice(0, 60);
  const limit = Math.min(100, Math.max(1, Math.floor(q.limit ?? PRODUCT_PAGE)));
  const offset = Math.max(0, Math.floor(q.offset ?? 0));
  const like = `%${term}%`;
  // Up to 6 digits is an invoice number; longer digits (a phone) or words search the customer's name and phone.
  const byNo = /^\d{1,6}$/.test(term);
  const filter = !term ? "" : byNo ? "AND i.invoice_no = ?" : "AND (i.customer_name LIKE ? OR c.name LIKE ? OR c.phone LIKE ?)";
  const due = q.status === "due" ? "AND i.balance > 0.005" : q.status === "paid" ? "AND i.balance <= 0.005" : "";
  const [r] = await run([{
    sql: `SELECT i.id, i.invoice_no, i.date, COALESCE(NULLIF(i.customer_name, ''), c.name, 'Walk-in') AS customer_name,
                 i.payable, i.paid, i.balance, i.fbr_invoice_no
          FROM invoices i
          LEFT JOIN customers c ON c.id = i.customer_id
          WHERE i.deleted_at IS NULL AND i.tenant_id = ? AND COALESCE(i.is_return, 0) = 0 AND COALESCE(i.is_memorized, 0) = 0 AND COALESCE(i.is_quotation, 0) = 0
            ${filter} ${due}
          ORDER BY i.created_at DESC
          LIMIT ? OFFSET ?`,
    args: [tenantId, ...(!term ? [] : byNo ? [Number(term)] : [like, like, like]), limit + 1, offset],
  }], false);
  const rows = rowsOf(r);
  return { rows: rows.slice(0, limit).map(invoiceRow), offset, nextOffset: rows.length > limit ? offset + limit : null };
}

export interface AppInvoiceItem { productId: string | null; product: string; batchNo: string | null; qty: number; packing: number; bonus: number; price: number; discount: number; tax: number; total: number }
export interface AppInvoiceDetail extends AppInvoiceRow { type: string; isReturn: boolean; isDraft: boolean; challanDate: string | null; printWithoutDate: boolean; phone: string | null; salesman: string | null; total: number; discount: number; charges: number; items: AppInvoiceItem[] }

export async function invoiceDetail(run: Runner, tenantId: string, id: string): Promise<AppInvoiceDetail> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(400, "Invalid invoice.");
  const [h, it] = await run([
    {
      sql: `SELECT i.id, i.invoice_no, i.date, COALESCE(NULLIF(i.customer_name, ''), c.name, 'Walk-in') AS customer_name,
                   COALESCE(NULLIF(i.customer_phone, ''), c.phone) AS phone, sm.name AS salesman_name,
                   i.total, i.discount_rs, i.charges, i.payable, i.paid, i.balance, i.fbr_invoice_no,
                   i.invoice_type, i.is_return, i.is_memorized, i.delivery_challan_date, i.print_without_date
            FROM invoices i
            LEFT JOIN customers c ON c.id = i.customer_id
            LEFT JOIN salesmen sm ON sm.id = i.salesman_id
            WHERE i.id = ? AND i.tenant_id = ? AND i.deleted_at IS NULL`,
      args: [id, tenantId],
    },
    {
      sql: `SELECT ii.product_id, ii.batch_no, ii.qty, COALESCE(ii.packing, p.packing, 1) AS packing, ii.bonus_qty, ii.sale_price, ii.discount_rs, ii.tax_rs, ii.total, p.name AS product_name
            FROM invoice_items ii
            LEFT JOIN products p ON p.id = ii.product_id AND (p.tenant_id = ii.tenant_id OR p.tenant_id IS NULL)
            WHERE ii.invoice_id = ? AND ii.tenant_id = ? AND ii.deleted_at IS NULL
            ORDER BY ii.created_at`,
      args: [id, tenantId],
    },
  ], false);
  const x = rowsOf(h)[0];
  if (!x) throw new HttpError(404, "This invoice was not found. It may have been deleted.");
  return {
    ...invoiceRow(x), type: String(x.invoice_type ?? ""), isReturn: num(x.is_return) === 1, isDraft: num(x.is_memorized) === 1,
    challanDate: strOrNull(x.delivery_challan_date), phone: strOrNull(x.phone), salesman: strOrNull(x.salesman_name),
    printWithoutDate: Number(x.print_without_date) === 1,
    total: num(x.total), discount: num(x.discount_rs), charges: num(x.charges),
    items: rowsOf(it).map((i) => ({
      productId: strOrNull(i.product_id), product: String(i.product_name ?? "(deleted product)"), batchNo: strOrNull(i.batch_no), qty: num(i.qty), packing: num(i.packing) || 1,
      bonus: num(i.bonus_qty), price: num(i.sale_price), discount: num(i.discount_rs), tax: num(i.tax_rs), total: num(i.total),
    })),
  };
}

// ── Customers and suppliers (pickers on the invoice and purchase forms) ──

export interface AppParty { id: string; name: string; phone: string | null; detail: string | null; /** Customers: Extra Discount on (the invoice form shows Extra Disc %). */ extraDiscount?: boolean }

export type PartyKind = "customer" | "supplier" | "salesman";

const PROVINCES = ["Punjab", "Sindh", "KPK", "Balochistan", "Federal", "AJK", "Gilgit Baltistan"];

/** A new customer (the web's CustomerFormModal: Client Name, Phone, CNIC/NTN, Address, Province, Area,
 * Opening Balance and type, Credit Limit, Discount %, Extra Discount), supplier (SupplierFormModal: Name,
 * Company Name, CNIC, Phone No, Address, Discount %, Opening Balance, Description) or salesman (Name, Phone).
 * Extra Discount is set only for logins allowed to (`mayExtra`), as the web form. */
export async function createParty(run: Runner, tenantId: string, kind: PartyKind, raw: unknown, mayExtra = false): Promise<AppParty> {
  const b = (raw ?? {}) as Record<string, unknown>;
  const s = (k: string, max = 200) => (typeof b[k] === "string" && (b[k] as string).trim() ? (b[k] as string).trim().slice(0, max) : null);
  const n = (k: string) => {
    const v = Number(b[k] ?? 0);
    if (!Number.isFinite(v)) throw new HttpError(400, `${k} must be a number.`);
    return Math.round(v * 100) / 100;
  };
  const name = s("name", 120);
  const phone = s("phone", 40);
  if (!name) throw new HttpError(400, "Enter the name.");
  if (phone && !/^(\+92|0092|0)3\d{9}$/.test(phone.replace(/[\s-]/g, ""))) throw new HttpError(400, "Mobile number must be like 03XXXXXXXXX or +923XXXXXXXXX.");
  const discount = n("discountPct");
  if (discount < 0 || discount > 100) throw new HttpError(400, "Discount % must be between 0 and 100.");
  const province = s("province", 40);
  if (province && !PROVINCES.includes(province)) throw new HttpError(400, "Choose the province from the list.");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const extra = kind === "customer" && mayExtra && b.extraDiscount === true;
  const stmt =
    kind === "customer"
      ? {
          sql: `INSERT INTO customers (id, tenant_id, name, phone, cnic_ntn, address, province, area, opening_balance, balance_type, credit_limit, discount_pct${extra ? ", extra_discount" : ""}, description, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${extra ? ", 1" : ""}, ?, ?, ?)`,
          args: [id, tenantId, name, phone, s("cnic", 20), s("address", 300), province, s("area", 80), n("openingBalance"), b.balanceType === "payable" ? "payable" : "receivable",
            b.creditLimit == null || b.creditLimit === "" ? null : n("creditLimit"), discount, s("description", 500), now, now],
        }
      : kind === "supplier"
        ? {
            sql: `INSERT INTO suppliers (id, tenant_id, name, company_name, cnic, phone, address, discount_pct, opening_balance, balance_type, description, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'payable', ?, ?, ?)`,
            args: [id, tenantId, name, s("companyName", 120), s("cnic", 20), phone, s("address", 300), discount, n("openingBalance"), s("description", 500), now, now],
          }
        : { sql: `INSERT INTO salesmen (id, tenant_id, name, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, args: [id, tenantId, name, phone, now, now] };
  await run([stmt], true);
  return { id, name, phone, detail: kind === "supplier" ? s("companyName", 120) : null, ...(kind === "customer" ? { extraDiscount: extra } : {}) };
}

/** Customers, suppliers or salesmen of the business by name or phone, at most 30. */
export async function searchParties(run: Runner, tenantId: string, kind: PartyKind, search: string | null): Promise<AppParty[]> {
  const term = (search ?? "").trim().slice(0, 60);
  const like = `%${term}%`;
  const table = kind === "customer" ? "customers" : kind === "supplier" ? "suppliers" : "salesmen";
  const detail = kind === "customer" ? "area" : kind === "supplier" ? "company_name" : "NULL";
  const [r] = await run([{
    sql: `SELECT id, name, phone, ${detail} AS detail${kind === "customer" ? ", extra_discount" : ""} FROM ${table}
          WHERE tenant_id = ? AND deleted_at IS NULL ${term ? "AND (name LIKE ? OR phone LIKE ?)" : ""}
          ORDER BY name COLLATE NOCASE ASC LIMIT 30`,
    args: [tenantId, ...(term ? [like, like] : [])],
  }], false);
  return rowsOf(r).map((x) => ({
    id: String(x.id), name: String(x.name ?? ""), phone: strOrNull(x.phone), detail: strOrNull(x.detail),
    ...(kind === "customer" ? { extraDiscount: num(x.extra_discount) === 1 } : {}),
  }));
}

// ── Add a product from the phone ──

export interface AppProductOptions {
  units: { id: string; name: string }[];
  /** Pharmacies choose where a new product goes; null for every other business. */
  classes: ("pharma" | "general_store")[] | null;
  /** Whether this login may type a purchase price. */
  purchaseRate: boolean;
}

/** The units a new product can use, and (pharmacy family) the catalogue choices. */
export async function productOptions(run: Runner, caller: Caller, tenantId: string): Promise<AppProductOptions> {
  const groups = sharedCatalogGroupsFor(caller.businessType);
  // A shared product's unit must be shared too, or other businesses see it empty.
  const [r] = await run([{
    sql: `SELECT id, name FROM uoms WHERE deleted_at IS NULL AND ${groups.length ? "tenant_id IS NULL" : "tenant_id = ?"} ORDER BY name COLLATE NOCASE ASC LIMIT 200`,
    args: groups.length ? [] : [tenantId],
  }], false);
  return {
    units: rowsOf(r).map((x) => ({ id: String(x.id), name: String(x.name ?? "") })),
    classes: groups.length === 2 ? ["pharma", "general_store"] : null,
    purchaseRate: !costHidden(caller),
  };
}

/**
 * A new product, as the website's Add Product form saves it: the product itself, then (when given) its opening
 * stock as one batch and its sale price in the price list. Pharmacies and general stores add to the shared
 * catalogue (tenant_id empty, catalog_group set); every other business keeps its product private.
 */
export async function createProduct(run: Runner, caller: Caller, tenantId: string, raw: unknown): Promise<AppProductRow> {
  const b = (raw ?? {}) as Record<string, unknown>;
  const s = (k: string, max = 200) => (typeof b[k] === "string" && (b[k] as string).trim() ? (b[k] as string).trim().slice(0, max) : null);
  const n = (k: string) => {
    const v = b[k] == null || b[k] === "" ? 0 : Number(b[k]);
    if (!Number.isFinite(v) || v < 0) throw new HttpError(400, `${k} must be a number, zero or more.`);
    return Math.round(v * 10000) / 10000;
  };
  const name = s("name", 160);
  if (!name) throw new HttpError(400, "Enter the product name.");
  const barcode = s("barcode", 64);
  const packing = n("packing") || 1;
  const salePrice = n("salePrice"), mrp = n("mrp"), qty = n("qty");
  const purchasePrice = costHidden(caller) ? 0 : n("purchasePrice");
  const expiry = s("expiry", 10);
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) throw new HttpError(400, "Expiry must be a date like 2027-12-31.");

  const groups = sharedCatalogGroupsFor(caller.businessType);
  let catalogGroup: SharedCatalogGroup | null = null;
  if (groups.length === 2) {
    catalogGroup = b.classification === "general_store" ? "general_store" : "pharma";
  } else if (groups.length === 1) {
    catalogGroup = groups[0];
  }

  // The unit: one of the business's own (or the shared ones). A business with none gets PCS.
  const opts = await productOptions(run, caller, tenantId);
  let unitId = s("unitId", 64);
  const stmts: { sql: string; args: unknown[] }[] = [];
  const now = new Date().toISOString();
  if (unitId && !opts.units.some((u) => u.id === unitId)) throw new HttpError(400, "Choose the unit from the list.");
  if (!unitId) {
    unitId = opts.units.find((u) => /^(pcs|piece|pieces|unit)$/i.test(u.name.trim()))?.id ?? opts.units[0]?.id ?? null;
  }
  if (!unitId) {
    if (catalogGroup) throw new HttpError(409, "There are no units set up yet. Add one in the web version first.");
    unitId = crypto.randomUUID();
    stmts.push({ sql: `INSERT INTO uoms (id, name, description, tenant_id, created_at, updated_at) VALUES (?, 'PCS', NULL, ?, ?, ?)`, args: [unitId, tenantId, now, now] });
  }

  // The same barcode or the same name is one product, not two.
  const [same] = await run([{
    sql: `SELECT name, barcode FROM products WHERE deleted_at IS NULL AND (tenant_id = ? OR tenant_id IS NULL)
            AND (${barcode ? "barcode = ? OR " : ""}LOWER(TRIM(name)) = LOWER(?)) LIMIT 1`,
    args: [tenantId, ...(barcode ? [barcode] : []), name],
  }], false);
  const dup = rowsOf(same)[0];
  if (dup) {
    throw new HttpError(409, barcode && String(dup.barcode ?? "") === barcode
      ? `This barcode already belongs to "${String(dup.name)}". Search for it in Products.`
      : `A product named "${String(dup.name)}" already exists. Search for it in Products, or add the strength or company to the name.`);
  }

  const id = crypto.randomUUID();
  stmts.push({
    sql: `INSERT INTO products (id, tenant_id, barcode, name, company_name, base_unit_id, packing, catalog_group, product_classification, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, catalogGroup ? null : tenantId, barcode, name, s("company", 120), unitId, packing, catalogGroup, catalogGroup, now, now],
  });
  if (qty > 0) {
    stmts.push({
      sql: `INSERT INTO product_batches (id, product_id, tenant_id, batch_no, expiry_date, qty, location, purchase_price, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL)`,
      args: [crypto.randomUUID(), id, tenantId, s("batchNo", 60), expiry, qty, purchasePrice, now, now],
    });
  }
  if (salePrice > 0 || mrp > 0) {
    stmts.push({
      sql: `INSERT INTO price_list (id, product_id, tenant_id, batch_no, sale_price, wholesale_price, mrp, comment, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, NULL)`,
      args: [crypto.randomUUID(), id, tenantId, s("batchNo", 60), salePrice, mrp, now, now],
    });
  }
  await run(stmts, true);
  const unit = opts.units.find((u) => u.id === unitId)?.name ?? "PCS";
  return { id, name, barcode, qty, packing, unit, salePrice };
}
