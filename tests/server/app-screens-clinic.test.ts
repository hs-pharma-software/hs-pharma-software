/** A clinic's pages the Android app draws (src/server/appScreens/clinic.ts),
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
const owner: Caller = { userId: "u-own", role: "owner", tenantId: "t1", businessType: "clinic" };
const doctorLogin: Caller = { userId: "u-doc", role: "staff", tenantId: "t1", businessType: "clinic", permissions: ["clinic_consultations", "clinic_appointments"], actions: [] };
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
  for (const t of ["t1", "t2"]) run(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, 'clinic', ?, ?)`, t, t, T, T);
  for (const [id, role] of [["u-own", "owner"], ["u-doc", "staff"]]) run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES (?, 't1', ?, 'x', 'x', ?, 1, ?, ?)`, id, id, role, T, T);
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

test("a patient is booked, seen, given a prescription and tests, and billed, each step once", async () => {
  await send("/clinic/doctors", action(await view("/clinic/doctors"), "Add doctor"), { name: "Sara Khan", consultation_fee: "1000", follow_up_fee: "500", available_days: ["Mon", "Tue"] });
  const doctor = get(`SELECT id FROM clinic_doctors`).id as string;
  assert.equal(get(`SELECT available_days FROM clinic_doctors`).available_days, '["Mon","Tue"]');
  await send("/clinic/patients", action(await view("/clinic/patients"), "Add patient"), { name: "Bilal Ahmed", phone: "0300111", gender: "Male", age: "30" });
  const patient = get(`SELECT id, mrn FROM clinic_patients`);
  assert.match(String(patient.mrn), /^MRN-/);
  await send("/clinic/services", action(await view("/clinic/services"), "Add service"), { name: "CBC", category: "lab", rate: "600" });
  await send("/clinic/services", action(await view("/clinic/services"), "Add service"), { name: "Chest X-Ray", category: "radiology", rate: "900" });
  const lab = get(`SELECT id FROM clinic_services WHERE name = 'CBC'`).id as string;
  const xray = get(`SELECT id FROM clinic_services WHERE name = 'Chest X-Ray'`).id as string;

  const bookId = randomUUID();
  const book = { patient_id: patient.id, doctor_id: doctor, date: "2026-12-09", reason: "Fever" };
  await send("/clinic/appointments", action(await view("/clinic/appointments", { date: "2026-12-09" }), "Book appointment"), book, bookId);
  await send("/clinic/appointments", action(await view("/clinic/appointments", { date: "2026-12-09" }), "Book appointment"), book, bookId);
  assert.deepEqual([count("clinic_appointments"), Number(get(`SELECT token_no FROM clinic_appointments`).token_no)], [1, 1]);

  let page = await view("/clinic/appointments", { date: "2026-12-09" }, doctorLogin);
  await send("/clinic/appointments", action(page, "Arrived"), {}, randomUUID(), doctorLogin);
  assert.equal(get(`SELECT status FROM clinic_appointments`).status, "arrived");
  const startId = randomUUID();
  const started = await send("/clinic/appointments", action(page, "Start consultation"), {}, startId, doctorLogin);
  await send("/clinic/appointments", action(page, "Start consultation"), {}, startId, doctorLogin);
  assert.equal(count("clinic_consultations"), 1);
  assert.equal(get(`SELECT status FROM clinic_appointments`).status, "in_consultation");
  const cid = started.open!.params!.id;

  page = await view("/clinic/consultation", { id: cid }, doctorLogin);
  await send("/clinic/consultation", action(page, "Edit notes"), { diagnosis: "Viral fever", vitals: "BP 120/80", advice: "Rest" }, randomUUID(), doctorLogin);
  assert.equal(get(`SELECT diagnosis FROM clinic_consultations`).diagnosis, "Viral fever");
  await send("/clinic/consultation", action(page, "Order test or service"), { service: lab }, randomUUID(), doctorLogin);
  await send("/clinic/consultation", action(page, "Order test or service"), { service: xray, priority: "urgent" }, randomUUID(), doctorLogin);
  const rxId = randomUUID();
  const rx = { items: [{ product_name: "Panadol", dose: "500 mg", frequency: "TDS", duration: "3 days", qty: "9" }, { product_name: "", dose: "" }], notes: "After meals" };
  await send("/clinic/consultation", action(page, "Add prescription"), rx, rxId, doctorLogin);
  await send("/clinic/consultation", action(page, "Add prescription"), rx, rxId, doctorLogin);
  assert.deepEqual([count("clinic_orders"), count("clinic_prescriptions"), count("clinic_rx_items")], [2, 1, 1]);

  // The lab and radiology desks work what was ordered.
  const labDesk = await view("/clinic/lab");
  assert.equal(rows(labDesk).length, 1);
  await send("/clinic/lab", action(labDesk, "Sample collected"), {});
  await send("/clinic/lab", action(await view("/clinic/lab"), "Enter result"), { p_hb: "9.1", p_tlc: "7" });
  assert.equal(get(`SELECT status FROM clinic_orders WHERE name = 'CBC'`).status, "reported");
  const radDesk = await view("/clinic/radiology");
  await send("/clinic/radiology", action(radDesk, "Write report"), { findings: "Clear lungs", impression: "Normal chest" });
  assert.equal(get(`SELECT status FROM clinic_orders WHERE name = 'Chest X-Ray'`).status, "reported");

  // The consultant's login has no Invoices: no fees, no billing. The owner bills once.
  page = await view("/clinic/consultation", { id: cid }, doctorLogin);
  assert.ok(!actions(page).some((a) => a.label === "Bill the visit"));
  assert.ok(!page.sections.some((s) => s.title === "Bill"));
  page = await view("/clinic/consultation", { id: cid });
  const billId = randomUUID();
  await send("/clinic/consultation", action(page, "Bill the visit"), { paid: "1000" }, billId);
  assert.equal((await send("/clinic/consultation", action(page, "Bill the visit"), { paid: "1000" }, billId)).message, "Already saved.");
  assert.deepEqual([count("invoices"), Number(get(`SELECT payable FROM invoices`).payable), Number(get(`SELECT balance FROM invoices`).balance)], [1, 2500, 1500]);
  await assert.rejects(send("/clinic/consultation", { label: "x", op: "bill", args: { id: cid } }, {}, randomUUID(), doctorLogin), /does not bill|nothing to bill/i);
});

test("the clinic saves its own details for slips and reports", async () => {
  const page = await view("/clinic/settings/profile");
  await send("/clinic/settings/profile", action(page, "Edit details"), { name: "Al-Shifa clinic", address: "Main Road", contact: "0300-1234567", phc: "PHC-77" });
  const after = await view("/clinic/settings/profile");
  const fig = (l: string) => after.sections.flatMap((x) => x.figures ?? []).find((f) => f.label === l)?.value;
  assert.equal(fig("Name"), "Al-Shifa clinic");
  assert.equal(fig("PHC registration"), "PHC-77");
  await assert.rejects(send("/clinic/settings/profile", action(after, "Edit details"), { name: "" }), /name/i);
});

test("another business's consultation is never reached", async () => {
  run(`INSERT INTO clinic_patients (id, tenant_id, name, created_at, updated_at) VALUES ('p2', 't2', 'Other', ?, ?)`, T, T);
  run(`INSERT INTO clinic_consultations (id, tenant_id, patient_id, date, created_at, updated_at) VALUES ('c2', 't2', 'p2', '2026-12-08', ?, ?)`, T, T);
  await assert.rejects(view("/clinic/consultation", { id: "c2" }), /not found/i);
  assert.equal(rows(await view("/clinic/consultations")).length, 0);
});
