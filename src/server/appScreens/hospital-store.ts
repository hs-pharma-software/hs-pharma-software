/** A hospital's stores as the Android app's own screens: each store's arrivals
 * (verify or return a purchase), indents to issue, stock and dead stock, and a
 * department's own indents. The website's own functions
 * (lib/repo/hospitalStores.ts, storeIndents.ts) do every check and save,
 * including which stores a login works in. */
import {
  DEAD_REASONS, deadStockRegister, recordDeadStock, returnStorePurchase, storeArrivals, storeDashboard, storeStock, verifyStoreItems, type StoreArrival,
} from "../../lib/repo/hospitalStores.ts";
import { createIndent, decideIndentReturn, issueIndent, myIndentBook, myIndents, receiveIndent, storeIndents, type IndentWithItems } from "../../lib/repo/storeIndents.ts";
import { STORES, storeLabel, type StoreId } from "../../config/hospitalStores.ts";
import { dmy, more, num, rs, shown, str, strOrNull, type Field, type Page, type Row, type Tone } from "./types";
import { join, ONCE_AUDIT, type S } from "./website-module";

const qty = (n: number | null | undefined) => String(Math.round(Number(n ?? 0) * 1000) / 1000);
const INDENT: Record<string, { text: string; tone: Tone }> = {
  pending: { text: "To issue", tone: "warn" }, issued: { text: "Issued", tone: "info" }, received: { text: "Received", tone: "good" }, cancelled: { text: "Cancelled", tone: "muted" },
};

const arrivalRow = (a: StoreArrival): Row => {
  const p = a.purchase;
  return {
    title: `${p.purchase_no} · ${p.vendor_name ?? "Vendor"}`,
    detail: join(p.vendor_invoice_no && `Invoice ${p.vendor_invoice_no}`, p.posted_by_name && `Posted by ${p.posted_by_name}`, p.note, ...a.items.map((i) => `${i.product_name}${i.company_name ? ` (${i.company_name})` : ""} × ${qty(i.qty)} at ${rs(i.rate)}`)),
    pill: { text: `${a.items.length} item${a.items.length === 1 ? "" : "s"}`, tone: "info" },
    actions: [
      {
        label: "Verify and receive", icon: "check", op: "verify", args: { id: p.id },
        fields: a.items.map((i): Field => ({ key: `r_${i.id}`, label: `${i.product_name}: received (ordered ${qty(i.qty)})`, type: "number", value: i.qty, required: true })),
      },
      { label: "Return to purchase officer", icon: "close", danger: true, op: "giveBack", args: { id: p.id }, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] },
    ],
  };
};

const indentRow = (x: IndentWithItems): Row => ({
  title: `${x.indent_no} · ${x.department ?? x.requested_by_name ?? ""}`,
  detail: join(x.requested_by_name, x.note, ...x.items.map((i) => `${i.product_name}: asked ${qty(i.qty_requested)}${i.qty_issued != null ? `, issued ${qty(i.qty_issued)}` : ""}${i.qty_received != null ? `, received ${qty(i.qty_received)}` : ""}${i.return_status === "pending" ? `, return of ${qty(i.return_qty)} waiting` : ""}`)),
  pill: INDENT[x.status],
  actions: [
    ...(x.status === "pending" ? [{
      label: "Issue", icon: "check" as const, op: "issue", args: { id: x.id },
      fields: x.items.map((i): Field => ({ key: `q_${i.id}`, label: `${i.product_name}: issue (asked ${qty(i.qty_requested)})`, type: "number", value: i.qty_requested, required: true })),
    }] : []),
    ...x.items.filter((i) => i.return_status === "pending").flatMap((i) => [
      { label: `Accept return of ${i.product_name}`, icon: "check" as const, op: "decide", args: { id: i.id, accept: true }, confirm: `Take back ${qty(i.return_qty)} of ${i.product_name}?` },
      { label: `Refuse return of ${i.product_name}`, icon: "close" as const, danger: true, op: "decide", args: { id: i.id, accept: false } },
    ]),
  ],
});

function storePage(store: StoreId): Page<S> {
  return {
    menu: `/hospital/store/${store}`,
    async view(s, params) {
      const tab = params.tab || "arrivals";
      const dash = await storeDashboard(store);
      const filters: Field[] = [{ key: "tab", label: "Show", type: "choice", value: tab, options: [{ value: "arrivals", label: `Arrivals${dash.pendingArrivals ? ` (${dash.pendingArrivals})` : ""}` }, { value: "indents", label: `Indents${dash.pendingIndents ? ` (${dash.pendingIndents})` : ""}` }, { value: "stock", label: "Stock" }, { value: "dead", label: "Dead stock" }] }];
      const summary = { figures: [{ label: "Arrivals waiting", value: String(dash.pendingArrivals), strong: dash.pendingArrivals > 0 }, { label: "Indents to issue", value: String(dash.pendingIndents), strong: dash.pendingIndents > 0 }, { label: "Returns to decide", value: String(dash.pendingReturns) }, { label: "Low stock items", value: String(dash.lowStock.length) }] };
      const title = storeLabel(store);
      if (tab === "indents") {
        const all = await storeIndents(store);
        return { title, filters, refresh: 60, sections: [summary, { title: "Indents", note: more(all), empty: "No indents.", rows: shown(all).map(indentRow) }] };
      }
      if (tab === "dead") {
        const dead = await deadStockRegister(store);
        return { title, filters, sections: [summary, { title: "Dead stock register", note: more(dead), empty: "Nothing written off.", rows: shown(dead).map((m): Row => ({ title: m.product_name, detail: join(dmy(m.date), m.company_name, m.notes, m.by_name), amount: qty(-m.qty) })) }] };
      }
      if (tab === "stock") {
        const stock = await storeStock(store, params.q ?? "");
        const options = stock.filter((r) => r.qty > 0).map((r) => ({ value: r.product_id ?? `name:${r.product_name}`, label: r.product_name, detail: `${qty(r.qty)} in store` }));
        return {
          title, filters, search: "Find item or company",
          actions: options.length ? [{
            label: "Write off dead stock", icon: "delete", op: "dead",
            fields: [
              { key: "item", label: "Item", type: "choice", required: true, options },
              { key: "qty", label: "Quantity", type: "number", required: true }, { key: "reason", label: "Reason", type: "choice", value: "Broken", required: true, options: DEAD_REASONS.map((x) => ({ value: x, label: x })) }, { key: "note", label: "Note", type: "text" },
            ],
          }] : [],
          sections: [summary, {
            title: "Stock", note: more(stock), empty: "No stock yet.",
            rows: shown(stock).map((r): Row => ({ title: r.product_name, detail: join(r.company_name, `Value ${rs(r.value)}`, r.last_in && `In ${dmy(r.last_in)}`, r.last_out && `Out ${dmy(r.last_out)}`), amount: qty(r.qty), pill: r.qty <= 0 ? { text: "None left", tone: "bad" } : undefined })),
          }],
        };
      }
      void s;
      const arrivals = await storeArrivals(store);
      return { title, filters, refresh: 60, sections: [summary, { title: "Waiting for the store", note: more(arrivals), empty: "Nothing waiting: purchases posted to this store appear here.", rows: shown(arrivals).map(arrivalRow) }] };
    },
    ops: {
      verify: {
        async run(_s, a, v) {
          const received: Record<string, number> = {};
          for (const [k, x] of Object.entries(v)) if (k.startsWith("r_")) received[k.slice(2)] = num(x);
          await verifyStoreItems(str(a.id), store, received);
          return { message: "Received into the store." };
        },
      },
      giveBack: { async run(_s, a, v) { await returnStorePurchase(str(a.id), store, str(v.reason)); return { message: "Returned to the purchase officer." }; } },
      issue: {
        async run(_s, a, v) {
          const issued: Record<string, number> = {};
          for (const [k, x] of Object.entries(v)) if (k.startsWith("q_")) issued[k.slice(2)] = num(x);
          await issueIndent(str(a.id), issued);
          return { message: "Issued." };
        },
      },
      decide: { async run(_s, a) { await decideIndentReturn(str(a.id), a.accept === true); return { message: a.accept === true ? "Return accepted." : "Return refused." }; } },
      dead: {
        once: ONCE_AUDIT,
        async run(_s, _a, v) {
          const item = str(v.item);
          const stock = await storeStock(store);
          const row = stock.find((r) => (r.product_id ?? `name:${r.product_name}`) === item);
          if (!row) throw new Error("Choose the item.");
          await recordDeadStock(store, { productId: row.product_id, productName: row.product_name, qty: num(v.qty), reason: str(v.reason), note: strOrNull(v.note) });
          return { message: "Written off." };
        },
      },
    },
  };
}

const myIndentRow = (x: IndentWithItems): Row => ({
  title: `${x.indent_no} · ${storeLabel(x.store)}`,
  detail: join(x.note, ...x.items.map((i) => `${i.product_name}: asked ${qty(i.qty_requested)}${i.qty_issued != null ? `, issued ${qty(i.qty_issued)}` : ""}${i.qty_received != null ? `, received ${qty(i.qty_received)}` : ""}`)),
  pill: INDENT[x.status],
  actions: x.status === "issued" ? [{
    label: "Confirm received", icon: "check", op: "receive", args: { id: x.id },
    fields: x.items.flatMap((i): Field[] => [
      { key: `q_${i.id}`, label: `${i.product_name}: received (issued ${qty(i.qty_issued)})`, type: "number", value: i.qty_issued ?? 0, required: true },
      { key: `n_${i.id}`, label: `${i.product_name}: why less (if less)`, type: "text" },
    ]),
  }] : [],
});

const indent: Page<S> = {
  menu: "/hospital/indent",
  async view() {
    const [book, mine] = await Promise.all([myIndentBook(), myIndents()]);
    return {
      title: "My Indents", refresh: 120,
      actions: book ? [{
        label: "New indent", icon: "add", op: "create",
        fields: [
          { key: "store", label: "Store", type: "choice", required: true, options: STORES.map((x) => ({ value: x.id, label: x.label })) },
          { key: "note", label: "Note", type: "text" },
          { key: "items", label: "Items", type: "rows", columns: [{ key: "product_name", label: "Item", type: "text" }, { key: "qty", label: "Quantity", type: "number" }] },
        ],
      }] : [],
      sections: [{ note: book ? `Indent book ${book.book_no}` : "You need an indent book issued by the store to demand items.", empty: "No indents yet.", rows: shown(mine).map(myIndentRow) }],
    };
  },
  ops: {
    create: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const items = (Array.isArray(v.items) ? (v.items as Record<string, unknown>[]) : []).filter((i) => str(i.product_name)).map((i) => ({ productName: str(i.product_name), qty: num(i.qty) }));
        const x = await createIndent({ store: str(v.store) as StoreId, note: strOrNull(v.note), items });
        return { message: `${x.indent_no} sent to the store.` };
      },
    },
    receive: {
      async run(_s, a, v) {
        const got: Record<string, { qty: number; note?: string | null }> = {};
        for (const [k, x] of Object.entries(v)) if (k.startsWith("q_")) got[k.slice(2)] = { qty: num(x), note: strOrNull(v[`n_${k.slice(2)}`]) };
        await receiveIndent(str(a.id), got);
        return { message: "Receipt recorded." };
      },
    },
  },
};

export const hospitalStorePages: Record<string, Page<S>> = {
  "/hospital/indent": indent,
  ...Object.fromEntries(STORES.map((x) => [`/hospital/store/${x.id}`, storePage(x.id)])),
};
