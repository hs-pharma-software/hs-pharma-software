/** A hospital's staff files and duty roster as the Android app's own screens:
 * what each person's file is missing (training, registration, appraisal), their
 * training and credentials, and who is on duty each day. The website's own
 * functions (lib/repo/hrRecords.ts) do every check and save, including who may.
 * Appraisals are written on the website. */
import {
  listCredentials, listTraining, recordCredential, recordTraining, rosterCoverage, rosterRange, setRosterShift, staffHrStatus, verifyCredential, hospitalStaffList, type StaffHrStatus,
} from "../../lib/repo/hrRecords.ts";
import { CREDENTIAL_KINDS, ROSTER_SHIFTS, TRAINING_KINDS, VERIFICATION_METHODS, type RosterShift } from "../../config/facility.ts";
import { designation } from "../../config/hospitalStaff.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, numOrNull, shown, str, strOrNull, type Page, type Row } from "./types";

const staffLine = (x: StaffHrStatus["staff"]) => join(x.employee_id, designation(x.staff_category)?.label ?? x.designation, x.department);

const staffRecords: Page<S> = {
  menu: "/hospital/hr",
  async view(_s, params) {
    if (params.staff) {
      const [all, training, creds] = await Promise.all([staffHrStatus(), listTraining(params.staff), listCredentials(params.staff)]);
      const r = all.find((x) => x.staff.id === params.staff);
      if (!r) throw new Error("Staff member not found.");
      return {
        title: r.staff.name,
        actions: [
          {
            label: "Record training", icon: "add", op: "training", args: { id: r.staff.id },
            fields: [
              { key: "kind", label: "Training", type: "choice", required: true, options: TRAINING_KINDS.map((k) => ({ value: k.key, label: k.label })) }, { key: "title", label: "Title (for CME or other)", type: "text" },
              { key: "on", label: "Completed on", type: "date", value: localDate(), required: true }, { key: "until", label: "Valid until", type: "date", help: "Left empty, the usual validity is used." },
              { key: "hours", label: "Hours", type: "number" }, { key: "provider", label: "Given by", type: "text" }, { key: "certificate", label: "Certificate ref", type: "text" },
            ],
          },
          {
            label: "Record credential", icon: "add", op: "credential", args: { id: r.staff.id },
            fields: [
              { key: "kind", label: "Credential", type: "choice", required: true, options: CREDENTIAL_KINDS.map((k) => ({ value: k, label: k })) }, { key: "number", label: "Number", type: "text", help: "Needed for a professional registration." },
              { key: "issuedBy", label: "Issued by", type: "text" }, { key: "until", label: "Valid until", type: "date" }, { key: "notes", label: "Notes", type: "text" },
            ],
          },
        ],
        sections: [
          { figures: [{ label: "Staff", value: staffLine(r.staff) }, { label: "Last appraisal", value: r.lastAppraisal ? dmy(r.lastAppraisal) : "None", strong: r.appraisalDue }, { label: "Registration", value: r.registrationVerified === null ? "Not needed" : r.registrationVerified ? "Verified" : "Not verified", strong: r.registrationVerified === false }].filter((f) => f.value) },
          ...(r.missingTraining.length || r.expiredTraining.length ? [{ title: "Training needed", rows: [...r.missingTraining.map((m): Row => ({ title: m, pill: { text: "Missing", tone: "bad" } })), ...r.expiredTraining.map((m): Row => ({ title: m, pill: { text: "Expired", tone: "warn" } }))] }] : []),
          { title: "Training", empty: "None recorded.", rows: training.map((t): Row => ({ title: t.title || TRAINING_KINDS.find((k) => k.key === t.kind)?.label || t.kind, detail: join(dmy(t.held_on), t.valid_until && `Valid until ${dmy(t.valid_until)}`, t.hours && `${t.hours} h`, t.provider), pill: t.valid_until && t.valid_until < localDate() ? { text: "Expired", tone: "warn" } : undefined })) },
          {
            title: "Credentials", empty: "None recorded.",
            rows: creds.map((c): Row => ({
              title: c.kind, detail: join(c.number, c.issued_by, c.valid_until && `Valid until ${dmy(c.valid_until)}`, c.verified_on && `Verified ${dmy(c.verified_on)}: ${c.verification_method} (${c.verified_by_name})`),
              pill: c.verified_on ? { text: "Verified", tone: "good" } : { text: "Not verified", tone: "warn" },
              actions: c.verified_on ? [] : [{ label: "Verify", icon: "check", op: "verify", args: { id: c.id }, fields: [{ key: "method", label: "How it was checked", type: "choice", required: true, options: VERIFICATION_METHODS.map((m) => ({ value: m, label: m })) }, { key: "notes", label: "Notes", type: "text" }] }],
            })),
          },
        ],
      };
    }
    const t = (params.q ?? "").toLowerCase();
    const all = await staffHrStatus();
    const list = all.filter((r) => !t || `${r.staff.name} ${r.staff.employee_id ?? ""} ${r.staff.department ?? ""}`.toLowerCase().includes(t));
    const complete = all.filter((r) => !r.missingTraining.length && !r.expiredTraining.length && r.registrationVerified !== false && !r.appraisalDue).length;
    return {
      title: "Staff Records", search: "Name, employee id or department", refresh: 300,
      sections: [
        { figures: [{ label: "Staff files complete", value: `${complete} of ${all.length}`, strong: true }] },
        {
          note: more(list), empty: "No hospital staff.",
          rows: shown(list).map((r): Row => {
            const gaps = [r.missingTraining.length && `${r.missingTraining.length} training missing`, r.expiredTraining.length && `${r.expiredTraining.length} expired`, r.registrationVerified === false && "registration not verified", r.appraisalDue && "appraisal due"].filter(Boolean);
            return { title: r.staff.name, detail: join(staffLine(r.staff), gaps.length ? gaps.join(" · ") : "File complete"), pill: gaps.length ? { text: `${gaps.length} to do`, tone: "warn" } : { text: "Complete", tone: "good" }, open: { page: "/hospital/hr", params: { staff: r.staff.id } } };
          }),
        },
      ],
    };
  },
  ops: {
    training: {
      once: ONCE_AUDIT,
      async run(_s, a, v) { await recordTraining(str(a.id), { kind: str(v.kind), title: strOrNull(v.title), heldOn: str(v.on), validUntil: strOrNull(v.until), hours: numOrNull(v.hours), provider: strOrNull(v.provider), certificateRef: strOrNull(v.certificate) }); return { message: "Training recorded." }; },
    },
    credential: {
      once: ONCE_AUDIT,
      async run(_s, a, v) { await recordCredential(str(a.id), { kind: str(v.kind), number: strOrNull(v.number), issuedBy: strOrNull(v.issuedBy), validUntil: strOrNull(v.until), notes: strOrNull(v.notes) }); return { message: "Credential recorded." }; },
    },
    verify: { async run(_s, a, v) { await verifyCredential(str(a.id), { method: str(v.method), notes: strOrNull(v.notes) }); return { message: "Verified." }; } },
  },
};

const roster: Page<S> = {
  menu: "/hospital/hr/roster",
  async view(_s, params) {
    const day = params.day || localDate();
    const t = (params.q ?? "").toLowerCase();
    const [staff, entries, cover] = await Promise.all([hospitalStaffList(), rosterRange(day, day), rosterCoverage(day)]);
    const list = staff.filter((x) => !t || `${x.name} ${x.department ?? ""}`.toLowerCase().includes(t));
    const shiftOptions = [{ value: "", label: "No shift (clear)" }, ...Object.entries(ROSTER_SHIFTS).map(([value, label]) => ({ value, label }))];
    return {
      title: "Duty Roster", search: "Name or department", refresh: 300,
      filters: [{ key: "day", label: "Day", type: "date", value: day }],
      sections: [
        { title: "On duty", empty: "Nobody rostered on this day.", rows: cover.map((c): Row => ({ title: c.department, detail: ROSTER_SHIFTS[c.shift as RosterShift] ?? c.shift, amount: String(c.n) })) },
        {
          title: "Staff", note: more(list), empty: "No staff.",
          rows: shown(list).map((x): Row => {
            const e = entries.find((r) => r.staff_id === x.id);
            return {
              title: x.name, detail: join(designation(x.staff_category)?.label ?? x.designation, x.department, e && ROSTER_SHIFTS[e.shift as RosterShift]), pill: e ? { text: e.shift, tone: e.shift === "O" || e.shift === "LV" ? "muted" : "info" } : undefined,
              actions: [{ label: "Set shift", icon: "edit", op: "shift", args: { id: x.id, day }, fields: [{ key: "shift", label: "Shift", type: "choice", value: e?.shift ?? "", options: shiftOptions }, { key: "notes", label: "Notes", type: "text", value: e?.notes ?? "" }] }],
            };
          }),
        },
      ],
    };
  },
  ops: { shift: { async run(_s, a, v) { await setRosterShift(str(a.id), str(a.day), str(v.shift) as RosterShift | "", { notes: strOrNull(v.notes) }); return { message: "Saved." }; } } },
};

export const hospitalHrPages = { "/hospital/hr": staffRecords, "/hospital/hr/roster": roster };
