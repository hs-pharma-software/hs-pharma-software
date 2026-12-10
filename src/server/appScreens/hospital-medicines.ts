/** Medicines management as the Android app's own screen: antibiotics being
 * watched, the formulary, drug reactions, the controlled drug register,
 * medicine fridges and the indicators. The website's own functions
 * (lib/repo/medicines.ts) do every check and save. */
import {
  assessAdr, cdLedger, cdStock, listAdr, listFormulary, listFridgeLogs, medicineIndicators, recordCdEntry, recordFridgeReading, removeFormularyItem, saveFormularyItem, stewardshipList, submitAdrToDrap,
} from "../../lib/repo/medicines.ts";
import { listEpisodes } from "../../lib/repo/hospital.ts";
import { hospitalStaffList } from "../../lib/repo/hrRecords.ts";
import { ABX_LABEL, ABX_REVIEW_HOURS, ADR_CAUSALITY, ADR_OUTCOMES, CD_ENTRY_TYPES, CONTROLLED_DRUGS, FRIDGE_MAX_C, FRIDGE_MIN_C, RESERVE_APPROVAL_HOURS, type CdEntryType } from "../../config/medicines.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, numOrNull, shown, str, strOrNull, type Field, type Page, type Row, type Tone } from "./types";

const TABS = [["stewardship", "Antibiotics"], ["formulary", "Formulary"], ["adr", "Drug reactions"], ["cd", "Controlled drugs"], ["fridges", "Fridges"], ["indicators", "Indicators"]] as const;
const pct = (v: number | null) => (v == null ? "—" : `${v}%`);
const ADR_TONE: Record<string, Tone> = { reported: "warn", assessed: "info", submitted: "good" };

const medicines: Page<S> = {
  menu: "/hospital/medicines",
  async view(_s, params) {
    const tab = params.tab || "stewardship";
    const filters: Field[] = [{ key: "tab", label: "Show", type: "choice", value: tab, options: TABS.map(([value, label]) => ({ value, label })) }];

    if (tab === "formulary") {
      const list = await listFormulary({ search: params.q ?? "" });
      const fields = (x: (typeof list)[number] | null): Field[] => [
        { key: "generic", label: "Generic name", type: "text", value: x?.generic_name ?? "", required: true }, { key: "strength", label: "Strength and form", type: "text", value: x?.strength_form ?? "" },
        { key: "category", label: "Group", type: "text", value: x?.category ?? "" }, { key: "restricted", label: "Restricted (needs approval)", type: "switch", value: Boolean(x?.restricted) },
        { key: "approval", label: "Approval reference", type: "text", value: x?.approval_ref ?? "" }, { key: "notes", label: "Notes", type: "text", value: x?.notes ?? "" },
      ];
      return {
        title: "Medicines", search: "Generic name or group", filters, actions: [{ label: "Add medicine", icon: "add", op: "addForm", fields: fields(null) }],
        sections: [{
          note: "Once the formulary has medicines, an order for anything else needs a reason.", empty: "The formulary is empty. Orders are not checked against it until medicines are added.",
          rows: shown(list).map((x): Row => ({
            title: x.generic_name, detail: join(x.strength_form, x.category, x.approval_ref), pill: x.restricted ? { text: "Restricted", tone: "bad" } : undefined,
            actions: [{ label: "Edit", icon: "edit", op: "editForm", args: { id: x.id }, fields: fields(x) }, { label: "Remove", icon: "delete", danger: true, op: "removeForm", args: { id: x.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] }],
          })),
        }],
      };
    }

    if (tab === "adr") {
      const list = await listAdr({ status: "open" });
      return {
        title: "Medicines", filters,
        sections: [{
          note: "Reactions not yet sent to DRAP. Serious ones are sent within 15 days. Reactions are reported from the patient's visit.", empty: "No open reports.",
          rows: shown(list).map((r): Row => ({
            title: `${r.report_no} · ${r.patient_name}`, detail: join(r.mr_no, r.suspected_drug, r.reaction, r.serious ? `Serious: ${r.seriousness}` : null, r.causality && `Causality: ${r.causality}`, r.report_overdue ? "Overdue for DRAP" : null),
            pill: r.report_overdue ? { text: "Overdue", tone: "bad" } : { text: r.status, tone: ADR_TONE[r.status] ?? "muted" },
            actions: [
              ...(r.status !== "submitted" ? [{ label: "Assess", icon: "edit" as const, op: "assess", args: { id: r.id }, fields: [{ key: "causality", label: "Causality", type: "choice", value: r.causality ?? "", required: true, options: ADR_CAUSALITY.map((c) => ({ value: c, label: c })) }, { key: "assessment", label: "Assessment", type: "multiline", value: r.assessment ?? "", required: true }, { key: "outcome", label: "Outcome", type: "choice", value: r.outcome ?? "", options: [{ value: "", label: "—" }, ...ADR_OUTCOMES.map((c) => ({ value: c, label: c }))] }] as Field[] }] : []),
              ...(r.status === "assessed" ? [{ label: "Sent to DRAP", icon: "check" as const, op: "drap", args: { id: r.id }, fields: [{ key: "on", label: "Sent on", type: "date", value: localDate(), required: true }, { key: "ref", label: "DRAP reference", type: "text", required: true }] as Field[] }] : []),
            ],
          })),
        }],
      };
    }

    if (tab === "cd") {
      const [stock, staff, eps] = await Promise.all([cdStock(), hospitalStaffList(), listEpisodes({ status: "open", limit: 300 })]);
      const drugs = CONTROLLED_DRUGS.map((d) => ({ value: d, label: d }));
      const entryFields = (location: string, drug: string): Field[] => [
        { key: "location", label: "Location", type: "text", value: location, required: true, help: "Medical ward, OT, ICU…" },
        { key: "drug", label: "Drug", type: "choice", value: drug && CONTROLLED_DRUGS.includes(drug as never) ? drug : drug ? "Other" : "", required: true, options: drugs }, { key: "other", label: "If other, the drug", type: "text", value: drug && !CONTROLLED_DRUGS.includes(drug as never) ? drug : "" },
        { key: "type", label: "Entry", type: "choice", value: "receipt", required: true, options: Object.entries(CD_ENTRY_TYPES).map(([value, label]) => ({ value, label })) },
        { key: "qty", label: "Quantity", type: "number" }, { key: "counted", label: "Counted (for a stock count)", type: "number" },
        { key: "episode", label: "Patient (when given to a patient)", type: "choice", value: "", options: [{ value: "", label: "—" }, ...eps.filter((e) => e.type !== "opd").map((e) => ({ value: e.id, label: `${e.patient_name} · ${e.episode_no}` }))] },
        { key: "witness", label: "Witness (another nurse, doctor or pharmacist)", type: "choice", value: "", options: [{ value: "", label: "—" }, ...staff.map((s) => ({ value: s.id, label: s.name }))] },
        { key: "reference", label: "Pharmacy issue or requisition number (for a receipt)", type: "text" }, { key: "note", label: "Note", type: "text" },
      ];
      return {
        title: "Medicines", filters, actions: [{ label: "New entry", icon: "add", op: "cd", fields: entryFields("", "") }],
        sections: [{
          note: "Running balance per drug and location. Doses, wastage, returns and counts are witnessed by a second nurse, doctor or pharmacist.", empty: "No controlled drug entries yet.",
          rows: stock.map((s): Row => ({
            title: s.drug, detail: join(s.location, s.lastCount ? `Last count ${dmy(s.lastCount.entry_at.slice(0, 10))}` : "Never counted", s.discrepancy ? "The last count did not match" : null), amount: String(s.balance), pill: s.discrepancy ? { text: "Mismatch", tone: "bad" } : undefined,
            actions: [{ label: "New entry", icon: "add", op: "cd", fields: entryFields(s.location, s.drug) }, { label: "Register", icon: "box", op: "ledger", args: { location: s.location, drug: s.drug } }],
          })),
        }],
      };
    }

    if (tab === "fridges") {
      const logs = await listFridgeLogs(30);
      return {
        title: "Medicines", filters,
        actions: [{ label: "Record a reading", icon: "add", op: "fridge", fields: [{ key: "fridge", label: "Which fridge", type: "text", required: true }, { key: "temp", label: "Temperature (°C)", type: "number", required: true }, { key: "min", label: "Lowest (°C)", type: "number" }, { key: "max", label: "Highest (°C)", type: "number" }, { key: "action", label: "Action taken", type: "text", help: `Needed when outside ${FRIDGE_MIN_C}-${FRIDGE_MAX_C} °C: medicines moved, quarantined, engineer called.` }] }],
        sections: [{ title: "Readings, last 30 days", note: more(logs), empty: "No readings.", rows: shown(logs).map((l): Row => ({ title: `${l.fridge} · ${l.temp_c} °C`, detail: join(dmy(l.reading_at.slice(0, 10)), l.reading_at.slice(11, 16), l.min_c != null || l.max_c != null ? `${l.min_c ?? "—"} to ${l.max_c ?? "—"}` : null, l.by_name, l.action_taken), pill: l.in_range ? { text: "In range", tone: "good" } : { text: "Out of range", tone: "bad" } })) }],
      };
    }

    if (tab === "indicators") {
      const from = params.from || `${localDate().slice(0, 7)}-01`, to = params.to || localDate();
      const i = await medicineIndicators({ from, to });
      return {
        title: "Medicines", filters: [...filters, { key: "from", label: "From", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to }],
        sections: [
          { title: "Formulary", figures: [{ label: "Medicines in the formulary", value: String(i.formularyItems) }, { label: "Orders off the formulary", value: String(i.nonFormularyOrders) }, { label: "Inpatient orders", value: String(i.ordersTotal) }] },
          { title: "Antibiotics", figures: [{ label: "Antibiotic orders", value: String(i.antibioticOrders) }, { label: "Share of orders", value: pct(i.antibioticPct) }, { label: "Culture before antibiotic", value: pct(i.cultureBeforePct) }, { label: "Reserve orders", value: String(i.reserveOrders) }, { label: "Reserve approved in time", value: pct(i.reserveApprovedInTimePct) }, { label: "Reviewed by 72 hours", value: pct(i.reviewedBy72hPct) }, { label: "Median hours to review", value: i.medianHoursToReview == null ? "—" : String(i.medianHoursToReview) }] },
          { title: "Reactions, controlled drugs and fridges", figures: [{ label: "Reactions reported", value: String(i.adrReports) }, { label: "Serious", value: String(i.adrSerious) }, { label: "Serious not sent to DRAP", value: String(i.adrSeriousNotSent), strong: i.adrSeriousNotSent > 0 }, { label: "Controlled drug mismatches", value: String(i.cdDiscrepancies), strong: i.cdDiscrepancies > 0 }, { label: "Fridge readings", value: String(i.fridgeReadings) }, { label: "Out of range", value: String(i.fridgeOutOfRange), strong: i.fridgeOutOfRange > 0 }] },
          { title: "Fridges with no reading in 7 days", empty: "Every fridge has a recent reading.", rows: i.fridgesWithoutReading7d.map((f): Row => ({ title: f, pill: { text: "No reading", tone: "warn" } })) },
        ],
      };
    }

    const list = await stewardshipList();
    return {
      title: "Medicines", filters,
      sections: [{
        note: `Active Watch and Reserve antibiotics. Reserve antibiotics need a consultant's approval within ${RESERVE_APPROVAL_HOURS} hours; every one is reviewed at ${ABX_REVIEW_HOURS} hours.`, empty: "No active Watch or Reserve antibiotics.",
        rows: shown(list).map((r): Row => ({
          title: `${r.patient_name} · ${r.product_name}`,
          detail: join(r.mr_no, r.ward ?? r.episode_no, `${r.dose ?? ""} ${r.route ?? ""} ${r.frequency ?? ""}`.trim(), r.abx_class ? ABX_LABEL[r.abx_class] : null, r.abx_indication, r.abx_culture_sent ? "Culture sent" : "No culture", `Day ${Math.floor(r.hours_on / 24) + 1}`, r.abx_approved_at ? `Approved by ${r.abx_approved_by_name}` : null, r.abx_reviewed_at ? `Reviewed: ${r.abx_review_outcome}` : null),
          pill: r.approval_overdue ? { text: "Approval overdue", tone: "bad" } : r.review_due ? { text: "Review due", tone: "warn" } : undefined,
          open: { page: "/hospital/episodes/view", params: { id: r.episode_id } },
        })),
      }],
    };
  },
  ops: {
    addForm: { once: ONCE_AUDIT, async run(_s, _a, v) { await saveFormularyItem(null, formInput(v)); return { message: "Added." }; } },
    editForm: { async run(_s, a, v) { await saveFormularyItem(str(a.id), formInput(v)); return { message: "Saved." }; } },
    removeForm: { async run(_s, a, v) { await removeFormularyItem(str(a.id), str(v.reason)); return { message: "Removed." }; } },
    assess: { async run(_s, a, v) { await assessAdr(str(a.id), { causality: str(v.causality), assessment: str(v.assessment), outcome: strOrNull(v.outcome) }); return { message: "Assessed." }; } },
    drap: { async run(_s, a, v) { await submitAdrToDrap(str(a.id), { reportedOn: str(v.on), ref: str(v.ref) }); return { message: "Recorded." }; } },
    cd: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        await recordCdEntry({
          location: str(v.location), drug: str(v.drug) === "Other" ? str(v.other) : str(v.drug), type: str(v.type) as CdEntryType, qty: Number(v.qty) || 0, countedQty: numOrNull(v.counted),
          episodeId: strOrNull(v.episode), witnessStaffId: strOrNull(v.witness), reference: strOrNull(v.reference), note: strOrNull(v.note),
        });
        return { message: "Entered in the register." };
      },
    },
    ledger: {
      async run(_s, a) {
        const rows = await cdLedger(str(a.location), str(a.drug));
        const line = (e: (typeof rows)[number]) => `${dmy(e.entry_at.slice(0, 10))} ${CD_ENTRY_TYPES[e.entry_type as CdEntryType] ?? e.entry_type} ${e.qty > 0 ? "+" : ""}${e.qty} → ${e.balance_after}${e.witness_name ? ` (witness ${e.witness_name})` : ""}`;
        return { message: rows.length ? rows.slice(0, 12).map(line).join("\n") : "No entries." };
      },
    },
    fridge: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        await recordFridgeReading({ fridge: str(v.fridge), tempC: Number(v.temp), minC: numOrNull(v.min), maxC: numOrNull(v.max), actionTaken: strOrNull(v.action) });
        return { message: "Reading recorded." };
      },
    },
  },
};

const formInput = (v: Record<string, unknown>) => ({ genericName: str(v.generic), strengthForm: strOrNull(v.strength), category: strOrNull(v.category), restricted: v.restricted === true, approvalRef: strOrNull(v.approval), notes: strOrNull(v.notes) });

export const hospitalMedicinesPages = { "/hospital/medicines": medicines };
