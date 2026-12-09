/** A diagnostic laboratory's pages as the Android app's own screens: reception,
 * samples and results, the pathologist, reports, bills, patients and the test
 * list. The website's own functions (lib/repo/lab.ts) do every read and save. */
import { panelFor, flagFor, parseComponents, rangeForSex } from "../../config/labPanels.ts";
import { dbSelect } from "../../lib/db.ts";
import { publicReportUrl } from "../../lib/publicUrl.ts";
import { clinicOrdersRepo, enterClinicLabResult, listClinicServices, saveClinicService, clinicServicesRepo, type ClinicOrder } from "../../lib/repo/clinicServices.ts";
import {
  collectLabPayment, collectSamples, createLabVisit, ensureLabVisitToken, getLabVisit, labDayStats, listLabBills, listLabVisits, returnForRecheck, verifyLabResults,
  type LabVisitRow,
} from "../../lib/repo/lab.ts";
import type { LabComponent } from "../../lib/types-hospital.ts";
import { HttpError } from "../db";
import { allow, join, patientOptions, patientInput, patientsPage, PRIORITIES, websiteModule, ONCE_AUDIT, type S } from "./website-module";
import { profilePage } from "./profile";
import { dmy, more, num, rs, shown, str, strOrNull, type Action, type Field, type Page, type Row, type Tone, type Values } from "./types";
import { savePatient } from "../../lib/repo/clinic.ts";

const STATUS: Record<string, { text: string; tone: Tone }> = {
  ordered: { text: "Sample due", tone: "info" }, collected: { text: "Result due", tone: "warn" }, performed: { text: "To verify", tone: "info" },
  reported: { text: "Released", tone: "good" }, cancelled: { text: "Cancelled", tone: "muted" },
};
const PRIORITY: Record<string, string> = { urgent: "Urgent", stat: "STAT" };

/** The public address of the online report; the website's own when none is set. */
const reportUrl = (token: string | null | undefined) => publicReportUrl(token) ?? (token ? `https://app.mavin.pk/report/?t=${encodeURIComponent(token)}` : null);

const progress = (v: LabVisitRow) =>
  join(Number(v.ordered) > 0 && `${v.ordered} sample due`, Number(v.collected) > 0 && `${v.collected} result due`, Number(v.performed) > 0 && `${v.performed} to verify`, Number(v.reported) > 0 && `${v.reported} released`);

function visitRow(v: LabVisitRow): Row {
  const due = Number(v.balance) > 0.009;
  return {
    title: v.patient_name,
    detail: join(v.visit_no, PRIORITY[v.priority], v.test_names, progress(v), due && `Due ${rs(v.balance)}`),
    pill: v.priority !== "routine" ? { text: PRIORITY[v.priority], tone: v.priority === "stat" ? "bad" : "warn" } : undefined,
    open: { page: "/lab/visit", params: { id: v.id } },
  };
}

// ── Dashboard ──

const dashboard: Page<S> = {
  menu: "/lab",
  async view(s) {
    const d = await labDayStats(s.today);
    return {
      title: "Lab", refresh: 30,
      sections: [
        { title: "Today", figures: [
          { label: "Visits", value: String(d.visits) }, { label: "Tests", value: String(d.tests) }, { label: "Released", value: String(d.released) },
          { label: "Billed", value: rs(d.billed) }, { label: "Received", value: rs(d.collected) }, { label: "Due", value: rs(d.due), strong: d.due > 0 },
        ] },
        { title: "Waiting", figures: [{ label: "Samples to take", value: String(d.toCollect) }, { label: "Results to enter", value: String(d.toEnter) }, { label: "To verify", value: String(d.toVerify) }] },
        { rows: [
          ...(s.has("/lab/reception") ? [{ title: "Reception", detail: "Register a patient's tests and bill them", open: { page: "/lab/reception" } }] : []),
          ...(s.has("/lab/samples") ? [{ title: "Samples & Results", detail: `${d.toCollect + d.toEnter} waiting`, open: { page: "/lab/samples" } }] : []),
          ...(s.has("/lab/verify") ? [{ title: "Pathologist", detail: `${d.toVerify} to verify`, open: { page: "/lab/verify" } }] : []),
          ...(s.has("/lab/reports") ? [{ title: "Reports", open: { page: "/lab/reports" } }] : []),
          ...(s.has("/lab/bills") ? [{ title: "Bills", open: { page: "/lab/bills" } }] : []),
        ] },
      ],
    };
  },
};

// ── Reception ──

async function visitFields(): Promise<Field[]> {
  const tests = await listClinicServices({ category: "lab" });
  return [
    { key: "patient", label: "Patient", type: "choice", options: [{ value: "", label: "New patient" }, ...(await patientOptions())], help: "Choose a patient, or leave it on New patient and fill the details below." },
    { key: "new_name", label: "New patient: name", type: "text" },
    { key: "new_phone", label: "New patient: mobile", type: "phone" },
    { key: "new_gender", label: "New patient: gender", type: "choice", options: [{ value: "", label: "Not said" }, { value: "Male", label: "Male" }, { value: "Female", label: "Female" }, { value: "Other", label: "Other" }] },
    { key: "new_age", label: "New patient: age in years", type: "number" },
    { key: "tests", label: "Tests", type: "multi", required: true, options: tests.map((t) => ({ value: t.id, label: t.name, detail: join(rs(t.rate), t.section ?? t.sample_type) })) },
    { key: "referred_by", label: "Referred by", type: "text" },
    { key: "priority", label: "Priority", type: "choice", value: "routine", options: PRIORITIES },
    { key: "discount", label: "Discount", type: "number" },
    { key: "paid", label: "Paid now", type: "number", help: "Leave empty when the whole bill is paid." },
  ];
}

const reception: Page<S> = {
  menu: "/lab/reception",
  async view(s, params) {
    const rows = await listLabVisits({ date: s.today, term: params.q });
    return {
      title: "Reception", search: "Search patient, MRN, mobile or visit", refresh: 60,
      actions: [{ label: "New lab visit", icon: "add", op: "visit", fields: await visitFields() }],
      sections: [{ title: "Today's visits", empty: "No visits today yet.", rows: rows.map(visitRow) }],
    };
  },
  ops: {
    visit: {
      once: ONCE_AUDIT,
      async run(s, _a, v) {
        let patientId = str(v.patient);
        if (!patientId) {
          if (!str(v.new_name)) throw new HttpError(400, "Choose the patient, or enter the new patient's name.");
          patientId = (await savePatient(null, patientInput({ name: v.new_name, phone: v.new_phone, gender: v.new_gender, age: v.new_age }, s.today))).id;
        }
        const tests = Array.isArray(v.tests) ? v.tests.map(String) : [];
        const priced = (await listClinicServices({ category: "lab" })).filter((t) => tests.includes(t.id));
        const payable = Math.max(0, priced.reduce((t, x) => t + Number(x.rate || 0), 0) - num(v.discount));
        const r = await createLabVisit({
          patientId, serviceIds: tests, referredBy: strOrNull(v.referred_by), priority: (str(v.priority) || "routine") as "routine",
          discount: num(v.discount), paid: v.paid === "" || v.paid == null ? payable : num(v.paid),
        });
        return { message: `Visit ${r.visit.visit_no} saved.`, open: { page: "/lab/visit", params: { id: r.visit.id } } };
      },
    },
  },
};

// ── One visit ──

const FLAGS: Record<string, string> = { H: " (High)", L: " (Low)" };

function resultText(o: ClinicOrder): string {
  const parts = parseComponents(o.components);
  if (parts.length) return parts.map((c) => `${c.name} ${c.value}${c.unit ? ` ${c.unit}` : ""}${FLAGS[c.flag ?? ""] ?? ""}`).join("; ");
  return o.result_value ? `${o.result_value}${o.unit ? ` ${o.unit}` : ""}${o.ref_range ? ` (normal ${o.ref_range})` : ""}${FLAGS[o.flag ?? ""] ?? ""}` : "";
}

/** The form for one test's result: a line per parameter for a panel (CBC, LFT...), else the value. */
function resultFields(o: ClinicOrder, gender: string | null): Field[] {
  const panel = panelFor(o.name);
  if (panel) {
    const before = new Map(parseComponents(o.components).map((c) => [c.key, c]));
    return panel.map((p) => ({
      key: `p_${p.key}`, label: join(p.name, p.unit, rangeForSex(before.get(p.key)?.ref_range ?? p.range, gender) && `normal ${rangeForSex(before.get(p.key)?.ref_range ?? p.range, gender)}`),
      type: "text" as const, value: before.get(p.key)?.value ?? "",
    }));
  }
  return [
    { key: "value", label: "Result", type: "text", value: o.result_value ?? "", required: true },
    { key: "unit", label: "Unit", type: "text", value: o.unit ?? "" },
    { key: "ref_range", label: "Normal range", type: "text", value: o.ref_range ?? "" },
  ];
}

function components(o: ClinicOrder, v: Values): LabComponent[] | undefined {
  const panel = panelFor(o.name);
  if (!panel) return undefined;
  const before = new Map(parseComponents(o.components).map((c) => [c.key, c]));
  return panel.filter((p) => str(v[`p_${p.key}`])).map((p) => {
    const value = str(v[`p_${p.key}`]);
    const range = before.get(p.key)?.ref_range ?? p.range;
    return { key: p.key, name: p.name, group: p.group, value, unit: before.get(p.key)?.unit ?? (p.unit || null), ref_range: range || null, flag: null as LabComponent["flag"] };
  });
}

const visit: Page<S> = {
  menu: ["/lab/reception", "/lab/samples", "/lab/verify", "/lab/reports", "/lab/bills"],
  async view(s, params) {
    const d = await getLabVisit(params.id ?? "");
    const gender = d.patient?.gender ?? null;
    const doSamples = s.has("/lab/samples");
    const doVerify = s.has("/lab/verify");
    const orders = d.orders;
    const token = orders.some((o) => o.status === "reported") ? await ensureLabVisitToken(d.visit.id).catch(() => null) : null;
    const link = reportUrl(token);
    const toCollect = orders.filter((o) => o.status === "ordered");
    const toVerify = orders.filter((o) => o.status === "performed");
    const inv = d.invoice;
    const actions: Action[] = [
      ...(doSamples && toCollect.length ? [{ label: "Samples collected", icon: "check" as const, op: "collect", args: { id: d.visit.id }, confirm: `Mark ${toCollect.length} sample${toCollect.length === 1 ? "" : "s"} as collected?` }] : []),
      ...(doVerify && toVerify.length ? [{ label: "Verify and release", icon: "check" as const, op: "verify", args: { id: d.visit.id }, fields: [{ key: "note", label: "Comments on the report (optional)", type: "multiline" as const }] }] : []),
      ...(inv && Number(inv.balance) > 0.009 && s.has("/lab/reception", "/lab/bills") ? [{ label: "Receive payment", icon: "money" as const, op: "pay", args: { id: d.visit.id }, fields: [{ key: "amount", label: "Amount received", type: "number" as const, value: inv.balance, required: true }] }] : []),
      ...(link ? [{ label: "Open online report", icon: "print" as const, url: link }] : []),
      ...(d.patient?.phone ? [{ label: "Call patient", icon: "call" as const, call: d.patient.phone }] : []),
    ];
    return {
      title: `Visit ${d.visit.visit_no}`, actions,
      sections: [
        { figures: [
          { label: "Patient", value: d.patient?.name ?? "" }, { label: "MRN", value: d.patient?.mrn ?? "" }, { label: "Referred by", value: d.visit.referred_by ?? "" },
          { label: "Priority", value: PRIORITY[d.visit.priority] ?? "Routine" },
          ...(inv ? [{ label: "Bill", value: rs(inv.payable) }, { label: "Paid", value: rs(inv.paid) }, { label: "Due", value: rs(inv.balance), strong: Number(inv.balance) > 0.009 }] : []),
        ].filter((f) => f.value) },
        {
          title: "Tests", empty: "No tests.",
          rows: orders.map((o): Row => ({
            title: o.name, detail: join(resultText(o), o.status === "performed" || o.status === "reported" ? o.pathologist_note : null),
            pill: STATUS[o.status],
            actions: [
              ...(doSamples && o.status === "ordered" ? [{ label: "Sample collected", icon: "check" as const, op: "collectOne", args: { id: o.id } }] : []),
              ...(doSamples && o.status !== "reported" && o.status !== "cancelled" ? [{ label: o.status === "performed" ? "Change result" : "Enter result", icon: "edit" as const, op: "result", args: { id: o.id }, fields: resultFields(o, gender) }] : []),
              ...(doVerify && o.status === "performed" ? [{ label: "Send back", icon: "close" as const, op: "back", args: { id: o.id }, fields: [{ key: "reason", label: "What to recheck", type: "text" as const, required: true }] }] : []),
            ],
          })),
        },
      ],
    };
  },
  ops: {
    collect: { once: ONCE_AUDIT, async run(s, a) { allow(s, "/lab/samples"); const d = await getLabVisit(str(a.id)); await collectSamples(d.orders.filter((o) => o.status === "ordered").map((o) => o.id)); return { message: "Samples marked as collected." }; } },
    collectOne: { async run(s, a) { allow(s, "/lab/samples"); await collectSamples([str(a.id)]); } },
    result: {
      async run(s, a, v) {
        allow(s, "/lab/samples");
        const o = await clinicOrdersRepo.get(str(a.id));
        if (!o || o.kind !== "lab") throw new HttpError(404, "Lab test not found.");
        const parts = components(o, v);
        if (parts) {
          // The flag follows the value and the patient's sex, as on the website.
          const gender = (await dbSelect<{ gender: string | null }>(`SELECT gender FROM clinic_patients WHERE id = ?`, [o.patient_id]))[0]?.gender ?? null;
          for (const c of parts) c.flag = flagFor(c.value, c.ref_range, gender);
        }
        await (o.status === "ordered" ? collectSamples([o.id]) : Promise.resolve());
        await enterClinicLabResult(o.id, { value: str(v.value), unit: strOrNull(v.unit), refRange: strOrNull(v.ref_range), components: parts }, { awaitVerification: true });
        return { message: "Result saved. It now waits for the pathologist." };
      },
    },
    verify: {
      once: ONCE_AUDIT,
      async run(s, a, v) {
        allow(s, "/lab/verify");
        const d = await getLabVisit(str(a.id));
        await verifyLabResults(d.orders.filter((o) => o.status === "performed").map((o) => o.id), strOrNull(v.note));
        return { message: "Verified and released." };
      },
    },
    back: { async run(s, a, v) { allow(s, "/lab/verify"); await returnForRecheck(str(a.id), str(v.reason)); return { message: "Sent back to the technologist." }; } },
    pay: {
      once: ONCE_AUDIT,
      async run(s, a, v) {
        allow(s, "/lab/reception", "/lab/bills");
        const d = await getLabVisit(str(a.id));
        if (!d.invoice) throw new HttpError(404, "This visit has no bill.");
        await collectLabPayment(d.invoice.id, num(v.amount));
        return { message: "Payment received." };
      },
    },
  },
};

// ── Queues: samples, verify, released ──

const queue = (menu: string, title: string, stage: "samples" | "verify" | "released", empty: string): Page<S> => ({
  menu,
  async view(_s, params) {
    const rows = await listLabVisits({ stage, term: params.q });
    return { title, search: "Search patient, MRN, mobile or visit", refresh: stage === "released" ? undefined : 30, sections: [{ empty, rows: rows.map(visitRow) }] };
  },
});

// ── Bills ──

const bills: Page<S> = {
  menu: "/lab/bills",
  async view(_s, params) {
    const due = params.due === "1";
    const rows = await listLabBills({ term: params.q, dueOnly: due });
    const total = rows.reduce((t, r) => ({ payable: t.payable + Number(r.payable), paid: t.paid + Number(r.paid), balance: t.balance + Number(r.balance) }), { payable: 0, paid: 0, balance: 0 });
    return {
      title: "Bills", search: "Search patient, bill or visit",
      filters: [{ key: "due", label: "Show", type: "choice", value: due ? "1" : "", options: [{ value: "", label: "All bills" }, { value: "1", label: "Balance due only" }] }],
      sections: [
        { figures: [{ label: "Billed", value: rs(total.payable) }, { label: "Received", value: rs(total.paid) }, { label: "Due", value: rs(total.balance), strong: total.balance > 0 }] },
        {
          empty: "No lab bills yet. Bills are made at Reception.", note: rows.length >= 300 ? "The latest 300 bills. Search to find older ones." : undefined,
          rows: rows.map((b): Row => ({
            title: `Bill ${b.invoice_no} · ${b.customer_name ?? ""}`, detail: join(dmy(b.date), b.description, b.fbr_invoice_no && "Sent to FBR"), amount: rs(b.payable),
            pill: Number(b.balance) > 0.009 ? { text: `Due ${rs(b.balance)}`, tone: "bad" } : { text: "Paid", tone: "good" },
            actions: Number(b.balance) > 0.009 ? [{ label: "Receive payment", icon: "money", op: "pay", args: { id: b.id }, fields: [{ key: "amount", label: "Amount received", type: "number", value: b.balance, required: true }] }] : [],
          })),
        },
      ],
    };
  },
  ops: {
    pay: { once: ONCE_AUDIT, async run(_s, a, v) { await collectLabPayment(str(a.id), num(v.amount)); return { message: "Payment received." }; } },
  },
};

// ── Tests & Rates ──

const testFields = (t: Awaited<ReturnType<typeof clinicServicesRepo.get>> | null): Field[] => [
  { key: "name", label: "Test name", type: "text", value: t?.name ?? "", required: true },
  { key: "code", label: "Code", type: "text", value: t?.code ?? "" },
  { key: "rate", label: "Rate", type: "number", value: t?.rate ?? "", required: true },
  { key: "section", label: "Section (e.g. Haematology)", type: "text", value: t?.section ?? "" },
  { key: "sample_type", label: "Sample (e.g. Blood, Urine)", type: "text", value: t?.sample_type ?? "" },
  { key: "unit", label: "Unit", type: "text", value: t?.unit ?? "" },
  { key: "ref_range", label: "Normal range", type: "text", value: t?.ref_range ?? "", help: "For example 4.0-11.0, or M 13-17; F 12-15." },
  { key: "is_active", label: "Offered", type: "switch", value: t ? t.is_active !== 0 : true },
];
const testInput = (v: Values) => ({
  name: str(v.name), category: "lab" as const, rate: num(v.rate), code: strOrNull(v.code), section: strOrNull(v.section), sample_type: strOrNull(v.sample_type),
  unit: strOrNull(v.unit), ref_range: strOrNull(v.ref_range), is_active: v.is_active !== false,
});

const tests: Page<S> = {
  menu: "/lab/tests",
  async view(_s, params) {
    const t = (params.q ?? "").trim().toLowerCase();
    const all = (await listClinicServices({ category: "lab", includeInactive: true })).filter((x) => !t || x.name.toLowerCase().includes(t) || (x.code ?? "").toLowerCase().includes(t));
    return {
      title: "Tests & Rates", search: "Search tests",
      actions: [{ label: "Add test", icon: "add", op: "add", fields: testFields(null) }],
      sections: [{
        note: more(all), empty: "No tests yet.",
        rows: shown(all).map((x): Row => ({
          title: x.name, detail: join(x.code, x.section, x.sample_type, x.ref_range && `normal ${x.ref_range}`), amount: rs(x.rate), pill: x.is_active ? undefined : { text: "Off", tone: "muted" },
          actions: [{ label: "Edit", icon: "edit", op: "edit", args: { id: x.id }, fields: testFields(x) }, { label: x.is_active ? "Turn off" : "Turn on", op: "toggle", args: { id: x.id } }],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveClinicService(null, testInput(v)); return { message: "Test added." }; } },
    edit: { async run(_s, a, v) { await saveClinicService(str(a.id), testInput(v)); return { message: "Saved." }; } },
    toggle: {
      async run(_s, a) {
        const x = await clinicServicesRepo.get(str(a.id));
        if (!x || x.category !== "lab") throw new HttpError(404, "Test not found.");
        await clinicServicesRepo.update(x.id, { is_active: x.is_active ? 0 : 1 });
      },
    },
  },
};

export const labModule = websiteModule("lab", {
  "/lab": dashboard,
  "/lab/reception": reception,
  "/lab/visit": visit,
  "/lab/samples": queue("/lab/samples", "Samples & Results", "samples", "No samples or results waiting. Visits registered at Reception appear here."),
  "/lab/verify": queue("/lab/verify", "Pathologist", "verify", "Nothing to verify. Results entered by the technologist appear here."),
  "/lab/reports": queue("/lab/reports", "Reports", "released", "No released reports yet."),
  "/lab/bills": bills,
  "/lab/patients": patientsPage("/lab/patients"),
  "/lab/tests": tests,
  "/lab/profile": profilePage("/lab/profile", "Lab Profile", "Lab"),
});
