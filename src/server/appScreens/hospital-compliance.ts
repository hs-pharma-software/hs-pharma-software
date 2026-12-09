/** A hospital's standards pages as the Android app's own screens: the MSDS
 * self-assessment from its own records, and the register of controlled
 * documents (policies, procedures, protocols). The website's own functions
 * (lib/repo/compliance.ts, documents.ts) do every check and save, including
 * who may draft and who may approve. */
import { complianceSnapshot, MSDS_AREAS, type CheckState } from "../../lib/repo/compliance.ts";
import {
  approveDocument, confirmReviewed, createDocument, listDocuments, requiredDocumentStatus, reviseDocument, updateDraft, withdrawDocument, type DocumentRow, type RequiredState,
} from "../../lib/repo/documents.ts";
import { DOCUMENT_KINDS, type DocumentKind } from "../../config/facility.ts";
import { dmy, more, shown, str, strOrNull, type Field, type Page, type Row, type Tone } from "./types";
import { join, ONCE_AUDIT, type S } from "./website-module";

const CHECK: Record<CheckState, { text: string; tone: Tone }> = { ok: { text: "In order", tone: "good" }, attention: { text: "Needs attention", tone: "bad" }, no_data: { text: "No records", tone: "muted" } };

const compliance: Page<S> = {
  menu: "/hospital/quality/compliance",
  async view() {
    const data = await complianceSnapshot();
    const count = (s: CheckState) => String(data.checks.filter((c) => c.state === s).length);
    return {
      title: "MSDS Self-assessment", refresh: 300,
      sections: [
        { note: `What this hospital's own records show against each chapter of the PHC Minimum Service Delivery Standards, ${dmy(data.from)} to ${dmy(data.to)}. An internal readiness check, not a PHC inspection, licence or score.`, figures: [{ label: "Need attention", value: count("attention"), strong: true }, { label: "No records", value: count("no_data") }, { label: "In order", value: count("ok") }] },
        ...MSDS_AREAS.map(([code, name]) => ({ title: `${code} ${name}`, rows: data.checks.filter((c) => c.area === code).map((c): Row => ({ title: c.label, detail: c.detail, pill: CHECK[c.state] })) })).filter((s) => s.rows.length),
      ],
    };
  },
  ops: {},
};

const REQ: Record<RequiredState, { text: string; tone: Tone }> = { approved: { text: "Approved", tone: "good" }, review_overdue: { text: "Review overdue", tone: "bad" }, draft: { text: "Draft only", tone: "warn" }, missing: { text: "Missing", tone: "bad" } };

const docFields = (d: DocumentRow | null): Field[] => [
  ...(d ? [] : [{ key: "kind", label: "Type", type: "choice" as const, value: "policy", required: true, options: Object.entries(DOCUMENT_KINDS).filter(([k]) => k !== "jd").map(([value, x]) => ({ value, label: x[0] })), help: "Job descriptions are written on the website." }]),
  { key: "title", label: "Title", type: "text", value: d?.title ?? "", required: true }, { key: "department", label: "Department", type: "text", value: d?.department ?? "" },
  { key: "body", label: "Content", type: "multiline", value: d?.body ?? "" }, { key: "fileRef", label: "Or the reference of the signed file", type: "text", value: d?.file_ref ?? "" },
];

const documentRow = (d: DocumentRow): Row => ({
  title: `${d.doc_no} · ${d.title}`,
  detail: join(DOCUMENT_KINDS[d.kind as DocumentKind]?.[0], d.department, `Version ${d.version}`, d.status === "approved" && d.review_due_on && `Review by ${dmy(d.review_due_on)}`, d.author_name && `By ${d.author_name}`, d.draft_version && `Version ${d.draft_version} being drafted`, d.body && d.body.length > 200 ? `${d.body.slice(0, 200)}…` : d.body),
  pill: d.status === "draft" ? { text: "Draft", tone: "warn" } : d.review_overdue ? { text: "Review overdue", tone: "bad" } : d.status === "obsolete" ? { text: "Withdrawn", tone: "muted" } : { text: "Approved", tone: "good" },
  actions: d.status === "draft" ? [
    { label: "Approve", icon: "check", op: "approve", args: { id: d.id }, confirm: "Approve this document? It cannot be approved by its author." },
    { label: "Edit draft", icon: "edit", op: "edit", args: { id: d.id }, fields: docFields(d) },
  ] : d.status === "approved" ? [
    ...(d.draft_version ? [] : [{ label: "Revise", icon: "edit" as const, op: "revise", args: { id: d.id }, fields: [{ key: "note", label: "What is changing, and why", type: "text" as const, required: true }] }]),
    { label: "Reviewed, no change", icon: "check", op: "reviewed", args: { id: d.id }, fields: [{ key: "note", label: "What was checked", type: "text", required: true }] },
    { label: "Withdraw", icon: "delete", danger: true, op: "withdraw", args: { id: d.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] },
  ] : [],
});

const documents: Page<S> = {
  menu: "/hospital/quality/documents",
  async view(_s, params) {
    const kind = (params.kind ?? "") as DocumentKind | "";
    const [list, required] = await Promise.all([listDocuments({ kind, search: params.q ?? "" }), requiredDocumentStatus()]);
    const gaps = required.filter((r) => r.state !== "approved");
    return {
      title: "Controlled Documents", search: "Number, title or department", refresh: 300,
      filters: [{ key: "kind", label: "Type", type: "choice", value: kind, options: [{ value: "", label: "All" }, ...Object.entries(DOCUMENT_KINDS).map(([value, x]) => ({ value, label: x[0] }))] }],
      actions: [{ label: "New document", icon: "add", op: "create", fields: docFields(null) }],
      sections: [
        ...(gaps.length ? [{ title: "Required documents not in order", rows: gaps.map((r): Row => ({ title: r.title, detail: r.area, pill: REQ[r.state] })) }] : []),
        { title: "Register", note: more(list), empty: "No documents yet.", rows: shown(list).map(documentRow) },
      ],
    };
  },
  ops: {
    create: { once: ONCE_AUDIT, async run(_s, _a, v) { const d = await createDocument({ kind: str(v.kind) as DocumentKind, title: str(v.title), department: strOrNull(v.department), body: strOrNull(v.body), fileRef: strOrNull(v.fileRef) }); return { message: `${d.doc_no} saved as a draft.` }; } },
    edit: { async run(_s, a, v) { await updateDraft(str(a.id), { kind: "policy", title: str(v.title), department: strOrNull(v.department), body: strOrNull(v.body), fileRef: strOrNull(v.fileRef) }); return { message: "Saved." }; } },
    approve: { async run(_s, a) { await approveDocument(str(a.id)); return { message: "Approved." }; } },
    revise: { once: ONCE_AUDIT, async run(_s, a, v) { const d = await reviseDocument(str(a.id), str(v.note)); return { message: `Version ${d.version} drafted.` }; } },
    reviewed: { async run(_s, a, v) { await confirmReviewed(str(a.id), str(v.note)); return { message: "Review recorded." }; } },
    withdraw: { async run(_s, a, v) { await withdrawDocument(str(a.id), str(v.reason)); return { message: "Withdrawn." }; } },
  },
};

export const hospitalCompliancePages = { "/hospital/quality/compliance": compliance, "/hospital/quality/documents": documents };
