/** A hospital's money pages as the Android app's own screens: the Finance
 * overview, paying vendors' bills, and insurance claims. The website's own
 * functions (lib/repo/cashClosing.ts, vendorPayments.ts, hospitalInsurance.ts)
 * do every read and save, including who may pay or claim. */
import { financeOverview } from "../../lib/repo/cashClosing.ts";
import { VENDOR_PAY_METHODS, payVendorBill, pendingVendorBills, recentVendorPayments, vendorPaymentSummary, type VendorDocType, type VendorPayMethod } from "../../lib/repo/vendorPayments.ts";
import { CLAIM_STATUSES, claimLabel, type ClaimStatus } from "../../lib/repo/insurance.ts";
import { insuredEpisodes, setHospitalClaim } from "../../lib/repo/hospitalInsurance.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, num, pick, rs, shown, str, strOrNull, type Page, type Row, type Tone } from "./types";

const VISIT: Record<string, string> = { opd: "OPD", ipd: "Admissions", emergency: "Emergency" };

const overview: Page<S> = {
  menu: "/hospital/finance",
  async view(_s, params) {
    const day = localDate();
    const from = params.from || day, to = params.to || day;
    const [ov, vendors] = await Promise.all([financeOverview({ from, to }), vendorPaymentSummary({ from, to }).catch(() => null)]);
    const t = ov.totals;
    return {
      title: "Finance", refresh: 120,
      filters: [{ key: "from", label: "From", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to }],
      sections: [
        {
          title: "Collected",
          figures: [
            { label: "Net collected", value: rs(t.net), strong: true }, { label: "Cash", value: rs(t.cash) }, { label: "Card / online / bank", value: rs(t.card + t.online + t.bank) }, { label: "Refunds", value: rs(t.refunds) },
            { label: "Billed in the period", value: rs(ov.billed) }, { label: "Still owed by patients", value: rs(ov.outstandingTotal), strong: ov.outstandingTotal > 0 },
            { label: "Closings to verify", value: `${ov.closingsPending}${ov.closingsShort ? ` (${ov.closingsShort} short)` : ""}`, strong: ov.closingsShort > 0 },
          ],
        },
        ...(vendors ? [{ title: "Vendor payments", figures: [{ label: "Bills waiting", value: String(vendors.pending), strong: vendors.pending > 0 }, { label: "Owed to vendors", value: rs(vendors.pendingTotal) }, { label: "Paid in the period", value: rs(vendors.paidTotal) }] }] : []),
        { title: "By visit type", rows: ov.byVisitType.map((v): Row => ({ title: VISIT[v.type] ?? v.type, amount: rs(v.net) })), empty: "Nothing collected." },
        { title: "Billed by department", rows: ov.billedByDepartment.map((d): Row => ({ title: d.department, amount: rs(d.billed) })), empty: "Nothing billed." },
        { title: "By receptionist", rows: ov.byReceiver.map((r): Row => ({ title: r.name, detail: join(`${r.totals.count} entries`, r.openCount > 0 && `Not yet closed: ${rs(r.openCash)} cash (${r.openCount})`), amount: rs(r.totals.net) })), empty: "Nothing collected." },
        { title: "By day", rows: ov.byDay.map((d): Row => ({ title: dmy(d.day), detail: `${d.totals.count} entries`, amount: rs(d.totals.net) })), empty: "Nothing collected." },
        {
          title: "Still owed by patients", note: more(ov.outstanding), empty: "Nobody owes anything.",
          rows: shown(ov.outstanding).filter((o) => o.balance > 0.5).map((o): Row => ({ title: o.patient_name ?? "", detail: join(o.episode_no, o.mr_no, VISIT[o.type] ?? o.type), amount: rs(o.balance), pill: o.status === "open" ? undefined : { text: "Discharged", tone: "muted" }, open: { page: "/hospital/episodes/view", params: { id: o.episode_id } } })),
        },
      ],
    };
  },
  ops: {},
};

const vendorPayments: Page<S> = {
  menu: "/hospital/finance/vendor-payments",
  async view(_s, params) {
    const [bills, recent] = await Promise.all([pendingVendorBills(params.q ?? ""), recentVendorPayments(15)]);
    const owed = bills.reduce((a, b) => a + b.balance, 0);
    return {
      title: "Vendor Payments", search: "Find vendor, vendor no or bill", refresh: 120,
      sections: [
        { figures: [{ label: "Bills waiting", value: String(bills.length), strong: bills.length > 0 }, { label: "Owed to vendors", value: rs(owed), strong: true }] },
        {
          title: "Waiting to be paid", note: more(bills), empty: "No bills waiting for payment.",
          rows: shown(bills).map((b): Row => ({
            title: `${b.vendorName} · ${b.no}`, detail: join(dmy(b.date), b.detail, b.vendorNo, b.iban && join(b.bankTitle, b.bankName, b.iban), `Total ${rs(b.total)}`, b.paid > 0 && `Paid ${rs(b.paid)}`), amount: rs(b.balance), pill: { text: "Owed", tone: "bad" },
            actions: [{
              label: "Pay", icon: "money", op: "pay", args: { type: b.docType, id: b.docId },
              fields: [
                { key: "full", label: `Pay the whole balance (${rs(b.balance)})`, type: "switch", value: true },
                { key: "amount", label: "Or part payment (Rs)", type: "number", help: "Used when the switch above is off." },
                { key: "method", label: "How", type: "choice", value: "bank", required: true, options: pick(VENDOR_PAY_METHODS) },
                { key: "reference", label: "Reference (transfer or cheque no)", type: "text" }, { key: "dated", label: "Date", type: "date", value: localDate(), required: true }, { key: "notes", label: "Notes", type: "text" },
              ],
            }],
          })),
        },
        { title: "Last payments", empty: "No payments yet.", rows: recent.map((p): Row => ({ title: p.vendor_name ?? "—", detail: join(dmy(p.dated), VENDOR_PAY_METHODS[p.method as VendorPayMethod] ?? p.method, p.reference, p.paid_by_name), amount: rs(p.amount) })) },
      ],
    };
  },
  ops: {
    pay: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        await payVendorBill({ docType: str(a.type) as VendorDocType, docId: str(a.id), full: v.full !== false, amount: v.full === false ? num(v.amount) : null, method: (str(v.method) || "bank") as VendorPayMethod, reference: strOrNull(v.reference), dated: strOrNull(v.dated), notes: strOrNull(v.notes) });
        return { message: "Payment recorded." };
      },
    },
  },
};

const CLAIM_TONE: Record<ClaimStatus, Tone> = { not_claimed: "muted", sent: "info", in_process: "warn", paid: "good", unpaid: "bad" };

const insurance: Page<S> = {
  menu: "/hospital/finance/insurance",
  async view(_s, params) {
    const status = (params.status ?? "") as ClaimStatus | "";
    const t = (params.q ?? "").toLowerCase();
    const all = await insuredEpisodes();
    const list = all.filter((r) => (!status || r.status === status) && (!t || `${r.patientName} ${r.mrNo ?? ""} ${r.policyNo ?? ""} ${r.companyName}`.toLowerCase().includes(t)));
    const byCompany = new Map<string, { pending: number; paid: number; cases: number }>();
    for (const r of all) {
      const c = byCompany.get(r.companyName) ?? { pending: 0, paid: 0, cases: 0 };
      c.cases++;
      if (r.status === "paid") c.paid += r.cover; else c.pending += r.cover;
      byCompany.set(r.companyName, c);
    }
    return {
      title: "Insurance Payments", search: "Patient, MR, policy or company", refresh: 120,
      filters: [{ key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, ...CLAIM_STATUSES.map((s) => ({ value: s.id, label: s.label }))] }],
      sections: [
        { title: "Insurance companies", rows: [...byCompany].map(([name, c]): Row => ({ title: name, detail: `${c.cases} cases · pending ${rs(c.pending)} · paid ${rs(c.paid)}` })), empty: "No insured patients." },
        {
          title: "Insured bills", note: more(list), empty: "No insured bills.",
          rows: shown(list).map((r): Row => ({
            title: r.patientName, detail: join(r.companyName, r.policyNo, r.episodeNo, dmy(r.date), `Bill ${rs(r.total)}`, `Patient ${rs(r.patientShare)}`, r.claimRef && `Ref ${r.claimRef}`), amount: rs(r.cover), pill: { text: claimLabel(r.status), tone: CLAIM_TONE[r.status] },
            open: { page: "/hospital/episodes/view", params: { id: r.episodeId } },
            actions: [{ label: "Set claim status", icon: "edit", op: "claim", args: { id: r.episodeId }, fields: [{ key: "status", label: "Status", type: "choice", value: r.status, required: true, options: CLAIM_STATUSES.map((s) => ({ value: s.id, label: s.label })) }, { key: "ref", label: "Claim reference", type: "text", value: r.claimRef ?? "" }] }],
          })),
        },
      ],
    };
  },
  ops: { claim: { async run(_s, a, v) { await setHospitalClaim([str(a.id)], str(v.status) as ClaimStatus, strOrNull(v.ref)); return { message: "Saved." }; } } },
};

export const hospitalPayablePages = { "/hospital/finance": overview, "/hospital/finance/vendor-payments": vendorPayments, "/hospital/finance/insurance": insurance };
