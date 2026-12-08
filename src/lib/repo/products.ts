import { dbSelect, dbExecute, type ReadOptions } from "../db";
import { assertOwnedRefs, createTenantRepo, requireCurrentTenantId, LINE_REFS } from "./base";
import { useAuthStore } from "../../store/authStore";
import { sharedCatalogGroupsFor, sharedCatalogWhereClause, type SharedCatalogGroup } from "../catalogAccess";
import { newId, nowIso } from "../id";
import { recordOutbox } from "../sync/outbox";
import { sharedUnitFor } from "./uoms";
import { PRA_SERVICE, notServiceSql } from "../pra/services";
import { cachedForHours } from "../cachedForHours";
import { ANYWHERE_FROM, searchCatalogue, searchWords, startsWith, wordsAnywhere } from "./catalogSearch";
import type { Product, ProductBatch, PriceListEntry } from "../types";

/** Products belong to one tenant (v29; before that the catalog was shared by
 * every tenant). A restaurant, a shop and a pharmacy each only see, search,
 * edit or sell their own. Pharmacy-family tenants also read the shared pharma
 * and general-store catalog (tenant_id IS NULL, catalog_group set). Writes
 * also check that the chosen category, sub category and units belong to this
 * tenant or to the shared catalog. */
const productsBase = createTenantRepo<Product>("products");
const productRefs = (d: Partial<Product>) =>
  assertOwnedRefs([
    ["categories", d.category_id, "Category"],
    ["sub_categories", d.sub_category_id, "Sub category"],
    ["uoms", d.base_unit_id, "Base unit"],
    ["uoms", d.secondary_unit_id, "Secondary unit"],
  ]);
export const productsRepo = {
  ...productsBase,

  /** Returns a product by id: tenant-owned OR shared catalog product for
   * pharmacy-family tenants. */
  async get(id: string): Promise<Product | null> {
    const tenantId = requireCurrentTenantId();
    const sharedGroups = sharedCatalogGroupsFor(currentBusinessType());
    if (sharedGroups.length) {
      const { clause, params } = sharedCatalogWhereClause(tenantId, sharedGroups);
      const rows = await dbSelect<Product>(`SELECT * FROM products WHERE id = ? AND ${clause}`, [id, ...params]);
      return rows[0] ?? null;
    }
    return productsBase.get(id);
  },

  /** Lists tenant-owned products and, for pharmacy-family tenants, shared
   * catalog products (pharma + general_store). */
  async list(opts: { where?: string; params?: unknown[]; orderBy?: string } = {}): Promise<Product[]> {
    const tenantId = requireCurrentTenantId();
    const sharedGroups = sharedCatalogGroupsFor(currentBusinessType());
    const { where = "", params = [], orderBy = "created_at DESC" } = opts;
    if (sharedGroups.length) {
      const { clause: tenantClause, params: tenantParams } = sharedCatalogWhereClause(tenantId, sharedGroups);
      const extraWhere = where ? `AND ${where}` : "";
      return dbSelect<Product>(
        `SELECT * FROM products WHERE deleted_at IS NULL AND ${tenantClause} ${extraWhere} ORDER BY ${orderBy}`,
        [...tenantParams, ...params]
      );
    }
    return productsBase.list(opts);
  },

  async create(data: Partial<Product>) {
    await productRefs(data);
    return productsBase.create(data);
  },

  async update(id: string, data: Partial<Product>) {
    await productRefs(data);
    // Allow updating shared catalog products (tenant_id IS NULL + catalog_group set)
    // in addition to the tenant's own products.
    const sharedGroups = sharedCatalogGroupsFor(currentBusinessType());
    if (sharedGroups.length) {
      const tenantId = requireCurrentTenantId();
      const { clause, params } = sharedCatalogWhereClause(tenantId, sharedGroups);
      const existing = (await dbSelect<{ id: string; tenant_id: string | null }>(`SELECT id, tenant_id FROM products WHERE id = ? AND ${clause}`, [id, ...params]))[0];
      if (!existing) throw new Error("Product not found in this business.");
      if (existing.tenant_id === null) return updateSharedProduct(id, data, sharedGroups);
      return productsBase.update(id, data);
    }
    return productsBase.update(id, data);
  },
};

/** Saves an edit to a shared catalog product (tenant_id NULL). The tenant repo
 * cannot: its UPDATE also matches tenant_id = <this tenant>, so the edit was
 * silently lost. Ownership never changes and the row stays in its group. */
async function updateSharedProduct(id: string, data: Partial<Product>, groups: SharedCatalogGroup[]): Promise<Product | null> {
  const patch: Record<string, unknown> = { ...(await withSharedUnits(data)), updated_at: nowIso() };
  delete patch.id;
  delete patch.tenant_id;
  delete patch.created_at;
  if (patch.catalog_group != null && !groups.includes(patch.catalog_group as SharedCatalogGroup)) delete patch.catalog_group;
  const keys = Object.keys(patch);
  await dbExecute(
    `UPDATE products SET ${keys.map((k) => `${k} = ?`).join(", ")}
     WHERE id = ? AND tenant_id IS NULL AND catalog_group IN (${groups.map(() => "?").join(", ")})`,
    [...keys.map((k) => patch[k] ?? null), id, ...groups]
  );
  const full = (await dbSelect<Product>(`SELECT * FROM products WHERE id = ?`, [id]))[0] ?? null;
  if (full) await recordOutbox("products", id, "update", full as unknown as Record<string, unknown>);
  return full;
}

/** The product's units swapped for shared ones of the same name (see sharedUnitFor). */
async function withSharedUnits(data: Partial<Product>): Promise<Partial<Product>> {
  const out = { ...data };
  if ("base_unit_id" in data) out.base_unit_id = (await sharedUnitFor(data.base_unit_id)) as Product["base_unit_id"];
  if ("secondary_unit_id" in data) out.secondary_unit_id = (await sharedUnitFor(data.secondary_unit_id)) as Product["secondary_unit_id"];
  return out;
}

/**
 * Creates a master product in the shared catalog (tenant_id = NULL).
 * Only callable by pharmacy-family tenants. The product becomes visible to
 * all tenants of the same pharmacy family type via the shared catalog.
 * Stock (batches, price list) must still be created per-tenant.
 */
export async function createSharedProduct(data: Partial<Product>): Promise<Product> {
  requireCurrentTenantId();
  if (!data.catalog_group) throw new Error("catalog_group is required for shared products.");
  // Pharmacies add to the pharma and general-store catalogs, general stores to
  // the general-store catalog (it used to refuse general stores, so their
  // products were never saved).
  if (!sharedCatalogGroupsFor(currentBusinessType()).includes(data.catalog_group as SharedCatalogGroup)) {
    throw new Error("This business cannot add products to that shared catalog.");
  }
  // Category / sub_category / unit refs are allowed to be shared or tenant-owned.
  await productRefs(data);
  // Units on a shared product must be shared too, or other businesses see them empty.
  data = await withSharedUnits(data);
  const id = (data.id as string) ?? newId();
  const ts = nowIso();
  // tenant_id = NULL marks this as a shared catalog row (not quarantined
  // because catalog_group is set — that distinguishes them from quarantined rows).
  const record = { ...data, id, tenant_id: null, created_at: ts, updated_at: ts, deleted_at: null } as unknown as Product;
  const keys = Object.keys(record);
  await dbExecute(
    `INSERT INTO products (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
    keys.map((k) => (record as unknown as Record<string, unknown>)[k] ?? null)
  );
  await recordOutbox("products", id, "insert", record as unknown as Record<string, unknown>);
  return record;
}

/** Throws unless every product id belongs to the logged-in tenant OR is in a
 * shared catalog accessible to the tenant's business type. */
export async function assertOwnProducts(ids: (string | null | undefined)[]): Promise<void> {
  await assertOwnedRefs([...new Set(ids.filter(Boolean))].map((id) => ["products", id, "Product"] as [string, string, string]));
}
export const productBatchesRepo = createTenantRepo<ProductBatch>("product_batches", { refs: LINE_REFS });
export const priceListRepo = createTenantRepo<PriceListEntry>("price_list", { refs: LINE_REFS });

function currentTenantId(): string | null {
  return useAuthStore.getState().currentTenant?.id ?? null;
}

function currentBusinessType(): string | null {
  return useAuthStore.getState().currentTenant?.businessType ?? null;
}

export interface ProductListRow {
  id: string;
  barcode: string | null;
  name: string;
  description: string | null;
  company_name: string | null;
  category_name: string | null;
  sub_category_name: string | null;
  base_unit_name: string | null;
  secondary_unit_id: string | null;
  secondary_unit_name: string | null;
  packing: number;
  avail_qty: number;
  sale_price: number | null;
  hs_code: string | null;
  fbr_sale_type: string | null;
  fbr_uom: string | null;
  /** 'pharma' | 'general_store' | null — shared catalog row indicator. */
  catalog_group: string | null;
  /** 'pharma' | 'general_store' | null */
  product_classification: string | null;
}

/** Every product at once, for the CSV export: the screen itself reads one page
 * at a time (listProductsPage). Joins category/UOM names and rolls up available
 * stock + current sale price.
 * `avail_qty`/`sale_price` are scoped to the logged-in tenant's own stock and
 * pricing. Pharmacy-family tenants also see the shared pharma and general-store
 * catalog products (tenant_id IS NULL, catalog_group set). */
export async function listProductsForGrid(): Promise<ProductListRow[]> {
  const tenantId = currentTenantId();
  const sharedGroups = sharedCatalogGroupsFor(currentBusinessType());

  // Category, sub_category and UOM joins: IDs are globally unique UUIDs so
  // joining on ID alone is always correct — tenant/catalog_group conditions
  // would silently drop names when a tenant-specific ref is assigned to a
  // shared catalog product.

  let productWhere: string;
  let productParams: (string | null)[];
  if (sharedGroups.length) {
    const placeholders = sharedGroups.map(() => "?").join(", ");
    productWhere = `p.deleted_at IS NULL AND (p.tenant_id = ? OR (p.tenant_id IS NULL AND p.catalog_group IN (${placeholders})))`;
    productParams = [tenantId, ...sharedGroups];
  } else {
    productWhere = "p.deleted_at IS NULL AND p.tenant_id = ?";
    productParams = [tenantId];
  }
  // PRA services have their own screen (Products > Services).
  productWhere += ` AND ${notServiceSql("p")}`;

  return dbSelect<ProductListRow>(
    `
    SELECT
      p.id,
      p.barcode,
      p.name,
      p.description,
      p.company_name,
      p.catalog_group,
      p.product_classification,
      c.name AS category_name,
      sc.name AS sub_category_name,
      u.name AS base_unit_name,
      p.secondary_unit_id,
      su.name AS secondary_unit_name,
      COALESCE(p.packing, 1) AS packing,
      p.hs_code,
      p.fbr_sale_type,
      p.fbr_uom,
      -- "+tenant_id": found by the product's own index, not every row of the business.
      COALESCE((
        SELECT SUM(pb.qty) FROM product_batches pb
        WHERE pb.product_id = p.id AND +pb.tenant_id = ? AND pb.deleted_at IS NULL
      ), 0) AS avail_qty,
      (
        SELECT pl.sale_price FROM price_list pl
        WHERE pl.product_id = p.id AND +pl.tenant_id = ? AND pl.deleted_at IS NULL
        ORDER BY pl.created_at DESC LIMIT 1
      ) AS sale_price
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN sub_categories sc ON sc.id = p.sub_category_id
    LEFT JOIN uoms u ON u.id = p.base_unit_id
    LEFT JOIN uoms su ON su.id = p.secondary_unit_id
    WHERE ${productWhere}
    ORDER BY p.created_at DESC
  `,
    [tenantId, tenantId, ...productParams]
  );
}

export async function getLatestPrice(productId: string, opts: ReadOptions = {}): Promise<{ salePrice: number; wholesalePrice: number; mrp: number } | null> {
  const rows = await dbSelect<{ sale_price: number; wholesale_price: number; mrp: number }>(
    `SELECT sale_price, wholesale_price, mrp FROM price_list WHERE product_id = ? AND tenant_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    [productId, currentTenantId()],
    opts
  );
  if (!rows[0]) return null;
  return { salePrice: rows[0].sale_price, wholesalePrice: rows[0].wholesale_price, mrp: rows[0].mrp };
}

export interface CurrentRates {
  /** The most recently received batch, or null if the product has never
   * had stock \u2014 Purchase Rate has nowhere to persist against without one. */
  batchId: string | null;
  batchNo: string | null;
  purchasePrice: number;
  salePrice: number;
  wholesalePrice: number;
  mrp: number;
}

/** Powers the "current purchase & retail rate" fields on Product Detail's
 * edit form \u2014 previously those rates were only ever entered once, at
 * creation, with no way to see or change them afterwards short of going to
 * Purchase or Price List separately. Scoped to the logged-in tenant's own
 * batch/price history for its own product. */
export async function getCurrentRates(productId: string): Promise<CurrentRates> {
  const [batches, price] = await Promise.all([
    dbSelect<{ id: string; batch_no: string | null; purchase_price: number }>(
      `SELECT id, batch_no, purchase_price FROM product_batches
       WHERE product_id = ? AND tenant_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [productId, currentTenantId()]
    ),
    getLatestPrice(productId),
  ]);
  return {
    batchId: batches[0]?.id ?? null,
    batchNo: batches[0]?.batch_no ?? null,
    purchasePrice: batches[0]?.purchase_price ?? 0,
    salePrice: price?.salePrice ?? 0,
    wholesalePrice: price?.wholesalePrice ?? 0,
    mrp: price?.mrp ?? 0,
  };
}

/** A scanned or typed code: digits only, long enough to be a barcode. */
export const looksLikeBarcode = (term: string): boolean => /^\d{6,18}$/.test(term.trim());

/** The shared catalogue rows this business reads. "+column" keeps the database
 * on the name or barcode index instead of gathering the whole catalogue first.
 * (No forced index: MAVIN.pk's business rewrite runs these statements too.) */
function sharedRows(businessType: string | null, alias: string): { clause: string; params: string[] } | null {
  const groups = sharedCatalogGroupsFor(businessType);
  if (!groups.length) return null;
  const legacy = groups.includes("pharma") ? ` OR +${alias}.catalog_group IS NULL` : "";
  return { clause: `+${alias}.tenant_id IS NULL AND (+${alias}.catalog_group IN (${groups.map(() => "?").join(", ")})${legacy})`, params: groups };
}

/** The product with exactly this barcode: the business's own first. */
export async function findProductByBarcode(code: string): Promise<Product[]> {
  const barcode = code.trim();
  if (!barcode) return [];
  const t = requireCurrentTenantId();
  const shared = sharedRows(currentBusinessType(), "p");
  return dbSelect<Product>(
    `SELECT p.* FROM products p
     WHERE p.barcode = ? AND p.deleted_at IS NULL AND ${notServiceSql("p")}
       AND (+p.tenant_id = ?${shared ? ` OR (${shared.clause})` : ""})
     ORDER BY (p.tenant_id IS NULL), p.name LIMIT 10`,
    [barcode, t, ...(shared?.params ?? [])],
    { entry: true }
  );
}

/** Searches the tenant's own products and, for pharmacy-family tenants, the
 * shared pharma/general-store catalog as well. What the business has in stock
 * comes first, then its other products, then the catalogue (names and generic
 * names that start with what was typed; anywhere only when nothing does, see
 * catalogSearch). PRA services are found only when asked for (`services`: a PRA
 * invoice lists services and nothing else). */
export async function searchProductsByNameOrBarcode(term: string, opts: { services?: boolean; limit?: number } = {}): Promise<Product[]> {
  const tenantId = currentTenantId();
  if (!tenantId) return [];
  const limit = Math.max(1, Math.min(100, opts.limit ?? 25));
  if (opts.services) {
    const like = `%${term}%`;
    return dbSelect<Product>(
      `SELECT * FROM products WHERE deleted_at IS NULL AND tenant_id = ? AND product_classification = ?
         AND (name LIKE ? OR barcode LIKE ? OR pct_code LIKE ?) ORDER BY name ASC LIMIT ${limit}`,
      [tenantId, PRA_SERVICE, like, like, like],
      { entry: true }
    );
  }
  // A whole barcode is looked up exactly: at once, however large the catalogue.
  if (looksLikeBarcode(term)) {
    const exact = await findProductByBarcode(term);
    if (exact.length) return exact;
  }
  // The business's own products by any part of what Product Details searches.
  const match = wordsAnywhere(searchWords(term), ["name", "barcode", "description", "company_name"]);
  const found = new Map<string, Product>();
  const add = (rows: Product[]) => { for (const r of rows) if (found.size < limit && !found.has(r.id)) found.set(r.id, r); };
  const shared = sharedRows(currentBusinessType(), "p");

  // 1. In stock here (own products or catalogue ones): found from this business's batches.
  add(await dbSelect<Product>(
    `SELECT p.* FROM products p
     WHERE p.id IN (SELECT b.product_id FROM product_batches b WHERE b.tenant_id = ? AND b.deleted_at IS NULL AND b.qty > 0)
       AND p.deleted_at IS NULL AND ${notServiceSql("p")} AND (+p.tenant_id = ?${shared ? ` OR (${shared.clause})` : ""})${match.clause}
     ORDER BY p.name LIMIT ${limit}`,
    [tenantId, tenantId, ...(shared?.params ?? []), ...match.params],
    { entry: true }
  ));
  // 2. The business's other products.
  if (found.size < limit) {
    add(await dbSelect<Product>(
      `SELECT p.* FROM products p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND ${notServiceSql("p")}${match.clause} ORDER BY p.name LIMIT ${limit}`,
      [tenantId, ...match.params],
      { entry: true }
    ));
  }
  // 3. The shared catalogue.
  if (shared && found.size < limit) {
    add(await searchCatalogue<Product>({ where: `p.deleted_at IS NULL AND ${shared.clause} AND ${notServiceSql("p")}`, params: shared.params, term, limit, anywhere: found.size === 0, entry: true }));
  }
  return [...found.values()];
}

export const PRODUCT_PAGE_SIZE = 50;

export interface ProductPageRow extends ProductListRow {
  /** Who it was last bought from, else the supplier it is assigned to. */
  distributor: string | null;
}
type ListedProduct = Omit<ProductListRow, "avail_qty" | "sale_price">;

const LIST_COLUMNS = `p.id, p.barcode, p.name, p.description, p.company_name, p.catalog_group, p.product_classification,
  c.name AS category_name, sc.name AS sub_category_name, u.name AS base_unit_name, p.secondary_unit_id, su.name AS secondary_unit_name,
  COALESCE(p.packing, 1) AS packing, p.hs_code, p.fbr_sale_type, p.fbr_uom`;
const LIST_JOINS = `LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN sub_categories sc ON sc.id = p.sub_category_id
  LEFT JOIN uoms u ON u.id = p.base_unit_id LEFT JOIN uoms su ON su.id = p.secondary_unit_id`;

/** Each typed word somewhere in the name, generic name, barcode or company. */
export function productListMatch(search: string): { clause: string; params: string[] } {
  const words = search.trim().split(/\s+/).filter(Boolean).slice(0, 6);
  return {
    clause: words.map(() => "AND (p.name LIKE ? OR p.description LIKE ? OR p.barcode LIKE ? OR p.company_name LIKE ?)").join(" "),
    params: words.flatMap((w) => Array<string>(4).fill(`%${w}%`)),
  };
}

/** One page of the Product Details list: the business's own products first
 * (newest first), then the shared catalogue by name. Only the rows shown are
 * read, with their stock, price and distributor. */
export async function listProductsPage({ search, page, pageSize = PRODUCT_PAGE_SIZE }: { search: string; page: number; pageSize?: number }): Promise<{ rows: ProductPageRow[]; more: boolean }> {
  const t = requireCurrentTenantId();
  const shared = sharedRows(currentBusinessType(), "p");
  const start = Math.max(0, page) * pageSize;
  const want = pageSize + 1;
  let found: ListedProduct[] = [];
  let exact = false;

  if (looksLikeBarcode(search)) {
    const rows = await dbSelect<ListedProduct>(
      `SELECT ${LIST_COLUMNS} FROM products p ${LIST_JOINS}
       WHERE p.barcode = ? AND p.deleted_at IS NULL AND ${notServiceSql("p")} AND (+p.tenant_id = ?${shared ? ` OR (${shared.clause})` : ""})
       ORDER BY (p.tenant_id IS NULL), p.name LIMIT ?`,
      [search.trim(), t, ...(shared?.params ?? []), want]
    );
    exact = rows.length > 0;
    if (exact) found = page === 0 ? rows : [];
  }

  if (!exact) {
    const match = productListMatch(search);
    const own = await dbSelect<ListedProduct>(
      `SELECT ${LIST_COLUMNS} FROM products p ${LIST_JOINS}
       WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND ${notServiceSql("p")} ${match.clause}
       ORDER BY p.created_at DESC, p.id LIMIT ? OFFSET ?`,
      [t, ...match.params, want, start]
    );
    found = own;
    if (shared && found.length < want) {
      // How many matching products are the business's own: the catalogue starts after them.
      const ownTotal = own.length ? start + own.length : Number((await dbSelect<{ n: number }>(
        `SELECT COUNT(*) AS n FROM products p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND ${notServiceSql("p")} ${match.clause}`,
        [t, ...match.params]
      ))[0]?.n ?? 0);
      found = found.concat(await cataloguePage(shared, search, want - found.length, Math.max(0, start - ownTotal)));
    }
  }

  return { rows: await withStockAndDistributor(t, found.slice(0, pageSize)), more: found.length > pageSize };
}

/** The catalogue's part of a Product Details page, by name. Searching: the names
 * that start with the first word; if there are none, the generic names that do;
 * if there are none of those either, the words anywhere (see catalogSearch). */
async function cataloguePage(shared: { clause: string; params: string[] }, search: string, limit: number, offset: number): Promise<ListedProduct[]> {
  const base = `p.deleted_at IS NULL AND ${shared.clause} AND ${notServiceSql("p")}`;
  const read = (where: string, params: unknown[], order: string, take = limit, skip = offset) =>
    dbSelect<ListedProduct>(`SELECT ${LIST_COLUMNS} FROM products p ${LIST_JOINS} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, take, skip]);
  const words = searchWords(search);
  if (!words.length) return read(base, shared.params, "p.name");
  const rest = productListMatch(words.slice(1).join(" "));
  for (const column of ["name", "description"] as const) {
    const first = startsWith(column, words[0]);
    const where = `${first.clause} AND ${base} ${rest.clause}`;
    const params = [...first.params, ...shared.params, ...rest.params];
    const order = `p.${column} COLLATE NOCASE`;
    const rows = await read(where, params, order);
    // This is the list being paged if it has any row at all (a later page may be past its end).
    if (rows.length || (offset > 0 && (await read(where, params, order, 1, 0)).length)) return rows;
  }
  if (search.trim().length < ANYWHERE_FROM) return [];
  const all = productListMatch(search);
  return read(`${base} ${all.clause}`, [...shared.params, ...all.params], "+p.name");
}

/** Who may read purchase records (the server refuses others). */
function maySeePurchases(): boolean {
  const user = useAuthStore.getState().currentUser;
  return !(user?.role === "staff" && Array.isArray(user.permissions)) || user.permissions.some((p) => p === "purchase" || p === "suppliers" || p === "reports");
}

/** Stock, current sale price and distributor of the rows on one page. */
async function withStockAndDistributor(t: string, rows: ListedProduct[]): Promise<ProductPageRow[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const marks = ids.map(() => "?").join(", ");
  const none = Promise.resolve([] as { id: string; name: string }[]);
  const [stock, prices, assigned, bought] = await Promise.all([
    dbSelect<{ id: string; q: number }>(
      `SELECT product_id AS id, SUM(qty) AS q FROM product_batches WHERE product_id IN (${marks}) AND +tenant_id = ? AND deleted_at IS NULL GROUP BY product_id`, [...ids, t]),
    dbSelect<{ id: string; sale_price: number }>(
      `SELECT product_id AS id, sale_price FROM price_list WHERE product_id IN (${marks}) AND +tenant_id = ? AND deleted_at IS NULL ORDER BY created_at`, [...ids, t]),
    maySeePurchases()
      ? dbSelect<{ id: string; name: string }>(
          `SELECT ps.product_id AS id, s.name FROM product_suppliers ps JOIN suppliers s ON s.id = ps.supplier_id
           WHERE ps.product_id IN (${marks}) AND ps.tenant_id = ? AND ps.deleted_at IS NULL`, [...ids, t])
      : none,
    maySeePurchases()
      ? dbSelect<{ id: string; name: string }>(
          `SELECT pi.product_id AS id, s.name FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id JOIN suppliers s ON s.id = pu.supplier_id
           WHERE pi.product_id IN (${marks}) AND pu.tenant_id = ? AND pi.deleted_at IS NULL AND pu.deleted_at IS NULL AND COALESCE(pu.is_return, 0) = 0
           ORDER BY pu.date, pu.created_at`, [...ids, t])
      : none,
  ]);
  const have = new Map(stock.map((r) => [r.id, Number(r.q) || 0]));
  const price = new Map(prices.map((r) => [r.id, r.sale_price]));
  const from = new Map([...assigned, ...bought].map((r) => [r.id, r.name]));
  return rows.map((r) => ({ ...r, avail_qty: have.get(r.id) ?? 0, sale_price: price.get(r.id) ?? null, distributor: from.get(r.id) ?? null }));
}

/** Searches ONLY the shared catalog (tenant_id IS NULL) for a given group.
 * Used during product creation to check for duplicates before creating a
 * new shared master product. */
export async function searchSharedCatalog(term: string, group: SharedCatalogGroup): Promise<Product[]> {
  return searchCatalogue<Product>({ where: "p.deleted_at IS NULL AND +p.tenant_id IS NULL AND +p.catalog_group = ?", params: [group], term, limit: 25 });
}

/** Products with exactly this generic name that already have an HS code (the
 * FBR details of a new product are suggested from them), newest first. */
export async function productsWithGeneric(generic: string, limit = 200): Promise<Product[]> {
  const t = requireCurrentTenantId();
  const shared = sharedRows(currentBusinessType(), "p");
  return dbSelect<Product>(
    `SELECT p.* FROM products p
     WHERE p.description COLLATE NOCASE = ? AND p.deleted_at IS NULL AND p.hs_code IS NOT NULL AND (+p.tenant_id = ?${shared ? ` OR (${shared.clause})` : ""})
     ORDER BY p.updated_at DESC LIMIT ${Math.max(1, Math.min(500, limit))}`,
    [generic.replace(/\s+/g, " ").trim(), t, ...(shared?.params ?? [])]
  );
}

export interface UsedSro {
  sale_type: string | null;
  sro_no: string;
  sro_item_serial_no: string | null;
}

/** SRO schedule/serial pairs already saved on this tenant's (and the shared
 * catalog's) products, offered when FBR's live SRO lists can't be loaded. */
export async function listUsedSroValues(): Promise<UsedSro[]> {
  const t = requireCurrentTenantId();
  const shared = sharedRows(currentBusinessType(), "p");
  const read = (where: string, params: unknown[]) => dbSelect<UsedSro>(
    `SELECT DISTINCT p.fbr_sale_type AS sale_type, TRIM(p.sro_no) AS sro_no, TRIM(p.sro_item_serial_no) AS sro_item_serial_no
     FROM products p
     WHERE ${where} AND p.deleted_at IS NULL AND TRIM(COALESCE(p.sro_no, '')) <> ''
     LIMIT 500`,
    params
  );
  const own = await read("p.tenant_id = ?", [t]);
  // The catalogue's are read once in a while, not each time the product form opens.
  const catalogue = shared ? await cachedForHours(`sro.${t}`, 12, () => read(shared.clause, shared.params)) : [];
  const seen = new Map([...own, ...catalogue].map((r) => [`${r.sale_type}|${r.sro_no}|${r.sro_item_serial_no}`, r]));
  return [...seen.values()].slice(0, 500);
}
