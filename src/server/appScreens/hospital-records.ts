/** Medical records as the Android app's own screen: how complete the records of
 * discharged admissions are, and requests for a copy of a record (release of
 * information). The website's own functions (lib/repo/records.ts) do every check. */
import { AUTHORITY, REQUESTER_TYPES, decideRelease, listReleases, recordCompleteness, recordRelease, requestRelease, type ReleaseRow } from "../../lib/repo/records.ts";
import { addDays } from "../../lib/repo/facility.ts";
import type { RecordRelease } from "../../lib/types-hospital.ts";
import { hospitalPatientsRepo } from "../../lib/repo/hospital.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, shown, str, strOrNull, type Field, type Page, type Row, type Tone } from "./types";

const STATUS: Record<RecordRelease["status"], { text: string; tone: Tone }> = {
  requested: { text: "Waiting for decision", tone: "warn" }, approved: { text: "Approved, to collect", tone: "info" }, refused: { text: "Refused", tone: "muted" }, released: { text: "Released", tone: "good" },
};

const records: Page<S> = {
  menu: "/hospital/records",
  async view(_s, params) {
    const tab = params.tab || "complete";
    const filters: Field[] = [{ key: "tab", label: "Show", type: "choice", value: tab, options: [{ value: "complete", label: "Record completeness" }, { value: "release", label: "Release of information" }] }];
    if (tab === "release") {
      const status = (params.status ?? "open") as "open" | "" | RecordRelease["status"];
      const list = await listReleases({ status });
      const patients = (await hospitalPatientsRepo.list({ orderBy: "name ASC LIMIT 400" })).map((p) => ({ value: p.id, label: p.name, detail: join(p.mr_no, p.phone) }));
      return {
        title: "Medical Records",
        filters: [...filters, { key: "status", label: "Requests", type: "choice", value: status, options: [{ value: "open", label: "Waiting or to collect" }, { value: "", label: "All" }, ...Object.entries(STATUS).map(([value, v]) => ({ value, label: v.text }))] }],
        actions: [{
          label: "New request", icon: "add", op: "request",
          fields: [
            { key: "patient", label: "Patient", type: "choice", required: true, options: patients },
            { key: "name", label: "Requested by", type: "text", required: true }, { key: "type", label: "Who they are", type: "choice", value: "Patient", required: true, options: REQUESTER_TYPES.map((t) => ({ value: t, label: t })) },
            { key: "relation", label: "Relation to the patient", type: "text" }, { key: "idNo", label: "CNIC or official ID number", type: "text", required: true },
            { key: "purpose", label: "Purpose", type: "text", required: true }, { key: "records", label: "Records asked for", type: "multiline", required: true },
            { key: "authority", label: "Authority", type: "choice", value: "patient", required: true, options: Object.entries(AUTHORITY).map(([value, label]) => ({ value, label })) },
            { key: "authorityRef", label: "Court order or letter number, or where the signed consent is kept", type: "text", help: "Needed for written consent and legal orders." },
          ],
        }],
        sections: [{
          note: more(list), empty: "No requests.",
          rows: shown(list).map((r: ReleaseRow): Row => ({
            title: `${r.release_no} · ${r.patient_name}`,
            detail: join(r.mr_no, `${r.requester_name} (${r.requester_type}${r.relation ? `, ${r.relation}` : ""})`, `ID ${r.requester_id_no ?? "—"}`, r.purpose, `Asked for: ${r.records_requested}`, AUTHORITY[r.authority], r.authority_ref, r.decision_note && `Note: ${r.decision_note}`, r.status === "released" ? `Released: ${r.records_released} (${r.copies} copies)` : null),
            pill: STATUS[r.status],
            actions: [
              ...(r.status === "requested" ? [
                { label: "Approve", icon: "check" as const, op: "decide", args: { id: r.id, approve: true }, fields: [{ key: "note", label: "Decision note", type: "text" }] as Field[] },
                { label: "Refuse", icon: "delete" as const, danger: true, op: "decide", args: { id: r.id, approve: false }, fields: [{ key: "note", label: "Reason", type: "text", required: true }] as Field[] },
              ] : []),
              ...(r.status === "approved" ? [{
                label: "Record release", icon: "check" as const, op: "release", args: { id: r.id },
                fields: [{ key: "released", label: "Released", type: "multiline", value: r.records_requested, required: true }, { key: "copies", label: "Copies", type: "number", value: "1" }, { key: "idChecked", label: "I checked the ID of the person collecting the copies", type: "switch", value: false }] as Field[],
              }] : []),
            ],
          })),
        }],
      };
    }
    const from = params.from || addDays(localDate(), -30), to = params.to || localDate(), onlyGaps = params.gaps !== "no";
    const data = await recordCompleteness({ from, to });
    const list = data.rows.filter((r) => !onlyGaps || r.missing.length);
    return {
      title: "Medical Records",
      filters: [...filters, { key: "from", label: "Discharged from", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to }, { key: "gaps", label: "Show", type: "choice", value: onlyGaps ? "yes" : "no", options: [{ value: "yes", label: "Only records with gaps" }, { value: "no", label: "All records" }] }],
      sections: [
        { note: "Worked out from the signed forms of each discharged admission. A draft counts as missing until it is signed.", figures: [{ label: "Complete", value: data.completePct == null ? "—" : `${data.completePct}%`, strong: true }, { label: "Discharged records", value: String(data.rows.length) }] },
        { title: "By item", rows: data.byItem.filter((i) => i.applicable).map((i): Row => ({ title: i.label, detail: `${i.complete} of ${i.applicable}`, amount: `${i.pct}%`, pill: (i.pct ?? 0) >= 90 ? { text: "Good", tone: "good" } : { text: "Gaps", tone: "bad" } })), empty: "No admissions discharged in this period." },
        { title: "Records", note: more(list), empty: data.rows.length ? "Every record in this period is complete." : undefined, rows: shown(list).map((r): Row => ({ title: r.patient_name, detail: join(r.mr_no, r.episode_no, r.department, r.discharge_date && `Discharged ${dmy(r.discharge_date)}`, r.missing.length ? `Missing: ${r.missing.join(" · ")}` : null), pill: r.missing.length ? { text: `${r.missing.length} missing`, tone: "bad" } : { text: "Complete", tone: "good" }, open: { page: "/hospital/episodes/view", params: { id: r.episode_id } } })) },
      ],
    };
  },
  ops: {
    request: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const r = await requestRelease({ patientId: str(v.patient), requesterName: str(v.name), requesterType: str(v.type), relation: strOrNull(v.relation), requesterIdNo: strOrNull(v.idNo), purpose: str(v.purpose), recordsRequested: str(v.records), authority: str(v.authority) as RecordRelease["authority"], authorityRef: strOrNull(v.authorityRef) });
        return { message: `${r.release_no} recorded.` };
      },
    },
    decide: { async run(_s, a, v) { await decideRelease(str(a.id), a.approve === true, str(v.note)); return { message: a.approve === true ? "Approved." : "Refused." }; } },
    release: { async run(_s, a, v) { await recordRelease(str(a.id), { recordsReleased: str(v.released), copies: Number(v.copies) || 1, idChecked: v.idChecked === true }); return { message: "Release recorded." }; } },
  },
};

export const hospitalRecordsPages = { "/hospital/records": records };
