/** The pages every business type has (src/server/appScreens/common.ts):
 * employee ledger, attendance and the bank pages. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { sqliteSql } from "./sqliteSql.ts";
import type { Caller } from "@/server/sqlPolicy";
import type { Schema } from "@/server/tenantScope";
import { screens } from "@/server/appScreens";
import type { ScreenEnv } from "@/server/appScreens/engine";
import type { Action, Screen, Values } from "@/server/appScreens/types";

const T = "2026-12-08T08:00:00.000Z";
let db: DatabaseSync;
let schema: ScreenEnv["schema"];
const shop: Caller = { userId: "u1", role: "owner", tenantId: "t1", businessType: "retail_pharmacy" };
const other: Caller = { userId: "u2", role: "owner", tenantId: "t2", businessType: "distributor" };
const run = (q: string, ...a: unknown[]) => db.prepare(q).run(...(a as never[]));
const count = (table: string) => Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
const env = (caller: Caller): ScreenEnv => ({ sql: sqliteSql(db), caller, schema });

beforeEach(() => {
  db = fullSchemaDb();
  const map: Schema = new Map();
  for (const t of db.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table','view')`).all() as { name: string }[]) {
    map.set(t.name.toLowerCase(), new Set((db.prepare(`SELECT name FROM pragma_table_info('${t.name}')`).all() as { name: string }[]).map((c) => c.name.toLowerCase())));
  }
  schema = { names: new Set(map.keys()), schema: map };
  for (const [t, type, u] of [["t1", "retail_pharmacy", "u1"], ["t2", "distributor", "u2"]]) {
    run(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, t, t, type, T, T);
    run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x', 'owner', 1, ?, ?)`, u, t, u, T, T);
  }
  run(`INSERT INTO staff (id, tenant_id, name, opening_balance, created_at, updated_at) VALUES ('s1', 't1', 'Usman Tariq', 5000, ?, ?)`, T, T);
  run(`INSERT INTO banks (id, tenant_id, name, opening_balance, created_at, updated_at) VALUES ('b1', 't1', 'Meezan', 1000, ?, ?)`, T, T);
});

const view = (caller: Caller, page: string, params: Record<string, string> = {}) => screens.view(env(caller), page, params);
const rows = (s: Screen) => s.sections.flatMap((x) => x.rows ?? []);
const actions = (s: Screen): Action[] => [...(s.actions ?? []), ...s.sections.flatMap((x) => [...(x.actions ?? []), ...(x.rows ?? []).flatMap((r) => r.actions ?? [])])];
const figure = (s: Screen, label: string) => s.sections.flatMap((x) => x.figures ?? []).find((f) => f.label === label)?.value;
const action = (s: Screen, label: string) => {
  const a = actions(s).find((x) => x.label === label);
  assert.ok(a, `no "${label}" action`);
  return a;
};
function send(caller: Caller, page: string, a: Action, typed: Values = {}, clientId: string = randomUUID()) {
  const values = Object.fromEntries((a.fields ?? []).filter((f) => f.value !== undefined).map((f) => [f.key, f.value]));
  return screens.act(env(caller), { page, op: a.op, values: { ...values, ...typed }, args: a.args ?? {}, clientId });
}

test("every business type is offered the shared pages, and product tools only where the menu has them", () => {
  for (const type of ["retail_pharmacy", "distributor", "restaurant", "hospital", "lab", "banquet_hall"]) {
    for (const page of ["/staff/ledger", "/staff/attendance", "/banks/statement", "/banks/summary"]) assert.ok(screens.pathsFor(type).includes(page), `${type} ${page}`);
  }
  assert.ok(screens.pathsFor("retail_pharmacy").includes("/products/flat-discounts"));
  assert.ok(!screens.pathsFor("distributor").includes("/products/flat-discounts"));
});

test("an employee adjustment is saved once and lowers the balance", async () => {
  const list = await view(shop, "/staff/ledger");
  const open = rows(list)[0].open!;
  const person = await view(shop, open.page, open.params);
  assert.equal(figure(person, "Current balance"), "Rs 5,000");
  const id = randomUUID();
  await send(shop, "/staff/ledger", action(person, "Adjustment"), { amount: "1500" }, id);
  await send(shop, "/staff/ledger", action(person, "Adjustment"), { amount: "1500" }, id);
  assert.equal(count("ledger_adjustments"), 1);
  assert.equal(figure(await view(shop, open.page, open.params), "Current balance"), "Rs 3,500");
});

test("attendance counts the hours and refuses a time out before time in", async () => {
  const page = await view(shop, "/staff/attendance");
  const add = action(page, "Add attendance");
  const id = randomUUID();
  await send(shop, "/staff/attendance", add, { staff: "s1", time_in: "09:00", time_out: "17:30" }, id);
  await send(shop, "/staff/attendance", add, { staff: "s1", time_in: "09:00", time_out: "17:30" }, id);
  assert.equal(count("attendance"), 1);
  assert.equal(figure(await view(shop, "/staff/attendance"), "Total hours"), "8.50");
  await assert.rejects(send(shop, "/staff/attendance", add, { staff: "s1", time_in: "17:00", time_out: "09:00" }), /after time in/);
});

test("bank entries are saved once and the statement and summary agree", async () => {
  const bank = await view(shop, "/banks/statement", { bank: "b1" });
  const add = action(bank, "Add entry");
  const id = randomUUID();
  await send(shop, "/banks/statement", add, { kind: "deposit", amount: "500" }, id);
  await send(shop, "/banks/statement", add, { kind: "deposit", amount: "500" }, id);
  await send(shop, "/banks/statement", add, { kind: "withdraw", amount: "200" });
  assert.equal(count("bank_ledger_entries"), 2);
  assert.equal(figure(await view(shop, "/banks/statement", { bank: "b1" }), "Closing"), "Rs 1,300");
  assert.equal(figure(await view(shop, "/banks/summary"), "Balance"), "Rs 1,300");
  await assert.rejects(send(shop, "/banks/statement", add, { amount: "0" }), /above zero/);
});

test("another business never reaches these employees or banks", async () => {
  assert.equal(rows(await view(other, "/staff/ledger")).length, 0);
  assert.equal(rows(await view(other, "/banks/summary")).length, 0);
  await assert.rejects(view(other, "/staff/ledger", { id: "s1" }), /not found/);
  await assert.rejects(view(other, "/banks/statement", { bank: "b1" }), /not found/);
  assert.equal(count("bank_ledger_entries"), 0);
});

test("a salary is saved once with the employee's basic pay, and deleted closings are written to the history", async () => {
  run(`UPDATE staff SET basic_pay = 30000 WHERE id = 's1'`);
  const add = action(await view(shop, "/expenses/salary"), "Add salary");
  const id = randomUUID();
  await send(shop, "/expenses/salary", add, { staff: "s1", incentive: "2000", paid: "20000" }, id);
  await send(shop, "/expenses/salary", add, { staff: "s1", incentive: "2000", paid: "20000" }, id);
  assert.equal(count("salaries"), 1);
  assert.equal(rows(await view(shop, "/expenses/salary"))[0].amount, "Rs 12,000");

  const close = action(await view(shop, "/utilities/financial-closing"), "Close financial year");
  await assert.rejects(send(shop, "/utilities/financial-closing", close, { word: "yes" }), /Type CLOSE/);
  await send(shop, "/utilities/financial-closing", close, { word: "close" });
  const history = await view(shop, "/utilities/financial-closing/history");
  await send(shop, "/utilities/financial-closing/history", action(history, "Delete"), { reason: "Made by mistake" });
  assert.equal(rows(await view(shop, "/utilities/financial-closing/history")).length, 0);
  assert.match(JSON.stringify(await view(shop, "/utilities/delete-history")), /Made by mistake/);
});

test("a flat discount is set and removed, and a product is assigned to a supplier and taken off", async () => {
  run(`INSERT INTO products (id, tenant_id, name, created_at, updated_at) VALUES ('p1', 't1', 'Panadol', ?, ?)`, T, T);
  run(`INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES ('sp1', 't1', 'Ali Traders', ?, ?)`, T, T);
  const list = await view(shop, "/products/flat-discounts");
  const set = action(list, "Set discount");
  await send(shop, "/products/flat-discounts", set, { pct: "7.5" });
  assert.equal(rows(await view(shop, "/products/flat-discounts"))[0].amount, "7.5%");
  await assert.rejects(send(shop, "/products/flat-discounts", set, { pct: "150" }), /between 0 and 100/);
  await send(shop, "/products/flat-discounts", set, { pct: "0" });
  assert.equal(rows(await view(shop, "/products/flat-discounts"))[0].amount, undefined);

  const found = await view(shop, "/products/assign-supplier", { supplier: "sp1", add: "1", q: "Pana" });
  await send(shop, "/products/assign-supplier", action(found, "Assign"));
  const assigned = await view(shop, "/products/assign-supplier", { supplier: "sp1" });
  assert.equal(figure(assigned, "Assigned products"), "1");
  await send(shop, "/products/assign-supplier", action(assigned, "Remove"));
  assert.equal(figure(await view(shop, "/products/assign-supplier", { supplier: "sp1" }), "Assigned products"), "0");
  await assert.rejects(view(other, "/products/assign-supplier", { supplier: "sp1" }), /./);
});

test("a stock audit is started once, counted, closed with its report, and deleted with a reason", async () => {
  run(`INSERT INTO products (id, tenant_id, name, created_at, updated_at) VALUES ('p1', 't1', 'Panadol', ?, ?)`, T, T);
  run(`INSERT INTO product_batches (id, tenant_id, product_id, qty, purchase_price, created_at, updated_at) VALUES ('ba1', 't1', 'p1', 10, 20, ?, ?)`, T, T);
  const start = action(await view(shop, "/utilities/audit"), "Start stock audit");
  const id = randomUUID();
  await send(shop, "/utilities/audit", start, {}, id);
  await send(shop, "/utilities/audit", start, {}, id);
  assert.equal(count("audits"), 1);
  const open = rows(await view(shop, "/utilities/audit"))[0].open!;
  let audit = await view(shop, open.page, open.params);
  assert.equal(figure(audit, "Counted"), "0 of 1");
  await assert.rejects(send(shop, "/utilities/audit", action(audit, "Close audit")), /not counted/);
  await assert.rejects(send(shop, "/utilities/audit", action(audit, "Enter count"), { qty: "-1" }), /negative/);
  await send(shop, "/utilities/audit", action(audit, "Enter count"), { qty: "7" });
  audit = await view(shop, open.page, open.params);
  await send(shop, "/utilities/audit", action(audit, "Close audit"));
  const report = await view(shop, open.page, open.params);
  assert.equal(figure(report, "Short"), "Rs 60");
  assert.equal(rows(report)[0].pill?.text, "-3");
  await assert.rejects(view(other, open.page, open.params), /not found/);
});

test("an audit made by hand takes products, changes a count and removes it", async () => {
  run(`INSERT INTO products (id, tenant_id, name, created_at, updated_at) VALUES ('p1', 't1', 'Panadol', ?, ?)`, T, T);
  await send(shop, "/utilities/audit", action(await view(shop, "/utilities/audit"), "New audit by hand"), { name: "Shelf A" });
  const params = rows(await view(shop, "/utilities/audit"))[0].open!.params;
  const found = await view(shop, "/utilities/audit", { ...params, add: "1", q: "Pana" });
  await send(shop, "/utilities/audit", action(found, "Add"), { qty: "4" });
  let audit = await view(shop, "/utilities/audit", params);
  assert.equal(rows(audit)[0].pill?.text, "+4");
  await send(shop, "/utilities/audit", action(audit, "Enter count"), { qty: "0" });
  audit = await view(shop, "/utilities/audit", params);
  assert.equal(rows(audit)[0].pill?.text, "Matched");
  await send(shop, "/utilities/audit", action(audit, "Remove"));
  audit = await view(shop, "/utilities/audit", params);
  assert.equal(rows(audit).length, 0);
  await send(shop, "/utilities/audit", action(audit, "Delete"), { reason: "Test" });
  assert.equal(rows(await view(shop, "/utilities/audit")).length, 0);
});
