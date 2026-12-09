import type { ClinicDoctor } from "../../lib/types-clinic.ts";
import { num, str, strOrNull, type Values } from "./types";

/** A doctor's record from the form (days available are kept as the website keeps them: a JSON list). */
export const saveDoctorFields = (v: Values): Partial<ClinicDoctor> => ({
  name: str(v.name), specialization: strOrNull(v.specialization), qualification: strOrNull(v.qualification), phone: strOrNull(v.phone), email: strOrNull(v.email),
  consultation_fee: num(v.consultation_fee), follow_up_fee: num(v.follow_up_fee), follow_up_days: num(v.follow_up_days) || 14, slot_minutes: num(v.slot_minutes) || 15,
  available_days: JSON.stringify(Array.isArray(v.available_days) ? v.available_days.map(String) : []), notes: strOrNull(v.notes),
});
