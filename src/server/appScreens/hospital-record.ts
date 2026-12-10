/** One patient's medical record as the Android app's own screen: every visit and
 * admission kept separate, with its notes, prescriptions, verified lab results,
 * radiology, surgery and forms, drawn from the modules that hold them. Nothing is
 * a copy. The website's own functions do every read. */
import { hospitalPatientsRepo, mrHistory } from "../../lib/repo/hospital.ts";
import { getPatientHistory } from "../../lib/repo/hospitalCare.ts";
import { listForms } from "../../lib/repo/medicalRecord.ts";
import { formDef } from "../../config/forms/index.ts";
import { join, type S } from "./website-module";
import { dmy, type Page, type Row, type Tone } from "./types";

const TYPE: Record<string, string> = { opd: "OPD", ipd: "Admission", emergency: "Emergency" };
const FORM: Record<string, { text: string; tone: Tone }> = { draft: { text: "Draft", tone: "warn" }, final: { text: "Signed", tone: "good" }, amended: { text: "Corrected", tone: "good" }, voided: { text: "Void", tone: "muted" } };

const record: Page<S> = {
  menu: "/hospital/patients",
  async view(_s, params) {
    const id = params.id;
    if (!id) throw new Error("Choose a patient.");
    const p = await hospitalPatientsRepo.get(id);
    if (!p) throw new Error("Patient not found in this hospital.");
    const [visits, forms, mrs] = await Promise.all([getPatientHistory(id, null, 200), listForms({ patientId: id, includeVoided: true }), mrHistory(id)]);
    const line = (label: string, v: string | null | undefined) => (v?.trim() ? `${label}: ${v.trim()}` : null);
    return {
      title: `Medical record · ${p.name}`,
      sections: [
        {
          title: p.mr_no, note: join(mrs.length ? `Earlier MR: ${mrs.map((m) => m.mr_no).join(", ")}` : null, p.allergies ? `Allergies: ${p.allergies}` : "No allergies recorded"),
          figures: [{ label: "Age", value: p.age_years != null ? `${p.age_years} y` : "—" }, { label: "Sex", value: p.gender ?? "—" }, { label: "Blood group", value: p.blood_group ?? "—" }, { label: "Visits", value: String(visits.length) }, { label: "Forms", value: String(forms.filter((f) => f.status !== "voided").length) }],
        },
        ...(visits.length ? [] : [{ empty: "No visits yet." }]),
        ...visits.map((v) => {
          const ep = v.episode;
          const own = forms.filter((f) => f.episode_id === ep.id);
          const detail = join(
            line("Complaint", ep.complaint), line("Diagnosis", ep.diagnosis), line("Examination", ep.findings), line("Advice", ep.advice),
            v.prescriptions.length ? `Prescription: ${v.prescriptions.map((r) => [r.product_name, r.dose, r.frequency, r.duration && `${r.duration} days`].filter(Boolean).join(" ")).join("; ")}` : null,
            v.labs.length ? `Lab (verified): ${v.labs.map((l) => `${l.test_name} ${l.result_value ?? ""} ${l.unit ?? ""}${l.flag && l.flag !== "N" ? ` (${l.flag})` : ""}`.replace(/\s+/g, " ")).join("; ")}` : null,
            v.pendingLabs.length ? `Lab pending: ${v.pendingLabs.join(", ")}` : null,
            v.imaging.length ? `Radiology: ${v.imaging.map((r) => `${r.modality}${r.body_part ? ` ${r.body_part}` : ""}: ${r.impression ?? r.findings ?? ""}`).join("; ")}` : null,
            v.surgeries.length ? `Surgery: ${v.surgeries.map((s) => `${s.surgery_name} (${s.status})`).join("; ")}` : null,
          );
          return {
            title: `${TYPE[ep.type] ?? ep.type} · ${ep.episode_no}`, note: join(dmy(ep.date), ep.discharge_date && `to ${dmy(ep.discharge_date)}`, ep.status, v.doctorName, ep.department, ep.room_ward && `Ward ${ep.room_ward}`, ep.bed_no && `bed ${ep.bed_no}`),
            rows: [
              { title: "Notes", detail: detail || "Nothing recorded.", open: { page: "/hospital/episodes/view", params: { id: ep.id } } } as Row,
              ...own.map((f): Row => ({ title: formDef(f.form_key)?.title ?? f.form_key, detail: join(dmy(f.created_at.slice(0, 10)), f.created_by_name, f.summary), pill: FORM[f.status] })),
            ],
          };
        }),
      ],
    };
  },
  ops: {},
};

export const hospitalRecordPages = { "/hospital/patients/record": record };
