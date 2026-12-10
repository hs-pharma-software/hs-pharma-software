/** Finance reports and the Purchase Cell as the Android app's own screens:
 * profit and loss by department, insurance and episode, doctors' shares, the
 * purchase alerts (low stock, expiry, dead items, pending supply) and the bills
 * of services bought from vendors. The website's own functions do every
 * read and save (lib/repo/hospitalReports.ts, vendors.ts, dashboard.ts). */
import { PERIOD_LABEL, departmentPl, doctorShares, episodePl, insurancePl, type Period, type PlRow } from "../../lib/repo/hospitalReports.ts";
import { getExpiringSoonBatches, getLowStockProducts } from "../../lib/repo/dashboard.ts";
import { deadStock } from "../../lib/repo/stockReports.ts";
import { addDays } from "../../lib/repo/facility.ts";
import { bankLine, createServiceBill, deleteServiceBill, listServiceBills, listServiceTypes, listVendors, pendingSupply } from "../../lib/repo/vendors.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, num, numOrNull, pick, rs, shown, str, strOrNull, type Field, type Page, type Row } from "./types";

const TABS = [["opd", "OPD wise"], ["lab", "Lab wise"], ["radiology", "Radiology wise"], ["insurance", "Insurance wise"], ["episode", "Episode wise"], ["doctor", "Doctor share"]] as const;

const plRow = (r: PlRow, tab: string): Row => ({
  title: r.label,
  detail: join(r.sub, tab !== "episode" ? `${r.count} ${tab === "insurance" ? "visits" : "charges"}` : null, `Revenue ${rs(r.revenue)}`, `Doctor share ${rs(r.doctorShare)}`, `Staff share ${rs(r.staffShare)}`, tab === "episode" ? `Surgery expenses ${rs(r.otherCost)}` : null),
  amount: rs(r.profit), pill: r.profit < 0 ? { text: "Loss", tone: "bad" } : undefined,
});

const reports: Page<S> = {
  menu: "/hospital/finance/reports",
  async view(_s, params) {
    const tab = params.tab || "opd", period = (params.period || "day") as Period;
    const from = params.from || `${localDate().slice(0, 7)}-01`, to = params.to || localDate();
    const usesPeriod = tab === "opd" || tab === "lab" || tab === "radiology" || tab === "doctor";
    const filters: Field[] = [
      { key: "tab", label: "Report", type: "choice", value: tab, options: TABS.map(([value, label]) => ({ value, label })) },
      { key: "from", label: "From", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to },
      ...(usesPeriod ? [{ key: "period", label: "Show", type: "choice" as const, value: period, options: pick(PERIOD_LABEL) }] : []),
    ];
    const range = { from, to };
    if (tab === "doctor") {
      const list = await doctorShares(range, period);
      const total = list.reduce((a, r) => a + r.total, 0);
      return {
        title: "Profit / Loss Reports", filters,
        sections: [
          { figures: [{ label: "Doctors' shares", value: rs(total), strong: true }] },
          { note: more(list), empty: "No doctor shares in this period.", rows: shown(list).map((r): Row => ({ title: `${r.doctor} · ${r.period}`, detail: join(`Consultations ${rs(r.consultation)}`, `Services ${rs(r.services)}`, `Tests ordered ${rs(r.ordered)}`, `Surgery ${rs(r.surgery)}`), amount: rs(r.total) })) },
        ],
      };
    }
    const list = tab === "insurance" ? await insurancePl(range) : tab === "episode" ? await episodePl(range) : await departmentPl(tab as "opd" | "lab" | "radiology", range, period);
    const t = list.reduce((a, r) => ({ revenue: a.revenue + r.revenue, doctor: a.doctor + r.doctorShare, staff: a.staff + r.staffShare, profit: a.profit + r.profit }), { revenue: 0, doctor: 0, staff: 0, profit: 0 });
    return {
      title: "Profit / Loss Reports", filters,
      sections: [
        { note: "Revenue is what was charged; shares are paid out to doctors and staff.", figures: [{ label: "Revenue", value: rs(t.revenue) }, { label: "Doctor share", value: rs(t.doctor) }, { label: "Staff share", value: rs(t.staff) }, { label: "Profit", value: rs(t.profit), strong: true }] },
        { note: more(list), empty: "Nothing in this period.", rows: shown(list).map((r) => plRow(r, tab)) },
      ],
    };
  },
  ops: {},
};

const cell: Page<S> = {
  menu: "/hospital/purchase-cell",
  async view() {
    const today = localDate();
    const [low, dead, expiring, pending] = await Promise.all([getLowStockProducts(50).catch(() => []), deadStock(addDays(today, -30)).catch(() => []), getExpiringSoonBatches(90, 50).catch(() => []), pendingSupply()]);
    const expired = expiring.filter((e) => e.expiry_date <= today).length;
    return {
      title: "Purchase Cell",
      sections: [
        { figures: [{ label: "Low stock", value: String(low.length), strong: low.length > 0 }, { label: "Dead items (30 days)", value: String(dead.length) }, { label: "Expiring in 90 days", value: String(expiring.length), strong: expiring.length > 0 }, { label: "Orders not supplied", value: String(pending.reduce((a, p) => a + p.orders, 0)) }] },
        { title: "Low stock", empty: "No product is low.", rows: low.map((r): Row => ({ title: r.name, detail: r.max_stock_qty ? `of ${r.max_stock_qty}` : undefined, amount: `${r.avail_qty} left`, pill: { text: "Low", tone: "warn" } })) },
        { title: "Expiry alert (90 days)", note: expired ? `${expired} already expired` : undefined, empty: "Nothing expiring soon.", rows: expiring.map((r): Row => ({ title: `${r.product_name}${r.batch_no ? ` · ${r.batch_no}` : ""}`, detail: `Expires ${dmy(r.expiry_date)}`, amount: String(r.qty), pill: r.expiry_date <= today ? { text: "Expired", tone: "bad" } : { text: "Soon", tone: "warn" } })) },
        { title: "Dead items (no use in 30 days)", empty: "No dead items.", rows: dead.slice(0, 50).map((r): Row => ({ title: r.name, detail: `${r.qty} in stock`, amount: rs(r.cost) })) },
        { title: "Suppliers' pending supply", empty: "Every order has been supplied.", rows: pending.map((p): Row => ({ title: p.supplier_name, detail: join(`${p.orders} order${p.orders === 1 ? "" : "s"}`, `since ${dmy(p.oldest)}`), amount: p.estimated ? rs(p.estimated) : undefined, pill: { text: "Pending", tone: "warn" } })) },
      ],
    };
  },
  ops: {},
};

const services: Page<S> = {
  menu: "/hospital/purchase-cell/services",
  async view(_s, params) {
    const from = params.from || `${localDate().slice(0, 7)}-01`, to = params.to || localDate(), status = (params.status ?? "") as "" | "unpaid" | "paid";
    const [list, vendors, types] = await Promise.all([listServiceBills({ from, to, status }), listVendors("", "vendor"), listServiceTypes()]);
    const sum = list.reduce((a, r) => ({ total: a.total + Number(r.total), balance: a.balance + Number(r.balance) }), { total: 0, balance: 0 });
    return {
      title: "Service Bills",
      filters: [{ key: "from", label: "From", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to }, { key: "status", label: "Bills", type: "choice", value: status, options: [{ value: "", label: "All" }, { value: "unpaid", label: "Unpaid" }, { value: "paid", label: "Paid" }] }],
      actions: [{
        label: "New service bill", icon: "add", op: "add",
        fields: [
          { key: "vendor", label: "Vendor", type: "choice", required: true, options: vendors.map((v) => ({ value: v.id, label: v.name, detail: join(v.vendor_no, bankLine(v)) })), help: vendors.length ? undefined : "No vendors yet: add one in Suppliers (type Vendor)." },
          { key: "invoice", label: "Vendor's invoice number", type: "text" }, { key: "type", label: "Service type", type: "choice", value: "", options: [{ value: "", label: "—" }, ...types.map((t) => ({ value: t.name, label: t.name }))] },
          { key: "date", label: "Date", type: "date", value: localDate() }, { key: "description", label: "Description", type: "multiline" },
          { key: "amount", label: "Amount (Rs)", type: "number", required: true }, { key: "tax", label: "Tax charged (Rs)", type: "number" }, { key: "discount", label: "Discount (Rs)", type: "number" },
        ],
      }],
      sections: [
        { figures: [{ label: "Total", value: rs(sum.total) }, { label: "Unpaid", value: rs(sum.balance), strong: sum.balance > 0 }] },
        {
          note: more(list), empty: "No service bills.",
          rows: shown(list).map((b): Row => ({
            title: `${b.bill_no} · ${b.vendor_name}`, detail: join(dmy(b.date), b.vendor_invoice_no && `Inv ${b.vendor_invoice_no}`, b.service_type, b.description, `Amount ${rs(num(b.amount))}`, Number(b.tax) ? `Tax ${rs(num(b.tax))}` : null, Number(b.discount) ? `Discount ${rs(num(b.discount))}` : null),
            amount: rs(num(b.total)), pill: Number(b.balance) > 0 ? { text: `${rs(num(b.balance))} due`, tone: "bad" } : { text: "Paid", tone: "good" },
            actions: Number(b.paid) === 0 ? [{ label: "Delete", icon: "delete", danger: true, op: "delete", args: { id: b.id }, confirm: `Delete bill ${b.bill_no} of ${b.vendor_name}?` }] : [],
          })),
        },
      ],
    };
  },
  ops: {
    add: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        await createServiceBill({ vendorId: str(v.vendor), vendorInvoiceNo: strOrNull(v.invoice), serviceType: strOrNull(v.type), description: strOrNull(v.description), date: str(v.date) || localDate(), amount: Number(v.amount), tax: numOrNull(v.tax) ?? 0, discount: numOrNull(v.discount) ?? 0 });
        return { message: "Service bill saved. It goes to Finance for payment." };
      },
    },
    delete: { async run(_s, a) { await deleteServiceBill(str(a.id)); return { message: "Deleted." }; } },
  },
};

export const hospitalReportPages = { "/hospital/finance/reports": reports, "/hospital/purchase-cell": cell, "/hospital/purchase-cell/services": services };
