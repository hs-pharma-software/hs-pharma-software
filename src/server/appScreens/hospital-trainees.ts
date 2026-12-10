/** Trainees and interns as the Android app's own screen: who is placed in which
 * department and section, with their supervisor and rotations. The website's own
 * functions (lib/repo/trainees.ts) do every check and save. */
import { hospitalStaffList } from "../../lib/repo/hrRecords.ts";
import { currentPlacement, endTraining, listTrainees, moveTrainee, saveTrainee, traineeCounts, type Trainee } from "../../lib/repo/trainees.ts";
import { PROGRAM_FOR_DEPARTMENT, TRAINEE_PROGRAMS, TRAINEE_STATUS, TRAINING_SECTIONS, type TraineeStatus } from "../../config/trainees.ts";
import { designation } from "../../config/hospitalStaff.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, shown, str, strOrNull, type Field, type Page, type Row, type Tone, type Values } from "./types";

const TONE: Record<TraineeStatus, Tone> = { active: "good", completed: "info", left: "muted" };
const SEP = " › ";
const placeOptions = Object.entries(TRAINING_SECTIONS).flatMap(([d, secs]) => secs.map((s) => ({ value: `${d}${SEP}${s}`, label: `${d}${SEP}${s}` })));
const split = (v: string) => { const [department, ...rest] = v.split(SEP); return { department, section: rest.join(SEP) }; };

async function staffOptions() {
  return (await hospitalStaffList()).map((s) => ({ value: s.id, label: s.name, detail: designation(s.staff_category)?.label ?? s.designation ?? undefined }));
}

const traineeFields = (t: Trainee | null, staff: { value: string; label: string; detail?: string }[]): Field[] => {
  const p = t ? currentPlacement(t) : null;
  return [
    { key: "name", label: "Name", type: "text", value: t?.name ?? "", required: true },
    { key: "gender", label: "Gender", type: "choice", value: t?.gender ?? "", options: [{ value: "", label: "—" }, { value: "Female", label: "Female" }, { value: "Male", label: "Male" }] },
    { key: "cnic", label: "CNIC", type: "text", value: t?.cnic ?? "" }, { key: "mobile", label: "Mobile", type: "phone", value: t?.mobile ?? "" },
    { key: "program", label: "Programme", type: "choice", value: t?.program ?? PROGRAM_FOR_DEPARTMENT.Laboratory, required: true, options: TRAINEE_PROGRAMS.map((x) => ({ value: x, label: x })) },
    { key: "institute", label: "Institute", type: "text", value: t?.institute ?? "", required: true, help: "College or university" }, { key: "roll", label: "Roll no. or registration", type: "text", value: t?.rollNo ?? "" },
    { key: "place", label: "Placed in", type: "choice", value: p ? `${p.department}${SEP}${p.section}` : placeOptions[0].value, required: true, options: placeOptions },
    { key: "supervisor", label: "Supervisor", type: "choice", value: p?.supervisorId ?? "", options: [{ value: "", label: "None" }, ...staff] },
    { key: "start", label: "Training starts", type: "date", value: t?.startDate ?? localDate(), required: true }, { key: "end", label: "Training ends", type: "date", value: t?.endDate ?? "" },
    { key: "notes", label: "Notes", type: "multiline", value: t?.notes ?? "" },
  ];
};
const traineeInput = (v: Values) => ({
  name: str(v.name), gender: strOrNull(v.gender), cnic: strOrNull(v.cnic), mobile: strOrNull(v.mobile), institute: str(v.institute), program: str(v.program), rollNo: strOrNull(v.roll),
  startDate: str(v.start), endDate: strOrNull(v.end), notes: strOrNull(v.notes), ...split(str(v.place)), supervisorId: strOrNull(v.supervisor),
});

const trainees: Page<S> = {
  menu: "/hospital/hr/trainees",
  async view(_s, params) {
    const status = params.status ?? "active", dept = params.dept ?? "", q = (params.q ?? "").toLowerCase();
    const [all, staff] = await Promise.all([listTrainees(), staffOptions()]);
    const list = all.filter((t) => (!status || t.status === status) && (!dept || currentPlacement(t)?.department === dept) && (!q || `${t.name} ${t.institute} ${t.program} ${t.rollNo ?? ""}`.toLowerCase().includes(q)));
    const counts = traineeCounts(all);
    const active = all.filter((t) => t.status === "active").length;
    return {
      title: "Trainees & Interns", search: "Name, institute, programme or roll no.",
      filters: [
        { key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, ...Object.entries(TRAINEE_STATUS).map(([value, label]) => ({ value, label }))] },
        { key: "dept", label: "Department", type: "choice", value: dept, options: [{ value: "", label: "All" }, ...Object.keys(TRAINING_SECTIONS).map((d) => ({ value: d, label: d }))] },
      ],
      actions: [{ label: "Add trainee", icon: "add", op: "add", fields: traineeFields(null, staff) }],
      sections: [
        { figures: [{ label: "In training now", value: String(active), strong: true }, { label: "Completed or left", value: String(all.length - active) }] },
        { title: "Placed in", empty: "No trainee is placed yet.", rows: counts.map((c): Row => ({ title: `${c.department}${SEP}${c.section}`, amount: String(c.n) })) },
        {
          title: "Trainees", note: more(list), empty: all.length ? "No trainee matches." : "No trainees yet.",
          rows: shown(list).map((t): Row => {
            const p = currentPlacement(t);
            return {
              title: t.name,
              detail: join(`${t.program} · ${t.institute}`, t.rollNo, p && `${p.department}${SEP}${p.section}`, p?.supervisorName && `Under ${p.supervisorName}`, `${dmy(t.startDate)}${t.endDate ? ` to ${dmy(t.endDate)}` : ""}`, t.placements.length > 1 ? `${t.placements.length} rotations` : null, t.mobile),
              pill: { text: TRAINEE_STATUS[t.status], tone: TONE[t.status] },
              actions: [
                ...(t.status === "active" ? [
                  { label: "Move to another section", icon: "add" as const, op: "move", args: { id: t.id }, fields: [{ key: "place", label: "Move to", type: "choice", value: "", required: true, options: placeOptions }, { key: "supervisor", label: "Supervisor", type: "choice", value: p?.supervisorId ?? "", options: [{ value: "", label: "None" }, ...staff] }, { key: "from", label: "From", type: "date", value: localDate(), required: true }] as Field[] },
                  { label: "End training", icon: "check" as const, op: "end", args: { id: t.id }, fields: [{ key: "outcome", label: "Outcome", type: "choice", value: "completed", options: [{ value: "completed", label: "Completed" }, { value: "left", label: "Left early" }] }, { key: "on", label: "On", type: "date", value: localDate() }] as Field[] },
                ] : []),
                { label: "Edit", icon: "edit" as const, op: "edit", args: { id: t.id }, fields: traineeFields(t, staff) },
              ],
            };
          }),
        },
      ],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { const t = await saveTrainee(null, traineeInput(v)); return { message: `${t.name} added.` }; } },
    edit: { async run(_s, a, v) { await saveTrainee(str(a.id), traineeInput(v)); return { message: "Saved." }; } },
    move: { async run(_s, a, v) { await moveTrainee(str(a.id), { ...split(str(v.place)), supervisorId: strOrNull(v.supervisor), from: str(v.from) }); return { message: "Moved." }; } },
    end: { async run(_s, a, v) { await endTraining(str(a.id), str(v.outcome) === "left" ? "left" : "completed", str(v.on) || localDate()); return { message: "Saved." }; } },
  },
};

export const hospitalTraineePages = { "/hospital/hr/trainees": trainees };
