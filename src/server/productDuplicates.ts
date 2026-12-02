/** Super Admin > Duplicate Products (schema v112).
 *
 * Finds products whose names match by more than half: two products of the
 * shared catalogue (e.g. the pharmacy catalogue every pharmacy sees), or a
 * business's own product and a shared one it can see. Never two businesses'
 * own products: those stay private to each business.
 *
 * The Super Admin decides on each pair: merge (keep one, the other's records
 * move to it) or "not duplicates" (not shown again). A merge moves every row
 * that points at the merged product, in every table and every business
 * (stock, prices, invoices, purchases, orders, …) to the kept product, fills
 * the kept product's blank fields from the merged one if asked, and removes
 * the merged product; the shared product is then the one every business sees.
 * All in one transaction, recorded in product_merges.
 *
 * "Select all" (action "plan") lists every product that can be merged at a
 * chosen name match; "merge-many" merges the ticked ones, up to BULK_BATCH
 * products per call. See nameBlock and drugBlock for what is never merged in bulk.
 *
 * "Same names" (action "strength-plan") looks at shared products that share a
 * name: where their descriptions give different strengths, the strength goes
 * into each name ("Ekma 20mg Cap", "Ekma 40mg Cap"), and those of one name,
 * strength, form and company are merged ("strength-apply").
 *
 * Where the two products have different pack sizes, a merge first rewrites the
 * merged product's records into the kept product's packs (as a pack-size change
 * does, catalogPacking.ts): quantities are kept in packs, so this keeps the
 * number of units and every money total the same. */
import { randomUUID } from "node:crypto";
import { HttpError, type ClientStatement } from "./db";
import type { Caller } from "./sqlPolicy";
import type { Sql } from "./subSupers";
import { sharedCatalogGroupsFor, type SharedCatalogGroup } from "../lib/catalogAccess";
import { PER_PACK } from "./catalogPacking";
import { formOf, ingredientsOf, nameDisagrees, nameWithStrength, releaseKind, sameIngredients, strengthOf, MAX_PARTS_IN_NAME, type Strength } from "../lib/medicineStrength";

if (typeof window !== "undefined") throw new Error("src/server is server-only code.");

const num = (v: unknown) => Number(v) || 0;
const str = (v: unknown) => (v == null || v === "" ? null : String(v));
const now = () => new Date().toISOString();
const marks = (n: number) => Array.from({ length: n }, () => "?").join(",");

// ── Name matching ───────────────────────────────────────────────────────────

/** Same spelling for the forms medicines are written in ("Tablets" = "Tab", "500 mg" = "500MG"). */
const FORMS: [RegExp, string][] = [
  [/\bTABLETS?\b|\bTABS\b/g, "TAB"], [/\bCAPSULES?\b|\bCAPS\b/g, "CAP"], [/\bSYRUPS?\b|\bSYR\b/g, "SYP"],
  [/\bINJECTIONS?\b|\bINJS?\b/g, "INJ"], [/\bSUSPENSIONS?\b|\bSUSP\b/g, "SUSP"], [/\bDROPS?\b/g, "DROP"],
  [/\bOINTMENTS?\b|\bOINT\b/g, "OINT"], [/\bCREAMS?\b/g, "CREAM"], [/\bSACHETS?\b/g, "SACHET"],
];
export function normalizeName(name: string): string {
  // A full stop stays only inside a number ("1.5"), not after a word ("Tab.").
  let s = ` ${name.toUpperCase().replace(/[^A-Z0-9.]+/g, " ").replace(/(?<=[A-Z])\.|\.(?!\d)/g, " ")} `;
  for (const [re, to] of FORMS) s = s.replace(re, to);
  // "500 MG" → "500MG", "1.5 G" → "1.5G"
  s = s.replace(/(\d(?:[\d.]*\d)?)\s+(MG|MCG|KG|G|GM|ML|LTR|L|IU|%)\b/g, "$1$2").replace(/\bGM\b/g, "G");
  return s.replace(/\s+/g, " ").trim();
}

function bigrams(s: string): Map<string, number> {
  const t = s.replace(/\s+/g, "");
  const m = new Map<string, number>();
  for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
  return m;
}
/** A name prepared once for comparing: a large catalogue compares each name many times. */
interface NameInfo { norm: string; grams: Map<string, number>; size: number; nums: string }
function nameInfo(name: string): NameInfo {
  const norm = normalizeName(name);
  const grams = bigrams(norm);
  let size = 0;
  for (const v of grams.values()) size += v;
  return { norm, grams, size, nums: (norm.match(/\d+(?:\.\d+)?[A-Z%]*/g) ?? []).sort().join(" ") };
}
function similarity(x: NameInfo, y: NameInfo): number {
  if (!x.size || !y.size) return x.norm === y.norm ? 1 : 0;
  let both = 0;
  for (const [g, v] of x.grams) { const w = y.grams.get(g); if (w) both += Math.min(v, w); }
  return (2 * both) / (x.size + y.size);
}
const differingNumbers = (x: NameInfo, y: NameInfo) => (x.nums === y.nums ? null : `${x.nums || "—"} / ${y.nums || "—"}`);

/** How much of two names match, 0 to 1 (letter pairs in common, Dice coefficient). */
export function nameSimilarity(a: string, b: string): number {
  return similarity(nameInfo(a), nameInfo(b));
}

/** Numbers that differ (strength, pack size): "500MG / 1000MG" — likely different products. */
export function numbersDiffer(a: string, b: string): string | null {
  return differingNumbers(nameInfo(a), nameInfo(b));
}

const STOP = new Set(["TAB", "CAP", "SYP", "INJ", "SUSP", "DROP", "OINT", "CREAM", "SACHET", "FORTE", "PLUS", "EXTRA", "DS"]);
/** From a normalised name. */
const keyTokens = (norm: string) => norm.split(" ").filter((t) => t.length >= 3 && !/^\d/.test(t) && !STOP.has(t));

// ── Finding pairs ───────────────────────────────────────────────────────────

export interface DupProduct {
  id: string; name: string; owner: "shared" | "own"; tenantId: string | null; tenantName: string | null; catalogGroup: string | null;
  company: string | null; description: string | null; barcode: string | null; unitsSet: boolean; packing: number;
}
export interface DupPair {
  key: string; score: number; numbersDiffer: string | null; strengthDiffer: string | null; a: DupProduct; b: DupProduct;
  /** Which may be kept: a shared product always survives over a business's own. */
  keep: ("a" | "b")[];
}

interface Row { id: string; name: string; tenant_id: string | null; catalog_group: string | null; company_name: string | null; description: string | null; barcode: string | null; base_unit_id: string | null; secondary_unit_id: string | null; packing: number | null; created_at: string | null; sub_category_id?: string | null }
const COLS = `id, name, tenant_id, catalog_group, company_name, description, barcode, base_unit_id, secondary_unit_id, packing, created_at`;
const hasUnits = (r: Row) => Boolean(r.base_unit_id) && Boolean(r.secondary_unit_id) && num(r.packing) > 0;

function toDup(r: Row, tenantName: Map<string, string>): DupProduct {
  return {
    id: r.id, name: r.name, owner: r.tenant_id ? "own" : "shared", tenantId: r.tenant_id, tenantName: r.tenant_id ? tenantName.get(r.tenant_id) ?? "A business" : null,
    catalogGroup: r.catalog_group, company: str(r.company_name), description: str(r.description), barcode: str(r.barcode),
    unitsSet: hasUnits(r), packing: num(r.packing) || 1,
  };
}

const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);

/** Every pair of one shared catalogue (pharma or general_store) at or above a match level. */
async function scanPairs(sql: Sql, group: SharedCatalogGroup, minScore: number, search: string) {
  const tenants = (await sql.execute(`SELECT id, name, business_type FROM tenants WHERE deleted_at IS NULL`)).rows;
  const tenantName = new Map(tenants.map((t) => [String(t.id), String(t.name)]));
  // Businesses that see this catalogue: their own products are compared with it.
  const seeing = tenants.filter((t) => sharedCatalogGroupsFor(str(t.business_type)).includes(group)).map((t) => String(t.id));
  const shared = (await sql.execute(`SELECT ${COLS} FROM products WHERE tenant_id IS NULL AND catalog_group = ? AND deleted_at IS NULL`, [group])).rows as unknown as Row[];
  const own = seeing.length ? (await sql.execute(
    `SELECT ${COLS} FROM products WHERE tenant_id IN (${marks(seeing.length)}) AND deleted_at IS NULL`, seeing)).rows as unknown as Row[] : [];
  const dismissed = await dismissedPairs(sql);

  const infos = new Map<string, NameInfo>();
  const info = (r: Row) => { let i = infos.get(r.id); if (!i) { i = nameInfo(r.name); infos.set(r.id, i); } return i; };
  // Candidates share a word (not a strength or form); a word in too many names is no help.
  const tokens = (r: Row) => new Set(keyTokens(info(r).norm));
  const index = new Map<string, number[]>();
  shared.forEach((p, i) => { for (const t of tokens(p)) { const l = index.get(t); if (l) l.push(i); else index.set(t, [i]); } });
  const seen = new Set<string>();
  const found: { key: string; score: number; x: Row; y: Row }[] = [];
  const q = search.trim().toUpperCase();
  const consider = (x: Row, y: Row) => {
    if (x.id === y.id) return;
    const k = pairKey(x.id, y.id);
    if (seen.has(k) || dismissed.has(k)) return;
    seen.add(k);
    if (q && !x.name.toUpperCase().includes(q) && !y.name.toUpperCase().includes(q)) return;
    const score = similarity(info(x), info(y));
    if (score < minScore) return;
    found.push({ key: k, score, x, y });
  };
  const candidates = (p: Row) => {
    const out = new Set<number>();
    for (const t of tokens(p)) { const l = index.get(t); if (l && l.length <= 300) for (const i of l) out.add(i); }
    return out;
  };
  for (const p of shared) for (const i of candidates(p)) consider(p, shared[i]);
  for (const p of own) for (const i of candidates(p)) consider(shared[i], p);
  // Exact same name (any spelling) though no shared word (e.g. all short words).
  const byNorm = new Map<string, Row[]>();
  for (const p of shared) { const k = info(p).norm; const l = byNorm.get(k); if (!l) byNorm.set(k, [p]); else if (l.length < 20) l.push(p); }
  for (const p of [...shared, ...own]) for (const m of byNorm.get(info(p).norm) ?? []) consider(m, p);

  return { found, info, tenantName, dismissed, compared: shared.length + own.length };
}

async function dismissedPairs(sql: Sql): Promise<Set<string>> {
  return new Set((await sql.execute(`SELECT a_id, b_id FROM product_duplicate_dismissals`)).rows.map((r) => pairKey(String(r.a_id), String(r.b_id))));
}

/** Pairs for one shared catalogue, best match first. */
export async function findDuplicatePairs(sql: Sql, o: { group: SharedCatalogGroup; minScore?: number; q?: string; limit?: number }): Promise<{ pairs: DupPair[]; total: number; compared: number }> {
  const minScore = Math.min(1, Math.max(0.5, Number(o.minScore) || 0.5));
  const limit = Math.min(500, Math.max(1, Math.round(Number(o.limit) || 100)));
  const { found, info, tenantName, compared } = await scanPairs(sql, o.group, minScore, o.q ?? "");
  found.sort((m, n) => n.score - m.score || m.x.name.localeCompare(n.x.name));
  const pairs = found.slice(0, limit).map(({ key, score, x, y }): DupPair => {
    const a = toDup(x, tenantName), b = toDup(y, tenantName);
    const keep: ("a" | "b")[] = a.owner === "shared" && b.owner === "shared" ? ["a", "b"] : a.owner === "shared" ? ["a"] : ["b"];
    // Rounded down: 99.96% must not read as a 100% match.
    const s = strengthOf(x.description), t = strengthOf(y.description);
    const strengthDiffer = s && t && s.key !== t.key ? `${s.label} / ${t.label}` : null;
    return { key, score: Math.floor(score * 1000) / 1000, numbersDiffer: differingNumbers(info(x), info(y)), strengthDiffer, a, b, keep };
  });
  return { pairs, total: found.length, compared };
}

// ── Merging ─────────────────────────────────────────────────────────────────

interface ProductTable { table: string; hasUpdated: boolean; columns: Set<string> }
/** Tables that point at products (product_id), found in the database itself so a new one is never missed. */
async function productTables(sql: Pick<Sql, "execute">): Promise<ProductTable[]> {
  // One query for every table's columns.
  const rows = (await sql.execute(
    `SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p
     WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'`)).rows;
  const cols = new Map<string, Set<string>>();
  for (const r of rows) { const t = String(r.t); if (!cols.has(t)) cols.set(t, new Set()); cols.get(t)!.add(String(r.c)); }
  return [...cols].filter(([t, c]) => c.has("product_id") && t !== "product_merges" && t !== "product_duplicate_dismissals" && /^[A-Za-z0-9_]+$/.test(t))
    .map(([table, c]) => ({ table, hasUpdated: c.has("updated_at"), columns: c }));
}

const packOf = (v: unknown) => (num(v) > 0 ? num(v) : 1);
interface Repack { id: unknown; from: number; to: number }
/** The merged products' records rewritten from their pack size into the kept
 * product's: quantities (in packs) by from/to, prices per pack by to/from. One
 * statement per table; run before the records move. */
function repackStatements(tables: ProductTable[], changes: Repack[], t: string): ClientStatement[] {
  const list = changes.filter((c) => Math.abs(c.from - c.to) > 1e-9);
  if (!list.length) return [];
  /** A value chosen by the product of the row. */
  const per = (value: (c: Repack) => number, other: string) => ({
    sql: `CASE product_id ${list.map(() => "WHEN ? THEN ?").join(" ")} ELSE ${other} END`,
    args: list.flatMap((c) => [c.id, value(c)]),
  });
  const from = () => per((c) => c.from, "1"), to = () => per((c) => c.to, "1");
  const out: ClientStatement[] = [];
  for (const { table, hasUpdated, columns } of tables) {
    const spec = PER_PACK[table];
    if (!spec) continue;
    const sets: string[] = [];
    const args: unknown[] = [];
    // Multiplied first, then divided: 7 packs of 1 are exactly 0.7 packs of 10.
    const scale = (column: string, by: { sql: string; args: unknown[] }, over: { sql: string; args: unknown[] }) => {
      if (!columns.has(column)) return;
      sets.push(`${column} = ${column} * 1.0 * ${by.sql} / ${over.sql}`);
      args.push(...by.args, ...over.args);
    };
    for (const column of spec.qty ?? []) scale(column, from(), to());
    for (const column of spec.price ?? []) scale(column, to(), from());
    if (spec.packing && columns.has("packing")) { const c = per((x) => x.to, "packing"); sets.push(`packing = ${c.sql}`); args.push(...c.args); }
    if (!sets.length) continue;
    if (hasUpdated) { sets.push("updated_at = ?"); args.push(t); }
    out.push({ sql: `UPDATE ${table} SET ${sets.join(", ")} WHERE product_id IN (${marks(list.length)})`, args: [...args, ...list.map((c) => c.id)] });
  }
  return out;
}
const repackNote = (caller: Caller, m: Record<string, unknown>, keep: unknown, c: Repack, t: string): ClientStatement => ({
  sql: `INSERT INTO server_audit_log (id, user_id, tenant_id, role, verb, tables, statement, ip, created_at) VALUES (?, ?, NULL, 'super_admin', 'REPACK', 'products', ?, NULL, ?)`,
  args: [randomUUID(), caller.userId, `${m.name} [${m.id}] pack ${c.from} → ${c.to}, merged into [${keep}]`, t],
});

/** How many records each product has in each table: for the merge log, and to know whose pack size may change. */
async function recordsOf(sql: Pick<Sql, "execute">, tables: ProductTable[], ids: unknown[]): Promise<Map<string, Record<string, number>>> {
  const by = new Map<string, Record<string, number>>();
  if (!tables.length || !ids.length) return by;
  const q = tables.map((x) => `SELECT '${x.table}' AS t, product_id AS p, COUNT(*) AS n FROM ${x.table} WHERE product_id IN (SELECT value FROM ids) GROUP BY product_id`).join(" UNION ALL ");
  for (const r of (await sql.execute(`WITH ids(value) AS (SELECT value FROM json_each(?)) ${q}`, [JSON.stringify(ids)])).rows) {
    const p = String(r.p), m = by.get(p) ?? {};
    m[String(r.t)] = num(r.n);
    by.set(p, m);
  }
  return by;
}
/** Whether any of these records holds a quantity or a price per pack. */
const heldPerPack = (records: Record<string, number> | undefined) => Object.keys(records ?? {}).some((t) => PER_PACK[t] && records![t] > 0);

export interface MergeResult { ok: true; survivorId: string; merged: number; moved: Record<string, number> }

/** The kept product's blank fields from the merged ones (units and categories only when they are shared, never a business's own).
 * `keptInUse`: it has stock, prices or documents of its own, so its pack size is not changed. */
async function blankFills(sql: Pick<Sql, "execute">, S: Record<string, unknown>, Ms: Record<string, unknown>[], keptInUse: boolean): Promise<Record<string, unknown>> {
  const fill: Record<string, unknown> = {};
  const known = new Map<string, boolean>();
  const sharedRow = async (table: "uoms" | "categories" | "sub_categories", id: unknown) => {
    if (!id) return false;
    const k = `${table}:${id}`;
    if (!known.has(k)) known.set(k, Boolean((await sql.execute(`SELECT 1 FROM ${table} WHERE id = ? AND tenant_id IS NULL AND deleted_at IS NULL`, [id])).rows[0]));
    return known.get(k)!;
  };
  for (const M of Ms) {
    for (const f of ["barcode", "company_name", "description", "hs_code"]) if (!S[f] && !fill[f] && M[f]) fill[f] = M[f];
    if (!S.base_unit_id && !fill.base_unit_id && (await sharedRow("uoms", M.base_unit_id))) fill.base_unit_id = M.base_unit_id;
    const newPack = num(M.packing) > 1 && !(num(S.packing) > 1);
    if (!S.secondary_unit_id && !fill.secondary_unit_id && !(keptInUse && newPack) && (await sharedRow("uoms", M.secondary_unit_id))) {
      fill.secondary_unit_id = M.secondary_unit_id;
      if (newPack) fill.packing = M.packing;
    }
    if (!S.category_id && !fill.category_id && (await sharedRow("categories", M.category_id))) {
      fill.category_id = M.category_id;
      if (!S.sub_category_id && (await sharedRow("sub_categories", M.sub_category_id))) fill.sub_category_id = M.sub_category_id;
    }
  }
  return fill;
}

/** Merges `mergeIds` into `survivorId`. The survivor is a shared product, or (both shared) either one. */
export async function mergeProducts(sql: Sql, caller: Caller, b: Record<string, unknown>): Promise<MergeResult> {
  const survivorId = typeof b.survivorId === "string" ? b.survivorId : "";
  const mergeIds = Array.from(new Set((Array.isArray(b.mergeIds) ? b.mergeIds : []).map(String).filter((x) => x && x !== survivorId)));
  if (!survivorId || !mergeIds.length) throw new HttpError(400, "Choose the product to keep and at least one to merge into it.");
  const S = (await sql.execute(`SELECT * FROM products WHERE id = ? AND deleted_at IS NULL`, [survivorId])).rows[0];
  if (!S) throw new HttpError(404, "The product to keep was not found (merged or deleted meanwhile).");
  if (S.tenant_id != null) throw new HttpError(400, "Keep the shared catalogue product: a business's own product cannot replace it for everyone.");
  const Ms = (await sql.execute(`SELECT * FROM products WHERE id IN (${mergeIds.map(() => "?").join(",")}) AND deleted_at IS NULL`, mergeIds)).rows;
  if (Ms.length !== mergeIds.length) throw new HttpError(404, "A product to merge was not found (merged or deleted meanwhile).");
  for (const M of Ms) {
    // A business's own product only merges into a shared catalogue it can see.
    if (M.tenant_id != null) {
      const t = (await sql.execute(`SELECT business_type FROM tenants WHERE id = ?`, [M.tenant_id])).rows[0];
      if (!sharedCatalogGroupsFor(str(t?.business_type)).includes(String(S.catalog_group) as SharedCatalogGroup)) {
        throw new HttpError(400, `${M.name} belongs to a business that does not use this catalogue.`);
      }
    }
  }
  const tables = await productTables(sql);
  const t = now();

  const records = await recordsOf(sql, tables, [survivorId, ...mergeIds]);
  const fill = b.fillBlanks !== false ? await blankFills(sql, S, Ms, heldPerPack(records.get(survivorId))) : {};
  const pack = packOf(fill.packing ?? S.packing);

  const work = async (tx: Pick<Sql, "execute">) => {
    const moved: Record<string, number> = {};
    for (const M of Ms) {
      const mid = String(M.id);
      const change: Repack = { id: mid, from: packOf(M.packing), to: pack };
      const converted = repackStatements(tables, [change], t);
      for (const st of converted) await tx.execute(st.sql, st.args);
      if (converted.length && heldPerPack(records.get(mid))) { const note = repackNote(caller, M, survivorId, change, t); await tx.execute(note.sql, note.args); }
      // One row per business and product: the kept product's row stays, the merged one's goes.
      if (tables.some((x) => x.table === "product_flat_discounts")) {
        await tx.execute(`UPDATE product_flat_discounts SET deleted_at = ?, updated_at = ? WHERE product_id = ? AND deleted_at IS NULL
          AND tenant_id IN (SELECT tenant_id FROM product_flat_discounts WHERE product_id = ? AND deleted_at IS NULL)`, [t, t, mid, survivorId]);
      }
      if (tables.some((x) => x.table === "web_products")) {
        await tx.execute(`DELETE FROM web_products WHERE product_id = ? AND tenant_id IN (SELECT tenant_id FROM web_products WHERE product_id = ?)`, [mid, survivorId]);
      }
      if (tables.some((x) => x.table === "es_serials")) {
        const clash = (await tx.execute(`SELECT COUNT(*) AS n FROM es_serials a JOIN es_serials b ON b.tenant_id = a.tenant_id AND b.serial = a.serial AND b.product_id = ? WHERE a.product_id = ?`, [survivorId, mid])).rows[0];
        if (num(clash?.n) > 0) throw new HttpError(409, `${M.name} and the kept product share serial numbers: they cannot be merged.`);
      }
      // One usual catalogue price per product: the kept product's own wins.
      if (tables.some((x) => x.table === "catalog_prices")) {
        await tx.execute(`DELETE FROM catalog_prices WHERE product_id = ? AND EXISTS (SELECT 1 FROM catalog_prices WHERE product_id = ?)`, [mid, survivorId]);
      }
      for (const { table, hasUpdated } of tables) {
        const r = await tx.execute(`UPDATE ${table} SET product_id = ?${hasUpdated ? ", updated_at = ?" : ""} WHERE product_id = ?`, hasUpdated ? [survivorId, t, mid] : [survivorId, mid]);
        if (r.rowsAffected) moved[table] = (moved[table] ?? 0) + r.rowsAffected;
      }
      await tx.execute(`UPDATE products SET deleted_at = ?, updated_at = ? WHERE id = ?`, [t, t, mid]);
      await tx.execute(
        `INSERT INTO product_merges (id, survivor_id, survivor_name, merged_id, merged_name, merged_tenant_id, moved, merged_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [randomUUID(), survivorId, String(S.name), mid, String(M.name), M.tenant_id ?? null, JSON.stringify(moved), caller.userId, t]);
    }
    const sets = Object.keys(fill);
    if (sets.length) await tx.execute(`UPDATE products SET ${sets.map((f) => `${f} = ?`).join(", ")}, updated_at = ? WHERE id = ?`, [...sets.map((f) => fill[f]), t, survivorId]);
    return moved;
  };
  if (!sql.transaction) throw new HttpError(500, "Merging needs a database transaction.");
  const moved = await sql.transaction(work);
  return { ok: true, survivorId, merged: Ms.length, moved };
}

// ── Select all and merge ────────────────────────────────────────────────────

/** The lowest name match offered for merging many at once. */
export const BULK_MIN_SCORE = 0.6;
/** Products merged per "merge-many" call. */
const BULK_BATCH = 100;
/** Products listed per "plan" call; the rest come after these are merged. */
const PLAN_LIMIT = 2000;
/** Left-out pairs shown in the list (the best matches first). */
const LEFT_OUT_LIMIT = 300;

/** The Super Admin's choice: leave out products where both have the value and it differs. */
export interface BulkRules { company: boolean; barcode: boolean; packing: boolean }
export type SkipReason = "numbers" | "form" | "variant" | "strength" | "ingredient" | "company" | "barcode" | "packing";
export interface BulkItem { product: DupProduct; score: number; /** Its stock in packs, when its pack size differs from the kept product's. */ stock?: number }
export interface BulkGroup { keep: DupProduct; merge: BulkItem[] }
/** A pair that matched by name but is not offered for merging, and why (shown so the Super Admin can see what was left out). */
export interface LeftOut { a: DupProduct; b: DupProduct; score: number; reason: SkipReason }
export interface BulkPlan { groups: BulkGroup[]; totalProducts: number; listedProducts: number; skipped: Record<SkipReason, number>; leftOut: LeftOut[]; leftOutTotal: number }
export interface BulkResult { ok: true; merged: number; moved: number; skipped: { id: string; name: string; reason: string }[] }

const rulesOf = (v: unknown): BulkRules => {
  const r = (v && typeof v === "object" ? v : {}) as Partial<BulkRules>;
  return { company: r.company !== false, barcode: r.barcode !== false, packing: r.packing !== false };
};
const bulkScore = (v: unknown) => Math.min(1, Math.max(BULK_MIN_SCORE, Number(v) || 1));

const FORM_WORDS = new Set(["TAB", "CAP", "SYP", "INJ", "SUSP", "DROP", "OINT", "CREAM", "SACHET", "GEL", "LOTION", "SPRAY", "POWDER", "INHALER", "SOL", "SOLUTION", "SUPP", "SUPPOSITORY", "SOAP", "SHAMPOO", "INF", "INFUSION", "VIAL", "AMP"]);
/** Words that make another product of the same brand; any word of up to three letters does too ("Z", "XR"). */
const VARIANT_WORDS = new Set(["FORTE", "PLUS", "EXTRA", "KIDS", "JUNIOR", "ADULT", "NEO", "MAX", "MINI", "SOFT", "PEAD", "PAED", "PEDIATRIC", "INFANT", "NIGHT", "COLD", "CHESTY", "DRY"]);
const words = (n: NameInfo) => n.norm.split(" ");
const forms = (n: NameInfo) => words(n).filter((w) => FORM_WORDS.has(w)).sort().join(" ");
const variants = (n: NameInfo, raw: string) =>
  `${words(n).filter((w) => !FORM_WORDS.has(w) && (VARIANT_WORDS.has(w) || /^[A-Z]{1,3}$/.test(w))).sort().join(" ")}|${raw.split("+").length}`;

/** Two descriptions that are not of one medicine: another strength (or only one
 * of them says, and the names carry no number to tell), drug or kind of release. */
function drugBlock(a: Row, b: Row, numbered: boolean): SkipReason | null {
  const s = strengthOf(a.description), t = strengthOf(b.description);
  if (s && t) {
    if (s.key !== t.key) return "strength";
    if (!sameIngredients(ingredientsOf(a.description), ingredientsOf(b.description))) return "ingredient";
  } else if ((s || t) && !numbered) return "strength";
  return releaseKind(a.name, a.description) === releaseKind(b.name, b.description) ? null : "variant";
}

/** Equal names for a 100% match: spacing, case, punctuation and form spellings aside. */
function sameName(x: NameInfo, xr: string, y: NameInfo, yr: string): boolean {
  // Letters outside A–Z are dropped by normalizeName: such names must be written the same.
  if (/[^\x00-\x7F]/.test(xr + yr) || !x.size) return xr.trim().toUpperCase() === yr.trim().toUpperCase();
  return x.norm.replace(/ /g, "") === y.norm.replace(/ /g, "");
}

/** Why two names are never merged in bulk (they can still be merged one by one). */
function nameBlock(x: NameInfo, xr: string, y: NameInfo, yr: string, minScore: number): SkipReason | null {
  if (x.nums !== y.nums) return "numbers";
  if (forms(x) !== forms(y)) return "form";
  if (variants(x, xr) !== variants(y, yr)) return "variant";
  if (minScore >= 1 && !sameName(x, xr, y, yr)) return "variant";
  return null;
}

const COMPANY_NOISE = new Set(["PVT", "PRIVATE", "LTD", "LIMITED", "PHARMA", "PHARMACEUTICAL", "PHARMACEUTICALS", "LAB", "LABS", "LABORATORY", "LABORATORIES", "CO", "COMPANY", "INC", "PAKISTAN", "PAK", "PK", "THE"]);
/** "Getz Pharma (Pvt) Ltd" and "GETZ" are one company; an address after the
 * name ("…, Plot No. 539-A, Lahore", as imported lists write it) is not part of it. */
function companyKey(v: unknown): string {
  const text = String(v ?? "").toUpperCase();
  const all = (text.split(/,|\bPLOT\b/)[0].trim() || text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const core = all.filter((x) => !COMPANY_NOISE.has(x));
  return (core.length ? core : all).join("");
}
type Traits = { strength: string; company: string; barcode: string; packing: number };
const traits = (r: Row): Traits => ({ strength: strengthOf(r.description)?.key ?? "", company: companyKey(r.company_name), barcode: String(r.barcode ?? "").trim(), packing: hasUnits(r) ? num(r.packing) : 0 });
/** Which chosen rule keeps a product out of a group with these values. */
function traitConflict(group: Traits, p: Traits, rules: BulkRules): SkipReason | null {
  // Never a choice: a group holds one strength.
  if (group.strength && p.strength && group.strength !== p.strength) return "strength";
  for (const k of ["company", "barcode", "packing"] as const) if (rules[k] && group[k] && p[k] && group[k] !== p[k]) return k;
  return null;
}
const joinTraits = (g: Traits, p: Traits): Traits => ({ strength: g.strength || p.strength, company: g.company || p.company, barcode: g.barcode || p.barcode, packing: g.packing || p.packing });

/** The better product to keep: units set, then the most details, then the oldest. */
function betterFirst(a: Row, b: Row): number {
  const filled = (r: Row) => (hasUnits(r) ? 8 : 0) + (r.company_name ? 4 : 0) + (r.barcode ? 2 : 0) + (r.description ? 1 : 0);
  return filled(b) - filled(a) || String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/** Every product that "Select all" would merge, grouped under the product kept.
 * A product only joins a kept product it matches directly, never through a third one. */
export async function planBulkMerge(sql: Sql, o: { group: SharedCatalogGroup; minScore?: unknown; q?: string; rules?: unknown; own?: boolean }): Promise<BulkPlan> {
  const minScore = o.own ? 1 : bulkScore(o.minScore);
  const rules = rulesOf(o.rules);
  const scanned = await scanPairs(sql, o.group, minScore, o.q ?? "");
  const { info, tenantName, dismissed } = scanned;
  // "own": only businesses' own products into the shared one they match.
  const found = o.own ? scanned.found.filter((p) => (p.x.tenant_id == null) !== (p.y.tenant_id == null)) : scanned.found;
  const skipped: Record<SkipReason, number> = { numbers: 0, form: 0, variant: 0, strength: 0, ingredient: 0, company: 0, barcode: 0, packing: 0 };
  const left: { x: Row; y: Row; score: number; reason: SkipReason }[] = [];
  // Each shared product with those that may merge into it.
  const near = new Map<string, { keep: Row; matches: { row: Row; score: number }[] }>();
  const link = (keep: Row, row: Row, score: number) => {
    if (keep.tenant_id != null) return;
    const l = near.get(keep.id);
    if (l) l.matches.push({ row, score }); else near.set(keep.id, { keep, matches: [{ row, score }] });
  };
  for (const { x, y, score } of found) {
    const reason = nameBlock(info(x), x.name, info(y), y.name, minScore) ?? drugBlock(x, y, info(x).nums !== "") ?? traitConflict(traits(x), traits(y), rules);
    if (reason) { skipped[reason]++; left.push({ x, y, score, reason }); continue; }
    link(x, y, score);
    link(y, x, score);
  }
  const taken = new Set<string>(), kept = new Set<string>();
  const groups: { keep: Row; merge: { row: Row; score: number }[] }[] = [];
  for (const { keep, matches } of [...near.values()].sort((a, b) => betterFirst(a.keep, b.keep))) {
    if (taken.has(keep.id)) continue;
    let have = traits(keep);
    const merge: { row: Row; score: number }[] = [];
    for (const m of matches.sort((a, b) => b.score - a.score || betterFirst(a.row, b.row))) {
      if (taken.has(m.row.id) || kept.has(m.row.id) || merge.some((x) => dismissed.has(pairKey(x.row.id, m.row.id)))) continue;
      const t = traits(m.row), conflict = traitConflict(have, t, rules);
      if (conflict) { skipped[conflict]++; left.push({ x: keep, y: m.row, score: m.score, reason: conflict }); continue; }
      have = joinTraits(have, t);
      taken.add(m.row.id);
      merge.push(m);
    }
    if (merge.length) { kept.add(keep.id); groups.push({ keep, merge }); }
  }
  groups.sort((a, b) => b.merge[0].score - a.merge[0].score || a.keep.name.localeCompare(b.keep.name));
  const listed: BulkGroup[] = [];
  let n = 0;
  for (const g of groups) {
    if (n >= PLAN_LIMIT) break;
    const merge = g.merge.slice(0, PLAN_LIMIT - n);
    n += merge.length;
    listed.push({ keep: toDup(g.keep, tenantName), merge: merge.map((m) => ({ product: toDup(m.row, tenantName), score: Math.floor(m.score * 1000) / 1000 })) });
  }
  // Stock that a different pack size will convert, shown before merging.
  const converting = listed.flatMap((g) => g.merge.filter((m) => m.product.packing !== g.keep.packing));
  if (converting.length) {
    const stock = new Map((await sql.execute(
      `SELECT product_id AS id, SUM(qty) AS q FROM product_batches WHERE product_id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL GROUP BY product_id`,
      [JSON.stringify(converting.map((m) => m.product.id))])).rows.map((r) => [String(r.id), num(r.q)]));
    for (const m of converting) m.stock = stock.get(m.product.id) ?? 0;
  }
  // The best matches among those left out, to look at (the counts above cover all of them).
  left.sort((p, q) => q.score - p.score);
  const leftOut = left.slice(0, LEFT_OUT_LIMIT).map((p) => ({ a: toDup(p.x, tenantName), b: toDup(p.y, tenantName), score: Math.floor(p.score * 1000) / 1000, reason: p.reason }));
  return { groups: listed, totalProducts: taken.size, listedProducts: n, skipped, leftOut, leftOutTotal: left.length };
}

const REASONS: Record<SkipReason, string> = { numbers: "different numbers", form: "different form", variant: "different name", strength: "different strength", ingredient: "different ingredients", company: "different company", barcode: "different barcode", packing: "different packing" };

/** Merges many ticked products at once: each is checked again, then the whole
 * call is written in one batch (all or nothing). One statement per table, so a
 * large selection does not search the tables once per product. */
export async function mergeMany(sql: Sql, caller: Caller, b: Record<string, unknown>): Promise<BulkResult> {
  const group = (String(b.group) === "general_store" ? "general_store" : "pharma") as SharedCatalogGroup;
  const minScore = bulkScore(b.minScore);
  const rules = rulesOf(b.rules);
  const asked: { keep: string; merge: string }[] = [];
  const keepIds = new Set<string>(), mergeIds = new Set<string>();
  for (const g of Array.isArray(b.groups) ? (b.groups as { survivorId?: unknown; mergeIds?: unknown }[]) : []) {
    const keep = typeof g?.survivorId === "string" ? g.survivorId : "";
    for (const m of Array.isArray(g?.mergeIds) ? g.mergeIds.map(String) : []) {
      if (!keep || !m || m === keep || mergeIds.has(m)) continue;
      keepIds.add(keep);
      mergeIds.add(m);
      asked.push({ keep, merge: m });
    }
  }
  if (!asked.length) throw new HttpError(400, "Choose the products to merge.");
  if (asked.length > BULK_BATCH) throw new HttpError(400, `At most ${BULK_BATCH} products can be merged at a time.`);
  if ([...keepIds].some((k) => mergeIds.has(k))) throw new HttpError(400, "A product cannot be both kept and merged.");

  const ids = [...keepIds, ...mergeIds];
  const rows = new Map((await sql.execute(`SELECT * FROM products WHERE id IN (${marks(ids.length)}) AND deleted_at IS NULL`, ids)).rows.map((r) => [String(r.id), r]));
  const types = new Map((await sql.execute(`SELECT id, business_type FROM tenants`)).rows.map((r) => [String(r.id), str(r.business_type)]));
  const dismissed = await dismissedPairs(sql);
  const tables = await productTables(sql);
  const serials = await serialsOf(sql, tables, ids);

  const skipped: BulkResult["skipped"] = [];
  const accepted: { keep: Record<string, unknown>; merge: Record<string, unknown> }[] = [];
  const byKeep = new Map<string, { have: Traits; members: Record<string, unknown>[]; serials: Set<string> }>();
  for (const a of asked) {
    const S = rows.get(a.keep), M = rows.get(a.merge);
    const skip = (reason: string) => skipped.push({ id: a.merge, name: String(M?.name ?? a.merge), reason });
    if (!S || !M) { skip("merged or deleted meanwhile"); continue; }
    if (S.tenant_id != null || S.catalog_group !== group) { skip("the kept product is not in this catalogue"); continue; }
    const visible = M.tenant_id == null ? M.catalog_group === group : sharedCatalogGroupsFor(types.get(String(M.tenant_id)) ?? null).includes(group);
    if (!visible) { skip("not in this catalogue"); continue; }
    const s = S as unknown as Row, m = M as unknown as Row;
    const x = nameInfo(s.name), y = nameInfo(m.name);
    const g = byKeep.get(a.keep) ?? { have: traits(s), members: [], serials: new Set(serials.get(a.keep)) };
    const reason = nameBlock(x, s.name, y, m.name, minScore) ?? drugBlock(s, m, x.nums !== "") ?? traitConflict(g.have, traits(m), rules);
    if (reason) { skip(REASONS[reason]); continue; }
    if (similarity(x, y) < minScore) { skip("the names match less than chosen"); continue; }
    if (dismissed.has(pairKey(a.keep, a.merge)) || g.members.some((o) => dismissed.has(pairKey(String(o.id), a.merge)))) { skip("marked as not duplicates"); continue; }
    const mine = serials.get(a.merge) ?? [];
    if (mine.some((v) => g.serials.has(v))) { skip("shares serial numbers"); continue; }
    mine.forEach((v) => g.serials.add(v));
    g.have = joinTraits(g.have, traits(m));
    g.members.push(M);
    byKeep.set(a.keep, g);
    accepted.push({ keep: S, merge: M });
  }
  if (!accepted.length) return { ok: true, merged: 0, moved: 0, skipped };
  const moved = await writeMerges(sql, caller, tables, accepted, b.fillBlanks !== false, []);
  return { ok: true, merged: accepted.length, moved, skipped };
}

/** Each product's serial numbers (with their business): two that share one cannot become one. */
async function serialsOf(sql: Sql, tables: { table: string }[], ids: string[]): Promise<Map<string, string[]>> {
  const serials = new Map<string, string[]>();
  if (!tables.some((x) => x.table === "es_serials")) return serials;
  for (const r of (await sql.execute(`SELECT tenant_id, serial, product_id FROM es_serials WHERE product_id IN (${marks(ids.length)})`, ids)).rows) {
    const p = String(r.product_id), l = serials.get(p) ?? [];
    l.push(JSON.stringify([r.tenant_id, r.serial]));
    serials.set(p, l);
  }
  return serials;
}

type Accepted = { keep: Record<string, unknown>; merge: Record<string, unknown> }[];

/** Writes checked merges (and `extra` statements) as one batch, all or nothing.
 * Returns the records moved. */
async function writeMerges(sql: Sql, caller: Caller, tables: ProductTable[], accepted: Accepted, fillBlanks: boolean, extra: ClientStatement[]): Promise<number> {
  if (!accepted.length) {
    if (extra.length) await sql.batch(extra);
    return 0;
  }
  const has = (t: string) => tables.some((x) => x.table === t);
  const t = now();
  const gone = accepted.map((a) => String(a.merge.id));
  const records = await recordsOf(sql, tables, [...new Set([...gone, ...accepted.map((a) => String(a.keep.id))])]);
  const fills: ClientStatement[] = [];
  /** Each kept product's pack size once its blanks are filled. */
  const packs = new Map<string, number>();
  const groups = new Map<string, { keep: Record<string, unknown>; members: Record<string, unknown>[] }>();
  for (const a of accepted) {
    const g = groups.get(String(a.keep.id));
    if (g) g.members.push(a.merge); else groups.set(String(a.keep.id), { keep: a.keep, members: [a.merge] });
  }
  for (const [id, g] of groups) {
    const fill = fillBlanks ? await blankFills(sql, g.keep, g.members, heldPerPack(records.get(id))) : {};
    const sets = Object.keys(fill);
    if (sets.length) fills.push({ sql: `UPDATE products SET ${sets.map((f) => `${f} = ?`).join(", ")}, updated_at = ? WHERE id = ?`, args: [...sets.map((f) => fill[f]), t, id] });
    packs.set(id, packOf(fill.packing ?? g.keep.packing));
  }

  const statements: ClientStatement[] = [];
  // The log first: a product merged or deleted since it was read leaves a name
  // empty, which fails the insert and so the whole batch.
  const live = `(SELECT name FROM products WHERE id = ? AND deleted_at IS NULL)`;
  for (const { keep, merge } of accepted) {
    statements.push({
      sql: `INSERT INTO product_merges (id, survivor_id, survivor_name, merged_id, merged_name, merged_tenant_id, moved, merged_by, created_at) VALUES (?, ?, ${live}, ?, ${live}, ?, ?, ?, ?)`,
      args: [randomUUID(), keep.id, keep.id, merge.id, merge.id, merge.tenant_id ?? null, JSON.stringify(records.get(String(merge.id)) ?? {}), caller.userId, t],
    });
  }
  // Into the kept product's pack size first, while the records still carry the merged product.
  const changes = accepted.map((a) => ({ id: a.merge.id, from: packOf(a.merge.packing), to: packs.get(String(a.keep.id))! }));
  statements.push(...repackStatements(tables, changes, t));
  accepted.forEach((a, i) => { const c = changes[i]; if (Math.abs(c.from - c.to) > 1e-9 && heldPerPack(records.get(String(c.id)))) statements.push(repackNote(caller, a.merge, a.keep.id, c, t)); });
  const toKept = (pairs: Accepted) => ({ sql: `CASE product_id ${pairs.map(() => "WHEN ? THEN ?").join(" ")} END`, args: pairs.flatMap((p) => [p.merge.id, p.keep.id]) });
  const moves: number[] = [];
  const repoint = (table: string, hasUpdated: boolean, pairs: Accepted) => {
    const c = toKept(pairs);
    moves.push(statements.length);
    statements.push({
      sql: `UPDATE ${table} SET product_id = ${c.sql}${hasUpdated ? ", updated_at = ?" : ""} WHERE product_id IN (${marks(pairs.length)})`,
      args: [...c.args, ...(hasUpdated ? [t] : []), ...pairs.map((p) => p.merge.id)],
    });
  };
  /** A merged product's row where the kept product already has one (for the same business). */
  const keptHas = (table: string, pairs: Accepted, same: string) => {
    const c = toKept(pairs);
    return {
      sql: `product_id IN (${marks(pairs.length)}) AND EXISTS (SELECT 1 FROM ${table} k WHERE k.product_id = ${c.sql.replace("CASE product_id", `CASE ${table}.product_id`)}${same})`,
      args: [...pairs.map((p) => p.merge.id), ...c.args],
    };
  };
  // Tables with one row per product (and business) go in rounds: the first merged
  // product of every group, then the second…, so each round sees the one before.
  const rounds: Accepted[] = [];
  const place = new Map<unknown, number>();
  for (const a of accepted) { const i = place.get(a.keep.id) ?? 0; place.set(a.keep.id, i + 1); (rounds[i] ??= []).push(a); }
  const ONE_PER_PRODUCT = new Set(["product_flat_discounts", "web_products", "catalog_prices"]);
  for (const round of rounds) {
    if (has("product_flat_discounts")) {
      const w = keptHas("product_flat_discounts", round, ` AND k.tenant_id = product_flat_discounts.tenant_id AND k.deleted_at IS NULL`);
      statements.push({ sql: `UPDATE product_flat_discounts SET deleted_at = ?, updated_at = ? WHERE deleted_at IS NULL AND ${w.sql}`, args: [t, t, ...w.args] });
    }
    if (has("web_products")) {
      const w = keptHas("web_products", round, ` AND k.tenant_id = web_products.tenant_id`);
      statements.push({ sql: `DELETE FROM web_products WHERE ${w.sql}`, args: w.args });
    }
    if (has("catalog_prices")) {
      const w = keptHas("catalog_prices", round, "");
      statements.push({ sql: `DELETE FROM catalog_prices WHERE ${w.sql}`, args: w.args });
    }
    for (const { table, hasUpdated } of tables) if (ONE_PER_PRODUCT.has(table)) repoint(table, hasUpdated, round);
  }
  for (const { table, hasUpdated } of tables) if (!ONE_PER_PRODUCT.has(table)) repoint(table, hasUpdated, accepted);
  statements.push({ sql: `UPDATE products SET deleted_at = ?, updated_at = ? WHERE id IN (${marks(gone.length)})`, args: [t, t, ...gone] });
  statements.push(...fills, ...extra);
  const affected = await sql.batch(statements);
  return moves.reduce((sum, i) => sum + (affected[i] ?? 0), 0);
}

// ── Same name, different strengths ──────────────────────────────────────────

export interface StrengthItem { keep: DupProduct; newName: string; strength: string; merge: DupProduct[] }
export interface StrengthGroup { name: string; items: StrengthItem[]; left: { product: DupProduct; reason: string }[] }
export interface StrengthPlan { groups: StrengthGroup[]; totalGroups: number; totalRenames: number; totalMerges: number }
export interface StrengthResult { ok: true; renamed: number; merged: number; moved: number; skipped: BulkResult["skipped"] }

const ALL_RULES: BulkRules = { company: true, barcode: true, packing: true };
/** Names that are one name: case, punctuation, spacing and form spellings aside. */
function repeatKey(name: string): string {
  const plus = name.split("+").length;
  return /[^\x00-\x7F]/.test(name) ? name.trim().toUpperCase() : `${normalizeName(name).replace(/ /g, "")}|${plus}`;
}
/** Sub category and unit names: what says a product's form when its name does not. */
async function formHints(sql: Sql): Promise<(r: Row) => string> {
  const names = async (table: "sub_categories" | "uoms") => new Map((await sql.execute(`SELECT id, name FROM ${table}`)).rows.map((r) => [String(r.id), String(r.name)]));
  const subs = await names("sub_categories"), units = await names("uoms");
  return (r) => formOf(r.name, subs.get(String(r.sub_category_id)), units.get(String(r.base_unit_id)));
}
const STRENGTH_COLS = `${COLS}, sub_category_id`;

/** Why `m` is not the same medicine as `keep` (both named alike, with strengths), or null. */
function apart(keep: Row, m: Row, form: (r: Row) => string): string | null {
  const s = strengthOf(keep.description), t = strengthOf(m.description);
  if (!s || !t) return "no strength in its description";
  if (s.key !== t.key) return REASONS.strength;
  if (form(keep) !== form(m)) return REASONS.form;
  const drug = drugBlock(keep, m, true);
  return drug ? REASONS[drug] : null;
}

/** What "Same names" would do: shared products that share a name, grouped by it. */
export async function planStrengthNames(sql: Sql, o: { group: SharedCatalogGroup; q?: string }): Promise<StrengthPlan> {
  const rows = (await sql.execute(`SELECT ${STRENGTH_COLS} FROM products WHERE tenant_id IS NULL AND catalog_group = ? AND deleted_at IS NULL`, [o.group])).rows as unknown as Row[];
  const form = await formHints(sql);
  const dismissed = await dismissedPairs(sql);
  const q = (o.q ?? "").trim().toUpperCase();
  const byName = new Map<string, Row[]>();
  for (const r of rows) { const k = repeatKey(r.name), l = byName.get(k); if (l) l.push(r); else byName.set(k, [r]); }
  const none = new Map<string, string>();
  const groups: StrengthGroup[] = [];
  let totalGroups = 0, totalRenames = 0, totalMerges = 0, listed = 0;
  const repeated = [...byName.values()].filter((l) => l.length > 1 && (!q || l.some((r) => r.name.toUpperCase().includes(q)))).sort((a, b) => a[0].name.localeCompare(b[0].name));
  for (const same of repeated) {
    const left: { row: Row; reason: string }[] = [];
    const clusters: { keep: Row; s: Strength; have: Traits; merge: Row[] }[] = [];
    for (const r of [...same].sort(betterFirst)) {
      const s = strengthOf(r.description);
      if (!s) { left.push({ row: r, reason: "no strength in its description" }); continue; }
      const into = clusters.find((c) => !apart(c.keep, r, form) && !traitConflict(c.have, traits(r), ALL_RULES) && ![c.keep, ...c.merge].some((x) => dismissed.has(pairKey(x.id, r.id))));
      if (into) { into.merge.push(r); into.have = joinTraits(into.have, traits(r)); }
      else clusters.push({ keep: r, s, have: traits(r), merge: [] });
    }
    // The strength goes into the names only where it tells them apart.
    const differ = new Set(clusters.map((c) => `${c.s.key}|${form(c.keep)}`)).size > 1;
    const items: StrengthItem[] = [];
    for (const c of clusters) {
      const named = differ ? nameWithStrength(c.keep.name, c.s, form(c.keep)) : c.keep.name;
      if (named === null) left.push({ row: c.keep, reason: nameDisagrees(c.keep.name, c.s) ? `its name and description give different strengths (${c.s.label})` : c.s.parts > MAX_PARTS_IN_NAME ? "too many ingredients to put in the name" : "its name needs a person to look" });
      const newName = named ?? c.keep.name;
      if (!c.merge.length && newName === c.keep.name) continue;
      items.push({ keep: toDup(c.keep, none), newName, strength: c.s.label, merge: c.merge.map((m) => toDup(m, none)) });
    }
    if (!items.length) continue;
    // Lowest strength first.
    items.sort((a, b) => a.newName.localeCompare(b.newName, undefined, { numeric: true }) || a.strength.localeCompare(b.strength, undefined, { numeric: true }));
    const merges = items.reduce((n, i) => n + i.merge.length, 0);
    totalGroups++;
    totalMerges += merges;
    totalRenames += items.filter((i) => i.newName !== i.keep.name).length;
    // Whole names only: a name half done would no longer be seen as repeated.
    if (listed < PLAN_LIMIT) {
      listed += items.length + merges;
      groups.push({ name: same[0].name, items, left: left.map((l) => ({ product: toDup(l.row, none), reason: l.reason })) });
    }
  }
  return { groups, totalGroups, totalRenames, totalMerges };
}

/** Renames and merges the ticked products of "Same names", each checked again,
 * in one batch (all or nothing). */
export async function applyStrengthNames(sql: Sql, caller: Caller, b: Record<string, unknown>): Promise<StrengthResult> {
  const group = (String(b.group) === "general_store" ? "general_store" : "pharma") as SharedCatalogGroup;
  type Asked = { keep: string; name: string; merge: string[] };
  const asked: Asked[] = [];
  const used = new Set<string>();
  for (const i of Array.isArray(b.items) ? (b.items as { keepId?: unknown; newName?: unknown; mergeIds?: unknown }[]) : []) {
    const keep = typeof i?.keepId === "string" ? i.keepId : "";
    if (!keep || used.has(keep)) continue;
    used.add(keep);
    const merge = (Array.isArray(i.mergeIds) ? i.mergeIds.map(String) : []).filter((m) => m && !used.has(m));
    merge.forEach((m) => used.add(m));
    asked.push({ keep, name: typeof i.newName === "string" ? i.newName.trim() : "", merge });
  }
  if (!asked.length) throw new HttpError(400, "Choose the products.");
  if (used.size > BULK_BATCH) throw new HttpError(400, `At most ${BULK_BATCH} products can be changed at a time.`);
  const ids = [...used];
  const rows = new Map((await sql.execute(`SELECT * FROM products WHERE id IN (${marks(ids.length)}) AND deleted_at IS NULL`, ids)).rows.map((r) => [String(r.id), r]));
  const form = await formHints(sql);
  const dismissed = await dismissedPairs(sql);
  const tables = await productTables(sql);
  const serials = await serialsOf(sql, tables, ids);
  const shared = (r: Record<string, unknown>) => r.tenant_id == null && r.catalog_group === group;
  const skipped: BulkResult["skipped"] = [];
  const accepted: Accepted = [];
  const renames: ClientStatement[] = [];
  let renamed = 0;
  const t = now();
  for (const a of asked) {
    const K = rows.get(a.keep);
    const skip = (id: string, reason: string) => skipped.push({ id, name: String(rows.get(id)?.name ?? id), reason });
    if (!K || !shared(K)) { for (const id of [a.keep, ...a.merge]) skip(id, K ? "not in this catalogue" : "merged or deleted meanwhile"); continue; }
    const keep = K as unknown as Row;
    const s = strengthOf(keep.description);
    // Only the name the rules give, or the name it has.
    if (a.name !== keep.name && (!s || a.name !== nameWithStrength(keep.name, s, form(keep)))) { for (const id of [a.keep, ...a.merge]) skip(id, "the product changed meanwhile"); continue; }
    let have = traits(keep);
    const mine = new Set(serials.get(a.keep));
    const members: string[] = [a.keep];
    for (const id of a.merge) {
      const M = rows.get(id);
      if (!M || !shared(M)) { skip(id, M ? "not in this catalogue" : "merged or deleted meanwhile"); continue; }
      const m = M as unknown as Row;
      const conflict = traitConflict(have, traits(m), ALL_RULES);
      const reason = repeatKey(m.name) !== repeatKey(keep.name) ? "the names differ" : apart(keep, m, form) ?? (conflict ? REASONS[conflict] : null);
      if (reason) { skip(id, reason); continue; }
      if (members.some((x) => dismissed.has(pairKey(x, id)))) { skip(id, "marked as not duplicates"); continue; }
      const theirs = serials.get(id) ?? [];
      if (theirs.some((v) => mine.has(v))) { skip(id, "shares serial numbers"); continue; }
      theirs.forEach((v) => mine.add(v));
      have = joinTraits(have, traits(m));
      members.push(id);
      accepted.push({ keep: K, merge: M });
    }
    if (a.name !== keep.name) {
      renamed++;
      renames.push(
        { sql: `UPDATE products SET name = ?, updated_at = ? WHERE id = ? AND name = ? AND deleted_at IS NULL`, args: [a.name, t, a.keep, keep.name] },
        { sql: `INSERT INTO server_audit_log (id, user_id, tenant_id, role, verb, tables, statement, ip, created_at) VALUES (?, ?, NULL, 'super_admin', 'RENAME', 'products', ?, NULL, ?)`, args: [randomUUID(), caller.userId, `${keep.name} → ${a.name} [${a.keep}]`, t] },
      );
    }
  }
  const moved = await writeMerges(sql, caller, tables, accepted, b.fillBlanks !== false, renames);
  return { ok: true, renamed, merged: accepted.length, moved, skipped };
}

export interface MergeLogRow { id: string; at: string; survivorId: string; survivorName: string; mergedName: string; mergedTenant: string | null; moved: Record<string, number> }

/** Super Admin > Duplicate Products. */
export async function duplicatesAction(sql: Sql, caller: Caller, b: Record<string, unknown>): Promise<unknown> {
  if (caller.role !== "super_admin" || caller.platformRole) throw new HttpError(403, "Only the platform owner merges products.");
  const group = (String(b.group) === "general_store" ? "general_store" : "pharma") as SharedCatalogGroup;
  switch (b.action) {
    case "pairs": return findDuplicatePairs(sql, { group, minScore: Number(b.minScore), q: typeof b.q === "string" ? b.q : "", limit: Number(b.limit) || 100 });
    case "merge": return mergeProducts(sql, caller, b);
    case "plan": return planBulkMerge(sql, { group, minScore: b.minScore, q: typeof b.q === "string" ? b.q : "", rules: b.rules, own: b.own === true });
    case "merge-many": return mergeMany(sql, caller, b);
    case "strength-plan": return planStrengthNames(sql, { group, q: typeof b.q === "string" ? b.q : "" });
    case "strength-apply": return applyStrengthNames(sql, caller, b);
    case "dismiss": {
      const x = typeof b.aId === "string" ? b.aId : "", y = typeof b.bId === "string" ? b.bId : "";
      if (!x || !y || x === y) throw new HttpError(400, "Choose the two products.");
      const [a, c] = x < y ? [x, y] : [y, x];
      await sql.execute(`INSERT OR IGNORE INTO product_duplicate_dismissals (id, a_id, b_id, dismissed_by, created_at) VALUES (?, ?, ?, ?, ?)`, [randomUUID(), a, c, caller.userId, now()]);
      return { ok: true };
    }
    case "log": {
      const rows = (await sql.execute(
        `SELECT m.*, t.name AS tenant_name FROM product_merges m LEFT JOIN tenants t ON t.id = m.merged_tenant_id ORDER BY m.created_at DESC LIMIT 200`)).rows;
      return rows.map((r): MergeLogRow => {
        let moved: Record<string, number> = {};
        try { moved = JSON.parse(String(r.moved ?? "{}")); } catch { moved = {}; }
        return { id: String(r.id), at: String(r.created_at), survivorId: String(r.survivor_id), survivorName: String(r.survivor_name), mergedName: String(r.merged_name), mergedTenant: str(r.tenant_name), moved };
      });
    }
    case "usage": {
      // How much each product of a pair is used, before choosing which to keep.
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 10);
      const out: Record<string, { batches: number; stock: number; invoices: number; purchases: number; businesses: number }> = {};
      for (const id of ids) {
        const one = async (q: string) => num((await sql.execute(q, [id])).rows[0]?.n);
        out[id] = {
          batches: await one(`SELECT COUNT(*) AS n FROM product_batches WHERE product_id = ? AND deleted_at IS NULL`),
          stock: await one(`SELECT COALESCE(SUM(qty), 0) AS n FROM product_batches WHERE product_id = ? AND deleted_at IS NULL`),
          invoices: await one(`SELECT COUNT(*) AS n FROM invoice_items WHERE product_id = ? AND deleted_at IS NULL`),
          purchases: await one(`SELECT COUNT(*) AS n FROM purchase_items WHERE product_id = ? AND deleted_at IS NULL`),
          businesses: await one(`SELECT COUNT(DISTINCT tenant_id) AS n FROM product_batches WHERE product_id = ? AND deleted_at IS NULL`),
        };
      }
      return out;
    }
    default: throw new HttpError(400, "Unknown action.");
  }
}
