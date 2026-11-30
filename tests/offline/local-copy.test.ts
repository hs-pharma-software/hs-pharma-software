/** The desktop app's local copy of a business (Phase 1), end to end: the
 * real desktop code (desktop/src/core/replicaSync.ts, mirror.ts) against the
 * real server code (src/server/replica.ts) on two separate SQLite databases.
 * Made-up businesses; no network. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { sqliteSql } from "../server/sqliteSql.ts";
import type { Caller } from "@/server/sqlPolicy";
import type { Schema, Scope } from "@/server/tenantScope";
import { replicaChanges, replicaPage, replicaTables, type ReplicaInfo } from "@/server/replica";
import { Mirror } from "../../desktop/src/core/mirror.ts";
import { answerableLocally, copiedTables, copyReady, fillCopy, followCopy, type ReplicaCall } from "../../desktop/src/core/replicaSync.ts";

const SCHEMA_SQL = (() => {
  const rs = readFileSync(join(import.meta.dirname, "..", "..", "src-tauri", "src", "lib.rs"), "utf8");
  const parts: string[] = [];
  for (let v = 1; ; v++) {
    const m = new RegExp(String.raw`fn ${v === 1 ? "schema_sql" : `schema_sql_v${v}`}\(\)[^{]*\{\s*r#"([\s\S]*?)"#`).exec(rs);
    if (!m) break;
    parts.push(`${m[1]}\n;`);
  }
  return parts.join("\n");
})();

const T = "2026-11-13T00:00:00.000Z";
const BR: Scope["branch"] = { active: "br-a", accessible: ["br-a"], mainId: "br-a", writable: true };
const owner: Caller = { userId: "owner-t1", role: "owner", tenantId: "t1", permissions: null, actions: [], tenantDeniedActions: [], businessType: "restaurant" };
let db: DatabaseSync;
let info: ReplicaInfo;
let root: string;
const copies: Mirror[] = [];
const net = { failAfter: -1, calls: 0 };

const ins = (t: string, r: Record<string, unknown>) => {
  const k = Object.keys(r);
  db.prepare(`INSERT INTO ${t} (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`).run(...(k.map((x) => r[x]) as never[]));
};

/** The desktop's call to /api/replica, answered by the server code as this login. */
const callAs = (caller: Caller): ReplicaCall => async <R,>(body: Record<string, unknown>): Promise<R> => {
  if (net.failAfter >= 0 && net.calls++ >= net.failAfter) throw new Error("fetch failed");
  const sql = sqliteSql(db);
  if (body.action === "tables") return (await replicaTables(sql, caller, info, BR)) as R;
  if (body.action === "page") return (await replicaPage(sql, caller, info, BR, body.table, body.after)) as R;
  const { tables } = await replicaTables(sql, caller, info, BR);
  return (await replicaChanges(sql, caller, info, caller.role === "super_admin" ? undefined : BR, body.since, new Set(tables), body)) as R;
};
const call = callAs(owner);

const newCopy = (file = "copy.db") => { const m = new Mirror(join(root, file), SCHEMA_SQL); copies.push(m); return m; };

beforeEach(() => {
  db = fullSchemaDb();
  db.exec("PRAGMA foreign_keys = OFF");
  root = mkdtempSync(join(tmpdir(), "mavin-copy-"));
  Object.assign(net, { failAfter: -1, calls: 0 });
  for (const t of ["t1", "t2"]) {
    ins("tenants", { id: t, name: `Cafe ${t}`, business_type: "restaurant", created_at: T, updated_at: T });
    ins("users", { id: `owner-${t}`, tenant_id: t, username: `o_${t}`, password_hash: "h", password_salt: "s", role: "owner", is_active: 1, created_at: T, updated_at: T });
    ins("rest_menu_items", { id: `m-${t}`, tenant_id: t, code: `K-${t}`, name: `Karahi ${t}`, price: 1200, created_at: T, updated_at: T });
  }
  for (let i = 0; i < 2300; i++) ins("customers", { id: `c-${String(i).padStart(5, "0")}`, tenant_id: "t1", name: `Guest ${i}`, created_at: T, updated_at: T });
  ins("rest_tables", { id: "tbl-1", tenant_id: "t1", branch_id: "br-a", name: "Table 1", created_at: T, updated_at: T });
  const schema: Schema = new Map();
  for (const r of db.prepare(`SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table'`).all() as { t: string; c: string }[]) {
    if (!schema.has(r.t)) schema.set(r.t, new Set());
    schema.get(r.t)!.add(r.c);
  }
  info = { names: new Set(schema.keys()), schema };
});
afterEach(() => {
  for (const m of copies.splice(0)) m.close();
  rmSync(root, { recursive: true, force: true });
});

test("a restaurant's whole business is copied once, then only what changes; screens read it", async () => {
  const m = newCopy();
  assert.equal(copyReady(m), false);
  await fillCopy(m, call);
  assert.equal(copyReady(m), true);
  assert.equal(m.query(`SELECT COUNT(*) AS n FROM customers`, [])[0].n, 2300);
  assert.deepEqual(m.query(`SELECT name FROM rest_menu_items`, []).map((r) => r.name), ["Karahi t1"], "never another business's");
  assert.ok(!("password_hash" in m.query(`SELECT * FROM users`, [])[0]) || m.query(`SELECT password_hash FROM users`, [])[0].password_hash === "");
  assert.equal(m.query(`SELECT COUNT(*) AS n FROM data_changes`, [])[0].n, 0, "no change log kept on the computer");

  // Changes on MAVIN.pk (another counter, the web, a phone): only those come down.
  db.prepare(`UPDATE rest_menu_items SET price = 1350 WHERE id = 'm-t1'`).run();
  db.prepare(`UPDATE rest_menu_items SET price = 1 WHERE id = 'm-t2'`).run();
  ins("customers", { id: "c-new", tenant_id: "t1", name: "New guest", created_at: T, updated_at: T });
  db.prepare(`DELETE FROM rest_tables WHERE id = 'tbl-1'`).run();
  const n = await followCopy(m, call);
  assert.equal(n, 3);
  assert.equal(m.query(`SELECT price FROM rest_menu_items WHERE id = 'm-t1'`, [])[0].price, 1350);
  assert.equal(m.query(`SELECT COUNT(*) AS n FROM customers`, [])[0].n, 2301);
  assert.equal(m.query(`SELECT COUNT(*) AS n FROM rest_tables`, [])[0].n, 0);
  assert.equal(await followCopy(m, call), 0, "nothing new: nothing downloaded");
});

test("a first copy cut off half way continues where it stopped, without duplicates", async () => {
  const m = newCopy();
  net.failAfter = 3;
  await assert.rejects(fillCopy(m, call), /fetch failed/);
  assert.equal(copyReady(m), false, "an incomplete copy is never read");
  // Something changes while the copy is unfinished: it still arrives.
  ins("customers", { id: "c-late", tenant_id: "t1", name: "Late", created_at: T, updated_at: T });
  Object.assign(net, { failAfter: -1, calls: 0 });
  m.close();
  const again = newCopy();
  await fillCopy(again, call);
  await followCopy(again, call);
  assert.equal(copyReady(again), true);
  assert.equal(again.query(`SELECT COUNT(*) AS n FROM customers`, [])[0].n, 2301);
  assert.equal(again.query(`SELECT COUNT(DISTINCT id) AS n FROM customers`, [])[0].n, 2301);
});

test("reads the copy cannot answer go to MAVIN.pk", async () => {
  const m = newCopy();
  await fillCopy(m, call);
  const copied = copiedTables(m);
  const all = m.tableNames();
  assert.ok(answerableLocally(`SELECT * FROM rest_orders o JOIN rest_order_items i ON i.order_id = o.id`, copied, all));
  assert.ok(answerableLocally(`SELECT * FROM customers, rest_tables WHERE 1`, copied, all));
  assert.ok(!answerableLocally(`SELECT * FROM invoices i, fbr_submissions s WHERE s.doc_id = i.id`, copied, all), "a table left out of the copy");
  assert.ok(!answerableLocally(`SELECT name FROM subscription_plans`, copied, all), "a platform table");
  assert.ok(answerableLocally(`SELECT 'fbr_submissions' AS label FROM customers`, copied, all), "a word inside a string is not a table");
});

test("a computer switched off for longer than the kept change log copies everything again", async () => {
  const m = newCopy();
  await fillCopy(m, call);
  // Weeks later: many changes, and the nightly job has trimmed the log past this computer's position.
  db.prepare(`UPDATE customers SET name = 'Renamed' WHERE id = 'c-00001'`).run();
  ins("customers", { id: "c-new", tenant_id: "t1", name: "New", created_at: T, updated_at: T });
  db.prepare(`UPDATE customers SET name = name WHERE id = 'c-00002'`).run();
  db.prepare(`DELETE FROM data_changes WHERE seq < (SELECT MAX(seq) FROM data_changes)`).run();
  await followCopy(m, call);
  assert.equal(copyReady(m), true);
  assert.equal(m.query(`SELECT name FROM customers WHERE id = 'c-00001'`, [])[0].name, "Renamed", "a change no longer in the log still arrived");
  assert.equal(m.query(`SELECT COUNT(*) AS n FROM customers`, [])[0].n, 2301);
});

const serverCustomers = () => (db.prepare(`SELECT id, name FROM customers WHERE tenant_id = 't1' ORDER BY id`).all() as Record<string, unknown>[]).map((r) => ({ ...r }));
const copyCustomers = (c: Mirror) => c.query(`SELECT id, name FROM customers ORDER BY id`, []);

test("what changes while the first copy is downloading arrives with the next update", async () => {
  const m = newCopy();
  let changed = false;
  await fillCopy(m, async <R,>(body: Record<string, unknown>): Promise<R> => {
    const r = await call<R>(body);
    // After the first page of customers: edit and remove rows already copied, add one behind the position and one ahead.
    if (!changed && body.action === "page" && body.table === "customers") {
      changed = true;
      db.prepare(`UPDATE customers SET name = 'Edited meanwhile' WHERE id = 'c-00000'`).run();
      db.prepare(`DELETE FROM customers WHERE id = 'c-00001'`).run();
      ins("customers", { id: "c-00000a", tenant_id: "t1", name: "Added behind", created_at: T, updated_at: T });
      ins("customers", { id: "c-99999", tenant_id: "t1", name: "Added ahead", created_at: T, updated_at: T });
    }
    return r;
  });
  assert.equal(changed, true);
  await followCopy(m, call);
  assert.deepEqual(copyCustomers(m), serverCustomers());
});

test("an update cut off keeps its position, and receiving the same changes again changes nothing", async () => {
  const m = newCopy();
  await fillCopy(m, call);
  const before = m.meta("replica_cursor")!;
  db.prepare(`UPDATE customers SET name = 'Once' WHERE id = 'c-00003'`).run();
  ins("customers", { id: "c-more", tenant_id: "t1", name: "More", created_at: T, updated_at: T });
  db.prepare(`DELETE FROM customers WHERE id = 'c-00004'`).run();
  Object.assign(net, { failAfter: 0, calls: 0 });
  await assert.rejects(followCopy(m, call), /fetch failed/);
  assert.equal(m.meta("replica_cursor"), before);
  net.failAfter = -1;
  await followCopy(m, call);
  assert.deepEqual(copyCustomers(m), serverCustomers());
  // The same window delivered a second time.
  m.setMeta("replica_cursor", before);
  await followCopy(m, call);
  assert.deepEqual(copyCustomers(m), serverCustomers());
  assert.equal(await followCopy(m, call), 0);
});

test("the shared catalogue waits for its own turn; the business's records, and the products of changed stock, do not", async () => {
  const pharmacy: Caller = { ...owner, businessType: "retail_pharmacy" };
  const product = (id: string, tenant: string | null, name: string, packing = 10) =>
    ins("products", { id, tenant_id: tenant, catalog_group: tenant ? null : "pharma", name, packing, created_at: T, updated_at: T });
  product("own", "t1", "Own syrup");
  product("sh1", null, "Shared one");
  product("sh2", null, "Shared two");
  ins("product_batches", { id: "b1", product_id: "sh1", tenant_id: "t1", branch_id: "br-a", qty: 3, purchase_price: 10, created_at: T, updated_at: T });
  const m = newCopy();
  const as = callAs(pharmacy);
  await fillCopy(m, as);
  const filledAt = m.meta("replica_shared_at");
  assert.ok(filledAt, "a first copy counts as a catalogue update");
  const row = (id: string) => m.query(`SELECT name, packing FROM products WHERE id = ?`, [id])[0];
  const qty = () => m.query(`SELECT qty FROM product_batches WHERE id = 'b1'`, [])[0].qty;

  // Someone else renames a shared product; this business renames its own and sells.
  db.prepare(`UPDATE products SET name = 'Shared two renamed' WHERE id = 'sh2'`).run();
  db.prepare(`UPDATE products SET name = 'Own syrup 2' WHERE id = 'own'`).run();
  // A new pack size converts a shared product and this business's stock.
  db.prepare(`UPDATE products SET packing = 14 WHERE id = 'sh1'`).run();
  db.prepare(`UPDATE product_batches SET qty = 2.5 WHERE id = 'b1'`).run();
  m.setMeta("replica_shared_at", "2026-01-01T00:00:00.000Z");
  await followCopy(m, as, { shared: false });
  assert.equal(row("own").name, "Own syrup 2");
  assert.deepEqual([qty(), row("sh1").packing], [2.5, 14], "converted stock never arrives without its product's new pack size");
  assert.equal(row("sh2").name, "Shared two", "other shared changes wait");
  assert.equal(m.meta("replica_shared_at"), "2026-01-01T00:00:00.000Z");
  assert.equal(await followCopy(m, as, { shared: false }), 0, "nothing of its own: nothing downloaded");

  // The 3-hour turn (or Sync now): everything shared since the last one, once.
  await followCopy(m, as, { shared: true });
  assert.equal(row("sh2").name, "Shared two renamed");
  assert.ok(m.meta("replica_shared_at")! > filledAt!.slice(0, 10));
  assert.equal(await followCopy(m, as, { shared: true }), 0);
});

test("the Super Admin's computer keeps the catalogue and admin lists, and follows every business's product changes", async () => {
  const admin: Caller = { userId: "sa", role: "super_admin", tenantId: null, permissions: null };
  ins("products", { id: "p1", tenant_id: "t1", name: "Own of t1", created_at: T, updated_at: T });
  ins("products", { id: "sh", tenant_id: null, catalog_group: "pharma", name: "Shared", created_at: T, updated_at: T });
  const m = newCopy("admin.db");
  const as = callAs(admin);
  await fillCopy(m, as);
  assert.deepEqual([...copiedTables(m)].sort(), ["categories", "generic_names", "plan_addons", "products", "sub_categories", "subscription_plans", "tenants", "uoms", "users"]);
  assert.deepEqual(m.query(`SELECT id FROM products ORDER BY id`, []).map((r) => r.id), ["p1", "sh"]);
  assert.deepEqual(m.query(`SELECT id FROM tenants WHERE id IN ('t1', 't2') ORDER BY id`, []).map((r) => r.id), ["t1", "t2"]);
  assert.equal(m.query(`SELECT COUNT(*) AS n FROM customers`, [])[0].n, 0);
  assert.ok(!answerableLocally(`SELECT * FROM customers`, copiedTables(m), m.tableNames()), "a list not kept is never read as empty");
  db.prepare(`UPDATE products SET name = 'Changed' WHERE id IN ('p1', 'sh')`).run();
  db.prepare(`UPDATE tenants SET name = 'Renamed' WHERE id = 't2'`).run();
  await followCopy(m, as);
  assert.deepEqual(m.query(`SELECT name FROM products`, []).map((r) => r.name), ["Changed", "Changed"]);
  assert.equal(m.query(`SELECT name FROM tenants WHERE id = 't2'`, [])[0].name, "Renamed");
});

test("a newer app version keeps the copy: only tables that gained something are copied again", async () => {
  const m = newCopy();
  await fillCopy(m, call);
  const cursor = m.meta("replica_cursor");
  m.close();
  // The next version: a new table, and a new column on one table.
  const newer = `${SCHEMA_SQL}\nCREATE TABLE brand_new (id TEXT PRIMARY KEY, tenant_id TEXT, name TEXT);\nALTER TABLE rest_menu_items ADD COLUMN spice TEXT NOT NULL DEFAULT 'mild';\n`;
  const up = new Mirror(join(root, "copy.db"), newer);
  copies.push(up);
  assert.equal(copyReady(up), true, "still readable");
  assert.equal(up.query(`SELECT COUNT(*) AS n FROM customers`, [])[0].n, 2300, "not downloaded again");
  assert.equal(up.meta("replica_cursor"), cursor);
  assert.deepEqual(up.query(`SELECT spice FROM rest_menu_items`, []).map((r) => r.spice), ["mild"]);
  assert.ok(up.tableNames().has("brand_new"));
  assert.ok(!copiedTables(up).has("rest_menu_items"), "read from MAVIN.pk until copied again");
  assert.ok(copiedTables(up).has("customers"));
  net.calls = 0;
  const asked: string[] = [];
  await fillCopy(up, async <R,>(body: Record<string, unknown>): Promise<R> => { if (body.action === "page") asked.push(String(body.table)); return call<R>(body); });
  assert.deepEqual(asked, ["rest_menu_items"], "only that table (the server does not know the new one yet)");
  assert.ok(copiedTables(up).has("rest_menu_items"));
  up.close();
  // A rebuilt table (its rules changed) cannot be upgraded: the copy is made again.
  const rebuilt = newer.replace("CREATE TABLE brand_new (id TEXT PRIMARY KEY, tenant_id TEXT, name TEXT);", "CREATE TABLE brand_new (id TEXT PRIMARY KEY, tenant_id TEXT, name TEXT CHECK (name <> ''));");
  const again = new Mirror(join(root, "copy.db"), rebuilt);
  copies.push(again);
  assert.equal(copyReady(again), false);
});

test("product changes reach every computer of the branch: the shared catalogue too, another business's never", async () => {
  const pharmacy: Caller = { ...owner, businessType: "retail_pharmacy" };
  const product = (id: string, tenant: string | null, name: string) =>
    ins("products", { id, tenant_id: tenant, catalog_group: tenant ? null : "pharma", name, created_at: T, updated_at: T });
  product("own", "t1", "Own syrup");
  product("old", "t1", "To be removed");
  product("shared", null, "Catalogue tablet");
  product("theirs", "t2", "Other business's");
  const counters = [newCopy("counter1.db"), newCopy("counter2.db")];
  for (const c of counters) await fillCopy(c, callAs(pharmacy));
  const seen = (c: Mirror) => c.query(`SELECT id, name, deleted_at IS NOT NULL AS gone FROM products ORDER BY id`, []).map((r) => [r.id, r.name, r.gone]);
  for (const c of counters) assert.deepEqual(seen(c), [["old", "To be removed", 0], ["own", "Own syrup", 0], ["shared", "Catalogue tablet", 0]]);

  product("new", "t1", "New item");
  db.prepare(`UPDATE products SET name = 'Catalogue tablet 500' WHERE id = 'shared'`).run();
  db.prepare(`UPDATE products SET deleted_at = ? WHERE id = 'own'`).run(T);
  db.prepare(`DELETE FROM products WHERE id = 'old'`).run();
  db.prepare(`UPDATE products SET name = 'Still theirs' WHERE id = 'theirs'`).run();
  for (const c of counters) {
    await followCopy(c, callAs(pharmacy));
    assert.deepEqual(seen(c), [["new", "New item", 0], ["own", "Own syrup", 1], ["shared", "Catalogue tablet 500", 0]]);
  }
});
