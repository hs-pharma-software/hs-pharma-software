/** The Doctor Desk as the Android app's own screen: the doctor's OPD queue and, for
 * one visit, vital signs, consultation notes, the prescription (by generic name from
 * the administrator's Selected Brands), sending it to the pharmacy, and ordering lab
 * tests and scans. The website's own functions (lib/repo/hospitalOpd.ts) do every
 * check, including that a doctor's login sees only their own patients. */
import { hospitalEpisodesRepo, hospitalPatientsRepo, hospitalServicesRepo } from "../../lib/repo/hospital.ts";
import {
  listHospitalDoctors, listOpdQueue, listRx, listVisitOrders, orderInvestigation, ownDoctorScope, saveConsultationNotes, saveRx, sendRxToPharmacy, staffForCurrentUser, type RxDraft,
} from "../../lib/repo/hospitalOpd.ts";
import { getPharmacyLink } from "../../lib/repo/clinic.ts";
import { listSelectedBrands } from "../../lib/repo/brandSelections.ts";
import { listVitals, recordVitals } from "../../lib/repo/medicalRecord.ts";
import { cToF, fToC, VITAL_NORMS, vitalsSummary, type VitalValues } from "../../config/vitalNorms.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, num, numOrNull, rs, str, strOrNull, type Field, type Page, type Row, type Screen, type Tone } from "./types";

const STATUS: Record<string, { text: string; tone: Tone }> = { waiting: { text: "Waiting", tone: "warn" }, in_consultation: { text: "With doctor", tone: "info" }, done: { text: "Seen", tone: "good" } };
const FREQUENCIES = ["OD (once a day)", "BD (twice a day)", "TDS (three times)", "QID (four times)", "HS (at night)", "SOS (when needed)"];

const toDraft = (r: Awaited<ReturnType<typeof listRx>>[number]): RxDraft => ({
  product_id: r.product_id, product_name: r.product_name, generic_name: r.generic_name, dose: r.dose, route: r.route, frequency: r.frequency, duration: r.duration, qty: r.qty, instructions: r.instructions,
});

async function ownVisit(id: string) {
  const ep = await hospitalEpisodesRepo.get(id);
  if (!ep) throw new Error("Visit not found in this hospital.");
  const own = await ownDoctorScope();
  if (own && ep.doctor_id !== own) throw new Error("This patient is another doctor's. You see only your own patients.");
  return ep;
}

const doctor: Page<S> = {
  menu: "/hospital/doctor",
  async view(s, params) {
    if (params.id) return visit(s, params.id);
    const date = params.date || s.today;
    const own = await ownDoctorScope();
    const me = await staffForCurrentUser().catch(() => null);
    const doctors = own ? [] : await listHospitalDoctors();
    const queue = await listOpdQueue({ date, doctorId: params.doctor || null, search: params.q });
    return {
      title: me && own ? `Doctor Desk · ${me.name}` : "Doctor Desk", search: "Slip no, token, name, MR or phone", refresh: 20,
      filters: [
        { key: "date", label: "Day", type: "date", value: date },
        ...(own ? [] : [{ key: "doctor", label: "Doctor", type: "choice" as const, value: params.doctor ?? "", options: [{ value: "", label: "All doctors" }, ...doctors.map((d) => ({ value: d.id, label: d.name, detail: d.designation ?? undefined }))] }]),
      ],
      sections: [{
        empty: "No patients.",
        rows: queue.map((q): Row => ({
          title: `${q.token_no ? `#${q.token_no} ` : ""}${q.patient_name}`, detail: join(q.episode_no, !own && q.doctor_name),
          pill: STATUS[q.consult_status ?? "waiting"], open: { page: "/hospital/doctor", params: { id: q.id } },
        })),
      }],
    };
  },
  ops: {
    start: { async run(_s, a) { await ownVisit(str(a.id)); await saveConsultationNotes(str(a.id), { consult_status: "in_consultation" }); return { message: "Consultation started." }; } },
    finish: {
      async run(_s, a) {
        const ep = await ownVisit(str(a.id));
        if (ep.followup_date && ep.followup_date < localDate()) throw new Error("The follow-up date has passed. Choose a later day first.");
        await saveConsultationNotes(ep.id, { consult_status: "done" });
        return { message: "Visit finished." };
      },
    },
    vitals: {
      async run(_s, a, v) {
        const ep = await ownVisit(str(a.id));
        const vit: VitalValues = {};
        for (const n of VITAL_NORMS) vit[n.key] = str(v[n.key]).trim();
        if (!Object.values(vit).some((x) => x)) throw new Error("Enter at least one reading.");
        const t = numOrNull(vit.temperature_f);
        await recordVitals(ep.id, {
          bp_systolic: numOrNull(vit.bp_systolic), bp_diastolic: numOrNull(vit.bp_diastolic), pulse: numOrNull(vit.pulse), temperature_c: t == null ? null : fToC(t),
          spo2: numOrNull(vit.spo2), resp_rate: numOrNull(vit.resp_rate), weight_kg: numOrNull(vit.weight_kg), blood_sugar: numOrNull(vit.blood_sugar),
        });
        await saveConsultationNotes(ep.id, { vitals: vitalsSummary(vit) });
        return { message: "Vital signs saved." };
      },
    },
    notes: {
      async run(_s, a, v) {
        const ep = await ownVisit(str(a.id));
        const follow = strOrNull(v.followup_date);
        if (follow && follow < localDate()) throw new Error("The follow-up date has passed. Choose a later day.");
        await saveConsultationNotes(ep.id, {
          complaint: strOrNull(v.complaint), findings: strOrNull(v.findings), diagnosis: strOrNull(v.diagnosis), advice: strOrNull(v.advice), followup_date: follow,
          consult_status: ep.consult_status === "done" ? "done" : "in_consultation",
        });
        return { message: "Notes saved." };
      },
    },
    addMedicine: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        await ownVisit(str(a.id));
        const qty = num(v.qty);
        if (!str(v.frequency)) throw new Error("Choose how often.");
        if (!(qty >= 1)) throw new Error("Quantity must be at least 1.");
        const brands = await listSelectedBrands("").catch(() => []);
        const chosen = brands.find((b) => b.id === str(v.medicine));
        const name = chosen?.product_name ?? str(v.name).trim();
        if (!name) throw new Error("Choose or type the medicine.");
        const lines = (await listRx(str(a.id))).filter((r) => r.order_type !== "inpatient").map(toDraft);
        lines.push({ product_id: chosen?.product_id ?? null, product_name: name, generic_name: chosen?.generic_label ?? null, dose: strOrNull(v.dose) ?? "1", route: "Oral", frequency: str(v.frequency), duration: strOrNull(v.duration), qty, instructions: strOrNull(v.instructions) });
        await saveRx(str(a.id), lines);
        return { message: "Medicine added." };
      },
    },
    removeMedicine: {
      async run(_s, a) {
        await ownVisit(str(a.id));
        const lines = (await listRx(str(a.id))).filter((r) => r.order_type !== "inpatient" && r.id !== str(a.line)).map(toDraft);
        await saveRx(str(a.id), lines);
        return { message: "Removed." };
      },
    },
    send: {
      once: ONCE_AUDIT,
      async run(_s, a) {
        await ownVisit(str(a.id));
        const lines = await listRx(str(a.id));
        const bad = lines.find((l) => !l.frequency || !(Number(l.qty) >= 1));
        if (bad) throw new Error(`${bad.product_name} needs a frequency and a quantity.`);
        await sendRxToPharmacy(str(a.id));
        return { message: "Sent to the pharmacy." };
      },
    },
    order: { once: ONCE_AUDIT, async run(_s, a, v) { await ownVisit(str(a.id)); await orderInvestigation(str(a.id), str(v.service)); return { message: "Ordered. The fee goes on the bill." }; } },
  },
};

async function visit(_s: S, id: string): Promise<Screen> {
  const ep = await ownVisit(id);
  const patient = await hospitalPatientsRepo.get(ep.patient_id);
  const [rx, orders, link, brands, vitals, services] = await Promise.all([
    listRx(id), listVisitOrders(id), getPharmacyLink().catch(() => null), listSelectedBrands("").catch(() => []), listVitals(id).catch(() => []),
    hospitalServicesRepo.list({ orderBy: "name ASC" }),
  ]);
  const last = vitals.at(-1);
  const sv = (n: number | null | undefined) => (n == null ? "" : String(n));
  const vitalValue: Record<string, string> = last ? {
    bp_systolic: sv(last.bp_systolic), bp_diastolic: sv(last.bp_diastolic), pulse: sv(last.pulse), temperature_f: last.temperature_c == null ? "" : String(cToF(last.temperature_c)),
    spo2: sv(last.spo2), resp_rate: sv(last.resp_rate), weight_kg: sv(last.weight_kg), blood_sugar: sv(last.blood_sugar),
  } : {};
  const open = ep.consult_status !== "done";
  const lines = rx.filter((r) => r.order_type !== "inpatient");
  const sent = lines.find((r) => r.sent_at)?.sent_at ?? null;
  const byGeneric = brands.length > 0;
  const orderOptions = (cat: string) => services.filter((x) => x.is_active && x.category === cat).map((x) => ({ value: x.id, label: x.name, detail: rs(x.rate) }));
  const note = (label: string, text: string | null | undefined): Row[] => (text ? [{ title: label, detail: text }] : []);
  const medicineFields: Field[] = [
    byGeneric
      ? { key: "medicine", label: "Medicine (generic)", type: "choice", required: true, options: brands.map((b) => ({ value: b.id, label: b.generic_label, detail: b.product_name })) }
      : { key: "name", label: "Medicine", type: "text", required: true },
    { key: "dose", label: "Dose", type: "text", value: "1" },
    { key: "frequency", label: "How often", type: "choice", required: true, options: FREQUENCIES.map((f) => ({ value: f, label: f })) },
    { key: "duration", label: "Days", type: "text" }, { key: "qty", label: "Quantity", type: "number", value: 1, required: true }, { key: "instructions", label: "Instructions", type: "text" },
  ];
  return {
    title: patient?.name ?? "Visit",
    actions: [
      ...(ep.consult_status !== "in_consultation" && open ? [{ label: "Start", icon: "check" as const, op: "start", args: { id } }] : []),
      ...(open ? [{ label: "Finish visit", icon: "check" as const, op: "finish", args: { id }, confirm: "Finish this visit?" }] : []),
      { label: "Vital signs", icon: "edit" as const, op: "vitals", args: { id }, fields: VITAL_NORMS.map((n): Field => ({ key: n.key, label: `${n.label} (${n.unit})`, type: "number", value: vitalValue[n.key] ?? "", help: n.normalText !== "—" ? `Normal ${n.normalText}` : undefined })) },
      { label: "Consultation notes", icon: "edit" as const, op: "notes", args: { id }, fields: [
        { key: "complaint", label: "Complaint", type: "multiline", value: ep.complaint ?? "" }, { key: "findings", label: "Examination", type: "multiline", value: ep.findings ?? "" },
        { key: "diagnosis", label: "Diagnosis", type: "multiline", value: ep.diagnosis ?? "" }, { key: "advice", label: "Advice", type: "multiline", value: ep.advice ?? "" },
        { key: "followup_date", label: "Follow-up on", type: "date", value: ep.followup_date ?? "" },
      ] },
      { label: "Add medicine", icon: "add" as const, op: "addMedicine", args: { id }, fields: medicineFields },
      ...(lines.length && link ? [{ label: "Send to pharmacy", icon: "send" as const, op: "send", args: { id }, confirm: "Send this prescription to the hospital pharmacy?" }] : []),
      { label: "Order lab test", icon: "add" as const, op: "order", args: { id }, fields: [{ key: "service", label: "Test", type: "choice", required: true, options: orderOptions("lab") }] },
      { label: "Order scan", icon: "add" as const, op: "order", args: { id }, fields: [{ key: "service", label: "Study", type: "choice", required: true, options: orderOptions("imaging") }] },
    ],
    sections: [
      {
        note: patient?.allergies ? `Allergies: ${patient.allergies}` : undefined,
        figures: [
          { label: "Token", value: String(ep.token_no ?? "—") }, { label: "Visit", value: ep.episode_no }, { label: "MR", value: patient?.mr_no ?? "" },
          { label: "Age", value: patient?.age_years != null ? `${patient.age_years} y` : "—" }, { label: "Sex", value: patient?.gender ?? "—" }, { label: "Status", value: STATUS[ep.consult_status ?? "waiting"]?.text ?? "Waiting" },
        ].filter((f) => f.value),
      },
      { rows: [{ title: "Patient record and history", detail: "Earlier visits, labs, scans and forms", open: { page: "/hospital/patients/record", params: { id: ep.patient_id } } }] },
      { title: "Consultation", empty: "Nothing written yet.", rows: [...note("Vitals", ep.vitals), ...note("Complaint", ep.complaint), ...note("Examination", ep.findings), ...note("Diagnosis", ep.diagnosis), ...note("Advice", ep.advice), ...note("Follow-up", ep.followup_date && dmy(ep.followup_date))] },
      {
        title: "Prescription", note: sent ? `Sent to the pharmacy ${dmy(sent.slice(0, 10))}.` : link ? undefined : "No pharmacy linked: link one in Linked Pharmacy to send prescriptions.", empty: "No medicines yet.",
        rows: lines.map((r): Row => ({
          title: byGeneric && r.generic_name ? r.generic_name : r.product_name, detail: join(r.dose, r.frequency, r.duration && `${r.duration} days`, `Qty ${r.qty}`, r.instructions),
          actions: [{ label: "Remove", icon: "delete", danger: true, op: "removeMedicine", args: { id, line: r.id }, confirm: `Remove ${r.product_name}?` }],
        })),
      },
      {
        title: "Tests and scans", empty: "Nothing ordered.",
        rows: orders.map((o): Row => ({
          title: o.name, detail: join(o.order_no, o.result && `Result: ${o.result}`),
          pill: o.fee > 0 && !o.paid ? { text: `Fee ${rs(o.fee)} unpaid`, tone: "bad" } : o.status === "reported" ? { text: "Reported", tone: "good" } : { text: "In progress", tone: "info" },
        })),
      },
    ],
  };
}

export const hospitalDoctorPages: Record<string, Page<S>> = { "/hospital/doctor": doctor };
