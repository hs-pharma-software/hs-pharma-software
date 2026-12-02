/** MAVIN.pk's shared database is billed for every row read. A day's figures, an invoice list and a
 * business's small lists must be found through the business first, never by reading other
 * businesses' rows or the business's whole history. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { nextDay } from "../../src/lib/dayBounds.ts";
import { keyIndex } from "../../src/server/keyIndex.ts";

const lib = readFileSync("src-tauri/src/lib.rs", "utf8");
const v117 = /fn schema_sql_v117\(\)[^{]*\{\s*r#"([\s\S]*?)"#/.exec(lib)?.[1] ?? "";

function database() {
  const d = new DatabaseSync(":memory:");
  d.exec(`
    CREATE TABLE invoices (id TEXT PRIMARY KEY, tenant_id TEXT, branch_id TEXT, date TEXT, created_at TEXT, is_quotation INTEGER DEFAULT 0, is_return INTEGER DEFAULT 0, total REAL, deleted_at TEXT);
    CREATE INDEX idx_invoices_quotation ON invoices (is_quotation);
    CREATE INDEX idx_invoices_date ON invoices (date);
    CREATE INDEX idx_invoices_tenant ON invoices (tenant_id);
    CREATE INDEX idx_invoices_branch ON invoices (tenant_id, branch_id);
    CREATE TABLE expenses (id TEXT PRIMARY KEY, tenant_id TEXT, date TEXT, amount REAL, deleted_at TEXT);
    CREATE TABLE salesmen (id TEXT PRIMARY KEY, tenant_id TEXT, name TEXT);
  `);
  for (const t of ["purchases", "revenues", "cash_register_entries", "ledger_adjustments", "attendance", "delete_history", "backups"]) d.exec(`CREATE TABLE ${t} (id TEXT PRIMARY KEY, tenant_id TEXT, date TEXT)`);
  for (const t of ["staff", "branch_users", "banks", "expense_categories", "revenue_categories", "tasks", "product_suppliers", "banquet_dishes", "banquet_packages", "hospital_indent_books"]) d.exec(`CREATE TABLE ${t} (id TEXT PRIMARY KEY, tenant_id TEXT)`);
  return d;
}

test("the day after a day, also over month and year ends", () => {
  assert.equal(nextDay("2026-12-02"), "2026-12-03");
  assert.equal(nextDay("2026-12-31"), "2027-01-01");
  assert.equal(nextDay("2028-02-28"), "2028-02-29");
  assert.equal(nextDay("2027-02-28"), "2027-03-01");
});

test("a day's rows are the same through the date range as through the first 10 characters", () => {
  const d = database();
  const ins = d.prepare("INSERT INTO expenses (id, tenant_id, date, amount) VALUES (?, 't', ?, 1)");
  const dates = ["2026-12-01", "2026-12-01T23:59:59", "2026-12-02", "2026-12-02T00:00:00", "2026-12-02 14:03", "2026-12-02T23:59:59.999Z", "2026-12-03", "2026-12-03T00:00:00", "2026-11-30T23:59:59"];
  dates.forEach((x, i) => ins.run(`e${i}`, x));
  for (const day of ["2026-12-01", "2026-12-02", "2026-12-03", "2026-11-30"]) {
    const old = d.prepare("SELECT id FROM expenses WHERE substr(date, 1, 10) = ? ORDER BY id").all(day);
    const now = d.prepare("SELECT id FROM expenses WHERE date >= ? AND date < ? ORDER BY id").all(day, nextDay(day));
    assert.deepEqual(now, old, day);
  }
});

test("the migration is server-only and starts every index with the business", () => {
  assert.ok(v117.length > 200, "schema_sql_v117 exists");
  assert.match(v117, /^\s*-- server-only:/);
  for (const m of v117.matchAll(/CREATE INDEX IF NOT EXISTS (\w+) ON (\w+) \(([^)]*)\)/g)) assert.match(m[3], /^tenant_id\b/, `${m[1]} starts with the business`);
  assert.match(v117, /DROP INDEX IF EXISTS idx_invoices_quotation;/);
  assert.match(v117, /DROP INDEX IF EXISTS idx_invoices_date;/);
  const schema = readFileSync("desktop/scripts/schema.cjs", "utf8");
  assert.match(schema, /server-only/, "the Windows copy leaves server-only versions out");
});

test("a day's invoices and an invoice list are found through the business, not by reading every business", () => {
  const d = database();
  d.exec(v117);
  const plan = (sql: string, ...args: unknown[]) => d.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(args as never[])).map((r) => String((r as { detail: unknown }).detail));
  const day = plan(`SELECT SUM(total) FROM invoices WHERE deleted_at IS NULL AND tenant_id = ? AND COALESCE(is_quotation, 0) = 0 AND date >= ? AND date < ?`, "t", "2026-12-02", nextDay("2026-12-02"));
  assert.ok(day.some((x) => /idx_invoices_tenant_date \(tenant_id=\? AND date>\? AND date<\?\)/.test(x)), day.join(" | "));
  assert.ok(!day.some((x) => /SCAN invoices|idx_invoices_quotation/.test(x)), day.join(" | "));
  const list = plan(`SELECT id FROM invoices WHERE deleted_at IS NULL AND tenant_id = ? AND is_return = 0 AND is_quotation = 0 ORDER BY created_at DESC LIMIT 50`, "t");
  assert.ok(list.some((x) => /idx_invoices_tenant_created \(tenant_id=\?\)/.test(x)), list.join(" | "));
  assert.ok(!list.some((x) => /TEMP B-TREE|idx_invoices_quotation/.test(x)), `no sorting of the whole history: ${list.join(" | ")}`);
  const lists = plan(`SELECT * FROM salesmen WHERE tenant_id = ?`, "t");
  assert.ok(lists.some((x) => /idx_salesmen_tenant/.test(x)) && !lists.some((x) => /SCAN salesmen/.test(x)), lists.join(" | "));
});

test("the dashboard no longer cuts the date to find a day (that reads the whole history)", () => {
  for (const f of ["src/lib/repo/dashboard.ts", "src/lib/repo/dashboardCharts.ts", "src/lib/repo/pharmacyDay.ts", "src/server/appReads.ts"]) {
    const text = readFileSync(f, "utf8");
    assert.doesNotMatch(text, /WHERE[^`]*substr\(date, 1, 10\) (=|<|>=|<=) \?/, f);
    assert.doesNotMatch(text, /const day = `substr\(date, 1, 10\) = \?`/, f);
    assert.match(text, /nextDay\(/, f);
  }
});

test("one database wrapper is kept, so the key-index lookup is asked once, not for every request", async () => {
  const api = readFileSync("src/server/subSupersApi.ts", "utf8");
  assert.match(api, /const wrappers = new WeakMap/);
  assert.match(api, /wrappers\.get\(db\)/);
  let asked = 0;
  const reader = { async execute() { asked++; return { rows: [{ name: "sqlite_autoindex_products_1" }] }; } };
  assert.equal(await keyIndex(reader, "products"), " INDEXED BY sqlite_autoindex_products_1");
  assert.equal(await keyIndex(reader, "products"), " INDEXED BY sqlite_autoindex_products_1");
  assert.equal(asked, 1);
});
