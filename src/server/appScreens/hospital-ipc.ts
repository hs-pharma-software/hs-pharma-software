/** Infection control as the Android app's own screens: hand-hygiene audits and
 * the IPC registers. The website's own functions (lib/repo/handHygiene.ts and
 * medicalRecord.ts) do every check and save. */
import {
  HH_ACTIONS, MOMENTS, PROFESSIONS, addHhObservation, clinicianConfirmations, closeHhSession, hhCompliance, hhSessionsRepo, listHhObservations, listHhSessions, startHhSession, voidHhObservation,
  type Compliance,
} from "../../lib/repo/handHygiene.ts";
import { hospitalDepartmentsRepo, hospitalPatientsRepo } from "../../lib/repo/hospital.ts";
import { amendForm, currentActor, finalizeForm, formRecordsRepo, listRegister, roleAllowed, saveForm, voidForm } from "../../lib/repo/medicalRecord.ts";
import { IPC_REGISTERS } from "../../config/forms/ipc.ts";
import type { FormDef, FormField } from "../../config/forms/types.ts";
import type { FormRecord, HhObservation } from "../../lib/types-hospital.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, shown, str, strOrNull, type Field, type Page, type Row, type Tone, type Values } from "./types";

const pct = (c: Compliance) => (c.rate == null ? "—" : `${c.rate}%`);
const monthStart = () => `${localDate().slice(0, 8)}01`;

const hand: Page<S> = {
  menu: "/hospital/ipc",
  async view(_s, params) {
    if (params.session) {
      const session = await hhSessionsRepo.get(params.session);
      if (!session) throw new Error("Audit session not found.");
      const obs = await listHhObservations(session.id);
      const live = obs.filter((o) => !o.voided_at);
      const performed = live.filter((o) => o.action !== "missed").length;
      const open = session.status === "open";
      return {
        title: `Audit · ${session.area}`,
        actions: open ? [
          {
            label: "Record an opportunity", icon: "add", op: "observe", args: { id: session.id },
            fields: [
              { key: "profession", label: "Profession", type: "choice", value: PROFESSIONS[0], required: true, options: PROFESSIONS.map((p) => ({ value: p, label: p })) },
              { key: "moment", label: "Moment", type: "choice", value: "1", required: true, options: Object.entries(MOMENTS).map(([k, v]) => ({ value: k, label: `${k}. ${v}` })) },
              { key: "action", label: "What was done", type: "choice", value: "handrub", required: true, options: (Object.keys(HH_ACTIONS) as HhObservation["action"][]).map((a) => ({ value: a, label: HH_ACTIONS[a] })) },
              { key: "gloves", label: "Gloves worn instead of hand hygiene", type: "switch", value: false },
            ],
          },
          { label: "Close session", icon: "check", op: "close", args: { id: session.id }, confirm: "Close this session? No more opportunities can be added." },
        ] : [],
        sections: [
          { figures: [{ label: "Opportunities", value: String(live.length) }, { label: "Performed", value: String(performed) }, { label: "Compliance", value: live.length ? `${Math.round((performed / live.length) * 1000) / 10}%` : "—", strong: true }] },
          {
            title: `${dmy(session.session_date)} · ${session.observer_name} · ${open ? "Open" : "Closed"}`, empty: "No opportunities recorded yet.",
            rows: obs.slice().reverse().map((o): Row => ({
              title: `${o.profession} · moment ${o.moment}`, detail: join(MOMENTS[o.moment], o.observed_at.slice(11, 16), o.gloves_misuse ? "Gloves instead" : null, o.voided_at && `Void: ${o.void_reason ?? ""}`),
              pill: o.voided_at ? { text: "Void", tone: "muted" } : { text: HH_ACTIONS[o.action], tone: o.action === "missed" ? "bad" : "good" },
              actions: !o.voided_at && open ? [{ label: "Void", icon: "delete", danger: true, op: "voidObs", args: { id: o.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] }] : [],
            })),
          },
        ],
      };
    }
    const from = params.from || monthStart(), to = params.to || localDate();
    const [sessions, summary, self, departments] = await Promise.all([listHhSessions({ from, to }), hhCompliance({ from, to }), clinicianConfirmations({ from, to }), hospitalDepartmentsRepo.list({ orderBy: "name ASC" })]);
    const compRows = (list: [string, Compliance][]): Row[] => list.map(([label, c]) => ({ title: label, amount: pct(c), detail: `${c.performed} of ${c.opportunities}` }));
    return {
      title: "Hand Hygiene",
      filters: [{ key: "from", label: "From", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to }],
      actions: [{
        label: "New audit session", icon: "add", op: "start",
        fields: [
          { key: "area", label: "Ward / area observed", type: "text", required: true },
          { key: "department", label: "Department", type: "choice", value: "", options: [{ value: "", label: "—" }, ...departments.filter((d) => d.is_active).map((d) => ({ value: d.name, label: d.name }))] },
        ],
      }],
      sections: [
        { title: "Observed compliance", note: "From auditors' observations only.", figures: [{ label: "Compliance", value: pct(summary.overall), strong: true }, { label: "Performed", value: String(summary.overall.performed) }, { label: "Opportunities", value: String(summary.overall.opportunities) }] },
        { title: "By area", empty: "No observations.", rows: compRows(summary.byArea.map((x) => [x.area, x])) },
        { title: "By profession", empty: "No observations.", rows: compRows(summary.byProfession.map((x) => [x.profession, x])) },
        { title: "By moment", empty: "No observations.", rows: compRows(summary.byMoment.map((x) => [`${x.moment}. ${MOMENTS[x.moment]}`, x])) },
        { title: "Clinicians' own confirmations", note: "A self-confirmation, not an observation: not counted above.", figures: [{ label: "Confirmed done", value: String(self.completed) }, { label: "Recorded as not done", value: String(self.notCompleted) }, { label: "Not applicable / pending", value: String(self.other) }] },
        {
          title: "Audit sessions", note: more(sessions), empty: "No audit sessions in this period.",
          rows: shown(sessions).map((x): Row => ({
            title: `${dmy(x.session_date)} · ${x.area}`, detail: join(x.department, x.observer_name, `${x.opportunities} opportunities`, x.opportunities ? `${Math.round((x.performed / x.opportunities) * 1000) / 10}%` : null),
            pill: x.status === "open" ? { text: "Open", tone: "warn" } : { text: "Closed", tone: "muted" }, open: { page: "/hospital/ipc", params: { session: x.id } },
          })),
        },
      ],
    };
  },
  ops: {
    start: { once: ONCE_AUDIT, async run(_s, _a, v) { const x = await startHhSession({ area: str(v.area), department: strOrNull(v.department) }); return { message: "Session started.", open: { page: "/hospital/ipc", params: { session: x.id } } }; } },
    observe: { once: ONCE_AUDIT, async run(_s, a, v) { await addHhObservation(str(a.id), { profession: str(v.profession), moment: Number(v.moment), action: str(v.action) as HhObservation["action"], glovesMisuse: v.gloves === true }); return { message: "Recorded." }; } },
    voidObs: { async run(_s, a, v) { await voidHhObservation(str(a.id), str(v.reason)); return { message: "Voided." }; } },
    close: { async run(_s, a) { await closeHhSession(str(a.id)); return { message: "Session closed." }; } },
  },
};

// ── IPC registers ────────────────────────────────────────────────────────

const STATUS: Record<string, { text: string; tone: Tone }> = {
  draft: { text: "Draft", tone: "warn" }, final: { text: "Signed", tone: "good" }, amended: { text: "Corrected", tone: "good" }, voided: { text: "Void", tone: "muted" },
};

function formFields(def: FormDef, data: Record<string, string>): Field[] {
  const out: Field[] = [];
  for (const f of def.fields as FormField[]) {
    if (f.type === "heading") continue;
    const value = data[f.key] ?? "";
    const base = { key: f.key, label: f.unit ? `${f.label} (${f.unit})` : f.label, help: f.showIf ? `Only when "${f.showIf.field}" is ${f.showIf.equals}.` : f.help, required: f.required && !f.showIf };
    if (f.type === "textarea") out.push({ ...base, type: "multiline", value });
    else if (f.type === "number") out.push({ ...base, type: "number", value });
    else if (f.type === "date") out.push({ ...base, type: "date", value });
    else if (f.type === "datetime") out.push({ ...base, type: "text", value, help: "Date and time, like 2026-12-09T14:30." });
    else if (f.type === "select") out.push({ ...base, type: "choice", value, options: [{ value: "", label: "—" }, ...(f.options ?? []).map((o) => ({ value: o, label: o }))] });
    else if (f.type === "yesno") out.push({ ...base, type: "choice", value, options: [{ value: "", label: "—" }, { value: "Yes", label: "Yes" }, { value: "No", label: "No" }] });
    else out.push({ ...base, type: "text", value });
  }
  return out;
}
const dataOf = (def: FormDef, v: Values): Record<string, string> => {
  const d: Record<string, string> = {};
  for (const f of def.fields) if (f.type !== "heading" && v[f.key] != null) d[f.key] = String(v[f.key]).trim();
  return d;
};
const defOf = (key: string): FormDef => IPC_REGISTERS.find((d) => d.key === key) ?? IPC_REGISTERS[0];

const registers: Page<S> = {
  menu: "/hospital/ipc/registers",
  async view(_s, params) {
    const def = defOf(params.tab || IPC_REGISTERS[0].key);
    const actor = await currentActor();
    const canCreate = roleAllowed(def.createRoles, actor), canSign = roleAllowed(def.finalizeRoles, actor);
    const filters: Field[] = [{ key: "tab", label: "Register", type: "choice", value: def.key, options: IPC_REGISTERS.map((d) => ({ value: d.key, label: d.title })) }];
    let list: FormRecord[] = [];
    let blocked: string | null = null;
    try { list = await listRegister(def.key); } catch (e) { blocked = e instanceof Error ? e.message : String(e); }
    const newFields = formFields(def, {});
    if (def.key === "hai_case") newFields.unshift({ key: "mr", label: "Patient MR number (optional)", type: "text" });
    return {
      title: "IPC Registers", filters,
      actions: canCreate && !blocked ? [{ label: `New ${def.title}`, icon: "add", op: "create", args: { tab: def.key }, fields: newFields }] : [],
      sections: [{
        title: def.title, note: blocked ?? more(list), empty: "No entries yet.",
        rows: shown(list).map((r): Row => {
          const data = JSON.parse(r.data) as Record<string, string>;
          const draft = r.status === "draft";
          return {
            title: r.summary ?? "—", detail: join(dmy(r.created_at.slice(0, 10)), r.created_by_name), pill: STATUS[r.status],
            actions: [
              ...(draft && canCreate ? [{ label: "Edit", icon: "edit" as const, op: "edit", args: { id: r.id, tab: def.key }, fields: formFields(def, data) }] : []),
              ...(draft && canSign ? [{ label: "Sign", icon: "check" as const, op: "sign", args: { id: r.id }, confirm: "Sign this entry? Every required field must be filled." }] : []),
              ...(!draft && r.status !== "voided" ? [{ label: "Correct", icon: "edit" as const, op: "amend", args: { id: r.id, tab: def.key }, fields: [...formFields(def, data), { key: "reason", label: "Reason for the correction", type: "text", required: true } as Field] }] : []),
              ...(r.status !== "voided" ? [{ label: "Void", icon: "delete" as const, danger: true, op: "void", args: { id: r.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] as Field[] }] : []),
            ],
          };
        }),
      }],
    };
  },
  ops: {
    create: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        const def = defOf(str(a.tab));
        let patientId: string | null = null;
        if (def.key === "hai_case" && str(v.mr)) {
          const p = (await hospitalPatientsRepo.list({ where: "mr_no = ?", params: [str(v.mr)] }))[0];
          if (!p) throw new Error(`No patient with MR number ${str(v.mr)}.`);
          patientId = p.id;
        }
        await saveForm({ formKey: def.key, patientId, data: dataOf(def, v) });
        return { message: "Saved as a draft." };
      },
    },
    edit: { async run(_s, a, v) { const def = defOf(str(a.tab)); const rec = await hospitalRecord(str(a.id)); await saveForm({ formKey: def.key, patientId: rec.patient_id, recordId: rec.id, data: dataOf(def, v) }); return { message: "Saved." }; } },
    sign: { async run(_s, a) { await finalizeForm(str(a.id)); return { message: "Signed." }; } },
    amend: { async run(_s, a, v) { const def = defOf(str(a.tab)); await amendForm(str(a.id), dataOf(def, v), str(v.reason)); return { message: "Corrected." }; } },
    void: { async run(_s, a, v) { await voidForm(str(a.id), str(v.reason)); return { message: "Voided." }; } },
  },
};

async function hospitalRecord(id: string): Promise<FormRecord> {
  const rec = await formRecordsRepo.get(id);
  if (!rec) throw new Error("Entry not found.");
  return rec;
}

export const hospitalIpcPages = { "/hospital/ipc": hand, "/hospital/ipc/registers": registers };
