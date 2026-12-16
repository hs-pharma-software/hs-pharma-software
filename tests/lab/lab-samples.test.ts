/** Haseena, laboratory: sample labels with barcodes that scan back to their
 * visit, how long samples wait, the turnaround report, a day's visits on this
 * computer's own calendar, and every new read allowed to limited staff. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { BitArray, Code128Reader } from "@zxing/library";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { setTestDb } from "../shims/db.ts";
import { useAuthStore, type SessionTenant } from "@/store/authStore";
import { analyzeSql, authorize, type Caller } from "@/server/sqlPolicy";
import { savePatient } from "@/lib/repo/clinic";
import { saveClinicService } from "@/lib/repo/clinicServices";
import { createLabVisit, collectSamples, enterLabResult, verifyLabResults, findLabVisitByNo, getLabVisit, labSampleLabels, labTurnaroundData, listLabVisits, labDayStats } from "@/lib/repo/lab";
import { code128Bars, code128Symbols } from "@/lib/code128";
import { duration, median, minutesBetween, turnaround } from "@/lib/labTime";
import { localDate, localDayUtcRange, localStamp } from "@/lib/localDate";

const tenant: SessionTenant = {
  id: "lab-a", name: "City Lab", subscriptionStatus: "active", subscriptionExpiresAt: null, allowedModules: [], maxStaffLogins: 5,
  maxInvoicesPerMonth: null, mrpDiscountPct: 0, sourceTenantId: null, businessType: "lab",
};
let db: DatabaseSync;
const as = (id: string, tenantId = "lab-a") =>
  useAuthStore.setState({ currentUser: { id, username: id, displayName: id, role: "owner", tenantId, permissions: null }, currentTenant: { ...tenant, id: tenantId } });
beforeEach(() => { db = fullSchemaDb(); setTestDb(db); as("Reception"); });

async function visit() {
  const p = await savePatient(null, { name: "Ayesha", gender: "Female", phone: "03001234567" });
  const cbc = await saveClinicService(null, { name: "CBC", category: "lab", rate: 800, sample_type: "Blood (EDTA)" });
  const esr = await saveClinicService(null, { name: "ESR", category: "lab", rate: 200, sample_type: "blood (edta)" });
  const urine = await saveClinicService(null, { name: "Urine R/E", category: "lab", rate: 250, sample_type: "Urine" });
  const other = await saveClinicService(null, { name: "Other test", category: "lab", rate: 100 });
  return createLabVisit({ patientId: p.id, serviceIds: [cbc.id, esr.id, urine.id, other.id], priority: "urgent" });
}

/** Reads a barcode's bars the way a scanner does (the zxing library). */
function scan(text: string): string {
  const { bars, width } = code128Bars(text);
  const scale = 3, quiet = 12;
  const row = new BitArray((width + quiet * 2) * scale);
  for (const [x, w] of bars) for (let i = (x + quiet) * scale; i < (x + w + quiet) * scale; i++) row.set(i);
  return new Code128Reader().decodeRow(0, row).getText();
}

test("barcodes read back exactly, with digit runs packed to keep a visit number small", () => {
  for (const t of ["LV-20261130-001", "LV-20261201-1234", "ABC 123456", "12345", "99", "A1", "hello-world/42", "000000001"]) assert.equal(scan(t), t, t);
  // Every character a barcode may hold.
  const all = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");
  for (let i = 0; i < all.length; i += 12) assert.equal(scan(all.slice(i, i + 12)), all.slice(i, i + 12));
  // A visit number fits a 50 mm label at 0.25 mm a bar, quiet edges included.
  assert.ok((code128Bars("LV-20261130-001").width + 20) * 0.25 <= 50, String(code128Bars("LV-20261130-001").width));
  assert.ok(code128Symbols("LV-20261130-001").length < "LV-20261130-001".length + 3);
  for (const bad of ["", "عائشہ", "a\nb"]) assert.throws(() => code128Symbols(bad));
});

test("one label for each kind of sample, and a scanned number opens that visit only for its own lab", async () => {
  const r = await visit();
  assert.deepEqual(await labSampleLabels(r.visit.id), [
    { sample: "Blood (EDTA)", tests: ["CBC", "ESR"] }, { sample: "Urine", tests: ["Urine R/E"] }, { sample: "Sample", tests: ["Other test"] },
  ]);
  assert.equal(await findLabVisitByNo(` ${r.visit.visit_no.toLowerCase()} `), r.visit.id);
  for (const nothing of ["LV-19990101-001", "Ayesha", "", "LV-1"]) assert.equal(await findLabVisitByNo(nothing), null, nothing);
  as("Someone", "lab-b");
  assert.equal(await findLabVisitByNo(r.visit.visit_no), null, "another lab's visit is never found");
  assert.deepEqual(await labSampleLabels(r.visit.id), []);
});

test("waiting times follow the oldest step, and turnaround counts released tests in the period", async () => {
  const r = await visit();
  const [cbc, esr, urine] = r.orders;
  const stamp = (id: string, set: Record<string, string>) => db.prepare(`UPDATE clinic_orders SET ${Object.keys(set).map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...Object.values(set), id);
  for (const o of r.orders) stamp(o.id, { ordered_at: "2026-11-10 09:00" });
  await collectSamples([cbc.id, esr.id]);
  stamp(cbc.id, { collected_at: "2026-11-10 09:30" });
  stamp(esr.id, { collected_at: "2026-11-10 10:00" });
  let row = (await listLabVisits({ stage: "samples" }))[0];
  assert.equal(row.sample_wait, "2026-11-10 09:00", "an uncollected sample waits since registration");
  assert.equal(row.verify_wait, null);
  await enterLabResult(cbc.id, { value: "12" });
  row = (await listLabVisits({ stage: "verify" }))[0];
  assert.equal(row.verify_wait, "2026-11-10 09:30");
  await enterLabResult(esr.id, { value: "5" });
  await verifyLabResults([cbc.id, esr.id]);
  stamp(cbc.id, { verified_at: "2026-11-10 11:00" });
  stamp(esr.id, { verified_at: "2026-11-11 09:00" });

  const d = await labTurnaroundData({ from: "2026-11-10", to: "2026-11-11" });
  assert.equal(d.released.length, 2);
  assert.equal(d.open, 2);
  assert.equal(d.oldestOpen, "2026-11-10 09:00");
  const t = turnaround(d.released);
  assert.deepEqual(t.rows.map((x) => [x.name, x.released, x.median, x.toSample, x.toRelease]), [["ESR", 1, 1440, 60, 1380], ["CBC", 1, 120, 30, 90]]);
  assert.deepEqual([t.all.released, t.all.median, t.all.longest, t.all.average], [2, 780, 1440, 780]);
  assert.equal((await labTurnaroundData({ from: "2026-11-10", to: "2026-11-10" })).released.length, 1, "by the day it was verified");
  assert.equal((await labTurnaroundData({ from: "2026-11-10", to: "2026-11-11", priority: "routine" })).released.length, 0);
  assert.equal((await labTurnaroundData({ from: "2026-11-10", to: "2026-11-11", priority: "urgent" })).open, 2);
  assert.ok(urine.id);
  as("Other lab", "lab-b");
  assert.equal((await labTurnaroundData({ from: "2026-11-10", to: "2026-11-11" })).released.length, 0);
});

test("times: missing or reversed stamps are not timed", () => {
  assert.equal(minutesBetween("2026-11-10 09:00", "2026-11-10 10:30"), 90);
  assert.equal(minutesBetween(null, "2026-11-10 10:30"), null);
  assert.equal(minutesBetween("2026-11-10 10:30", "2026-11-10 09:00"), null);
  assert.deepEqual([median([]), median([5]), median([1, 9, 5]), median([1, 3])], [null, 5, 5, 2]);
  assert.deepEqual([duration(null), duration(0), duration(59), duration(60), duration(185), duration(1440), duration(3120)], ["—", "0 min", "59 min", "1 h", "3 h 5 min", "1 d", "2 d 4 h"]);
  const only = turnaround([{ name: "X", ordered_at: "2026-11-10 09:00", collected_at: null, verified_at: "2026-11-10 10:00" }]);
  assert.deepEqual([only.all.released, only.all.median, only.all.toSample, only.all.toRelease], [1, 60, null, null]);
});

test("a day's visits are the local day's, from midnight to midnight, though stamped in UTC", async () => {
  const r = await visit();
  const day = "2026-11-10";
  const [start, end] = localDayUtcRange(day);
  assert.equal(localStamp(start), `${day} 00:00`);
  assert.equal(localStamp(end), "2026-11-11 00:00");
  const at = (iso: string) => db.prepare(`UPDATE lab_visits SET created_at = ? WHERE id = ?`).run(iso, r.visit.id);
  const counted = async () => [(await listLabVisits({ date: day })).length, (await labDayStats(day)).visits];
  at(start);
  assert.deepEqual(await counted(), [1, 1], "one minute past midnight counts");
  at(new Date(Date.parse(end) - 1).toISOString());
  assert.deepEqual(await counted(), [1, 1]);
  at(end);
  assert.deepEqual(await counted(), [0, 0]);
  at(new Date(Date.parse(start) - 1).toISOString());
  assert.deepEqual(await counted(), [0, 0]);
  assert.equal((await labDayStats(localDate())).visits, 0);
});

test("the server allows the new reads to limited lab staff", async () => {
  const r = await visit();
  const known = new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((x) => x.name));
  const asked: string[] = [];
  const spy = db.prepare.bind(db);
  db.prepare = ((sql: string) => { asked.push(sql); return spy(sql); }) as typeof db.prepare;
  await findLabVisitByNo(r.visit.visit_no);
  await labSampleLabels(r.visit.id);
  await getLabVisit(r.visit.id);
  await listLabVisits({ stage: "samples" });
  await labTurnaroundData({ from: "2026-11-01", to: "2026-11-30" });
  db.prepare = spy as typeof db.prepare;
  assert.ok(asked.length >= 6);
  for (const permissions of [["lab_samples"], ["lab_reports"], ["lab_reception"], ["lab_verify"]]) {
    const staff: Caller = { userId: "s", role: "staff", tenantId: "lab-a", permissions, actions: [], tenantDeniedActions: [], businessType: "lab" };
    for (const sql of asked) {
      const decision = authorize(analyzeSql(sql), staff, known);
      assert.ok(decision.ok, `${permissions}: ${decision.ok ? "" : decision.reason} ${sql.slice(0, 80)}`);
    }
  }
});
