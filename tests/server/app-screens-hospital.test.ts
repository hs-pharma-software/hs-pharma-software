/** A hospital's and a radiology centre's pages the Android app draws
 * (src/server/appScreens/hospital.ts, radiology.ts), through the same policy
 * check as the website, with the website's own functions. */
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
const hospital: Caller = { userId: "u-own", role: "owner", tenantId: "t1", businessType: "hospital" };
const centre: Caller = { userId: "u-own", role: "owner", tenantId: "t3", businessType: "radiology_center" };
const run = (q: string, ...a: unknown[]) => db.prepare(q).run(...(a as never[]));
const get = (q: string, ...a: unknown[]) => db.prepare(q).get(...(a as never[])) as Record<string, unknown>;
const count = (table: string, where = "1=1") => Number(get(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).n);
const env = (caller: Caller): ScreenEnv => ({ sql: sqliteSql(db), caller, schema });

beforeEach(() => {
  db = fullSchemaDb();
  const map: Schema = new Map();
  for (const t of db.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table','view')`).all() as { name: string }[]) {
    map.set(t.name.toLowerCase(), new Set((db.prepare(`SELECT name FROM pragma_table_info('${t.name}')`).all() as { name: string }[]).map((c) => c.name.toLowerCase())));
  }
  schema = { names: new Set(map.keys()), schema: map };
  for (const [t, type] of [["t1", "hospital"], ["t2", "hospital"], ["t3", "radiology_center"]]) run(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, t, t, type, T, T);
  for (const [id, tenant] of [["u-own", "t1"], ["u-own3", "t3"]]) run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x', 'owner', 1, ?, ?)`, id, tenant, id, T, T);
  centre.userId = "u-own3";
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

test("a hospital patient is registered, booked in OPD, billed, examined, sent for a scan and discharged, each step once", async () => {
  run(`INSERT INTO staff (id, tenant_id, name, staff_category, designation, department, consultation_fee, created_at, updated_at) VALUES ('d1', 't1', 'Dr Imran', 'consultant', 'Consultant', 'Medicine', 1500, ?, ?)`, T, T);
  await send(hospital, "/hospital/patients", action(await view(hospital, "/hospital/patients"), "Register patient"), { name: "Zaid Khan", gender: "Male", age_years: "35", phone: "0300222" });
  const patient = get(`SELECT id, mr_no FROM hospital_patients`);
  assert.match(String(patient.mr_no), /^MR-/);

  const bookId = randomUUID();
  const form = { patient: patient.id, doctor: "d1", method: "cash", take_fee: true };
  const booked = await send(hospital, "/hospital/reception", action(await view(hospital, "/hospital/reception"), "New OPD visit"), form, bookId);
  assert.match(booked.message!, /^Token 1 · fee Rs 1500 taken/);
  assert.equal((await send(hospital, "/hospital/reception", action(await view(hospital, "/hospital/reception"), "New OPD visit"), form, bookId)).message, "Already saved.");
  assert.deepEqual([count("hospital_episodes"), count("hospital_charges"), count("hospital_payments")], [1, 1, 1]);
  const eid = booked.open!.params!.id;
  assert.equal(rows(await view(hospital, "/hospital/opd"))[0].title, "#1 Zaid Khan");

  let page = await view(hospital, "/hospital/episodes/view", { id: eid });
  assert.equal(figure(page, "Due"), "Rs 0");
  await send(hospital, "/hospital/episodes/view", action(page, "Doctor's notes"), { diagnosis: "Gastritis", advice: "Diet" });
  await send(hospital, "/hospital/episodes/view", action(page, "Prescription"), { items: [{ product_name: "Omeprazole", dose: "20 mg", frequency: "OD", qty: "14" }] });
  assert.equal(get(`SELECT diagnosis FROM hospital_episodes`).diagnosis, "Gastritis");
  assert.equal(count("hospital_rx_items", "deleted_at IS NULL"), 1);

  // A study is ordered: its fee waits on the bill until it is taken.
  await send(hospital, "/hospital/radiology/studies", action(await view(hospital, "/hospital/radiology/studies"), "Add study"), { name: "Chest X-Ray", modality: "X-Ray", rate: "800" });
  const study = get(`SELECT id FROM hospital_services WHERE name = 'Chest X-Ray'`).id as string;
  const orderId = randomUUID();
  await send(hospital, "/hospital/episodes/view", action(page, "Order lab test or study"), { service: study }, orderId);
  await send(hospital, "/hospital/episodes/view", action(page, "Order lab test or study"), { service: study }, orderId);
  assert.equal(count("hospital_imaging_orders"), 1);
  page = await view(hospital, "/hospital/episodes/view", { id: eid });
  assert.equal(figure(page, "Due"), "Rs 800");
  await send(hospital, "/hospital/episodes/view", action(page, "Take fee"), {});
  assert.equal(Number(get(`SELECT paid FROM hospital_imaging_orders`).paid), 1);
  page = await view(hospital, "/hospital/episodes/view", { id: eid });
  assert.equal(figure(page, "Due"), "Rs 0");

  // Radiology: the order is reported by the radiologist's desk.
  const rep = await view(hospital, "/hospital/radiology/reporting", { show: "unexamined" });
  assert.equal(rows(rep).length, 1);
  db.prepare(`UPDATE hospital_imaging_orders SET status = 'performed'`).run();
  const toReport = await view(hospital, "/hospital/radiology/reporting");
  await send(hospital, "/hospital/radiology/reporting", action(toReport, "Write report"), { findings: "Clear", impression: "Normal chest" });
  assert.equal(get(`SELECT status FROM hospital_imaging_orders`).status, "reported");
  assert.match(rows(await view(hospital, "/hospital/radiology/reports", { q: "Zaid" }))[0].title, /Zaid Khan · Chest X-Ray/);

  await send(hospital, "/hospital/episodes/view", action(page, "Discharge"));
  assert.equal(get(`SELECT status FROM hospital_episodes`).status, "discharged");
  assert.equal(rows(await view(hospital, "/hospital/episodes", { status: "discharged" })).length, 1);
  await assert.rejects(send(hospital, "/hospital/episodes/view", action(page, "Add charge") ?? { label: "x", op: "charge", args: { id: eid } }, { description: "Bed", rate: "100" }), /closed/);
});

test("a radiology centre registers a patient, orders a study, takes the fee and reports it", async () => {
  await send(centre, "/hospital/radiology/studies", action(await view(centre, "/hospital/radiology/studies"), "Add study"), { name: "Ultrasound Abdomen", modality: "Ultrasound", rate: "1500" });
  await send(centre, "/hospital/patients", action(await view(centre, "/hospital/patients"), "Register patient"), { name: "Sana Malik", gender: "Female", age_years: "28" });
  const patient = get(`SELECT id FROM hospital_patients`).id as string;
  const study = get(`SELECT id FROM hospital_services`).id as string;
  const id = randomUUID();
  const typed = { patient, study, priority: "urgent", history: "Pain" };
  await send(centre, "/hospital/radiology", action(await view(centre, "/hospital/radiology"), "New study order"), typed, id);
  await send(centre, "/hospital/radiology", action(await view(centre, "/hospital/radiology"), "New study order"), typed, id);
  assert.equal(count("hospital_imaging_orders"), 1);
  let page = await view(centre, "/hospital/radiology");
  assert.equal(rows(page)[0].pill!.text, "Fee Rs 1,500 due");
  await send(centre, "/hospital/radiology", action(page, "Take fee"));
  page = await view(centre, "/hospital/radiology");
  assert.equal(rows(page)[0].pill!.text, "Waiting");
  assert.equal(figure(await view(centre, "/hospital/radiology/dashboard"), "Orders today"), "1");
  // An ultrasound is reported without a technologist step.
  await send(centre, "/hospital/radiology/reporting", action(await view(centre, "/hospital/radiology/reporting"), "Write report"), { findings: "Normal liver", impression: "Normal study" });
  page = await view(centre, "/hospital/radiology/reports", { q: "Sana" });
  assert.match(action(page, "Open online report").url!, /\/report\/\?r=/);
  // The hospital's own pages are not the centre's.
  await assert.rejects(view(centre, "/hospital/reception"), /not available/);
});

test("an inpatient is admitted once, listed, and the admission and surgery pages open", async () => {
  await send(hospital, "/hospital/patients", action(await view(hospital, "/hospital/patients"), "Register patient"), { name: "Bilal Ahmed", gender: "Male", age_years: "50" });
  const patient = get(`SELECT id FROM hospital_patients`).id as string;
  const id = randomUUID();
  const typed = { patient, department: "Surgery", room_ward: "Ward 2", bed_no: "4" };
  const ipd = await view(hospital, "/hospital/ipd");
  const made = await send(hospital, "/hospital/ipd", action(ipd, "New admission"), typed, id);
  assert.match(made.message!, /^IPD-/);
  assert.equal((await send(hospital, "/hospital/ipd", action(ipd, "New admission"), typed, id)).message, "Already saved.");
  assert.equal(count("hospital_episodes", "type = 'ipd'"), 1);
  assert.equal(rows(await view(hospital, "/hospital/ipd"))[0].title, "Bilal Ahmed");
  assert.equal(rows(await view(hospital, "/hospital/emergency")).length, 0);
  await send(hospital, "/hospital/emergency", action(await view(hospital, "/hospital/emergency"), "New emergency"), { patient });
  assert.equal(rows(await view(hospital, "/hospital/emergency")).length, 1);
  assert.equal((await view(hospital, "/hospital/admissions")).title, "Admission Requests");
  assert.equal((await view(hospital, "/hospital/surgery")).title, "Surgery");
});

test("a receptionist closes the day once, and the closing is listed but not verified by the same person", async () => {
  run(`INSERT INTO staff (id, tenant_id, name, staff_category, designation, department, consultation_fee, created_at, updated_at) VALUES ('d1', 't1', 'Dr Imran', 'consultant', 'Consultant', 'Medicine', 1500, ?, ?)`, T, T);
  await send(hospital, "/hospital/patients", action(await view(hospital, "/hospital/patients"), "Register patient"), { name: "Zaid Khan", gender: "Male", age_years: "35" });
  const patient = get(`SELECT id FROM hospital_patients`).id;
  await send(hospital, "/hospital/reception", action(await view(hospital, "/hospital/reception"), "New OPD visit"), { patient, doctor: "d1", method: "cash", take_fee: true });
  let page = await view(hospital, "/hospital/my-cash");
  assert.equal(figure(page, "Net"), "Rs 1,500");
  const id = randomUUID();
  const typed = { counted: "1500" };
  assert.match((await send(hospital, "/hospital/my-cash", action(page, "Close my day"), typed, id)).message!, /^CL-.* closed\. Cash matches/);
  assert.equal((await send(hospital, "/hospital/my-cash", action(page, "Close my day"), typed, id)).message, "Already saved.");
  assert.equal(count("hospital_cash_closings"), 1);
  page = await view(hospital, "/hospital/my-cash");
  assert.equal(page.actions?.length ?? 0, 0);
  assert.equal(rows(await view(hospital, "/hospital/finance/collections"))[0].pill!.text, "Closed");
  const list = await view(hospital, "/hospital/finance/closings");
  assert.equal(rows(list).length, 1);
  await assert.rejects(send(hospital, "/hospital/finance/closings", action(list, "Verify cash received"), {}), /someone else/);
});

test("departments and services are added once, edited, and shares above the rate are refused", async () => {
  const id = randomUUID();
  const dept = { name: "Cardiology", type: "clinical", head: "Dr Imran" };
  await send(hospital, "/hospital/departments", action(await view(hospital, "/hospital/departments"), "Add department"), dept, id);
  assert.equal((await send(hospital, "/hospital/departments", action(await view(hospital, "/hospital/departments"), "Add department"), dept, id)).message, "Already saved.");
  assert.equal(count("hospital_departments"), 1);
  const sid = randomUUID();
  const svc = { code: "cons-opd", name: "OPD consultation", department: "Cardiology", category: "consultation", billing_unit: "visit", rate: "1000", doctor_share: "600", staff_share: "100" };
  const add = action(await view(hospital, "/hospital/services"), "Add service");
  await send(hospital, "/hospital/services", add, svc, sid);
  await send(hospital, "/hospital/services", add, svc, sid);
  assert.equal(count("hospital_services"), 1);
  assert.equal(get(`SELECT code FROM hospital_services`).code, "CONS-OPD");
  await assert.rejects(send(hospital, "/hospital/services", add, { ...svc, code: "X", doctor_share: "950" }), /more than the rate/);
  const page = await view(hospital, "/hospital/services", { q: "opd" });
  assert.equal(rows(page)[0].amount, "Rs 1,000");
  await send(hospital, "/hospital/services", action(page, "Edit"), { rate: "1200", active: false });
  assert.equal(get(`SELECT rate, is_active FROM hospital_services`).rate, 1200);
  assert.equal(rows(await view(hospital, "/hospital/services"))[0].pill!.text, "Off");
});

test("an incident and a complaint are reported once and taken through their steps, and critical results open", async () => {
  const iid = randomUUID();
  const inc = { when: "2026-12-09T10:30", location: "Ward 2", type: "Patient fall", outcome: "adverse_event", harm: "Mild", description: "Slipped near the bed" };
  const page = await view(hospital, "/hospital/quality");
  assert.match((await send(hospital, "/hospital/quality", action(page, "Report incident"), inc, iid)).message!, /^INC-.* reported/);
  assert.equal((await send(hospital, "/hospital/quality", action(page, "Report incident"), inc, iid)).message, "Already saved.");
  assert.equal(count("hospital_incidents"), 1);
  // A fall with mild harm cannot be recorded as a near miss.
  await assert.rejects(send(hospital, "/hospital/quality", action(page, "Report incident"), { ...inc, outcome: "near_miss" }), /adverse event/);
  let list = await view(hospital, "/hospital/quality");
  await send(hospital, "/hospital/quality", action(list, "Review"), { notes: "Floor was wet" });
  list = await view(hospital, "/hospital/quality");
  assert.equal(rows(list)[0].actions!.some((a) => a.label === "Close incident"), true);
  await send(hospital, "/hospital/quality", action(list, "Close incident"));
  assert.equal(get(`SELECT status FROM hospital_incidents`).status, "closed");

  const cid = randomUUID();
  const cmp = { channel: "Phone", name: "Mr Ali", category: "Waiting time", severity: "Low", description: "Waited two hours" };
  let c = await view(hospital, "/hospital/quality", { tab: "complaints" });
  await send(hospital, "/hospital/quality", action(c, "Record complaint"), cmp, cid);
  assert.equal((await send(hospital, "/hospital/quality", action(c, "Record complaint"), cmp, cid)).message, "Already saved.");
  assert.equal(count("hospital_complaints"), 1);
  await send(hospital, "/hospital/quality", action(await view(hospital, "/hospital/quality", { tab: "complaints" }), "Acknowledge"), { to: "Matron" });
  await send(hospital, "/hospital/quality", action(await view(hospital, "/hospital/quality", { tab: "complaints" }), "Resolve"), { investigation: "Rush hour", resolution: "More staff" });
  c = await view(hospital, "/hospital/quality", { tab: "complaints" });
  await assert.rejects(send(hospital, "/hospital/quality", action(c, "Close"), {}), /Tell the complainant/);
  await send(hospital, "/hospital/quality", action(c, "Close"), { informed: true });
  assert.equal(get(`SELECT status FROM hospital_complaints`).status, "closed");

  const capa = await view(hospital, "/hospital/quality", { tab: "capa" });
  await send(hospital, "/hospital/quality", action(capa, "Raise corrective action"), { source: "audit", problem: "Wet floors", type: "corrective", action: "Warning signs", owner: "Matron", due: "2026-12-20" });
  assert.equal(rows(await view(hospital, "/hospital/quality", { tab: "capa" }))[0].pill!.text, "Open");
  assert.equal((await view(hospital, "/hospital/lab/critical")).title, "Critical Results");
});

test("an emergency patient is triaged, registered as a medico-legal case and sent home, each step once", async () => {
  await send(hospital, "/hospital/patients", action(await view(hospital, "/hospital/patients"), "Register patient"), { name: "Kamran Ali", gender: "Male", age_years: "30" });
  const patient = get(`SELECT id FROM hospital_patients`).id;
  await send(hospital, "/hospital/emergency", action(await view(hospital, "/hospital/emergency"), "New emergency"), { patient });
  let board = await view(hospital, "/hospital/emergency/board");
  assert.equal(rows(board)[0].pill!.text, "Not triaged");
  const tid = randomUUID();
  const vit = { complaint: "Road accident", pulse: "88", sbp: "120", rr: "16", spo2: "98", gcs: "15" };
  assert.match((await send(hospital, "/hospital/emergency/board", action(board, "Triage"), vit, tid)).message!, /^Triaged/);
  assert.equal((await send(hospital, "/hospital/emergency/board", action(board, "Triage"), vit, tid)).message, "Already saved.");
  assert.equal(count("hospital_er_triage"), 1);
  board = await view(hospital, "/hospital/emergency/board");
  await send(hospital, "/hospital/emergency/board", action(board, "Seen by doctor"));
  const mid = randomUUID();
  await send(hospital, "/hospital/emergency/board", action(board, "Register MLC"), { nature: "Road traffic accident" }, mid);
  await send(hospital, "/hospital/emergency/board", action(board, "Register MLC"), { nature: "Road traffic accident" }, mid);
  assert.equal(count("hospital_mlc_cases"), 1);
  let mlc = await view(hospital, "/hospital/emergency/mlc");
  assert.equal(rows(mlc)[0].pill!.text, "Police not informed");
  await assert.rejects(send(hospital, "/hospital/emergency/mlc", action(mlc, "Issue report"), { to: "SHO" }), /police were informed/);
  await send(hospital, "/hospital/emergency/mlc", action(mlc, "Police informed"), { station: "City", at: "2026-12-09T10:00" });
  await send(hospital, "/hospital/emergency/mlc", action(mlc, "Examination"), { injuries: "Abrasion left arm" });
  await send(hospital, "/hospital/emergency/mlc", action(mlc, "Issue report"), { to: "SHO City" });
  mlc = await view(hospital, "/hospital/emergency/mlc");
  assert.equal(rows(mlc)[0].pill!.text, "Report issued");
  await send(hospital, "/hospital/emergency/mlc", action(mlc, "Close case"), {});
  assert.equal(get(`SELECT status FROM hospital_mlc_cases`).status, "closed");
  await send(hospital, "/hospital/emergency/board", action(board, "Where the patient went"), { disposition: "discharged" });
  assert.equal(rows(await view(hospital, "/hospital/emergency/board")).length, 0);
});

test("a store verifies an arrival, issues an indent that a ward asked for, and writes off dead stock, each once", async () => {
  run(`INSERT INTO hospital_store_purchases (id, tenant_id, purchase_no, date, status, total, paid, balance, posted_at, posted_by_name, created_at, updated_at) VALUES ('sp1', 't1', 'SP-0001', '2026-12-09', 'posted', 1000, 0, 1000, ?, 'Officer', ?, ?)`, T, T, T);
  run(`INSERT INTO hospital_store_purchase_items (id, tenant_id, purchase_id, store, product_name, qty, rate, status, created_at, updated_at) VALUES ('si1', 't1', 'sp1', 'general', 'Bed sheets', 20, 50, 'pending', ?, ?)`, T, T);
  let page = await view(hospital, "/hospital/store/general");
  assert.equal(figure(page, "Arrivals waiting"), "1");
  await send(hospital, "/hospital/store/general", action(page, "Verify and receive"), { r_si1: "18" });
  assert.equal(get(`SELECT SUM(qty) AS q FROM hospital_store_stock WHERE kind = 'receipt'`).q, 18);
  page = await view(hospital, "/hospital/store/general", { tab: "stock" });
  assert.equal(rows(page)[0].amount, "18");

  // A ward with an indent book asks for sheets; the store issues them; the ward confirms.
  run(`INSERT INTO staff (id, tenant_id, user_id, name, staff_category, designation, department, created_at, updated_at) VALUES ('s1', 't1', 'u-own', 'Head Nurse', 'nurse', 'Head Nurse', 'Ward 2', ?, ?)`, T, T);
  run(`INSERT INTO hospital_indent_books (id, tenant_id, book_no, holder_staff_id, holder_name, department, status, created_at, updated_at) VALUES ('b1', 't1', 'BK-0001', 's1', 'Head Nurse', 'Ward 2', 'issued', ?, ?)`, T, T);
  const id = randomUUID();
  const typed = { store: "general", items: [{ product_name: "Bed sheets", qty: "5" }] };
  const mine = await view(hospital, "/hospital/indent");
  await send(hospital, "/hospital/indent", action(mine, "New indent"), typed, id);
  await send(hospital, "/hospital/indent", action(mine, "New indent"), typed, id);
  assert.equal(count("hospital_indents"), 1);
  const list = await view(hospital, "/hospital/store/general", { tab: "indents" });
  await send(hospital, "/hospital/store/general", action(list, "Issue"), {});
  assert.equal(get(`SELECT SUM(qty) AS q FROM hospital_store_stock`).q, 13);
  const iss = await view(hospital, "/hospital/indent");
  assert.equal(rows(iss)[0].pill!.text, "Issued");
  await send(hospital, "/hospital/indent", action(iss, "Confirm received"), {});
  assert.equal(get(`SELECT status FROM hospital_indents`).status, "received");

  const stock = await view(hospital, "/hospital/store/general", { tab: "stock" });
  const dead = { item: "name:Bed sheets", qty: "3", reason: "Damaged" };
  const did = randomUUID();
  await send(hospital, "/hospital/store/general", action(stock, "Write off dead stock"), dead, did);
  await send(hospital, "/hospital/store/general", action(stock, "Write off dead stock"), dead, did);
  assert.equal(count("hospital_store_stock", "kind = 'dead'"), 1);
  await assert.rejects(send(hospital, "/hospital/store/general", action(stock, "Write off dead stock"), { ...dead, qty: "50" }), /Only 10/);
  assert.equal(rows(await view(hospital, "/hospital/store/general", { tab: "dead" }))[0].title, "Bed sheets");
});

test("a vendor bill is paid in part and then in full, once each, and the finance and insurance pages open", async () => {
  run(`INSERT INTO suppliers (id, tenant_id, name, vendor_no, created_at, updated_at) VALUES ('v1', 't1', 'Al Noor Traders', 'V-1', ?, ?)`, T, T);
  run(`INSERT INTO hospital_store_purchases (id, tenant_id, purchase_no, vendor_id, date, status, total, paid, balance, created_at, updated_at) VALUES ('sp1', 't1', 'SP-0001', 'v1', '2026-12-09', 'verified', 1000, 0, 1000, ?, ?)`, T, T);
  let page = await view(hospital, "/hospital/finance/vendor-payments");
  assert.equal(figure(page, "Owed to vendors"), "Rs 1,000");
  const id = randomUUID();
  const part = { full: false, amount: "400", method: "bank", reference: "TXN-1", dated: "2026-12-09" };
  await send(hospital, "/hospital/finance/vendor-payments", action(page, "Pay"), part, id);
  assert.equal((await send(hospital, "/hospital/finance/vendor-payments", action(page, "Pay"), part, id)).message, "Already saved.");
  assert.equal(count("hospital_vendor_payments"), 1);
  page = await view(hospital, "/hospital/finance/vendor-payments");
  assert.equal(figure(page, "Owed to vendors"), "Rs 600");
  await send(hospital, "/hospital/finance/vendor-payments", action(page, "Pay"), { full: true, method: "cash", dated: "2026-12-09" });
  page = await view(hospital, "/hospital/finance/vendor-payments");
  assert.equal(figure(page, "Bills waiting"), "0");
  assert.equal(count("hospital_vendor_payments"), 2);
  assert.equal(figure(await view(hospital, "/hospital/finance"), "Net collected"), "Rs 0");
  assert.equal((await view(hospital, "/hospital/finance/insurance")).title, "Insurance Payments");
});

test("the purchase cell makes a purchase once, posts it to the store, orders and issues an indent book, and keeps service types", async () => {
  run(`INSERT INTO suppliers (id, tenant_id, name, vendor_no, created_at, updated_at) VALUES ('v1', 't1', 'Al Noor Traders', 'V-1', ?, ?)`, T, T);
  run(`INSERT INTO staff (id, tenant_id, name, staff_category, designation, department, created_at, updated_at) VALUES ('s1', 't1', 'Head Nurse', 'head_nurse', 'Head Nurse', 'Ward 2', ?, ?)`, T, T);
  let page = await view(hospital, "/hospital/purchase-cell/purchases");
  const id = randomUUID();
  const typed = { vendor: "v1", invoice: "INV-9", store: "general", items: [{ product_name: "Mop", qty: "10", rate: "120" }] };
  assert.match((await send(hospital, "/hospital/purchase-cell/purchases", action(page, "New purchase"), typed, id)).message!, /^SP-.* saved as a draft/);
  assert.equal((await send(hospital, "/hospital/purchase-cell/purchases", action(page, "New purchase"), typed, id)).message, "Already saved.");
  assert.equal(count("hospital_store_purchases"), 1);
  page = await view(hospital, "/hospital/purchase-cell/purchases");
  assert.equal(rows(page)[0].amount, "Rs 1,200");
  await send(hospital, "/hospital/purchase-cell/purchases", action(page, "Post to the store"));
  assert.equal(get(`SELECT status FROM hospital_store_purchases`).status, "posted");
  assert.equal(figure(await view(hospital, "/hospital/store/general"), "Arrivals waiting"), "1");

  let books = await view(hospital, "/hospital/purchase-cell/indent-books");
  await send(hospital, "/hospital/purchase-cell/indent-books", action(books, "Order an indent book"), { holder: "s1" });
  books = await view(hospital, "/hospital/purchase-cell/indent-books");
  await send(hospital, "/hospital/purchase-cell/indent-books", action(books, "Issue book"));
  assert.equal(get(`SELECT status FROM hospital_indent_books`).status, "issued");

  const types = await view(hospital, "/hospital/purchase-cell/service-types");
  await send(hospital, "/hospital/purchase-cell/service-types", action(types, "Add service type"), { name: "Tenting" });
  await send(hospital, "/hospital/purchase-cell/service-types", action(types, "Add service type"), { name: "tenting" });
  const list = await view(hospital, "/hospital/purchase-cell/service-types");
  assert.equal(rows(list).length, 1);
  await send(hospital, "/hospital/purchase-cell/service-types", action(list, "Remove"));
  assert.equal(rows(await view(hospital, "/hospital/purchase-cell/service-types")).length, 0);
});

test("a salary is prepared for a month and paid in two parts, each payment once", async () => {
  run(`INSERT INTO staff (id, tenant_id, name, staff_category, designation, department, basic_pay, date_of_joining, working_hours_per_day, sunday_off, overtime_multiplier, created_at, updated_at) VALUES ('n1', 't1', 'Sister Amna', 'nurse', 'Staff Nurse', 'Ward 2', 30000, '2026-01-01', 8, 1, 1.5, ?, ?)`, T, T);
  let page = await view(hospital, "/hospital/finance/salaries", { month: "2026-11" });
  assert.equal(rows(page)[0].title, "Sister Amna");
  assert.equal(figure(page, "Saved payroll"), "0");
  await send(hospital, "/hospital/finance/salaries", action(page, "Prepare salary"), { hours: "0", deductions: "1000", shares: "0" });
  page = await view(hospital, "/hospital/finance/salaries", { month: "2026-11" });
  assert.equal(rows(page)[0].amount, "Rs 29,000");
  assert.equal(rows(page)[0].pill!.text, "Unpaid");
  const id = randomUUID();
  const part = { amount: "10000", method: "Cash", date: "2026-12-01" };
  await send(hospital, "/hospital/finance/salaries", action(page, "Record payment"), part, id);
  assert.equal((await send(hospital, "/hospital/finance/salaries", action(page, "Record payment"), part, id)).message, "Already saved.");
  assert.equal(count("hospital_salary_payments"), 1);
  page = await view(hospital, "/hospital/finance/salaries", { month: "2026-11" });
  assert.equal(rows(page)[0].pill!.text, "Part paid");
  assert.equal(figure(page, "Left to pay"), "Rs 19,000");
  await assert.rejects(send(hospital, "/hospital/finance/salaries", action(page, "Record payment"), { ...part, amount: "50000" }), /exceeds/);
  // The nurse is not on the doctors' page.
  assert.equal(rows(await view(hospital, "/hospital/finance/doctors-payments", { month: "2026-11" })).length, 0);
});

test("a blood unit is received once, screened, released and discarded, and a donor is added", async () => {
  let page = await view(hospital, "/hospital/blood-bank");
  const id = randomUUID();
  const unit = { component: "Packed red cells", supplier: "Fatimid Foundation", licence: "PBTA-12", unitNo: "FF-901", collected: "2026-12-05", expires: "2027-01-10" };
  assert.match((await send(hospital, "/hospital/blood-bank", action(page, "Receive unit from a blood centre"), unit, id)).message!, /^BU-.* received into quarantine/);
  assert.equal((await send(hospital, "/hospital/blood-bank", action(page, "Receive unit from a blood centre"), unit, id)).message, "Already saved.");
  assert.equal(count("hospital_bb_units"), 1);
  page = await view(hospital, "/hospital/blood-bank");
  assert.equal(rows(page)[0].pill!.text, "Quarantine");
  // Release is refused until every screen is recorded non-reactive.
  await assert.rejects(send(hospital, "/hospital/blood-bank", action(page, "Release to stock"), {}), /Screening not recorded/);
  const clear = { abo: "O", rh: "Positive", tti_hbv: "nonreactive", tti_hcv: "nonreactive", tti_hiv: "nonreactive", tti_syphilis: "nonreactive", tti_malaria: "nonreactive" };
  await send(hospital, "/hospital/blood-bank", action(page, "Record screening"), clear);
  await send(hospital, "/hospital/blood-bank", action(page, "Release to stock"), {});
  page = await view(hospital, "/hospital/blood-bank");
  assert.equal(rows(page)[0].pill!.text, "Available");
  assert.equal(figure(page, "Available"), "1");
  await send(hospital, "/hospital/blood-bank", action(page, "Discard"), { reason: "Bag damaged" });
  assert.equal(get(`SELECT status FROM hospital_bb_units`).status, "discarded");

  let donors = await view(hospital, "/hospital/blood-bank", { tab: "donors" });
  const did = randomUUID();
  await send(hospital, "/hospital/blood-bank", action(donors, "Add donor"), { name: "Usman Raza", abo: "A", rh: "Negative" }, did);
  await send(hospital, "/hospital/blood-bank", action(donors, "Add donor"), { name: "Usman Raza", abo: "A", rh: "Negative" }, did);
  donors = await view(hospital, "/hospital/blood-bank", { tab: "donors" });
  assert.equal(rows(donors).length, 1);
  assert.match(rows(donors)[0].detail!, /A −/);
  assert.equal(figure(await view(hospital, "/hospital/blood-bank", { tab: "indicators" }), "Transfused"), "0");
  assert.equal((await view(hospital, "/hospital/blood-bank", { tab: "requests" })).title, "Blood Bank");
  assert.equal((await view(hospital, "/hospital/blood-bank", { tab: "reactions" })).title, "Blood Bank");
});

test("equipment, a licence and a drill are recorded once, and a breakdown takes equipment out of service until it is restored", async () => {
  let page = await view(hospital, "/hospital/facility");
  const id = randomUUID();
  const eq = { name: "Defibrillator", category: "Life support (ventilator, defibrillator, anaesthesia machine)", department: "Emergency", critical: true, ppm: "90" };
  assert.match((await send(hospital, "/hospital/facility", action(page, "Add equipment"), eq, id)).message!, /added\.$/);
  assert.equal((await send(hospital, "/hospital/facility", action(page, "Add equipment"), eq, id)).message, "Already saved.");
  assert.equal(count("hospital_equipment"), 1);
  page = await view(hospital, "/hospital/facility");
  assert.equal(rows(page)[0].pill!.text, "Never done");
  await send(hospital, "/hospital/facility", action(page, "Record maintenance or breakdown"), { kind: "breakdown", on: "2026-12-09", description: "Will not charge" });
  page = await view(hospital, "/hospital/facility");
  assert.equal(rows(page)[0].pill!.text, "Out of service");
  // Back in service only after the repair is recorded.
  await assert.rejects(send(hospital, "/hospital/facility", action(page, "Back in service"), {}), /repair/);
  await send(hospital, "/hospital/facility", action(page, "Record maintenance or breakdown"), { kind: "repair", on: "2026-12-09", description: "Battery replaced" });
  page = await view(hospital, "/hospital/facility");
  await send(hospital, "/hospital/facility", action(page, "Back in service"), {});
  assert.equal(get(`SELECT status FROM hospital_equipment`).status, "in_service");

  let lic = await view(hospital, "/hospital/facility", { tab: "licences" });
  assert.ok(rows(lic).some((r) => r.title.startsWith("PHC") && r.pill?.text === "Missing"));
  await send(hospital, "/hospital/facility", action(lic, "Add licence"), { kind: "phc", number: "PHC-100", expiresOn: "2027-06-30" });
  lic = await view(hospital, "/hospital/facility", { tab: "licences" });
  assert.match(rows(lic).find((r) => r.detail?.includes("PHC-100"))!.title, /^PHC/);
  assert.ok(!rows(lic).some((r) => r.title.startsWith("PHC") && r.pill?.text === "Missing"));
  await assert.rejects(send(hospital, "/hospital/facility", action(lic, "Add licence"), { kind: "fire", number: "" }), /number/);

  const drills = await view(hospital, "/hospital/facility", { tab: "drills" });
  const did = randomUUID();
  const drill = { kind: "fire", on: "2026-12-01", location: "Ward 2", participants: "12", observations: "Exit routes clear" };
  await send(hospital, "/hospital/facility", action(drills, "Record drill"), drill, did);
  await send(hospital, "/hospital/facility", action(drills, "Record drill"), drill, did);
  assert.equal(count("hospital_drills"), 1);
});

test("a staff file gets training and a verified credential, and the roster refuses a morning shift after a night", async () => {
  run(`INSERT INTO staff (id, tenant_id, name, staff_category, designation, department, employee_id, date_of_joining, created_at, updated_at) VALUES ('n1', 't1', 'Sister Amna', 'nurse', 'Staff Nurse', 'Ward 2', 'E-1', '2026-01-01', ?, ?)`, T, T);
  let list = await view(hospital, "/hospital/hr");
  assert.equal(rows(list)[0].pill!.tone, "warn");
  assert.equal(rows(list)[0].open!.params!.staff, "n1");
  let page = await view(hospital, "/hospital/hr", { staff: "n1" });
  const id = randomUUID();
  const t = { kind: "fire_safety", on: "2026-12-01" };
  await send(hospital, "/hospital/hr", action(page, "Record training"), t, id);
  await send(hospital, "/hospital/hr", action(page, "Record training"), t, id);
  assert.equal(count("hospital_staff_training"), 1);
  await assert.rejects(send(hospital, "/hospital/hr", action(page, "Record credential"), { kind: "Professional registration (PMDC / PNC / allied council)" }), /registration number/);
  await send(hospital, "/hospital/hr", action(page, "Record credential"), { kind: "Professional registration (PMDC / PNC / allied council)", number: "PNC-5" });
  page = await view(hospital, "/hospital/hr", { staff: "n1" });
  assert.equal(rows(page).find((r) => r.title.startsWith("Professional"))!.pill!.text, "Not verified");
  await send(hospital, "/hospital/hr", action(page, "Verify"), { method: "Online council register checked" });
  page = await view(hospital, "/hospital/hr", { staff: "n1" });
  assert.equal(rows(page).find((r) => r.title.startsWith("Professional"))!.pill!.text, "Verified");

  let day = await view(hospital, "/hospital/hr/roster", { day: "2026-12-10" });
  await send(hospital, "/hospital/hr/roster", action(day, "Set shift"), { shift: "N" });
  day = await view(hospital, "/hospital/hr/roster", { day: "2026-12-10" });
  assert.equal(rows(day).find((r) => r.title === "Sister Amna")!.pill!.text, "N");
  const next = await view(hospital, "/hospital/hr/roster", { day: "2026-12-11" });
  await assert.rejects(send(hospital, "/hospital/hr/roster", action(next, "Set shift"), { shift: "M" }), /night/);
  await send(hospital, "/hospital/hr/roster", action(next, "Set shift"), { shift: "O" });
});

test("a policy is drafted once, approved by someone else, revised and withdrawn, and the self-assessment opens", async () => {
  run(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES ('u-two', 't1', 'u-two', 'x', 'x', 'owner', 1, ?, ?)`, T, T);
  const second: Caller = { userId: "u-two", role: "owner", tenantId: "t1", businessType: "hospital" };
  let page = await view(hospital, "/hospital/quality/documents");
  const id = randomUUID();
  const typed = { kind: "policy", title: "Hand hygiene policy", department: "Nursing", body: "Wash hands before and after every patient." };
  assert.match((await send(hospital, "/hospital/quality/documents", action(page, "New document"), typed, id)).message!, /^POL-001 saved as a draft/);
  assert.equal((await send(hospital, "/hospital/quality/documents", action(page, "New document"), typed, id)).message, "Already saved.");
  assert.equal(count("hospital_documents"), 1);
  page = await view(hospital, "/hospital/quality/documents");
  assert.equal(rows(page).find((r) => r.title.startsWith("POL-001"))!.pill!.text, "Draft");
  await assert.rejects(send(hospital, "/hospital/quality/documents", action(page, "Approve"), {}), /someone other than its author/);
  await send(second, "/hospital/quality/documents", action(await view(second, "/hospital/quality/documents"), "Approve"), {});
  assert.equal(get(`SELECT status FROM hospital_documents`).status, "approved");
  page = await view(hospital, "/hospital/quality/documents");
  await send(hospital, "/hospital/quality/documents", action(page, "Revise"), { note: "Add gloves" });
  assert.equal(count("hospital_documents"), 2);
  page = await view(hospital, "/hospital/quality/documents");
  assert.match(rows(page).find((r) => r.title.startsWith("POL-001"))!.detail!, /Version 2 being drafted/);
  await send(second, "/hospital/quality/documents", action(await view(second, "/hospital/quality/documents"), "Withdraw"), { reason: "Replaced" });
  assert.ok((await view(hospital, "/hospital/quality/compliance")).sections.length > 1);
});

test("a steriliser load is started once, released only after the indicators pass, and a failed biological recalls it", async () => {
  let page = await view(hospital, "/hospital/cssd", { tab: "sterilisers" });
  await send(hospital, "/hospital/cssd", action(page, "Add steriliser"), { code: "ac1", name: "Autoclave 1", kind: "steam_autoclave" });
  const eq = get(`SELECT id FROM hospital_steril_equipment`).id as string;
  page = await view(hospital, "/hospital/cssd");
  const id = randomUUID();
  const typed = { equipment: eq, program: "134C", implant: true, items: "Laparotomy set, 2\nDressing set" };
  assert.match((await send(hospital, "/hospital/cssd", action(page, "Start a load"), typed, id)).message!, /started/);
  assert.equal((await send(hospital, "/hospital/cssd", action(page, "Start a load"), typed, id)).message, "Already saved.");
  assert.equal(count("hospital_steril_items"), 2);
  page = await view(hospital, "/hospital/cssd");
  await assert.rejects(send(hospital, "/hospital/cssd", action(page, "Release"), {}), /physical/i);
  await send(hospital, "/hospital/cssd", action(page, "Record results"), { temperature: 134, pressure: 210, exposure: 18, physical: "pass", chemical: "pass", biological: "pending", sterilized: "2026-12-09", expires: "2027-01-09" });
  page = await view(hospital, "/hospital/cssd");
  await assert.rejects(send(hospital, "/hospital/cssd", action(page, "Release"), {}), /implant/i);
  await send(hospital, "/hospital/cssd", action(page, "Biological passed"), {});
  page = await view(hospital, "/hospital/cssd");
  await send(hospital, "/hospital/cssd", action(page, "Release"), {});
  assert.equal(rows(await view(hospital, "/hospital/cssd", { tab: "ready" })).length, 2);
  page = await view(hospital, "/hospital/cssd");
  assert.equal(rows(page).find((r) => r.title.startsWith("Autoclave") || r.title.includes("Autoclave 1"))!.pill!.text, "Released");
  await send(hospital, "/hospital/cssd", action(page, "Recall"), { reason: "Packs wet" });
  assert.equal(rows(await view(hospital, "/hospital/cssd", { tab: "ready" })).length, 0);
});

test("a hand-hygiene audit is recorded and closed, and an IPC register entry is drafted once, signed and voided", async () => {
  let page = await view(hospital, "/hospital/ipc");
  const started = await send(hospital, "/hospital/ipc", action(page, "New audit session"), { area: "Surgical ward" });
  const session = get(`SELECT id FROM hospital_hh_sessions`).id as string;
  assert.ok(started.open);
  let s = await view(hospital, "/hospital/ipc", { session });
  await send(hospital, "/hospital/ipc", action(s, "Record an opportunity"), { profession: "Nurse", moment: "1", action: "handrub", gloves: false });
  await send(hospital, "/hospital/ipc", action(s, "Record an opportunity"), { profession: "Doctor", moment: "2", action: "missed", gloves: true });
  assert.equal(count("hospital_hh_observations"), 2);
  s = await view(hospital, "/hospital/ipc", { session });
  assert.equal(figure(s, "Compliance"), "50%");
  await send(hospital, "/hospital/ipc", action(s, "Close session"), {});
  assert.equal((await view(hospital, "/hospital/ipc", { session })).actions!.length, 0);
  assert.ok(rows(await view(hospital, "/hospital/ipc")).some((r) => r.pill?.text === "Closed"));

  page = await view(hospital, "/hospital/ipc/registers", { tab: "ipc_round" });
  const id = randomUUID();
  const typed = { round_date: "2026-12-09", area: "ICU", team: "Sister Amna", hand_hygiene: "Satisfactory", ppe: "Satisfactory", waste: "Satisfactory", cleaning: "Satisfactory", isolation: "Not applicable", findings: "None", actions: "None" };
  assert.equal((await send(hospital, "/hospital/ipc/registers", action(page, "New Infection Control Round"), typed, id)).message, "Saved as a draft.");
  assert.equal((await send(hospital, "/hospital/ipc/registers", action(page, "New Infection Control Round"), typed, id)).message, "Already saved.");
  assert.equal(count("hospital_form_records"), 1);
  page = await view(hospital, "/hospital/ipc/registers", { tab: "ipc_round" });
  assert.equal(rows(page)[0].pill!.text, "Draft");
  await send(hospital, "/hospital/ipc/registers", action(page, "Sign"), {});
  page = await view(hospital, "/hospital/ipc/registers", { tab: "ipc_round" });
  assert.equal(rows(page)[0].pill!.text, "Signed");
  await send(hospital, "/hospital/ipc/registers", action(page, "Void"), { reason: "Entered in error" });
  assert.equal(rows(await view(hospital, "/hospital/ipc/registers", { tab: "ipc_round" })).length, 0);
});

test("a lab sample is received, a result entered, verified and released, a panel is flagged, and tests and centres are kept", async () => {
  run(`INSERT INTO hospital_patients (id, tenant_id, mr_no, name, gender, created_at, updated_at) VALUES ('pl', 't1', 'MR-LAB', 'Lab Patient', 'Female', ?, ?)`, T, T);
  run(`INSERT INTO hospital_lab_requests (id, tenant_id, lab_no, invoice_no, patient_id, created_at, updated_at) VALUES ('rq1', 't1', 'LN26-000001-1', 'LI26-000001-1', 'pl', ?, ?)`, T, T);
  run(`INSERT INTO hospital_lab_orders (id, tenant_id, order_no, patient_id, test_name, status, ordered_at, request_id, fee, paid, sample_type, created_at, updated_at) VALUES ('lo1', 't1', 'LAB-1', 'pl', 'Blood Sugar Random', 'pending', ?, 'rq1', 100, 1, 'Blood', ?, ?)`, T, T, T);
  run(`INSERT INTO hospital_lab_orders (id, tenant_id, order_no, patient_id, test_name, status, ordered_at, request_id, fee, paid, sample_type, created_at, updated_at) VALUES ('lo2', 't1', 'LAB-2', 'pl', 'CBC', 'pending', ?, 'rq1', 500, 0, 'Blood', ?, ?)`, T, T, T);
  let page = await view(hospital, "/hospital/lab");
  assert.equal(rows(page).length, 2);
  assert.equal(rows(page).find((r) => r.title === "CBC")!.pill!.text, "Registered (fee unpaid)");
  await send(hospital, "/hospital/lab", action(page, "Receive sample"), {});
  assert.ok(get(`SELECT sample_received_at FROM hospital_lab_requests`).sample_received_at);
  page = await view(hospital, "/hospital/lab");
  await assert.rejects(send(hospital, "/hospital/lab", action(page, "Enter result"), { p_hb: "9" }), /./);
  await send(hospital, "/hospital/lab", action(page, "Enter result"), { value: "180", unit: "mg/dL", range: "70-140" });
  assert.equal(get(`SELECT flag FROM hospital_lab_orders WHERE id = 'lo1'`).flag, "H");
  page = await view(hospital, "/hospital/lab");
  await send(hospital, "/hospital/lab", action(page, "Verify and release"), {});
  assert.equal(get(`SELECT status FROM hospital_lab_orders WHERE id = 'lo1'`).status, "reported");
  page = await view(hospital, "/hospital/lab");
  await send(hospital, "/hospital/lab", action(page, "Return"), { reason: "Repeat the sample" });
  assert.equal(get(`SELECT status FROM hospital_lab_orders WHERE id = 'lo1'`).status, "collected");
  assert.ok(rows(await view(hospital, "/hospital/lab/reports", { q: "LN26-000001-1" })).length >= 1);

  let tests = await view(hospital, "/hospital/lab/tests");
  await send(hospital, "/hospital/lab/tests", action(tests, "Add test"), { name: "Widal", sample: "Blood", active: true }, randomUUID());
  tests = await view(hospital, "/hospital/lab/tests");
  assert.ok(rows(tests).some((r) => r.title.includes("Widal")));
  let centres = await view(hospital, "/hospital/lab/centers");
  await send(hospital, "/hospital/lab/centers", action(centres, "Add center"), { code: "CC-A", name: "Satellite Town", active: true });
  centres = await view(hospital, "/hospital/lab/centers");
  assert.equal(rows(centres).length, 1);
});

test("radiology set-up is kept, and a technologist starts an examination, is stopped by consent, and completes it", async () => {
  let m = await view(hospital, "/hospital/radiology/modalities");
  assert.match((await send(hospital, "/hospital/radiology/modalities", action(m, "Load standard list"), {}, randomUUID())).message!, /added/);
  const mods = get(`SELECT COUNT(*) AS n FROM radiology_modalities`).n as number;
  assert.ok(mods > 3);
  await send(hospital, "/hospital/radiology/machines", action(await view(hospital, "/hospital/radiology/machines"), "Add machine"), { name: "Digital X-Ray 1", modality: "XRAY", status: "active", ae: "XR1" }, randomUUID());
  assert.equal(count("radiology_machines"), 1);
  await send(hospital, "/hospital/radiology/templates", action(await view(hospital, "/hospital/radiology/templates"), "Add template"), { name: "Normal chest", modality: "XRAY", impression: "Normal chest", active: true });
  assert.equal(rows(await view(hospital, "/hospital/radiology/templates")).length, 1);
  assert.ok((await view(hospital, "/hospital/radiology/pacs")).sections.length >= 1);

  await send(hospital, "/hospital/radiology/studies", action(await view(hospital, "/hospital/radiology/studies"), "Add study"), { name: "Chest X-Ray", modality: "X-Ray", rate: "0" });
  const study = get(`SELECT id FROM hospital_services WHERE name = 'Chest X-Ray'`).id as string;
  await send(hospital, "/hospital/patients", action(await view(hospital, "/hospital/patients"), "Register patient"), { name: "Imran Khan", gender: "Male", age_years: "40" });
  const patient = get(`SELECT id FROM hospital_patients`).id as string;
  await send(hospital, "/hospital/radiology", action(await view(hospital, "/hospital/radiology"), "New study order"), { patient, study, priority: "routine" }, randomUUID());
  const tech = await view(hospital, "/hospital/radiology/technologist");
  const queued = rows(tech).filter((r) => r.title.includes("Chest X-Ray"));
  assert.equal(queued.length, 1);
  const open = queued[0].open!;
  let exam = await view(hospital, open.page, open.params);
  await send(hospital, open.page, action(exam, "Call patient and start"), {});
  assert.equal(get(`SELECT status FROM hospital_imaging_orders`).status, "in_progress");
  exam = await view(hospital, open.page, open.params);
  const base = { protocol: "Single view (PA / AP)", c_pregnancy: false, series: "1", images: "1" };
  await assert.rejects(send(hospital, open.page, action(exam, "Record the examination"), base), /not ticked/);
  await send(hospital, open.page, action(exam, "Save draft"), { ...base, p_consent: true });
  const full = { ...base, p_consent: true, p_identity: true, lmp: "n/a" };
  await send(hospital, open.page, action(exam, "Record the examination"), full);
  assert.equal(get(`SELECT status FROM hospital_imaging_orders`).status, "performed");
});

test("a trainee is placed once, moved and ended, and a record release is requested, approved and handed over", async () => {
  let page = await view(hospital, "/hospital/hr/trainees");
  const id = randomUUID();
  const typed = { name: "Ayesha", program: "MLT (Medical Lab Technology)", institute: "Punjab College", place: "Laboratory › Haematology", start: "2026-12-01" };
  assert.match((await send(hospital, "/hospital/hr/trainees", action(page, "Add trainee"), typed, id)).message!, /added/);
  assert.equal((await send(hospital, "/hospital/hr/trainees", action(page, "Add trainee"), typed, id)).message, "Already saved.");
  page = await view(hospital, "/hospital/hr/trainees");
  assert.equal(figure(page, "In training now"), "1");
  await send(hospital, "/hospital/hr/trainees", action(page, "Move to another section"), { place: "Laboratory › Microbiology", from: "2026-12-05" });
  page = await view(hospital, "/hospital/hr/trainees");
  assert.match(rows(page).find((r) => r.title === "Ayesha")!.detail!, /Microbiology/);
  await send(hospital, "/hospital/hr/trainees", action(page, "End training"), { outcome: "completed", on: "2026-12-09" });
  assert.equal(figure(await view(hospital, "/hospital/hr/trainees"), "In training now"), "0");

  await send(hospital, "/hospital/patients", action(await view(hospital, "/hospital/patients"), "Register patient"), { name: "Zahid", gender: "Male", age_years: "60" });
  const patient = get(`SELECT id FROM hospital_patients`).id as string;
  let rec = await view(hospital, "/hospital/records", { tab: "release" });
  const rid = randomUUID();
  const ask = { patient, name: "Zahid", type: "Patient", idNo: "35202-1", purpose: "Insurance claim", records: "Discharge summary", authority: "patient" };
  assert.match((await send(hospital, "/hospital/records", action(rec, "New request"), ask, rid)).message!, /recorded/);
  assert.equal((await send(hospital, "/hospital/records", action(rec, "New request"), ask, rid)).message, "Already saved.");
  rec = await view(hospital, "/hospital/records", { tab: "release" });
  assert.equal(rows(rec)[0].pill!.text, "Waiting for decision");
  await send(hospital, "/hospital/records", action(rec, "Approve"), { note: "ok" });
  rec = await view(hospital, "/hospital/records", { tab: "release" });
  await assert.rejects(send(hospital, "/hospital/records", action(rec, "Record release"), { released: "Discharge summary", copies: "1", idChecked: false }), /identity/);
  await send(hospital, "/hospital/records", action(rec, "Record release"), { released: "Discharge summary", copies: "1", idChecked: true });
  assert.equal(get(`SELECT status FROM hospital_record_releases`).status, "released");
  assert.ok((await view(hospital, "/hospital/records")).sections.length >= 2);
});

test("a bill's discount is set with a reason, and the formulary, a fridge reading and the controlled drug register are kept once", async () => {
  const today = new Date().toISOString().slice(0, 10);
  run(`INSERT INTO hospital_patients (id, tenant_id, mr_no, name, gender, created_at, updated_at) VALUES ('pb', 't1', 'MR-B', 'Bill Patient', 'Male', ?, ?)`, T, T);
  run(`INSERT INTO hospital_episodes (id, tenant_id, episode_no, type, patient_id, date, status, created_at, updated_at) VALUES ('eb', 't1', 'OPD-B1', 'opd', 'pb', ?, 'open', ?, ?)`, today, T, T);
  run(`INSERT INTO hospital_charges (id, tenant_id, episode_id, description, qty, rate, discount_pct, amount, charge_date, created_at, updated_at) VALUES ('ch1', 't1', 'eb', 'Consultation', 1, 1000, 0, 1000, ?, ?, ?)`, today, T, T);
  let bills = await view(hospital, "/hospital/billing");
  assert.equal(figure(bills, "Total"), "Rs 1,000");
  const open = rows(bills)[0].open!;
  let bill = await view(hospital, open.page, open.params);
  await assert.rejects(send(hospital, open.page, action(bill, "Edit discount"), { l_ch1: "10" }), /./);
  await send(hospital, open.page, action(bill, "Edit discount"), { l_ch1: "10", reason: "Staff family" });
  assert.equal(get(`SELECT amount FROM hospital_charges WHERE id = 'ch1'`).amount, 900);
  bill = await view(hospital, open.page, open.params);
  assert.equal(figure(bill, "Discount"), "Rs 100");

  let med = await view(hospital, "/hospital/medicines", { tab: "formulary" });
  const fid = randomUUID();
  await send(hospital, "/hospital/medicines", action(med, "Add medicine"), { generic: "Paracetamol", strength: "500 mg tablet" }, fid);
  await send(hospital, "/hospital/medicines", action(med, "Add medicine"), { generic: "Paracetamol", strength: "500 mg tablet" }, fid);
  assert.equal(count("hospital_formulary"), 1);
  med = await view(hospital, "/hospital/medicines", { tab: "fridges" });
  await assert.rejects(send(hospital, "/hospital/medicines", action(med, "Record a reading"), { fridge: "Ward fridge", temp: "12" }), /Outside/);
  await send(hospital, "/hospital/medicines", action(med, "Record a reading"), { fridge: "Ward fridge", temp: "5" }, randomUUID());
  assert.equal(count("hospital_fridge_logs"), 1);
  med = await view(hospital, "/hospital/medicines", { tab: "cd" });
  const cid = randomUUID();
  const entry = { location: "ICU", drug: "Morphine 10 mg/mL injection", type: "receipt", qty: "10", reference: "REQ-1" };
  await send(hospital, "/hospital/medicines", action(med, "New entry"), entry, cid);
  await send(hospital, "/hospital/medicines", action(med, "New entry"), entry, cid);
  assert.equal(count("hospital_cd_register"), 1);
  med = await view(hospital, "/hospital/medicines", { tab: "cd" });
  assert.equal(rows(med)[0].amount, "10");
  for (const tab of ["stewardship", "adr", "indicators"]) assert.ok((await view(hospital, "/hospital/medicines", { tab })).sections.length >= 1);
});

test("a brand is chosen once for a generic by the administrator and can be removed", async () => {
  const choose = { label: "Choose", op: "select", args: { generic: "Omeprazole", id: "prod1", name: "Risek 20mg Cap", company: "Getz" } } as unknown as ReturnType<typeof action>;
  const id = randomUUID();
  assert.match((await send(hospital, "/hospital/pharmacy/brands", choose, { label: "Omeprazole 20mg Cap" }, id)).message!, /Omeprazole 20mg Cap/);
  assert.equal((await send(hospital, "/hospital/pharmacy/brands", choose, { label: "Omeprazole 20mg Cap" }, id)).message, "Already saved.");
  assert.equal(count("hospital_brand_selections"), 1);
  let page = await view(hospital, "/hospital/pharmacy/brands");
  assert.match(rows(page)[0].detail!, /Risek/);
  await send(hospital, "/hospital/pharmacy/brands", action(page, "Remove"), {});
  assert.equal(rows(await view(hospital, "/hospital/pharmacy/brands")).length, 0);
  assert.equal((await view(hospital, "/hospital/pharmacy/brands", { add: "1" })).title, "Add products");
  await assert.rejects(view(hospital, "/hospital/finance/pharmacy-payments"), /pharmacy/i);
});

test("the profit reports and the purchase cell open, and a service bill is saved once and deleted while unpaid", async () => {
  for (const tab of ["opd", "lab", "radiology", "insurance", "episode", "doctor"]) assert.ok((await view(hospital, "/hospital/finance/reports", { tab })).sections.length >= 1);
  assert.ok((await view(hospital, "/hospital/purchase-cell")).sections.length >= 4);
  run(`INSERT INTO suppliers (id, tenant_id, name, vendor_no, created_at, updated_at) VALUES ('v1', 't1', 'Al Noor Traders', 'V-1', ?, ?)`, T, T);
  let page = await view(hospital, "/hospital/purchase-cell/services");
  const id = randomUUID();
  const typed = { vendor: "v1", description: "Tent for the camp", amount: "5000", tax: "0", discount: "500" };
  assert.match((await send(hospital, "/hospital/purchase-cell/services", action(page, "New service bill"), typed, id)).message!, /saved/);
  assert.equal((await send(hospital, "/hospital/purchase-cell/services", action(page, "New service bill"), typed, id)).message, "Already saved.");
  assert.equal(count("hospital_service_bills"), 1);
  page = await view(hospital, "/hospital/purchase-cell/services");
  assert.equal(rows(page)[0].amount, "Rs 4,500");
  await send(hospital, "/hospital/purchase-cell/services", action(page, "Delete"), {});
  assert.equal(rows(await view(hospital, "/hospital/purchase-cell/services")).length, 0);
});

test("a request for rates is sent once, the lowest quote is ordered, and the order can be cancelled", async () => {
  await assert.rejects(view(hospital, "/hospital/purchase-cell/eprocurement"), /does not have/);
  run(`UPDATE tenants SET eprocurement_allowed = 1 WHERE id = 't1'`);
  run(`INSERT INTO suppliers (id, tenant_id, name, vendor_no, created_at, updated_at) VALUES ('v1', 't1', 'Al Noor Traders', 'V-1', ?, ?)`, T, T);
  run(`INSERT INTO suppliers (id, tenant_id, name, vendor_no, created_at, updated_at) VALUES ('v2', 't1', 'Bismillah Stationers', 'V-2', ?, ?)`, T, T);
  let page = await view(hospital, "/hospital/purchase-cell/eprocurement");
  const id = randomUUID();
  const typed = { vendors: ["v1", "v2"], title: "Stationery", lines: "A4 paper, 20, Ream" };
  assert.match((await send(hospital, "/hospital/purchase-cell/eprocurement", action(page, "New order"), typed, id)).message!, /^RFQ-0001 sent/);
  assert.equal((await send(hospital, "/hospital/purchase-cell/eprocurement", action(page, "New order"), typed, id)).message, "Already saved.");
  assert.equal(count("hospital_rfqs"), 1);
  const rfq = get(`SELECT id FROM hospital_rfqs`).id as string;
  const item = get(`SELECT id FROM hospital_rfq_items`).id as string;
  for (const [v, rate] of [["v1", 900], ["v2", 850]] as const) {
    run(`INSERT INTO hospital_rfq_quotes (id, tenant_id, rfq_id, rfq_item_id, vendor_id, rate, available, created_at, updated_at) VALUES (?, 't1', ?, ?, ?, ?, 1, ?, ?)`, randomUUID(), rfq, item, v, rate, T, T);
    run(`UPDATE hospital_rfq_vendors SET status = 'quoted' WHERE rfq_id = ? AND vendor_id = ?`, rfq, v);
  }
  let detail = await view(hospital, "/hospital/purchase-cell/eprocurement", { rfq });
  assert.match(rows(detail)[0].detail!, /850/);
  await send(hospital, "/hospital/purchase-cell/eprocurement", action(detail, "Issue purchase orders"), { [`a_${item}`]: "v2" }, randomUUID());
  assert.equal(get(`SELECT total FROM hospital_purchase_orders`).total, 17000);
  detail = await view(hospital, "/hospital/purchase-cell/eprocurement", { tab: "orders" });
  const po = rows(detail)[0].open!;
  const order = await view(hospital, po.page, po.params);
  await send(hospital, po.page, action(order, "Cancel order"), { reason: "Not needed" });
  assert.equal(get(`SELECT status FROM hospital_purchase_orders`).status, "cancelled");
});

test("a patient's medical record lists the visits and forms, and is offered only to a hospital", async () => {
  await send(hospital, "/hospital/patients", action(await view(hospital, "/hospital/patients"), "Register patient"), { name: "Nasir Ali", gender: "Male", age_years: "55" });
  const patient = get(`SELECT id FROM hospital_patients`).id as string;
  run(`INSERT INTO hospital_episodes (id, tenant_id, episode_no, type, patient_id, date, status, diagnosis, created_at, updated_at) VALUES ('er1', 't1', 'OPD-R1', 'opd', ?, '2026-12-08', 'closed', 'Gastritis', ?, ?)`, patient, T, T);
  const list = await view(hospital, "/hospital/patients");
  const open = action(list, "Medical record").open!;
  const rec = await view(hospital, open.page, open.params);
  assert.match(JSON.stringify(rec.sections), /Gastritis/);
  assert.equal(figure(rec, "Visits"), "1");
  await send(centre, "/hospital/patients", action(await view(centre, "/hospital/patients"), "Register patient"), { name: "C", gender: "Male", age_years: "30" });
  const centrePatients = await view(centre, "/hospital/patients");
  assert.throws(() => action(centrePatients, "Medical record"), /no "Medical record"/);
});

test("the hospital profile is saved and the linked pharmacy page offers a token", async () => {
  const v = await view(hospital, "/hospital/profile");
  await send(hospital, "/hospital/profile", action(v, "Edit profile"), { name: "Care Hospital", city: "Multan", total_beds: "120" });
  const after = await view(hospital, "/hospital/profile");
  assert.match(JSON.stringify(after), /Care Hospital/);
  assert.match(JSON.stringify(after), /Multan/);
  assert.doesNotMatch(JSON.stringify(await view(centre, "/hospital/profile")), /Total beds/);
  const ph = await view(hospital, "/hospital/pharmacy");
  assert.match(JSON.stringify(ph), /Not linked yet/);
  assert.ok(action(ph, "Link pharmacy"));
});

test("the doctor desk lists the queue, takes vitals and notes, adds a medicine once, and finishes the visit", async () => {
  await send(hospital, "/hospital/patients", action(await view(hospital, "/hospital/patients"), "Register patient"), { name: "Bilal Khan", gender: "Male", age_years: "40" });
  const patient = get(`SELECT id FROM hospital_patients`).id as string;
  const day = new Date().toISOString().slice(0, 10);
  run(`INSERT INTO hospital_episodes (id, tenant_id, episode_no, type, patient_id, date, status, consult_status, token_no, created_at, updated_at) VALUES ('ed1', 't1', 'OPD-D1', 'opd', ?, ?, 'open', 'waiting', 3, ?, ?)`, patient, day, T, T);
  const q = await view(hospital, "/hospital/doctor");
  assert.match(JSON.stringify(q.sections), /Bilal Khan/);
  const v = await view(hospital, "/hospital/doctor", { id: "ed1" });
  await send(hospital, "/hospital/doctor", action(v, "Start"), {});
  await send(hospital, "/hospital/doctor", action(v, "Vital signs"), { pulse: "80", bp_systolic: "130", bp_diastolic: "85" });
  await send(hospital, "/hospital/doctor", action(v, "Consultation notes"), { diagnosis: "Flu", complaint: "Fever" });
  const med = { name: "Panadol", dose: "1", frequency: "BD (twice a day)", duration: "3", qty: "6" };
  const id = "6f1c2a3e-9d4b-4c7a-8e21-0a1b2c3d4e5f";
  await send(hospital, "/hospital/doctor", action(v, "Add medicine"), med, id);
  await send(hospital, "/hospital/doctor", action(v, "Add medicine"), med, id);
  assert.equal(count("hospital_rx_items"), 1);
  await assert.rejects(send(hospital, "/hospital/doctor", action(v, "Add medicine"), { ...med, frequency: "" }, "7f1c2a3e-9d4b-4c7a-8e21-0a1b2c3d4e60"), /how often/);
  const after = await view(hospital, "/hospital/doctor", { id: "ed1" });
  assert.match(JSON.stringify(after.sections), /Flu/);
  assert.match(JSON.stringify(after.sections), /BP 130\/85/);
  await send(hospital, "/hospital/doctor", action(after, "Finish visit"), {});
  assert.equal(get(`SELECT consult_status s FROM hospital_episodes WHERE id = 'ed1'`).s, "done");
});

test("the hospital dashboard shows today's counts and open episodes", async () => {
  await send(hospital, "/hospital/patients", action(await view(hospital, "/hospital/patients"), "Register patient"), { name: "Hina Raza", gender: "Female", age_years: "30" });
  const patient = get(`SELECT id FROM hospital_patients`).id as string;
  const day = new Date().toISOString().slice(0, 10);
  run(`INSERT INTO hospital_episodes (id, tenant_id, episode_no, type, patient_id, date, status, created_at, updated_at) VALUES ('dash1', 't1', 'OPD-H1', 'opd', ?, ?, 'open', ?, ?)`, patient, day, T, T);
  const d = await view(hospital, "/hospital");
  assert.equal(figure(d, "Total patients"), "1");
  assert.equal(figure(d, "Tokens issued") !== undefined, true);
  assert.match(JSON.stringify(d.sections), /Hina Raza/);
});

test("another hospital's episode is never reached", async () => {
  run(`INSERT INTO hospital_patients (id, tenant_id, mr_no, name, gender, created_at, updated_at) VALUES ('p2', 't2', 'MR-1', 'Other', 'Male', ?, ?)`, T, T);
  run(`INSERT INTO hospital_episodes (id, tenant_id, episode_no, type, patient_id, date, status, created_at, updated_at) VALUES ('e2', 't2', 'OPD-1', 'opd', 'p2', '2026-12-08', 'open', ?, ?)`, T, T);
  await assert.rejects(view(hospital, "/hospital/episodes/view", { id: "e2" }), /not found/i);
  assert.equal(rows(await view(hospital, "/hospital/episodes", { status: "" })).length, 0);
});
