/** The distributor pages the Android app draws (src/server/appScreens), through
 * the same policy check as the website. */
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
import * as sales from "@/server/appDistSales";

const T = "2026-12-08T08:00:00.000Z";
let db: DatabaseSync;
let schema: ScreenEnv["schema"];
const owner: Caller = { userId: "u-own", role: "owner", tenantId: "t1", businessType: "distributor" };
const staff: Caller = { userId: "u-staff", role: "staff", tenantId: "t1", businessType: "distributor", permissions: null };
const run = (q: string, ...a: unknown[]) => db.prepare(q).run(...(a as never[]));
const get = (q: string, ...a: unknown[]) => db.prepare(q).get(...(a as never[])) as Record<string, unknown>;
const count = (table: string, where = "1=1") => Number(get(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).n);
const env = (caller = owner): ScreenEnv => ({ sql: sqliteSql(db), caller, schema });

beforeEach(() => {
  db = fullSchemaDb();
  const map: Schema = new Map();
  for (const t of db.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table','view')`).all() as { name: string }[]) {
    map.set(t.name.toLowerCase(), new Set((db.prepare(`SELECT name FROM pragma_table_info('${t.name}')`).all() as { name: string }[]).map((c) => c.name.toLowerCase())));
  }
  schema = { names: new Set(map.keys()), schema: map };
  for (const t of ["t1", "t2"]) run(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, 'distributor', ?, ?)`, t, t, T, T);
  for (const [id, role] of [["u-own", "owner"], ["u-staff", "staff"]]) run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES (?, 't1', ?, 'x', 'x', ?, 1, ?, ?)`, id, id, role, T, T);
  run(`INSERT INTO dist_config (id, tenant_id, mode, settings, created_at, updated_at) VALUES ('cfg1', 't1', 'general', '{}', ?, ?)`, T, T);
  run(`INSERT INTO dist_companies (id, tenant_id, code, name, created_at, updated_at) VALUES ('co1', 't1', 'C1', 'Company', ?, ?)`, T, T);
  run(`INSERT INTO dist_products (id, tenant_id, company_id, code, barcode, name, unit, trade_price, cost, avg_cost, stock, created_at, updated_at) VALUES ('p1', 't1', 'co1', 'P1', '896', 'Item', 'box', 100, 80, 80, 50, ?, ?)`, T, T);
  for (const [id, t] of [["c1", "t1"], ["cx", "t2"]]) run(`INSERT INTO dist_customers (id, tenant_id, code, business_name, mobile, status, tax_class, atl_status, created_at, updated_at) VALUES (?, ?, ?, 'City Store', '03001234567', 'active', 'exempt', 'unverified', ?, ?)`, id, t, id, T, T);
});

const view = (page: string, params: Record<string, string> = {}, caller = owner) => screens.view(env(caller), page, params);
const act = (page: string, op: string, values: Values = {}, args: Values = {}, clientId: string = randomUUID()) => screens.act(env(), { page, op, values, args, clientId });
const rows = (s: Screen) => s.sections.flatMap((x) => x.rows ?? []);
const actions = (s: Screen): Action[] => [...(s.actions ?? []), ...s.sections.flatMap((x) => [...(x.actions ?? []), ...(x.rows ?? []).flatMap((r) => r.actions ?? [])])];
const figure = (s: Screen, label: string) => s.sections.flatMap((x) => x.figures ?? []).find((f) => f.label === label)?.value;

/** An offered action, sent back with its form as it came (plus what was typed). */
function send(page: string, a: Action, typed: Values = {}, clientId: string = randomUUID()) {
  const values = Object.fromEntries((a.fields ?? []).filter((f) => f.value !== undefined).map((f) => [f.key, f.value]));
  return act(page, a.op!, { ...values, ...typed }, a.args ?? {}, clientId);
}
const action = (s: Screen, label: string) => {
  const a = actions(s).find((x) => x.label === label);
  assert.ok(a, `no "${label}" action`);
  return a;
};

test("every page of the distributor opens, with its details pages, and nothing offered is missing on the server", async () => {
  await sales.saleCreate(env(), randomUUID(), { customerId: "c1", lines: [{ productId: "p1", qty: 2 }] });
  await act("/dist/salesmen", "add", { name: "Ali", code: "S1", wage_amount: "30000", is_active: true });
  const paths = screens.pathsFor("distributor");
  assert.ok(paths.includes("/dist/customers") && paths.includes("/dist/ledger"));
  const seen = new Set<string>();
  const queue: { page: string; params: Record<string, string> }[] = paths.filter((p) => !/\/(view|product|report)$/.test(p)).map((page) => ({ page, params: {} }));
  while (queue.length) {
    const next = queue.shift()!;
    if (seen.has(next.page)) continue;
    seen.add(next.page);
    const s = await view(next.page, next.params);
    assert.ok(s.title, next.page);
    for (const a of actions(s)) {
      if (a.op) assert.ok(paths.includes(next.page), next.page);
      if (a.open && !a.open.page.startsWith("app:")) queue.push({ page: a.open.page, params: a.open.params ?? {} });
    }
    for (const r of rows(s)) if (r.open && !r.open.page.startsWith("app:")) queue.push({ page: r.open.page, params: r.open.params ?? {} });
    JSON.stringify(s);
  }
  for (const p of ["/dist/customers/view", "/dist/catalog/view", "/dist/ledger/view", "/dist/salesmen/view"]) assert.ok(seen.has(p), `${p} was never reached`);
  for (const tab of ["category", "salesman", "customer", "day", "wht", "bookings", "stock"]) await view("/dist/reports", { tab });
  const stock = rows(await view("/dist/reports", { tab: "stock" }));
  assert.ok(rows(await view("/dist/reports/product", stock[0].open!.params)).length);
  assert.ok(figure(await view("/dist/salaries/report", { month: "2026-12" }), "Salaries total"));
});

test("another business's records, a login without the page and an unknown page are refused", async () => {
  await assert.rejects(view("/dist/customers/view", { id: "cx" }), /not found/i);
  assert.equal(rows(await view("/dist/customers")).length, 1);
  await assert.rejects(view("/dist/customers", {}, staff), /permission/i);
  await assert.rejects(view("/dist/salaries", {}, staff), /administrator|page|permission/i);
  await assert.rejects(view("/dist/nothing"), /not available/);
  await assert.rejects(screens.view(env({ ...owner, businessType: "pharmacy" }), "/dist/customers", {}), /not available/);
  await assert.rejects(act("/dist/customers", "drop"), /Unknown/);
});

test("a customer is added once, then edited, checked, deactivated and deleted", async () => {
  const add = action(await view("/dist/customers"), "Add customer");
  const id = randomUUID();
  const typed = { business_name: "New Mart", mobile: "03111234567", location: { lat: 30.19, lng: 71.47, accuracy: 12, source: "device" } };
  const first = await send("/dist/customers", add, typed, id);
  assert.equal(first.open!.params!.id, id);
  assert.equal((await send("/dist/customers", add, typed, id)).message, "Already saved.");
  assert.equal(count("dist_customers", "tenant_id = 't1'"), 2);
  assert.equal(Number(get(`SELECT lat FROM dist_customers WHERE id = ?`, id).lat), 30.19);

  let page = await view("/dist/customers/view", { id });
  assert.ok(!actions(page).some((x) => x.label === "Record ATL check"), "nothing to check without an NTN or CNIC");
  await send("/dist/customers/view", action(page, "Edit"), { owner_name: "Bilal", ntn: "1234567" });
  page = await view("/dist/customers/view", { id });
  await send("/dist/customers/view", action(page, "Record ATL check"));
  page = await view("/dist/customers/view", { id });
  assert.equal(figure(page, "Owner"), "Bilal");
  assert.match(figure(page, "ATL")!, /^active/);
  await send("/dist/customers/view", action(page, "Deactivate"), { reason: "closed shop" });
  assert.equal(get(`SELECT status FROM dist_customers WHERE id = ?`, id).status, "inactive");
  assert.equal((await send("/dist/customers/view", action(page, "Delete"), { reason: "twice entered" })).back, true);
  assert.equal(count("dist_customers", "tenant_id = 't1' AND deleted_at IS NULL"), 1);
});

test("a product, its scheme, a category and a company are saved as typed", async () => {
  const add = action(await view("/dist/catalog"), "Add product");
  const id = randomUUID();
  await send("/dist/catalog", add, { company_id: "co1", code: "p2", name: "Second", trade_price: "55.5", openingQty: "8" }, id);
  assert.deepEqual([get(`SELECT code FROM dist_products WHERE id = ?`, id).code, Number(get(`SELECT stock FROM dist_products WHERE id = ?`, id).stock)], ["P2", 8]);
  let page = await view("/dist/catalog/view", { id });
  await send("/dist/catalog/view", action(page, "Edit"), { trade_price: "60" });
  await send("/dist/catalog/view", action(page, "Add scheme"), { minQty: "10", bonusQty: "1" });
  page = await view("/dist/catalog/view", { id });
  assert.equal(figure(page, "Stock"), "8 box".replace("box", String(get(`SELECT unit FROM dist_products WHERE id = ?`, id).unit)));
  assert.equal(figure(page, "Trade price"), "Rs 60");
  assert.equal(rows(page)[0].title, "Buy 10 get 1 free");
  await send("/dist/catalog/view", action(page, "Delete"));
  assert.equal(rows(await view("/dist/catalog/view", { id })).length, 0);

  await send("/dist/categories", action(await view("/dist/categories"), "Add category"), { name: "One" });
  await send("/dist/categories", action(await view("/dist/categories"), "Add category"), { name: "Two" });
  await send("/dist/categories", action(await view("/dist/categories"), "Move up"));
  assert.deepEqual(rows(await view("/dist/categories")).map((r) => r.title), ["Two", "One"]);
  await send("/dist/companies", action(await view("/dist/companies"), "Edit"), { phone: "0614000000" });
  assert.equal(get(`SELECT phone FROM dist_companies WHERE id = 'co1'`).phone, "0614000000");
});

test("a payment from the ledger is recorded once; a purchase is paid and partly returned", async () => {
  await sales.saleCreate(env(), randomUUID(), { customerId: "c1", lines: [{ productId: "p1", qty: 10 }] });
  const ledger = await view("/dist/ledger/view", { type: "customer", id: "c1" });
  const pay = action(ledger, "Receive payment");
  const pid = randomUUID();
  await send("/dist/ledger/view", pay, { amount: "400" }, pid);
  await send("/dist/ledger/view", pay, { amount: "400" }, pid);
  assert.equal(count("dist_payments"), 1);
  assert.equal(figure(await view("/dist/ledger/view", { type: "customer", id: "c1" }), "Balance"), "Rs 600");

  const bought = randomUUID();
  const { distPurchaseCreate } = await import("@/server/appDist");
  await distPurchaseCreate(env(), bought, { supplierId: "co1", lines: [{ productId: "p1", qty: 5, cost: 80 }] });
  assert.equal(rows(await view("/dist/purchases")).length, 1);
  let doc = await view("/dist/purchases/view", { id: bought });
  await send("/dist/purchases/view", action(doc, "Pay"), { amount: "100" });
  assert.equal(figure(await view("/dist/purchases/view", { id: bought }), "Balance"), "Rs 300");
  doc = await view("/dist/purchases/view", { id: bought });
  const back = action(doc, "Return goods");
  const rid = randomUUID();
  await send("/dist/purchases/view", back, { [back.fields![0].key]: "2", reason: "damaged" }, rid);
  await send("/dist/purchases/view", back, { [back.fields![0].key]: "2", reason: "damaged" }, rid);
  assert.equal(count("dist_docs", "doc_type = 'purchase_return'"), 1);
  assert.equal(Number(get(`SELECT stock FROM dist_products WHERE id = 'p1'`).stock), 43);
});

test("salesmen, salaries, settings and permissions are changed by the administrator", async () => {
  const sid = randomUUID();
  await send("/dist/salesmen", action(await view("/dist/salesmen"), "Add salesman"), { name: "Ali", code: "S1", wage_amount: "31000", user_id: "u-staff", companyIds: ["co1"] }, sid);
  await send("/dist/salesmen/view", action(await view("/dist/salesmen/view", { id: sid }), "Set target"), { amount: "50000", month: "2026-12" });
  assert.equal(count("dist_targets"), 1);
  let pay = await view("/dist/salaries", { month: "2026-12" });
  await send("/dist/salaries", action(pay, "Change"), { amount: "20000" });
  await send("/dist/salaries", action(pay, "Mark paid"));
  pay = await view("/dist/salaries", { month: "2026-12" });
  assert.deepEqual([rows(pay)[0].amount, rows(pay)[0].pill!.text], ["Rs 20,000", "Paid"]);

  const s = await view("/dist/settings");
  const change = actions(s).find((a) => a.args?.group === "Withholding tax")!;
  await send("/dist/settings", change, { "class.retailer.activeRate": "1.5", "wht.enabled": false });
  const saved = JSON.parse(String(get(`SELECT settings FROM dist_config`).settings));
  assert.deepEqual([saved.wht.enabled, saved.wht.classes.retailer.activeRate, saved.wht.classes.retailer.section], [false, 1.5, "236H"]);

  const list = await view("/dist/permissions");
  const user = rows(list)[0].open!.params!;
  await send("/dist/permissions", action(await view("/dist/permissions", user), "Use a preset"), { preset: "supplyman" });
  assert.match(String(get(`SELECT perms FROM dist_user_perms WHERE user_id = 'u-staff'`).perms), /deliveries\.manage/);
});
