/** App-wide search: what each kind of business keeps (products, people,
 * bills...), found with forgiving spelling. Every source belongs to a page; a
 * login that cannot open the page does not see its records. */
import { dbSelect } from "../db";
import { useAuthStore } from "@/store/authStore";
import { sharedCatalogGroupsFor, sharedCatalogWhereClause } from "../catalogAccess";
import { notServiceSql } from "../pra/services";
import { hasModuleAccess, moduleKeyForPath } from "../moduleAccess";
import { familyOf, type Family } from "./family";
import { fragments, score, words } from "./fuzzy";

export type HitKind = "product" | "customer" | "supplier" | "invoice" | "patient" | "booking" | "visit" | "dish";

export interface Hit {
  id: string;
  kind: HitKind;
  title: string;
  /** Second line: generic and company, phone, date... */
  sub: string;
  /** Figures on the right: stock, price, balance. */
  value?: string;
  note?: string;
  tone?: "good" | "bad" | "warn";
  /** The page that lists it, and what to type in that page's search box. */
  page: string;
  find: string;
}

export interface Source {
  kind: HitKind;
  page: string;
  /** Columns the typed words are looked for in. */
  columns: string[];
  /** SQL with the marker {match}; it must select `id` and the text columns as `t0`, `t1`... */
  sql: (tenantId: string) => { sql: string; before: unknown[]; after?: unknown[] };
  hit: (r: Record<string, unknown>) => Omit<Hit, "id" | "kind" | "page">;
}

const s = (v: unknown) => (v == null ? "" : String(v));
const n = (v: unknown) => Number(v ?? 0) || 0;
const rs = (v: unknown) => `Rs ${Math.round(n(v)).toLocaleString("en-PK")}`;
const join = (...parts: unknown[]) => parts.map(s).filter(Boolean).join(" · ");

/** Stock, soonest expiry, price and shelf beside a product's name. */
function productHit(r: Record<string, unknown>, extra: { stock: number; price: number; expiry?: string; rack?: string; unit?: string }): Omit<Hit, "id" | "kind" | "page"> {
  const soon = extra.expiry ? (Date.parse(extra.expiry) - Date.now()) / 86_400_000 : Infinity;
  return {
    title: s(r.t0),
    sub: join(r.t1, r.t2, extra.rack ? `Rack ${extra.rack}` : ""),
    value: extra.price > 0 ? rs(extra.price) : undefined,
    note: [extra.stock > 0 ? `${extra.stock}${extra.unit ? ` ${extra.unit}` : ""} in stock` : "Out of stock", extra.expiry ? `exp ${extra.expiry.slice(0, 7)}` : ""].filter(Boolean).join(" · "),
    tone: extra.stock <= 0 ? "bad" : soon <= 90 ? "warn" : "good",
    find: s(r.t0),
  };
}

function retailSources(type: string): Source[] {
  return [
    {
      kind: "product", page: "/products", columns: ["p.name", "p.description", "p.company_name", "p.barcode"],
      sql: (t) => {
        const scope = sharedCatalogWhereClause(t, sharedCatalogGroupsFor(type));
        const where = scope.clause.replace(/\b(tenant_id|catalog_group)\b/g, "p.$1");
        const own = "FROM product_batches b WHERE b.product_id = p.id AND b.tenant_id = ? AND b.deleted_at IS NULL";
        return {
          sql: `SELECT p.id, p.name AS t0, p.description AS t1, p.company_name AS t2, p.barcode AS t3, p.location AS rack,
                  (SELECT COALESCE(SUM(b.qty), 0) ${own}) AS stock,
                  (SELECT MIN(b.expiry_date) ${own} AND b.qty > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date <> '') AS expiry,
                  (SELECT l.sale_price FROM price_list l WHERE l.product_id = p.id AND l.tenant_id = ? AND l.deleted_at IS NULL ORDER BY l.created_at DESC LIMIT 1) AS price
                FROM products p WHERE p.deleted_at IS NULL AND ${where} AND ${notServiceSql("p")} AND {match}
                ORDER BY (p.tenant_id IS NULL), p.name`,
          before: [t, t, t, ...scope.params],
        };
      },
      hit: (r) => productHit(r, { stock: n(r.stock), price: n(r.price), expiry: s(r.expiry) || undefined, rack: s(r.rack) || undefined }),
    },
    partySource("customer", "/customers", "customers", "invoices", "customer_id", "AND x.is_quotation = 0"),
    partySource("supplier", "/suppliers", "suppliers", "purchases", "supplier_id", ""),
    {
      kind: "invoice", page: "/invoices", columns: ["CAST(i.invoice_no AS TEXT)", "c.name", "i.customer_name", "i.customer_phone"],
      sql: (t) => ({
        sql: `SELECT i.id, CAST(i.invoice_no AS TEXT) AS t0, COALESCE(c.name, i.customer_name, 'Walk-in') AS t1, i.customer_phone AS t2, i.date, i.total, i.balance, i.is_return
              FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id AND c.tenant_id = i.tenant_id
              WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND COALESCE(i.is_memorized, 0) = 0 AND COALESCE(i.is_quotation, 0) = 0 AND {match}
              ORDER BY i.date DESC, i.invoice_no DESC`,
        before: [t],
      }),
      hit: (r) => ({
        title: `${n(r.is_return) ? "Return" : "Invoice"} #${s(r.t0)}`, sub: join(r.t1, s(r.date).slice(0, 10)), value: rs(r.total),
        note: n(r.balance) > 0 ? `${rs(r.balance)} due` : "Paid", tone: n(r.balance) > 0 ? "warn" : "good", find: s(r.t0),
      }),
    },
  ];
}

/** Customers and suppliers of the retail tables, with what is still owed. */
function partySource(kind: "customer" | "supplier", page: string, table: string, trade: string, fk: string, extra: string): Source {
  return {
    kind, page, columns: ["p.name", "p.phone", ...(kind === "supplier" ? ["p.company_name"] : ["p.address"])],
    sql: (t) => ({
      sql: `SELECT p.id, p.name AS t0, p.phone AS t1, ${kind === "supplier" ? "p.company_name" : "p.area"} AS t2,
              COALESCE(p.opening_balance, 0)
              + COALESCE((SELECT SUM(CASE WHEN x.is_return = 0 THEN x.balance ELSE -x.balance END) FROM ${trade} x WHERE x.${fk} = p.id AND x.tenant_id = ? AND x.deleted_at IS NULL ${extra}), 0)
              - COALESCE((SELECT SUM(a.paid_amount) FROM ledger_adjustments a WHERE a.tenant_id = ? AND a.party_type = '${kind}' AND a.party_id = p.id AND a.deleted_at IS NULL), 0) AS balance
            FROM ${table} p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND {match} ORDER BY p.name`,
      before: [t, t, t],
    }),
    hit: (r) => balanceHit(r, kind === "customer" ? "owes you" : "you owe"),
  };
}

function balanceHit(r: Record<string, unknown>, owes: string): Omit<Hit, "id" | "kind" | "page"> {
  const b = n(r.balance);
  return {
    title: s(r.t0), sub: join(r.t1, r.t2), value: rs(Math.abs(b)),
    note: b > 0.5 ? owes : b < -0.5 ? "advance" : "nothing due", tone: b > 0.5 ? "bad" : "good", find: s(r.t0),
  };
}

const DIST_SOURCES: Source[] = [
  {
    kind: "product", page: "/dist/catalog", columns: ["p.name", "p.generic_name", "p.brand", "p.code", "p.barcode"],
    sql: (t) => ({ sql: `SELECT p.id, p.name AS t0, p.generic_name AS t1, p.brand AS t2, p.code AS t3, p.barcode AS t4, p.stock, p.trade_price, p.unit FROM dist_products p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND {match} ORDER BY p.name`, before: [t] }),
    hit: (r) => productHit(r, { stock: n(r.stock), price: n(r.trade_price), unit: s(r.unit) }),
  },
  {
    kind: "customer", page: "/dist/customers", columns: ["p.business_name", "p.owner_name", "p.mobile", "p.code"],
    sql: (t) => ({
      sql: `SELECT p.id, p.business_name AS t0, p.mobile AS t1, p.owner_name AS t2, p.code AS t3,
              COALESCE(p.opening_balance, 0)
              + COALESCE((SELECT SUM(CASE WHEN d.doc_type = 'sale' THEN d.total + d.wht_amount ELSE -(d.total + d.wht_amount) END) FROM dist_docs d WHERE d.tenant_id = p.tenant_id AND d.party_id = p.id AND d.doc_type IN ('sale', 'sale_return') AND d.deleted_at IS NULL), 0)
              - COALESCE((SELECT SUM(x.amount) FROM dist_payments x WHERE x.tenant_id = p.tenant_id AND x.party_type = 'customer' AND x.party_id = p.id AND x.deleted_at IS NULL), 0) AS balance
            FROM dist_customers p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND {match} ORDER BY p.business_name`,
      before: [t],
    }),
    hit: (r) => balanceHit(r, "owes you"),
  },
  {
    kind: "invoice", page: "/dist/invoices", columns: ["CAST(d.doc_no AS TEXT)", "d.party_name"],
    sql: (t) => ({ sql: `SELECT d.id, CAST(d.doc_no AS TEXT) AS t0, d.party_name AS t1, d.date, d.total, d.balance, d.doc_type FROM dist_docs d WHERE d.tenant_id = ? AND d.deleted_at IS NULL AND d.doc_type = 'sale' AND {match} ORDER BY d.date DESC, d.doc_no DESC`, before: [t] }),
    hit: (r) => ({ title: `Invoice #${s(r.t0)}`, sub: join(r.t1, s(r.date).slice(0, 10)), value: rs(r.total), note: n(r.balance) > 0 ? `${rs(r.balance)} due` : "Paid", tone: n(r.balance) > 0 ? "warn" : "good", find: s(r.t0) }),
  },
];

const ELECTRIC_SOURCES: Source[] = [
  {
    kind: "product", page: "/electric/products", columns: ["p.name", "p.brand", "p.model", "p.sku", "p.barcode"],
    sql: (t) => ({ sql: `SELECT p.id, p.name AS t0, p.brand AS t1, p.model AS t2, p.sku AS t3, p.barcode AS t4, p.stock, p.price, p.unit, p.location AS rack FROM es_products p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND {match} ORDER BY p.name`, before: [t] }),
    hit: (r) => productHit(r, { stock: n(r.stock), price: n(r.price), unit: s(r.unit), rack: s(r.rack) || undefined }),
  },
  {
    kind: "customer", page: "/electric/parties", columns: ["p.name", "p.phone", "p.address"],
    sql: (t) => ({
      sql: `SELECT p.id, p.name AS t0, p.phone AS t1, p.address AS t2,
              COALESCE(p.opening_balance, 0) * (CASE WHEN p.balance_type = 'payable' THEN -1 ELSE 1 END)
              + COALESCE((SELECT SUM(CASE WHEN d.doc_type = 'sale' THEN d.total ELSE -d.total END) FROM es_docs d WHERE d.tenant_id = p.tenant_id AND d.party_id = p.id AND d.doc_type IN ('sale', 'sale_return') AND d.deleted_at IS NULL), 0)
              - COALESCE((SELECT SUM(x.amount) FROM es_payments x WHERE x.tenant_id = p.tenant_id AND x.party_type = 'customer' AND x.party_id = p.id AND x.deleted_at IS NULL), 0) AS balance
            FROM customers p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND {match} ORDER BY p.name`,
      before: [t],
    }),
    hit: (r) => balanceHit(r, "owes you"),
  },
  {
    kind: "invoice", page: "/electric/sales", columns: ["CAST(d.doc_no AS TEXT)", "d.party_name", "d.party_phone"],
    sql: (t) => ({ sql: `SELECT d.id, CAST(d.doc_no AS TEXT) AS t0, d.party_name AS t1, d.party_phone AS t2, d.date, d.total, d.balance FROM es_docs d WHERE d.tenant_id = ? AND d.deleted_at IS NULL AND d.doc_type = 'sale' AND {match} ORDER BY d.date DESC, d.doc_no DESC`, before: [t] }),
    hit: (r) => ({ title: `Invoice #${s(r.t0)}`, sub: join(r.t1 || "Walk-in", s(r.date).slice(0, 10)), value: rs(r.total), note: n(r.balance) > 0 ? `${rs(r.balance)} due` : "Paid", tone: n(r.balance) > 0 ? "warn" : "good", find: s(r.t0) }),
  },
];

const RESTAURANT_SOURCES: Source[] = [
  {
    kind: "dish", page: "/restaurant/menu", columns: ["m.name", "m.code"],
    sql: (t) => ({ sql: `SELECT m.id, m.name AS t0, c.name AS t1, m.code AS t2, m.price, m.is_available FROM rest_menu_items m LEFT JOIN rest_categories c ON c.id = m.category_id AND c.tenant_id = m.tenant_id WHERE m.tenant_id = ? AND m.deleted_at IS NULL AND {match} ORDER BY m.name`, before: [t] }),
    hit: (r) => ({ title: s(r.t0), sub: join(r.t1, r.t2), value: rs(r.price), note: n(r.is_available) ? "On the menu" : "Not available", tone: n(r.is_available) ? "good" : "bad", find: s(r.t0) }),
  },
  {
    kind: "product", page: "/restaurant/inventory", columns: ["g.name"],
    sql: (t) => ({ sql: `SELECT g.id, g.name AS t0, g.unit AS t1, g.stock, g.reorder_level, g.cost FROM rest_ingredients g WHERE g.tenant_id = ? AND g.deleted_at IS NULL AND {match} ORDER BY g.name`, before: [t] }),
    hit: (r) => ({ title: s(r.t0), sub: "Ingredient", value: `${n(r.stock)} ${s(r.t1)}`, note: n(r.stock) <= n(r.reorder_level) ? "Running low" : "In stock", tone: n(r.stock) <= n(r.reorder_level) ? "bad" : "good", find: s(r.t0) }),
  },
  {
    kind: "invoice", page: "/restaurant/orders", columns: ["CAST(o.order_no AS TEXT)", "CAST(o.invoice_no AS TEXT)", "o.customer_name", "o.customer_phone"],
    sql: (t) => ({ sql: `SELECT o.id, CAST(o.order_no AS TEXT) AS t0, CAST(o.invoice_no AS TEXT) AS t1, o.customer_name AS t2, o.customer_phone AS t3, o.total, o.status, o.payment_status, o.opened_at FROM rest_orders o WHERE o.tenant_id = ? AND o.deleted_at IS NULL AND {match} ORDER BY o.opened_at DESC`, before: [t] }),
    hit: (r) => ({ title: `Order #${s(r.t0)}`, sub: join(r.t2, s(r.opened_at).slice(0, 10)), value: rs(r.total), note: join(r.status, r.payment_status), tone: s(r.payment_status) === "paid" ? "good" : "warn", find: s(r.t0) }),
  },
];

const patientSource = (page: string): Source => ({
  kind: "patient", page, columns: ["p.name", "p.mr_no", "p.phone", "p.cnic"],
  sql: (t) => ({ sql: `SELECT p.id, p.name AS t0, p.mr_no AS t1, p.phone AS t2, p.cnic AS t3, p.gender, p.age_years FROM hospital_patients p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND {match} ORDER BY p.name`, before: [t] }),
  hit: (r) => ({ title: s(r.t0), sub: join(r.t1, r.t2), note: join(r.gender, r.age_years ? `${s(r.age_years)} yrs` : ""), find: s(r.t1) || s(r.t0) }),
});

const HOSPITAL_SOURCES: Source[] = [
  patientSource("/hospital/patients"),
  {
    kind: "visit", page: "/hospital/episodes", columns: ["e.episode_no", "p.name", "p.mr_no", "p.phone"],
    sql: (t) => ({ sql: `SELECT e.id, e.episode_no AS t0, p.name AS t1, p.mr_no AS t2, p.phone AS t3, e.type, e.date, e.status FROM hospital_episodes e JOIN hospital_patients p ON p.id = e.patient_id AND p.tenant_id = e.tenant_id WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND {match} ORDER BY e.date DESC`, before: [t] }),
    hit: (r) => ({ title: `${s(r.type)} ${s(r.t0)}`.trim(), sub: join(r.t1, r.t2, s(r.date).slice(0, 10)), note: s(r.status), find: s(r.t0) }),
  },
  {
    kind: "product", page: "/hospital/store", columns: ["g.product_name", "g.company_name"],
    sql: (t) => ({ sql: `SELECT MIN(g.id) AS id, g.product_name AS t0, g.company_name AS t1, g.store, SUM(g.qty) AS stock FROM hospital_store_stock g WHERE g.tenant_id = ? AND g.deleted_at IS NULL AND {match} GROUP BY g.product_name, g.company_name, g.store ORDER BY g.product_name`, before: [t] }),
    hit: (r) => ({ title: s(r.t0), sub: join(r.t1, s(r.store).replace(/_/g, " ")), value: String(n(r.stock)), note: n(r.stock) > 0 ? "in store" : "Out of stock", tone: n(r.stock) > 0 ? "good" : "bad", find: s(r.t0) }),
  },
];

/** Clinics and labs share one patient register. */
const clinicPatientSource = (page: string): Source => ({
  kind: "patient", page, columns: ["p.name", "p.mrn", "p.phone"],
  sql: (t) => ({ sql: `SELECT p.id, p.name AS t0, p.mrn AS t1, p.phone AS t2, p.gender, p.dob FROM clinic_patients p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND {match} ORDER BY p.name`, before: [t] }),
  hit: (r) => ({ title: s(r.t0), sub: join(r.t1, r.t2), note: s(r.gender), find: s(r.t1) || s(r.t0) }),
});

const BANQUET_SOURCES: Source[] = [
  {
    kind: "booking", page: "/banquet/bookings", columns: ["b.customer_name", "b.mobile", "CAST(b.booking_no AS TEXT)", "b.event_type"],
    sql: (t) => ({ sql: `SELECT b.id, b.customer_name AS t0, b.mobile AS t1, CAST(b.booking_no AS TEXT) AS t2, b.event_type AS t3, b.event_date, b.total, b.paid, b.status FROM banquet_bookings b WHERE b.tenant_id = ? AND b.deleted_at IS NULL AND {match} ORDER BY b.event_date DESC`, before: [t] }),
    hit: (r) => {
      const due = n(r.total) - n(r.paid);
      return { title: s(r.t0), sub: join(`Booking ${s(r.t2)}`, r.t3, s(r.event_date).slice(0, 10), r.t1), value: rs(r.total), note: s(r.status) === "cancelled" ? "Cancelled" : due > 0.5 ? `${rs(due)} due` : "Paid", tone: due > 0.5 ? "warn" : "good", find: s(r.t0) };
    },
  },
];

export function sourcesFor(type: string): Source[] {
  const family: Family = familyOf(type);
  switch (family) {
    case "distributor": return DIST_SOURCES;
    case "electric": return ELECTRIC_SOURCES;
    case "restaurant": return RESTAURANT_SOURCES;
    case "hospital": return [...HOSPITAL_SOURCES, ...retailSources(type).filter((x) => x.kind === "invoice")];
    case "clinic": return [clinicPatientSource("/clinic/patients")];
    case "lab": return [clinicPatientSource("/lab/patients")];
    case "radiology": return [patientSource("/hospital/patients")];
    case "banquet": return BANQUET_SOURCES;
    default: return retailSources(type);
  }
}

export const KIND_LABELS: Record<HitKind, string> = {
  product: "Products & stock", customer: "Customers", supplier: "Suppliers", invoice: "Bills", patient: "Patients", booking: "Bookings", visit: "Visits", dish: "Menu",
};

const PER_SOURCE = 6;
const escapeLike = (w: string) => `%${w.replace(/[\\%_]/g, "\\$&")}%`;

async function candidates(source: Source, tenantId: string, terms: string[][], limit: number): Promise<Record<string, unknown>[]> {
  // Every typed word (any of its pieces) somewhere in one of the columns.
  const args: string[] = [];
  const match = terms.map((alternatives) => {
    const any: string[] = [];
    for (const piece of alternatives) for (const c of source.columns) { any.push(`${c} LIKE ? ESCAPE '\\'`); args.push(escapeLike(piece)); }
    return `(${any.join(" OR ")})`;
  }).join(" AND ");
  const q = source.sql(tenantId);
  return dbSelect(`${q.sql.replace("{match}", match)} LIMIT ${limit}`, [...q.before, ...args, ...(q.after ?? [])]);
}

function rank(source: Source, query: string, rows: Record<string, unknown>[]): { hit: Hit; score: number }[] {
  return rows.map((r) => {
    const text = [0, 1, 2, 3, 4].map((i) => s(r[`t${i}`])).join(" ");
    return { score: score(query, text), hit: { ...source.hit(r), id: s(r.id), kind: source.kind, page: source.page } };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
}

/** One source: the words as typed first, then by pieces of them for spelling mistakes. */
export async function searchSource(source: Source, tenantId: string, query: string): Promise<Hit[]> {
  const typed = words(query).slice(0, 4);
  if (!typed.length) return [];
  let found = rank(source, query, await candidates(source, tenantId, typed.map((w) => [w]), 40));
  if (found.length < 3 && typed.some((w) => w.length >= 4 && !/^\d+$/.test(w))) {
    const loose = rank(source, query, await candidates(source, tenantId, typed.map(fragments), 400));
    const seen = new Set(found.map((x) => x.hit.id));
    found = [...found, ...loose.filter((x) => !seen.has(x.hit.id))];
  }
  return found.slice(0, PER_SOURCE).map((x) => x.hit);
}

/** "ali balance" asks only about what people owe. */
export function splitAsk(query: string): { text: string; balancesOnly: boolean } {
  const text = query.replace(/\b(balance|balances|baqaya|due|dues|udhar|khata)\b/gi, " ").replace(/\s+/g, " ").trim();
  return { text, balancesOnly: text !== query.trim() && text.length > 0 };
}

export function canOpen(page: string): boolean {
  return hasModuleAccess(moduleKeyForPath(page));
}

export interface SearchResult { hits: Hit[]; failed: boolean }

export async function searchRecords(query: string): Promise<SearchResult> {
  const tenant = useAuthStore.getState().currentTenant;
  if (!tenant || words(query).join("").length < 2) return { hits: [], failed: false };
  const ask = splitAsk(query);
  const sources = sourcesFor(tenant.businessType ?? "").filter((x) => canOpen(x.page) && (!ask.balancesOnly || x.kind === "customer" || x.kind === "supplier" || x.kind === "booking"));
  const results = await Promise.allSettled(sources.map((x) => searchSource(x, tenant.id, ask.text)));
  return {
    hits: results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])),
    failed: results.some((r) => r.status === "rejected"),
  };
}
