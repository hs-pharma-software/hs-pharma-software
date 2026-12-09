/** A hospital's cash pages as the Android app's own screens: a receptionist's own
 * cash and closing of the day, every collection, and the day closings an
 * accountant verifies. The website's own functions (lib/repo/cashClosing.ts)
 * do every read and save. */
import {
  closeMyDay, collectionsByDepartment, DEPT_LABEL, DEPT_ORDER, listClosings, listCollections, METHOD_LABEL, myClosings, myOpenCollections, totalsOf, verifyClosing,
  closingPayments, type CashClosing, type PaymentRow, type Totals,
} from "../../lib/repo/cashClosing.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, num, rs, shown, str, type Page, type Row, type Section } from "./types";

const cut = (at: string | null | undefined) => (at ?? "").replace("T", " ").slice(0, 16);

const totalFigures = (t: Totals, expected?: number): Section["figures"] => [
  { label: "Entries", value: String(t.count) },
  { label: "Cash", value: rs(t.cash) }, { label: "Card", value: rs(t.card) }, { label: "QR payment", value: rs(t.online) }, { label: "Bank transfer", value: rs(t.bank) },
  { label: "Refunds", value: rs(t.refunds) },
  { label: "Net", value: rs(t.net), strong: true },
  ...(expected === undefined ? [] : [{ label: "Cash to hand in", value: rs(expected), strong: true }]),
];

const paymentRow = (r: PaymentRow): Row => ({
  title: r.patient_name ?? "", detail: join(cut(r.received_at), r.episode_no, r.notes, r.reference, METHOD_LABEL[r.method] ?? r.method, r.received_by_name),
  amount: `${r.type === "refund" ? "−" : ""}${rs(r.amount)}`,
  pill: r.type === "refund" ? { text: "Refund", tone: "bad" } : r.closing_id ? { text: "Closed", tone: "good" } : r.received_by ? { text: "Not closed", tone: "warn" } : undefined,
  open: { page: "/hospital/episodes/view", params: { id: r.episode_id } },
});

const closingRow = (c: CashClosing, actions: Row["actions"] = []): Row => ({
  title: `${c.closing_no} · ${c.user_name}`, detail: join(c.desk, `${cut(c.from_at)} to ${cut(c.to_at)}`, `${c.payments_count} entries`, c.note, c.status === "verified" && c.verified_by_name && `Verified by ${c.verified_by_name}`),
  amount: rs(c.net_total),
  pill: c.status === "verified" ? { text: "Verified", tone: "good" } : c.difference < 0 ? { text: `Short ${rs(-c.difference)}`, tone: "bad" } : c.difference > 0 ? { text: `Extra ${rs(c.difference)}`, tone: "warn" } : { text: "Waiting", tone: "warn" },
  open: { page: "/hospital/my-cash", params: { closing: c.id } },
  actions,
});

const myCash: Page<S> = {
  menu: "/hospital/my-cash",
  async view(_s, params) {
    if (params.closing) {
      const c = [...(await myClosings(200))].find((x) => x.id === params.closing);
      const pays = c ? await closingPayments(c.id) : [];
      return {
        title: c ? c.closing_no : "Closing",
        sections: [
          ...(c ? [{ figures: [{ label: "Net", value: rs(c.net_total), strong: true }, { label: "Cash expected", value: rs(c.cash - c.refunds) }, { label: "Cash counted", value: rs(c.counted_cash) }, { label: "Difference", value: rs(c.difference), strong: c.difference !== 0 }, { label: "Handed to", value: c.handed_to ?? "" }].filter((f) => f.value !== "") }] : []),
          { title: "Payments", note: more(pays), empty: "Nothing.", rows: shown(pays).map(paymentRow) },
        ],
      };
    }
    const open = await myOpenCollections();
    const closings = await myClosings(30);
    const byDept = await collectionsByDepartment(open.rows);
    return {
      title: "My Cash", refresh: 60,
      actions: open.rows.length ? [{
        label: "Close my day", icon: "check", op: "close",
        fields: [
          { key: "counted", label: `Cash counted (expected ${rs(open.expectedCash)})`, type: "number", required: true },
          { key: "handed_to", label: "Handed to", type: "text" },
          { key: "note", label: "Note", type: "text", help: "Needed when the cash counted is not what was expected." },
        ],
      }] : [],
      sections: [
        { title: "Since my last closing", figures: open.rows.length ? totalFigures(open.totals, open.expectedCash) : undefined, empty: "Nothing collected since your last closing." },
        ...(open.rows.length ? [
          { title: "By department", figures: DEPT_ORDER.filter((d) => byDept[d]).map((d) => ({ label: DEPT_LABEL[d], value: rs(byDept[d]) })) },
          { title: "Payments", note: more(open.rows), rows: shown([...open.rows].reverse()).map(paymentRow) },
        ] : []),
        { title: "My closings", empty: "No closings yet.", rows: closings.map((c) => closingRow(c)) },
      ],
    };
  },
  ops: {
    close: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const c = await closeMyDay({ countedCash: num(v.counted), handedTo: str(v.handed_to), note: str(v.note) });
        return { message: `${c.closing_no} closed. ${c.difference === 0 ? "Cash matches." : `Difference Rs ${c.difference}.`}` };
      },
    },
  },
};

const collections: Page<S> = {
  menu: "/hospital/finance/collections",
  async view(s, params) {
    const day = localDate();
    const from = params.from || day, to = params.to || day, method = params.method ?? "", by = params.by ?? "";
    const all = await listCollections({ from, to });
    const receivers = [...new Map(all.map((r) => [r.received_by ?? "__none", r.received_by_name ?? "Not recorded"])).entries()];
    const rows = all.filter((r) => (!by || (r.received_by ?? "__none") === by) && (!method || r.method === method));
    const t = totalsOf(rows);
    void s;
    return {
      title: "Collections", refresh: 60,
      filters: [
        { key: "from", label: "From", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to },
        { key: "by", label: "Taken by", type: "choice", value: by, options: [{ value: "", label: "Everyone" }, ...receivers.map(([value, label]) => ({ value, label }))] },
        { key: "method", label: "Method", type: "choice", value: method, options: [{ value: "", label: "All" }, ...Object.entries(METHOD_LABEL).map(([value, label]) => ({ value, label }))] },
      ],
      sections: [{ figures: totalFigures(t) }, { title: "Entries", note: more(rows), empty: "No collections.", rows: shown(rows).map(paymentRow) }],
    };
  },
  ops: {},
};

const closings: Page<S> = {
  menu: "/hospital/finance/closings",
  async view(_s, params) {
    const day = localDate();
    const from = params.from || `${day.slice(0, 8)}01`, to = params.to || day, status = (params.status ?? "") as CashClosing["status"] | "";
    const rows = await listClosings({ from, to, status });
    const net = rows.reduce((a, c) => a + c.net_total, 0), counted = rows.reduce((a, c) => a + c.counted_cash, 0);
    return {
      title: "Day Closings", refresh: 60,
      filters: [
        { key: "from", label: "From", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to },
        { key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, { value: "submitted", label: "Waiting for verification" }, { value: "verified", label: "Verified" }] },
      ],
      sections: [
        { figures: [{ label: "Closings", value: String(rows.length) }, { label: "Net", value: rs(net), strong: true }, { label: "Cash counted", value: rs(counted) }] },
        {
          note: more(rows), empty: "No closings in this period.",
          rows: shown(rows).map((c) => closingRow(c, c.status === "submitted" ? [{ label: "Verify cash received", icon: "check", op: "verify", args: { id: c.id }, fields: [{ key: "note", label: `Cash received Rs ${rs(c.counted_cash)}. Note`, type: "text" }] }] : [])).map((r, i) => ({ ...r, detail: join(r.detail, dmy(shown(rows)[i].to_at.slice(0, 10))), open: undefined })),
        },
      ],
    };
  },
  ops: { verify: { async run(_s, a, v) { await verifyClosing(str(a.id), str(v.note)); return { message: "Verified." }; } } },
};

export const hospitalFinancePages = { "/hospital/my-cash": myCash, "/hospital/finance/collections": collections, "/hospital/finance/closings": closings };
