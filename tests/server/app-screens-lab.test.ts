/** The diagnostic lab's pages the Android app draws (src/server/appScreens/lab.ts),
 * through the same policy check as the website, with the website's own functions. */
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
const owner: Caller = { userId: "u-own", role: "owner", tenantId: "t1", businessType: "lab" };
const tech: Caller = { userId: "u-tech", role: "staff", tenantId: "t1", businessType: "lab", permissions: ["lab_samples"], actions: [] };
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
  for (const t of ["t1", "t2"]) run(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, 'lab', ?, ?)`, t, t, T, T);
  for (const [id, role] of [["u-own", "owner"], ["u-tech", "staff"]]) run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES (?, 't1', ?, 'x', 'x', ?, 1, ?, ?)`, id, id, role, T, T);
});

const view = (page: string, params: Record<string, string> = {}, caller = owner) => screens.view(env(caller), page, params);
const rows = (s: Screen) => s.sections.flatMap((x) => x.rows ?? []);
const actions = (s: Screen): Action[] => [...(s.actions ?? []), ...s.sections.flatMap((x) => [...(x.actions ?? []), ...(x.rows ?? []).flatMap((r) => r.actions ?? [])])];
const action = (s: Screen, label: string) => {
  const a = actions(s).find((x) => x.label === label);
  assert.ok(a, `no "${label}" action`);
  return a;
};
function send(page: string, a: Action, typed: Values = {}, clientId: string = randomUUID(), caller = owner) {
  const values = Object.fromEntries((a.fields ?? []).filter((f) => f.value !== undefined).map((f) => [f.key, f.value]));
  return screens.act(env(caller), { page, op: a.op, values: { ...values, ...typed }, args: a.args ?? {}, clientId });
}

test("a lab visit goes from reception through sample, result and verification to a paid bill, each step once", async () => {
  await send("/lab/tests", action(await view("/lab/tests"), "Add test"), { name: "CBC", rate: "800", section: "Haematology", sample_type: "Blood" });
  await send("/lab/tests", action(await view("/lab/tests"), "Add test"), { name: "Blood Sugar", rate: "200", unit: "mg/dl", ref_range: "70-140" });
  const [cbc, sugar] = ["CBC", "Blood Sugar"].map((n) => get(`SELECT id FROM clinic_services WHERE name = ?`, n).id as string);

  const id = randomUUID();
  const typed = { new_name: "Ali Raza", new_gender: "Male", new_age: "40", tests: [cbc, sugar], priority: "urgent", paid: "500" };
  const first = await send("/lab/reception", action(await view("/lab/reception"), "New lab visit"), typed, id);
  assert.match(first.message!, /^Visit LV-\d{8}-001 saved/);
  assert.equal((await send("/lab/reception", action(await view("/lab/reception"), "New lab visit"), typed, id)).message, "Already saved.");
  assert.deepEqual([count("lab_visits"), count("clinic_patients"), count("clinic_orders"), count("invoices")], [1, 1, 2, 1]);
  const visitId = first.open!.params!.id;

  let page = await view("/lab/visit", { id: visitId });
  assert.deepEqual([page.sections[0].figures!.find((f) => f.label === "Due")?.value], ["Rs 500"]);
  assert.equal(rows(await view("/lab/reception"))[0].title, "Ali Raza");

  // The technologist enters a panel and a single value; a login without the pathologist page cannot verify.
  await send("/lab/visit", action(page, "Samples collected"), {}, randomUUID(), tech);
  page = await view("/lab/visit", { id: visitId });
  const cbcRow = rows(page).find((r) => r.title === "CBC")!;
  const enter = cbcRow.actions!.find((a) => a.label === "Enter result")!;
  assert.ok(enter.fields!.length > 10);
  await send("/lab/visit", enter, { p_hb: "9.0", p_tlc: "7.5" }, randomUUID(), tech);
  const sugarEnter = rows(page).find((r) => r.title === "Blood Sugar")!.actions!.find((a) => a.label === "Enter result")!;
  await send("/lab/visit", sugarEnter, { value: "180" }, randomUUID(), tech);
  assert.equal(get(`SELECT flag FROM clinic_orders WHERE name = 'Blood Sugar'`).flag, "H");
  assert.equal(count("clinic_orders", "status = 'performed'"), 2);
  page = await view("/lab/visit", { id: visitId });
  await assert.rejects(send("/lab/visit", { label: "x", op: "verify", args: { id: visitId } }, {}, randomUUID(), tech), /does not have this/);
  assert.equal(rows(await view("/lab/verify"))[0].title, "Ali Raza");

  const verifyId = randomUUID();
  await send("/lab/visit", action(page, "Verify and release"), { note: "Correlate clinically" }, verifyId);
  assert.equal((await send("/lab/visit", action(page, "Verify and release"), {}, verifyId)).message, "Already saved.");
  assert.equal(count("clinic_orders", "status = 'reported'"), 2);
  assert.equal(rows(await view("/lab/reports")).length, 1);

  page = await view("/lab/visit", { id: visitId });
  assert.match(action(page, "Open online report").url!, /\/report\/\?t=/);
  const payId = randomUUID();
  await send("/lab/visit", action(page, "Receive payment"), { amount: "500" }, payId);
  await send("/lab/visit", action(page, "Receive payment"), { amount: "500" }, payId);
  assert.deepEqual([Number(get(`SELECT paid FROM invoices`).paid), Number(get(`SELECT balance FROM invoices`).balance)], [1000, 0]);
  const bills = await view("/lab/bills");
  assert.equal(rows(bills)[0].pill!.text, "Paid");
});

test("the lab saves its own details for slips and reports", async () => {
  const page = await view("/lab/profile");
  await send("/lab/profile", action(page, "Edit details"), { name: "Al-Shifa lab", address: "Main Road", contact: "0300-1234567", phc: "PHC-77" });
  const after = await view("/lab/profile");
  const fig = (l: string) => after.sections.flatMap((x) => x.figures ?? []).find((f) => f.label === l)?.value;
  assert.equal(fig("Name"), "Al-Shifa lab");
  assert.equal(fig("PHC registration"), "PHC-77");
  await assert.rejects(send("/lab/profile", action(after, "Edit details"), { name: "" }), /name/i);
});

test("another business's visits are never reached", async () => {
  run(`INSERT INTO clinic_patients (id, tenant_id, name, created_at, updated_at) VALUES ('p2', 't2', 'Other', ?, ?)`, T, T);
  run(`INSERT INTO lab_visits (id, tenant_id, visit_no, patient_id, priority, status, created_at, updated_at) VALUES ('v2', 't2', 'LV-20261208-001', 'p2', 'routine', 'registered', ?, ?)`, T, T);
  await assert.rejects(view("/lab/visit", { id: "v2" }), /not found/i);
  assert.equal(rows(await view("/lab/samples")).length, 0);
});
