/** A hospital's patient-safety pages as the Android app's own screens: critical
 * lab results waiting to be told to a clinician, and Quality & Safety (incidents,
 * complaints and corrective actions). The website's own functions
 * (lib/repo/quality.ts) do every check and save, including who may do what. */
import {
  acknowledgeComplaint, closeComplaint, closeIncident, listCapa, listComplaints, listCriticalAlerts, listIncidents, markCapaDone, notifyCritical, raiseCapa,
  recordComplaint, recordRca, reportIncident, resolveComplaint, reviewIncident, verifyCapa, type CapaRow, type ComplaintRow, type IncidentRow,
} from "../../lib/repo/quality.ts";
import {
  CAPA_SOURCES, COMPLAINT_CATEGORIES, COMPLAINT_CHANNELS, COMPLAINT_SEVERITY, CRITICAL_NOTIFY_MINUTES, HARM_LEVELS, INCIDENT_TYPES, NOTIFY_METHODS, OUTCOME_CLASSES, type OutcomeClass,
} from "../../config/quality.ts";
import type { Capa } from "../../lib/types-hospital.ts";
import { localDate, localDateTime } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, pick, shown, str, type Field, type Page, type Row, type Tone } from "./types";

const opts = (list: readonly string[]) => list.map((x) => ({ value: x, label: x }));
const when = (at: string | null | undefined) => (at ?? "").replace("T", " ").slice(0, 16);

// ── Critical results ──

const critical: Page<S> = {
  menu: "/hospital/lab/critical",
  async view(_s, params) {
    const status = (params.status ?? "pending") as "pending" | "notified" | "";
    const rows = await listCriticalAlerts({ status });
    return {
      title: "Critical Results", refresh: 60,
      filters: [{ key: "status", label: "Show", type: "choice", value: status, options: [{ value: "pending", label: "Waiting to be told" }, { value: "notified", label: "Notified" }, { value: "", label: "All" }] }],
      sections: [{
        note: `Tell the responsible doctor or nurse within ${CRITICAL_NOTIFY_MINUTES} minutes and record it with the read-back.`,
        empty: status === "pending" ? "No critical results waiting." : "No critical results.",
        rows: rows.map((r): Row => {
          const late = (r.minutes_open ?? 0) > CRITICAL_NOTIFY_MINUTES;
          return {
            title: `${r.test_name}: ${r.value}`, detail: join(r.patient_name, r.mr_no, r.episode_no, r.location, when(r.detected_at), r.status === "notified" && `Told ${r.notified_to} (${r.method}) after ${r.minutes_open} min`),
            pill: r.status === "pending" ? { text: `Waiting ${r.minutes_open} min`, tone: late ? "bad" : "warn" } : { text: late ? "Told late" : "Notified", tone: late ? "warn" : "good" },
            open: r.episode_id ? { page: "/hospital/episodes/view", params: { id: r.episode_id } } : undefined,
            actions: r.status === "pending" ? [{
              label: "Record notification", icon: "check", op: "notify", args: { id: r.id },
              fields: [
                { key: "to", label: "Told to (name and designation)", type: "text", required: true },
                { key: "method", label: "How", type: "choice", value: "Phone", required: true, options: opts(NOTIFY_METHODS) },
                { key: "readBack", label: "They read the patient's name, MR number and the result back, and it was correct", type: "switch", value: false },
                { key: "action", label: "Action the clinician took", type: "text" },
              ],
            }] : [],
          };
        }),
      }],
    };
  },
  ops: {
    notify: { async run(_s, a, v) { await notifyCritical(str(a.id), { notifiedTo: str(v.to), method: str(v.method), readBack: v.readBack === true, actionTaken: str(v.action) }); return { message: "Notification recorded." }; } },
  },
};

// ── Quality & Safety ──

const CLASS_PILL: Record<OutcomeClass, { text: string; tone: Tone }> = {
  near_miss: { text: "Near miss", tone: "info" }, no_harm: { text: "No harm", tone: "muted" }, adverse_event: { text: "Adverse event", tone: "warn" }, sentinel: { text: "Sentinel event", tone: "bad" },
};
const COMPLAINT_STATUS: Record<string, string> = { open: "New", acknowledged: "Being investigated", resolved: "Resolved", closed: "Closed" };
const CAPA_STATUS: Record<Capa["status"], { text: string; tone: Tone }> = { open: { text: "Open", tone: "warn" }, done: { text: "Done, to verify", tone: "info" }, verified: { text: "Verified", tone: "good" } };

const classHarm: Field[] = [
  { key: "outcome", label: "What it was", type: "choice", required: true, options: pick(OUTCOME_CLASSES) },
  { key: "harm", label: "Harm to the patient", type: "choice", value: "None", required: true, options: opts(HARM_LEVELS) },
];

const incidentRow = (x: IncidentRow): Row => ({
  title: `${x.incident_no} · ${x.incident_type}`,
  detail: join(when(x.occurred_at), x.location, x.department, `Harm: ${x.harm}`, x.description, x.rca_due_on && x.status === "rca" && !x.rca_completed_at && `RCA due ${dmy(x.rca_due_on)}`, x.capa_count > 0 && `${x.capa_open} of ${x.capa_count} actions open`),
  pill: x.rca_overdue ? { text: "RCA overdue", tone: "bad" } : x.status === "closed" ? { text: "Closed", tone: "good" } : CLASS_PILL[x.outcome_class as OutcomeClass],
  actions: x.status === "closed" ? [] : [
    ...(x.status === "reported" || x.status === "under_review" ? [{
      label: x.status === "reported" ? "Review" : "Review again", icon: "check" as const, op: "reviewIncident", args: { id: x.id },
      fields: [...classHarm.map((f) => ({ ...f, value: f.key === "outcome" ? x.outcome_class : x.harm })), { key: "notes", label: "Review findings", type: "multiline" as const, required: true }, { key: "rca", label: "Call for a root cause analysis", type: "switch" as const, value: false }],
    }] : []),
    ...(x.status === "rca" && !x.rca_completed_at ? [{
      label: "Record root cause analysis", icon: "edit" as const, op: "rca", args: { id: x.id },
      fields: [{ key: "team", label: "RCA team", type: "text" as const, required: true }, { key: "causes", label: "Root causes found", type: "multiline" as const, required: true }, { key: "summary", label: "Summary", type: "multiline" as const, required: true }],
    }] : []),
    ...(x.status !== "reported" ? [{ label: "Close incident", icon: "close" as const, op: "closeIncident", args: { id: x.id }, confirm: "Close this incident?" }] : []),
  ],
});

const complaintRow = (c: ComplaintRow): Row => ({
  title: `${c.complaint_no} · ${c.complainant_name}`,
  detail: join(when(c.received_at), c.category, `${c.severity} severity`, c.channel, c.description, c.assigned_to && `With ${c.assigned_to}`, c.resolution && `Resolution: ${c.resolution}`),
  pill: c.resolve_overdue ? { text: "Overdue", tone: "bad" } : c.ack_overdue ? { text: "Not acknowledged", tone: "bad" } : { text: COMPLAINT_STATUS[c.status] ?? c.status, tone: c.status === "closed" ? "good" : "warn" },
  actions: c.status === "open" ? [{ label: "Acknowledge", icon: "check", op: "ack", args: { id: c.id }, fields: [{ key: "to", label: "Who will investigate", type: "text", required: true }] }]
    : c.status === "acknowledged" ? [{ label: "Resolve", icon: "check", op: "resolve", args: { id: c.id }, fields: [{ key: "investigation", label: "What the investigation found", type: "multiline", required: true }, { key: "resolution", label: "Resolution", type: "multiline", required: true }] }]
    : c.status === "resolved" ? [{ label: "Close", icon: "close", op: "closeComplaint", args: { id: c.id }, fields: [{ key: "informed", label: "The complainant has been told the outcome", type: "switch", value: false }] }] : [],
});

const capaRow = (c: CapaRow): Row => ({
  title: `${c.capa_no} · ${c.action_type === "corrective" ? "Corrective" : "Preventive"}`,
  detail: join(c.problem, `Action: ${c.action}`, `Owner: ${c.owner_name}`, `Due ${dmy(c.due_on)}`, c.source_ref, c.done_note && `Done: ${c.done_note}`),
  pill: c.overdue ? { text: "Overdue", tone: "bad" } : CAPA_STATUS[c.status],
  actions: c.status === "open" ? [{ label: "Mark done", icon: "check", op: "capaDone", args: { id: c.id }, fields: [{ key: "note", label: "What was done (the evidence)", type: "multiline", required: true }] }]
    : c.status === "done" ? [{ label: "Verify", icon: "check", op: "capaVerify", args: { id: c.id }, fields: [{ key: "effective", label: "The action worked", type: "switch", value: true }, { key: "note", label: "How effectiveness was checked", type: "multiline", required: true }] }] : [],
});

const quality: Page<S> = {
  menu: "/hospital/quality",
  async view(_s, params) {
    const tab = params.tab || "incidents";
    const filters: Field[] = [{ key: "tab", label: "Show", type: "choice", value: tab, options: [{ value: "incidents", label: "Incidents" }, { value: "complaints", label: "Complaints" }, { value: "capa", label: "Corrective actions" }] }];
    if (tab === "complaints") {
      const rows = await listComplaints({ status: "active" });
      return {
        title: "Quality & Safety", filters, refresh: 120,
        actions: [{
          label: "Record complaint", icon: "add", op: "complaint",
          fields: [
            { key: "channel", label: "How it was received", type: "choice", value: "In person", required: true, options: opts(COMPLAINT_CHANNELS) },
            { key: "name", label: "Complainant's name", type: "text", required: true }, { key: "phone", label: "Phone", type: "phone" }, { key: "relation", label: "Relation to the patient", type: "text" },
            { key: "department", label: "Department", type: "text" }, { key: "category", label: "About", type: "choice", value: "Other", required: true, options: opts(COMPLAINT_CATEGORIES) },
            { key: "severity", label: "Severity", type: "choice", value: "Low", required: true, options: opts(COMPLAINT_SEVERITY) }, { key: "description", label: "The complaint", type: "multiline", required: true },
          ],
        }],
        sections: [{ title: "Open complaints", note: more(rows), empty: "No open complaints.", rows: shown(rows).map(complaintRow) }],
      };
    }
    if (tab === "capa") {
      const rows = await listCapa({ status: "active" });
      return {
        title: "Quality & Safety", filters, refresh: 120,
        actions: [{
          label: "Raise corrective action", icon: "add", op: "raiseCapa",
          fields: [
            { key: "source", label: "Comes from", type: "choice", value: "other", required: true, options: pick(CAPA_SOURCES).filter((o) => o.value !== "incident" && o.value !== "complaint"), help: "An action for one incident or complaint is raised from the website, where you pick which." },
            { key: "problem", label: "The problem", type: "multiline", required: true },
            { key: "type", label: "Type", type: "choice", value: "corrective", required: true, options: [{ value: "corrective", label: "Corrective" }, { value: "preventive", label: "Preventive" }] },
            { key: "action", label: "The action", type: "multiline", required: true }, { key: "owner", label: "Owner", type: "text", required: true }, { key: "due", label: "Due on", type: "date", value: localDate(), required: true },
          ],
        }],
        sections: [{ title: "Actions not yet verified", note: more(rows), empty: "No open actions.", rows: shown(rows).map(capaRow) }],
      };
    }
    const rows = await listIncidents({ status: "active" });
    return {
      title: "Quality & Safety", filters, refresh: 120,
      actions: [{
        label: "Report incident", icon: "add", op: "incident",
        fields: [
          { key: "when", label: "When it happened", type: "text", value: localDateTime().slice(0, 16), required: true, help: "Year-month-day and time, for example 2026-12-09T14:30" },
          { key: "location", label: "Where", type: "text", required: true }, { key: "department", label: "Department", type: "text" },
          { key: "type", label: "Type", type: "choice", value: "Other", required: true, options: opts(INCIDENT_TYPES) },
          ...classHarm.map((f) => ({ ...f, value: f.key === "outcome" ? "near_miss" : "None" })),
          { key: "description", label: "What happened", type: "multiline", required: true }, { key: "immediate", label: "Action taken straight away", type: "text" },
          { key: "anonymous", label: "Do not record my name", type: "switch", value: false },
        ],
      }],
      sections: [{ title: "Open incidents", note: more(rows), empty: "No open incidents.", rows: shown(rows).map(incidentRow) }],
    };
  },
  ops: {
    incident: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const x = await reportIncident({
          occurredAt: str(v.when).replace(" ", "T"), location: str(v.location), department: str(v.department), incidentType: str(v.type), outcomeClass: str(v.outcome) as OutcomeClass,
          harm: str(v.harm), description: str(v.description), immediateAction: str(v.immediate), anonymous: v.anonymous === true,
        });
        return { message: `${x.incident_no} reported.` };
      },
    },
    reviewIncident: { async run(_s, a, v) { await reviewIncident(str(a.id), { outcomeClass: str(v.outcome) as OutcomeClass, harm: str(v.harm), notes: str(v.notes), requireRca: v.rca === true }); return { message: "Reviewed." }; } },
    rca: { async run(_s, a, v) { await recordRca(str(a.id), { team: str(v.team), rootCauses: str(v.causes), summary: str(v.summary) }); return { message: "Root cause analysis recorded." }; } },
    closeIncident: { async run(_s, a) { await closeIncident(str(a.id)); return { message: "Closed." }; } },
    complaint: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const c = await recordComplaint({
          channel: str(v.channel), complainantName: str(v.name), complainantPhone: str(v.phone), relation: str(v.relation), department: str(v.department), category: str(v.category), severity: str(v.severity), description: str(v.description),
        });
        return { message: `${c.complaint_no} recorded.` };
      },
    },
    ack: { async run(_s, a, v) { await acknowledgeComplaint(str(a.id), str(v.to)); return { message: "Acknowledged." }; } },
    resolve: { async run(_s, a, v) { await resolveComplaint(str(a.id), { investigation: str(v.investigation), resolution: str(v.resolution) }); return { message: "Resolved." }; } },
    closeComplaint: { async run(_s, a, v) { await closeComplaint(str(a.id), v.informed === true); return { message: "Closed." }; } },
    raiseCapa: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const c = await raiseCapa({ source: str(v.source) as Capa["source"], problem: str(v.problem), actionType: str(v.type) as Capa["action_type"], action: str(v.action), ownerName: str(v.owner), dueOn: str(v.due) });
        return { message: `${c.capa_no} raised.` };
      },
    },
    capaDone: { async run(_s, a, v) { await markCapaDone(str(a.id), str(v.note)); return { message: "Marked done." }; } },
    capaVerify: { async run(_s, a, v) { await verifyCapa(str(a.id), { effective: v.effective !== false, note: str(v.note) }); return { message: v.effective === false ? "Not effective: the action is open again." : "Verified." }; } },
  },
};

export const hospitalQualityPages = { "/hospital/lab/critical": critical, "/hospital/quality": quality };
