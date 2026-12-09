/** The restaurant pages the Android app draws (src/server/appScreens/rest.ts),
 * through the same policy check as the website. */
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
const owner: Caller = { userId: "u-own", role: "owner", tenantId: "t1", businessType: "restaurant" };
const waiter: Caller = { userId: "u-staff", role: "staff", tenantId: "t1", businessType: "restaurant", permissions: null, actions: ["rest.menu", "rest.settings"] };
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
  for (const t of ["t1", "t2"]) run(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, 'restaurant', ?, ?)`, t, t, T, T);
  for (const [id, role] of [["u-own", "owner"], ["u-staff", "staff"]]) run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES (?, 't1', ?, 'x', 'x', ?, 1, ?, ?)`, id, id, role, T, T);
});

const view = (page: string, params: Record<string, string> = {}, caller = owner) => screens.view(env(caller), page, params);
const rows = (s: Screen) => s.sections.flatMap((x) => x.rows ?? []);
const actions = (s: Screen): Action[] => [...(s.actions ?? []), ...s.sections.flatMap((x) => [...(x.actions ?? []), ...(x.rows ?? []).flatMap((r) => r.actions ?? [])])];
const figure = (s: Screen, label: string) => s.sections.flatMap((x) => x.figures ?? []).find((f) => f.label === label)?.value;
const action = (s: Screen, label: string) => {
  const a = actions(s).find((x) => x.label === label);
  assert.ok(a, `no "${label}" action`);
  return a;
};
function send(page: string, a: Action, typed: Values = {}, clientId: string = randomUUID(), caller = owner) {
  const values = Object.fromEntries((a.fields ?? []).filter((f) => f.value !== undefined).map((f) => [f.key, f.value]));
  return screens.act(env(caller), { page, op: a.op, values: { ...values, ...typed }, args: a.args ?? {}, clientId });
}
const add = async (page: string, label: string, typed: Values, id: string = randomUUID()) => send(page, action(await view(page), label), typed, id);

test("a menu is built: category, ingredient, dish with sizes and recipe, deal and offer, each added once", async () => {
  await add("/restaurant/menu/categories", "Add category", { name: "BBQ" });
  const category = get(`SELECT id FROM rest_categories`).id as string;
  await add("/restaurant/inventory", "Add ingredient", { name: "Chicken", unit: "g", cost: "0.8", purchase_unit: "kg", purchase_factor: "1000" });
  const chicken = get(`SELECT id FROM rest_ingredients`).id as string;

  const dish = randomUUID();
  const typed = {
    code: "tk", name: "Tikka", price: "400", category_id: category, variants: [{ name: "Full", price: "700" }, { name: "", price: "" }],
    modifiers: [{ name: "Raita", price: "50" }], recipe: [{ ingredient_id: chicken, qty: "250" }],
  };
  await add("/restaurant/menu", "Add dish", typed, dish);
  assert.equal((await add("/restaurant/menu", "Add dish", typed, dish)).message, "Already saved.");
  assert.deepEqual([count("rest_menu_items"), count("rest_recipe_lines"), get(`SELECT variants FROM rest_menu_items`).variants], [1, 1, '[{"name":"Full","price":700}]']);
  let page = await view("/restaurant/menu/dish", { id: dish });
  assert.equal(figure(page, "Food cost"), "Rs 200");
  await send("/restaurant/menu/dish", action(page, "Mark unavailable"));
  assert.equal(Number(get(`SELECT is_available FROM rest_menu_items`).is_available), 0);
  page = await view("/restaurant/menu/dish", { id: dish });
  await send("/restaurant/menu/dish", action(page, "Edit"), { price: "450" });
  assert.deepEqual([Number(get(`SELECT price FROM rest_menu_items`).price), count("rest_recipe_lines", "deleted_at IS NULL")], [450, 1]);

  await add("/restaurant/deals", "Add deal", { code: "d1", name: "Two Tikka", price: "800", items: [{ dish: `${dish}|Full`, qty: "2" }], days: ["5", "0"] });
  assert.deepEqual([get(`SELECT days FROM rest_deals`).days, JSON.parse(String(get(`SELECT items FROM rest_deals`).items))[0].variant], ["0,5", "Full"]);
  assert.match(rows(await view("/restaurant/deals"))[0].detail!, /2 x Tikka \(Full\).*Sun Fri/);
  await add("/restaurant/offers", "Add offer", { code: "lunch", name: "Lunch", value: "10", applies_to: "category", categories: [category] });
  assert.deepEqual([get(`SELECT target_ids FROM rest_offers`).target_ids, rows(await view("/restaurant/offers"))[0].amount], [JSON.stringify([category]), "10% off"]);
  await send("/restaurant/offers", action(await view("/restaurant/offers"), "Delete"));
  assert.equal(count("rest_offers", "deleted_at IS NULL"), 0);
});

test("stock entered in the purchase unit is counted once; tables and settings are saved", async () => {
  const id = randomUUID();
  await add("/restaurant/inventory", "Add ingredient", { name: "Oil", unit: "ml", purchase_unit: "can", purchase_factor: "5000" }, id);
  const stock = action(await view("/restaurant/inventory/view", { id }), "Stock in / out");
  const move = randomUUID();
  await send("/restaurant/inventory/view", stock, { qty: "2" }, move);
  await send("/restaurant/inventory/view", stock, { qty: "2" }, move);
  assert.deepEqual([Number(get(`SELECT stock FROM rest_ingredients`).stock), count("rest_stock_moves")], [10000, 1]);
  assert.equal(rows(await view("/restaurant/inventory/view", { id })).length, 1);

  await add("/restaurant/tables", "Add table", { name: "1", capacity: "6" });
  await send("/restaurant/tables", action(await view("/restaurant/tables"), "Reserve"));
  assert.equal(rows(await view("/restaurant/tables"))[0].pill!.text, "Reserved");

  const settings = action(await view("/restaurant/settings"), "Change");
  await assert.rejects(send("/restaurant/settings", settings, { rest_tax_cash_rate: "" }), /cash tax rate/);
  await send("/restaurant/settings", settings, { rest_tax_cash_rate: "16", rest_service_charge_taxable: false });
  const after = await view("/restaurant/settings");
  assert.deepEqual([figure(after, "Tax % when paid in cash"), figure(after, "Tax the service charge")], ["16", "No"]);
});

test("every restaurant page opens; a login without the permission cannot change the menu", async () => {
  await add("/restaurant/menu/categories", "Add category", { name: "BBQ" });
  for (const page of screens.pathsFor("restaurant")) {
    if (/\/(dish|view)$/.test(page)) continue;
    assert.ok((await view(page)).title, page);
  }
  for (const dim of ["hour", "category", "dish", "table", "cashier", "deal", "offer"]) await view("/restaurant/reports", { dim });
  const open = await view("/restaurant/menu", {}, waiter);
  assert.equal(open.actions!.some((a) => a.op), false);
  const offered = action(await view("/restaurant/menu"), "Add dish");
  await assert.rejects(send("/restaurant/menu", offered, { code: "x", name: "X", price: "1" }, randomUUID(), waiter), /permission/i);
  assert.equal(count("rest_menu_items"), 0);
});
