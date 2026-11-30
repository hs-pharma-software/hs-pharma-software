/** The desktop app's local copy of a business (Phase 1): the first full copy
 * of every table the signed-in login may read, then only the rows that
 * changed since (from data_changes, filled by triggers, migration v88).
 *
 * Everything is read AS THAT LOGIN, through the same rules as /api/db
 * (sqlPolicy.authorize + the tenantScope rewrite): a staff login's copy holds
 * exactly what it may read online (its branch, no purchase prices when they
 * are hidden from it), never another business's rows. Passwords, secrets
 * and credentials never leave the server.
 *
 * The platform owner's copy holds the catalogue (shared and every business's
 * product list) and the admin lists: businesses, plans and logins
 * (ADMIN_COPY_TABLES), nothing else. */
import { checkStatements, HttpError } from "./db";
import { costHidden, HIDDEN_COLUMNS, type Caller } from "./sqlPolicy";
import type { Schema, Scope } from "./tenantScope";
import type { Sql } from "./subSupers";
import { ADMIN_COPY_TABLES, ADMIN_COPY_WHOLE, REPLICA_EXCLUDED, replicaTableKind } from "./replicaTables";
import { KEEP_DAYS, pruneOldest } from "./prune";

export interface ReplicaInfo { names: Set<string>; schema: Schema }
export const REPLICA_PAGE = 1000;
const CHANGES_PAGE = 2000;
const IN_CHUNK = 400;

const SECRET_COLUMN = /pass(word)?|secret|token|hash|salt|api_?key|private/i;
/** Settings holding credentials (FBR tokens, AI keys ...) never leave. */
const SECRET_SETTING = /token|secret|api_?key|pass(word)?|private|pin\b|credential/i;

/** The column a table's rows are paged and looked up by. */
const keyOf = (table: string) => (table === "settings" ? "key" : "id");

/** Whose copy: the platform owner's, or a business login's. Others have none. */
function copyKind(caller: Caller): "admin" | "business" {
  if (caller.role === "super_admin" && !caller.platformRole) return "admin";
  if (caller.role === "super_admin" || !caller.tenantId) throw new HttpError(403, "The local copy is for a business login.");
  return "business";
}

/** Whether a table is part of this kind of copy (before the login's own read rules). */
function copyable(kind: "admin" | "business", table: string, cols: Set<string>): boolean {
  if (!cols.has(keyOf(table))) return false;
  if (kind === "admin") return ADMIN_COPY_TABLES.includes(table) || ADMIN_COPY_WHOLE.includes(table);
  return !REPLICA_EXCLUDED.has(table) && Boolean(replicaTableKind(table, [...cols]));
}

/** Runs one SELECT as the login (policy check and business rewrite); null when the login may not read it. */
async function readAs(sql: Sql, caller: Caller, info: ReplicaInfo, branch: Scope["branch"] | undefined, text: string, args: unknown[]) {
  let rewritten: string;
  try {
    rewritten = checkStatements(caller, [{ sql: text, args }], info.names, info.schema, branch)[0].sql;
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) return null;
    throw e;
  }
  return (await sql.execute(rewritten, args)).rows;
}

/** Removes what never leaves the server: password and secret columns, purchase prices hidden from this login, credential settings. */
function clean(caller: Caller, table: string, rows: Record<string, unknown>[]) {
  const hideCost = costHidden(caller);
  return rows
    .filter((r) => table !== "settings" || !SECRET_SETTING.test(String(r.key).slice(String(r.key).indexOf("::") + 2)))
    .map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => {
      const c = k.toLowerCase();
      return !HIDDEN_COLUMNS.has(c) && !SECRET_COLUMN.test(c) && !(hideCost && c === "purchase_price");
    })));
}

/** The tables this login's copy holds (those it may read), and the change-log position to follow from after the first copy. */
export async function replicaTables(sql: Sql, caller: Caller, info: ReplicaInfo, branch?: Scope["branch"]) {
  const kind = copyKind(caller);
  const tables: string[] = [];
  for (const [t, cols] of info.schema) {
    if (!copyable(kind, t, cols)) continue;
    // The policy check alone (no database access) decides whether this login may read the table.
    try {
      checkStatements(caller, [{ sql: `SELECT * FROM ${t}`, args: [] }], info.names, info.schema, branch);
      tables.push(t);
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 403)) throw e;
    }
  }
  tables.sort();
  const seq = Number((await sql.execute(`SELECT COALESCE(MAX(seq), 0) AS m FROM data_changes`)).rows[0]?.m ?? 0);
  return { tables, seq };
}

function allowed(kind: "admin" | "business", info: ReplicaInfo, table: unknown): string {
  const t = String(table ?? "").toLowerCase();
  const cols = info.schema.get(t);
  if (!cols || !copyable(kind, t, cols)) throw new HttpError(400, "Unknown table.");
  return t;
}

const keyIndexes = new WeakMap<Sql, Map<string, string | null>>();
/** The table's primary-key index. Reading by it, a page or a list of rows costs
 * only those rows: the business rule ("this business or the shared catalogue")
 * otherwise made the database gather and sort the whole catalogue each time. */
async function keyIndex(sql: Sql, table: string): Promise<string> {
  let known = keyIndexes.get(sql);
  if (!known) keyIndexes.set(sql, (known = new Map()));
  if (!known.has(table)) {
    const r = (await sql.execute(`SELECT name FROM pragma_index_list(?) WHERE origin = 'pk'`, [table])).rows[0];
    const name = r ? String(r.name) : "";
    known.set(table, /^[A-Za-z0-9_]+$/.test(name) ? name : null);
  }
  const name = known.get(table);
  return name ? ` INDEXED BY ${name}` : "";
}

/** One page of the first copy of a table, in key order (resumable: `after` is the last key received). */
export async function replicaPage(sql: Sql, caller: Caller, info: ReplicaInfo, branch: Scope["branch"] | undefined, table: unknown, after: unknown) {
  const t = allowed(copyKind(caller), info, table);
  const k = keyOf(t);
  const from = typeof after === "string" ? after : "";
  const rows = await readAs(sql, caller, info, branch, `SELECT * FROM ${t}${await keyIndex(sql, t)} WHERE ${k} > ? ORDER BY ${k} LIMIT ?`, [from, REPLICA_PAGE + 1]);
  if (rows === null) return { table: t, rows: [], next: null as string | null };
  const more = rows.length > REPLICA_PAGE;
  const page = rows.slice(0, REPLICA_PAGE);
  return { table: t, rows: clean(caller, t, page), next: more ? String(page[page.length - 1][k]) : null };
}

/** The rows changed after `since` (this business's, and shared catalogue rows):
 * current values of those this login may read, and the keys to remove (deleted,
 * or no longer readable by it). */
/** `tables`: the tables this login copies, or a function giving them (called only when there are changes).
 * A business's copy follows the shared catalogue from its own position
 * (`sharedSince`) and may leave it out (`shared: false`): it then asks for it
 * every few hours, and for the business's own records more often. */
export async function replicaChanges(sql: Sql, caller: Caller, info: ReplicaInfo, branch: Scope["branch"] | undefined, since: unknown, tablesOf: Set<string> | (() => Promise<Set<string>>), o: { shared?: unknown; sharedSince?: unknown } = {}) {
  const kind = copyKind(caller);
  const position = (v: unknown) => (v != null && v !== "" && Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null);
  const from = position(since) ?? 0;
  const withShared = kind === "admin" || o.shared !== false;
  // An older app sends one position for both.
  const sharedFrom = kind === "admin" ? from : position(o.sharedSince) ?? from;
  const lowest = withShared ? Math.min(from, sharedFrom) : from;
  // Older than the kept log (a computer switched off for weeks): it copies everything again.
  const oldest = Number((await sql.execute(`SELECT COALESCE(MIN(seq), 0) AS m FROM data_changes`)).rows[0]?.m ?? 0);
  if (lowest > 0 && oldest > lowest + 1) return { upserts: {}, deletes: {}, seq: from, sharedSeq: sharedFrom, more: false, reset: true };
  // The end of the log now: a business with nothing new moves its position here, so the next
  // check never re-reads other businesses' changes (Turso bills every row scanned).
  const top = Number((await sql.execute(`SELECT COALESCE(MAX(seq), 0) AS m FROM data_changes`)).rows[0]?.m ?? 0);
  const upserts: Record<string, Record<string, unknown>[]> = {};
  const deletes: Record<string, string[]> = {};
  // The platform owner's small lists without a change log: always as they are now.
  if (kind === "admin") {
    for (const t of ADMIN_COPY_WHOLE) {
      if (!info.schema.has(t)) continue;
      const rows = await readAs(sql, caller, info, branch, `SELECT * FROM ${t}`, []);
      if (rows?.length) upserts[t] = clean(caller, t, rows);
    }
  }
  if (top <= from && (!withShared || top <= sharedFrom)) return { upserts, deletes, seq: from, sharedSeq: kind === "admin" ? from : sharedFrom, more: false, reset: false };
  let log: Record<string, unknown>[];
  if (kind === "admin") {
    // Every business's changes to the copied lists: one range of the log, by position.
    log = (await sql.execute(
      `SELECT seq, tbl, row_id FROM data_changes WHERE seq > ? AND seq <= ? AND tbl IN (${ADMIN_COPY_TABLES.map(() => "?").join(",")}) ORDER BY seq LIMIT ?`,
      [from, top, ...ADMIN_COPY_TABLES, CHANGES_PAGE])).rows;
  } else {
    // Two index range reads (tenant_id, seq): this business's changes, and shared rows. An OR here would scan every business's log.
    const own = (await sql.execute(`SELECT seq, tbl, row_id FROM data_changes WHERE tenant_id = ? AND seq > ? AND seq <= ? ORDER BY seq LIMIT ?`, [caller.tenantId, from, top, CHANGES_PAGE])).rows;
    const shared = withShared ? (await sql.execute(`SELECT seq, tbl, row_id FROM data_changes WHERE tenant_id IS NULL AND seq > ? AND seq <= ? ORDER BY seq LIMIT ?`, [sharedFrom, top, CHANGES_PAGE])).rows : [];
    log = [...own, ...shared].sort((a, b) => Number(a.seq) - Number(b.seq)).slice(0, CHANGES_PAGE);
  }
  const tables = !log.length ? new Set<string>() : typeof tablesOf === "function" ? await tablesOf() : tablesOf;
  const byTable = new Map<string, Set<string>>();
  for (const r of log) {
    const t = String(r.tbl);
    if (!tables.has(t)) continue;
    if (!byTable.has(t)) byTable.set(t, new Set());
    byTable.get(t)!.add(String(r.row_id));
  }
  for (const [t, idSet] of byTable) {
    const k = keyOf(t);
    const ids = [...idSet];
    const found = new Set<string>();
    const got: Record<string, unknown>[] = [];
    for (let i = 0; i < ids.length; i += IN_CHUNK) {
      const part = ids.slice(i, i + IN_CHUNK);
      const rows = await readAs(sql, caller, info, branch, `SELECT * FROM ${t}${await keyIndex(sql, t)} WHERE ${k} IN (${part.map(() => "?").join(",")})`, part);
      for (const r of rows ?? []) { found.add(String(r[k])); got.push(r); }
    }
    if (got.length) upserts[t] = clean(caller, t, got);
    const gone = ids.filter((id) => !found.has(id));
    if (gone.length) deletes[t] = gone;
  }
  // Stock or prices without the catalogue (a new pack size converts both): their shared products come along.
  if (!withShared && (upserts.product_batches || upserts.price_list) && tables.has("products")) {
    const have = new Set((upserts.products ?? []).map((r) => String(r.id)));
    const ids = [...new Set([...(upserts.product_batches ?? []), ...(upserts.price_list ?? [])].map((r) => String(r.product_id ?? "")))].filter((id) => id && !have.has(id));
    for (let i = 0; i < ids.length; i += IN_CHUNK) {
      const part = ids.slice(i, i + IN_CHUNK);
      const rows = await readAs(sql, caller, info, branch, `SELECT * FROM products${await keyIndex(sql, "products")} WHERE id IN (${part.map(() => "?").join(",")}) AND tenant_id IS NULL`, part);
      if (rows?.length) upserts.products = [...(upserts.products ?? []), ...clean(caller, "products", rows)];
    }
  }
  // A full page: continue after its last change. Otherwise everything up to `top` has been seen.
  const more = log.length === CHANGES_PAGE;
  const last = more ? Number(log[log.length - 1].seq) : top;
  const seq = Math.max(from, last);
  return { upserts, deletes, seq, sharedSeq: kind === "admin" ? seq : withShared ? Math.max(sharedFrom, last) : sharedFrom, more, reset: false };
}

/** Keeps the change log bounded (daily job): entries older than `days` go;
 * a computer whose position is older copies everything again. */
export async function pruneDataChanges(sql: Sql, days: number = KEEP_DAYS.changes) {
  return pruneOldest(sql, "data_changes", "changed_at", days, { key: "seq" });
}
