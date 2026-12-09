/** Sterilization (CSSD) as the Android app's own screen: sterilisers, loads
 * (cycles) with their indicator results, release by a second person, failure
 * and recall. The website's own functions (lib/repo/cssd.ts) do every check. */
import {
  CYCLE_STATUS, STERILISER_KINDS, availableSets, failCycle, listCycleItems, listCycles, recallCycle, recallImpact, recordBiologicalResult, recordCycleResults, releaseCycle, saveSteriliser, startCycle,
  sterilEquipmentRepo, type CycleRow,
} from "../../lib/repo/cssd.ts";
import type { SterilEquipment } from "../../lib/types-hospital.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, numOrNull, shown, str, strOrNull, type Field, type Page, type Row, type Tone, type Values } from "./types";

const TONE: Record<CycleRow["status"], Tone> = { awaiting_release: "warn", released: "good", failed: "bad", recalled: "bad" };
const PASS = [{ value: "", label: "—" }, { value: "pass", label: "Pass" }, { value: "fail", label: "Fail" }];

const steriliserFields = (e: SterilEquipment | null): Field[] => [
  { key: "code", label: "Code", type: "text", value: e?.code ?? "", required: true }, { key: "name", label: "Name", type: "text", value: e?.name ?? "", required: true },
  { key: "kind", label: "Type", type: "choice", value: e?.kind ?? "steam_autoclave", required: true, options: Object.entries(STERILISER_KINDS).map(([value, label]) => ({ value, label })) },
  { key: "location", label: "Where", type: "text", value: e?.location ?? "" }, { key: "active", label: "In use", type: "switch", value: e ? Boolean(e.is_active) : true },
  { key: "notes", label: "Notes", type: "text", value: e?.notes ?? "" },
];

/** One set per line: "Name, quantity" (quantity is optional). */
function parseItems(text: string) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.match(/^(.*?)[,;]\s*(\d+)\s*$/);
    return { set_name: m ? m[1].trim() : l, quantity: m ? Number(m[2]) : 1 };
  });
}

function cycleRow(c: CycleRow, items: string, impact: string | null, equipment: { value: string; label: string }[]): Row {
  const open = c.status === "awaiting_release";
  return {
    title: `${c.cycle_no} · ${c.equipment_name}`,
    detail: join(
      items, c.implant_load ? "Implant load" : null, c.program, `Started ${dmy(c.started_at.slice(0, 10))} by ${c.operator_name ?? "—"}`,
      c.physical_result && `Physical ${c.physical_result}`, c.chemical_result && `Chemical ${c.chemical_result}`, c.biological_result && c.biological_result !== "na" && `Biological ${c.biological_result}`,
      c.expires_on && `Expires ${dmy(c.expires_on)}`, c.released_by_name && `Released by ${c.released_by_name}`, c.failure_reason && `Failed: ${c.failure_reason}`, c.recall_reason && `Recalled: ${c.recall_reason}`, impact,
    ),
    pill: { text: CYCLE_STATUS[c.status], tone: TONE[c.status] },
    actions: [
      ...(open ? [{
        label: "Record results", icon: "edit" as const, op: "results", args: { id: c.id },
        fields: [
          { key: "temperature", label: "Temperature (°C)", type: "number", value: c.temperature_c ?? "" }, { key: "pressure", label: "Pressure (kPa)", type: "number", value: c.pressure_kpa ?? "" },
          { key: "exposure", label: "Exposure time (minutes)", type: "number", value: c.exposure_min ?? "" },
          { key: "physical", label: "Physical monitoring", type: "choice", value: c.physical_result ?? "", options: PASS }, { key: "chemical", label: "Chemical indicator", type: "choice", value: c.chemical_result ?? "", options: PASS },
          { key: "biological", label: "Biological indicator", type: "choice", value: c.biological_result ?? "", options: [...PASS, { value: "pending", label: "Pending" }, { value: "na", label: "Not used" }] },
          { key: "sterilized", label: "Sterilized on", type: "date", value: c.sterilized_on ?? localDate() }, { key: "expires", label: "Expires on", type: "date", value: c.expires_on ?? "" },
        ] as Field[],
      }, { label: "Release", icon: "check" as const, op: "release", args: { id: c.id }, confirm: "Release this load? Another person than the operator must do it." },
      { label: "Mark failed", icon: "delete" as const, danger: true, op: "fail", args: { id: c.id }, fields: [{ key: "reason", label: "What failed", type: "text", required: true }, { key: "action", label: "Corrective action", type: "text", required: true }] as Field[] }] : []),
      ...(c.status === "released" ? [{ label: "Recall", icon: "delete" as const, danger: true, op: "recall", args: { id: c.id }, fields: [{ key: "reason", label: "Reason for recall", type: "text", required: true }] as Field[] }] : []),
      ...(c.biological_result === "pending" && c.status !== "failed" ? [
        { label: "Biological passed", icon: "check" as const, op: "bio", args: { id: c.id, result: "pass" } },
        { label: "Biological failed", icon: "delete" as const, danger: true, op: "bio", args: { id: c.id, result: "fail" }, confirm: "Record a failed biological indicator? A released load will be recalled." },
      ] : []),
      ...(c.status === "failed" || c.status === "recalled" ? [{ label: "Reprocess", icon: "add" as const, op: "start", args: { reprocessOf: c.id }, fields: startFields(c.equipment_id, c.implant_load === 1, equipment) }] : []),
    ],
  };
}

const startFields = (equipmentId: string | null, implant: boolean, equipment: { value: string; label: string }[]): Field[] => [
  { key: "equipment", label: "Steriliser", type: "choice", value: equipmentId ?? "", required: true, options: equipment },
  { key: "program", label: "Program", type: "text" }, { key: "load", label: "Load description", type: "text" },
  { key: "implant", label: "Implant load", type: "switch", value: implant },
  { key: "items", label: "Instrument sets", type: "multiline", required: true, help: "One set per line. Add a quantity after a comma, for example: Laparotomy set, 2" },
];

const cssd: Page<S> = {
  menu: "/hospital/cssd",
  async view(_s, params) {
    const tab = params.tab || "cycles";
    const filters: Field[] = [{ key: "tab", label: "Show", type: "choice", value: tab, options: [{ value: "cycles", label: "Loads" }, { value: "ready", label: "Ready to use" }, { value: "sterilisers", label: "Sterilisers" }] }];
    const sterilisers = await sterilEquipmentRepo.list({ orderBy: "code ASC" });
    if (tab === "sterilisers") {
      return {
        title: "Sterilization", filters, actions: [{ label: "Add steriliser", icon: "add", op: "addSteriliser", fields: steriliserFields(null) }],
        sections: [{
          empty: "No sterilisers recorded.",
          rows: sterilisers.map((e): Row => ({
            title: `${e.code} · ${e.name}`, detail: join(STERILISER_KINDS[e.kind], e.location), pill: e.is_active ? undefined : { text: "Not in use", tone: "muted" },
            actions: [{ label: "Edit", icon: "edit", op: "editSteriliser", args: { id: e.id }, fields: steriliserFields(e) }],
          })),
        }],
      };
    }
    if (tab === "ready") {
      const sets = await availableSets();
      return {
        title: "Sterilization", filters,
        sections: [{ title: "Sets that may be used now", note: "Released, not expired and not recalled.", empty: "No sterile sets are ready.", rows: shown(sets).map((i): Row => ({ title: `${i.set_name}${i.quantity > 1 ? ` × ${i.quantity}` : ""}`, detail: join(i.cycle_no, i.equipment_code, `Sterilized ${dmy(i.sterilized_on)}`, `Expires ${dmy(i.expires_on)}`) })) }, { note: more(sets) }],
      };
    }
    const equipment = sterilisers.filter((e) => e.is_active).map((e) => ({ value: e.id, label: `${e.code} · ${e.name}` }));
    const status = params.status || "";
    const cycles = await listCycles(status ? { status: status as CycleRow["status"] } : {});
    const list = shown(cycles);
    const rows: Row[] = [];
    for (const c of list) {
      const items = (await listCycleItems(c.id)).map((i) => `${i.set_name}${i.quantity > 1 ? ` ×${i.quantity}` : ""}`).join(", ");
      let impact: string | null = null;
      if (c.status === "recalled") {
        const hit = await recallImpact(c.id);
        impact = hit.length ? `Used in ${hit.length} surgery: ${hit.map((h) => `${h.patient_name} (${h.mr_no})`).join(", ")}` : "Not yet used in any surgery";
      }
      rows.push(cycleRow(c, items, impact, equipment));
    }
    return {
      title: "Sterilization",
      filters: [...filters, { key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, ...Object.entries(CYCLE_STATUS).map(([value, label]) => ({ value, label }))] }],
      actions: [{ label: "Start a load", icon: "add", op: "start", fields: startFields(null, false, equipment) }],
      sections: [
        { figures: [{ label: "Awaiting release", value: String(cycles.filter((c) => c.status === "awaiting_release").length), strong: cycles.some((c) => c.status === "awaiting_release") }, { label: "Released", value: String(cycles.filter((c) => c.status === "released").length) }, { label: "Failed or recalled", value: String(cycles.filter((c) => c.status === "failed" || c.status === "recalled").length) }] },
        { note: more(cycles), empty: "No loads recorded.", rows },
      ],
    };
  },
  ops: {
    addSteriliser: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveSteriliser(null, steriliserInput(v)); return { message: "Added." }; } },
    editSteriliser: { async run(_s, a, v) { await saveSteriliser(str(a.id), steriliserInput(v)); return { message: "Saved." }; } },
    start: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        const items = parseItems(str(v.items));
        const c = await startCycle({ equipmentId: str(v.equipment), program: strOrNull(v.program), loadDescription: strOrNull(v.load), implantLoad: v.implant === true, items, reprocessOf: strOrNull(a.reprocessOf) });
        return { message: `${c.cycle_no} started.` };
      },
    },
    results: {
      async run(_s, a, v) {
        await recordCycleResults(str(a.id), {
          temperature_c: numOrNull(v.temperature), pressure_kpa: numOrNull(v.pressure), exposure_min: numOrNull(v.exposure),
          physical_result: (strOrNull(v.physical) as "pass" | "fail" | null), chemical_result: (strOrNull(v.chemical) as "pass" | "fail" | null),
          biological_result: (strOrNull(v.biological) as "pending" | "pass" | "fail" | "na" | null), sterilized_on: strOrNull(v.sterilized), expires_on: strOrNull(v.expires),
        });
        return { message: "Results saved." };
      },
    },
    release: { async run(_s, a) { await releaseCycle(str(a.id)); return { message: "Released." }; } },
    fail: { async run(_s, a, v) { await failCycle(str(a.id), str(v.reason), str(v.action)); return { message: "Marked failed." }; } },
    recall: { async run(_s, a, v) { await recallCycle(str(a.id), str(v.reason)); return { message: "Recalled." }; } },
    bio: { async run(_s, a) { await recordBiologicalResult(str(a.id), str(a.result) === "fail" ? "fail" : "pass"); return { message: "Recorded." }; } },
  },
};

const steriliserInput = (v: Values) => ({ code: str(v.code), name: str(v.name), kind: str(v.kind) as SterilEquipment["kind"], location: strOrNull(v.location), is_active: v.active === false ? 0 : 1, notes: strOrNull(v.notes) });

export const hospitalCssdPages = { "/hospital/cssd": cssd };
