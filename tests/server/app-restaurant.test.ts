/** The Android app's restaurant screens (src/server/appRest.ts), through the same policy check as the website. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { sqliteSql } from "./sqliteSql.ts";
import type { Caller } from "@/server/sqlPolicy";
import type { Schema } from "@/server/tenantScope";
import * as app from "@/server/appRest";

const T = "2026-12-08T08:00:00.000Z";
let db: DatabaseSync;
let schema: app.RestEnv["schema"];
const owner: Caller = { userId: "u-own", role: "owner", tenantId: "t1", businessType: "restaurant" };
const waiter: Caller = { userId: "u-staff", role: "staff", tenantId: "t1", businessType: "restaurant", permissions: null, actions: ["rest.discount", "rest.void", "rest.refund"] };
const run = (q: string, ...a: unknown[]) => db.prepare(q).run(...(a as never[]));
const get = (q: string, ...a: unknown[]) => db.prepare(q).get(...(a as never[])) as Record<string, unknown>;
const count = (table: string, where = "1=1") => Number(get(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).n);
const env = (caller = owner): app.RestEnv => ({ sql: sqliteSql(db), caller, schema });

beforeEach(() => {
  db = fullSchemaDb();
  const map: Schema = new Map();
  for (const t of db.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table','view')`).all() as { name: string }[]) {
    map.set(t.name.toLowerCase(), new Set((db.prepare(`SELECT name FROM pragma_table_info('${t.name}')`).all() as { name: string }[]).map((c) => c.name.toLowerCase())));
  }
  schema = { names: new Set(map.keys()), schema: map };
  for (const t of ["t1", "t2"]) run(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, 'restaurant', ?, ?)`, t, t, T, T);
  for (const [id, role] of [["u-own", "owner"], ["u-staff", "staff"]]) run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES (?, 't1', ?, 'x', 'x', ?, 1, ?, ?)`, id, id, role, T, T);
  for (const [id, t, name] of [["tb1", "t1", "1"], ["tb2", "t1", "2"], ["tbx", "t2", "9"]]) run(`INSERT INTO rest_tables (id, tenant_id, name, capacity, status, created_at, updated_at) VALUES (?, ?, ?, 4, 'available', ?, ?)`, id, t, name, T, T);
  for (const [id, t, name, price] of [["m1", "t1", "Burger", 500], ["m2", "t1", "Tea", 100], ["mx", "t2", "Other", 1]] as const) {
    run(`INSERT INTO rest_menu_items (id, tenant_id, code, name, price, is_available, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`, id, t, id, name, price, T, T);
  }
  run(`INSERT INTO settings (key, value, updated_at) VALUES ('t1::rest_tax_cash_rate', '10', ?)`, T);
});

const dish = (menuItemId = "m1", qty = 1) => ({ id: randomUUID(), menuItemId, qty });
const newOrder = (tableId: string | null, lines = [dish("m1", 2), dish("m2")], send = true) => ({
  order: { id: randomUUID(), type: tableId ? ("dine_in" as const) : ("takeaway" as const), tableId },
  lines,
  send,
});

test("an order is saved and sent to the kitchen once, however often the phone sends it", async () => {
  const input = newOrder("tb1");
  const first = await app.saveOrder(env(), input);
  const again = await app.saveOrder(env(), input);
  assert.deepEqual([first.order.id, again.order.id, first.running, first.tickets, again.tickets], [input.order.id, input.order.id, 1100, 1, 0]);
  assert.deepEqual([count("rest_orders"), count("rest_order_items"), count("rest_kots")], [1, 2, 1]);
  assert.equal(first.lines[0].id, input.lines[0].id);
  const floor = await app.floor(env());
  assert.deepEqual([floor.tables.map((t) => t.id), floor.tables[0].status, floor.tables[0].orderId], [["tb1", "tb2"], "order_placed", input.order.id]);
  assert.equal(floor.others.length, 0);
  const menu = await app.menu(env());
  assert.deepEqual(menu.items.map((m) => m.id).sort(), ["m1", "m2"]);
});

test("a second waiter on the same table adds to the order already there", async () => {
  const first = await app.saveOrder(env(), newOrder("tb1"));
  const second = await app.saveOrder(env(waiter), newOrder("tb1", [dish("m2")]));
  assert.deepEqual([second.order.id, second.lines.length, count("rest_orders")], [first.order.id, 3, 1]);
});

test("another business's table and dishes are not found, and nothing is half saved", async () => {
  await assert.rejects(app.saveOrder(env(), newOrder("tbx")), /not found/i);
  await assert.rejects(app.saveOrder(env(), newOrder("tb1", [dish("m1"), dish("mx")])), /not found/i);
  assert.deepEqual([count("rest_orders"), count("rest_order_items"), count("rest_tables", "status <> 'available'")], [0, 0, 0]);
});

test("the kitchen moves dishes along; a repeated step is harmless", async () => {
  const { order } = await app.saveOrder(env(), newOrder("tb1"));
  const [ticket] = (await app.kitchen(env())).tickets;
  const itemIds = (ticket.items as { id: string }[]).map((i) => i.id);
  await app.change(env(), "kitchen", { itemIds, to: "ready" });
  await app.change(env(), "kitchen", { itemIds, to: "ready" });
  assert.equal((await app.floor(env())).tables[0].status, "ready");
  await app.change(env(), "kitchen", { itemIds, to: "served" });
  assert.equal((await app.kitchen(env())).tickets.length, 0);
  assert.equal((await app.order(env(), order.id)).lines[0].status, "served");
});

test("a part payment is not taken twice, and paying again returns the same invoice", async () => {
  const { order } = await app.saveOrder(env(), newOrder("tb1"));
  const preview = await app.billPreview(env(), { orderId: order.id, methods: ["cash"] });
  assert.deepEqual([preview.gross, preview.tax, preview.total, preview.due], [1100, 110, 1210, 1210]);
  const part = { orderId: order.id, paidBefore: 0, payments: [{ method: "cash" as const, amount: 210 }] };
  assert.equal((await app.pay(env(), part)).finalized, false);
  await assert.rejects(app.pay(env(), part), /already received/);
  assert.equal(get(`SELECT paid FROM rest_orders WHERE id = ?`, order.id).paid, 210);
  const rest = { orderId: order.id, paidBefore: 210, payments: [{ method: "cash" as const, amount: 1100 }] };
  const done = await app.pay(env(), rest);
  assert.deepEqual([done.finalized, done.change, done.invoiceNo], [true, 100, 1]);
  assert.deepEqual([(await app.pay(env(), rest)).invoiceNo, count("rest_orders", "invoice_no IS NOT NULL")], [1, 1]);
  assert.equal((await app.floor(env())).tables[0].status, "available");
  const receipt = await app.receipt(env(), order.id);
  assert.deepEqual([receipt.business.name, receipt.total, receipt.lines.length, receipt.payments.length, receipt.table], ["t1", 1210, 2, 2, "1"]);
});

test("a refund is made once and shows in the day's invoices; a waiter without the right is refused", async () => {
  const { order, lines } = await app.saveOrder(env(), newOrder(null));
  await app.pay(env(), { orderId: order.id, paidBefore: 0, payments: [{ method: "card", amount: 1210 }] });
  const input = { orderId: order.id, itemIds: [lines[1].id], reason: "Cold", method: "cash" };
  await assert.rejects(app.refund(env(waiter), randomUUID(), input), /permission/i);
  const id = randomUUID();
  const first = await app.refund(env(), id, input);
  const again = await app.refund(env(), id, input);
  assert.deepEqual([first.repeated, again.repeated, again.total, count("rest_orders", "refund_of IS NOT NULL")], [false, true, first.total, 1]);
  const day = new Date().toISOString().slice(0, 10);
  const list = await app.invoices(env(), { from: day, to: day });
  assert.equal(list.rows.filter((r) => r.refundOf === order.id).length, 1);
});

test("split, merge and move keep every dish", async () => {
  const { order, lines } = await app.saveOrder(env(), newOrder("tb1"));
  const split = randomUUID();
  const parted = await app.change(env(), "split", { orderId: order.id, clientId: split, itemIds: [lines[1].id] });
  await app.change(env(), "split", { orderId: order.id, clientId: split, itemIds: [lines[1].id] });
  assert.deepEqual([(parted as { order: { id: string } }).order.id, count("rest_orders")], [split, 2]);
  assert.equal((await app.floor(env())).others.length, 1);
  await app.change(env(), "merge", { orderId: split, into: order.id });
  await app.change(env(), "move", { orderId: order.id, tableId: "tb2" });
  await app.change(env(), "move", { orderId: order.id, tableId: "tb2" });
  const floor = await app.floor(env());
  assert.deepEqual(floor.tables.map((t) => t.orderId), [null, order.id]);
  assert.equal((await app.order(env(), order.id)).lines.length, 2);
  await assert.rejects(app.change(env(waiter), "cancel-order", { orderId: order.id, reason: "x" }), /permission/i);
});
