/** A hospital's facility records as the Android app's own screen: equipment and
 * its maintenance, licences and when they expire, and safety drills. The
 * website's own functions (lib/repo/facility.ts) do every check and save. */
import {
  condemnEquipment, drillSchedule, listDrills, listEquipment, listLicences, recordDrill, recordEquipmentLog, renewLicence, returnToService, saveEquipment, saveLicence,
  type DueState, type EquipmentRow, type LicenceRow,
} from "../../lib/repo/facility.ts";
import { DRILL_KINDS, EQUIPMENT_CATEGORIES, EQUIPMENT_LOG_KINDS, LICENCE_KINDS, SHIFTS, drillLabel, type EquipmentLogKind } from "../../config/facility.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, numOrNull, pick, shown, str, strOrNull, type Field, type Page, type Row, type Tone, type Values } from "./types";

const opts = (list: readonly string[]) => list.map((x) => ({ value: x, label: x }));
const DUE: Record<DueState, { text: string; tone: Tone } | undefined> = {
  ok: undefined, soon: { text: "Due soon", tone: "warn" }, overdue: { text: "Overdue", tone: "bad" }, never: { text: "Never done", tone: "warn" }, na: undefined,
};

const equipmentFields = (e: EquipmentRow | null): Field[] => [
  { key: "name", label: "Equipment name", type: "text", value: e?.name ?? "", required: true }, { key: "asset", label: "Asset no", type: "text", value: e?.asset_no ?? "", help: "Left empty, a number is given." },
  { key: "category", label: "Category", type: "choice", value: e?.category ?? "Other", required: true, options: opts(EQUIPMENT_CATEGORIES) },
  { key: "make", label: "Make", type: "text", value: e?.make ?? "" }, { key: "model", label: "Model", type: "text", value: e?.model ?? "" }, { key: "serial", label: "Serial no", type: "text", value: e?.serial_no ?? "" },
  { key: "department", label: "Department", type: "text", value: e?.department ?? "" }, { key: "location", label: "Location", type: "text", value: e?.location ?? "" },
  { key: "purchased", label: "Purchased on", type: "date", value: e?.purchased_on ?? "" }, { key: "warranty", label: "Warranty until", type: "date", value: e?.warranty_until ?? "" },
  { key: "amcVendor", label: "AMC vendor", type: "text", value: e?.amc_vendor ?? "" }, { key: "amcUntil", label: "AMC until", type: "date", value: e?.amc_until ?? "" },
  { key: "critical", label: "Critical equipment", type: "switch", value: Boolean(e?.is_critical) },
  { key: "ppm", label: "Preventive maintenance every (days)", type: "number", value: e?.ppm_interval_days ?? "" }, { key: "calibration", label: "Calibration every (days)", type: "number", value: e?.calibration_interval_days ?? "" },
  { key: "notes", label: "Notes", type: "text", value: e?.notes ?? "" },
];
const equipmentInput = (v: Values) => ({
  name: str(v.name), assetNo: strOrNull(v.asset), category: str(v.category), make: strOrNull(v.make), model: strOrNull(v.model), serialNo: strOrNull(v.serial), department: strOrNull(v.department), location: strOrNull(v.location),
  purchasedOn: strOrNull(v.purchased), warrantyUntil: strOrNull(v.warranty), amcVendor: strOrNull(v.amcVendor), amcUntil: strOrNull(v.amcUntil), isCritical: v.critical === true,
  ppmIntervalDays: numOrNull(v.ppm), calibrationIntervalDays: numOrNull(v.calibration), notes: strOrNull(v.notes),
});

const equipmentRow = (e: EquipmentRow): Row => ({
  title: `${e.asset_no} · ${e.name}`,
  detail: join(e.category.split(" (")[0], e.department, e.location, e.is_critical ? "Critical" : null, e.ppm.due && `Maintenance ${e.ppm.due}`, e.calibration.due && `Calibration ${e.calibration.due}`, e.breakdown_open && "Broken down"),
  pill: e.status === "condemned" ? { text: "Condemned", tone: "muted" } : e.status === "out_of_service" ? { text: "Out of service", tone: "bad" } : DUE[e.ppm.state] ?? DUE[e.calibration.state],
  actions: e.status === "condemned" ? [] : [
    {
      label: "Record maintenance or breakdown", icon: "add", op: "log", args: { id: e.id },
      fields: [
        { key: "kind", label: "What", type: "choice", value: "ppm", required: true, options: pick(EQUIPMENT_LOG_KINDS) }, { key: "on", label: "Done on", type: "date", value: localDate(), required: true },
        { key: "by", label: "Done by", type: "text" }, { key: "result", label: "Result", type: "choice", value: "", options: [{ value: "", label: "—" }, { value: "pass", label: "Pass" }, { value: "fail", label: "Fail" }] },
        { key: "certificate", label: "Certificate ref", type: "text" }, { key: "description", label: "Notes", type: "text" },
      ],
    },
    { label: "Edit", icon: "edit", op: "edit", args: { id: e.id }, fields: equipmentFields(e) },
    ...(e.status === "out_of_service" ? [{ label: "Back in service", icon: "check" as const, op: "back", args: { id: e.id }, confirm: "Put this equipment back in service?" }] : []),
    { label: "Condemn", icon: "delete", danger: true, op: "condemn", args: { id: e.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] },
  ],
});

const licenceFields = (l: LicenceRow | null): Field[] => [
  { key: "kind", label: "Licence or certificate", type: "choice", value: l?.kind ?? "", required: true, options: LICENCE_KINDS.map((k) => ({ value: k.key, label: k.label })) },
  { key: "number", label: "Number", type: "text", value: l?.number ?? "", required: true }, { key: "issuedBy", label: "Issued by", type: "text", value: l?.issued_by ?? "" },
  { key: "issuedOn", label: "Issued on", type: "date", value: l?.issued_on ?? "" }, { key: "expiresOn", label: "Expires on", type: "date", value: l?.expires_on ?? "" },
  { key: "responsible", label: "Person responsible", type: "text", value: l?.responsible ?? "" }, { key: "notes", label: "Notes", type: "text", value: l?.notes ?? "" },
];
const licenceInput = (v: Values) => ({ kind: str(v.kind), number: str(v.number), issuedBy: strOrNull(v.issuedBy), issuedOn: strOrNull(v.issuedOn), expiresOn: strOrNull(v.expiresOn), responsible: strOrNull(v.responsible), notes: strOrNull(v.notes) });

const LICENCE: Record<string, { text: string; tone: Tone } | undefined> = { valid: undefined, no_expiry: undefined, expiring: { text: "Expiring", tone: "warn" }, expired: { text: "Expired", tone: "bad" } };

const facility: Page<S> = {
  menu: "/hospital/facility",
  async view(_s, params) {
    const tab = params.tab || "equipment";
    const filters: Field[] = [{ key: "tab", label: "Show", type: "choice", value: tab, options: [{ value: "equipment", label: "Equipment" }, { value: "licences", label: "Licences" }, { value: "drills", label: "Drills" }] }];
    if (tab === "licences") {
      const { current, missing } = await listLicences();
      return {
        title: "Facility", filters,
        actions: [{ label: "Add licence", icon: "add", op: "addLicence", fields: licenceFields(null) }],
        sections: [
          ...(missing.length ? [{ title: "Required, not recorded", rows: missing.map((m): Row => ({ title: m, pill: { text: "Missing", tone: "bad" } })) }] : []),
          {
            title: "Licences and certificates", empty: "No licences recorded.",
            rows: current.map((l): Row => ({
              title: l.label, detail: join(l.number, l.issued_by, l.expires_on ? `Expires ${dmy(l.expires_on)}${l.days_left !== null ? ` (${l.days_left} days)` : ""}` : "No expiry", l.responsible), pill: LICENCE[l.state],
              actions: [{ label: "Renew", icon: "add", op: "renew", args: { id: l.id }, fields: licenceFields({ ...l, number: "", issued_on: localDate(), expires_on: "" } as LicenceRow) }, { label: "Correct details", icon: "edit", op: "editLicence", args: { id: l.id }, fields: licenceFields(l) }],
            })),
          },
        ],
      };
    }
    if (tab === "drills") {
      const [schedule, held] = await Promise.all([drillSchedule(), listDrills()]);
      return {
        title: "Facility", filters,
        actions: [{
          label: "Record drill", icon: "add", op: "drill",
          fields: [
            { key: "kind", label: "Drill", type: "choice", required: true, options: DRILL_KINDS.map((k) => ({ value: k.key, label: k.label })) }, { key: "on", label: "Held on", type: "date", value: localDate(), required: true },
            { key: "shift", label: "Shift", type: "choice", value: "", options: [{ value: "", label: "—" }, ...opts(SHIFTS)] }, { key: "location", label: "Where", type: "text", required: true },
            { key: "scenario", label: "Scenario", type: "text" }, { key: "participants", label: "Staff who took part", type: "number" }, { key: "response", label: "Response time (minutes)", type: "number" },
            { key: "observations", label: "What was seen", type: "multiline", required: true }, { key: "gaps", label: "Gaps found", type: "multiline" }, { key: "by", label: "Conducted by", type: "text" },
          ],
        }],
        sections: [
          { title: "When each is due", rows: schedule.map((d): Row => ({ title: d.label, detail: join(d.last ? `Last ${dmy(d.last)}` : "Never held", d.due && `Next ${dmy(d.due)}`), pill: DUE[d.state] })) },
          { title: "Held", note: more(held), empty: "No drills recorded.", rows: shown(held).map((d): Row => ({ title: `${drillLabel(d.kind)} · ${dmy(d.held_on)}`, detail: join(d.location, d.shift, d.participants && `${d.participants} staff`, d.response_min && `${d.response_min} min`, d.gaps && `Gaps: ${d.gaps}`) })) },
        ],
      };
    }
    const t = (params.q ?? "").toLowerCase();
    const all = (await listEquipment({ status: "" })).filter((e) => !t || `${e.name} ${e.asset_no} ${e.department ?? ""} ${e.location ?? ""}`.toLowerCase().includes(t));
    const due = all.filter((e) => e.status !== "condemned" && (e.ppm.state === "overdue" || e.calibration.state === "overdue")).length;
    return {
      title: "Facility", filters, search: "Name, asset no, department or location",
      actions: [{ label: "Add equipment", icon: "add", op: "add", fields: equipmentFields(null) }],
      sections: [{ figures: [{ label: "Equipment", value: String(all.filter((e) => e.status !== "condemned").length) }, { label: "Overdue for maintenance or calibration", value: String(due), strong: due > 0 }, { label: "Broken down", value: String(all.filter((e) => e.breakdown_open).length) }] }, { note: more(all), empty: "No equipment recorded.", rows: shown(all).map(equipmentRow) }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { const e = await saveEquipment(null, equipmentInput(v)); return { message: `${e.asset_no} added.` }; } },
    edit: { async run(_s, a, v) { await saveEquipment(str(a.id), equipmentInput(v)); return { message: "Saved." }; } },
    log: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        await recordEquipmentLog(str(a.id), { kind: str(v.kind) as EquipmentLogKind, performedOn: str(v.on), performedBy: strOrNull(v.by), result: (strOrNull(v.result) as "pass" | "fail" | null), certificateRef: strOrNull(v.certificate), description: strOrNull(v.description) });
        return { message: "Recorded." };
      },
    },
    back: { async run(_s, a) { await returnToService(str(a.id)); return { message: "Back in service." }; } },
    condemn: { async run(_s, a, v) { await condemnEquipment(str(a.id), str(v.reason)); return { message: "Condemned." }; } },
    addLicence: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveLicence(null, licenceInput(v)); return { message: "Added." }; } },
    editLicence: { async run(_s, a, v) { await saveLicence(str(a.id), licenceInput(v)); return { message: "Saved." }; } },
    renew: { once: ONCE_AUDIT, async run(_s, a, v) { await renewLicence(str(a.id), licenceInput(v)); return { message: "Renewed." }; } },
    drill: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        await recordDrill({ kind: str(v.kind), heldOn: str(v.on), shift: strOrNull(v.shift), location: str(v.location), scenario: strOrNull(v.scenario), participants: numOrNull(v.participants), responseMin: numOrNull(v.response), observations: strOrNull(v.observations), gaps: strOrNull(v.gaps), conductedBy: strOrNull(v.by) });
        return { message: "Drill recorded." };
      },
    },
  },
};

export const hospitalFacilityPages = { "/hospital/facility": facility };
