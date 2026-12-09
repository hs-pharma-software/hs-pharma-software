/** A clinic's pages as the Android app's own screens: today's queue,
 * appointments, consultations (notes, tests, prescriptions, the bill), doctors,
 * patients, lab and radiology work, and services. The website's own functions
 * (lib/repo/clinic.ts, clinicServices.ts) do every read and save. */
import { flagFor, panelFor, parseComponents, rangeForSex } from "../../config/labPanels.ts";
import { dbSelect } from "../../lib/db.ts";
import { hasPermission } from "../../lib/moduleAccess.ts";
import {
  appointmentsRepo, consultationsRepo, doctorsRepo, getClinicStats, getPharmacyLink, getPrescriptionsForConsultation, getRxItems, getTodayAppointments, listAppointments,
  listConsultations, listConsultQueue, patientsRepo, prescriptionsRepo, saveAppointment, saveConsultation, saveRxItems, sendPrescriptionToPharmacy,
} from "../../lib/repo/clinic.ts";
import {
  addClinicOrder, cancelClinicOrder, categoryLabel, clinicOrdersRepo, clinicServicesRepo, createVisitInvoice, enterClinicLabResult, getVisitBill, listClinicServices, listClinicWork,
  listOrdersForConsultation, markClinicOrderStarted, reportClinicRadiology, saveClinicService, SERVICE_CATEGORIES, type ClinicOrder, type ClinicService, type ClinicServiceCategory,
  type ClinicWorkRow,
} from "../../lib/repo/clinicServices.ts";
import type { ClinicAppointment, ClinicConsultation, ClinicDoctor } from "../../lib/types-clinic.ts";
import type { LabComponent } from "../../lib/types-hospital.ts";
import { HttpError } from "../db";
import { saveDoctorFields } from "./clinic-doctors";
import { join, ONCE_AUDIT, patientOptions, patientsPage, PRIORITIES, websiteModule, type S } from "./website-module";
import { profilePage } from "./profile";
import { dmy, more, num, numOrNull, options, pick, rs, shown, str, strOrNull, type Action, type Field, type Page, type Row, type Tone, type Values } from "./types";

const APPT: Record<string, { text: string; tone: Tone }> = {
  scheduled: { text: "Booked", tone: "info" }, arrived: { text: "Arrived", tone: "warn" }, in_consultation: { text: "With doctor", tone: "warn" },
  completed: { text: "Done", tone: "good" }, cancelled: { text: "Cancelled", tone: "muted" }, no_show: { text: "No show", tone: "bad" },
};
const APPT_TYPES = pick({ routine: "Routine", follow_up: "Follow-up", emergency: "Emergency" });
const ORDER: Record<string, { text: string; tone: Tone }> = {
  ordered: { text: "Ordered", tone: "info" }, collected: { text: "Sample taken", tone: "warn" }, performed: { text: "Done", tone: "warn" },
  reported: { text: "Reported", tone: "good" }, cancelled: { text: "Cancelled", tone: "muted" }, external: { text: "Elsewhere", tone: "muted" },
};
const canBill = (s: S) => s.env.caller.role !== "staff" || s.env.caller.permissions == null || hasPermission(s.env.caller.permissions, "invoices");

const doctorOptions = async (none = "") => options(await doctorsRepo.list({ orderBy: "name ASC" }), none);

// ── Dashboard ──

const dashboard: Page<S> = {
  menu: "/clinic",
  async view() {
    const [st, today] = await Promise.all([getClinicStats(), getTodayAppointments(30)]);
    return {
      title: "Clinic", refresh: 30,
      sections: [
        { figures: [{ label: "Patients", value: String(st.totalPatients) }, { label: "Doctors", value: String(st.totalDoctors) }, { label: "Today's appointments", value: String(st.todayAppointments) }, { label: "Prescriptions not sent", value: String(st.pendingRx) }] },
        {
          title: "Today", empty: "No appointments today.",
          rows: today.map((a): Row => ({
            title: `${a.token_no ? `#${a.token_no} ` : ""}${a.patient_name}`, detail: join(a.doctor_name && `Dr. ${a.doctor_name}`, a.time, a.type !== "routine" && a.type), pill: APPT[a.status],
            open: { page: "/clinic/appointments" },
          })),
        },
      ],
    };
  },
};

// ── Appointments ──

const apptFields = async (today: string): Promise<Field[]> => [
  { key: "patient_id", label: "Patient", type: "choice", required: true, options: await patientOptions() },
  { key: "doctor_id", label: "Doctor", type: "choice", required: true, options: await doctorOptions() },
  { key: "date", label: "Date", type: "date", required: true, value: today },
  { key: "time", label: "Time (optional)", type: "time" },
  { key: "type", label: "Type", type: "choice", value: "routine", options: APPT_TYPES },
  { key: "reason", label: "Reason", type: "text" },
  { key: "notes", label: "Notes", type: "text" },
];

const status = (label: string, id: string, to: string, icon?: Action["icon"]): Action => ({ label, op: "status", args: { id, status: to }, ...(icon ? { icon } : {}) });

const appointments: Page<S> = {
  menu: "/clinic/appointments",
  async view(s, params) {
    const date = params.date || s.today;
    const t = (params.q ?? "").toLowerCase();
    const list = (await listAppointments({ date })).filter((a) => !t || a.patient_name?.toLowerCase().includes(t) || (a.doctor_name ?? "").toLowerCase().includes(t));
    const queue = new Map((await listConsultQueue(date)).map((q) => [q.id, q]));
    return {
      title: "Appointments", search: "Search patient or doctor", refresh: 30,
      filters: [{ key: "date", label: "Day", type: "date", value: date }],
      actions: [{ label: "Book appointment", icon: "add", op: "book", fields: await apptFields(date) }],
      sections: [{
        empty: "No appointments on this day.",
        rows: list.map((a): Row => {
          const live = a.status === "scheduled" || a.status === "arrived" || a.status === "in_consultation";
          const consult = queue.get(a.id)?.consultation_id;
          return {
            title: `${a.token_no ? `#${a.token_no} ` : ""}${a.patient_name}`, detail: join(a.doctor_name && `Dr. ${a.doctor_name}`, a.time, a.type !== "routine" && a.type.replace("_", "-"), a.reason), pill: APPT[a.status],
            open: consult ? { page: "/clinic/consultation", params: { id: consult } } : undefined,
            actions: live
              ? [
                  ...(a.status === "scheduled" ? [status("Arrived", a.id, "arrived", "check")] : []),
                  ...(consult ? [] : [{ label: "Start consultation", icon: "add" as const, op: "start", args: { id: a.id } }]),
                  status("Mark done", a.id, "completed"), status("No show", a.id, "no_show"),
                  { ...status("Cancel appointment", a.id, "cancelled", "close"), danger: true, confirm: "Cancel this appointment?" },
                ]
              : [],
          };
        }),
      }],
    };
  },
  ops: {
    book: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        await saveAppointment(null, {
          patient_id: str(v.patient_id), doctor_id: strOrNull(v.doctor_id), date: str(v.date), time: strOrNull(v.time), type: (str(v.type) || "routine") as ClinicAppointment["type"],
          reason: strOrNull(v.reason), notes: strOrNull(v.notes), status: "scheduled",
        });
        return { message: "Appointment booked." };
      },
    },
    status: {
      async run(_s, a) {
        const to = str(a.status);
        if (!Object.hasOwn(APPT, to)) throw new HttpError(400, "Unknown status.");
        if (!(await appointmentsRepo.get(str(a.id)))) throw new HttpError(404, "Appointment not found.");
        await appointmentsRepo.update(str(a.id), { status: to as ClinicAppointment["status"] });
      },
    },
    start: {
      once: ONCE_AUDIT,
      async run(s, a) {
        const appt = await appointmentsRepo.get(str(a.id));
        if (!appt) throw new HttpError(404, "Appointment not found.");
        const c = await saveConsultation(null, { appointment_id: appt.id, patient_id: appt.patient_id, doctor_id: appt.doctor_id, date: s.today, complaint: appt.reason });
        return { open: { page: "/clinic/consultation", params: { id: c.id } } };
      },
    },
  },
};

// ── Consultations ──

const consultFields = async (c: ClinicConsultation | null, today: string): Promise<Field[]> => [
  ...(c ? [] : [{ key: "patient_id", label: "Patient", type: "choice" as const, required: true, options: await patientOptions() }]),
  { key: "doctor_id", label: "Doctor", type: "choice", value: c?.doctor_id ?? "", options: await doctorOptions("No doctor") },
  { key: "date", label: "Date", type: "date", required: true, value: c?.date ?? today },
  { key: "complaint", label: "Complaint", type: "multiline", value: c?.complaint ?? "" },
  { key: "history", label: "History", type: "multiline", value: c?.history ?? "" },
  { key: "vitals", label: "Vitals (BP, pulse, temperature, weight)", type: "text", value: c?.vitals ?? "" },
  { key: "findings", label: "Examination findings", type: "multiline", value: c?.findings ?? "" },
  { key: "diagnosis", label: "Diagnosis", type: "multiline", value: c?.diagnosis ?? "" },
  { key: "advice", label: "Advice", type: "multiline", value: c?.advice ?? "" },
  { key: "followup_date", label: "Follow-up on", type: "date", value: c?.followup_date ?? "" },
  { key: "followup_notes", label: "Follow-up notes", type: "text", value: c?.followup_notes ?? "" },
];
const consultInput = (v: Values): Partial<ClinicConsultation> => ({
  doctor_id: strOrNull(v.doctor_id), date: str(v.date), complaint: strOrNull(v.complaint), history: strOrNull(v.history), vitals: strOrNull(v.vitals), findings: strOrNull(v.findings),
  diagnosis: strOrNull(v.diagnosis), advice: strOrNull(v.advice), followup_date: strOrNull(v.followup_date), followup_notes: strOrNull(v.followup_notes),
});

const consultations: Page<S> = {
  menu: "/clinic/consultations",
  async view(s, params) {
    const t = (params.q ?? "").toLowerCase();
    const all = (await listConsultations(300)).filter((c) => !t || c.patient_name?.toLowerCase().includes(t) || (c.diagnosis ?? "").toLowerCase().includes(t));
    return {
      title: "Consultations", search: "Search patient or diagnosis",
      actions: [{ label: "New consultation", icon: "add", op: "add", fields: await consultFields(null, s.today) }],
      sections: [{
        note: more(all), empty: "No consultations yet.",
        rows: shown(all).map((c): Row => ({
          title: c.patient_name ?? "", detail: join(dmy(c.date), c.doctor_name && `Dr. ${c.doctor_name}`, c.diagnosis || c.complaint), open: { page: "/clinic/consultation", params: { id: c.id } },
        })),
      }],
    };
  },
  ops: {
    add: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const c = await saveConsultation(null, { ...consultInput(v), patient_id: str(v.patient_id) });
        return { message: "Consultation saved.", open: { page: "/clinic/consultation", params: { id: c.id } } };
      },
    },
  },
};

const rxFields = (): Field[] => [
  {
    key: "items", label: "Medicines", type: "rows", required: true,
    columns: [
      { key: "product_name", label: "Medicine", type: "text" }, { key: "dose", label: "Dose", type: "text" }, { key: "frequency", label: "How often", type: "text" },
      { key: "duration", label: "For how long", type: "text" }, { key: "qty", label: "Quantity", type: "number" }, { key: "instructions", label: "Instructions", type: "text" },
    ],
  },
  { key: "notes", label: "Notes for the pharmacy", type: "text" },
];

async function serviceOptions(fees: boolean) {
  const all = await listClinicServices({ includeInactive: true });
  return all.filter((x) => x.category !== "consultation" && (x.is_active || x.category === "lab" || x.category === "radiology"))
    .map((x) => ({ value: x.id, label: x.name, detail: join(categoryLabel(x.category), fees && x.is_active && rs(x.rate), !x.is_active && "not offered here") }));
}

function resultSummary(o: ClinicOrder): string {
  if (o.kind === "radiology") return o.impression ?? "";
  const parts = parseComponents(o.components);
  if (parts.length) return parts.map((c) => `${c.name} ${c.value}${c.flag === "H" || c.flag === "L" ? ` (${c.flag === "H" ? "High" : "Low"})` : ""}`).join("; ");
  return o.result_value ? `${o.result_value}${o.unit ? ` ${o.unit}` : ""}` : "";
}

const consultation: Page<S> = {
  menu: ["/clinic/consultations", "/clinic/appointments"],
  async view(s, params) {
    const c = await consultationsRepo.get(params.id ?? "");
    if (!c || c.deleted_at) throw new HttpError(404, "Consultation not found.");
    const [patient, doctor, orders, rxs, link] = await Promise.all([
      patientsRepo.get(c.patient_id), c.doctor_id ? doctorsRepo.get(c.doctor_id) : Promise.resolve(null), listOrdersForConsultation(c.id), getPrescriptionsForConsultation(c.id),
      getPharmacyLink().catch(() => null),
    ]);
    const billing = canBill(s);
    const bill = billing ? await getVisitBill(c.id) : null;
    const items = await Promise.all(rxs.map((r) => getRxItems(r.id)));
    const note = (label: string, text: string | null): Row[] => (text ? [{ title: label, detail: text }] : []);
    return {
      title: patient?.name ?? "Consultation",
      actions: [
        { label: "Edit notes", icon: "edit", op: "edit", args: { id: c.id }, fields: await consultFields(c, s.today) },
        {
          label: "Order test or service", icon: "add", op: "order", args: { id: c.id },
          fields: [
            { key: "service", label: "Test, study or service", type: "choice", required: true, options: await serviceOptions(billing) },
            { key: "qty", label: "Quantity", type: "number", value: "1" }, { key: "priority", label: "Priority", type: "choice", value: "routine", options: PRIORITIES },
          ],
        },
        { label: "Add prescription", icon: "add", op: "rx", args: { id: c.id }, fields: rxFields() },
        ...(bill && bill.lines.length
          ? [{
              label: "Bill the visit", icon: "money" as const, op: "bill", args: { id: c.id },
              fields: [{ key: "discount", label: "Discount", type: "number" as const }, { key: "paid", label: "Paid now", type: "number" as const, help: `Bill ${rs(bill.total)}. Leave empty when all of it is paid.` }],
            }]
          : []),
        ...(patient?.phone ? [{ label: "Call patient", icon: "call" as const, call: patient.phone }] : []),
      ],
      sections: [
        { figures: [{ label: "Date", value: dmy(c.date) }, { label: "Doctor", value: doctor ? `Dr. ${doctor.name}` : "" }, { label: "MRN", value: patient?.mrn ?? "" }, ...(patient?.allergies ? [{ label: "Allergies", value: patient.allergies, strong: true }] : [])].filter((f) => f.value) },
        {
          title: "Notes", empty: "Nothing written yet.",
          rows: [...note("Complaint", c.complaint), ...note("History", c.history), ...note("Vitals", c.vitals), ...note("Findings", c.findings), ...note("Diagnosis", c.diagnosis), ...note("Advice", c.advice),
            ...note("Follow-up", join(c.followup_date && dmy(c.followup_date), c.followup_notes) || null)],
        },
        {
          title: "Tests and services", empty: "None ordered.",
          rows: orders.map((o): Row => ({
            title: o.name, detail: join(o.qty > 1 && `x${o.qty}`, o.priority !== "routine" && o.priority.toUpperCase(), resultSummary(o), billing && o.amount > 0 && rs(o.amount)), pill: ORDER[o.status],
            actions: o.status === "ordered" || o.status === "external" ? [{ label: "Cancel order", icon: "close", danger: true, op: "cancelOrder", args: { id: o.id }, confirm: `Cancel ${o.name}?` }] : [],
          })),
        },
        {
          title: "Prescriptions", empty: "No prescription.",
          rows: rxs.map((r, i): Row => ({
            title: `Prescription ${i + 1}`, detail: items[i].map((x) => join(x.product_name, x.dose, x.frequency, x.duration)).join("\n"),
            pill: r.status === "draft" ? { text: "Not sent", tone: "muted" } : { text: r.status === "sent" ? "Sent to pharmacy" : r.status, tone: "good" },
            actions: r.status === "draft" && link ? [{ label: "Send to pharmacy", icon: "send", op: "sendRx", args: { id: r.id, consultation: c.id }, confirm: "Send this prescription to the linked pharmacy?" }] : [],
          })),
        },
        ...(bill
          ? [{
              title: "Bill", empty: "Everything is billed.", figures: [{ label: "Not billed yet", value: rs(bill.total), strong: bill.total > 0 }],
              rows: [
                ...bill.lines.map((l): Row => ({ title: l.name, amount: rs(l.amount) })),
                ...bill.invoices.map((i): Row => ({ title: `Invoice ${i.invoice_no}`, amount: rs(i.payable), pill: i.balance > 0.009 ? { text: `Due ${rs(i.balance)}`, tone: "bad" } : { text: "Paid", tone: "good" } })),
              ],
            }]
          : []),
      ],
    };
  },
  ops: {
    edit: { async run(_s, a, v) { const id = str(a.id); await saveConsultation(id, { ...consultInput(v), patient_id: (await consultationsRepo.get(id))?.patient_id }); return { message: "Saved." }; } },
    order: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        await addClinicOrder({ consultationId: str(a.id), serviceId: str(v.service), qty: numOrNull(v.qty) ?? 1, priority: (str(v.priority) || "routine") as ClinicOrder["priority"] });
        return { message: "Ordered." };
      },
    },
    cancelOrder: { async run(_s, a) { await cancelClinicOrder(str(a.id)); } },
    rx: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        const c = await consultationsRepo.get(str(a.id));
        if (!c) throw new HttpError(404, "Consultation not found.");
        const items = (Array.isArray(v.items) ? (v.items as Values[]) : []).filter((i) => str(i.product_name)).map((i) => ({
          prescription_id: "", product_id: null, product_name: str(i.product_name), strength: null, dosage_form: null, dose: strOrNull(i.dose), route: null, frequency: strOrNull(i.frequency),
          duration: strOrNull(i.duration), qty: num(i.qty) || 1, instructions: strOrNull(i.instructions),
        }));
        if (!items.length) throw new HttpError(400, "Add at least one medicine.");
        const rx = await prescriptionsRepo.create({
          consultation_id: c.id, patient_id: c.patient_id, doctor_id: c.doctor_id, date: c.date, status: "draft", pharmacy_tenant_id: null, sent_at: null, acknowledged_at: null,
          dispensed_at: null, notes: strOrNull(v.notes),
        });
        await saveRxItems(rx.id, items);
        return { message: "Prescription saved." };
      },
    },
    sendRx: {
      once: ONCE_AUDIT,
      async run(s, a) {
        const link = await getPharmacyLink();
        if (!link) throw new HttpError(400, "This clinic is not linked to a pharmacy.");
        const rx = (await getPrescriptionsForConsultation(str(a.consultation))).find((r) => r.id === str(a.id));
        const c = await consultationsRepo.get(str(a.consultation));
        const patient = c ? await patientsRepo.get(c.patient_id) : null;
        if (!rx || !c || !patient) throw new HttpError(404, "Prescription not found.");
        const doctor = c.doctor_id ? await doctorsRepo.get(c.doctor_id) : null;
        const name = (await dbSelect<{ name: string }>(`SELECT name FROM tenants WHERE id = ?`, [s.env.caller.tenantId]))[0]?.name ?? null;
        await sendPrescriptionToPharmacy(rx.id, link.pharmacy_tenant_id, {
          patientName: patient.name, patientId: patient.id, doctorName: doctor?.name ?? null, clinicTenantId: s.env.caller.tenantId!, clinicName: name, rxDate: c.date, itemCount: rx.item_count,
        });
        return { message: "Sent to the pharmacy." };
      },
    },
    bill: {
      once: ONCE_AUDIT,
      async run(s, a, v) {
        if (!canBill(s)) throw new HttpError(403, "Your login does not bill.");
        const bill = await getVisitBill(str(a.id));
        const payable = Math.max(0, bill.total - num(v.discount));
        await createVisitInvoice(str(a.id), { discount: num(v.discount), paid: v.paid === "" || v.paid == null ? payable : num(v.paid) });
        return { message: "Bill made." };
      },
    },
  },
};

// ── Lab and radiology work ──

function labFields(o: ClinicWorkRow): Field[] {
  const panel = panelFor(o.name);
  if (panel) {
    const before = new Map(parseComponents(o.components).map((c) => [c.key, c]));
    return panel.map((p) => {
      const range = rangeForSex(before.get(p.key)?.ref_range ?? p.range, o.gender);
      return { key: `p_${p.key}`, label: join(p.name, p.unit, range && `normal ${range}`), type: "text" as const, value: before.get(p.key)?.value ?? "" };
    });
  }
  return [
    { key: "value", label: "Result", type: "text", value: o.result_value ?? "", required: true }, { key: "unit", label: "Unit", type: "text", value: o.unit ?? "" },
    { key: "ref_range", label: "Normal range", type: "text", value: o.ref_range ?? "" },
  ];
}

const worklist = (kind: "lab" | "radiology", menu: string, title: string): Page<S> => ({
  menu,
  async view(_s, params) {
    const done = params.show === "reported";
    const t = (params.q ?? "").toLowerCase();
    const rows = (await listClinicWork(kind, done ? "reported" : "pending")).filter((o) => !t || o.patient_name.toLowerCase().includes(t) || o.name.toLowerCase().includes(t) || (o.mrn ?? "").toLowerCase().includes(t));
    return {
      title, search: "Search patient, test or MRN", refresh: done ? undefined : 30,
      filters: [{ key: "show", label: "Show", type: "choice", value: done ? "reported" : "", options: [{ value: "", label: "Waiting" }, { value: "reported", label: "Reported" }] }],
      sections: [{
        empty: done ? "Nothing reported yet." : "Nothing waiting. Tests and studies ordered in consultations appear here.",
        rows: shown(rows).map((o): Row => ({
          title: `${o.patient_name} · ${o.name}`, detail: join(o.order_no, o.priority !== "routine" && o.priority.toUpperCase(), o.doctor_name && `Dr. ${o.doctor_name}`, resultSummary(o), o.kind === "radiology" ? o.findings : null),
          pill: ORDER[o.status],
          actions: [
            ...(o.status === "ordered" ? [{ label: kind === "lab" ? "Sample collected" : "Study done", icon: "check" as const, op: "start", args: { id: o.id } }] : []),
            ...(kind === "lab" && o.status !== "reported" ? [{ label: "Enter result", icon: "edit" as const, op: "result", args: { id: o.id }, fields: labFields(o) }] : []),
            ...(kind === "radiology"
              ? [{
                  label: o.status === "reported" ? "Change report" : "Write report", icon: "edit" as const, op: "report", args: { id: o.id },
                  fields: [
                    { key: "findings", label: "Findings", type: "multiline" as const, value: o.findings ?? "" },
                    { key: "impression", label: "Impression", type: "multiline" as const, value: o.impression ?? "", required: true },
                  ],
                }]
              : []),
          ],
        })),
      }],
    };
  },
  ops: {
    start: { async run(_s, a) { await markClinicOrderStarted(str(a.id)); } },
    result: {
      async run(_s, a, v) {
        const o = await clinicOrdersRepo.get(str(a.id));
        if (!o || o.kind !== "lab") throw new HttpError(404, "Lab order not found.");
        const panel = panelFor(o.name);
        let components: LabComponent[] | undefined;
        if (panel) {
          const gender = (await dbSelect<{ gender: string | null }>(`SELECT gender FROM clinic_patients WHERE id = ?`, [o.patient_id]))[0]?.gender ?? null;
          const before = new Map(parseComponents(o.components).map((c) => [c.key, c]));
          components = panel.filter((p) => str(v[`p_${p.key}`])).map((p) => {
            const value = str(v[`p_${p.key}`]);
            const range = before.get(p.key)?.ref_range ?? p.range;
            return { key: p.key, name: p.name, group: p.group, value, unit: before.get(p.key)?.unit ?? (p.unit || null), ref_range: range || null, flag: flagFor(value, range, gender) };
          });
        }
        await enterClinicLabResult(o.id, { value: str(v.value), unit: strOrNull(v.unit), refRange: strOrNull(v.ref_range), components });
        return { message: "Result saved." };
      },
    },
    report: { async run(_s, a, v) { await reportClinicRadiology(str(a.id), { findings: strOrNull(v.findings), impression: str(v.impression) }); return { message: "Report saved." }; } },
  },
});

// ── Doctors ──

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const doctorFields = (d: ClinicDoctor | null): Field[] => [
  { key: "name", label: "Name", type: "text", value: d?.name ?? "", required: true },
  { key: "specialization", label: "Speciality", type: "text", value: d?.specialization ?? "" },
  { key: "qualification", label: "Qualification", type: "text", value: d?.qualification ?? "" },
  { key: "phone", label: "Mobile", type: "phone", value: d?.phone ?? "" },
  { key: "email", label: "Email", type: "text", value: d?.email ?? "" },
  { key: "consultation_fee", label: "Consultation fee", type: "number", value: d?.consultation_fee ?? 0 },
  { key: "follow_up_fee", label: "Follow-up fee", type: "number", value: d?.follow_up_fee ?? 0 },
  { key: "follow_up_days", label: "Follow-up within (days)", type: "number", value: d?.follow_up_days ?? 14 },
  { key: "slot_minutes", label: "Minutes per patient", type: "number", value: d?.slot_minutes ?? 15 },
  {
    key: "available_days", label: "Days available", type: "multi", options: DAYS.map((x) => ({ value: x, label: x })),
    value: (() => { try { return JSON.parse(d?.available_days ?? "[]"); } catch { return []; } })(),
  },
  { key: "notes", label: "Notes", type: "text", value: d?.notes ?? "" },
];

const doctors: Page<S> = {
  menu: "/clinic/doctors",
  async view() {
    const all = await doctorsRepo.list({ orderBy: "name ASC" });
    return {
      title: "Doctors", actions: [{ label: "Add doctor", icon: "add", op: "add", fields: doctorFields(null) }],
      sections: [{
        empty: "No doctors yet.",
        rows: all.map((d): Row => ({
          title: `Dr. ${d.name}`, detail: join(d.specialization, d.qualification, d.phone, `Follow-up ${rs(d.follow_up_fee)}`), amount: rs(d.consultation_fee),
          actions: [
            { label: "Edit", icon: "edit", op: "edit", args: { id: d.id }, fields: doctorFields(d) },
            { label: "Delete", icon: "delete", danger: true, op: "delete", args: { id: d.id }, confirm: `Delete Dr. ${d.name}?` },
            ...(d.phone ? [{ label: "Call", icon: "call" as const, call: d.phone }] : []),
          ],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await doctorsRepo.create(saveDoctorFields(v)); return { message: "Doctor added." }; } },
    edit: { async run(_s, a, v) { if (!(await doctorsRepo.update(str(a.id), saveDoctorFields(v)))) throw new HttpError(404, "Doctor not found."); return { message: "Saved." }; } },
    delete: { async run(_s, a) { await doctorsRepo.remove(str(a.id)); return { message: "Doctor deleted." }; } },
  },
};

// ── Services ──

const KINDS = SERVICE_CATEGORIES.filter((k) => k.key !== "consultation").map((k) => ({ value: k.key, label: k.label }));
const serviceFields = (x: ClinicService | null): Field[] => [
  { key: "name", label: "Name", type: "text", value: x?.name ?? "", required: true },
  { key: "category", label: "Kind", type: "choice", value: x?.category ?? "lab", required: true, options: KINDS },
  { key: "rate", label: "Rate", type: "number", value: x?.rate ?? "", required: true },
  { key: "code", label: "Code", type: "text", value: x?.code ?? "" },
  { key: "section", label: "Section", type: "text", value: x?.section ?? "" },
  { key: "sample_type", label: "Sample (lab)", type: "text", value: x?.sample_type ?? "" },
  { key: "modality", label: "Modality (radiology)", type: "text", value: x?.modality ?? "" },
  { key: "unit", label: "Unit (lab)", type: "text", value: x?.unit ?? "" },
  { key: "ref_range", label: "Normal range (lab)", type: "text", value: x?.ref_range ?? "" },
  { key: "is_active", label: "Offered", type: "switch", value: x ? x.is_active !== 0 : true },
];
const serviceInput = (v: Values) => ({
  name: str(v.name), category: str(v.category) as ClinicServiceCategory, rate: num(v.rate), code: strOrNull(v.code), section: strOrNull(v.section), sample_type: strOrNull(v.sample_type),
  modality: strOrNull(v.modality), unit: strOrNull(v.unit), ref_range: strOrNull(v.ref_range), is_active: v.is_active !== false,
});

const services: Page<S> = {
  menu: "/clinic/services",
  async view(_s, params) {
    const t = (params.q ?? "").toLowerCase();
    const kind = params.kind ?? "";
    const all = (await listClinicServices({ includeInactive: true })).filter((x) => x.category !== "consultation" && (!kind || x.category === kind) && (!t || x.name.toLowerCase().includes(t)));
    return {
      title: "Services", search: "Search services",
      filters: [{ key: "kind", label: "Kind", type: "choice", value: kind, options: [{ value: "", label: "All" }, ...KINDS] }],
      actions: [{ label: "Add service", icon: "add", op: "add", fields: serviceFields(null) }],
      sections: [{
        note: more(all), empty: "No services yet.",
        rows: shown(all).map((x): Row => ({
          title: x.name, detail: join(categoryLabel(x.category), x.section, x.sample_type ?? x.modality), amount: rs(x.rate), pill: x.is_active ? undefined : { text: "Off", tone: "muted" },
          actions: [{ label: "Edit", icon: "edit", op: "edit", args: { id: x.id }, fields: serviceFields(x) }, { label: x.is_active ? "Turn off" : "Turn on", op: "toggle", args: { id: x.id } }],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveClinicService(null, serviceInput(v)); return { message: "Service added." }; } },
    edit: { async run(_s, a, v) { await saveClinicService(str(a.id), serviceInput(v)); return { message: "Saved." }; } },
    toggle: {
      async run(_s, a) {
        const x = await clinicServicesRepo.get(str(a.id));
        if (!x) throw new HttpError(404, "Service not found.");
        await clinicServicesRepo.update(x.id, { is_active: x.is_active ? 0 : 1 });
      },
    },
  },
};

export const clinicModule = websiteModule("clinic", {
  "/clinic": dashboard,
  "/clinic/appointments": appointments,
  "/clinic/consultations": consultations,
  "/clinic/consultation": consultation,
  "/clinic/patients": patientsPage("/clinic/patients"),
  "/clinic/doctors": doctors,
  "/clinic/lab": worklist("lab", "/clinic/lab", "Lab"),
  "/clinic/radiology": worklist("radiology", "/clinic/radiology", "Radiology"),
  "/clinic/services": services,
  "/clinic/settings/profile": profilePage("/clinic/settings/profile", "Clinic Profile", "Clinic"),
});
