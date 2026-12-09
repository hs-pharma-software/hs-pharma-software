/** The distributor's website pages as the Android app's own screens. The
 * website's store (lib/dist/store.ts) does every read and save, so the same
 * permissions and checks apply. */
import { DistError, type DistCustomer } from "../../lib/dist/store.ts";
import { CUSTOMER_FIELDS, DIST_PERMS, SALESMAN_PRESET, STOREKEEPER_PRESET, SUPPLYMAN_PRESET, cdslState, mergeSettings, schemeLabel, type DistMode, type DistSettings } from "../../lib/dist/engine.ts";
import { HttpError } from "../db";
import { contextOf, storeOver } from "../appDist";
import type { Module } from "./engine";
import { dmy, more, num, numOrNull, options, pick, rs, shown, str, strOrNull, type Action, type Field, type Page, type Row, type Section, type Values } from "./types";

type Store = ReturnType<typeof storeOver>;

interface S {
  store: Store;
  admin: boolean;
  can: (perm: string) => boolean;
  /** Customer fields this login may change. */
  fields: string[];
  mode: DistMode;
  settings: DistSettings;
  today: string;
}

const need = (ok: boolean, what = "Your login does not have this permission.") => {
  if (!ok) throw new HttpError(403, what);
};
const monthStart = (today: string) => `${today.slice(0, 7)}-01`;
const stamp = (v: string | null | undefined) => (v ? `${dmy(v)} ${v.slice(11, 16)}` : "");
const METHODS = pick({ cash: "Cash", bank: "Bank", cheque: "Cheque", digital: "Digital" });
const join = (...parts: (string | number | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;
type Loc = { lat: number; lng: number; accuracy: number | null; source: "device" | "manual_pin" };
const location = (v: unknown): Loc | null => {
  const l = v as Partial<Loc> | null;
  if (!l || !Number.isFinite(Number(l.lat)) || !Number.isFinite(Number(l.lng))) return null;
  return { lat: Number(l.lat), lng: Number(l.lng), accuracy: l.accuracy == null ? null : Number(l.accuracy), source: l.source === "manual_pin" ? "manual_pin" : "device" };
};

// ── Customers ──

const CUSTOMER_TEXT: [keyof DistCustomer, string, Field["type"]][] = [
  ["business_name", "Business name", "text"], ["owner_name", "Owner name", "text"], ["mobile", "Mobile number", "phone"], ["ntn", "NTN", "text"], ["cnic", "CNIC", "text"],
  ["phone2", "Other contact", "phone"], ["email", "Email", "text"], ["territory", "Territory / area", "text"], ["address", "Address", "multiline"],
];

async function customerFields(s: S, value: DistCustomer | null): Promise<Field[]> {
  const editable = (f: string) => !value || s.admin || s.fields.includes(f);
  const old = (value ?? {}) as unknown as Record<string, unknown>;
  const fields: Field[] = CUSTOMER_TEXT.filter(([k]) => editable(k)).map(([k, label, type]) => ({ key: k, label, type, value: old[k] ?? "", required: k === "business_name" || k === "mobile" }));
  if (editable("tax_class"))
    fields.push({
      key: "tax_class", label: "Withholding tax class", type: "choice", value: value?.tax_class ?? "retailer",
      options: Object.entries(s.settings.wht.classes).map(([k, r]) => ({ value: k, label: k[0].toUpperCase() + k.slice(1), detail: `${r.section} · ATL ${r.activeRate} % / non-ATL ${r.inactiveRate} %` })),
    });
  if (s.mode === "pharma") {
    if (editable("cdsl_no")) fields.push({ key: "cdsl_no", label: "CDSL number", type: "text", value: value?.cdsl_no ?? "", required: s.settings.cdsl.required });
    if (editable("cdsl_expiry")) fields.push({ key: "cdsl_expiry", label: "CDSL expiry date", type: "date", value: value?.cdsl_expiry ?? "", required: s.settings.cdsl.required });
  }
  if (!value) fields.push({ key: "code", label: "Customer ID (blank = automatic)", type: "text" });
  if (s.admin) fields.push({ key: "salesman_id", label: "Salesman", type: "choice", value: value?.salesman_id ?? "", options: options(await s.store.listSalesmen(), "None") });
  if (editable("location"))
    fields.push({ key: "location", label: "Business location", type: "location", help: "Capture while standing at the customer's business." });
  return fields;
}

function customerInput(values: Values) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) if (k !== "location") out[k] = strOrNull(v);
  return out as Partial<DistCustomer>;
}

const ATL_TONE = { active: "good", inactive: "bad", unverified: "warn" } as const;

const customers: Page<S> = {
  menu: "/dist/customers",
  async view(s, p) {
    const status = p.status ?? "active";
    const rows = await s.store.listCustomers({ search: p.q, status: status || undefined, missingGeo: p.geo === "1" });
    return {
      title: "Customers",
      search: "Name, owner, code, mobile, NTN",
      filters: [
        { key: "status", label: "Status", type: "choice", value: status, options: pick({ active: "Active", inactive: "Inactive", "": "All" }) },
        { key: "geo", label: "Missing location only", type: "switch", value: p.geo === "1" },
      ],
      actions: s.can("customers.add") ? [{ label: "Add customer", icon: "add", op: "add", fields: await customerFields(s, null) }] : [],
      sections: [{
        note: more(rows),
        empty: "No customers.",
        rows: shown(rows).map((x) => ({
          title: x.business_name,
          detail: join(x.code, x.owner_name, x.mobile, x.salesman_name, x.lat == null && "no location"),
          pill: { text: `ATL ${x.atl_status}`, tone: ATL_TONE[x.atl_status] },
          open: { page: "/dist/customers/view", params: { id: x.id } },
        })),
      }],
    };
  },
  ops: {
    add: {
      once: "dist_customers",
      async run(s, _a, v) {
        const row = await s.store.createCustomer({ ...customerInput(v), location: location(v.location) });
        return { message: "Customer added.", open: { page: "/dist/customers/view", params: { id: row.id } } };
      },
    },
  },
};

const customerView: Page<S> = {
  menu: "/dist/customers",
  async view(s, p) {
    need(s.can("customers.view"));
    const x = await s.store.getCustomer(p.id);
    const checks = (await s.store.taxChecks(x.id)) as { checked_at: string; result: string; source: string; reference: string | null }[];
    const cdsl = s.mode === "pharma" ? cdslState(x.cdsl_no, x.cdsl_expiry, s.today, s.settings.cdsl.alertDays) : null;
    const actions: Action[] = [];
    if (x.mobile) actions.push({ label: "Call", icon: "call", call: x.mobile });
    if (x.lat != null && x.lng != null) actions.push({ label: "Open map", icon: "map", url: mapUrl(x.lat, x.lng) });
    if (s.can("customers.edit")) actions.push({ label: "Edit", icon: "edit", op: "edit", args: { id: x.id }, fields: await customerFields(s, x) });
    if (s.can("customers.verify")) {
      if (x.ntn || x.cnic) actions.push({
        label: "Record ATL check", icon: "check", op: "atl", args: { id: x.id },
        fields: [
          { key: "result", label: "FBR showed", type: "choice", value: "active", options: pick({ active: "Active (on the ATL)", inactive: "Inactive (not on the ATL)" }) },
          { key: "source", label: "Source", type: "text", value: "FBR ATL portal (e.fbr.gov.pk)", required: true },
          { key: "reference", label: "Reference (SMS text, screenshot)", type: "text" },
          { key: "checkedAt", label: "Checked on", type: "date", value: s.today },
        ],
      });
      if (s.mode === "pharma" && x.cdsl_no)
        actions.push({
          label: "Verify CDSL", icon: "check", op: "cdsl", args: { id: x.id },
          fields: [
            { key: "status", label: "Against the licence document", type: "choice", value: "verified", options: pick({ verified: "Verified", rejected: "Rejected" }) },
            { key: "note", label: "Note", type: "text" },
          ],
        });
    }
    if (s.admin) {
      const reason: Field[] = [{ key: "reason", label: "Reason", type: "text", required: true }];
      actions.push({ label: x.status === "active" ? "Deactivate" : "Reactivate", op: "status", args: { id: x.id, status: x.status === "active" ? "inactive" : "active" }, fields: reason });
      actions.push({ label: "Delete", icon: "delete", danger: true, op: "delete", args: { id: x.id }, fields: reason, confirm: `Delete ${x.business_name}? Invoices stay available.` });
    }
    const figures = [
      { label: "Owner", value: x.owner_name || "-" },
      { label: "Mobile", value: x.mobile || "-" },
      { label: "NTN / CNIC", value: `${x.ntn || "-"} / ${x.cnic || "-"}` },
      { label: "Tax class", value: x.tax_class },
      { label: "ATL", value: x.atl_checked_at ? `${x.atl_status} (${dmy(x.atl_checked_at)})` : x.atl_status },
      ...(cdsl ? [{ label: "CDSL", value: x.cdsl_no ? `${x.cdsl_no}, expires ${dmy(x.cdsl_expiry) || "-"} (${cdsl})` : cdsl }] : []),
      { label: "Address", value: x.address || "-" },
      { label: "Location", value: x.lat == null ? "Not captured" : `${x.location_source === "manual_pin" ? "Map pin" : "GPS"}${x.location_accuracy ? ` ±${Math.round(x.location_accuracy)} m` : ""}, ${dmy(x.located_at)}` },
    ];
    return {
      title: x.business_name,
      sections: [
        { title: join(x.code, x.status === "inactive" && "inactive"), figures, actions },
        { title: "ATL checks", empty: "No checks recorded.", rows: checks.map((k) => ({ title: k.result === "active" ? "Active" : "Inactive", detail: join(stamp(k.checked_at), k.source, k.reference) })) },
      ],
    };
  },
  ops: {
    edit: {
      async run(s, a, v) {
        need(s.can("customers.edit"));
        const id = str(a.id);
        const before = (await s.store.getCustomer(id)) as unknown as Record<string, unknown>;
        const patch = Object.fromEntries(Object.entries(customerInput(v)).filter(([k, val]) => (before[k] ?? null) !== val));
        if (Object.keys(patch).length) await s.store.updateCustomer(id, patch as Partial<DistCustomer>);
        const loc = location(v.location);
        if (loc) await s.store.setCustomerLocation(id, loc);
      },
    },
    atl: { async run(s, a, v) { await s.store.recordAtlCheck(str(a.id), { result: v.result === "inactive" ? "inactive" : "active", source: str(v.source), reference: strOrNull(v.reference), checkedAt: strOrNull(v.checkedAt) }); } },
    cdsl: { async run(s, a, v) { await s.store.verifyCdsl(str(a.id), v.status === "rejected" ? "rejected" : "verified", str(v.note)); } },
    status: { async run(s, a, v) { await s.store.setCustomerStatus(str(a.id), a.status === "active" ? "active" : "inactive", str(v.reason)); } },
    delete: {
      async run(s, a, v) {
        await s.store.deleteCustomer(str(a.id), str(v.reason));
        return { message: "Customer deleted.", back: true };
      },
    },
  },
};

// ── Products ──

type Product = Awaited<ReturnType<Store["listProducts"]>>[number];

async function productFields(s: S, p: Product | null): Promise<Field[]> {
  const [companies, categories] = [await s.store.listCompanies(), await s.store.listCategories()];
  const text = (key: string, label: string, required = false): Field => ({ key, label, type: "text", value: (p as unknown as Record<string, unknown> | null)?.[key] ?? "", required });
  const n = (key: string, label: string, required = false): Field => ({ ...text(key, label, required), type: "number" });
  return [
    { key: "company_id", label: "Company", type: "choice", value: p?.company_id ?? "", required: true, options: options(companies) },
    { key: "category_id", label: "Category", type: "choice", value: p?.category_id ?? "", options: options(categories, "None") },
    text("code", "Product code", true),
    text("name", "Product name", true),
    text("barcode", "Barcode"),
    { ...text("unit", "Unit (box, pack, carton)"), value: p?.unit ?? (s.mode === "pharma" ? "box" : "pcs") },
    { ...n("pack_size", "Pack size"), value: p?.pack_size ?? 1 },
    ...(s.mode === "pharma"
      ? [text("generic_name", "Generic name"), text("strength", "Strength"), text("dosage_form", "Dosage form"), text("drap_reg_no", "DRAP registration no.")]
      : [text("brand", "Brand"), text("size", "Size / weight")]),
    n("trade_price", "Trade price (selling)", true),
    n("retail_price", "Retail price / MRP"),
    n("cost", "Purchase cost"),
    n("min_price", "Minimum selling price"),
    n("sales_tax_rate", "Sales tax %"),
    n("reorder_level", "Reorder level"),
    ...(p ? [] : [{ key: "openingQty", label: "Opening stock", type: "number" } as Field]),
    { key: "is_active", label: "Active", type: "switch", value: p ? p.is_active !== 0 : true },
  ];
}

const PRODUCT_NUMBERS = new Set(["pack_size", "trade_price", "retail_price", "cost", "min_price", "sales_tax_rate", "reorder_level"]);
const productInput = (v: Values) =>
  Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "is_active" ? (x ? 1 : 0) : k === "openingQty" ? num(x) : PRODUCT_NUMBERS.has(k) ? numOrNull(x) : strOrNull(x)])) as Parameters<Store["saveProduct"]>[0];

const catalog: Page<S> = {
  menu: "/dist/catalog",
  async view(s, p) {
    const rows = await s.store.listProducts({ search: p.q, companyId: p.company || null, categoryId: p.category || null, includeInactive: p.inactive === "1" });
    const [companies, categories] = [await s.store.listCompanies(), await s.store.listCategories()];
    const schemes = await s.store.listSchemes();
    return {
      title: "Products",
      search: s.mode === "pharma" ? "Name, code, barcode, generic" : "Name, code, barcode, brand",
      filters: [
        { key: "company", label: "Company", type: "choice", value: p.company ?? "", options: options(companies, "All companies") },
        { key: "category", label: "Category", type: "choice", value: p.category ?? "", options: options(categories, "All categories") },
        { key: "inactive", label: "Show inactive", type: "switch", value: p.inactive === "1" },
      ],
      actions: s.can("catalog.manage") && companies.length ? [{ label: "Add product", icon: "add", op: "add", fields: await productFields(s, null) }] : [],
      sections: [{
        note: companies.length ? more(rows) : "Add a company first (Companies).",
        empty: "No products.",
        rows: shown(rows).map((x) => {
          const offer = schemes.find((k) => k.product_id === x.id);
          return {
            title: x.name,
            detail: join(x.code, x.company_name, x.generic_name, x.strength, x.brand, x.size, offer && schemeLabel(offer), `stock ${x.stock} ${x.unit}`),
            amount: rs(x.trade_price),
            pill: !x.is_active ? { text: "Inactive", tone: "muted" as const } : x.stock <= 0 ? { text: "Out of stock", tone: "bad" as const } : x.reorder_level && x.stock <= x.reorder_level ? { text: "Low stock", tone: "warn" as const } : undefined,
            open: { page: "/dist/catalog/view", params: { id: x.id } },
          };
        }),
      }],
    };
  },
  ops: {
    add: {
      once: "dist_products",
      async run(s, _a, v) {
        const row = await s.store.saveProduct(productInput(v));
        return { message: "Product added.", open: { page: "/dist/catalog/view", params: { id: row.id } } };
      },
    },
  },
};

const schemeFields = (x?: { min_qty: number; bonus_qty: number; extra_disc_pct: number; valid_from: string | null; valid_to: string | null; note?: string | null; is_active: number }): Field[] => [
  { key: "minQty", label: "On a quantity of", type: "number", required: true, value: x?.min_qty ?? "" },
  { key: "bonusQty", label: "Free (bonus) quantity", type: "number", value: x?.bonus_qty || "" },
  { key: "extraDiscPct", label: "Extra discount %", type: "number", value: x?.extra_disc_pct || "" },
  { key: "validFrom", label: "From (optional)", type: "date", value: x?.valid_from ?? "" },
  { key: "validTo", label: "To (optional)", type: "date", value: x?.valid_to ?? "" },
  { key: "note", label: "Note", type: "text", value: x?.note ?? "" },
  { key: "isActive", label: "On", type: "switch", value: x ? x.is_active !== 0 : true },
];
const schemeInput = (productId: string, id: string | null, v: Values) => ({
  id, productId, minQty: num(v.minQty), bonusQty: num(v.bonusQty), extraDiscPct: num(v.extraDiscPct),
  validFrom: strOrNull(v.validFrom), validTo: strOrNull(v.validTo), note: strOrNull(v.note), isActive: v.isActive !== false,
});

const productView: Page<S> = {
  menu: "/dist/catalog",
  async view(s, p) {
    const x = (await s.store.listProducts({ includeInactive: true })).find((k) => k.id === p.id);
    if (!x) throw new HttpError(404, "Product not found.");
    const manage = s.can("catalog.manage");
    const schemes = await s.store.listSchemes({ productId: x.id, includeInactive: true });
    const figures = [
      { label: "Stock", value: `${x.stock} ${x.unit}`, strong: true },
      { label: "Trade price", value: rs(x.trade_price), strong: true },
      { label: "Retail price", value: x.retail_price ? rs(x.retail_price) : "-" },
      ...(s.can("purchases.view") ? [{ label: "Purchase cost", value: rs(x.cost) }] : []),
      { label: "Sales tax", value: `${x.sales_tax_rate || 0} %` },
      { label: "Company", value: x.company_name || "-" },
      { label: "Category", value: x.category_name || "-" },
      { label: "Pack size", value: String(x.pack_size) },
      ...(s.mode === "pharma" ? [{ label: "Generic", value: join(x.generic_name, x.strength, x.dosage_form) || "-" }] : [{ label: "Brand", value: join(x.brand, x.size) || "-" }]),
      ...(x.barcode ? [{ label: "Barcode", value: x.barcode }] : []),
    ];
    return {
      title: x.name,
      sections: [
        {
          title: join(x.code, !x.is_active && "inactive", x.is_narcotic === 1 && "narcotic (Form-9)"),
          figures,
          actions: manage ? [{ label: "Edit", icon: "edit", op: "edit", args: { id: x.id }, fields: await productFields(s, x) }] : [],
        },
        {
          title: "Schemes",
          empty: "No scheme on this product.",
          actions: manage ? [{ label: "Add scheme", icon: "add", op: "scheme", args: { productId: x.id }, fields: schemeFields() }] : [],
          rows: schemes.map((k) => ({
            title: schemeLabel(k),
            detail: join(k.valid_from || k.valid_to ? `${dmy(k.valid_from) || "any"} to ${dmy(k.valid_to) || "any"}` : "No end date", k.note),
            pill: k.is_active ? undefined : { text: "Off", tone: "muted" as const },
            actions: manage
              ? [
                  { label: "Change", icon: "edit" as const, op: "scheme", args: { productId: x.id, id: k.id }, fields: schemeFields(k) },
                  { label: "Delete", icon: "delete" as const, danger: true, op: "unscheme", args: { id: k.id }, confirm: `Delete "${schemeLabel(k)}"?` },
                ]
              : [],
          })),
        },
      ],
    };
  },
  ops: {
    edit: {
      async run(s, a, v) {
        const x = (await s.store.listProducts({ includeInactive: true })).find((k) => k.id === a.id);
        if (!x) throw new HttpError(404, "Product not found.");
        await s.store.saveProduct({ ...x, ...productInput(v), id: x.id });
      },
    },
    scheme: { async run(s, a, v) { await s.store.saveScheme(schemeInput(str(a.productId), strOrNull(a.id), v)); } },
    unscheme: { async run(s, a) { await s.store.deleteScheme(str(a.id)); } },
  },
};

// ── Purchases (a new one is entered on the app's own purchase screen) ──

const purchases: Page<S> = {
  menu: "/dist/purchases",
  async view(s, p) {
    const type = p.type === "purchase_return" ? "purchase_return" : "purchase";
    const from = p.from ?? monthStart(s.today);
    const to = p.to ?? s.today;
    const rows = await s.store.listDocs({ type, from, to, search: p.q || undefined });
    const total = rows.reduce((a, d) => a + Number(d.total) + Number(d.wht_amount), 0);
    return {
      title: "Purchases",
      search: "Number or company",
      filters: [
        { key: "type", label: "Show", type: "choice", value: type, options: pick({ purchase: "Purchases", purchase_return: "Purchase returns" }) },
        { key: "from", label: "From", type: "date", value: from },
        { key: "to", label: "To", type: "date", value: to },
      ],
      actions: s.can("purchases.create") ? [{ label: "New purchase", icon: "add", open: { page: "app:dist-purchase" } }] : [],
      sections: [
        { figures: [{ label: "Documents", value: String(rows.length) }, { label: "Total", value: rs(total), strong: true }] },
        {
          note: more(rows),
          empty: "Nothing in these dates.",
          rows: shown(rows).map((d) => ({
            title: d.party_name || "-",
            detail: join(`#${d.doc_no}`, dmy(d.date), d.supplier_invoice_no && `bill ${d.supplier_invoice_no}`),
            amount: rs(Number(d.total) + Number(d.wht_amount)),
            pill: d.balance > 0 ? { text: `Due ${rs(d.balance)}`, tone: "warn" as const } : undefined,
            open: { page: "/dist/purchases/view", params: { id: d.id } },
          })),
        },
      ],
    };
  },
};

const purchaseView: Page<S> = {
  menu: "/dist/purchases",
  async view(s, p) {
    const { doc: d, items } = await s.store.getDoc(p.id);
    if (d.doc_type !== "purchase" && d.doc_type !== "purchase_return") throw new HttpError(404, "Purchase not found.");
    const payable = Number(d.total) + Number(d.wht_amount);
    const returnable = items.map((i) => ({ i, left: Math.round((Number(i.qty) - Number(i.returned_qty)) * 1000) / 1000 })).filter((x) => x.left > 0);
    const actions: Action[] = [];
    if (d.doc_type === "purchase" && d.balance > 0 && s.can("payments.receive"))
      actions.push({
        label: "Pay", icon: "money", op: "pay", args: { id: d.id },
        fields: [
          { key: "amount", label: "Amount", type: "number", value: d.balance, required: true },
          { key: "method", label: "Method", type: "choice", value: "cash", options: METHODS },
          { key: "reference", label: "Reference", type: "text" },
        ],
      });
    if (d.doc_type === "purchase" && returnable.length && s.can("purchases.return"))
      actions.push({
        label: "Return goods", op: "return", args: { id: d.id }, confirm: "Return these goods to the supplier?",
        fields: [
          ...returnable.map(({ i, left }): Field => ({ key: `qty:${i.id}`, label: `${i.name} (up to ${left})`, type: "number" })),
          { key: "reason", label: "Reason", type: "text", required: true },
        ],
      });
    return {
      title: `${d.doc_type === "purchase" ? "Purchase" : "Purchase return"} #${d.doc_no}`,
      sections: [
        {
          title: d.party_name ?? undefined,
          actions,
          figures: [
            { label: "Date", value: dmy(d.date) },
            ...(d.supplier_invoice_no ? [{ label: "Supplier's bill", value: d.supplier_invoice_no }] : []),
            { label: "Gross", value: rs(d.gross) },
            { label: "Discount", value: rs(d.discount) },
            { label: "Sales tax", value: rs(d.sales_tax) },
            ...(d.wht_amount ? [{ label: `Withholding ${d.wht_section ?? ""}`, value: rs(d.wht_amount) }] : []),
            { label: "Total", value: rs(payable), strong: true },
            { label: "Paid", value: rs(d.paid) },
            { label: "Balance", value: rs(d.balance), strong: true },
          ],
        },
        {
          title: "Items",
          rows: items.map((i) => ({
            title: i.name,
            detail: join(`${i.qty} ${i.unit ?? ""} x ${rs(i.price)}`, i.bonus_qty > 0 && `+${i.bonus_qty} free`, i.batch_no && `batch ${i.batch_no}`, i.expiry && `expiry ${i.expiry}`, i.returned_qty > 0 && `${i.returned_qty} returned`),
            amount: rs(i.line_total),
          })),
        },
      ],
    };
  },
  ops: {
    pay: {
      once: "dist_payments",
      async run(s, a, v) {
        const { doc: d } = await s.store.getDoc(str(a.id));
        await s.store.receivePayment({ partyType: "supplier", partyId: d.party_id, docId: d.id, amount: num(v.amount), method: str(v.method) as "cash", reference: strOrNull(v.reference) });
        return { message: "Payment saved." };
      },
    },
    return: {
      once: "dist_docs",
      async run(s, a, v) {
        const lines = Object.entries(v).filter(([k, x]) => k.startsWith("qty:") && num(x) > 0).map(([k, x]) => ({ itemId: k.slice(4), qty: num(x) }));
        if (!lines.length) throw new HttpError(400, "Enter the quantity to return.");
        await s.store.createPurchaseReturn({ purchaseId: str(a.id), lines, reason: str(v.reason) });
        return { message: "Return saved." };
      },
    },
  },
};

// ── Receivables and payables ──

const partyType = (v: unknown) => (v === "supplier" ? ("supplier" as const) : ("customer" as const));
const payFields = (balance: number): Field[] => [
  { key: "amount", label: "Amount", type: "number", value: balance > 0 ? balance : "", required: true },
  { key: "method", label: "Method", type: "choice", value: "cash", options: METHODS },
  { key: "reference", label: "Reference", type: "text" },
];
const payOp: Page<S>["ops"] = {
  pay: {
    once: "dist_payments",
    async run(s, a, v) {
      await s.store.receivePayment({ partyType: partyType(a.type), partyId: str(a.id), amount: num(v.amount), method: str(v.method) as "cash", reference: strOrNull(v.reference) });
      return { message: "Payment saved." };
    },
  },
};

const ledger: Page<S> = {
  menu: "/dist/ledger",
  async view(s, p) {
    const type = p.type ? partyType(p.type) : s.can("invoices.view") ? "customer" : "supplier";
    const all = await s.store.balances(type);
    const q = (p.q ?? "").toUpperCase();
    const rows = all.filter((r) => !q || r.name.toUpperCase().includes(q)).sort((a, b) => b.balance - a.balance);
    return {
      title: "Receivables & Payables",
      search: "Name",
      filters: [{ key: "type", label: "Show", type: "choice", value: type, options: pick({ customer: "Customer receivables", supplier: "Supplier payables" }) }],
      sections: [
        { figures: [{ label: type === "customer" ? "Customers owe" : "We owe", value: rs(all.reduce((a, r) => a + r.balance, 0)), strong: true }] },
        {
          note: more(rows),
          empty: "No balances.",
          rows: shown(rows).map((r) => ({
            title: r.name,
            detail: join(r.phone, `billed ${rs(r.billed)}`, `paid ${rs(r.paid)}`, r.returned > 0 && `returned ${rs(r.returned)}`),
            amount: rs(r.balance),
            open: { page: "/dist/ledger/view", params: { type, id: r.id } },
          })),
        },
      ],
    };
  },
};

const ledgerView: Page<S> = {
  menu: "/dist/ledger",
  async view(s, p) {
    const type = partyType(p.type);
    const party = (await s.store.balances(type)).find((r) => r.id === p.id);
    const { docs, payments } = await s.store.ledger(type, p.id);
    const entries = [
      ...docs.map((d) => ({
        date: d.date, label: `${d.doc_type.replace("_", " ")} #${d.doc_no}`,
        amount: d.doc_type.endsWith("return") ? -(Number(d.total) + Number(d.wht_amount)) : Number(d.total) + Number(d.wht_amount),
        open: d.doc_type.startsWith("purchase") ? { page: "/dist/purchases/view", params: { id: d.id } } : { page: "app:dist-doc", params: { id: d.id } },
      })),
      ...(payments as { date: string; amount: number; method: string; reference: string | null }[]).map((x) => ({
        date: x.date, label: `Payment (${join(x.method, x.reference)})`, amount: -Number(x.amount), open: undefined,
      })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    let running = Number(party?.opening ?? 0);
    const rows: Row[] = entries.map((e) => {
      running = Math.round((running + e.amount) * 100) / 100;
      return { title: e.label[0].toUpperCase() + e.label.slice(1), detail: join(dmy(e.date), `balance ${rs(running)}`), amount: rs(e.amount), open: e.open };
    }).reverse();
    return {
      title: party?.name ?? "Ledger",
      sections: [
        {
          figures: [
            { label: "Opening", value: rs(party?.opening) },
            { label: "Billed (incl. WHT)", value: rs(party?.billed) },
            { label: "Returned", value: rs(party?.returned) },
            { label: "Paid", value: rs(party?.paid) },
            { label: "Balance", value: rs(party?.balance), strong: true },
          ],
          actions: [
            ...(s.can("payments.receive") ? [{ label: type === "customer" ? "Receive payment" : "Pay", icon: "money" as const, op: "pay", args: { type, id: p.id }, fields: payFields(party?.balance ?? 0) }] : []),
            ...(party?.phone ? [{ label: "Call", icon: "call" as const, call: party.phone }] : []),
          ],
        },
        { title: "Entries", empty: "No entries.", note: more(rows), rows: shown(rows) },
      ],
    };
  },
  ops: payOp,
};

// ── Reports ──

const REPORTS = { company: "Company-wise sales", category: "Category-wise sales", salesman: "Salesman-wise sales", customer: "Customer-wise sales", day: "Daily sales", wht: "Withholding tax", bookings: "Booking to invoice", stock: "Stock register" };

const reports: Page<S> = {
  menu: "/dist/reports",
  async view(s, p) {
    need(s.can("reports.view"));
    const tab = (p.tab && p.tab in REPORTS ? p.tab : "company") as keyof typeof REPORTS;
    const from = p.from ?? monthStart(s.today);
    const to = p.to ?? s.today;
    const sum = await s.store.adminSummary(from, to);
    const figures = [
      { label: "Invoiced sales", value: `${rs(sum.sales.total)} (${sum.sales.n})` },
      { label: "Sales returns", value: `${rs(sum.returns.total)} (${sum.returns.n})` },
      { label: "WHT collected (net)", value: rs(sum.sales.wht - sum.returns.wht) },
      { label: "Purchases", value: rs(sum.purchases.total - sum.purchaseReturns.total) },
      { label: "Bookings", value: rs(sum.bookings.reduce((a, b) => a + b.total, 0)) },
    ];
    let section: Section;
    if (tab === "stock") {
      const q = (p.q ?? "").toUpperCase();
      const items = (await s.store.stockSearchItems()).filter((x) => !q || [x.name, x.company, x.generic, ...(x.codes ?? [])].some((k) => k?.toUpperCase().includes(q)));
      section = {
        note: more(items), empty: "No stock movements.",
        rows: shown(items).map((x) => ({ title: x.name, detail: join(x.company, x.generic), amount: `${x.stock} ${x.units?.unit ?? ""}`.trim(), open: { page: "/dist/reports/product", params: { id: x.id } } })),
      };
    } else if (tab === "wht") {
      const rows = await s.store.whtReport(from, to);
      section = {
        note: more(rows), empty: "No data for this period.",
        rows: shown(rows).map((r) => ({ title: r.party_name, detail: join(r.party_ntn, r.wht_section, r.wht_status, `${r.invoices} documents`, `base ${rs(r.base)}`), amount: rs(r.wht) })),
      };
    } else if (tab === "bookings") {
      const rows = await s.store.bookingConversion(from, to);
      section = {
        empty: "No bookings in these dates.",
        rows: rows.map((r) => ({ title: r.status.replace(/_/g, " "), detail: join(`${r.n} bookings`, `invoiced ${rs(r.invoiced)}`), amount: rs(r.total) })),
      };
    } else {
      const rows = await s.store.salesBy(tab, from, to);
      section = {
        note: more(rows), empty: "No data for this period.",
        rows: shown(tab === "day" ? [...rows].reverse() : rows).map((r) => ({ title: tab === "day" ? dmy(r.label) : r.label, detail: `Quantity ${r.qty}`, amount: rs(r.amount) })),
      };
    }
    return {
      title: "Reports",
      search: tab === "stock" ? "Product, company, generic, code" : undefined,
      filters: [
        { key: "tab", label: "Report", type: "choice", value: tab, options: pick(REPORTS) },
        ...(tab === "stock" ? [] : [{ key: "from", label: "From", type: "date", value: from } as Field, { key: "to", label: "To", type: "date", value: to } as Field]),
      ],
      sections: [{ figures }, { title: REPORTS[tab], ...section }],
    };
  },
};

const productHistory: Page<S> = {
  menu: "/dist/reports",
  async view(s, p) {
    const x = await s.store.productLedger(p.id);
    const moves = [...x.moves].sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
    return {
      title: x.name,
      sections: [
        { title: join(x.company, x.generic) || undefined, figures: [{ label: "In stock", value: `${x.available} ${x.units.unit ?? ""}`.trim(), strong: true }] },
        {
          title: "History", note: more(moves), empty: "No movements.",
          rows: shown(moves).map((m) => ({ title: m.label, detail: join(dmy(m.date), m.ref, m.party, ...(m.details ?? [])), amount: `${m.qty > 0 ? "+" : ""}${m.qty}` })),
        },
      ],
    };
  },
};

// ── Categories and companies ──

const categories: Page<S> = {
  menu: "/dist/categories",
  async view(s) {
    const rows = await s.store.listCategories(true);
    const manage = s.can("catalog.manage");
    const nameField = (value = ""): Field[] => [{ key: "name", label: "Category name", type: "text", value, required: true }];
    return {
      title: "Product Categories",
      actions: manage
        ? [
            { label: "Add category", icon: "add", op: "add", fields: nameField() },
            ...(rows.length ? [] : [{ label: "Add starter categories", op: "seed" }]),
          ]
        : [],
      sections: [{
        empty: "No categories yet.",
        rows: rows.map((c, i) => ({
          title: c.name,
          pill: c.is_active ? undefined : { text: "Inactive", tone: "muted" as const },
          actions: manage
            ? [
                { label: "Rename", icon: "edit" as const, op: "rename", args: { id: c.id }, fields: nameField(c.name) },
                ...(i > 0 ? [{ label: "Move up", op: "move", args: { id: c.id, by: -1 } }] : []),
                ...(i < rows.length - 1 ? [{ label: "Move down", op: "move", args: { id: c.id, by: 1 } }] : []),
                { label: c.is_active ? "Deactivate" : "Activate", op: "active", args: { id: c.id } },
              ]
            : [],
        })),
      }],
    };
  },
  ops: {
    add: { once: "dist_categories", async run(s, _a, v) { await s.store.saveCategory({ name: str(v.name), sort_order: (await s.store.listCategories(true)).length }); } },
    seed: { async run(s) { await s.store.seedCategories(); } },
    rename: {
      async run(s, a, v) {
        const c = (await s.store.listCategories(true)).find((k) => k.id === a.id);
        if (!c) throw new HttpError(404, "Category not found.");
        await s.store.saveCategory({ ...c, name: str(v.name) });
      },
    },
    active: {
      async run(s, a) {
        const c = (await s.store.listCategories(true)).find((k) => k.id === a.id);
        if (!c) throw new HttpError(404, "Category not found.");
        await s.store.saveCategory({ ...c, is_active: c.is_active ? 0 : 1 });
      },
    },
    move: {
      async run(s, a) {
        const ids = (await s.store.listCategories(true)).map((c) => c.id);
        const i = ids.indexOf(str(a.id));
        const j = i + (Number(a.by) < 0 ? -1 : 1);
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        await s.store.reorderCategories(ids);
      },
    },
  },
};

type Company = Awaited<ReturnType<Store["listCompanies"]>>[number];
const COMPANY_TEXT: [string, string, Field["type"]][] = [
  ["name", "Company name", "text"], ["code", "Company code", "text"], ["contact_person", "Contact person", "text"], ["phone", "Phone", "phone"],
  ["email", "Email", "text"], ["representative", "Company representative", "text"], ["address", "Address", "text"], ["description", "Description", "multiline"],
];
const companyFields = (c: Company | null): Field[] => [
  ...COMPANY_TEXT.map(([key, label, type]): Field => ({ key, label, type, value: (c as unknown as Record<string, unknown> | null)?.[key] ?? "", required: key === "name" || key === "code" })),
  { key: "is_active", label: "Active", type: "switch", value: c ? c.is_active !== 0 : true },
];
const companyInput = (v: Values) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "is_active" ? (x ? 1 : 0) : str(x)]));

const companies: Page<S> = {
  menu: "/dist/companies",
  async view(s, p) {
    const rows = await s.store.listCompanies({ search: p.q, includeInactive: p.inactive === "1" });
    const manage = s.can("companies.manage");
    return {
      title: "Companies",
      search: "Company name or code",
      filters: [{ key: "inactive", label: "Show inactive", type: "switch", value: p.inactive === "1" }],
      actions: manage ? [{ label: "Add company", icon: "add", op: "add", fields: companyFields(null) }] : [],
      sections: [{
        note: more(rows),
        empty: "No companies yet.",
        rows: shown(rows).map((c) => ({
          title: c.name,
          detail: join(c.code, `${c.products} products`, c.representative && `rep ${c.representative}`, c.phone),
          pill: c.is_active ? undefined : { text: "Inactive", tone: "muted" as const },
          open: s.can("catalog.view") ? { page: "/dist/catalog", params: { company: c.id } } : undefined,
          actions: [
            ...(manage ? [{ label: "Edit", icon: "edit" as const, op: "edit", args: { id: c.id }, fields: companyFields(c) }] : []),
            ...(c.phone ? [{ label: "Call", icon: "call" as const, call: c.phone }] : []),
          ],
        })),
      }],
    };
  },
  ops: {
    add: { once: "dist_companies", async run(s, _a, v) { await s.store.saveCompany(companyInput(v)); } },
    edit: { async run(s, a, v) { await s.store.saveCompany({ ...(await s.store.getCompany(str(a.id))), ...companyInput(v) }); } },
  },
};

// ── Salesmen, targets and salaries ──

type Salesman = Awaited<ReturnType<Store["listSalesmen"]>>[number];
const LIVE = { live: ["Live", "good"], stale: ["No fresh update", "warn"], stopped: ["Not sharing", "muted"], never: ["Never shared", "muted"] } as const;
const livePill = (state: keyof typeof LIVE) => ({ text: LIVE[state][0], tone: LIVE[state][1] });

const idList = (raw: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

async function salesmanFields(s: S, x: Salesman | null): Promise<Field[]> {
  const users = (await s.store.listUsers()).filter((u) => u.role === "staff");
  const list = await s.store.listCompanies();
  return [
    { key: "name", label: "Name", type: "text", required: true, value: x?.name ?? "" },
    { key: "code", label: "Salesman code", type: "text", required: true, value: x?.code ?? "" },
    { key: "mobile", label: "Mobile", type: "phone", value: x?.mobile ?? "" },
    { key: "territory", label: "Territory", type: "text", value: x?.territory ?? "" },
    { key: "monthly_target", label: "Default monthly target (Rs)", type: "number", value: x?.monthly_target || "" },
    { key: "wage_type", label: "Wage", type: "choice", value: x?.wage_type ?? "monthly", options: pick({ monthly: "Monthly", daily: "Daily" }) },
    { key: "wage_amount", label: "Wage amount (Rs)", type: "number", value: x?.wage_amount || "" },
    { key: "joined_on", label: "Joining date", type: "date", value: x?.joined_on ?? "" },
    { key: "employment", label: "Employment info", type: "text", value: x?.employment ?? "" },
    { key: "user_id", label: "Login account", type: "choice", value: x?.user_id ?? "", options: [{ value: "", label: "None" }, ...users.map((u) => ({ value: u.id, label: u.display_name || u.username }))] },
    { key: "companyIds", label: "Companies (none = all)", type: "multi", value: idList(x?.company_ids), options: options(list) },
    { key: "is_active", label: "Active", type: "switch", value: x ? x.is_active !== 0 : true },
  ];
}

const salesmanInput = (v: Values) => ({
  name: str(v.name), code: str(v.code), mobile: strOrNull(v.mobile), territory: strOrNull(v.territory), employment: strOrNull(v.employment), joined_on: strOrNull(v.joined_on),
  user_id: strOrNull(v.user_id), monthly_target: num(v.monthly_target), wage_amount: num(v.wage_amount), wage_type: v.wage_type === "daily" ? ("daily" as const) : ("monthly" as const),
  companyIds: Array.isArray(v.companyIds) ? v.companyIds.map(String) : [], is_active: v.is_active === false ? 0 : 1,
});

const salesmen: Page<S> = {
  menu: "/dist/salesmen",
  async view(s, p) {
    need(s.admin || s.can("salesmen.view"), "You don't have permission to view salesmen.");
    const rows = await s.store.listSalesmen(p.inactive === "1");
    const targets = s.admin || s.can("targets.view") ? await s.store.targets(s.today.slice(0, 7)) : [];
    return {
      title: "Salesmen & Targets",
      filters: [{ key: "inactive", label: "Show inactive", type: "switch", value: p.inactive === "1" }],
      actions: s.admin ? [{ label: "Add salesman", icon: "add", op: "add", fields: await salesmanFields(s, null) }] : [],
      sections: [{
        empty: "No salesmen yet.",
        rows: rows.map((x) => {
          const t = targets.find((k) => k.id === x.id) as { achieved?: number; target?: number } | undefined;
          return {
            title: x.name,
            detail: join(x.code, x.territory, t?.target ? `${rs(t.achieved)} of ${rs(t.target)} this month` : null, !x.user_id && "no login", x.closed_on && `left ${dmy(x.closed_on)}`),
            pill: x.is_active ? livePill(x.live) : { text: "Inactive", tone: "muted" as const },
            open: { page: "/dist/salesmen/view", params: { id: x.id } },
          };
        }),
      }],
    };
  },
  ops: {
    add: {
      once: "dist_salesmen",
      async run(s, _a, v) {
        const row = await s.store.saveSalesman(salesmanInput(v));
        return { message: "Salesman added.", open: { page: "/dist/salesmen/view", params: { id: row.id } } };
      },
    },
  },
};

const salesmanView: Page<S> = {
  menu: "/dist/salesmen",
  async view(s, p) {
    need(s.admin || s.can("salesmen.view"), "You don't have permission to view salesmen.");
    const x = (await s.store.listSalesmen(true)).find((k) => k.id === p.id);
    if (!x) throw new HttpError(404, "Salesman not found.");
    const actions: Action[] = [];
    if (x.mobile) actions.push({ label: "Call", icon: "call", call: x.mobile });
    if (s.admin) actions.push({ label: "Edit", icon: "edit", op: "edit", args: { id: x.id }, fields: await salesmanFields(s, x) });
    if (s.admin && !x.closed_on) {
      actions.push({
        label: "Set target", icon: "check", op: "target", args: { id: x.id },
        fields: [
          { key: "month", label: "Month", type: "month", value: s.today.slice(0, 7), required: true },
          { key: "amount", label: "Target (Rs)", type: "number", value: x.monthly_target || "", required: true },
        ],
      });
      actions.push({
        label: "Close account", icon: "close", danger: true, op: "close", args: { id: x.id }, confirm: `${x.name} has left? The login is unlinked and no salary is due after the last day.`,
        fields: [
          { key: "date", label: "Last working day", type: "date", value: s.today, required: true },
          { key: "reason", label: "Reason", type: "text", required: true },
        ],
      });
    }
    const sections: Section[] = [{
      title: join(x.code, x.closed_on ? `left ${dmy(x.closed_on)}` : x.joined_on && `since ${dmy(x.joined_on)}`),
      actions,
      figures: [
        { label: "Mobile", value: x.mobile || "-" },
        { label: "Territory", value: x.territory || "-" },
        ...(s.admin ? [{ label: "Wage", value: x.wage_amount > 0 ? `${rs(x.wage_amount)} / ${x.wage_type === "daily" ? "day" : "month"}` : "Not set" }] : []),
        { label: "Login", value: x.user_id ? "Linked" : "None" },
        { label: "Location", value: join(LIVE[x.live][0], x.last_point_at && `last ${stamp(x.last_point_at)} UTC`) },
      ],
    }];
    if (s.can("locations.view")) {
      const at = await s.store.salesmanLocation(x.id);
      if (at.point) sections[0].actions!.push({ label: "Last location", icon: "map", url: mapUrl(Number(at.point.lat), Number(at.point.lng)) });
    }
    if (s.admin || s.can("targets.view")) {
      const r = await s.store.salesmanCareer(x.id);
      const t = r.totals;
      sections.push({
        title: "Career",
        figures: [
          { label: "Net sales", value: rs(t.netSales), strong: true },
          { label: "Collected", value: rs(t.collected) },
          { label: "Target achieved", value: t.target > 0 ? `${((t.achieved / t.target) * 100).toFixed(1)} %` : "-" },
          { label: "Salaries paid", value: rs(t.salariesPaid) },
          { label: "Customers", value: String(r.customers) },
        ],
      });
      sections.push({
        title: "Month by month",
        rows: shown(r.months).map((m) => ({
          title: m.month,
          detail: join(`${m.invoices} invoices`, `collected ${rs(m.collected)}`, m.target > 0 && `${m.pct} % of ${rs(m.target)}`, m.salary != null && `salary ${rs(m.salary)}${m.salaryStatus === "paid" ? "" : " unpaid"}`),
          amount: rs(m.netSales),
        })),
      });
    }
    return { title: x.name, sections };
  },
  ops: {
    edit: {
      async run(s, a, v) {
        const x = (await s.store.listSalesmen(true)).find((k) => k.id === a.id);
        if (!x) throw new HttpError(404, "Salesman not found.");
        await s.store.saveSalesman({ ...x, ...salesmanInput(v), id: x.id });
      },
    },
    target: { async run(s, a, v) { await s.store.setTarget(str(a.id), str(v.month), num(v.amount)); return { message: "Target saved." }; } },
    close: { async run(s, a, v) { await s.store.closeSalesman(str(a.id), { date: strOrNull(v.date), reason: str(v.reason) }); return { message: "Account closed." }; } },
  },
};

const salaries: Page<S> = {
  menu: "/dist/salaries",
  async view(s, p) {
    need(s.admin, "Only the distributor administrator manages salaries.");
    const month = /^\d{4}-\d{2}$/.test(p.month ?? "") ? p.month : s.today.slice(0, 7);
    const rows = await s.store.salaries(month);
    const status = await s.store.monthStatus(month);
    const total = rows.reduce((a, r) => a + r.amount, 0);
    const unpaid = rows.filter((r) => r.status !== "paid").reduce((a, r) => a + r.amount, 0);
    return {
      title: "Salaries",
      filters: [{ key: "month", label: "Month", type: "month", value: month }],
      sections: [
        {
          figures: [
            { label: "Total", value: rs(total), strong: true },
            { label: "Not paid", value: rs(unpaid) },
            { label: "Month", value: status.closed ? `Closed ${dmy(status.closing?.closed_at)}` : "Open" },
          ],
          note: status.closed ? "Its salaries are in Expenses; payments can still be marked." : status.due ? "The month has ended. Finalizing adds every salary to Expenses and locks it." : `Can be closed from ${dmy(status.lastDay)}.`,
          actions: [
            { label: status.closed ? "Final report" : "Draft report", icon: "print", open: { page: "/dist/salaries/report", params: { month } } },
            ...(!status.closed && status.due ? [{ label: "Finalize month", icon: "check" as const, op: "finalize", args: { month }, confirm: `Close ${month}? ${rows.length} salaries (${rs(total)}) go to Expenses and can't be changed afterwards.` }] : []),
          ],
        },
        {
          empty: "No salaries this month. Set each salesman's wage under Salesmen & Targets.",
          rows: rows.map((r) => ({
            title: r.name,
            detail: join(r.code, `${rs(r.rate)} / ${r.wage_type === "daily" ? "day" : "month"}`, r.wage_type === "daily" ? `${r.days_worked ?? 0} days` : r.days_employed < r.days_in_month && `${r.days_employed} of ${r.days_in_month} days`, r.status === "paid" && `paid ${dmy(r.paid_on)} ${r.paid_method}`),
            amount: rs(r.amount),
            pill: r.status === "paid" ? { text: "Paid", tone: "good" as const } : { text: "Not paid", tone: "warn" as const },
            actions: [
              ...(status.closed
                ? []
                : [{
                    label: "Change", icon: "edit" as const, op: "save", args: { id: r.salesman_id, month },
                    fields: [
                      ...(r.wage_type === "daily" ? [{ key: "daysWorked", label: "Days worked", type: "number" as const, value: r.days_worked ?? "" }] : []),
                      { key: "amount", label: "Salary (Rs)", type: "number" as const, value: r.wage_type === "daily" ? "" : r.amount, help: r.wage_type === "daily" ? "Leave empty to use days x wage." : undefined },
                    ],
                  }]),
              r.status === "paid"
                ? { label: "Mark unpaid", op: "unpaid", args: { id: r.salesman_id, month } }
                : {
                    label: "Mark paid", icon: "money" as const, op: "paid", args: { id: r.salesman_id, month },
                    fields: [
                      { key: "date", label: "Paid on", type: "date" as const, value: s.today, required: true },
                      { key: "method", label: "Method", type: "choice" as const, value: "cash", options: METHODS },
                    ],
                  },
            ],
          })),
        },
      ],
    };
  },
  ops: {
    save: { async run(s, a, v) { await s.store.saveSalary(str(a.id), str(a.month), { daysWorked: numOrNull(v.daysWorked), amount: numOrNull(v.amount) }); } },
    paid: { async run(s, a, v) { await s.store.setSalaryPaid(str(a.id), str(a.month), { method: str(v.method) as "cash", date: strOrNull(v.date) }); } },
    unpaid: { async run(s, a) { await s.store.setSalaryPaid(str(a.id), str(a.month), null); } },
    finalize: { async run(s, a) { await s.store.closeMonth(str(a.month), { final: true }); return { message: "Month closed.", open: { page: "/dist/salaries/report", params: { month: str(a.month) } } }; } },
  },
};

const monthReport: Page<S> = {
  menu: "/dist/salaries",
  async view(s, p) {
    need(s.admin, "Only the distributor administrator manages salaries.");
    const r = (await s.store.closeMonth(p.month, { final: false })) as unknown as Record<string, unknown> & { salaries: { name: string; amount: number; status?: string }[]; draft: boolean };
    const label = (k: string) => k.replace(/([A-Z])/g, " $1").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
    const figures = Object.entries(r).filter(([, v]) => typeof v === "number").map(([k, v]) => ({ label: label(k), value: rs(v as number) }));
    return {
      title: `${r.draft ? "Draft" : "Final"} report ${p.month}`,
      sections: [
        { figures },
        { title: "Salaries", empty: "None.", rows: (r.salaries ?? []).map((x) => ({ title: x.name, detail: x.status, amount: rs(x.amount) })) },
      ],
    };
  },
};

// ── Settings, permissions, audit ──

const SETTING_GROUPS: { title: string; fields: (s: DistSettings) => Field[] }[] = [
  {
    title: "Withholding tax",
    fields: (v) => [
      { key: "wht.enabled", label: "Collect withholding tax on invoices", type: "switch", value: v.wht.enabled },
      ...Object.entries(v.wht.classes).flatMap(([k, r]): Field[] => [
        { key: `class.${k}.section`, label: `${k}: section`, type: "text", value: r.section },
        { key: `class.${k}.activeRate`, label: `${k}: ATL %`, type: "number", value: r.activeRate },
        { key: `class.${k}.inactiveRate`, label: `${k}: non-ATL %`, type: "number", value: r.inactiveRate },
      ]),
      { key: "wht.unverifiedPolicy", label: "When ATL is unverified or too old", type: "choice", value: v.wht.unverifiedPolicy, options: pick({ inactive_rate: "Apply the non-ATL rate", block: "Block the invoice" }) },
      { key: "wht.maxCheckAgeDays", label: "ATL check valid for (days)", type: "number", value: v.wht.maxCheckAgeDays },
      { key: "wht.base", label: "Taxable base", type: "choice", value: v.wht.base, options: pick({ net_incl_sales_tax: "After discounts, with sales tax", net_excl_sales_tax: "After discounts, without sales tax" }) },
      { key: "wht.rounding", label: "Rounding", type: "choice", value: v.wht.rounding, options: pick({ paisa: "To paisa", rupee: "To whole rupee" }) },
    ],
  },
  {
    title: "Salesman location",
    fields: (v) => [
      { key: "location.requiredForBooking", label: "Required to submit bookings", type: "switch", value: v.location.requiredForBooking },
      { key: "location.maxAgeSeconds", label: "Fresh if newer than (seconds)", type: "number", value: v.location.maxAgeSeconds },
      { key: "location.maxAccuracyMeters", label: "Max accuracy (metres)", type: "number", value: v.location.maxAccuracyMeters },
      { key: "location.maxSpeedKmh", label: "Flag jumps faster than (km/h)", type: "number", value: v.location.maxSpeedKmh },
      { key: "location.retentionDays", label: "Keep tracking points (days)", type: "number", value: v.location.retentionDays },
      { key: "location.stationaryRadiusMeters", label: "Alert when still within (metres)", type: "number", value: v.location.stationaryRadiusMeters },
      { key: "location.stationaryMinutes", label: "For this long (minutes)", type: "number", value: v.location.stationaryMinutes },
    ],
  },
  {
    title: "Targets, CDSL, stock and bookings",
    fields: (v) => [
      { key: "target.metric", label: "Target achievement measured by", type: "choice", value: v.target.metric, options: pick({ bookings: "Submitted bookings", approved: "Approved orders", invoiced: "Invoiced sales", net_sales: "Net sales after returns" }) },
      { key: "target.onTrackRatio", label: "On track when achieved at least (0 to 1)", type: "number", value: v.target.onTrackRatio },
      { key: "cdsl.alertDays", label: "CDSL expiry alert (days before)", type: "number", value: v.cdsl.alertDays },
      { key: "cdsl.required", label: "CDSL required for pharma customers", type: "switch", value: v.cdsl.required },
      { key: "cdsl.blockSaleWhenExpired", label: "Block sales when CDSL expired", type: "switch", value: v.cdsl.blockSaleWhenExpired },
      { key: "stock.allowNegative", label: "Allow negative stock", type: "switch", value: v.stock.allowNegative },
      { key: "booking.requireApproval", label: "Bookings need approval", type: "switch", value: v.booking.requireApproval },
      { key: "booking.atCustomer", label: "Book only at the customer's location", type: "switch", value: v.booking.atCustomer },
      { key: "booking.atCustomerMeters", label: "Allowed distance from the pin (metres)", type: "number", value: v.booking.atCustomerMeters },
    ],
  },
];

/** The form's values ("wht.base", "class.retailer.activeRate") back into the settings. */
function mergeValues(current: DistSettings, values: Values): DistSettings {
  const next = structuredClone(current) as unknown as Record<string, Record<string, unknown>> & { wht: { classes: Record<string, Record<string, unknown>> } };
  for (const group of SETTING_GROUPS)
    for (const f of group.fields(current)) {
      if (!(f.key in values)) continue;
      const raw = values[f.key];
      const value = f.type === "number" ? num(raw) : f.type === "switch" ? raw === true : str(raw);
      const [a, b, c] = f.key.split(".");
      if (a === "class") next.wht.classes[b][c] = value;
      else next[a][b] = value;
    }
  return mergeSettings(next as unknown as DistSettings);
}

const MODES = { pharma: "Pharma Distributor", general: "General Distributor" } as const;

/** Settings open before the distributor type is chosen, so it reads the configuration itself. */
const settings: Page<S> = {
  menu: "/dist/settings",
  async view(s) {
    need(s.admin, "Only the distributor administrator can change these settings.");
    const config = await s.store.config();
    const type: Section = {
      title: "Distributor type",
      figures: [{ label: "Type", value: config ? MODES[config.mode as DistMode] : "Not set up yet" }],
      note: "The type decides catalog fields, customer requirements and starter categories. It can only change while there are no products or customers.",
      actions: [{ label: config ? "Change type" : "Choose type", icon: "edit", op: "mode", fields: [{ key: "mode", label: "Type", type: "choice", value: config?.mode ?? "pharma", options: pick(MODES) }] }],
    };
    if (!config) return { title: "Distributor Settings", sections: [type] };
    return {
      title: "Distributor Settings",
      sections: [
        type,
        ...SETTING_GROUPS.map((g): Section => ({
          title: g.title,
          figures: g.fields(s.settings).map((f) => ({
            label: f.label,
            value: f.type === "switch" ? (f.value ? "Yes" : "No") : f.type === "choice" ? f.options?.find((o) => o.value === f.value)?.label ?? String(f.value) : String(f.value),
          })),
          actions: [{ label: "Change", icon: "edit", op: "save", args: { group: g.title }, fields: [...g.fields(s.settings), { key: "reason", label: "Reason for this change (audit log)", type: "text" }] }],
        })),
        { actions: [{ label: "Delete old tracking points", icon: "delete", danger: true, op: "purge", confirm: `Delete tracking points older than ${s.settings.location.retentionDays} days?` }] },
      ],
    };
  },
  ops: {
    mode: { async run(s, _a, v) { await s.store.setup(v.mode === "general" ? "general" : "pharma"); } },
    save: { async run(s, _a, v) { await s.store.saveSettings(mergeValues(s.settings, v), strOrNull(v.reason) ?? undefined); } },
    purge: { async run(s) { return { message: `${await s.store.purgeOldLocations()} tracking points deleted.` }; } },
  },
};

const PERM_LABEL: Record<string, string> = {
  "customers.view": "View customers", "customers.add": "Add customers", "customers.edit": "Edit permitted customer fields", "customers.verify": "Record ATL / CDSL verification",
  "catalog.view": "View product catalogs", "catalog.manage": "Manage products & categories", "companies.manage": "Manage companies",
  "bookings.create": "Create bookings", "bookings.submit": "Submit bookings", "bookings.approve": "Approve / reject bookings", "bookings.view_all": "See all salesmen's bookings & customers",
  "bookings.location_relax": "Book away from the customer's pinned location", "deliveries.manage": "Deliver orders",
  "invoices.view": "View invoices", "invoices.create": "Create invoices", "invoices.edit_lines": "Change lines when converting a booking", "invoices.edit_qty": "Change quantities", "invoices.edit_price": "Change prices",
  "invoices.discount": "Apply discounts", "invoices.bonus": "Give bonus quantity", "invoices.view_cost": "See purchase rate while billing", "invoices.edit_description": "Invoice description",
  "invoices.edit_tax_base": "Change taxable amount", "invoices.edit_wht_rate": "Change withholding rate",
  "invoices.edit_wht_amount": "Change withholding amount", "invoices.edit_customer": "Change customer on a transaction", "invoices.return": "Sales returns",
  "purchases.view": "View purchases (and costs)", "purchases.create": "Create purchases", "purchases.edit_qty": "Purchase quantities", "purchases.edit_price": "Purchase prices",
  "purchases.discount": "Purchase discounts", "purchases.edit_tax": "Purchase tax fields", "purchases.return": "Purchase returns",
  "payments.receive": "Receive / make payments", "reports.view": "View reports", "locations.view": "View salesman locations", "targets.view": "View targets", "salesmen.view": "View salesmen",
};
const PRESETS: Record<string, readonly string[]> = { salesman: SALESMAN_PRESET, storekeeper: STOREKEEPER_PRESET, supplyman: SUPPLYMAN_PRESET };

const permissions: Page<S> = {
  menu: "/dist/permissions",
  async view(s, p) {
    need(s.admin, "Only the distributor administrator manages permissions.");
    const staff = (await s.store.listUsers()).filter((u) => u.role === "staff");
    const user = staff.find((u) => u.id === p.id);
    if (!user)
      return {
        title: "User Permissions",
        sections: [{
          note: "Sub-users get nothing until you grant it. Create logins under Settings, User Logins.",
          empty: "No sub-user logins yet.",
          rows: staff.map((u) => ({ title: u.display_name || u.username, detail: u.username, open: { page: "/dist/permissions", params: { id: u.id } } })),
        }],
      };
    const mine = await s.store.getPerms(user.id);
    return {
      title: user.display_name || user.username,
      sections: [
        {
          title: "Allowed",
          empty: "Nothing is allowed yet.",
          rows: mine.perms.map((k) => ({ title: PERM_LABEL[k] ?? k })),
          actions: [
            {
              label: "Change permissions", icon: "edit", op: "set", args: { id: user.id },
              fields: [
                { key: "perms", label: "Allowed actions", type: "multi", value: mine.perms, options: DIST_PERMS.map((k) => ({ value: k, label: PERM_LABEL[k] ?? k })) },
                { key: "fields", label: "Customer fields they may edit", type: "multi", value: mine.fields, options: CUSTOMER_FIELDS.map((k) => ({ value: k, label: k.replace(/_/g, " ") })) },
              ],
            },
            {
              label: "Use a preset", icon: "people", op: "preset", args: { id: user.id }, confirm: "Replace this user's permissions with the preset?",
              fields: [{ key: "preset", label: "Preset", type: "choice", value: "salesman", options: pick({ salesman: "Salesman", storekeeper: "Store keeper", supplyman: "Supply man" }) }],
            },
          ],
        },
      ],
    };
  },
  ops: {
    set: { async run(s, a, v) { await s.store.setPerms(str(a.id), Array.isArray(v.perms) ? v.perms.map(String) : [], Array.isArray(v.fields) ? v.fields.map(String) : []); } },
    preset: {
      async run(s, a, v) {
        const preset = PRESETS[str(v.preset)];
        if (!preset) throw new HttpError(400, "Choose a preset.");
        await s.store.setPerms(str(a.id), [...preset], (await s.store.getPerms(str(a.id))).fields);
      },
    },
  },
};

const audit: Page<S> = {
  menu: "/dist/audit",
  async view(s, p) {
    need(s.admin, "Only the distributor administrator can read the audit log.");
    const q = (p.q ?? "").toUpperCase();
    const rows = (await s.store.audits(1000)).filter((a) => !q || [a.user_name, a.action, a.record_type, a.field, a.reason].some((k) => k?.toUpperCase().includes(q)));
    const clip = (v: string | null) => (v && v.length > 120 ? `${v.slice(0, 120)}...` : v);
    return {
      title: "Audit Log",
      search: "User, action, field",
      sections: [{
        note: more(rows),
        empty: "Nothing recorded.",
        rows: shown(rows).map((a) => ({
          title: join(a.action, a.field),
          detail: join(`${stamp(a.created_at)} UTC`, a.user_name, a.old_value && `old ${clip(a.old_value)}`, (a.new_value || a.detail) && `new ${clip(a.new_value ?? a.detail)}`, a.reason),
        })),
      }],
    };
  },
};

// ── Maps (a list; each place opens in the phone's map) ──

const customerMap: Page<S> = {
  menu: "/dist/customer-map",
  async view(s, p) {
    const rows = await s.store.listCustomers({ search: p.q, status: "active", salesmanId: p.salesman || undefined });
    const placed = rows.filter((r) => r.lat != null && r.lng != null);
    return {
      title: "Customer Map",
      search: "Customer",
      filters: s.admin ? [{ key: "salesman", label: "Salesman", type: "choice", value: p.salesman ?? "", options: options(await s.store.listSalesmen(), "All salesmen") }] : [],
      sections: [
        { figures: [{ label: "With a location", value: String(placed.length) }, { label: "Without", value: String(rows.length - placed.length) }] },
        {
          note: more(placed),
          empty: "No customer has a location yet.",
          rows: shown(placed).map((r) => ({
            title: r.business_name,
            detail: join(r.territory, r.address, r.location_accuracy ? `±${Math.round(r.location_accuracy)} m` : null),
            actions: [
              { label: "Open map", icon: "map" as const, url: mapUrl(r.lat!, r.lng!) },
              ...(r.mobile ? [{ label: "Call", icon: "call" as const, call: r.mobile }] : []),
            ],
          })),
        },
      ],
    };
  },
};

const liveMap: Page<S> = {
  menu: "/dist/live-map",
  async view(s) {
    const rows = await s.store.liveMap();
    const alerts = await s.store.stationaryAlerts(20);
    return {
      title: "Live Salesman Map",
      refresh: 20,
      sections: [
        {
          empty: "No salesmen yet.",
          rows: rows.map((r) => ({
            title: r.salesman.name,
            detail: r.point ? join(`last update ${stamp(r.point.recorded_at)} UTC`, r.point.accuracy ? `±${Math.round(Number(r.point.accuracy))} m` : null) : "No location",
            pill: livePill(r.state),
            actions: r.point ? [{ label: "Open map", icon: "map" as const, url: mapUrl(Number(r.point.lat), Number(r.point.lng)) }] : [],
          })),
        },
        ...(alerts.length
          ? [{
              title: "Standing still while on duty",
              rows: alerts.map((a) => ({
                title: a.salesman,
                detail: join(`${Math.round(a.seconds / 60)} min from ${stamp(a.since)} UTC`, a.delayed && "received late"),
                actions: [{ label: "Open map", icon: "map" as const, url: mapUrl(a.lat, a.lng) }],
              })),
            }]
          : []),
      ],
    };
  },
};

export const distModule: Module<S> = {
  type: "distributor",
  async open(env, x, newId) {
    const ctx = await contextOf(env);
    const store = storeOver(env, x, ctx, newId);
    const [config, mine] = [await store.config(), await store.myPerms()];
    return {
      store,
      admin: mine.admin,
      can: (perm) => mine.perms.includes(perm),
      fields: mine.fields,
      mode: (config?.mode ?? "pharma") as DistMode,
      settings: mergeSettings(config?.settings ?? undefined),
      today: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()),
    };
  },
  refusal(e) {
    if (!(e instanceof DistError)) return null;
    const status = { UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, INVALID: 400, CONFLICT: 409, SETUP: 409 }[e.code];
    return new HttpError(status, e.message);
  },
  pages: {
    "/dist/customers": customers,
    "/dist/customers/view": customerView,
    "/dist/catalog": catalog,
    "/dist/catalog/view": productView,
    "/dist/purchases": purchases,
    "/dist/purchases/view": purchaseView,
    "/dist/ledger": ledger,
    "/dist/ledger/view": ledgerView,
    "/dist/reports": reports,
    "/dist/reports/product": productHistory,
    "/dist/categories": categories,
    "/dist/companies": companies,
    "/dist/salesmen": salesmen,
    "/dist/salesmen/view": salesmanView,
    "/dist/salaries": salaries,
    "/dist/salaries/report": monthReport,
    "/dist/settings": settings,
    "/dist/permissions": permissions,
    "/dist/audit": audit,
    "/dist/customer-map": customerMap,
    "/dist/live-map": liveMap,
  },
};
