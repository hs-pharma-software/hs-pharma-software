/** Episode bills as the Android app's own screen: every bill with its discount,
 * paid amount and balance, and the discount edit with its reason. The website's
 * own functions (lib/repo/episodeBills.ts) check who may change a discount. */
import { billLines, listEpisodeBills, pctForAmount, setBillDiscounts } from "../../lib/repo/episodeBills.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, type S } from "./website-module";
import { dmy, more, num, rs, shown, str, type Field, type Page, type Row } from "./types";

const TYPE: Record<string, string> = { opd: "OPD", ipd: "Admission", emergency: "Emergency" };

const billing: Page<S> = {
  menu: "/hospital/billing",
  async view(_s, params) {
    if (params.bill) {
      const all = await listEpisodeBills({ from: "2000-01-01", to: "2100-01-01", search: params.no ?? "" });
      const bill = all.find((b) => b.id === params.bill);
      if (!bill) throw new Error("Bill not found.");
      const lines = await billLines(bill.id);
      const open = lines.filter((l) => !l.locked);
      return {
        title: `Bill · ${bill.episode_no}`,
        actions: open.length ? [{
          label: "Edit discount", icon: "edit", op: "discount", args: { id: bill.id },
          fields: [
            { key: "whole", label: "Discount on the whole bill (Rs)", type: "number", help: "Spreads the same percent over every open line. Leave empty to set each line below." },
            ...open.map((l): Field => ({ key: `l_${l.id}`, label: `${l.description} (${l.qty} × ${rs(l.rate)}), discount %`, type: "number", value: l.discount_pct ?? 0 })),
            { key: "reason", label: "Reason", type: "text", required: true, help: "Why the bill is changed. It is kept with the bill." },
          ],
        }] : [],
        sections: [
          { figures: [{ label: "Total", value: rs(bill.total) }, { label: "Discount", value: rs(bill.discount) }, { label: "Paid", value: rs(bill.paid) }, { label: "Balance", value: rs(bill.balance), strong: bill.balance > 0 }] },
          {
            title: `${bill.patient_name ?? ""} · ${bill.mr_no ?? ""}`, note: join(TYPE[bill.type] ?? bill.type, dmy(bill.date), bill.doctor_name, bill.department), empty: "No charges.",
            rows: lines.map((l): Row => ({ title: l.description, detail: join(`${l.qty} × ${rs(l.rate)}`, l.discount_pct ? `${l.discount_pct}% off` : null, l.locked ? "On a surgery invoice: change it there" : null), amount: rs(l.amount) })),
          },
        ],
      };
    }
    const from = params.from || `${localDate().slice(0, 7)}-01`, to = params.to || localDate(), type = params.type ?? "", status = (params.status || "all") as "all" | "unpaid" | "paid";
    const list = await listEpisodeBills({ from, to, type, status, search: params.q ?? "" });
    const sum = list.reduce((a, r) => ({ total: a.total + r.total, discount: a.discount + r.discount, paid: a.paid + r.paid, balance: a.balance + r.balance }), { total: 0, discount: 0, paid: 0, balance: 0 });
    return {
      title: "Episode Bills", search: "Patient, MR or episode no",
      filters: [
        { key: "from", label: "From", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to },
        { key: "type", label: "Type", type: "choice", value: type, options: [{ value: "", label: "All" }, { value: "opd", label: "OPD" }, { value: "emergency", label: "Emergency" }, { value: "ipd", label: "Admission" }] },
        { key: "status", label: "Bills", type: "choice", value: status, options: [{ value: "all", label: "All" }, { value: "unpaid", label: "With balance" }, { value: "paid", label: "Paid" }] },
      ],
      sections: [
        { figures: [{ label: "Bills", value: String(list.length) }, { label: "Total", value: rs(sum.total) }, { label: "Discount", value: rs(sum.discount) }, { label: "Paid", value: rs(sum.paid) }, { label: "Balance", value: rs(sum.balance), strong: sum.balance > 0 }] },
        {
          note: more(list), empty: "No bills.",
          rows: shown(list).map((b): Row => ({
            title: `${b.patient_name ?? "—"} · ${b.episode_no}`, detail: join(b.mr_no, TYPE[b.type] ?? b.type, dmy(b.date), b.doctor_name, b.department, `Total ${rs(b.total)}`, b.discount ? `Discount ${rs(b.discount)}` : null, `Paid ${rs(b.paid)}`),
            amount: rs(b.balance), pill: b.balance > 0 ? { text: "Balance", tone: "bad" } : { text: "Paid", tone: "good" }, open: { page: "/hospital/billing", params: { bill: b.id, no: b.episode_no } },
          })),
        },
      ],
    };
  },
  ops: {
    discount: {
      async run(_s, a, v) {
        const id = str(a.id);
        const open = (await billLines(id)).filter((l) => !l.locked);
        const whole = num(v.whole);
        const pct = whole > 0 ? pctForAmount(open, whole) : null;
        await setBillDiscounts(id, Object.fromEntries(open.map((l) => [l.id, pct ?? num(v[`l_${l.id}`])])), str(v.reason));
        return { message: "Discount saved." };
      },
    },
  },
};

export const hospitalBillingPages = { "/hospital/billing": billing };
