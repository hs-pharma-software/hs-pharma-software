/** A hospital's emergency pages as the Android app's own screens: the ER board
 * (triage, seen by a doctor, where the patient went) and the medico-legal case
 * register. The website's own functions (lib/repo/emergency.ts) do every check
 * and save, including who may do what. */
import {
  closeMlc, erBoard, issueMlcReport, listMlc, markSeenByDoctor, recordDisposition, recordMlcExamination, recordPoliceIntimation, recordTriage, registerMlc, type ErBoardRow, type MlcRow,
} from "../../lib/repo/emergency.ts";
import { DISPOSITIONS, MLC_NATURES, triageLevel, type Disposition } from "../../config/quality.ts";
import { localDateTime } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { more, numOrNull, pick, shown, str, strOrNull, type Field, type Page, type Row, type Tone } from "./types";

const when = (at: string | null | undefined) => (at ?? "").replace("T", " ").slice(0, 16);
const nowLocal = () => localDateTime().replace(" ", "T").slice(0, 16);
const LEVEL_TONE: Record<number, Tone> = { 1: "bad", 2: "bad", 3: "warn", 4: "good", 5: "info" };

const vitals: Field[] = [
  { key: "complaint", label: "Presenting complaint", type: "text", required: true },
  { key: "pulse", label: "Pulse /min", type: "number", required: true }, { key: "sbp", label: "Systolic BP", type: "number", required: true }, { key: "dbp", label: "Diastolic BP", type: "number" },
  { key: "rr", label: "Respiratory rate /min", type: "number", required: true }, { key: "spo2", label: "SpO₂ %", type: "number", required: true }, { key: "gcs", label: "GCS (3 to 15)", type: "number", value: "15", required: true },
  { key: "temp", label: "Temperature °C", type: "number" }, { key: "pain", label: "Pain (0 to 10)", type: "number" },
  { key: "level", label: "Triage level (1 to 5)", type: "choice", value: "", options: [{ value: "", label: "As the vital signs suggest" }, ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: triageLevel(n)?.label ?? String(n) }))], help: "A less urgent level than the vital signs call for needs a reason." },
  { key: "reason", label: "Reason for a less urgent level", type: "text" }, { key: "notes", label: "Notes", type: "text" },
];

const boardRow = (r: ErBoardRow): Row => {
  const t = r.triage;
  const lvl = triageLevel(t?.level);
  return {
    title: r.patient_name,
    detail: join(r.episode_no, r.mr_no, `Arrived ${when(r.arrived_at)}`, t?.chief_complaint, t && (t.seen_at ? `Seen by ${t.seen_by_name}` : r.waiting_min !== null ? `Waiting ${r.waiting_min} min${lvl ? ` (target ${lvl.targetMin})` : ""}` : ""), r.mlc_no && `MLC ${r.mlc_no}`),
    pill: !t ? { text: "Not triaged", tone: "bad" } : r.overdue ? { text: `${lvl?.label.slice(2)} · overdue`, tone: "bad" } : { text: lvl?.label.slice(2) ?? `Level ${t.level}`, tone: LEVEL_TONE[t.level ?? 3] ?? "warn" },
    open: { page: "/hospital/episodes/view", params: { id: r.episode_id } },
    actions: [
      ...(!t ? [{ label: "Triage", icon: "add" as const, op: "triage", args: { id: r.episode_id }, fields: vitals }] : []),
      ...(t && !t.seen_at ? [{ label: "Seen by doctor", icon: "check" as const, op: "seen", args: { id: r.episode_id }, confirm: "Record that a doctor has seen this patient?" }] : []),
      ...(t ? [{
        label: "Where the patient went", icon: "send" as const, op: "disposition", args: { id: r.episode_id },
        fields: [
          { key: "disposition", label: "Disposition", type: "choice" as const, required: true, options: pick(DISPOSITIONS) },
          { key: "notes", label: "Notes", type: "text" as const, help: "Needed for referred, LAMA and died: where, the risks explained, the time and cause." },
        ],
      }] : []),
      ...(!r.mlc_no ? [{
        label: "Register MLC", icon: "add" as const, op: "mlc", args: { id: r.episode_id },
        fields: [
          { key: "nature", label: "Nature of the case", type: "choice" as const, required: true, options: MLC_NATURES.map((x) => ({ value: x, label: x })) },
          { key: "brought_by", label: "Brought by", type: "text" as const }, { key: "history", label: "History as given", type: "multiline" as const },
        ],
      }] : []),
    ],
  };
};

const board: Page<S> = {
  menu: "/hospital/emergency/board",
  async view() {
    const rows = await erBoard();
    const untriaged = rows.filter((r) => !r.triage).length, overdue = rows.filter((r) => r.overdue).length;
    return {
      title: "ER Board", refresh: 60,
      sections: [
        { figures: [{ label: "In the emergency department", value: String(rows.length) }, { label: "Not triaged", value: String(untriaged), strong: untriaged > 0 }, { label: "Past the time to see a doctor", value: String(overdue), strong: overdue > 0 }] },
        { title: "Most urgent first", note: more(rows), empty: "No patients waiting in the emergency department.", rows: shown(rows).map(boardRow) },
      ],
    };
  },
  ops: {
    triage: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        const t = await recordTriage(str(a.id), {
          chiefComplaint: str(v.complaint), pulse: Number(v.pulse), sbp: Number(v.sbp), dbp: numOrNull(v.dbp), rr: Number(v.rr), spo2: Number(v.spo2), gcs: Number(v.gcs),
          tempC: numOrNull(v.temp), pain: numOrNull(v.pain), level: numOrNull(v.level), overrideReason: strOrNull(v.reason), notes: strOrNull(v.notes),
        });
        return { message: `Triaged: ${triageLevel(t.level)?.label ?? `level ${t.level}`}.` };
      },
    },
    seen: { async run(_s, a) { await markSeenByDoctor(str(a.id)); return { message: "Recorded." }; } },
    disposition: { async run(_s, a, v) { await recordDisposition(str(a.id), str(v.disposition) as Disposition, strOrNull(v.notes)); return { message: "Recorded." }; } },
    mlc: { once: ONCE_AUDIT, async run(_s, a, v) { const m = await registerMlc(str(a.id), { nature: str(v.nature), broughtBy: strOrNull(v.brought_by), history: strOrNull(v.history) }); return { message: `${m.mlc_no} registered.` }; } },
  },
};

const MLC_STATUS: Record<string, { text: string; tone: Tone }> = { open: { text: "Open", tone: "warn" }, report_issued: { text: "Report issued", tone: "info" }, closed: { text: "Closed", tone: "good" } };

const mlcRow = (m: MlcRow): Row => ({
  title: `${m.mlc_no} · ${m.patient_name}`,
  detail: join(m.mr_no, m.episode_no, m.nature, `Arrived ${when(m.arrived_at)}`, m.police_informed_at ? `Police: ${join(m.police_station, m.police_ref)}` : "Police not informed", m.injuries && `Findings: ${m.injuries}`, m.report_issued_to && `Report to ${m.report_issued_to}`),
  pill: !m.police_informed_at && m.status === "open" ? { text: "Police not informed", tone: "bad" } : MLC_STATUS[m.status],
  open: { page: "/hospital/episodes/view", params: { id: m.episode_id } },
  actions: m.status === "closed" ? [] : [
    ...(m.status === "open" ? [
      {
        label: m.police_informed_at ? "Police details" : "Police informed", icon: "call" as const, op: "police", args: { id: m.id },
        fields: [
          { key: "station", label: "Police station", type: "text" as const, value: m.police_station ?? "", required: true },
          { key: "at", label: "Informed at", type: "text" as const, value: (m.police_informed_at ?? nowLocal()).replace(" ", "T").slice(0, 16), required: true, help: "Year-month-day and time, for example 2026-12-09T14:30" },
          { key: "officer", label: "Officer", type: "text" as const, value: m.police_officer ?? "" }, { key: "ref", label: "Rapat / DD number", type: "text" as const, value: m.police_ref ?? "" },
        ],
      },
      {
        label: "Examination", icon: "edit" as const, op: "exam", args: { id: m.id },
        fields: [
          { key: "injuries", label: "Injuries / findings", type: "multiline" as const, value: m.injuries ?? "", required: true }, { key: "opinion", label: "Opinion (nature of injury, weapon)", type: "multiline" as const, value: m.opinion ?? "" },
          { key: "samples", label: "Samples preserved", type: "text" as const, value: m.samples ?? "" }, { key: "handed", label: "Samples handed to", type: "text" as const, value: m.samples_handed_to ?? "" },
        ],
      },
      { label: "Issue report", icon: "send" as const, op: "issue", args: { id: m.id }, fields: [{ key: "to", label: "Issued to (officer, rank, station)", type: "text" as const, required: true }] },
    ] : [{ label: "Close case", icon: "close" as const, op: "closeMlc", args: { id: m.id }, fields: [{ key: "note", label: "Note", type: "text" as const }] }]),
  ],
});

const mlcRegister: Page<S> = {
  menu: "/hospital/emergency/mlc",
  async view(_s, params) {
    const status = (params.status ?? "") as MlcRow["status"] | "";
    const rows = await listMlc({ status, search: params.q ?? "" });
    return {
      title: "MLC Register", search: "MLC no, patient, MR no, police station", refresh: 120,
      filters: [{ key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, ...Object.entries(MLC_STATUS).map(([value, x]) => ({ value, label: x.text }))] }],
      sections: [{ note: more(rows) ?? "Register a new case from the ER Board.", empty: "No medico-legal cases.", rows: shown(rows).map(mlcRow) }],
    };
  },
  ops: {
    police: { async run(_s, a, v) { await recordPoliceIntimation(str(a.id), { station: str(v.station), informedAt: str(v.at).replace(" ", "T"), officer: strOrNull(v.officer), ref: strOrNull(v.ref) }); return { message: "Saved." }; } },
    exam: { async run(_s, a, v) { await recordMlcExamination(str(a.id), { injuries: str(v.injuries), opinion: strOrNull(v.opinion), samples: strOrNull(v.samples), samplesHandedTo: strOrNull(v.handed) }); return { message: "Saved." }; } },
    issue: { async run(_s, a, v) { await issueMlcReport(str(a.id), str(v.to)); return { message: "Report issued." }; } },
    closeMlc: { async run(_s, a, v) { await closeMlc(str(a.id), strOrNull(v.note)); return { message: "Closed." }; } },
  },
};

export const hospitalEmergencyPages = { "/hospital/emergency/board": board, "/hospital/emergency/mlc": mlcRegister };
