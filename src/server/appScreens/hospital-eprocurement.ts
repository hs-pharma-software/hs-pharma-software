/** eProcurement as the Android app's own screen: ask vendors for rates, compare
 * what they quoted, issue the purchase orders. A special service the Super Admin
 * switches on per hospital. The website's own functions (lib/repo/purchaseOrders.ts)
 * do every check. Printing an order and adding vendors from other hospitals' lists
 * stay on the website. */
import {
  PO_STATUS_LABEL, RFQ_KIND_LABEL, RFQ_STATUS_LABEL, cancelPurchaseOrder, cancelRfq, createRfq, ensureProduct, eprocurementActive, getPurchaseOrder, getRfq, issuePurchaseOrders, listPurchaseOrders, listRfqs,
  lowestBids, quoteFor, type PoStatus, type RfqStatus,
} from "../../lib/repo/purchaseOrders.ts";
import { eprocurementAction, type VendorOption } from "../vendorPortal.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, num, rs, shown, str, strOrNull, type Field, type Page, type Row, type Tone } from "./types";

const RFQ_TONE: Record<RfqStatus, Tone> = { open: "warn", awarded: "good", cancelled: "muted" };
const PO_TONE: Record<PoStatus, Tone> = { issued: "info", invoiced: "good", cancelled: "muted" };

/** One product per line: "Name, quantity, unit" (quantity and unit are optional; the unit follows the quantity). */
function parseLines(text: string) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name, qty, uom] = l.split(",").map((x) => x.trim());
    return { productName: name, qty: qty ? Number(qty) : 1, uom: uom || "Nos" };
  });
}

const page: Page<S> = {
  menu: "/hospital/purchase-cell/eprocurement",
  async view(s, params) {
    if (!eprocurementActive()) return { title: "eProcurement", sections: [{ note: "eProcurement is not active for this hospital. Contact MAVIN.pk to switch it on." }] };

    if (params.rfq) {
      const d = await getRfq(params.rfq);
      if (!d) throw new Error("Request not found.");
      const best = lowestBids(d);
      const open = d.rfq.status === "open";
      const quoted = d.vendors.filter((v) => v.status !== "declined");
      const award: Field[] = d.items.map((it) => ({
        key: `a_${it.id}`, label: `${it.product_name} × ${num(it.qty)} ${it.uom ?? ""}`.trim(), type: "choice", value: best[it.id] ?? "",
        options: [{ value: "", label: "Not ordered" }, ...quoted.filter((v) => quoteFor(d, it.id, v.vendor_id)).map((v) => ({ value: v.vendor_id, label: v.vendor_name, detail: rs(Number(quoteFor(d, it.id, v.vendor_id)!.rate)) }))],
        help: best[it.id] ? "The lowest rate is chosen. Change it if you want another vendor." : "Nobody has quoted this item yet.",
      }));
      return {
        title: d.rfq.rfq_no,
        actions: open ? [
          ...(d.vendors.some((v) => v.status === "quoted") ? [{ label: "Issue purchase orders", icon: "check" as const, op: "issue", args: { id: d.rfq.id }, fields: [...award, { key: "note", label: "Note on the orders", type: "text" } as Field] }] : []),
          { label: "Cancel request", icon: "delete" as const, danger: true, op: "cancelRfq", args: { id: d.rfq.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] as Field[] },
        ] : [],
        sections: [
          { figures: [{ label: "Vendors asked", value: String(d.vendors.length) }, { label: "Quoted", value: String(d.vendors.filter((v) => v.status === "quoted" || v.status === "awarded" || v.status === "not_awarded").length) }], note: join(RFQ_KIND_LABEL[d.rfq.kind], d.rfq.title, d.rfq.due_date && `Rates by ${dmy(d.rfq.due_date)}`, d.rfq.note) },
          {
            title: "Items and the rates quoted", empty: "No items.",
            rows: d.items.map((it): Row => {
              const bids = d.vendors.map((v) => { const q = quoteFor(d, it.id, v.vendor_id); return v.status === "declined" ? `${v.vendor_name}: declined` : q ? `${v.vendor_name}: ${rs(Number(q.rate))}${q.offered_spec ? ` (${q.offered_spec})` : ""}` : `${v.vendor_name}: no rate`; });
              return { title: `${it.product_name} × ${num(it.qty)} ${it.uom ?? ""}`.trim(), detail: join(it.specification, ...bids) };
            }),
          },
          { title: "Vendors", rows: d.vendors.map((v): Row => ({ title: v.vendor_name, detail: join(v.vendor_no, v.delivery_days ? `${v.delivery_days} days to deliver` : null), pill: { text: v.status.replace("_", " "), tone: v.status === "declined" ? "bad" : v.status === "quoted" || v.status === "awarded" ? "good" : "muted" } })) },
          { title: "Orders issued", empty: "None yet.", rows: d.orders.map((o): Row => ({ title: `${o.po_no} · ${o.vendor_name ?? ""}`, amount: rs(o.total), pill: { text: PO_STATUS_LABEL[o.status], tone: PO_TONE[o.status] }, open: { page: "/hospital/purchase-cell/eprocurement", params: { po: o.id } } })) },
        ],
      };
    }

    if (params.po) {
      const d = await getPurchaseOrder(params.po);
      if (!d) throw new Error("Order not found.");
      return {
        title: d.po.po_no,
        actions: d.po.status === "issued" ? [{ label: "Cancel order", icon: "delete", danger: true, op: "cancelPo", args: { id: d.po.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] }] : [],
        sections: [
          { figures: [{ label: "Total", value: rs(d.po.total), strong: true }], note: join(`${d.vendorName}${d.vendorNo ? ` (${d.vendorNo})` : ""}`, RFQ_KIND_LABEL[d.po.kind], PO_STATUS_LABEL[d.po.status], d.po.issued_at && `Issued ${dmy(d.po.issued_at.slice(0, 10))}`, d.po.delivery_days ? `${d.po.delivery_days} days to deliver` : null, d.po.note) },
          { title: "Items", rows: d.items.map((i): Row => ({ title: i.product_name, detail: join(i.specification, `${num(i.qty)} ${i.uom ?? ""} × ${rs(i.rate)}`, i.store), amount: rs(num(i.qty) * num(i.rate)) })) },
        ],
      };
    }

    const tab = params.tab || "requests", q = params.q ?? "";
    const filters: Field[] = [{ key: "tab", label: "Show", type: "choice", value: tab, options: [{ value: "requests", label: "Quotation requests" }, { value: "orders", label: "Purchase orders" }] }];
    if (tab === "orders") {
      const status = (params.status ?? "") as PoStatus | "";
      const list = await listPurchaseOrders({ status, search: q });
      return {
        title: "eProcurement", search: "PO no, vendor, product or request no",
        filters: [...filters, { key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, ...Object.entries(PO_STATUS_LABEL).map(([value, label]) => ({ value, label }))] }],
        sections: [{ note: more(list), empty: "No purchase orders yet: they are issued from a quotation request.", rows: shown(list).map((p): Row => ({ title: `${p.po_no} · ${p.vendor_name ?? ""}`, detail: join(p.vendor_no, RFQ_KIND_LABEL[p.kind], `${p.items} item${p.items === 1 ? "" : "s"}`, p.rfq_no, p.invoice_no && `Invoice ${p.invoice_no}`), amount: rs(p.total), pill: { text: PO_STATUS_LABEL[p.status], tone: PO_TONE[p.status] }, open: { page: "/hospital/purchase-cell/eprocurement", params: { po: p.id } } })) }],
      };
    }
    const status = (params.status ?? "") as RfqStatus | "";
    const [list, vendors] = await Promise.all([listRfqs({ status, search: q }), eprocurementAction(s.env.sql, s.env.caller, { action: "searchVendors", q: "" }).catch(() => []) as Promise<VendorOption[]>]);
    const own = vendors.filter((v) => v.supplierId);
    return {
      title: "eProcurement", search: "Request no, product or vendor",
      filters: [...filters, { key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, ...Object.entries(RFQ_STATUS_LABEL).map(([value, label]) => ({ value, label }))] }],
      actions: [{
        label: "New order", icon: "add", op: "create",
        fields: [
          { key: "vendors", label: "Vendors to ask", type: "multi", required: true, options: own.map((v) => ({ value: v.supplierId!, label: v.name, detail: join(v.number, v.onPortal ? "On the portal" : "Not on the portal") })), help: "One vendor is a petty purchase; more than one is a quotation. Vendors from other hospitals are added on the website." },
          { key: "title", label: "Subject", type: "text" }, { key: "due", label: "Rates wanted by", type: "date" },
          { key: "lines", label: "Products", type: "multiline", required: true, help: "One per line: name, quantity, unit. For example: A4 paper, 20, Ream" },
          { key: "note", label: "Note to the vendors", type: "multiline" },
        ],
      }],
      sections: [{
        note: more(list), empty: "No requests. Press New order to ask vendors for rates.",
        rows: shown(list).map((r): Row => ({ title: `${r.rfq_no} · ${r.title || `${r.items} item${r.items === 1 ? "" : "s"}`}`, detail: join(RFQ_KIND_LABEL[r.kind], r.vendor_names, r.status === "open" ? `${r.quoted} of ${r.vendors} quoted` : null, r.due_date && `by ${dmy(r.due_date)}`), pill: { text: RFQ_STATUS_LABEL[r.status], tone: RFQ_TONE[r.status] }, open: { page: "/hospital/purchase-cell/eprocurement", params: { rfq: r.id } } })),
      }],
    };
  },
  ops: {
    create: {
      once: ONCE_AUDIT,
      async run(s, _a, v) {
        const items = [];
        for (const l of parseLines(str(v.lines))) items.push({ productId: await ensureProduct(l.productName, l.uom), productName: l.productName, qty: l.qty, uom: l.uom });
        const due = strOrNull(v.due);
        if (due && due < localDate()) throw new Error("The date has passed.");
        const r = await createRfq({ title: strOrNull(v.title), dueDate: due, note: strOrNull(v.note), vendorIds: Array.isArray(v.vendors) ? v.vendors.map(String) : [], items });
        // The items join the shared list every hospital searches; a failure never stops the request.
        await eprocurementAction(s.env.sql, s.env.caller, { action: "recordItems", items: items.map((i) => ({ name: i.productName, uom: i.uom })) }).catch(() => undefined);
        return { message: `${r.rfq_no} sent to the vendor portal.`, open: { page: "/hospital/purchase-cell/eprocurement", params: { rfq: r.id } } };
      },
    },
    issue: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        const d = await getRfq(str(a.id));
        if (!d) throw new Error("Request not found.");
        const awards: Record<string, string> = {};
        for (const it of d.items) if (strOrNull(v[`a_${it.id}`])) awards[it.id] = str(v[`a_${it.id}`]);
        const orders = await issuePurchaseOrders(str(a.id), awards, { note: strOrNull(v.note) });
        return { message: `${orders.length} purchase order${orders.length === 1 ? "" : "s"} issued: ${orders.map((o) => o.po_no).join(", ")}.` };
      },
    },
    cancelRfq: { async run(_s, a, v) { await cancelRfq(str(a.id), str(v.reason)); return { message: "Request cancelled." }; } },
    cancelPo: { async run(_s, a, v) { await cancelPurchaseOrder(str(a.id), str(v.reason)); return { message: "Order cancelled." }; } },
  },
};

export const hospitalEprocurementPages = { "/hospital/purchase-cell/eprocurement": page };
