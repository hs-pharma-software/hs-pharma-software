/** Radiology set-up and the technologist's examination screen as the Android
 * app's own pages, for a hospital and for a radiology centre: modalities,
 * machines, report templates, the PACS, and the examination of each patient.
 * The website's own functions (lib/repo/radiologyPortal.ts) do every check.
 * Machine API keys are made on the website only. */
import {
  assignMachine, completeExam, deleteMachine, deleteModality, deleteTemplate, dicomIncluded, getExamContext, getPacs, listMachinesWithQueue, listModalities, listTechnologists, listTemplates,
  loadStandardModalities, machineQueue, returnToQueue, saveExamDraft, saveMachine, saveModality, savePacs, saveTemplate, startExam, type MachineStatus, type RadiologyMachine,
} from "../../lib/repo/radiologyPortal.ts";
import { listImagingStudies } from "../../lib/repo/radiology.ts";
import { DICOM_MODALITY_CODES, IMAGE_QUALITY, PATIENT_POSITIONS, PREP_CHECKS, PROTOCOLS, SAFETY_CHECKS, validateExam, type ExamData } from "../../config/radiologyPortal.ts";
import { useAuthStore } from "../../store/authStore.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, numOrNull, pick, str, strOrNull, type Field, type Page, type Row, type Tone, type Values } from "./types";

const list = (xs: readonly string[]) => xs.map((x) => ({ value: x, label: x }));
const blank = [{ value: "", label: "—" }];

// ── Modalities ───────────────────────────────────────────────────────────

const modalityFields = (m: { code: string; name: string; universal_name: string | null; dicom_code: string | null; outsourced: number; is_active: number; notes: string | null } | null): Field[] => [
  { key: "code", label: "Code", type: "text", value: m?.code ?? "", required: true }, { key: "name", label: "Name", type: "text", value: m?.name ?? "", required: true },
  { key: "universal", label: "Universal name", type: "text", value: m?.universal_name ?? "" },
  { key: "dicom", label: "DICOM modality", type: "choice", value: m?.dicom_code ?? "", options: [...blank, ...list(DICOM_MODALITY_CODES)] },
  { key: "outsourced", label: "Outsourced (done by another centre)", type: "switch", value: Boolean(m?.outsourced) }, { key: "active", label: "Active", type: "switch", value: m ? Boolean(m.is_active) : true },
  { key: "notes", label: "Notes", type: "multiline", value: m?.notes ?? "" },
];
const modalityInput = (v: Values) => ({ code: str(v.code).toUpperCase(), name: str(v.name), universal_name: strOrNull(v.universal), dicom_code: strOrNull(v.dicom), outsourced: v.outsourced === true, is_active: v.active !== false, notes: strOrNull(v.notes) });

const modalities: Page<S> = {
  menu: "/hospital/radiology/modalities",
  async view() {
    const all = await listModalities({ includeInactive: true });
    return {
      title: "Modality Setup",
      actions: [{ label: "Add modality", icon: "add", op: "add", fields: modalityFields(null) }, { label: "Load standard list", icon: "add", op: "standard" }],
      sections: [{
        empty: "No modalities yet. Load the standard list (X-Ray, Ultrasound, CT, MRI…) and remove what this hospital does not have.",
        rows: all.map((m): Row => ({
          title: `${m.code} · ${m.name}`, detail: join(`Universal: ${m.universal_name ?? m.name}`, `DICOM ${m.dicom_code ?? "—"}`, m.outsourced ? "Outsourced" : null), pill: m.is_active ? undefined : { text: "Inactive", tone: "muted" },
          actions: [{ label: "Edit", icon: "edit", op: "edit", args: { id: m.id }, fields: modalityFields(m) }, { label: "Delete", icon: "delete", danger: true, op: "delete", args: { id: m.id }, confirm: `Delete ${m.name}?` }],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveModality(null, modalityInput(v)); return { message: "Added." }; } },
    edit: { async run(_s, a, v) { await saveModality(str(a.id), modalityInput(v)); return { message: "Saved." }; } },
    delete: { async run(_s, a) { await deleteModality(str(a.id)); return { message: "Deleted." }; } },
    standard: { once: ONCE_AUDIT, async run() { const n = await loadStandardModalities(); return { message: n ? `${n} modalities added.` : "All standard modalities are already here." }; } },
  },
};

// ── Machines ─────────────────────────────────────────────────────────────

const MACHINE_STATUS: Record<MachineStatus, string> = { active: "Active", maintenance: "In maintenance", retired: "Retired" };
const CONNECTION: Record<string, { text: string; tone: Tone } | undefined> = { online: { text: "Online", tone: "good" }, offline: { text: "Offline", tone: "warn" }, never: undefined };

const machineFields = (m: RadiologyMachine | null, codes: { value: string; label: string }[]): Field[] => [
  { key: "name", label: "Machine name", type: "text", value: m?.name ?? "", required: true }, { key: "code", label: "Machine code", type: "text", value: m?.machine_code ?? "", help: "Left empty, a code is given." },
  { key: "modality", label: "Modality", type: "choice", value: m?.modality_code ?? "", required: true, options: codes },
  { key: "manufacturer", label: "Manufacturer", type: "text", value: m?.manufacturer ?? "" }, { key: "model", label: "Model", type: "text", value: m?.model ?? "" }, { key: "serial", label: "Serial no", type: "text", value: m?.serial_no ?? "" },
  { key: "location", label: "Room or location", type: "text", value: m?.location ?? "" }, { key: "ae", label: "AE Title", type: "text", value: m?.ae_title ?? "", help: "As set on the machine, up to 16 letters or digits." },
  { key: "status", label: "Status", type: "choice", value: m?.status ?? "active", options: pick(MACHINE_STATUS) }, { key: "notes", label: "Notes", type: "multiline", value: m?.notes ?? "" },
];
const machineInput = (v: Values) => ({ name: str(v.name), machine_code: strOrNull(v.code), modality_code: str(v.modality), manufacturer: strOrNull(v.manufacturer), model: strOrNull(v.model), serial_no: strOrNull(v.serial), location: strOrNull(v.location), ae_title: strOrNull(v.ae), status: str(v.status) as MachineStatus, notes: strOrNull(v.notes) });

const machines: Page<S> = {
  menu: "/hospital/radiology/machines",
  async view() {
    const [all, mods, techs] = await Promise.all([listMachinesWithQueue(), listModalities({ includeInactive: true }), listTechnologists()]);
    const codes = mods.map((m) => ({ value: m.code, label: `${m.code} · ${m.name}` }));
    return {
      title: "Machines", actions: [{ label: "Add machine", icon: "add", op: "add", fields: machineFields(null, codes) }],
      sections: [{
        note: "Machine keys for a connected scanner are made on the website.", empty: "No machines yet. Add the modalities first.",
        rows: all.map((m): Row => ({
          title: `${m.machine_code} · ${m.name}`, detail: join(m.modality_code, m.location, m.manufacturer, m.model, m.ae_title && `AE ${m.ae_title}`, m.assigned_user_name && `Technologist ${m.assigned_user_name}`, m.status === "active" ? `${m.queue} waiting` : null),
          pill: m.status !== "active" ? { text: MACHINE_STATUS[m.status], tone: "warn" } : CONNECTION[m.connection],
          actions: [
            { label: "Edit", icon: "edit", op: "edit", args: { id: m.id }, fields: machineFields(m, codes) },
            { label: "Assign technologist", icon: "add", op: "assign", args: { id: m.id }, fields: [{ key: "user", label: "Technologist", type: "choice", value: m.assigned_user_id ?? "", options: [{ value: "", label: "Nobody" }, ...techs.map((t) => ({ value: t.user_id, label: t.name }))] }] },
            { label: "Delete", icon: "delete", danger: true, op: "delete", args: { id: m.id }, confirm: `Delete ${m.name}?` },
          ],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveMachine(null, machineInput(v)); return { message: "Added." }; } },
    edit: { async run(_s, a, v) { await saveMachine(str(a.id), machineInput(v)); return { message: "Saved." }; } },
    assign: { async run(_s, a, v) { await assignMachine(str(a.id), strOrNull(v.user)); return { message: "Saved." }; } },
    delete: { async run(_s, a) { await deleteMachine(str(a.id)); return { message: "Deleted." }; } },
  },
};

// ── Report templates ─────────────────────────────────────────────────────

const templates: Page<S> = {
  menu: "/hospital/radiology/templates",
  async view() {
    const [all, mods, studies] = await Promise.all([listTemplates({ includeInactive: true }), listModalities({ includeInactive: true }), listImagingStudies()]);
    const fields = (t: (typeof all)[number] | null): Field[] => [
      { key: "name", label: "Template name", type: "text", value: t?.name ?? "", required: true },
      { key: "modality", label: "Modality", type: "choice", value: t?.modality_code ?? "", options: [{ value: "", label: "Any" }, ...mods.map((m) => ({ value: m.code, label: m.name }))] },
      { key: "study", label: "Study", type: "choice", value: t?.service_id ?? "", options: [{ value: "", label: "Any" }, ...studies.map((x) => ({ value: x.id, label: x.name }))] },
      { key: "findings", label: "Findings", type: "multiline", value: t?.findings ?? "" }, { key: "impression", label: "Impression", type: "multiline", value: t?.impression ?? "" },
      { key: "active", label: "Active", type: "switch", value: t ? Boolean(t.is_active) : true },
    ];
    return {
      title: "Report Templates", actions: [{ label: "Add template", icon: "add", op: "add", fields: fields(null) }],
      sections: [{
        empty: "No templates yet.",
        rows: all.map((t): Row => ({
          title: t.name, detail: join(t.modality_code, studies.find((x) => x.id === t.service_id)?.name, (t.impression ?? t.findings ?? "").slice(0, 100)), pill: t.is_active ? undefined : { text: "Inactive", tone: "muted" },
          actions: [{ label: "Edit", icon: "edit", op: "edit", args: { id: t.id }, fields: fields(t) }, { label: "Delete", icon: "delete", danger: true, op: "delete", args: { id: t.id }, confirm: `Delete ${t.name}?` }],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveTemplate(null, templateInput(v)); return { message: "Added." }; } },
    edit: { async run(_s, a, v) { await saveTemplate(str(a.id), templateInput(v)); return { message: "Saved." }; } },
    delete: { async run(_s, a) { await deleteTemplate(str(a.id)); return { message: "Deleted." }; } },
  },
};
const templateInput = (v: Values) => ({ name: str(v.name), modality_code: strOrNull(v.modality), service_id: strOrNull(v.study), findings: strOrNull(v.findings), impression: strOrNull(v.impression), is_active: v.active !== false });

// ── PACS ─────────────────────────────────────────────────────────────────

const pacs: Page<S> = {
  menu: "/hospital/radiology/pacs",
  async view() {
    const [p, included] = await Promise.all([getPacs(), dicomIncluded()]);
    if (!included) return { title: "PACS", sections: [{ note: "Connecting a PACS is not part of this plan. Ask your administrator to switch it on." }] };
    return {
      title: "PACS",
      actions: [{
        label: p ? "Edit PACS" : "Set up PACS", icon: "edit", op: "save",
        fields: [
          { key: "name", label: "Name", type: "text", value: p?.name ?? "Orthanc PACS" }, { key: "orthanc", label: "Orthanc address", type: "text", value: p?.orthanc_url ?? "", help: "Starts with http:// or https://" },
          { key: "viewer", label: "Viewer address", type: "text", value: p?.viewer_url ?? "", help: "Needs {StudyInstanceUID} or {AccessionNumber} where the study goes." },
          { key: "ae", label: "AE Title", type: "text", value: p?.ae_title ?? "" }, { key: "host", label: "DICOM host", type: "text", value: p?.dicom_host ?? "" }, { key: "port", label: "DICOM port", type: "number", value: p?.dicom_port ?? "" },
          { key: "notes", label: "Notes", type: "multiline", value: p?.notes ?? "" },
        ],
      }],
      sections: [{ empty: "No PACS set up yet.", rows: p ? [{ title: p.name, detail: join(p.orthanc_url, p.viewer_url && "Viewer set", p.ae_title && `AE ${p.ae_title}`, p.dicom_host && `${p.dicom_host}:${p.dicom_port ?? ""}`) }] : [] }],
    };
  },
  ops: {
    save: { async run(_s, _a, v) { await savePacs({ name: str(v.name), orthanc_url: strOrNull(v.orthanc), viewer_url: strOrNull(v.viewer), ae_title: strOrNull(v.ae), dicom_host: strOrNull(v.host), dicom_port: numOrNull(v.port), notes: strOrNull(v.notes) }); return { message: "Saved." }; } },
  },
};

// ── Technologist examination ─────────────────────────────────────────────

const yes = (v: Values, k: string) => v[k] === true;
const flags = (list: readonly { key: string; label: string }[], saved: Record<string, boolean>, prefix: string): Field[] => list.map((c) => ({ key: `${prefix}_${c.key}`, label: c.label, type: "switch" as const, value: Boolean(saved[c.key]) }));

function examFields(e: ExamData, modality: string): Field[] {
  return [
    { key: "history", label: "Clinical history", type: "multiline", value: e.clinical.history }, { key: "indication", label: "Indication", type: "text", value: e.clinical.indication },
    { key: "lmp", label: "LMP", type: "text", value: e.clinical.lmp }, { key: "previous", label: "Previous imaging", type: "text", value: e.clinical.previousImaging },
    ...flags(SAFETY_CHECKS, e.safety.checks, "c"), ...flags(PREP_CHECKS.map((p) => ({ key: p.key, label: p.required ? `${p.label} (required)` : p.label })), e.safety.prep, "p"),
    { key: "safetyNotes", label: "Other safety notes", type: "text", value: e.safety.otherNotes },
    { key: "protocol", label: "Protocol", type: "choice", value: e.protocol.name, options: [...blank, ...list(PROTOCOLS[modality] ?? [])] },
    { key: "kvp", label: "kVp", type: "text", value: e.protocol.kvp }, { key: "mas", label: "mAs", type: "text", value: e.protocol.mas }, { key: "slice", label: "Slice thickness", type: "text", value: e.protocol.sliceThickness }, { key: "fov", label: "FOV", type: "text", value: e.protocol.fov },
    { key: "contrast", label: "Contrast given", type: "switch", value: e.protocol.contrast }, { key: "agent", label: "Contrast agent", type: "text", value: e.protocol.contrastAgent }, { key: "volume", label: "Contrast volume", type: "text", value: e.protocol.contrastVolume }, { key: "dose", label: "Dose", type: "text", value: e.protocol.dose },
    { key: "position", label: "Patient position", type: "choice", value: e.acquisition.position, options: [...blank, ...list(PATIENT_POSITIONS)] }, { key: "quality", label: "Image quality", type: "choice", value: e.acquisition.quality, options: [...blank, ...list(IMAGE_QUALITY)] },
    { key: "series", label: "Series", type: "text", value: e.acquisition.series }, { key: "images", label: "Images per series", type: "text", value: e.acquisition.imagesPerSeries },
    { key: "breath", label: "Breath hold", type: "text", value: e.acquisition.breathHold }, { key: "markers", label: "Markers", type: "text", value: e.acquisition.markers },
    { key: "techNotes", label: "Technique notes", type: "multiline", value: e.acquisition.techNotes }, { key: "qualityNotes", label: "Quality comments", type: "text", value: e.acquisition.qualityComments },
  ];
}
function examFrom(v: Values): ExamData {
  const checks: Record<string, boolean> = {}, prep: Record<string, boolean> = {};
  for (const c of SAFETY_CHECKS) checks[c.key] = yes(v, `c_${c.key}`);
  for (const p of PREP_CHECKS) prep[p.key] = yes(v, `p_${p.key}`);
  return {
    clinical: { history: str(v.history), indication: str(v.indication), lmp: str(v.lmp), previousImaging: str(v.previous) },
    safety: { checks, prep, otherNotes: str(v.safetyNotes) },
    protocol: { name: str(v.protocol), kvp: str(v.kvp), mas: str(v.mas), sliceThickness: str(v.slice), fov: str(v.fov), contrast: yes(v, "contrast"), contrastAgent: str(v.agent), contrastVolume: str(v.volume), dose: str(v.dose) },
    acquisition: { position: str(v.position), quality: str(v.quality), series: str(v.series), imagesPerSeries: str(v.images), breathHold: str(v.breath), markers: str(v.markers), techNotes: str(v.techNotes), qualityComments: str(v.qualityNotes) },
  };
}

const technologist: Page<S> = {
  menu: "/hospital/radiology/technologist",
  async view(_s, params) {
    if (params.order) {
      const c = await getExamContext(params.order);
      const o = c.order;
      const running = o.status === "in_progress";
      const modality = o.modality_code ?? o.modality ?? "";
      const check = validateExam(c.exam, { gender: c.patient?.gender, ageYears: c.patient?.age_years });
      return {
        title: `${o.patient_name} · ${o.modality}`,
        actions: [
          ...(o.status === "pending" && params.machine ? [{ label: "Call patient and start", icon: "check" as const, op: "start", args: { id: o.id, machine: params.machine } }] : []),
          ...(running ? [
            { label: "Record the examination", icon: "edit" as const, op: "complete", args: { id: o.id }, fields: [...examFields(c.exam, modality), { key: "confirm", label: "Confirm any warnings and complete", type: "switch" as const, value: false, help: "Switch on only after you have read the warnings." }] },
            { label: "Save draft", icon: "edit" as const, op: "draft", args: { id: o.id }, fields: examFields(c.exam, modality) },
            { label: "Back to queue", icon: "delete" as const, op: "back", args: { id: o.id }, confirm: "Send the patient back to the waiting queue?" },
          ] : []),
        ],
        sections: [
          { title: "Patient", rows: [{ title: o.patient_name, detail: join(o.mr_no, o.gender, o.age_years != null ? `${o.age_years} years` : null, o.phone) }, { title: o.modality, detail: join(o.order_no, o.body_part, o.priority !== "routine" ? o.priority.toUpperCase() : null, o.clinical_history && `History: ${o.clinical_history}`) }] },
          { title: "Checks", rows: running ? [...check.errors.map((e): Row => ({ title: e, pill: { text: "Needed", tone: "bad" } })), ...check.warnings.map((w): Row => ({ title: w, pill: { text: "Warning", tone: "warn" } }))] : [], empty: running ? "Nothing stops the examination from being completed." : "Start the examination to record it." },
          { title: "Earlier studies", empty: "None.", rows: c.previous.map((p): Row => ({ title: p.study, detail: join(dmy(p.ordered_at.slice(0, 10)), p.impression), pill: { text: p.status === "reported" ? "Reported" : "Done", tone: "muted" } })) },
        ],
      };
    }
    const me = useAuthStore.getState().currentUser?.id;
    const ms = (await listMachinesWithQueue()).filter((m) => m.status === "active");
    const machine = ms.find((m) => m.id === params.machine) ?? ms.find((m) => m.assigned_user_id === me) ?? ms[0];
    const filters: Field[] = [{ key: "machine", label: "Machine", type: "choice", value: machine?.id ?? "", options: ms.map((m) => ({ value: m.id, label: `${m.name} (${m.queue} waiting)` })) }];
    if (!machine) return { title: "Examination", filters, sections: [{ empty: "No active machine. Add one in Machines." }] };
    const queue = await machineQueue(machine);
    const t = (params.q ?? "").toLowerCase();
    const waiting = queue.filter((o) => !t || `${o.patient_name} ${o.mr_no} ${o.study} ${o.order_no}`.toLowerCase().includes(t));
    return {
      title: "Examination", search: "Patient, MR number or study", filters,
      sections: [{
        title: machine.name, empty: "Nobody is waiting on this machine.",
        rows: waiting.map((o): Row => ({
          title: `${o.patient_name} · ${o.study}`, detail: join(o.mr_no, o.order_no, o.body_part, o.priority !== "routine" ? o.priority.toUpperCase() : null),
          pill: o.status === "in_progress" ? { text: "Being examined", tone: "warn" } : Number(o.fee) > 0 && Number(o.paid) !== 1 ? { text: "Fee unpaid", tone: "bad" } : { text: "Waiting", tone: "info" },
          open: { page: "/hospital/radiology/technologist", params: { order: o.id, machine: machine.id } },
        })),
      }],
    };
  },
  ops: {
    start: { async run(_s, a) { await startExam(str(a.id), str(a.machine)); return { message: "Examination started.", open: { page: "/hospital/radiology/technologist", params: { order: str(a.id), machine: str(a.machine) } } }; } },
    draft: { async run(_s, a, v) { await saveExamDraft(str(a.id), examFrom(v)); return { message: "Draft saved." }; } },
    complete: {
      async run(_s, a, v) {
        const r = await completeExam(str(a.id), examFrom(v), yes(v, "confirm"));
        if (r.warnings.length) throw new Error(`${r.warnings.join(" ")} Switch on "Confirm any warnings and complete" to finish anyway.`);
        return { message: "Examination complete. It now waits for the radiologist's report." };
      },
    },
    back: { async run(_s, a) { await returnToQueue(str(a.id)); return { message: "Back in the queue." }; } },
  },
};

export const radiologySetupPages: Record<string, Page<S>> = {
  "/hospital/radiology/modalities": modalities, "/hospital/radiology/machines": machines, "/hospital/radiology/templates": templates, "/hospital/radiology/pacs": pacs, "/hospital/radiology/technologist": technologist,
};
