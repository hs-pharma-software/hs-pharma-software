/** What a module of the website's own data functions (hospital, clinic, lab,
 * radiology) shares: the state a page gets, the module wrapper, and the
 * patient register (the same clinic_patients a clinic, a lab and a radiology
 * centre use). */
import { dbSelect } from "../../lib/db.ts";
import { localDate } from "../../lib/localDate.ts";
import { patientsRepo, savePatient } from "../../lib/repo/clinic.ts";
import type { ClinicPatient } from "../../lib/types-clinic.ts";
import { appMenu } from "../appMenu";
import { HttpError } from "../db";
import type { Module, ScreenEnv } from "./engine";
import { inWebsite } from "./website";
import { ONCE_AUDIT } from "./engine";
import { dmy, more, pick, shown, str, strOrNull, type Field, type Page, type Row, type Values } from "./types";

export { ONCE_AUDIT };

export interface S {
  env: ScreenEnv;
  /** The website pages this login has in its menu. */
  menu: Set<string>;
  /** Whether the login's menu has any of these website pages. */
  has: (...paths: string[]) => boolean;
  /** Today on the business's clock. */
  today: string;
}

export function websiteModule(type: string, pages: Record<string, Page<S>>): Module<S> {
  return {
    type,
    async open(env) {
      const menu = await appMenu(env.sql, env.caller);
      return { env, menu, has: (...p) => p.some((x) => menu.has(x)), today: "" };
    },
    within: (env, x, newId, work) =>
      inWebsite(env, x, async () => {
        const menu = await appMenu(env.sql, env.caller);
        return work({ env, menu, has: (...p) => p.some((q) => menu.has(q)), today: localDate() });
      }),
    // The website's functions refuse with plain, readable errors; a database error is not one of them.
    refusal: (e) => (e instanceof Error && e.constructor === Error ? new HttpError(400, e.message) : null),
    pages,
  };
}

/** Said when this login's menu does not allow what the button does. */
export function allow(s: S, ...paths: string[]) {
  if (!s.has(...paths)) throw new HttpError(403, "Your login does not have this.");
}

export const GENDERS = pick({ Male: "Male", Female: "Female", Other: "Other" });
export const PRIORITIES = pick({ routine: "Routine", urgent: "Urgent", stat: "STAT" });
export const join = (...parts: (string | number | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
export const mark = (iso: string | null | undefined) => (iso ? dmy(iso.slice(0, 10)) + (iso.length > 10 ? ` ${iso.slice(11, 16)}` : "") : "");

// ── The patient register ──

export const patientFields = (p: ClinicPatient | null): Field[] => [
  { key: "name", label: "Name", type: "text", value: p?.name ?? "", required: true },
  { key: "phone", label: "Mobile", type: "phone", value: p?.phone ?? "" },
  { key: "gender", label: "Gender", type: "choice", value: p?.gender ?? "", options: [{ value: "", label: "Not said" }, ...GENDERS] },
  { key: "dob", label: "Date of birth", type: "date", value: p?.dob ?? "" },
  { key: "age", label: "Or age in years", type: "number", help: "Used when the date of birth is not known." },
  { key: "address", label: "Address", type: "text", value: p?.address ?? "" },
  { key: "blood_group", label: "Blood group", type: "text", value: p?.blood_group ?? "" },
  { key: "allergies", label: "Allergies", type: "text", value: p?.allergies ?? "" },
  { key: "emergency_contact", label: "Emergency contact", type: "text", value: p?.emergency_contact ?? "" },
  { key: "notes", label: "Notes", type: "multiline", value: p?.notes ?? "" },
];

/** The date of birth typed, or one worked out from the age (the year, as the front desk would write it). */
const birth = (v: Values, today: string) => {
  const dob = str(v.dob);
  if (dob) return dob;
  const age = Number(v.age);
  return Number.isFinite(age) && age > 0 && age < 130 ? `${Number(today.slice(0, 4)) - Math.floor(age)}-01-01` : null;
};

export const patientInput = (v: Values, today: string): Partial<ClinicPatient> => ({
  name: str(v.name), phone: strOrNull(v.phone), gender: strOrNull(v.gender), dob: birth(v, today), address: strOrNull(v.address),
  blood_group: strOrNull(v.blood_group), allergies: strOrNull(v.allergies), emergency_contact: strOrNull(v.emergency_contact), notes: strOrNull(v.notes),
});

export async function findPatients(term: string): Promise<ClinicPatient[]> {
  const t = term.trim();
  return dbSelect<ClinicPatient>(
    `SELECT * FROM clinic_patients WHERE deleted_at IS NULL ${t ? "AND (name LIKE ? OR phone LIKE ? OR mrn LIKE ?)" : ""} ORDER BY ${t ? "name" : "created_at DESC"} LIMIT 151`,
    t ? Array(3).fill(`%${t}%`) : [],
  );
}

/** The patients to choose from in a form: the latest registered (search for older ones in Patients). */
export async function patientOptions() {
  const rows = await dbSelect<{ id: string; name: string; mrn: string | null; phone: string | null }>(
    `SELECT id, name, mrn, phone FROM clinic_patients WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 400`,
  );
  return rows.map((p) => ({ value: p.id, label: p.name, detail: join(p.mrn, p.phone) }));
}

/** A patient page for a lab, a clinic or a radiology centre; `menu` is the website page it stands for. */
export function patientsPage(menu: string): Page<S> {
  const view: Page<S>["view"] = async (s, params) => {
    const rows = await findPatients(params.q ?? "");
    return {
      title: "Patients", search: "Search by name, mobile or MRN",
      actions: [{ label: "Add patient", icon: "add", op: "add", fields: patientFields(null) }],
      sections: [{
        note: more(rows), empty: "No patients found.",
        rows: shown(rows).map((p): Row => ({
          title: p.name, detail: join(p.mrn, p.gender, p.dob && dmy(p.dob), p.phone, p.allergies && `Allergy: ${p.allergies}`),
          actions: [
            { label: "Edit", icon: "edit", op: "edit", args: { id: p.id }, fields: patientFields(p) },
            ...(p.phone ? [{ label: "Call", icon: "call" as const, call: p.phone }] : []),
          ],
        })),
      }],
    };
  };
  return {
    menu, view,
    ops: {
      add: { once: ONCE_AUDIT, async run(s, _a, v) { await savePatient(null, patientInput(v, s.today)); return { message: "Patient added." }; } },
      edit: {
        async run(s, a, v) {
          if (!(await patientsRepo.get(str(a.id)))) throw new HttpError(404, "Patient not found.");
          await savePatient(str(a.id), patientInput(v, s.today));
          return { message: "Saved." };
        },
      },
    },
  };
}
