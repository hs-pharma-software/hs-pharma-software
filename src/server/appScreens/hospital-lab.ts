/** The hospital lab as the Android app's own screens: the lab orders (receive a
 * sample, enter a result, verify and release, return, cancel), the tests the lab
 * performs, collection centres, and report search. The website's own functions
 * (lib/repo/labReports.ts and hospitalOpd.ts) check who may do each step. */
import {
  cancelLabTest, enterLabResult, labCapabilities, listCollectionCenters, listLabWorklist, receiveSample, returnLabResult, saveCollectionCenter, searchLabReports, testStatusLabel, verifyLabResult,
  type SearchMode, type WorklistView,
} from "../../lib/repo/labReports.ts";
import { importStandardLabTests, listLabTests, saveLabTest, setLabTestActive } from "../../lib/repo/hospitalOpd.ts";
import { hospitalLabRepo, hospitalPatientsRepo } from "../../lib/repo/hospital.ts";
import { LAB_SECTIONS, SAMPLE_TYPES } from "../../config/labTestCatalog.ts";
import { flagFor, panelFor, parseComponents, summarizeComponents, type PanelParam } from "../../config/labPanels.ts";
import type { HospitalLabOrder, HospitalService, LabComponent } from "../../lib/types-hospital.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, numOrNull, rs, shown, str, strOrNull, type Field, type Page, type Row, type Tone, type Values } from "./types";

const opts = (list: readonly string[]) => list.map((x) => ({ value: x, label: x }));
const TEST_TONE: Record<string, Tone> = { pending: "warn", collected: "muted", processing: "muted", awaiting_verification: "warn", reported: "good", cancelled: "muted", superseded: "muted" };

/** A panel (CBC and others): one field per parameter, left empty to skip it. */
const panelFields = (panel: PanelParam[], saved: LabComponent[]): Field[] => {
  const have = new Map(saved.map((c) => [c.key, c]));
  return panel.map((p) => ({ key: `p_${p.key}`, label: `${p.name}${p.unit ? ` (${p.unit})` : ""}`, type: "text" as const, value: have.get(p.key)?.value ?? "", help: p.range ? `Normal ${p.range}` : undefined }));
};

function resultFields(t: HospitalLabOrder): Field[] {
  const panel = panelFor(t.test_name);
  if (panel) return panelFields(panel, parseComponents(t.components));
  return [
    { key: "value", label: "Result", type: "text", value: t.result_value ?? "", required: true },
    { key: "unit", label: "Unit", type: "text", value: t.unit ?? "" }, { key: "range", label: "Normal range", type: "text", value: t.ref_range ?? "" },
    { key: "flag", label: "Flag", type: "choice", value: "", options: [{ value: "", label: "Work out from the range" }, { value: "N", label: "Normal" }, { value: "H", label: "High" }, { value: "L", label: "Low" }], help: "High or low is set from the range unless you choose." },
  ];
}

const lab: Page<S> = {
  menu: "/hospital/lab",
  async view(_s, params) {
    const view = (params.view || "active") as WorklistView;
    const caps = await labCapabilities();
    const t = (params.q ?? "").toLowerCase();
    const list = (await listLabWorklist(view)).filter((r) => !t || `${r.patientName} ${r.mrNo} ${r.request.lab_no} ${r.request.invoice_no}`.toLowerCase().includes(t));
    const showResult = caps.process || caps.verify;
    return {
      title: "Lab Orders", search: "Patient, MR number or lab number",
      filters: [{ key: "view", label: "Show", type: "choice", value: view, options: [{ value: "active", label: "In progress" }, { value: "verify", label: "Awaiting verification" }, { value: "done", label: "Completed" }, { value: "all", label: "All" }] }],
      sections: [...shown(list).map((r) => ({
        title: `${r.patientName} · ${r.mrNo}`, note: join(r.request.lab_no, r.request.invoice_no, r.location, r.request.referring_doctor, r.status),
        rows: r.tests.map((x): Row => {
          const unpaid = Number(x.fee) > 0 && Number(x.paid) !== 1;
          const open = ["pending", "collected", "processing", "awaiting_verification"].includes(x.status);
          return {
            title: x.test_name,
            detail: join(x.sample_type, x.order_no, showResult && x.result_value ? (x.components ? summarizeComponents(parseComponents(x.components)) : `${x.result_value} ${x.unit ?? ""}${x.flag && x.flag !== "N" ? ` (${x.flag})` : ""}`.trim()) : null, x.status === "reported" && x.verified_by_name ? `Verified by ${x.verified_by_name}` : null, unpaid && x.status === "pending" ? `Awaiting fee ${rs(Number(x.fee))}` : null),
            pill: { text: testStatusLabel(x), tone: unpaid && x.status === "pending" ? "bad" : TEST_TONE[x.status] ?? "muted" },
            actions: [
              ...(caps.process && x.status === "pending" ? [{ label: "Receive sample", icon: "check" as const, op: "receive", args: { id: r.request.id } }] : []),
              ...(caps.process && !unpaid && open ? [{ label: x.status === "awaiting_verification" ? "Edit result" : "Enter result", icon: "edit" as const, op: "result", args: { id: x.id }, fields: resultFields(x) }] : []),
              ...(caps.verify && x.status === "awaiting_verification" ? [{ label: "Verify and release", icon: "check" as const, op: "verify", args: { id: x.id }, confirm: "Verify and release this result?" }] : []),
              ...(caps.verify && (x.status === "awaiting_verification" || x.status === "reported") ? [{ label: "Return", icon: "edit" as const, op: "return", args: { id: x.id }, fields: [{ key: "reason", label: "Why is it returned for correction?", type: "text", required: true }] as Field[] }] : []),
              ...(caps.process && x.status !== "reported" && x.status !== "cancelled" ? [{ label: "Cancel test", icon: "delete" as const, danger: true, op: "cancel", args: { id: x.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] as Field[] }] : []),
            ],
          };
        }),
      })), ...(list.length ? [{ note: more(list) }] : [{ empty: "No lab orders here." }])],
    };
  },
  ops: {
    receive: { async run(_s, a) { await receiveSample(str(a.id)); return { message: "Sample received." }; } },
    result: {
      async run(_s, a, v) {
        const id = str(a.id);
        const order = await hospitalLabRepo.get(id);
        if (!order) throw new Error("Test not found.");
        const panel = panelFor(order.test_name);
        if (panel) {
          const gender = (await hospitalPatientsRepo.get(order.patient_id))?.gender ?? null;
          const components: LabComponent[] = panel.filter((p) => str(v[`p_${p.key}`]).trim()).map((p) => {
            const value = str(v[`p_${p.key}`]).trim();
            return { key: p.key, name: p.name, group: p.group, value, unit: p.unit || null, ref_range: p.range || null, flag: flagFor(value, p.range, gender) };
          });
          await enterLabResult(id, { result_value: summarizeComponents(components), unit: null, ref_range: null, flag: "N", components });
        } else {
          const value = str(v.value).trim(), range = strOrNull(v.range);
          const gender = (await hospitalPatientsRepo.get(order.patient_id))?.gender ?? null;
          const flag = (strOrNull(v.flag) ?? flagFor(value, range, gender) ?? "N") as "N" | "H" | "L";
          await enterLabResult(id, { result_value: value, unit: strOrNull(v.unit), ref_range: range, flag });
        }
        return { message: "Result saved. It waits for verification." };
      },
    },
    verify: { async run(_s, a) { await verifyLabResult(str(a.id)); return { message: "Verified and released." }; } },
    return: { async run(_s, a, v) { await returnLabResult(str(a.id), str(v.reason)); return { message: "Returned for correction." }; } },
    cancel: { async run(_s, a, v) { await cancelLabTest(str(a.id), str(v.reason)); return { message: "Test cancelled." }; } },
  },
};

// ── Performing tests ─────────────────────────────────────────────────────

const testFields = (x: HospitalService | null, sections: string[]): Field[] => [
  { key: "name", label: "Test name", type: "text", value: x?.name ?? "", required: true }, { key: "code", label: "Code", type: "text", value: x?.code ?? "", help: "Left empty, LAB-001 and so on is given." },
  { key: "section", label: "Section", type: "choice", value: x?.department ?? "", options: [{ value: "", label: "Laboratory" }, ...opts(sections)] },
  { key: "sample", label: "Sample", type: "choice", value: x?.sample_type ?? "", options: [{ value: "", label: "—" }, ...opts([...SAMPLE_TYPES, ...(x?.sample_type && !SAMPLE_TYPES.includes(x.sample_type) ? [x.sample_type] : [])])] },
  { key: "unit", label: "Result unit", type: "text", value: x?.unit ?? "" }, { key: "tat", label: "Turnaround (hours)", type: "number", value: x?.turnaround_hours ?? "" },
  { key: "range", label: "Normal range", type: "text", value: x?.ref_range ?? "", help: "For example: M 13.0-17.0; F 12.0-15.0" },
  { key: "active", label: "Performing", type: "switch", value: x ? Boolean(x.is_active) : false },
];
const testInput = (v: Values) => ({ name: str(v.name), code: str(v.code), department: strOrNull(v.section), sample_type: str(v.sample), unit: str(v.unit), ref_range: str(v.range), turnaround_hours: numOrNull(v.tat), is_active: v.active === true ? 1 : 0 });

const tests: Page<S> = {
  menu: "/hospital/lab/tests",
  async view(_s, params) {
    const all = await listLabTests({ includeInactive: true });
    const sections = [...new Set([...LAB_SECTIONS, ...all.map((r) => r.department).filter(Boolean)])] as string[];
    const section = params.section ?? "", show = params.show || "all", t = (params.q ?? "").toLowerCase();
    const list = all.filter((r) => (!section || r.department === section) && (show === "all" || (show === "performing" ? r.is_active : !(Number(r.rate) > 0))) && (!t || `${r.name} ${r.code} ${r.sample_type ?? ""}`.toLowerCase().includes(t)));
    return {
      title: "Performing Tests", search: "Test, code or sample",
      filters: [
        { key: "section", label: "Section", type: "choice", value: section, options: [{ value: "", label: "All sections" }, ...opts(sections)] },
        { key: "show", label: "Show", type: "choice", value: show, options: [{ value: "all", label: "All" }, { value: "performing", label: "Performing" }, { value: "no_fee", label: "Fee not set" }] },
      ],
      actions: [{ label: "Add test", icon: "add", op: "add", fields: testFields(null, sections) }, { label: "Add standard tests", icon: "add", op: "standard", confirm: "Add any standard lab tests that are missing? Tests already in your list are kept as they are." }],
      sections: [
        { figures: [{ label: "Performed", value: String(all.filter((r) => r.is_active).length) }, { label: "Without a fee", value: String(all.filter((r) => !(Number(r.rate) > 0)).length) }, { label: "In the list", value: String(all.length) }], note: "Set rates and doctor shares in Service Master." },
        {
          note: more(list), empty: "No test matches.",
          rows: shown(list).map((x): Row => ({
            title: `${x.code} · ${x.name}`, detail: join(x.department, x.sample_type, x.unit, x.ref_range, x.turnaround_hours != null ? `${x.turnaround_hours} h` : null, rs(Number(x.rate))),
            pill: x.is_active ? { text: "Performing", tone: "good" } : { text: "Not performing", tone: "muted" },
            actions: [
              { label: "Edit", icon: "edit", op: "edit", args: { id: x.id }, fields: testFields(x, sections) },
              x.is_active ? { label: "Stop performing", icon: "delete", op: "toggle", args: { id: x.id, on: false } } : { label: "Start performing", icon: "check", op: "toggle", args: { id: x.id, on: true }, confirm: Number(x.rate) > 0 ? undefined : `${x.name} has no fee. Perform it free of charge?` },
            ],
          })),
        },
      ],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveLabTest(null, testInput(v)); return { message: "Added." }; } },
    edit: { async run(_s, a, v) { await saveLabTest(str(a.id), testInput(v)); return { message: "Saved." }; } },
    toggle: { async run(_s, a) { await setLabTestActive(str(a.id), a.on === true); return { message: "Saved." }; } },
    standard: { once: ONCE_AUDIT, async run() { const r = await importStandardLabTests(); return { message: r.added ? `${r.added} tests added${r.skipped ? ` (${r.skipped} were already in the list)` : ""}. Set their rates in Service Master.` : "All standard tests are already in your list." }; } },
  },
};

// ── Collection centres ───────────────────────────────────────────────────

const centerFields = (c: { code: string; name: string; address: string | null; phone: string | null; is_active: number } | null): Field[] => [
  { key: "code", label: "Code", type: "text", value: c?.code ?? "", required: true }, { key: "name", label: "Name", type: "text", value: c?.name ?? "", required: true },
  { key: "address", label: "Address", type: "text", value: c?.address ?? "" }, { key: "phone", label: "Phone", type: "phone", value: c?.phone ?? "" },
  { key: "active", label: "Active", type: "switch", value: c ? Boolean(c.is_active) : true, help: "Closed: no new orders; its reports stay searchable." },
];
const centerInput = (v: Values) => ({ code: str(v.code), name: str(v.name), address: strOrNull(v.address), phone: strOrNull(v.phone), is_active: v.active === false ? 0 : 1 });

const centers: Page<S> = {
  menu: "/hospital/lab/centers",
  async view() {
    const list = await listCollectionCenters({ includeInactive: true });
    return {
      title: "Collection Centers", actions: [{ label: "Add center", icon: "add", op: "add", fields: centerFields(null) }],
      sections: [{ note: "Staff of a center: add them in HR as Collection Center Receptionist with Works at set to the center, and give them a login.", empty: "No collection centers yet.", rows: list.map((c): Row => ({ title: `${c.code} · ${c.name}`, detail: join(c.address, c.phone), pill: c.is_active ? undefined : { text: "Closed", tone: "muted" }, actions: [{ label: "Edit", icon: "edit", op: "edit", args: { id: c.id }, fields: centerFields(c) }] })) }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveCollectionCenter(null, centerInput(v)); return { message: "Added." }; } },
    edit: { async run(_s, a, v) { await saveCollectionCenter(str(a.id), centerInput(v)); return { message: "Saved." }; } },
  },
};

// ── Report search ────────────────────────────────────────────────────────

const MODES: { value: SearchMode; label: string }[] = [
  { value: "auto", label: "Lab invoice or lab number" }, { value: "invoice", label: "Lab invoice number" }, { value: "lab_no", label: "Unique lab number" }, { value: "order_no", label: "Lab order number" },
  { value: "mrn", label: "Patient MR number" }, { value: "external_ref", label: "Collection center reference" }, { value: "name_phone", label: "Patient name or phone" },
];

const reports: Page<S> = {
  menu: "/hospital/lab/reports",
  async view(_s, params) {
    const q = (params.q ?? "").trim(), mode = (params.mode || "auto") as SearchMode;
    const filters: Field[] = [{ key: "mode", label: "Search by", type: "choice", value: mode, options: MODES }];
    if (!q) return { title: "Lab Report Search", search: "Number, MR number, name or phone", filters, sections: [{ note: "Enter a lab invoice number, unique lab number, order number, MR number or the patient's name or phone. Only verified results can be printed, on the website." }] };
    const r = await searchLabReports(q, mode);
    return {
      title: "Lab Report Search", search: "Number, MR number, name or phone", filters,
      sections: [{
        note: r.message ?? undefined, empty: "Nothing found.",
        rows: r.rows.map((x): Row => ({
          title: `${x.patientName} · ${x.mrNo}`,
          detail: join(x.request.lab_no, x.request.invoice_no, x.location, x.phone, x.tests.map((t) => `${t.test_name}: ${t.label}`).join(" · "), x.reportDate ? `Reported ${dmy(x.reportDate.slice(0, 10))}` : null),
          pill: { text: x.status, tone: x.printable ? "good" : x.pending ? "warn" : "muted" },
        })),
      }],
    };
  },
  ops: {},
};

export const hospitalLabPages = { "/hospital/lab": lab, "/hospital/lab/tests": tests, "/hospital/lab/centers": centers, "/hospital/lab/reports": reports };
