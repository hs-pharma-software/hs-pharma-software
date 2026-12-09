/** A hospital's set-up lists as the Android app's own screens: the services
 * it charges for and its departments. The website's own repositories save them. */
import { hospitalDepartmentsRepo, hospitalServicesRepo } from "../../lib/repo/hospital.ts";
import type { HospitalDepartment, HospitalService } from "../../lib/types-hospital.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { more, num, numOrNull, pick, rs, shown, str, strOrNull, type Field, type Page, type Row, type Values } from "./types";

const CATEGORIES = pick({
  consultation: "Consultation", procedure: "Procedure", lab: "Lab / Pathology", imaging: "Imaging / Radiology", bed: "Bed / Room Charges",
  nursing: "Nursing Care", ot: "Operation Theatre", pharmacy: "Pharmacy", misc: "Miscellaneous",
});
const UNITS = pick({ visit: "Per visit", day: "Per day", test: "Per test", procedure: "Per procedure", hour: "Per hour", unit: "Per unit" });
const label = (list: { value: string; label: string }[], v: string) => list.find((x) => x.value === v)?.label ?? v;

const serviceForm = (x: HospitalService | null, departments: string[]): Field[] => [
  { key: "code", label: "Service code", type: "text", value: x?.code ?? "", required: true, help: "For example CONS-OPD" },
  { key: "name", label: "Service name", type: "text", value: x?.name ?? "", required: true },
  { key: "department", label: "Department", type: "choice", value: x?.department ?? "", options: [...new Set([...(x?.department ? [x.department] : []), ...departments])].map((d) => ({ value: d, label: d })) },
  { key: "category", label: "Category", type: "choice", value: x?.category ?? "consultation", required: true, options: CATEGORIES },
  { key: "billing_unit", label: "Billing unit", type: "choice", value: x?.billing_unit ?? "visit", required: true, options: UNITS },
  { key: "rate", label: "Standard rate (Rs)", type: "number", value: x?.rate ?? "" },
  { key: "doctor_share", label: "Doctor share (Rs)", type: "number", value: x?.doctor_share ?? "" },
  { key: "staff_share", label: "Staff share (Rs)", type: "number", value: x?.staff_share ?? "" },
  { key: "notes", label: "Notes", type: "text", value: x?.notes ?? "" },
  { key: "active", label: "In use", type: "switch", value: x ? Boolean(x.is_active) : true },
];

function serviceInput(v: Values, old: HospitalService | null) {
  const rate = num(v.rate), doctor = numOrNull(v.doctor_share), staff = numOrNull(v.staff_share);
  if (!str(v.code) || !str(v.name)) throw new Error("Enter the service's code and name.");
  if ((doctor ?? 0) + (staff ?? 0) > rate) throw new Error("The doctor's and staff's shares are more than the rate.");
  return {
    code: str(v.code).toUpperCase(), name: str(v.name), department: str(v.department) || "General", category: str(v.category) as HospitalService["category"],
    billing_unit: str(v.billing_unit) as HospitalService["billing_unit"], rate, is_active: v.active === false ? 0 : 1, notes: strOrNull(v.notes),
    // Only once set, as on the website, so a service still saves before the shares existed.
    ...(doctor !== null || staff !== null || old?.doctor_share != null || old?.staff_share != null ? { doctor_share: doctor, staff_share: staff } : {}),
  };
}

const services: Page<S> = {
  menu: "/hospital/services",
  async view(_s, params) {
    const t = (params.q ?? "").toLowerCase();
    const [all, depts] = await Promise.all([hospitalServicesRepo.list({ orderBy: "department ASC, name ASC" }), hospitalDepartmentsRepo.list({ orderBy: "name ASC" })]);
    const names = depts.map((d) => d.name);
    const list = all.filter((x) => !t || x.name.toLowerCase().includes(t) || x.code.toLowerCase().includes(t) || x.department.toLowerCase().includes(t));
    return {
      title: "Services & Rates", search: "Search service, code or department",
      actions: [{ label: "Add service", icon: "add", op: "add", fields: serviceForm(null, names) }],
      sections: [{
        note: more(list), empty: "No services yet.",
        rows: shown(list).map((x): Row => ({
          title: x.name, detail: join(x.code, x.department, label(CATEGORIES, x.category), label(UNITS, x.billing_unit)), amount: rs(x.rate), pill: x.is_active ? undefined : { text: "Off", tone: "muted" },
          actions: [{ label: "Edit", icon: "edit", op: "edit", args: { id: x.id }, fields: serviceForm(x, names) }],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await hospitalServicesRepo.create(serviceInput(v, null)); return { message: "Service added." }; } },
    edit: {
      async run(_s, a, v) {
        const old = await hospitalServicesRepo.get(str(a.id));
        if (!old) throw new Error("Service not found.");
        await hospitalServicesRepo.update(old.id, serviceInput(v, old));
        return { message: "Saved." };
      },
    },
  },
};

const DEPARTMENT_TYPES = pick({ clinical: "Clinical", diagnostic: "Diagnostic", support: "Support", admin: "Admin" });

const departmentForm = (x: HospitalDepartment | null): Field[] => [
  { key: "name", label: "Department name", type: "text", value: x?.name ?? "", required: true },
  { key: "type", label: "Type", type: "choice", value: x?.type ?? "clinical", required: true, options: DEPARTMENT_TYPES },
  { key: "head", label: "Head of department", type: "text", value: x?.head ?? "" },
  { key: "phone", label: "Phone", type: "phone", value: x?.phone ?? "" },
  { key: "notes", label: "Notes", type: "text", value: x?.notes ?? "" },
  { key: "active", label: "In use", type: "switch", value: x ? Boolean(x.is_active) : true },
];
const departmentInput = (v: Values) => {
  if (!str(v.name)) throw new Error("Enter the department's name.");
  return { name: str(v.name), type: (str(v.type) || "clinical") as HospitalDepartment["type"], head: strOrNull(v.head), phone: strOrNull(v.phone), notes: strOrNull(v.notes), is_active: v.active === false ? 0 : 1 };
};

const departments: Page<S> = {
  menu: "/hospital/departments",
  async view() {
    const all = await hospitalDepartmentsRepo.list({ orderBy: "name ASC" });
    return {
      title: "Departments",
      actions: [{ label: "Add department", icon: "add", op: "add", fields: departmentForm(null) }],
      sections: [{
        empty: "No departments yet.",
        rows: all.map((x): Row => ({
          title: x.name, detail: join(label(DEPARTMENT_TYPES, x.type), x.head && `Head: ${x.head}`, x.phone), pill: x.is_active ? undefined : { text: "Off", tone: "muted" },
          actions: [{ label: "Edit", icon: "edit", op: "edit", args: { id: x.id }, fields: departmentForm(x) }],
        })),
      }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await hospitalDepartmentsRepo.create(departmentInput(v)); return { message: "Department added." }; } },
    edit: { async run(_s, a, v) { await hospitalDepartmentsRepo.update(str(a.id), departmentInput(v)); return { message: "Saved." }; } },
  },
};

export const hospitalSetupPages = { "/hospital/services": services, "/hospital/departments": departments };
