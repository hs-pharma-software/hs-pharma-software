/** Utilities > Audit Detail as the Android app's own screen: start a stock audit,
 * enter the stock actually available, close it for the report of differences,
 * and keep hand-made audits. The website's own functions (lib/repo/audits.ts) do
 * every check and save; an audit never changes stock. */
import { auditCountLines, auditItemsRepo, auditReport, auditsRepo, closeAudit, deleteAuditWithItems, initiateAudit, listItemsForAudit, saveAuditCounts } from "../../lib/repo/audits.ts";
import { flatDiscountCompanies } from "../../lib/repo/flatDiscounts.ts";
import { stockInHandProducts } from "../../lib/repo/stockReports.ts";
import { searchProductsByNameOrBarcode } from "../../lib/repo/products.ts";
import { localDate } from "../../lib/localDate.ts";
import { costHidden } from "../sqlPolicy";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, num, pick, rs, shown, str, strOrNull, type Action, type Field, type Page, type Row, type Screen, type Values } from "./types";

const PAGE = "/utilities/audit";
/** One line is written per product: more than this takes too long for one request from a phone. */
const MOST_PRODUCTS = 500;
const qty = (n: number) => String(Math.round(n * 1000) / 1000);
const signed = (n: number) => (n > 0 ? `+${qty(n)}` : qty(n));
const matches = (q: string | undefined, ...texts: (string | null | undefined)[]) => {
  const t = (q ?? "").trim().toLowerCase();
  return !t || texts.some((x) => x?.toLowerCase().includes(t));
};

async function found(id: string) {
  const a = await auditsRepo.get(id);
  if (!a) throw new Error("Audit not found.");
  return a;
}

const counted = (v: Values) => {
  const text = str(v.qty).trim();
  if (!text) return null;
  const n = num(v.qty);
  if (!(n >= 0)) throw new Error("Available stock can't be negative.");
  return n;
};

const countField = (name: string, value: number | null): Field => ({ key: "qty", label: `Available stock of ${name}`, type: "number", value: value ?? "" });

const removeAudit = (id: string, name: string): Action => ({
  label: "Delete", icon: "delete", danger: true, op: "remove", args: { id }, confirm: `Delete the audit "${name}"?`, fields: [{ key: "reason", label: "Reason", type: "text", required: true }],
});

async function one(s: S, id: string, params: Record<string, string>): Promise<Screen> {
  const audit = await found(id);
  const name = audit.audit_name ?? "Audit";

  if (audit.status === "closed") {
    const r = await auditReport(id);
    const money = !costHidden(s.env.caller);
    const all = params.show === "all";
    const list = r.lines.filter((l) => (all || l.diff !== 0) && matches(params.q, l.product_name, l.company_name));
    return {
      title: `Report: ${name}`, search: "Product or company",
      filters: [{ key: "show", label: "Show", type: "choice", value: params.show ?? "", options: pick({ "": "With a difference", all: "All products" }) }],
      sections: [
        {
          note: join(`Started ${dmy(audit.date)}`, audit.closed_at && `Closed ${dmy(audit.closed_at.slice(0, 10))}`, audit.closed_by_name && `by ${audit.closed_by_name}`),
          figures: [
            { label: "Products", value: String(r.products) }, { label: "Matched", value: String(r.matched) },
            { label: "Short", value: money ? rs(r.short.amount) : `${r.short.n} products` }, { label: "Excess", value: money ? rs(r.excess.amount) : `${r.excess.n} products` },
            ...(money ? [{ label: "Net difference", value: rs(r.net), strong: true }] : []),
          ],
        },
        {
          note: more(list), empty: "Every product matched the system stock.",
          rows: shown(list).map((l): Row => ({
            title: l.product_name, detail: join(l.company_name, `System ${qty(l.system_qty)}`, `Available ${qty(l.counted_qty ?? 0)}`),
            amount: money ? rs(l.amount) : undefined, pill: l.diff === 0 ? { text: "Matched", tone: "good" } : { text: signed(l.diff), tone: l.diff < 0 ? "bad" : "info" },
          })),
        },
      ],
    };
  }

  if (audit.status === "open") {
    const lines = await auditCountLines(id);
    const done = lines.filter((l) => l.counted_qty != null).length;
    const show = params.show ?? "";
    const list = lines.filter((l) => matches(params.q, l.product_name, l.company_name)
      && (show === "uncounted" ? l.counted_qty == null : show === "diff" ? l.counted_qty != null && l.counted_qty !== l.system_qty : true));
    const left = lines.length - done;
    return {
      title: name, search: "Product or company",
      filters: [{ key: "show", label: "Show", type: "choice", value: show, options: pick({ "": "All products", uncounted: "Not counted yet", diff: "With a difference" }) }],
      actions: [
        {
          label: "Close audit", icon: "check", op: "close", args: { id }, confirm: "Close the audit? Counts can no longer change after closing.",
          fields: left ? [{ key: "zero", label: `Take the ${left} not counted as not available (0)`, type: "switch", value: false }] : [],
        },
        removeAudit(id, name),
      ],
      sections: [{
        figures: [{ label: "Counted", value: `${done} of ${lines.length}`, strong: true }, { label: "Started", value: dmy(audit.date) }],
        note: more(list), empty: "No products here.",
        rows: shown(list).map((l): Row => ({
          title: l.product_name, detail: join(l.company_name, `System ${qty(l.system_qty)}`, l.counted_qty != null && `Available ${qty(l.counted_qty)}`),
          pill: l.counted_qty == null ? { text: "Not counted", tone: "warn" } : l.counted_qty === l.system_qty ? { text: "Matched", tone: "good" } : { text: signed(l.counted_qty - l.system_qty), tone: l.counted_qty < l.system_qty ? "bad" : "info" },
          actions: [{ label: "Enter count", icon: "edit", op: "count", args: { id, item: l.id }, fields: [countField(l.product_name, l.counted_qty)] }],
        })),
      }],
    };
  }

  // An audit made by hand: the products are added one by one.
  const items = await listItemsForAudit(id);
  if (params.add) {
    const term = (params.q ?? "").trim();
    const hits = term ? await searchProductsByNameOrBarcode(term) : [];
    const already = new Set(items.map((i) => i.product_id));
    return {
      title: `Add to ${name}`, search: "Product name or barcode",
      sections: [{
        empty: term ? "No product found." : "Type a product name or scan its barcode.",
        rows: hits.map((p): Row => ({
          title: p.name, detail: join(p.barcode, p.company_name), pill: already.has(p.id) ? { text: "Added", tone: "good" } : undefined,
          actions: already.has(p.id) ? [] : [{ label: "Add", icon: "add", op: "addItem", args: { id, product: p.id }, fields: [{ ...countField(p.name, null), required: true }] }],
        })),
      }],
    };
  }
  const list = items.filter((i) => matches(params.q, i.product_name));
  return {
    title: name, search: "Search products",
    actions: [{ label: "Add product", icon: "add", open: { page: PAGE, params: { id, add: "1" } } }, removeAudit(id, name)],
    sections: [{
      note: join(dmy(audit.date), audit.description, more(list)), empty: "No products in this audit yet.",
      rows: shown(list).map((i): Row => {
        const diff = Number(i.counted_qty ?? 0) - Number(i.system_qty);
        return {
          title: i.product_name, detail: join(`System ${qty(i.system_qty)}`, `Available ${qty(Number(i.counted_qty ?? 0))}`),
          pill: diff === 0 ? { text: "Matched", tone: "good" } : { text: signed(diff), tone: diff < 0 ? "bad" : "info" },
          actions: [
            { label: "Enter count", icon: "edit", op: "countItem", args: { id, item: i.id }, fields: [{ ...countField(i.product_name, i.counted_qty), required: true }] },
            { label: "Remove", icon: "delete", danger: true, op: "removeItem", args: { id, item: i.id }, confirm: `Remove ${i.product_name}?` },
          ],
        };
      }),
    }],
  };
}

/** A hand-made audit's line, checked to belong to it. */
async function handItem(id: string, itemId: string) {
  if ((await found(id)).status) throw new Error("This audit is counted from its own list.");
  const item = (await listItemsForAudit(id)).find((i) => i.id === itemId);
  if (!item) throw new Error("That product is not in this audit.");
  return item;
}

const audits: Page<S> = {
  menu: PAGE,
  async view(s, params): Promise<Screen> {
    if (params.id) return one(s, params.id, params);
    const [all, companies] = await Promise.all([auditsRepo.list({ orderBy: "date DESC" }), flatDiscountCompanies().catch(() => [])]);
    const list = all.filter((a) => matches(params.q, a.audit_name, a.description));
    return {
      title: "Audit Detail", search: "Audit name",
      actions: [
        {
          label: "Start stock audit", icon: "add", op: "start", fields: [
            { key: "name", label: "Audit name", type: "text", value: `Stock audit ${s.today}`, required: true },
            { key: "company", label: "Products", type: "choice", value: "", options: [{ value: "", label: "All products with stock" }, ...companies.map((c) => ({ value: c, label: `Only ${c}` }))] },
          ],
        },
        { label: "New audit by hand", icon: "edit", op: "create", fields: [{ key: "name", label: "Audit name", type: "text", required: true }, { key: "description", label: "Description", type: "text" }] },
      ],
      sections: [{
        note: more(list), empty: "No audits yet.",
        rows: shown(list).map((a): Row => ({
          title: a.audit_name ?? "Audit", detail: join(dmy(a.date), a.description),
          pill: a.status === "open" ? { text: "Counting", tone: "warn" } : a.status === "closed" ? { text: "Closed", tone: "good" } : undefined,
          open: { page: PAGE, params: { id: a.id } },
        })),
      }],
    };
  },
  ops: {
    start: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const company = str(v.company);
        const n = (await stockInHandProducts()).filter((r) => !company || r.company === company).length;
        if (n > MOST_PRODUCTS) throw new Error(`${n} products have stock. Choose one company here, or start the full audit on the website.`);
        await initiateAudit({ name: str(v.name), company: company || null });
        return { message: "Audit started. Open it to enter the counts." };
      },
    },
    create: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const name = str(v.name).trim();
        if (!name) throw new Error("Enter the audit name.");
        await auditsRepo.create({ date: localDate(), audit_name: name, description: strOrNull(v.description) });
        return { message: "Audit made. Open it to add products." };
      },
    },
    count: { async run(_s, a, v) { await saveAuditCounts(str(a.id), { [str(a.item)]: counted(v) }); return { message: "Saved." }; } },
    close: { async run(_s, a, v) { await closeAudit(str(a.id), v.zero === true); return { message: "Audit closed." }; } },
    addItem: {
      async run(_s, a, v) {
        const id = str(a.id);
        if ((await found(id)).status) throw new Error("This audit is counted from its own list.");
        const n = counted(v);
        if (n == null) throw new Error("Enter the available stock.");
        if (!(await listItemsForAudit(id)).some((i) => i.product_id === str(a.product))) await auditItemsRepo.create({ audit_id: id, product_id: str(a.product), counted_qty: n });
        return { message: "Added." };
      },
    },
    countItem: {
      async run(_s, a, v) {
        const item = await handItem(str(a.id), str(a.item));
        const n = counted(v);
        if (n == null) throw new Error("Enter the available stock.");
        await auditItemsRepo.update(item.id, { counted_qty: n });
        return { message: "Saved." };
      },
    },
    removeItem: { async run(_s, a) { await auditItemsRepo.remove((await handItem(str(a.id), str(a.item))).id); return { message: "Removed." }; } },
    remove: {
      async run(_s, a, v) {
        if (!str(v.reason).trim()) throw new Error("Write the reason.");
        await found(str(a.id));
        await deleteAuditWithItems(str(a.id), str(v.reason).trim());
        return { message: "Deleted." };
      },
    },
  },
};

export const auditPages: Record<string, Page<S>> = { [PAGE]: audits };
