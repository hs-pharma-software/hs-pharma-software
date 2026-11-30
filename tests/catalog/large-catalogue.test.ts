/** A catalogue of tens of thousands of medicines: screens find what they need
 * without reading all of it (the online database is billed per row read). */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import { applySchema, fullSchemaDb, latestSchemaVersion } from "./fullDb.ts";
import { setTestDb } from "../shims/db.ts";
import { useAuthStore, type SessionTenant } from "@/store/authStore";
import { findProductByBarcode, listProductsPage, productsWithGeneric, searchProductsByNameOrBarcode, searchSharedCatalog } from "@/lib/repo/products";
import { searchMedicineCatalog } from "@/lib/repo/clinic";
import { countProducts, getInventoryByCategory, getInventoryByUnitType, getLowStockProducts } from "@/lib/repo/dashboard";
import { listFlatDiscountProducts } from "@/lib/repo/flatDiscounts";
import { companyNames } from "@/lib/repo/companies";
import { cachedForHours } from "@/lib/cachedForHours";
import { scopeStatement, type Schema } from "@/server/tenantScope";

let db: DatabaseSync;
const T = "2026-11-30T00:00:00.000Z";
const put = (sql: string, args: unknown[] = []) => void db.prepare(sql).run(...(args as never[]));
function product(id: string, name: string, o: { own?: string; generic?: string; company?: string; barcode?: string } = {}) {
  put(`INSERT INTO products (id, tenant_id, catalog_group, name, description, company_name, barcode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, o.own ?? null, o.own ? null : "pharma", name, o.generic ?? null, o.company ?? null, o.barcode ?? null, T, T]);
}
const stock = (id: string, qty: number, tenant = "t1") => put(`INSERT INTO product_batches (id, tenant_id, product_id, qty, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, [`b-${tenant}-${id}`, tenant, id, qty, T, T]);
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

beforeEach(() => {
  db = fullSchemaDb();
  setTestDb(db);
  useAuthStore.setState({
    currentUser: { id: "u", username: "o", displayName: "O", role: "owner", tenantId: "t1", permissions: null },
    currentTenant: { id: "t1", name: "P", businessType: "retail_pharmacy", subscriptionStatus: "active", allowedModules: [] } as unknown as SessionTenant,
  });
});

test("search: names and generic names that start with what was typed; anywhere only when nothing does", async () => {
  product("aug", "Augmentin 625mg", { generic: "Amoxicillin" });
  product("co", "Co-Augmentin", { generic: "Amoxicillin" });
  product("pan", "Panadol", { generic: "Paracetamol" });
  product("cal", "Calpol", { generic: "Paracetamol" });
  product("mine", "My Augmentin mix", { own: "t1" });
  product("theirs", "Augmentin of another shop", { own: "t2" });
  const find = async (term: string) => ids(await searchProductsByNameOrBarcode(term));
  assert.deepEqual(await find("AUGM"), ["aug", "mine"], "own products: anywhere; catalogue: from the start");
  assert.deepEqual(await find("paracetamol"), ["cal", "pan"], "by generic name");
  assert.deepEqual(await find("augmentin 625"), ["aug"]);
  assert.deepEqual(await find("o-augm"), ["co"], "nothing starts with it: looked for anywhere");
  assert.deepEqual(await find("ug"), ["mine"], "two letters never read the whole catalogue");
  assert.deepEqual(await find("zzzz"), []);
  assert.deepEqual(ids(await searchSharedCatalog("augm", "pharma")), ["aug"]);
  assert.deepEqual(ids(await searchMedicineCatalog("paracet")), ["cal", "pan"]);
});

test("Product Details searches page through one list", async () => {
  for (let i = 1; i <= 7; i++) product(`b${i}`, `Brufen ${i}`, { generic: "Ibuprofen" });
  product("x1", "Xbrufen", {});
  product("x2", "Zbrufen", {});
  const page = async (search: string, n: number) => {
    const r = await listProductsPage({ search, page: n, pageSize: 3 });
    return [r.rows.map((x) => x.id), r.more] as const;
  };
  assert.deepEqual(await page("brufen", 0), [["b1", "b2", "b3"], true]);
  assert.deepEqual(await page("brufen", 2), [["b7"], false]);
  assert.deepEqual(await page("brufen", 5), [[], false], "past the end: not a different list");
  assert.deepEqual(await page("ibupro", 0), [["b1", "b2", "b3"], true]);
  assert.deepEqual((await page("rufen", 2))[0], ["b7", "x1", "x2"], "found only in the middle of names");
});

test("the Dashboard is worked out from what the business carries", async () => {
  product("never", "Never stocked", {});
  product("held", "Stocked medicine", {});
  product("mine", "Own item", { own: "t1" });
  product("theirs", "Other's item", { own: "t2" });
  stock("held", 2);
  stock("never", 50, "t2");
  assert.deepEqual((await getLowStockProducts(10)).map((r) => [r.id, r.avail_qty]), [["mine", 0], ["held", 2]]);
  for (const rows of [await getInventoryByCategory(), await getInventoryByUnitType()]) {
    assert.deepEqual(rows.map((r) => [r.product_count, r.total_qty]), [[2, 2]]);
  }
  assert.equal(await countProducts(), 3, "own and the whole catalogue, as before");
  assert.deepEqual((await listFlatDiscountProducts()).map((r) => r.id).sort(), ["held", "mine"]);
});

test("figures that read the whole catalogue are kept for some hours; the business's own are current", async (t) => {
  const kept = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  t.after(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });
  product("c1", "One", { company: "GSK" });
  assert.equal(await countProducts(), 1);
  assert.deepEqual(await companyNames(), ["GSK"]);
  product("c2", "Two", { company: "Abbott" });
  product("mine", "Mine", { own: "t1", company: "Local Labs" });
  assert.equal(await countProducts(), 2, "the new own product at once; the catalogue's as last counted");
  assert.deepEqual(await companyNames(), ["GSK", "Local Labs"]);
  let loads = 0;
  const load = async () => ++loads;
  assert.equal(await cachedForHours("k", 1, load, 0), 1);
  assert.equal(await cachedForHours("k", 1, load, 3_599_999), 1);
  assert.equal(await cachedForHours("k", 1, load, 3_600_000), 2);
});

test("an FBR suggestion's products are found by their generic name", async () => {
  product("a", "A", { generic: "Paracetamol" });
  product("b", "B", { generic: "paracetamol" });
  put(`UPDATE products SET hs_code = '3004.9099' WHERE id IN ('a', 'b')`);
  product("c", "C", { generic: "Paracetamol" });
  assert.deepEqual(ids(await productsWithGeneric("  Paracetamol ")), ["a", "b"]);
});

test("on the server's database engine, catalogue searches and stock lookups go by index", async () => {
  // libSQL, as Turso runs it: its choice of index is what is billed.
  const Libsql = createRequire(import.meta.url)("libsql") as new (path: string) => { exec(s: string): void; prepare(s: string): { all(...a: unknown[]): Record<string, unknown>[] }; close(): void };
  const engine = new Libsql(":memory:");
  for (let v = 1; v <= latestSchemaVersion(); v++) applySchema(engine as unknown as DatabaseSync, v);
  const schema: Schema = new Map();
  for (const r of db.prepare(`SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table'`).all() as { t: string; c: string }[]) {
    if (!schema.has(r.t)) schema.set(r.t, new Set());
    schema.get(r.t)!.add(r.c);
  }
  const sent: { sql: string; args: unknown[] }[] = [];
  product("p", "Panadol", { barcode: "8961000000001" });
  stock("p", 1);
  setTestDb({ prepare: (sql: string) => { const st = db.prepare(sql); return { all: (...a: never[]) => (sent.push({ sql, args: a }), st.all(...a)) }; } } as never);
  const plans = async (fn: () => Promise<unknown>) => {
    sent.length = 0;
    await fn();
    return sent.map((q) => ({ sql: q.sql, plan: engine.prepare(`EXPLAIN QUERY PLAN ${scopeStatement(q.sql, q.args, { tenantId: "t1", sharedGroups: ["pharma", "general_store"], linkedPharmacies: [] }, schema)}`).all(...q.args).map((r) => String(r.detail)).join(" / ") }));
  };
  const catalogue = (list: { sql: string; plan: string }[]) => list.filter((q) => /\+p\.tenant_id IS NULL/.test(q.sql));
  const typed = catalogue(await plans(() => searchProductsByNameOrBarcode("pana")));
  assert.deepEqual(typed.map((q) => /USING INDEX (idx_products_\w+)/.exec(q.plan)?.[1]).filter(Boolean).sort(), ["idx_products_generic_nocase", "idx_products_name_nocase"]);
  for (const q of typed) assert.doesNotMatch(q.plan, /idx_products_tenant/, q.plan);
  assert.match((await plans(() => findProductByBarcode("8961000000001")))[0].plan, /idx_products\w*barcode \(barcode=\?\)/);
  const page = catalogue(await plans(() => listProductsPage({ search: "", page: 0 })));
  assert.match(page[0].plan, /SCAN products USING INDEX idx_products_name/, "stops after one page");
  for (const fn of [() => getLowStockProducts(), () => getInventoryByUnitType()]) {
    const [q] = await plans(fn);
    assert.match(q.plan, /idx_product_batches_tenant_product \(tenant_id=\? AND product_id=\?\)/);
    assert.match(q.plan, /sqlite_autoindex_products_1 \(id=\?\)/, "from the products carried, one by one");
  }
  engine.close();
});
