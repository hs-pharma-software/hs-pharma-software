/** Distributor sales, bookings and deliveries from the Android app
 * (src/server/appDistSales.ts), through the same policy check as the website. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { sqliteSql } from "./sqliteSql.ts";
import type { Caller } from "@/server/sqlPolicy";
import type { Schema } from "@/server/tenantScope";
import { contextOf, storeOver, type DistEnv } from "@/server/appDist";
import * as app from "@/server/appDistSales";

const T = "2026-12-08T08:00:00.000Z";
let db: DatabaseSync;
let schema: DistEnv["schema"];
const owner: Caller = { userId: "u-own", role: "owner", tenantId: "t1", businessType: "distributor" };
const staff: Caller = { userId: "u-staff", role: "staff", tenantId: "t1", businessType: "distributor", permissions: null };
const run = (q: string, ...a: unknown[]) => db.prepare(q).run(...(a as never[]));
const get = (q: string, ...a: unknown[]) => db.prepare(q).get(...(a as never[])) as Record<string, unknown>;
const count = (table: string, where = "1=1") => Number(get(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).n);
const stock = () => Number(get(`SELECT stock FROM dist_products WHERE id = 'p1'`).stock);
const env = (caller = owner): DistEnv => ({ sql: sqliteSql(db), caller, schema });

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

const sale = (extra: Record<string, unknown> = {}) => ({ customerId: "c1", lines: [{ productId: "p1", qty: 10 }], ...extra });

test("the sales catalogue holds only this business's customers and products, and no costs", async () => {
  const c = await app.salesCatalog(env());
  assert.deepEqual([c.customers.map((x) => x.id), c.products.map((x) => x.id)], [["c1"], ["p1"]]);
  assert.equal(c.products[0].price, 100);
  assert.equal("cost" in c.products[0], false);
  assert.equal(c.can["invoices.create"], true);
});

test("preview matches the invoice and writes nothing; a sale posts once however often it is sent", async () => {
  const input = sale({ lines: [{ productId: "p1", qty: 10, discPct: 10 }], payments: [{ method: "cash", amount: 400 }] });
  const preview = await app.salePreview(env(), input);
  assert.equal(preview.payable, 900, "the discount % is in the preview");
  assert.deepEqual([count("dist_docs"), stock()], [0, 50]);
  const id = randomUUID();
  const first = await app.saleCreate(env(), id, input);
  const again = await app.saleCreate(env(), id, input);
  assert.deepEqual([first.repeated, again.repeated, again.no, first.total, first.balance], [false, true, first.no, 900, 500]);
  assert.deepEqual([stock(), count("dist_payments"), count("dist_stock_moves")], [40, 1, 1]);
  const view = await app.docView(env(), id);
  assert.deepEqual([view.doc.payable, view.items[0].returnable, view.doc.mobile], [900, 10, "03001234567"]);
  assert.equal((await app.docList(env(), {})).rows.length, 1);
});

test("the website sale form's total takes the discount percentages, as the saved invoice does", async () => {
  const store = storeOver(env(), env().sql, await contextOf(env()), randomUUID);
  const lines = [{ productId: "p1", qty: 10, discPct: 10, extraDiscPct: 5, discount: 5, bonusQty: 0 }];
  const preview = await store.previewWht("c1", lines);
  assert.deepEqual([preview.goods, preview.payable], [850, 850]);
  const saved = await app.saleCreate(env(), randomUUID(), sale({ lines }));
  assert.equal(saved.total, preview.payable);
});

test("a sale that cannot be filled changes nothing; another business's customer is not found", async () => {
  await assert.rejects(app.saleCreate(env(), randomUUID(), sale({ lines: [{ productId: "p1", qty: 99 }] })), /in stock/);
  await assert.rejects(app.saleCreate(env(), randomUUID(), sale({ customerId: "cx" })), /not found/i);
  await assert.rejects(app.saleCreate(env(staff), randomUUID(), sale()), /permission/i);
  assert.deepEqual([count("dist_docs"), stock()], [0, 50]);
});

test("a payment and a return are each recorded once", async () => {
  const id = randomUUID();
  await app.saleCreate(env(), id, sale());
  const pay = randomUUID();
  await app.salePayment(env(), pay, { docId: id, amount: 300, method: "bank" });
  assert.equal((await app.salePayment(env(), pay, { docId: id, amount: 300, method: "bank" })).repeated, true);
  assert.deepEqual([count("dist_payments"), Number(get(`SELECT balance FROM dist_docs WHERE id = ?`, id).balance)], [1, 700]);
  const item = (await app.docView(env(), id)).items[0].id;
  const back = randomUUID();
  const r = { invoiceId: id, lines: [{ itemId: item, qty: 4 }], reason: "damaged" };
  await app.saleReturn(env(), back, r);
  assert.equal((await app.saleReturn(env(), back, r)).repeated, true);
  assert.deepEqual([stock(), count("dist_docs", "doc_type = 'sale_return'")], [44, 1]);
  await assert.rejects(app.saleReturn(env(), randomUUID(), { ...r, lines: [{ itemId: item, qty: 7 }] }), /can still be returned/);
  assert.equal(stock(), 44);
});

test("booking: saved once, submitted, proceeded, invoiced once, delivered and paid", async () => {
  const ref = randomUUID();
  const input = { customerId: "c1", lines: [{ productId: "p1", qty: 5 }], notes: "morning" };
  assert.equal((await app.bookingPreview(env(), input)).payable, 500);
  assert.equal(count("dist_bookings"), 0);
  const made = await app.bookingCreate(env(), ref, input, true);
  const again = await app.bookingCreate(env(), ref, input, true);
  assert.deepEqual([made.status, made.submitError, again.id, count("dist_bookings"), stock()], ["pending_approval", null, made.id, 1, 50]);
  await assert.rejects(app.bookingStep(env(), made.id, "reject", ""), /reason/i);
  await app.bookingStep(env(), made.id, "approve", "");
  assert.equal((await app.convertPreview(env(), made.id)).payable, 500);
  const inv = await app.bookingConvert(env(), made.id, { paid: 200, method: "cash" });
  const repeat = await app.bookingConvert(env(), made.id, { paid: 200, method: "cash" });
  assert.deepEqual([inv.balance, repeat.repeated, repeat.id, stock(), count("dist_payments")], [300, true, inv.id, 45, 1]);
  const view = await app.bookingView(env(), made.id);
  assert.deepEqual([view.booking.status, view.booking.party, view.booking.invoiceId, view.can.cancel], ["converted", "City Store", inv.id, false]);

  assert.equal((await app.deliveryList(env(), "open")).rows[0].status, "");
  await app.deliveryStep(env(), inv.id, "collect");
  await app.deliveryStep(env(), inv.id, "deliver");
  await assert.rejects(app.deliveryStep(env(), inv.id, "settle"), /still due/);
  await app.salePayment(env(), randomUUID(), { docId: inv.id, amount: 300, method: "cash", settle: true });
  assert.equal((await app.deliveryList(env(), "open")).rows.length, 0);
  assert.equal((await app.deliveryList(env(), "settled")).rows[0].balance, 0);
});

test("a salesman without a location keeps the booking as a draft and is told why", async () => {
  run(`INSERT INTO dist_salesmen (id, tenant_id, code, name, user_id, is_active, created_at, updated_at) VALUES ('sm1', 't1', 'S1', 'Ali', 'u-staff', 1, ?, ?)`, T, T);
  run(`INSERT INTO dist_user_perms (id, tenant_id, user_id, perms, created_at, updated_at) VALUES ('up1', 't1', 'u-staff', ?, ?, ?)`, JSON.stringify(["customers.view", "catalog.view", "bookings.create", "bookings.submit"]), T, T);
  const made = await app.bookingCreate(env(staff), randomUUID(), { customerId: "c1", lines: [{ productId: "p1", qty: 1 }] }, true);
  assert.equal(made.status, "draft");
  assert.match(String(made.submitError), /location sharing/i);
  assert.equal((await app.bookingList(env(staff), {})).rows.length, 1);
  assert.equal((await app.salesCatalog(env(staff))).salesman?.id, "sm1");
  assert.equal((await app.bookingCheck(env(staff), "c1")).required, false);
  await assert.rejects(app.bookingStep(env(staff), made.id, "approve", ""), /permission/i);
});

test("documents are dated by the business's day, not the server's UTC day", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T21:30:00Z") });
  const id = randomUUID();
  await app.saleCreate(env(), id, sale());
  assert.equal(get(`SELECT date FROM dist_docs WHERE id = ?`, id).date, "2027-01-01");
});
