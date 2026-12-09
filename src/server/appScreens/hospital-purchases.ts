/** A hospital's Purchase Cell as the Android app's own screens: purchases from
 * vendors posted to the stores, the indent books ordered for wards, and the
 * kinds of service bought. The website's own functions (lib/repo/hospitalStores.ts,
 * storeIndents.ts, vendors.ts) do every check and save, including who may do what. */
import { cancelStorePurchase, listStorePurchases, postStorePurchase, saveStorePurchase, STORE_PURCHASE_STATUS, type StorePurchaseRow, type StorePurchaseStatus } from "../../lib/repo/hospitalStores.ts";
import { issueIndentBook, listIndentBooks, requestIndentBook } from "../../lib/repo/storeIndents.ts";
import { addServiceType, DEFAULT_SERVICE_TYPES, listServiceTypes, listVendors, removeServiceType } from "../../lib/repo/vendors.ts";
import { staffRepo } from "../../lib/repo/staff.ts";
import { STORES, storeLabel, type StoreId } from "../../config/hospitalStores.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, num, rs, shown, str, strOrNull, type Page, type Row, type Tone } from "./types";

const PURCHASE_TONE: Record<StorePurchaseStatus, Tone> = { draft: "muted", posted: "info", returned: "bad", verified: "good", cancelled: "muted" };

const purchaseRow = (p: StorePurchaseRow): Row => ({
  title: `${p.purchase_no} · ${p.vendor_name ?? "Vendor"}`,
  detail: join(dmy(p.date), p.vendor_invoice_no && `Invoice ${p.vendor_invoice_no}`, `${p.items} item${p.items === 1 ? "" : "s"}`, p.stores && p.stores.split(",").map(storeLabel).join(", "), p.return_reason && `Returned: ${p.return_reason}`, p.note),
  amount: rs(p.total), pill: { text: STORE_PURCHASE_STATUS[p.status], tone: PURCHASE_TONE[p.status] },
  actions: p.status === "draft" || p.status === "returned" ? [
    { label: "Post to the store", icon: "send", op: "post", args: { id: p.id }, ...(p.status === "returned" ? { fields: [{ key: "comment", label: "What was corrected", type: "text" as const, required: true }] } : { confirm: "Post this purchase to the store? It cannot be changed afterwards." }) },
    { label: "Cancel purchase", icon: "close", danger: true, op: "cancel", args: { id: p.id }, fields: [{ key: "reason", label: "Why", type: "text", required: true }] },
  ] : [],
});

const purchases: Page<S> = {
  menu: "/hospital/purchase-cell/purchases",
  async view(_s, params) {
    const status = (params.status ?? "") as StorePurchaseStatus | "";
    const [rows, vendors] = await Promise.all([listStorePurchases({ status, search: params.q ?? "" }), listVendors()]);
    return {
      title: "Purchases", search: "Purchase no, invoice no or vendor", refresh: 120,
      filters: [{ key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, ...Object.entries(STORE_PURCHASE_STATUS).map(([value, label]) => ({ value, label }))] }],
      actions: [{
        label: "New purchase", icon: "add", op: "create",
        fields: [
          { key: "vendor", label: "Vendor", type: "choice", required: true, options: vendors.map((v) => ({ value: v.id, label: v.name, detail: v.vendor_no ?? undefined })) },
          { key: "invoice", label: "Vendor's invoice no", type: "text" }, { key: "date", label: "Date", type: "date", value: localDate() },
          { key: "store", label: "Goes to", type: "choice", value: "general", required: true, options: STORES.map((x) => ({ value: x.id, label: x.label })), help: "A purchase for several stores is made on the website." },
          { key: "note", label: "Note", type: "text" },
          { key: "items", label: "Items", type: "rows", columns: [{ key: "product_name", label: "Item", type: "text" }, { key: "company", label: "Company", type: "text" }, { key: "qty", label: "Quantity", type: "number" }, { key: "rate", label: "Rate", type: "number" }] },
        ],
      }],
      sections: [{ note: more(rows), empty: "No purchases.", rows: shown(rows).map(purchaseRow) }],
    };
  },
  ops: {
    create: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const store = (str(v.store) || "general") as StoreId;
        const items = (Array.isArray(v.items) ? (v.items as Record<string, unknown>[]) : []).filter((i) => str(i.product_name)).map((i) => ({ productName: str(i.product_name), companyName: strOrNull(i.company), qty: num(i.qty), rate: num(i.rate), store }));
        const p = await saveStorePurchase({ vendorId: str(v.vendor), vendorInvoiceNo: strOrNull(v.invoice), date: strOrNull(v.date), note: strOrNull(v.note), items });
        return { message: `${p.purchase_no} saved as a draft.` };
      },
    },
    post: { async run(_s, a, v) { await postStorePurchase(str(a.id), strOrNull(v.comment)); return { message: "Posted to the store." }; } },
    cancel: { async run(_s, a, v) { await cancelStorePurchase(str(a.id), str(v.reason)); return { message: "Cancelled." }; } },
  },
};

const BOOK: Record<string, { text: string; tone: Tone }> = { requested: { text: "Waiting for the store", tone: "warn" }, issued: { text: "Issued", tone: "good" }, closed: { text: "Closed", tone: "muted" } };

const indentBooks: Page<S> = {
  menu: "/hospital/purchase-cell/indent-books",
  async view() {
    const [books, staff] = await Promise.all([listIndentBooks(), staffRepo.list({ orderBy: "name ASC" })]);
    return {
      title: "Indent Books", refresh: 120,
      actions: [{
        label: "Order an indent book", icon: "add", op: "order",
        fields: [
          { key: "holder", label: "For (head nurse or department in-charge)", type: "choice", required: true, options: staff.map((x) => ({ value: x.id, label: x.name, detail: join(x.designation, x.department) })) },
          { key: "note", label: "Note to the store keeper", type: "text" },
        ],
      }],
      sections: [{
        empty: "No indent books yet.",
        rows: books.map((b): Row => ({
          title: `${b.book_no} · ${b.holder_name ?? ""}`, detail: join(b.department, b.note, b.issued_by_name && `Issued by ${b.issued_by_name}`, b.issued_at && dmy(b.issued_at)), pill: BOOK[b.status],
          actions: b.status === "requested" ? [{ label: "Issue book", icon: "check", op: "issue", args: { id: b.id }, confirm: "Issue this indent book to its holder?" }] : [],
        })),
      }],
    };
  },
  ops: {
    order: { once: ONCE_AUDIT, async run(_s, _a, v) { const b = await requestIndentBook(str(v.holder), strOrNull(v.note)); return { message: `${b.book_no} ordered.` }; } },
    issue: { async run(_s, a) { await issueIndentBook(str(a.id)); return { message: "Issued." }; } },
  },
};

const serviceTypes: Page<S> = {
  menu: "/hospital/purchase-cell/service-types",
  async view() {
    const rows = await listServiceTypes();
    const missing = DEFAULT_SERVICE_TYPES.filter((d) => !rows.some((r) => r.name.toLowerCase() === d.toLowerCase()));
    return {
      title: "Service Types",
      actions: [{ label: "Add service type", icon: "add", op: "add", fields: [{ key: "name", label: "Service type", type: "text", required: true, help: missing.length ? `Usual ones not yet added: ${missing.join(", ")}` : undefined }] }],
      sections: [{ note: "The kinds of service bought from vendors, offered on a new service bill.", empty: "No service types yet.", rows: rows.map((t): Row => ({ title: t.name, actions: [{ label: "Remove", icon: "delete", danger: true, op: "remove", args: { id: t.id }, confirm: `Remove ${t.name}? Bills already made keep it.` }] })) }],
    };
  },
  ops: {
    add: { once: ONCE_AUDIT, async run(_s, _a, v) { await addServiceType(str(v.name)); return { message: "Added." }; } },
    remove: { async run(_s, a) { await removeServiceType(str(a.id)); return { message: "Removed." }; } },
  },
};

export const hospitalPurchasePages = { "/hospital/purchase-cell/purchases": purchases, "/hospital/purchase-cell/indent-books": indentBooks, "/hospital/purchase-cell/service-types": serviceTypes };
