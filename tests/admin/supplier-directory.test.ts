/** Supplier directory (schema v118, v119): districts given to a pharmacy become its own supplier rows,
 * a supplier a business adds goes to the directory for approval, and the rows reach the Windows copy
 * through the change log. Made-up businesses; no network. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { sqliteSql } from "../server/sqliteSql.ts";
import type { Caller } from "@/server/sqlPolicy";
import type { Sql } from "@/server/subSupers";
import { nameKey, supplierDirectoryAction } from "@/server/supplierDirectory";
import { replicaChanges, type ReplicaInfo } from "@/server/replica";
import { REPLICA_EXCLUDED } from "@/server/replicaTables";
import { REQUIRED_SCHEMA_VERSION } from "@/lib/schemaVersion";
import { latestSchemaVersion } from "../catalog/fullDb.ts";

const T = "2026-12-03T00:00:00.000Z";
let db: DatabaseSync;
let sql: Sql;

const sa: Caller = { userId: "sa", role: "super_admin", tenantId: null, permissions: null, actions: [], tenantDeniedActions: [], businessType: null };
const owner = (t: string): Caller => ({ userId: `o-${t}`, role: "owner", tenantId: t, permissions: null, actions: [], tenantDeniedActions: [], businessType: "retail_pharmacy" });
const act = (action: string, body: Record<string, unknown> = {}) => supplierDirectoryAction(sql, sa, { ...body, action }) as Promise<any>;
const suppliersOf = (t: string) => db.prepare(`SELECT * FROM suppliers WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY name`).all(t) as Record<string, unknown>[];
const dir = (name: string, district: string, extra: Record<string, unknown> = {}) => act("save", { name, district, town: "Town", licence_no: `L-${name}`, address: "Main Road", ...extra });

beforeEach(async () => {
  db = fullSchemaDb();
  db.exec("PRAGMA foreign_keys = OFF");
  sql = sqliteSql(db);
  const tenant = db.prepare(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`);
  tenant.run("t1", "Shifa Pharmacy", "retail_pharmacy", T, T);
  tenant.run("t2", "City Medical Store", "medical_store", T, T);
  tenant.run("t3", "Burger Point", "restaurant", T, T);
  await dir("Rasheed Traders", "Sargodha");
  await dir("Noor Medicine Company", "Sargodha");
  await dir("Ali Distributors", "Attock");
});

test("the schema version the site needs is the last migration", () => {
  assert.equal(REQUIRED_SCHEMA_VERSION, latestSchemaVersion());
});

test("names are matched without M/S and capitals", () => {
  assert.equal(nameKey("M/S Noor Medicine Company"), "noor medicine company");
  assert.equal(nameKey("  m/s NOOR medicine company "), "noor medicine company");
});

test("only the Super Admin manages the directory", async () => {
  for (const who of [owner("t1"), { ...sa, platformRole: "distributor" } as Caller]) {
    await assert.rejects(supplierDirectoryAction(sql, who, { action: "districts" }), /Only the platform owner/);
    await assert.rejects(supplierDirectoryAction(sql, who, { action: "assign", tenantId: "t1", districts: ["Sargodha"] }), /Only the platform owner/);
  }
});

test("its tables are never copied to a computer", () => {
  assert.ok(REPLICA_EXCLUDED.has("supplier_directory"));
  assert.ok(REPLICA_EXCLUDED.has("tenant_supplier_districts"));
});

test("a district given to a pharmacy adds that district's distributors as its own suppliers, once", async () => {
  const r = await act("assign", { tenantId: "t1", districts: ["Sargodha"] });
  assert.equal(r.added, 2);
  const mine = suppliersOf("t1");
  assert.deepEqual(mine.map((s) => s.name), ["Noor Medicine Company", "Rasheed Traders"]);
  assert.ok(mine.every((s) => s.directory_id && s.opening_balance === 0 && s.balance_type === "payable" && s.town === "Town" && s.licence_no));
  // Again: nothing new, nothing twice.
  assert.equal((await act("assign", { tenantId: "t1", districts: ["Sargodha"] })).added, 0);
  assert.equal((await act("refresh", { tenantId: "t1" })).added, 0);
  assert.equal(suppliersOf("t1").length, 2);
  // Another business is untouched.
  assert.equal(suppliersOf("t2").length, 0);
});

test("a supplier the business already has under the same name is not added again", async () => {
  db.prepare(`INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES ('mine', 't1', 'M/S RASHEED TRADERS', ?, ?)`).run(T, T);
  const r = await act("assign", { tenantId: "t1", districts: ["Sargodha"] });
  assert.equal(r.added, 1);
  assert.equal(suppliersOf("t1").length, 2);
});

test("only pharmacies, and only districts in the directory", async () => {
  await assert.rejects(act("assign", { tenantId: "t3", districts: ["Sargodha"] }), /not a pharmacy/);
  await assert.rejects(act("assign", { tenantId: "t1", districts: ["Nowhere"] }), /not a district/);
  await assert.rejects(act("assign", { tenantId: "nope", districts: [] }), /not found/);
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM tenant_supplier_districts`).get() as { n: number }).n, 0);
});

test("taking a district away keeps the suppliers already added", async () => {
  await act("assign", { tenantId: "t1", districts: ["Sargodha", "Attock"] });
  assert.equal(suppliersOf("t1").length, 3);
  await act("assign", { tenantId: "t1", districts: ["Attock"] });
  assert.equal(suppliersOf("t1").length, 3);
  assert.deepEqual((await act("tenants")).find((t: any) => t.id === "t1").districts, ["Attock"]);
});

test("a supplier a business adds waits in the directory, and goes to the others only once approved", async () => {
  await act("assign", { tenantId: "t1", districts: ["Sargodha"] });
  await act("assign", { tenantId: "t2", districts: ["Sargodha"] });
  db.prepare(`INSERT INTO suppliers (id, tenant_id, name, phone, address, created_at, updated_at) VALUES ('new1', 't1', 'M/S Hamza Pharma', '0300', 'Block 5', ?, ?)`).run(T, T);
  // The same name again, and one the directory already has: still one waiting entry.
  db.prepare(`INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES ('new2', 't2', 'hamza pharma', ?, ?)`).run(T, T);
  db.prepare(`INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES ('new3', 't2', 'Rasheed Traders ', ?, ?)`).run(T, T);
  const pending = await act("pending");
  assert.equal(pending.length, 1);
  assert.equal(pending[0].district, "Sargodha");
  assert.equal(pending[0].source_tenant_name, "Shifa Pharmacy");
  assert.equal(pending[0].phone, "0300");
  assert.equal(suppliersOf("t2").some((s) => s.name === "Hamza Pharma"), false);

  const r = await act("review", { ids: [pending[0].id], approve: true });
  assert.equal(r.businesses, 2);
  // t2 gets it; t1 and t2 already had a "Hamza Pharma" of their own, so nobody has it twice.
  assert.equal(suppliersOf("t1").filter((s) => nameKey(String(s.name)) === "hamza pharma").length, 1);
  assert.equal(suppliersOf("t2").filter((s) => nameKey(String(s.name)) === "hamza pharma").length, 1);
  assert.equal((await act("pending")).length, 0);
});

test("an approved supplier reaches a business that has the district but not the name", async () => {
  await act("assign", { tenantId: "t2", districts: ["Sargodha"] });
  const added = await dir("Zain Surgical", "Sargodha");
  assert.equal(added.businesses, 1);
  assert.ok(suppliersOf("t2").some((s) => s.name === "Zain Surgical"));
});

test("a business with no district sends nothing to the directory; a rejected one is gone", async () => {
  db.prepare(`INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES ('x', 't1', 'Lonely Supplier', ?, ?)`).run(T, T);
  assert.equal((await act("pending")).length, 0);
  await act("assign", { tenantId: "t1", districts: ["Attock"] });
  db.prepare(`INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES ('y', 't1', 'Junk Entry', ?, ?)`).run(T, T);
  const [p] = await act("pending");
  await act("review", { id: p.id, approve: false });
  assert.equal((await act("pending")).length, 0);
  // The same name typed again by another business is a new waiting entry only if the rejected one is gone: it is.
  assert.equal((await act("list", { district: "Attock", q: "junk" })).rows.length, 0);
});

test("the copied suppliers reach the Windows copy through the change log", async () => {
  const schema = new Map<string, Set<string>>();
  for (const r of db.prepare(`SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table'`).all() as { t: string; c: string }[]) {
    if (!schema.has(r.t)) schema.set(r.t, new Set());
    schema.get(r.t)!.add(r.c);
  }
  const info: ReplicaInfo = { names: new Set(schema.keys()), schema };
  const seq = Number((db.prepare(`SELECT COALESCE(MAX(seq), 0) AS m FROM data_changes`).get() as { m: number }).m);
  await act("assign", { tenantId: "t1", districts: ["Sargodha"] });
  const r = await replicaChanges(sql, owner("t1"), info, undefined, seq, new Set(["suppliers"]));
  const rows = (r.upserts.suppliers ?? []) as Record<string, unknown>[];
  assert.equal(rows.length, 2);
  assert.ok(rows.every((x) => x.tenant_id === "t1" && x.directory_id));
  // Another business sees none of them.
  const other = await replicaChanges(sql, owner("t2"), info, undefined, seq, new Set(["suppliers"]));
  assert.equal((other.upserts.suppliers ?? []).length, 0);
});

test("the pharmacy's own add of a supplier on a computer reaches the directory the same way (insert on the server)", () => {
  const lib = readFileSync("src-tauri/src/lib.rs", "utf8");
  const v119 = /fn schema_sql_v119\(\)[^{]*\{\s*r#"([\s\S]*?)"#/.exec(lib)?.[1] ?? "";
  assert.match(v119, /^\s*-- server-only:/, "left out of the Windows copy's structure");
  assert.match(v119, /CREATE TRIGGER IF NOT EXISTS trg_supplier_to_directory AFTER INSERT ON suppliers/);
  const v118 = /fn schema_sql_v118\(\)[^{]*\{\s*r#"([\s\S]*?)"#/.exec(lib)?.[1] ?? "";
  assert.doesNotMatch(v118, /^\s*-- server-only:/, "the Windows copy needs the new columns");
  assert.match(v118, /ADD COLUMN directory_id/);
});

test("the list that was read from the PDF is whole", () => {
  const rows = JSON.parse(readFileSync("db/supplier-directory.json", "utf8")) as { district: string; name: string; licence: string | null }[];
  assert.ok(rows.length > 4700);
  assert.equal(new Set(rows.map((r) => r.district)).size, 36);
  assert.ok(rows.every((r) => r.name && !/-\s*\(\s*Distributor\s*\)/i.test(r.name)));
  assert.ok(rows.filter((r) => r.licence && !/^\d\d-\d{3}-\d{4}-\d+D$/.test(r.licence)).length === 0);
});
