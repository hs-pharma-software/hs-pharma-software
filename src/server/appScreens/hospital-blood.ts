/** A hospital's blood bank as the Android app's own screen: stock of units (receive,
 * record screening, release or discard), donors, open requests, reactions and
 * indicators. Issuing blood (crossmatch, issue, the bedside check and the
 * transfusion itself) stays on the website, where the two-person check is done.
 * The website's own functions (lib/repo/bloodBank.ts) do every check and save. */
import {
  bloodIndicators, createUnit, discardUnit, groupOf, listDonations, listDonors, listOpenRequests, listReactions, listUnits, recordUnitTesting, releaseUnit, saveDonor,
} from "../../lib/repo/bloodBank.ts";
import { ABO, COMPONENTS, RH, TTI_TESTS } from "../../config/bloodBank.ts";
import type { BbUnit } from "../../lib/types-hospital.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, numOrNull, shown, str, strOrNull, type Field, type Page, type Row, type Tone } from "./types";

const opts = (list: readonly string[]) => list.map((x) => ({ value: x, label: x }));
const UNIT: Record<string, { text: string; tone: Tone }> = {
  quarantine: { text: "Quarantine", tone: "warn" }, available: { text: "Available", tone: "good" }, reserved: { text: "Reserved", tone: "info" }, issued: { text: "With the ward", tone: "info" },
  transfused: { text: "Transfused", tone: "muted" }, discarded: { text: "Discarded", tone: "bad" },
};
const RESULT = [{ value: "", label: "Not tested" }, { value: "nonreactive", label: "Non-reactive" }, { value: "reactive", label: "Reactive" }];

const unitRow = (u: BbUnit): Row => ({
  title: `${u.unit_no} · ${u.component}`, detail: join(groupOf(u.abo, u.rh), `Expires ${dmy(u.expires_on)}`, u.volume_ml && `${u.volume_ml} ml`, u.supplier_name && `From ${u.supplier_name}`, u.storage, u.discard_reason && `Discarded: ${u.discard_reason}`),
  pill: u.expires_on < localDate() && u.status !== "discarded" && u.status !== "transfused" ? { text: "Expired", tone: "bad" } : UNIT[u.status],
  actions: u.status === "quarantine" ? [
    {
      label: "Record screening", icon: "edit", op: "screen", args: { id: u.id },
      fields: [
        { key: "abo", label: "ABO group", type: "choice", value: u.abo ?? "", required: true, options: opts(ABO) }, { key: "rh", label: "Rh type", type: "choice", value: u.rh ?? "", required: true, options: opts(RH) },
        ...TTI_TESTS.map(([k, label]): Field => ({ key: k, label, type: "choice", value: (u as unknown as Record<string, string | null>)[k] ?? "", options: RESULT })),
      ],
    },
    { label: "Release to stock", icon: "check", op: "release", args: { id: u.id }, confirm: "Release this unit to stock? Every screen must be non-reactive." },
    { label: "Discard", icon: "delete", danger: true, op: "discard", args: { id: u.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] },
  ] : u.status === "available" || u.status === "reserved" ? [{ label: "Discard", icon: "delete", danger: true, op: "discard", args: { id: u.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] }] : [],
});

const donorFields = (d: { name?: string; cnic?: string | null; phone?: string | null; gender?: string | null; dob?: string | null; abo?: string | null; rh?: string | null } | null): Field[] => [
  { key: "name", label: "Donor's name", type: "text", value: d?.name ?? "", required: true }, { key: "cnic", label: "CNIC", type: "text", value: d?.cnic ?? "" }, { key: "phone", label: "Mobile", type: "phone", value: d?.phone ?? "" },
  { key: "gender", label: "Gender", type: "choice", value: d?.gender ?? "", options: [{ value: "", label: "—" }, { value: "Male", label: "Male" }, { value: "Female", label: "Female" }] }, { key: "dob", label: "Date of birth", type: "date", value: d?.dob ?? "" },
  { key: "abo", label: "ABO group", type: "choice", value: d?.abo ?? "", options: [{ value: "", label: "Not known" }, ...opts(ABO)] }, { key: "rh", label: "Rh type", type: "choice", value: d?.rh ?? "", options: [{ value: "", label: "Not known" }, ...opts(RH)] },
];
const donorInput = (v: Record<string, unknown>) => ({ name: str(v.name), cnic: strOrNull(v.cnic), phone: strOrNull(v.phone), gender: strOrNull(v.gender), dob: strOrNull(v.dob), abo: strOrNull(v.abo), rh: strOrNull(v.rh) });

const blood: Page<S> = {
  menu: "/hospital/blood-bank",
  async view(_s, params) {
    const tab = params.tab || "stock";
    const filters: Field[] = [{ key: "tab", label: "Show", type: "choice", value: tab, options: [{ value: "stock", label: "Stock" }, { value: "requests", label: "Open requests" }, { value: "donors", label: "Donors" }, { value: "reactions", label: "Reactions" }, { value: "indicators", label: "Indicators" }] }];
    if (tab === "requests") {
      const rs = await listOpenRequests();
      return {
        title: "Blood Bank", filters, refresh: 60,
        sections: [{
          note: "Crossmatch, issue and the bedside transfusion check are done on the website.", empty: "No open requests.",
          rows: rs.map((r): Row => ({ title: `${r.patient_name} · ${r.component} × ${r.units_requested}`, detail: join(r.mr_no, r.episode_no, r.indication, groupOf(r.patient_abo, r.patient_rh), `${r.issued} issued`), pill: { text: r.urgency, tone: r.urgency === "Routine" ? "info" : "bad" }, open: { page: "/hospital/episodes/view", params: { id: r.episode_id } } })),
        }],
      };
    }
    if (tab === "donors") {
      const ds = await listDonors();
      const t = (params.q ?? "").toLowerCase();
      const list = ds.filter((d) => !t || `${d.name} ${d.donor_no} ${d.phone ?? ""} ${d.cnic ?? ""}`.toLowerCase().includes(t));
      const history = params.donor ? await listDonations(params.donor) : null;
      return {
        title: "Blood Bank", filters, search: "Donor name, number, mobile or CNIC",
        actions: [{ label: "Add donor", icon: "add", op: "donor", fields: donorFields(null) }],
        sections: [
          {
            note: more(list), empty: "No donors yet.",
            rows: shown(list).map((d): Row => ({
              title: `${d.donor_no} · ${d.name}`, detail: join(groupOf(d.abo, d.rh), d.phone, d.cnic), actions: [{ label: "Edit", icon: "edit", op: "donor", args: { id: d.id }, fields: donorFields(d) }, { label: "Donations", icon: "check", open: { page: "/hospital/blood-bank", params: { tab: "donors", donor: d.id } } }],
            })),
          },
          ...(history ? [{ title: "Donations", empty: "No donations.", rows: history.map((x): Row => ({ title: `${dmy(x.donated_at)} · ${x.donation_type}`, detail: join(x.hb && `Hb ${x.hb}`, x.weight_kg && `${x.weight_kg} kg`, x.bp, x.deferral_reason && `Deferred: ${x.deferral_reason}`), pill: x.eligible ? { text: "Gave blood", tone: "good" } : { text: "Deferred", tone: "warn" } })) }] : []),
        ],
      };
    }
    if (tab === "reactions") {
      const rs = await listReactions();
      return {
        title: "Blood Bank", filters,
        sections: [{ empty: "No reactions recorded.", rows: rs.map((r): Row => ({ title: `${r.patient_name} · ${r.reaction_type}`, detail: join(r.mr_no, r.unit_no, dmy(r.onset_at), r.symptoms, r.outcome), pill: { text: r.reported_to_authority ? `${r.severity} · reported` : r.severity, tone: r.reported_to_authority ? "muted" : "bad" } })) }],
      };
    }
    if (tab === "indicators") {
      const day = localDate();
      const from = params.from || `${day.slice(0, 8)}01`, to = params.to || day;
      const i = await bloodIndicators({ from, to });
      return {
        title: "Blood Bank", filters: [...filters, { key: "from", label: "From", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to }],
        sections: [
          { figures: [{ label: "Transfused", value: String(i.transfused), strong: true }, { label: "Reactions", value: `${i.reactions}${i.reactionRate !== null ? ` (${i.reactionRate}%)` : ""}` }, { label: "Discarded", value: `${i.discarded}${i.wastageRate !== null ? ` (${i.wastageRate}% wastage)` : ""}` }, { label: "Median time to issue", value: i.issueTatMedian === null ? "—" : `${i.issueTatMedian} min` }, { label: "Serious reactions not reported", value: String(i.seriousNotReported), strong: i.seriousNotReported > 0 }] },
          { title: "By component", rows: i.byComponent.map((c): Row => ({ title: c.component, amount: String(c.transfused), detail: c.share !== null ? `${c.share}%` : undefined })), empty: "Nothing transfused." },
        ],
      };
    }
    const units = await listUnits(params.status ? { status: params.status as BbUnit["status"] } : {});
    const t = (params.q ?? "").toLowerCase();
    const list = units.filter((u) => !t || `${u.unit_no} ${u.component} ${u.supplier_name ?? ""}`.toLowerCase().includes(t));
    const counts = (s: string) => String(units.filter((u) => u.status === s).length);
    return {
      title: "Blood Bank", filters: [...filters, { key: "status", label: "Unit status", type: "choice", value: params.status ?? "", options: [{ value: "", label: "All" }, ...Object.entries(UNIT).map(([value, x]) => ({ value, label: x.text }))] }], search: "Unit number or component",
      actions: [{
        label: "Receive unit from a blood centre", icon: "add", op: "receive",
        fields: [
          { key: "component", label: "Component", type: "choice", value: "Whole blood", required: true, options: opts(COMPONENTS) },
          { key: "supplier", label: "Blood centre", type: "text", required: true }, { key: "licence", label: "PBTA licence / MOU reference", type: "text", required: true }, { key: "unitNo", label: "Centre's unit number", type: "text", required: true },
          { key: "collected", label: "Collected on", type: "date", value: localDate(), required: true }, { key: "expires", label: "Expires on", type: "date", required: true },
          { key: "abo", label: "ABO group (as certified)", type: "choice", value: "", options: [{ value: "", label: "Not known" }, ...opts(ABO)] }, { key: "rh", label: "Rh type (as certified)", type: "choice", value: "", options: [{ value: "", label: "Not known" }, ...opts(RH)] },
          { key: "volume", label: "Volume (ml)", type: "number" }, { key: "storage", label: "Stored in", type: "text" },
        ],
      }],
      sections: [
        { figures: [{ label: "In quarantine", value: counts("quarantine") }, { label: "Available", value: counts("available"), strong: true }, { label: "Reserved", value: counts("reserved") }, { label: "With the ward", value: counts("issued") }] },
        { title: "Units", note: more(list), empty: "No units.", rows: shown(list).map(unitRow) },
      ],
    };
  },
  ops: {
    receive: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const u = await createUnit({ source: "received", component: str(v.component), supplierName: str(v.supplier), supplierLicence: str(v.licence), supplierUnitNo: str(v.unitNo), collectedOn: str(v.collected), expiresOn: str(v.expires), abo: strOrNull(v.abo), rh: strOrNull(v.rh), volumeMl: numOrNull(v.volume), storage: strOrNull(v.storage) });
        return { message: `${u.unit_no} received into quarantine.` };
      },
    },
    screen: {
      async run(_s, a, v) {
        const t: Record<string, string> = {};
        for (const [k] of TTI_TESTS) if (str(v[k])) t[k] = str(v[k]);
        await recordUnitTesting(str(a.id), { abo: str(v.abo), rh: str(v.rh), ...t } as Parameters<typeof recordUnitTesting>[1]);
        return { message: "Screening saved." };
      },
    },
    release: { async run(_s, a) { await releaseUnit(str(a.id)); return { message: "Released to stock." }; } },
    discard: { async run(_s, a, v) { await discardUnit(str(a.id), str(v.reason)); return { message: "Discarded." }; } },
    donor: {
      once: ONCE_AUDIT,
      async run(_s, a, v) { await saveDonor(strOrNull(a.id), donorInput(v)); return { message: "Saved." }; },
    },
  },
};

export const hospitalBloodPages = { "/hospital/blood-bank": blood };
