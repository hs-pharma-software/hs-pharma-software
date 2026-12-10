/** The Android app's actions on a saved invoice (src/server/appScreens/common-invoice.ts). */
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
import { invoiceCan } from "@/server/appInvoiceCan";

const T = "2026-12-08T08:00:00.000Z";
const PAGE = "/invoices/actions";
let db: DatabaseSync;
let schema: ScreenEnv["schema"];
const shop: Caller = { userId: "u1", role: "owner", tenantId: "t1", businessType: "contractor" };
const other: Caller = { userId: "u2", role: "owner", tenantId: "t2", businessType: "contractor" };
const clerk: Caller = { userId: "u3", role: "staff", tenantId: "t1", businessType: "contractor", permissions: ["invoices"], actions: ["invoice.edit", "invoice.delete"] };
const run = (q: string, ...a: unknown[]) => db.prepare(q).run(...(a as never[]));
const one = (q: string) => db.prepare(q).get() as Record<string, unknown>;
const env = (caller: Caller): ScreenEnv => ({ sql: sqliteSql(db), caller, schema });
const send = (caller: Caller, op: string, args: Record<string, unknown>, values: Record<string, unknown> = {}, clientId: string = randomUUID()) =>
  screens.act(env(caller), { page: PAGE, op, args, values, clientId });

beforeEach(() => {
  db = fullSchemaDb();
  const map: Schema = new Map();
  for (const t of db.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table','view')`).all() as { name: string }[]) {
    map.set(t.name.toLowerCase(), new Set((db.prepare(`SELECT name FROM pragma_table_info('${t.name}')`).all() as { name: string }[]).map((c) => c.name.toLowerCase())));
  }
  schema = { names: new Set(map.keys()), schema: map };
  for (const [t, u] of [["t1", "u1"], ["t2", "u2"]]) {
    run(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, 'contractor', ?, ?)`, t, t, T, T);
    run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x', 'owner', 1, ?, ?)`, u, t, u, T, T);
  }
  run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES ('u3', 't1', 'u3', 'x', 'x', 'staff', 1, ?, ?)`, T, T);
  run(`INSERT INTO products (id, tenant_id, name, packing, created_at, updated_at) VALUES ('p1', 't1', 'Cable 7/29', 1, ?, ?)`, T, T);
  run(`INSERT INTO product_batches (id, tenant_id, product_id, batch_no, qty, purchase_price, created_at, updated_at) VALUES ('b1', 't1', 'p1', 'A', 7, 100, ?, ?)`, T, T);
  run(`INSERT INTO invoices (id, tenant_id, invoice_no, date, total, payable, paid, balance, created_at, updated_at) VALUES ('i1', 't1', 12, '2026-12-08', 450, 450, 100, 350, ?, ?)`, T, T);
  run(`INSERT INTO invoice_items (id, tenant_id, invoice_id, product_id, batch_no, qty, bonus_qty, purchase_price, sale_price, total, created_at, updated_at) VALUES ('x1', 't1', 'i1', 'p1', 'A', 3, 0, 100, 150, 450, ?, ?)`, T, T);
});

test("mark paid records the balance once", async () => {
  const id = randomUUID();
  const done = await send(shop, "markPaid", { id: "i1" }, {}, id);
  assert.match(done.message!, /Rs 350/);
  await send(shop, "markPaid", { id: "i1" }, {}, id);
  assert.deepEqual({ ...one(`SELECT paid, balance FROM invoices WHERE id = 'i1'`) }, { paid: 450, balance: 0 });
  await assert.rejects(send(shop, "markPaid", { id: "i1" }), /already paid/);
});

test("delete puts the stock back, keeps the reason and happens once", async () => {
  const id = randomUUID();
  const done = await send(shop, "delete", { id: "i1" }, { reason: "Entered twice" }, id);
  assert.equal(done.back, true);
  await send(shop, "delete", { id: "i1" }, {}, id);
  assert.equal(one(`SELECT qty FROM product_batches WHERE id = 'b1'`).qty, 10);
  assert.ok(one(`SELECT deleted_at FROM invoices WHERE id = 'i1'`).deleted_at);
  await assert.rejects(send(shop, "delete", { id: "i1" }), /not found/);
  assert.equal(one(`SELECT qty FROM product_batches WHERE id = 'b1'`).qty, 10);
});

test("a delivery challan is issued and its date changed", async () => {
  assert.match((await send(shop, "challan", { id: "i1" }, { date: "2026-12-09" })).message!, /issued/);
  assert.equal(one(`SELECT delivery_challan_date AS d FROM invoices WHERE id = 'i1'`).d, "2026-12-09");
  assert.match((await send(shop, "challan", { id: "i1" }, { date: "2026-12-10" })).message!, /changed/);
  await assert.rejects(send(shop, "challan", { id: "i1" }, { date: "" }), /date/);
});

test("another business, or a login without the permission, changes nothing", async () => {
  for (const op of ["markPaid", "delete", "challan"]) {
    await assert.rejects(send(other, op, { id: "i1" }, { date: "2026-12-09" }), /not found/);
    await assert.rejects(send(clerk, op, { id: "i1" }, { date: "2026-12-09" }), /permission/);
  }
  assert.deepEqual({ ...one(`SELECT balance, deleted_at, delivery_challan_date FROM invoices WHERE id = 'i1'`) }, { balance: 350, deleted_at: null, delivery_challan_date: null });
});

test("the app is told only the actions this invoice and login have", () => {
  const bill = { type: "general", balance: 350, isReturn: false, isDraft: false };
  const all = invoiceCan(shop, bill);
  assert.ok(all.markPaid && all.edit && all.delete && all.clone && all.challan);
  assert.equal(invoiceCan(shop, { ...bill, balance: 0 }).markPaid, false);
  const pharmacy = invoiceCan({ ...shop, businessType: "retail_pharmacy" }, bill);
  assert.ok(pharmacy.markPaid && pharmacy.edit && !pharmacy.challan && !pharmacy.clone && !pharmacy.warranty);
  const surgery = invoiceCan(shop, { ...bill, type: "hospital_surgery" });
  assert.ok(surgery.markPaid && !surgery.edit && !surgery.delete);
  const limited = invoiceCan(clerk, bill);
  assert.ok(!limited.markPaid && !limited.edit && !limited.delete);
});
