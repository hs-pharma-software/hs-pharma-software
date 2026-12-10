/** Radiology pages as the Android app's own screens, for a hospital and for a
 * radiology centre: reception (orders, fees), reporting, reports, the day's
 * figures and the list of studies. The website's own functions
 * (lib/repo/radiology.ts, radiologyPortal.ts, hospitalOpd.ts) do every read and save. */
import { dbSelect } from "../../lib/db.ts";
import { publicRadiologyReportUrl } from "../../lib/publicUrl.ts";
import { payOrderFee } from "../../lib/repo/hospitalOpd.ts";
import {
  importStandardImagingStudies, listImagingStudies, orderImaging, saveImagingStudy, searchRadiologyReports, setImagingActive,
} from "../../lib/repo/radiology.ts";
import { cancelImagingOrder, listForReporting, listPortalOrders, listRadiologists, radiologyStats, reportStudy, type PortalOrderRow } from "../../lib/repo/radiologyPortal.ts";
import type { HospitalService, OrderPriority, PaymentMethod } from "../../lib/types-hospital.ts";
import { join, ONCE_AUDIT, PRIORITIES, type S } from "./website-module";
import { radiologySetupPages } from "./radiology-setup";
import { hospitalProfilePages } from "./hospital-profile";
import { dmy, more, num, options, pick, rs, shown, str, strOrNull, type Field, type Page, type Row, type Tone, type Values } from "./types";

const METHODS = pick({ cash: "Cash", card: "Card", online: "Online", bank: "Bank" });
const STATUS: Record<string, { text: string; tone: Tone }> = {
  pending: { text: "Waiting", tone: "info" }, in_progress: { text: "Being examined", tone: "warn" }, performed: { text: "To report", tone: "warn" },
  reported: { text: "Reported", tone: "good" }, cancelled: { text: "Cancelled", tone: "muted" },
};
const PRIORITY: Record<string, string> = { urgent: "Urgent", stat: "STAT" };

const orderRow = (o: PortalOrderRow): Row => ({
  title: `${o.patient_name} · ${o.modality}`,
  detail: join(o.order_no, o.mr_no, o.body_part, PRIORITY[o.priority], o.machine_name, dmy(o.ordered_at.slice(0, 10))),
  pill: Number(o.fee) > 0 && Number(o.paid) !== 1 && o.status !== "cancelled" ? { text: `Fee ${rs(o.fee)} due`, tone: "bad" } : STATUS[o.status],
  amount: Number(o.fee) > 0 ? rs(o.fee) : undefined,
});

async function studyFields(): Promise<Field[]> {
  return [{ key: "study", label: "Study", type: "choice", required: true, options: (await listImagingStudies()).map((x) => ({ value: x.id, label: x.name, detail: join(x.modality, rs(x.rate)) })) }];
}

const reception: Page<S> = {
  menu: ["/hospital/radiology", "/hospital/radiology/dashboard"],
  async view(_s, params) {
    const { rows, total } = await listPortalOrders({ search: params.q, status: params.status || undefined, perPage: 100 });
    const patients = (await dbSelect<{ id: string; name: string; mr_no: string; phone: string | null }>(`SELECT id, name, mr_no, phone FROM hospital_patients WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 400`))
      .map((p) => ({ value: p.id, label: p.name, detail: join(p.mr_no, p.phone) }));
    return {
      title: "Reception", search: "Search order, name, MR, CNIC, mobile or study", refresh: 30,
      filters: [{ key: "status", label: "Status", type: "choice", value: params.status ?? "", options: [{ value: "", label: "All" }, ...Object.entries(STATUS).map(([value, v]) => ({ value, label: v.text }))] }],
      actions: [{
        label: "New study order", icon: "add", op: "order",
        fields: [
          { key: "patient", label: "Patient", type: "choice", required: true, options: patients, help: "Not registered yet? Register the patient in Patients first." },
          ...(await studyFields()),
          { key: "body_part", label: "Body part", type: "text" }, { key: "priority", label: "Priority", type: "choice", value: "routine", options: PRIORITIES },
          { key: "history", label: "Clinical history", type: "multiline" },
        ],
      }],
      sections: [{
        note: total > rows.length ? `Showing ${rows.length} of ${total}. Search to find the others.` : undefined, empty: "No orders yet.",
        rows: rows.map((o): Row => ({
          ...orderRow(o),
          actions: [
            ...(o.status !== "cancelled" && Number(o.fee) > 0 && Number(o.paid) !== 1
              ? [{ label: "Take fee", icon: "money" as const, op: "fee", args: { id: o.id }, fields: [{ key: "method", label: "Paid by", type: "choice" as const, value: "cash", options: METHODS }] }]
              : []),
            ...(o.status === "pending" ? [{ label: "Cancel order", icon: "close" as const, danger: true, op: "cancel", args: { id: o.id }, fields: [{ key: "reason", label: "Reason", type: "text" as const, required: true }] }] : []),
          ],
        })),
      }],
    };
  },
  ops: {
    order: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const { order } = await orderImaging({ patientId: str(v.patient), serviceId: str(v.study), bodyPart: strOrNull(v.body_part), priority: (str(v.priority) || "routine") as OrderPriority, clinicalHistory: strOrNull(v.history) });
        return { message: `Order ${order.order_no} saved.${Number(order.fee) > 0 ? ` Fee ${rs(order.fee)}.` : ""}` };
      },
    },
    fee: { once: ONCE_AUDIT, async run(_s, a, v) { await payOrderFee("imaging", str(a.id), (str(v.method) || "cash") as PaymentMethod); return { message: "Fee taken." }; } },
    cancel: { async run(_s, a, v) { await cancelImagingOrder(str(a.id), str(v.reason)); return { message: "Order cancelled." }; } },
  },
};

const reporting: Page<S> = {
  menu: "/hospital/radiology/reporting",
  async view(_s, params) {
    const show = (params.show || "to_report") as "to_report" | "unexamined" | "reported";
    const rows = await listForReporting(show, params.q ?? "");
    const radiologists = await listRadiologists().catch(() => [] as string[]);
    return {
      title: "Reporting", search: "Search order, name, MR or study", refresh: show === "reported" ? undefined : 30,
      filters: [{ key: "show", label: "Show", type: "choice", value: show, options: [{ value: "to_report", label: "To report" }, { value: "unexamined", label: "Not examined yet" }, { value: "reported", label: "Reported" }] }],
      sections: [{
        empty: show === "reported" ? "Nothing reported yet." : "Nothing to report.",
        rows: rows.map((o): Row => ({
          ...orderRow(o),
          detail: join(orderRow(o).detail, o.impression),
          actions: o.status !== "reported" && show !== "unexamined"
            ? [{
                label: "Write report", icon: "edit", op: "report", args: { id: o.id },
                fields: [
                  { key: "findings", label: "Findings", type: "multiline", value: o.findings ?? "" },
                  { key: "impression", label: "Conclusion", type: "multiline", required: true, value: o.impression ?? "" },
                  ...(radiologists.length ? [{ key: "radiologist", label: "Radiologist", type: "choice" as const, options: options(radiologists.map((n) => ({ id: n, name: n })), "Me") }] : []),
                ],
              }]
            : [],
        })),
      }],
    };
  },
  ops: {
    report: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        await reportStudy(str(a.id), { findings: strOrNull(v.findings), impression: str(v.impression), radiologist: strOrNull(v.radiologist) });
        return { message: "Report signed and released." };
      },
    },
  },
};

const reports: Page<S> = {
  menu: ["/hospital/radiology/reports", "/hospital/radiology"],
  async view(_s, params) {
    const rows = await searchRadiologyReports(params.q ?? "");
    const tokens = new Map<string, string>();
    if (rows.length) {
      for (const r of await dbSelect<{ id: string; public_token: string | null }>(`SELECT id, public_token FROM hospital_imaging_orders WHERE id IN (${rows.map(() => "?").join(",")})`, rows.map((r) => r.id)).catch(() => [])) {
        if (r.public_token) tokens.set(r.id, r.public_token);
      }
    }
    return {
      title: "Radiology Reports", search: "Search name, MR, mobile, order or visit (2 letters or more)",
      sections: [{
        empty: (params.q ?? "").trim().length < 2 ? "Type a patient's name, MR number, mobile or order number." : "No orders found.",
        rows: rows.map((r): Row => {
          const link = publicRadiologyReportUrl(tokens.get(r.id)) ?? (tokens.get(r.id) ? `https://app.mavin.pk/report/?r=${encodeURIComponent(tokens.get(r.id)!)}` : null);
          return {
            title: `${r.patient_name} · ${r.study}`, detail: join(r.order_no, r.mr_no, r.body_part, r.episode_no, dmy(r.ordered_at.slice(0, 10))), pill: STATUS[r.status],
            actions: link && r.status === "reported" ? [{ label: "Open online report", icon: "print" as const, url: link }] : [],
          };
        }),
      }],
    };
  },
  ops: {},
};

const dashboard: Page<S> = {
  menu: ["/hospital/radiology/dashboard", "/hospital/radiology"],
  async view() {
    const s = await radiologyStats();
    return {
      title: "Radiology", refresh: 30,
      sections: [
        { title: "Today", figures: [{ label: "Orders today", value: String(s.todaysOrders) }, { label: "Reported today", value: String(s.reportedToday) }] },
        { title: "Now", figures: [
          { label: "Waiting for fee", value: String(s.awaitingFee), strong: s.awaitingFee > 0 }, { label: "In the queue", value: String(s.waitingQueue) }, { label: "Being examined", value: String(s.inProgress) },
          { label: "To report", value: String(s.toReport), strong: s.toReport > 0 }, { label: "Machines on", value: String(s.activeMachines) },
        ] },
        { rows: [{ title: "Reception", open: { page: "/hospital/radiology" } }, { title: "Reporting", open: { page: "/hospital/radiology/reporting" } }, { title: "Reports", open: { page: "/hospital/radiology/reports" } }] },
      ],
    };
  },
};

// ── The studies offered ──

const studyForm = (x: HospitalService | null): Field[] => [
  { key: "name", label: "Study name", type: "text", value: x?.name ?? "", required: true },
  { key: "code", label: "Code", type: "text", value: x?.code ?? "" },
  { key: "modality", label: "Modality (X-Ray, Ultrasound, CT...)", type: "text", value: x?.modality ?? "" },
  { key: "rate", label: "Fee", type: "number", value: x?.rate ?? "", required: true },
  { key: "turnaround_hours", label: "Report ready within (hours)", type: "number", value: x?.turnaround_hours ?? "" },
  { key: "notes", label: "Notes", type: "text", value: x?.notes ?? "" },
];
const studyInput = (v: Values) => ({ name: str(v.name), code: strOrNull(v.code), modality: strOrNull(v.modality), rate: num(v.rate), turnaround_hours: v.turnaround_hours === "" ? null : num(v.turnaround_hours), notes: strOrNull(v.notes) });

const studies: Page<S> = {
  menu: "/hospital/radiology/studies",
  async view(_s, params) {
    const t = (params.q ?? "").toLowerCase();
    const all = (await listImagingStudies({ includeInactive: true })).filter((x) => !t || x.name.toLowerCase().includes(t) || (x.modality ?? "").toLowerCase().includes(t));
    return {
      title: "Performing Images", search: "Search studies",
      actions: [{ label: "Add study", icon: "add", op: "add", fields: studyForm(null) }, { label: "Add the standard studies", op: "standard", confirm: "Add the standard list of studies (without fees)? Names already there are skipped." }],
      sections: [{
        note: more(all), empty: "No studies yet.",
        rows: shown(all).map((x): Row => ({
          title: x.name, detail: join(x.code, x.modality, x.turnaround_hours && `${x.turnaround_hours} h`), amount: rs(x.rate), pill: x.is_active ? undefined : { text: "Off", tone: "muted" },
          actions: [{ label: "Edit", icon: "edit", op: "edit", args: { id: x.id }, fields: studyForm(x) }, { label: x.is_active ? "Turn off" : "Turn on", op: "toggle", args: { id: x.id, on: !x.is_active } }],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveImagingStudy(null, studyInput(v)); return { message: "Study added." }; } },
    edit: { async run(_s, a, v) { await saveImagingStudy(str(a.id), studyInput(v)); return { message: "Saved." }; } },
    toggle: { async run(_s, a) { await setImagingActive(str(a.id), a.on === true); } },
    standard: { once: ONCE_AUDIT, async run() { const r = await importStandardImagingStudies(); return { message: `${r.added} added, ${r.skipped} already there.` }; } },
  },
};

/** The pages a hospital and a radiology centre share. */
export const radiologyPages: Record<string, Page<S>> = {
  "/hospital/radiology": reception,
  "/hospital/radiology/dashboard": dashboard,
  "/hospital/radiology/reporting": reporting,
  "/hospital/radiology/reports": reports,
  "/hospital/radiology/studies": studies,
  ...radiologySetupPages,
  ...hospitalProfilePages,
};
