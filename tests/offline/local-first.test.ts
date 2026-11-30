/** Local-first products: pages and search read little, stay inside the
 * business, and the desktop's copy answers them at the right times. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { setTestDb } from "../shims/db.ts";
import { useAuthStore, type SessionTenant } from "@/store/authStore";
import { findProductByBarcode, listProductsPage, searchProductsByNameOrBarcode } from "@/lib/repo/products";
import { Mirror } from "../../desktop/src/core/mirror.ts";
import { CATALOGUE_TABLES, catalogueOnly } from "../../desktop/src/core/replicaSync.ts";
import { answerFromCopy, copyFresh, dueWhileInUse, syncInterval, IN_USE_SYNC_MS, MIN_SYNC_MS } from "../../desktop/src/core/syncPolicy.ts";
import { checkStatements } from "@/server/db";
import type { Caller } from "@/server/sqlPolicy";
import type { Schema } from "@/server/tenantScope";

let db: DatabaseSync;
const at = (n: number) => `2026-11-${String(1 + (n % 27)).padStart(2, "0")}T10:00:00.000Z`;
const as = (tenantId: string, role: "owner" | "staff" = "owner", permissions: string[] | null = null, businessType = "retail_pharmacy") =>
  useAuthStore.setState({
    currentUser: { id: `${tenantId}-${role}`, username: role, displayName: role, role, tenantId, permissions },
    currentTenant: { id: tenantId, name: tenantId, businessType, subscriptionStatus: "active", allowedModules: [] } as unknown as SessionTenant,
  });

const seed = (sql: string, args: unknown[] = []) => void db.prepare(sql).run(...(args as never[]));

async function product(id: string, name: string, o: { tenant?: string | null; group?: string | null; barcode?: string; generic?: string; created?: string } = {}) {
  const tenant = o.tenant === undefined ? "t1" : o.tenant;
  seed(`INSERT INTO products (id, tenant_id, catalog_group, name, description, barcode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, tenant, o.group ?? (tenant ? null : "pharma"), name, o.generic ?? null, o.barcode ?? null, o.created ?? at(1), at(1)]);
}
const stock = (productId: string, qty: number, tenant = "t1") =>
  seed(`INSERT INTO product_batches (id, tenant_id, product_id, qty, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, [`b-${tenant}-${productId}`, tenant, productId, qty, at(1), at(1)]);

beforeEach(() => {
  db = fullSchemaDb();
  setTestDb(db);
  as("t1");
});

test("a page holds the business's own products first (newest first), then the catalogue by name", async () => {
  for (let i = 0; i < 4; i++) await product(`own-${i}`, `Own ${i}`, { created: at(i) });
  for (let i = 0; i < 7; i++) await product(`cat-${i}`, `Catalogue ${i}`, { tenant: null });
  await product("other", "Another business's", { tenant: "t2" });
  seed(`UPDATE products SET deleted_at = ? WHERE id = 'cat-6'`, [at(2)]);
  const pages = [];
  for (let page = 0; page < 4; page++) pages.push(await listProductsPage({ search: "", page, pageSize: 3 }));
  assert.deepEqual(pages.map((p) => p.rows.map((r) => r.id)), [
    ["own-3", "own-2", "own-1"], ["own-0", "cat-0", "cat-1"], ["cat-2", "cat-3", "cat-4"], ["cat-5"],
  ]);
  assert.deepEqual(pages.map((p) => p.more), [true, true, true, false]);
});

test("a page row carries its stock, price, category, company and distributor", async () => {
  await product("p", "Panadol", { barcode: "8961000000001", generic: "Paracetamol" });
  await stock("p", 12);
  seed(`UPDATE products SET company_name = 'Haleon' WHERE id = 'p'`);
  seed(`INSERT INTO price_list (id, tenant_id, product_id, sale_price, created_at, updated_at) VALUES ('a', 't1', 'p', 5, ?, ?), ('b', 't1', 'p', 6, ?, ?)`, [at(1), at(1), at(2), at(2)]);
  for (const [id, name] of [["s1", "Assigned Traders"], ["s2", "Noor Enterprises"]]) seed(`INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES (?, 't1', ?, ?, ?)`, [id, name, at(1), at(1)]);
  seed(`INSERT INTO product_suppliers (id, tenant_id, product_id, supplier_id, created_at, updated_at) VALUES ('ps', 't1', 'p', 's1', ?, ?)`, [at(1), at(1)]);
  let [row] = (await listProductsPage({ search: "paracetamol", page: 0 })).rows;
  assert.deepEqual([row.avail_qty, row.sale_price, row.company_name, row.distributor], [12, 6, "Haleon", "Assigned Traders"]);
  // Once bought, the distributor it was bought from.
  seed(`INSERT INTO purchases (id, tenant_id, purchase_no, date, supplier_id, is_return, created_at, updated_at) VALUES ('pu', 't1', 1, '2026-11-05', 's2', 0, ?, ?)`, [at(5), at(5)]);
  seed(`INSERT INTO purchase_items (id, tenant_id, purchase_id, product_id, purchase_price, created_at, updated_at) VALUES ('pi', 't1', 'pu', 'p', 4, ?, ?)`, [at(5), at(5)]);
  [row] = (await listProductsPage({ search: "8961000000001", page: 0 })).rows;
  assert.equal(row.distributor, "Noor Enterprises");
  // A login without purchase records still gets the page.
  as("t1", "staff", ["products"]);
  [row] = (await listProductsPage({ search: "Panadol", page: 0 })).rows;
  assert.deepEqual([row.name, row.distributor], ["Panadol", null]);
});

test("billing search: a barcode is exact; then stock here, own products, catalogue; never another business's", async () => {
  await product("cat", "Augmentin catalogue", { tenant: null });
  await product("catstock", "Augmentin catalogue stocked", { tenant: null });
  await product("own", "Augmentin own");
  await product("ownstock", "Augmentin own stocked", { barcode: "8961000000002" });
  await product("theirs", "Augmentin theirs", { tenant: "t2", barcode: "8961000000002" });
  await stock("catstock", 3);
  await stock("ownstock", 3);
  await stock("cat", 9, "t2");
  assert.deepEqual((await searchProductsByNameOrBarcode("augmentin")).map((p) => p.id), ["catstock", "ownstock", "own", "cat"]);
  assert.deepEqual((await searchProductsByNameOrBarcode("augmentin", { limit: 3 })).map((p) => p.id), ["catstock", "ownstock", "own"]);
  assert.deepEqual((await findProductByBarcode("8961000000002")).map((p) => p.id), ["ownstock"]);
  assert.deepEqual((await searchProductsByNameOrBarcode("8961000000002")).map((p) => p.id), ["ownstock"]);
  as("t1", "owner", null, "restaurant"); // no shared catalogue
  assert.deepEqual((await listProductsPage({ search: "augmentin", page: 0 })).rows.map((r) => r.id).sort(), ["own", "ownstock"]);
});

test("MAVIN.pk accepts the page and billing search statements, for an owner and for staff", async (t) => {
  await product("p", "Panadol", { barcode: "8961000000001" });
  await stock("p", 1);
  const schema: Schema = new Map();
  for (const r of db.prepare(`SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table'`).all() as { t: string; c: string }[]) {
    if (!schema.has(r.t)) schema.set(r.t, new Set());
    schema.get(r.t)!.add(r.c);
  }
  const sent: string[] = [];
  const rewrite = process.env.TENANT_SCOPE;
  delete process.env.TENANT_SCOPE;
  t.after(() => { if (rewrite !== undefined) process.env.TENANT_SCOPE = rewrite; });
  setTestDb(new Proxy(db, { get: (d, k) => (k === "prepare" ? (sql: string) => (sent.push(sql), d.prepare(sql)) : Reflect.get(d, k)) }));
  for (const [role, permissions] of [["owner", null], ["staff", ["products"]], ["staff", ["invoices"]]] as [("owner" | "staff"), string[] | null][]) {
    as("t1", role, permissions);
    sent.length = 0;
    await listProductsPage({ search: "", page: 0 });
    await listProductsPage({ search: "pana", page: 1 });
    if (permissions?.[0] !== "products") {
      await searchProductsByNameOrBarcode("pana");
      await findProductByBarcode("8961000000001");
    }
    const caller: Caller = { userId: `t1-${role}`, role, tenantId: "t1", permissions, actions: [], tenantDeniedActions: [], businessType: "retail_pharmacy" };
    assert.ok(sent.length >= 2);
    for (const sql of sent) assert.doesNotThrow(() => checkStatements(caller, [{ sql, args: [] }], new Set(schema.keys()), schema), `${role} ${permissions}: ${sql}`);
  }
});

const names = new Set(["products", "categories", "uoms", "product_batches", "invoices"]);

test("the copy answers the catalogue while it catches up, other records only when recent, nothing just saved", () => {
  const now = 10_000_000;
  assert.equal(catalogueOnly("SELECT * FROM products p LEFT JOIN categories c ON 1", names), true);
  assert.equal(catalogueOnly("SELECT * FROM products WHERE id IN (SELECT product_id FROM product_batches)", names), false);
  assert.equal(catalogueOnly("SELECT 1", names), false);
  assert.ok(CATALOGUE_TABLES.has("products") && !CATALOGUE_TABLES.has("price_list"));
  const s = { savedNotYetCopied: false, catalogueOnly: false, caughtUpFrom: 0, now };
  assert.equal(answerFromCopy(s), false, "stale: not stock or money");
  const catalogueAt = new Date(now - 60_000).toISOString();
  assert.equal(answerFromCopy({ ...s, catalogueOnly: true, catalogueAt }), true, "stale: a recent catalogue, e.g. just after opening");
  assert.equal(answerFromCopy({ ...s, catalogueAt }), false, "a recent catalogue says nothing about stock or money");
  assert.equal(answerFromCopy({ ...s, catalogueOnly: true }), false, "a catalogue of unknown age catches up first");
  assert.equal(answerFromCopy({ ...s, caughtUpFrom: now - 1000 }), true);
  assert.equal(answerFromCopy({ ...s, catalogueOnly: true, savedNotYetCopied: true, caughtUpFrom: now }), false);
});

test("refreshing while in use: often enough to stay current, never when left alone", () => {
  assert.equal(syncInterval(undefined), IN_USE_SYNC_MS);
  assert.equal(syncInterval(5), MIN_SYNC_MS);
  assert.equal(syncInterval(600), 600_000);
  assert.ok(copyFresh(0, IN_USE_SYNC_MS), "the usual interval keeps the copy fresh enough to answer screens");
  const s = { focused: true, idleSeconds: 3, lastRunAt: 0, now: IN_USE_SYNC_MS, everyMs: IN_USE_SYNC_MS };
  assert.equal(dueWhileInUse(s), true);
  assert.equal(dueWhileInUse({ ...s, focused: false }), false);
  assert.equal(dueWhileInUse({ ...s, idleSeconds: 3600 }), false);
  assert.equal(dueWhileInUse({ ...s, now: 1000 }), false);
});

let dir = "";
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

test("the local database is made at once, indexed, checked, and kept when opened again", () => {
  dir = mkdtempSync(join(tmpdir(), "mavin-lf-"));
  const schema = `CREATE TABLE products (id TEXT PRIMARY KEY, name TEXT, description TEXT, barcode TEXT, company_name TEXT, tenant_id TEXT, catalog_group TEXT, deleted_at TEXT, product_classification TEXT);
    CREATE TABLE product_batches (id TEXT PRIMARY KEY, product_id TEXT, tenant_id TEXT);`;
  const m = new Mirror(join(dir, "copy.db"), schema);
  m.applyChanges({ products: [{ id: "a", name: "A" }] }, {}, () => "id");
  assert.equal(m.sound(), true);
  m.analyze();
  assert.deepEqual(m.query("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'mirror_%'", []).map((r) => r.name).sort(), ["mirror_batches_product", "mirror_products_find", "mirror_products_generic_start", "mirror_products_name_start"]);
  m.close();
  const again = new Mirror(join(dir, "copy.db"), schema);
  assert.equal(again.query("SELECT COUNT(*) AS n FROM products", [])[0].n, 1);
  again.close();
});
