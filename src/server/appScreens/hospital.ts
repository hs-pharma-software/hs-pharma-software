/** A hospital's daily-work pages as the Android app's own screens: patients,
 * reception (OPD booking and fees), the OPD queue, and episodes (charges,
 * payments, the doctor's notes, tests, discharge). The website's own functions
 * (lib/repo/hospital.ts, hospitalOpd.ts, receptionFees.ts) do every read and save. */
import { dbSelect } from "../../lib/db.ts";
import {
  addCharge, addPayment, deleteCharge, hospitalEpisodesRepo, hospitalPatientsRepo, hospitalServicesRepo, listChargesForEpisode, listEpisodes, listPaymentsForEpisode, nextMrNo,
} from "../../lib/repo/hospital.ts";
import {
  bookOpdVisit, listHospitalDoctors, listRx, listVisitOrders, orderInvestigation, payOrderFee, saveConsultationNotes, saveRx,
} from "../../lib/repo/hospitalOpd.ts";
import { collectVisitFees, opdQueueFor } from "../../lib/repo/receptionFees.ts";
import { cancelSurgery, confirmAdmission, declineAdmission, listAdmissionRequests, listSurgeryBookings, markSurgeryDone } from "../../lib/repo/hospitalCare.ts";
import { nextEpisodeNo } from "../../lib/repo/hospital.ts";
import type { HospitalPatient, PaymentMethod } from "../../lib/types-hospital.ts";
import { localDate, localDateTime } from "../../lib/localDate.ts";
import { HttpError } from "../db";
import { radiologyPages } from "./radiology";
import { hospitalFinancePages } from "./hospital-finance";
import { hospitalSetupPages } from "./hospital-setup";
import { hospitalQualityPages } from "./hospital-quality";
import { hospitalEmergencyPages } from "./hospital-emergency";
import { hospitalStorePages } from "./hospital-store";
import { hospitalPayablePages } from "./hospital-payables";
import { hospitalPurchasePages } from "./hospital-purchases";
import { hospitalPayrollPages } from "./hospital-payroll";
import { hospitalBloodPages } from "./hospital-blood";
import { hospitalFacilityPages } from "./hospital-facility";
import { hospitalHrPages } from "./hospital-hr";
import { hospitalCompliancePages } from "./hospital-compliance";
import { hospitalCssdPages } from "./hospital-cssd";
import { hospitalIpcPages } from "./hospital-ipc";
import { hospitalLabPages } from "./hospital-lab";
import { hospitalTraineePages } from "./hospital-trainees";
import { hospitalRecordsPages } from "./hospital-records";
import { hospitalBillingPages } from "./hospital-billing";
import { hospitalBrandPages } from "./hospital-brands";
import { hospitalReportPages } from "./hospital-reports";
import { hospitalEprocurementPages } from "./hospital-eprocurement";
import { hospitalRecordPages } from "./hospital-record";
import { hospitalPharmacyPages } from "./hospital-profile";
import { hospitalDoctorPages } from "./hospital-doctor";
import { hospitalDashboardPages } from "./hospital-dashboard";
import { hospitalMedicinesPages } from "./hospital-medicines";
import { join, ONCE_AUDIT, websiteModule, type S } from "./website-module";
import { dmy, more, num, numOrNull, pick, rs, shown, str, strOrNull, type Action, type Field, type Page, type Row, type Tone, type Values } from "./types";

const METHODS = pick({ cash: "Cash", card: "Card", online: "Online", bank: "Bank" });
const method = (v: unknown) => (str(v) || "cash") as PaymentMethod;
const GENDERS = ["Male", "Female", "Other"].map((x) => ({ value: x, label: x }));
const EPISODE: Record<string, { text: string; tone: Tone }> = { open: { text: "Open", tone: "info" }, discharged: { text: "Discharged", tone: "good" }, cancelled: { text: "Cancelled", tone: "muted" } };
const CONSULT: Record<string, string> = { waiting: "Waiting", in_consultation: "With doctor", done: "Seen" };
const ORDER: Record<string, { text: string; tone: Tone }> = {
  pending: { text: "Waiting", tone: "info" }, in_progress: { text: "In progress", tone: "warn" }, performed: { text: "Done", tone: "warn" }, collected: { text: "Sample taken", tone: "warn" },
  reported: { text: "Reported", tone: "good" }, cancelled: { text: "Cancelled", tone: "muted" },
};

// ── Patients ──

const patientFields = (p: HospitalPatient | null): Field[] => [
  { key: "name", label: "Full name", type: "text", value: p?.name ?? "", required: true },
  { key: "father_name", label: "Father / husband name", type: "text", value: p?.father_name ?? "" },
  { key: "gender", label: "Gender", type: "choice", value: p?.gender ?? "Male", required: true, options: GENDERS },
  { key: "dob", label: "Date of birth", type: "date", value: p?.dob ?? "" },
  { key: "age_years", label: "Or age (years)", type: "number", value: p?.age_years ?? "" },
  { key: "phone", label: "Mobile", type: "phone", value: p?.phone ?? "" },
  { key: "cnic", label: "CNIC", type: "text", value: p?.cnic ?? "" },
  { key: "address", label: "Address", type: "text", value: p?.address ?? "" },
  { key: "city", label: "City", type: "text", value: p?.city ?? "" },
  { key: "blood_group", label: "Blood group", type: "text", value: p?.blood_group ?? "" },
  { key: "allergies", label: "Allergies", type: "text", value: p?.allergies ?? "" },
  { key: "chronic_conditions", label: "Chronic conditions", type: "text", value: p?.chronic_conditions ?? "" },
  { key: "next_of_kin_name", label: "Next of kin", type: "text", value: p?.next_of_kin_name ?? "" },
  { key: "next_of_kin_phone", label: "Next of kin mobile", type: "phone", value: p?.next_of_kin_phone ?? "" },
  { key: "next_of_kin_relation", label: "Relation", type: "text", value: p?.next_of_kin_relation ?? "" },
  { key: "notes", label: "Notes", type: "multiline", value: p?.notes ?? "" },
];
export const hospitalPatientInput = (v: Values): Partial<HospitalPatient> => ({
  name: str(v.name), father_name: strOrNull(v.father_name), gender: (str(v.gender) || "Male") as HospitalPatient["gender"], dob: strOrNull(v.dob), age_years: numOrNull(v.age_years),
  phone: strOrNull(v.phone), cnic: strOrNull(v.cnic), address: strOrNull(v.address), city: strOrNull(v.city), blood_group: strOrNull(v.blood_group), allergies: strOrNull(v.allergies),
  chronic_conditions: strOrNull(v.chronic_conditions), next_of_kin_name: strOrNull(v.next_of_kin_name), next_of_kin_phone: strOrNull(v.next_of_kin_phone),
  next_of_kin_relation: strOrNull(v.next_of_kin_relation), notes: strOrNull(v.notes),
});

export async function findHospitalPatients(term: string, limit = 151): Promise<HospitalPatient[]> {
  const t = term.trim();
  return dbSelect<HospitalPatient>(
    `SELECT * FROM hospital_patients WHERE deleted_at IS NULL ${t ? "AND (name LIKE ? OR mr_no LIKE ? OR phone LIKE ? OR cnic LIKE ?)" : ""} ORDER BY ${t ? "name" : "created_at DESC"} LIMIT ${limit}`,
    t ? Array(4).fill(`%${t}%`) : [],
  );
}

export async function hospitalPatientOptions() {
  return (await findHospitalPatients("", 400)).map((p) => ({ value: p.id, label: p.name, detail: join(p.mr_no, p.phone) }));
}

export async function registerPatient(v: Values) {
  return hospitalPatientsRepo.create({ ...hospitalPatientInput(v), mr_no: await nextMrNo() });
}

export const patients: Page<S> = {
  menu: "/hospital/patients",
  async view(s, params) {
    const rows = await findHospitalPatients(params.q ?? "");
    return {
      title: "Patients", search: "Search by name, MR number, mobile or CNIC",
      actions: [{ label: "Register patient", icon: "add", op: "add", fields: patientFields(null) }],
      sections: [{
        note: more(rows), empty: "No patients found.",
        rows: shown(rows).map((p): Row => ({
          title: p.name, detail: join(p.mr_no, p.gender, p.age_years != null && `${p.age_years} y`, p.phone, p.allergies && `Allergy: ${p.allergies}`),
          actions: [...(s.env.caller.businessType === "hospital" ? [{ label: "Medical record", icon: "people" as const, open: { page: "/hospital/patients/record", params: { id: p.id } } }] : []), { label: "Edit", icon: "edit", op: "edit", args: { id: p.id }, fields: patientFields(p) }, ...(p.phone ? [{ label: "Call", icon: "call" as const, call: p.phone }] : [])],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { const p = await registerPatient(v); return { message: `Registered. MR ${p.mr_no}.` }; } },
    edit: {
      async run(_s, a, v) {
        if (!(await hospitalPatientsRepo.get(str(a.id)))) throw new HttpError(404, "Patient not found.");
        await hospitalPatientsRepo.update(str(a.id), hospitalPatientInput(v));
        return { message: "Saved." };
      },
    },
  },
};

// ── Reception ──

const reception: Page<S> = {
  menu: "/hospital/reception",
  async view(s, params) {
    const [queue, doctors] = await Promise.all([opdQueueFor("all", { date: s.today, search: params.q }), listHospitalDoctors()]);
    const due = queue.reduce((t, r) => t + Math.max(0, Number(r.due)), 0);
    return {
      title: "Reception", search: "Search slip, name, MR or mobile", refresh: 30,
      actions: [{
        label: "New OPD visit", icon: "add", op: "book",
        fields: [
          { key: "patient", label: "Patient", type: "choice", required: true, options: await hospitalPatientOptions(), help: "Not registered yet? Register the patient in Patients first." },
          { key: "doctor", label: "Doctor", type: "choice", required: true, options: doctors.map((d) => ({ value: d.id, label: d.name, detail: join(d.department, Number(d.consultation_fee) > 0 && rs(d.consultation_fee)) })) },
          { key: "method", label: "Fee paid by", type: "choice", value: "cash", options: METHODS },
          { key: "take_fee", label: "Take the doctor's fee now", type: "switch", value: true },
        ],
      }],
      sections: [
        { figures: [{ label: "Visits today", value: String(queue.length) }, { label: "To collect", value: rs(due), strong: due > 0 }] },
        {
          title: "Today's OPD", empty: "No visits today yet.",
          rows: queue.map((r): Row => ({
            title: `${r.token_no ? `#${r.token_no} ` : ""}${r.patient_name}`, detail: join(r.episode_no, r.mr_no, r.doctor_name && `Dr. ${r.doctor_name}`, CONSULT[r.consult_status ?? ""]),
            amount: rs(r.charges), pill: Number(r.due) > 0.009 ? { text: `Due ${rs(r.due)}`, tone: "bad" } : { text: "Paid", tone: "good" },
            open: { page: "/hospital/episodes/view", params: { id: r.id } },
            actions: Number(r.due) > 0.009 ? [{ label: "Take fees", icon: "money", op: "collect", args: { id: r.id }, fields: [{ key: "method", label: "Paid by", type: "choice", value: "cash", options: METHODS }] }] : [],
          })),
        },
      ],
    };
  },
  ops: {
    book: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const r = await bookOpdVisit({ patientId: str(v.patient), doctorId: str(v.doctor), pay: v.take_fee === false ? null : { method: method(v.method) } });
        return { message: `Token ${r.token}${r.fee > 0 ? ` · fee Rs ${r.fee}${r.paid ? " taken" : " due"}` : ""}.`, open: { page: "/hospital/episodes/view", params: { id: r.episode.id } } };
      },
    },
    collect: { once: ONCE_AUDIT, async run(_s, a, v) { const n = await collectVisitFees(str(a.id), "all", method(v.method)); return { message: `Rs ${n} taken.` }; } },
  },
};

// ── OPD queue and episodes ──

const opd: Page<S> = {
  menu: "/hospital/opd",
  async view(s, params) {
    const date = params.date || s.today;
    const rows = await opdQueueFor("all", { date, search: params.q });
    return {
      title: "OPD Queue", search: "Search slip, name, MR or mobile", refresh: 20,
      filters: [{ key: "date", label: "Day", type: "date", value: date }],
      sections: [{
        empty: "No OPD visits on this day.",
        rows: rows.map((r): Row => ({
          title: `${r.token_no ? `#${r.token_no} ` : ""}${r.patient_name}`, detail: join(r.episode_no, r.mr_no, r.doctor_name && `Dr. ${r.doctor_name}`),
          pill: r.consult_status ? { text: CONSULT[r.consult_status] ?? r.consult_status, tone: r.consult_status === "done" ? "good" : r.consult_status === "in_consultation" ? "warn" : "info" } : undefined,
          open: { page: "/hospital/episodes/view", params: { id: r.id } },
          actions: r.consult_status !== "done" ? [
            ...(r.consult_status !== "in_consultation" ? [{ label: "Call in", icon: "check" as const, op: "status", args: { id: r.id, to: "in_consultation" } }] : []),
            { label: "Seen", icon: "check" as const, op: "status", args: { id: r.id, to: "done" } },
          ] : [],
        })),
      }],
    };
  },
  ops: {
    status: {
      async run(_s, a) {
        const to = str(a.to);
        if (!["waiting", "in_consultation", "done"].includes(to)) throw new HttpError(400, "Unknown status.");
        await saveConsultationNotes(str(a.id), { consult_status: to as "done" });
      },
    },
  },
};

const episodes: Page<S> = {
  menu: "/hospital/episodes",
  async view(_s, params) {
    const status = params.status ?? "open";
    const type = params.type ?? "";
    const t = (params.q ?? "").toLowerCase();
    const all = (await listEpisodes({ status: status || undefined, type: type || undefined, limit: 300 })).filter((e) => !t || e.patient_name?.toLowerCase().includes(t) || e.mr_no?.toLowerCase().includes(t) || e.episode_no.toLowerCase().includes(t));
    return {
      title: "Episodes", search: "Search name, MR or episode",
      filters: [
        { key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, { value: "open", label: "Open" }, { value: "discharged", label: "Discharged" }] },
        { key: "type", label: "Kind", type: "choice", value: type, options: [{ value: "", label: "All" }, { value: "opd", label: "OPD" }, { value: "ipd", label: "Inpatient" }, { value: "emergency", label: "Emergency" }] },
      ],
      sections: [{
        note: more(all), empty: "No episodes found.",
        rows: shown(all).map((e): Row => {
          const due = Number(e.total_charges) - Number(e.total_paid);
          return {
            title: e.patient_name ?? "", detail: join(e.episode_no, e.type.toUpperCase(), dmy(e.date), e.department, e.diagnosis), amount: rs(e.total_charges),
            pill: due > 0.5 ? { text: `Due ${rs(due)}`, tone: "bad" } : EPISODE[e.status], open: { page: "/hospital/episodes/view", params: { id: e.id } },
          };
        }),
      }],
    };
  },
};

// ── One episode ──

const chargeFields = async (): Promise<Field[]> => {
  const services = (await hospitalServicesRepo.list({ orderBy: "name ASC" })).filter((x) => x.is_active);
  return [
    { key: "service", label: "Service", type: "choice", options: [{ value: "", label: "Other (type below)" }, ...services.map((x) => ({ value: x.id, label: x.name, detail: join(x.category, rs(x.rate)) }))] },
    { key: "description", label: "Or describe the charge", type: "text" },
    { key: "rate", label: "Rate (when not from the list)", type: "number" },
    { key: "qty", label: "Quantity", type: "number", value: "1" },
    { key: "discount_pct", label: "Discount %", type: "number" },
  ];
};

const episode: Page<S> = {
  menu: ["/hospital/episodes", "/hospital/reception", "/hospital/opd", "/hospital/ipd", "/hospital/emergency"],
  async view(s, params) {
    const e = await hospitalEpisodesRepo.get(params.id ?? "");
    if (!e || e.deleted_at) throw new HttpError(404, "Episode not found.");
    const [patient, charges, payments, orders, rx] = await Promise.all([
      hospitalPatientsRepo.get(e.patient_id), listChargesForEpisode(e.id), listPaymentsForEpisode(e.id), listVisitOrders(e.id), listRx(e.id),
    ]);
    const totalCharges = charges.reduce((t, c) => t + Number(c.amount), 0);
    const paid = payments.reduce((t, p) => t + (p.type === "refund" ? -Number(p.amount) : Number(p.amount)), 0);
    const due = totalCharges - paid;
    const open = e.status === "open";
    const note = (label: string, text: string | null | undefined): Row[] => (text ? [{ title: label, detail: text }] : []);
    const services = (await hospitalServicesRepo.list({ orderBy: "name ASC" })).filter((x) => x.is_active && (x.category === "lab" || x.category === "imaging"));
    const actions: Action[] = open
      ? [
          { label: "Add charge", icon: "add", op: "charge", args: { id: e.id }, fields: await chargeFields() },
          { label: "Receive payment", icon: "money", op: "pay", args: { id: e.id }, fields: [
            { key: "amount", label: "Amount", type: "number", required: true, value: due > 0 ? due : "" }, { key: "method", label: "Paid by", type: "choice", value: "cash", options: METHODS },
            { key: "type", label: "Kind", type: "choice", value: "payment", options: pick({ payment: "Payment", deposit: "Deposit", refund: "Refund" }) }, { key: "reference", label: "Reference", type: "text" },
          ] },
          { label: "Order lab test or study", icon: "add", op: "order", args: { id: e.id }, fields: [{ key: "service", label: "Test or study", type: "choice", required: true, options: services.map((x) => ({ value: x.id, label: x.name, detail: join(x.category === "lab" ? "Lab" : "Radiology", rs(x.rate)) })) }] },
          { label: "Doctor's notes", icon: "edit", op: "notes", args: { id: e.id }, fields: [
            { key: "complaint", label: "Complaint", type: "multiline", value: e.complaint ?? "" }, { key: "vitals", label: "Vitals", type: "text", value: e.vitals ?? "" },
            { key: "findings", label: "Findings", type: "multiline", value: e.findings ?? "" }, { key: "diagnosis", label: "Diagnosis", type: "multiline", value: e.diagnosis ?? "" },
            { key: "advice", label: "Advice", type: "multiline", value: e.advice ?? "" }, { key: "followup_date", label: "Follow-up on", type: "date", value: e.followup_date ?? "" },
          ] },
          { label: "Prescription", icon: "edit", op: "rx", args: { id: e.id }, fields: [{
            key: "items", label: "Medicines", type: "rows",
            value: rx.filter((r) => r.order_type !== "inpatient").map((r) => ({ product_name: r.product_name, dose: r.dose ?? "", frequency: r.frequency ?? "", duration: r.duration ?? "", qty: r.qty, instructions: r.instructions ?? "" })),
            columns: [
              { key: "product_name", label: "Medicine", type: "text" }, { key: "dose", label: "Dose", type: "text" }, { key: "frequency", label: "How often", type: "text" },
              { key: "duration", label: "For how long", type: "text" }, { key: "qty", label: "Quantity", type: "number" }, { key: "instructions", label: "Instructions", type: "text" },
            ],
          }] },
          { label: "Discharge", icon: "check", op: "discharge", args: { id: e.id }, confirm: due > 0.5 ? `This episode still has ${rs(due)} unpaid. Discharge anyway?` : "Mark this episode as discharged?" },
        ]
      : [];
    return {
      title: patient?.name ?? "Episode", actions: [...actions, ...(patient?.phone ? [{ label: "Call patient", icon: "call" as const, call: patient.phone }] : [])],
      sections: [
        { figures: [
          { label: "Episode", value: e.episode_no }, { label: "MR", value: patient?.mr_no ?? "" }, { label: "Kind", value: e.type.toUpperCase() }, { label: "Date", value: dmy(e.date) },
          { label: "Status", value: EPISODE[e.status]?.text ?? e.status }, { label: "Charges", value: rs(totalCharges) }, { label: "Received", value: rs(paid) }, { label: "Due", value: rs(due), strong: due > 0.5 },
          ...(patient?.allergies ? [{ label: "Allergies", value: patient.allergies, strong: true }] : []),
        ].filter((f) => f.value) },
        { title: "Doctor's notes", empty: "Nothing written yet.", rows: [...note("Complaint", e.complaint), ...note("Vitals", e.vitals), ...note("Findings", e.findings), ...note("Diagnosis", e.diagnosis), ...note("Advice", e.advice), ...note("Follow-up", e.followup_date && dmy(e.followup_date))] },
        {
          title: "Tests and studies", empty: "None ordered.",
          rows: orders.map((o): Row => ({
            title: o.name, detail: join(o.order_no, o.result), amount: Number(o.fee) > 0 ? rs(o.fee) : undefined,
            pill: Number(o.fee) > 0 && Number(o.paid) !== 1 ? { text: "Fee due", tone: "bad" } : ORDER[o.status],
            actions: open && Number(o.fee) > 0 && Number(o.paid) !== 1 ? [{ label: "Take fee", icon: "money", op: "orderFee", args: { kind: o.kind, id: o.id }, fields: [{ key: "method", label: "Paid by", type: "choice", value: "cash", options: METHODS }] }] : [],
          })),
        },
        {
          title: "Prescription", empty: "No prescription.",
          rows: rx.filter((r) => r.order_type !== "inpatient").map((r): Row => ({ title: r.product_name, detail: join(r.dose, r.frequency, r.duration, r.qty && `Qty ${r.qty}`, r.instructions) })),
        },
        {
          title: "Charges", empty: "No charges.",
          rows: charges.map((c): Row => ({
            title: c.description, detail: join(dmy(c.charge_date), Number(c.qty) !== 1 && `${c.qty} x ${rs(c.rate)}`, Number(c.discount_pct) > 0 && `${c.discount_pct}% off`), amount: rs(c.amount),
            actions: open ? [{ label: "Remove", icon: "delete", danger: true, op: "removeCharge", args: { id: c.id }, confirm: `Remove ${c.description}?` }] : [],
          })),
        },
        {
          title: "Payments", empty: "No payments.",
          rows: payments.map((p): Row => ({ title: `${p.type === "refund" ? "Refund" : p.type === "deposit" ? "Deposit" : "Payment"} · ${p.method}`, detail: join(p.received_at, p.reference, p.received_by_name), amount: `${p.type === "refund" ? "-" : ""}${rs(p.amount)}` })),
        },
      ],
    };
  },
  ops: {
    charge: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        const svc = str(v.service) ? await hospitalServicesRepo.get(str(v.service)) : null;
        const e = await hospitalEpisodesRepo.get(str(a.id));
        if (!e) throw new HttpError(404, "Episode not found.");
        await addCharge({
          tenant_id: "", episode_id: e.id, service_id: svc?.id ?? null, description: svc?.name ?? str(v.description), department: svc?.department ?? e.department, category: svc?.category ?? null,
          qty: num(v.qty) || 1, rate: svc ? Number(svc.rate) : num(v.rate), discount_pct: num(v.discount_pct), amount: 0, doctor_id: e.doctor_id, performed_by: null, charge_date: localDate(), notes: null, invoice_id: null,
        });
        return { message: "Charge added." };
      },
    },
    removeCharge: { async run(_s, a) { await deleteCharge(str(a.id)); } },
    pay: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        const type = (str(v.type) || "payment") as "payment" | "deposit" | "refund";
        await addPayment({ tenant_id: "", episode_id: str(a.id), type, amount: num(v.amount), method: method(v.method), reference: strOrNull(v.reference), notes: null, received_at: localDateTime() });
        return { message: type === "refund" ? "Refund recorded." : "Payment received." };
      },
    },
    order: { once: ONCE_AUDIT, async run(_s, a, v) { await orderInvestigation(str(a.id), str(v.service)); return { message: "Ordered. The fee goes on the bill." }; } },
    orderFee: { once: ONCE_AUDIT, async run(_s, a, v) { await payOrderFee(str(a.kind) === "imaging" ? "imaging" : "lab", str(a.id), method(v.method)); return { message: "Fee taken." }; } },
    notes: {
      async run(_s, a, v) {
        await saveConsultationNotes(str(a.id), {
          complaint: strOrNull(v.complaint), vitals: strOrNull(v.vitals), findings: strOrNull(v.findings), diagnosis: strOrNull(v.diagnosis), advice: strOrNull(v.advice), followup_date: strOrNull(v.followup_date),
        });
        return { message: "Saved." };
      },
    },
    rx: {
      async run(_s, a, v) {
        const items = (Array.isArray(v.items) ? (v.items as Values[]) : []).filter((i) => str(i.product_name)).map((i) => ({
          product_id: null, product_name: str(i.product_name), generic_name: null, dose: strOrNull(i.dose), route: null, frequency: strOrNull(i.frequency), duration: strOrNull(i.duration),
          qty: num(i.qty) || 1, instructions: strOrNull(i.instructions),
        }));
        await saveRx(str(a.id), items);
        return { message: "Prescription saved." };
      },
    },
    discharge: {
      async run(_s, a) {
        if (!(await hospitalEpisodesRepo.update(str(a.id), { status: "discharged", discharge_date: localDate() }))) throw new HttpError(404, "Episode not found.");
        return { message: "Discharged." };
      },
    },
  },
};

// ── Inpatients and emergency ──

const byType = (type: "ipd" | "emergency", menu: string, title: string, make: string): Page<S> => ({
  menu,
  async view(s, params) {
    const status = params.status ?? "open";
    const t = (params.q ?? "").toLowerCase();
    const all = (await listEpisodes({ status: status || undefined, type, limit: 300 })).filter((e) => !t || e.patient_name?.toLowerCase().includes(t) || e.mr_no?.toLowerCase().includes(t) || e.episode_no.toLowerCase().includes(t));
    return {
      title, search: "Search name, MR or episode", refresh: 30,
      filters: [{ key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, { value: "open", label: "Open" }, { value: "discharged", label: "Discharged" }] }],
      actions: [{
        label: make, icon: "add", op: "make",
        fields: [
          { key: "patient", label: "Patient", type: "choice", required: true, options: await hospitalPatientOptions(), help: "Not registered yet? Register the patient in Patients first." },
          { key: "department", label: "Department", type: "text" }, { key: "date", label: "Date", type: "date", value: s.today },
          ...(type === "ipd" ? [{ key: "room_ward", label: "Ward / room", type: "text" as const }, { key: "bed_no", label: "Bed", type: "text" as const }] : []),
          { key: "notes", label: "Notes", type: "text" },
        ],
      }],
      sections: [{
        note: more(all), empty: "Nobody here.",
        rows: shown(all).map((e): Row => {
          const due = Number(e.total_charges) - Number(e.total_paid);
          return {
            title: e.patient_name ?? "", detail: join(e.episode_no, e.mr_no, dmy(e.date), e.department, e.diagnosis, e.admission_status === "pending" && "Waiting for bed"), amount: rs(e.total_charges),
            pill: due > 0.5 ? { text: `Due ${rs(due)}`, tone: "bad" } : EPISODE[e.status], open: { page: "/hospital/episodes/view", params: { id: e.id } },
          };
        }),
      }],
    };
  },
  ops: {
    make: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const date = str(v.date) || localDate();
        const ep = await hospitalEpisodesRepo.create({
          episode_no: await nextEpisodeNo(type, date), type, patient_id: str(v.patient), doctor_id: null, department: strOrNull(v.department), date, time: localDateTime().slice(11), status: "open",
          room_ward: strOrNull(v.room_ward), bed_no: strOrNull(v.bed_no), admission_date: type === "ipd" ? date : null, discharge_date: null, diagnosis: null, notes: strOrNull(v.notes),
        });
        return { message: `${ep.episode_no} opened.`, open: { page: "/hospital/episodes/view", params: { id: ep.id } } };
      },
    },
  },
});

const admissions: Page<S> = {
  menu: "/hospital/admissions",
  async view(_s, params) {
    const tab = (params.tab || "pending") as "pending" | "confirmed" | "declined";
    const rows = await listAdmissionRequests(tab);
    return {
      title: "Admission Requests", refresh: 30,
      filters: [{ key: "tab", label: "Show", type: "choice", value: tab, options: [{ value: "pending", label: "Waiting" }, { value: "confirmed", label: "Confirmed" }, { value: "declined", label: "Not accepted" }] }],
      sections: [{
        empty: tab === "pending" ? "No admissions waiting." : "Nothing here.",
        rows: rows.map((r): Row => ({
          title: r.patient_name, detail: join(r.episode_no, r.mr_no, r.department, r.doctor_name && `Dr. ${r.doctor_name}`, r.surgery_name && `Surgery: ${r.surgery_name}`, tab === "confirmed" && join(r.room_ward, r.bed_no)),
          pill: { text: r.payment_status === "paid" ? "Paid" : r.payment_status === "no_charges" ? "No charges" : r.payment_status === "partial" ? "Part paid" : "Unpaid", tone: r.payment_status === "paid" ? "good" : "warn" },
          open: { page: "/hospital/episodes/view", params: { id: r.id } },
          actions: tab === "pending" ? [
            { label: "Confirm", icon: "check", op: "confirm", args: { id: r.id }, fields: [{ key: "ward", label: "Ward / room", type: "text", value: r.room_ward ?? "", required: true }, { key: "bed", label: "Bed", type: "text", value: r.bed_no ?? "", required: true }] },
            { label: "Not accepted", icon: "close", danger: true, op: "decline", args: { id: r.id }, fields: [{ key: "reason", label: "Why", type: "text", required: true }] },
          ] : [],
        })),
      }],
    };
  },
  ops: {
    confirm: { async run(_s, a, v) { await confirmAdmission(str(a.id), { wardRoom: str(v.ward), bedNo: str(v.bed) }); return { message: "Admission confirmed." }; } },
    decline: { async run(_s, a, v) { await declineAdmission(str(a.id), str(v.reason)); return { message: "Admission not accepted." }; } },
  },
};

const surgery: Page<S> = {
  menu: "/hospital/surgery",
  async view(_s, params) {
    const status = (params.status || "planned") as "planned" | "done" | "cancelled";
    const rows = await listSurgeryBookings(status);
    return {
      title: "Surgery", refresh: 60,
      filters: [{ key: "status", label: "Show", type: "choice", value: status, options: [{ value: "planned", label: "Planned" }, { value: "done", label: "Done" }, { value: "cancelled", label: "Cancelled" }] }],
      sections: [{
        empty: "No surgeries.",
        rows: rows.map((b): Row => ({
          title: `${b.patient_name} · ${b.surgery_name}`, detail: join(b.episode_no, b.mr_no, b.planned_date && dmy(b.planned_date), b.surgeon_name && `Dr. ${b.surgeon_name}`),
          open: { page: "/hospital/episodes/view", params: { id: b.episode_id } },
          actions: status === "planned" ? [
            { label: "Done", icon: "check", op: "done", args: { id: b.id }, confirm: "Mark this surgery as done?" },
            { label: "Cancel surgery", icon: "close", danger: true, op: "cancel", args: { id: b.id }, fields: [{ key: "reason", label: "Why", type: "text", required: true }] },
          ] : [],
        })),
      }],
    };
  },
  ops: {
    done: { async run(_s, a) { await markSurgeryDone(str(a.id)); } },
    cancel: { async run(_s, a, v) { await cancelSurgery(str(a.id), str(v.reason)); return { message: "Surgery cancelled." }; } },
  },
};

const hospitalPages: Record<string, Page<S>> = {
  "/hospital/patients": patients,
  "/hospital/reception": reception,
  "/hospital/opd": opd,
  "/hospital/episodes": episodes,
  "/hospital/episodes/view": episode,
  "/hospital/ipd": byType("ipd", "/hospital/ipd", "Inpatients (IPD)", "New admission"),
  "/hospital/emergency": byType("emergency", "/hospital/emergency", "Emergency", "New emergency"),
  "/hospital/admissions": admissions,
  "/hospital/surgery": surgery,
  ...hospitalFinancePages,
  ...hospitalSetupPages,
  ...hospitalQualityPages,
  ...hospitalEmergencyPages,
  ...hospitalStorePages,
  ...hospitalPayablePages,
  ...hospitalPurchasePages,
  ...hospitalPayrollPages,
  ...hospitalBloodPages,
  ...hospitalFacilityPages,
  ...hospitalHrPages,
  ...hospitalCompliancePages,
  ...hospitalCssdPages,
  ...hospitalIpcPages,
  ...hospitalLabPages,
  ...hospitalTraineePages,
  ...hospitalRecordsPages,
  ...hospitalBillingPages,
  ...hospitalBrandPages,
  ...hospitalReportPages,
  ...hospitalEprocurementPages,
  ...hospitalRecordPages,
  ...hospitalPharmacyPages,
  ...hospitalDoctorPages,
  ...hospitalDashboardPages,
  ...hospitalMedicinesPages,
  ...radiologyPages,
};

export const hospitalModule = websiteModule("hospital", hospitalPages);
/** A radiology centre has the hospital's patients and radiology pages. */
export const radiologyCentreModule = websiteModule("radiology_center", { "/hospital/patients": patients, ...radiologyPages });
