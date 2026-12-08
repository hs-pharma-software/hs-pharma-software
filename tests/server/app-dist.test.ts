/** Distributor purchases from the Android app (src/server/appDist.ts): the
 * website's store, through the same policy check and business rewrite. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { sqliteSql } from "./sqliteSql.ts";
import type { Caller } from "@/server/sqlPolicy";
import type { Schema } from "@/server/tenantScope";
import { distCatalog, distDuty, distDutyEvent, distLinkBarcode, distPurchaseCreate, distPurchasePreview, type DistEnv } from "@/server/appDist";

const T = "2026-12-08T08:00:00.000Z";
let db: DatabaseSync;
let schema: DistEnv["schema"];
const owner: Caller = { userId: "u-own", role: "owner", tenantId: "t1", businessType: "distributor" };
const staff: Caller = { userId: "u-staff", role: "staff", tenantId: "t1", businessType: "distributor", permissions: null };
const run = (q: string, ...a: unknown[]) => db.prepare(q).run(...(a as never[]));
const get = (q: string, ...a: unknown[]) => db.prepare(q).get(...(a as never[])) as Record<string, unknown>;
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
  for (const [id, t] of [["co1", "t1"], ["co2", "t2"]]) run(`INSERT INTO dist_companies (id, tenant_id, code, name, created_at, updated_at) VALUES (?, ?, ?, 'Company', ?, ?)`, id, t, id, T, T);
  for (const [id, t, co, barcode] of [["p1", "t1", "co1", "8961101"], ["p2", "t1", "co1", null], ["px", "t2", "co2", "999"]]) {
    run(`INSERT INTO dist_products (id, tenant_id, company_id, code, barcode, name, unit, trade_price, cost, stock, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'box', 120, 100, 5, ?, ?)`, id, t, co, `C-${id}`, barcode, `Item ${id}`, T, T);
  }
});

const input = (extra: Record<string, unknown> = {}) => ({ supplierId: "co1", lines: [{ productId: "p1", qty: 10, bonusQty: 2, cost: 100, batchNo: "B1", expiry: "2028-01-31" }], ...extra });

test("the catalogue holds only this business's companies and products", async () => {
  const c = await distCatalog(env());
  assert.deepEqual(c.products.map((p) => p.id).sort(), ["p1", "p2"]);
  assert.deepEqual(c.companies.map((x) => x.id), ["co1"]);
  assert.equal(c.can["purchases.create"], true);
});

test("preview gives the figures and writes nothing", async () => {
  const p = await distPurchasePreview(env(), input());
  assert.equal(p.total, 1000);
  assert.equal(Number(get(`SELECT COUNT(*) AS n FROM dist_docs`).n), 0);
  assert.equal(Number(get(`SELECT stock FROM dist_products WHERE id = 'p1'`).stock), 5);
});

test("a purchase posts once however often it is sent", async () => {
  const id = randomUUID();
  const first = await distPurchaseCreate(env(), id, input({ payments: [{ method: "cash", amount: 400 }] }));
  assert.equal(first.repeated, false);
  assert.equal(first.balance, 600);
  const again = await distPurchaseCreate(env(), id, input({ payments: [{ method: "cash", amount: 400 }] }));
  assert.deepEqual([again.repeated, again.no, again.total], [true, first.no, first.total]);
  assert.equal(Number(get(`SELECT stock FROM dist_products WHERE id = 'p1'`).stock), 17, "10 bought + 2 bonus, once");
  assert.equal(Number(get(`SELECT COUNT(*) AS n FROM dist_payments`).n), 1);
  assert.equal(Number(get(`SELECT COUNT(*) AS n FROM dist_stock_moves`).n), 1);
});

test("a refused purchase changes nothing", async () => {
  await assert.rejects(distPurchaseCreate(env(), randomUUID(), input({ lines: [{ productId: "p1", qty: 1, cost: 100 }, { productId: "px", qty: 1, cost: 1 }] })), /not found/i);
  assert.equal(Number(get(`SELECT COUNT(*) AS n FROM dist_docs`).n), 0);
  assert.equal(Number(get(`SELECT stock FROM dist_products WHERE id = 'p1'`).stock), 5);
});

test("staff need the distributor permission", async () => {
  await assert.rejects(distPurchaseCreate(env(staff), randomUUID(), input()), /permission/i);
});

test("another kind of business is refused", async () => {
  await assert.rejects(distCatalog(env({ ...owner, businessType: "retail_pharmacy" })), /Distributor/);
});

test("an unknown barcode is linked to a product without one, never taken from another", async () => {
  await distLinkBarcode(env(), "p2", "5000112");
  assert.equal(get(`SELECT barcode FROM dist_products WHERE id = 'p2'`).barcode, "5000112");
  await assert.rejects(distLinkBarcode(env(), "p2", "123"), /already has the barcode/);
  await assert.rejects(distLinkBarcode(env(), "px", "123"), /not found/i);
  await assert.rejects(distLinkBarcode(env(staff), "p2", "5000112"), /permission/i);
});

test("duty and the stationary alert work through the same checks, for a staff salesman and the owner", async () => {
  run(`INSERT INTO dist_salesmen (id, tenant_id, code, name, user_id, is_active, created_at, updated_at) VALUES ('sm1', 't1', 'S1', 'Ali', 'u-staff', 1, ?, ?)`, T, T);
  await distDutyEvent(env(staff), "start", undefined);
  const points = Array.from({ length: 12 }, (_, i) => ({ lat: 31.5, lng: 74.3, accuracy: 10, deviceAt: `d${i}`, ageSeconds: 330 - i * 30 }));
  const sent = (await distDutyEvent(env(staff), "points", points)) as { accepted: number; alerts: unknown[] };
  assert.deepEqual([sent.accepted, sent.alerts.length], [12, 1]);
  const mine = await distDuty(env(staff));
  assert.equal(mine.salesman?.onDuty, true);
  assert.equal(mine.alerts, null, "a salesman does not see the team's alerts");
  const seen = await distDuty(env());
  assert.equal(seen.alerts?.[0].salesman, "Ali");
  assert.equal(seen.team[0].state, "live");
  await distDutyEvent(env(staff), "stop", undefined);
  assert.equal((await distDuty(env(staff))).salesman?.onDuty, false);
});
