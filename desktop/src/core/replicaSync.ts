/** The local copy of the business (Phase 1): the first full copy of every
 * table the signed-in login may read, then only the rows changed since,
 * from MAVIN.pk's change log (/api/replica, read as that login). The shared
 * catalogue has its own position in that log, so it can be asked for less often
 * than the business's own records. Screens read
 * this copy while it is complete and nothing saved here is still on its way.
 *
 * The first copy is resumable (table by table, page by page): a closed app or
 * a dropped connection continues where it stopped. */
import type { Mirror } from "./mirror";

/** POST /api/replica as the signed-in login; resolves the `result`. */
export type ReplicaCall = <T>(body: Record<string, unknown>) => Promise<T>;

export const keyOf = (table: string) => (table === "settings" ? "key" : "id");

interface Progress { tables: string[]; seq: number; index: number; after: string; rows?: number }

/** Tables that change rarely and only describe things for sale: screens may read
 * them from the copy even while it waits to be brought up to date. */
export const CATALOGUE_TABLES = new Set(["products", "categories", "sub_categories", "uoms", "generic_names"]);

/** Whether the copy is complete (screens may read it). */
export const copyReady = (m: Mirror) => m.meta("replica_ready") === "1";

/** The tables the copy holds (those this login may read). */
export function copiedTables(m: Mirror): Set<string> {
  try { return new Set(JSON.parse(m.meta("replica_tables") ?? "[]") as string[]); } catch { return new Set(); }
}

/** Fills the copy: every table, page by page, then marks it ready. Tables
 * that appeared on the server since (a newer MAVIN version) are copied too;
 * tables this login may no longer read are emptied. Returns pages copied. */
export async function fillCopy(m: Mirror, call: ReplicaCall, onProgress?: (done: number, total: number, now: { table: string; rows: number }) => void): Promise<number> {
  let p: Progress | null = null;
  try { p = JSON.parse(m.meta("replica_fill") ?? "null") as Progress | null; } catch { p = null; }
  if (!p) {
    const r = await call<{ tables: string[]; seq: number }>({ action: "tables" });
    const have = copyReady(m) ? copiedTables(m) : new Set<string>();
    const known = m.tableNames();
    // A ready copy only needs the tables it does not have yet.
    const todo = r.tables.filter((t) => known.has(t) && !have.has(t));
    for (const t of have) if (!r.tables.includes(t)) m.clearTable(t);
    if (copyReady(m) && !todo.length) {
      m.setMeta("replica_tables", JSON.stringify(r.tables.filter((t) => known.has(t))));
      return 0;
    }
    p = { tables: todo, seq: copyReady(m) ? Number(m.meta("replica_cursor") ?? r.seq) : r.seq, index: 0, after: "" };
    m.setMeta("replica_all", JSON.stringify(r.tables.filter((t) => known.has(t))));
    m.setMeta("replica_fill", JSON.stringify(p));
  }
  let pages = 0;
  while (p.index < p.tables.length) {
    const table = p.tables[p.index];
    if (p.after === "") m.clearTable(table);
    const page = await call<{ rows: Record<string, unknown>[]; next: string | null }>({ action: "page", table, after: p.after });
    const rows = (p.rows ?? 0) + page.rows.length;
    const next: Progress = page.next === null ? { ...p, rows, index: p.index + 1, after: "" } : { ...p, rows, after: page.next };
    // The rows and where to continue from, saved together.
    m.applyChanges({ [table]: page.rows }, {}, keyOf, () => m.setMeta("replica_fill", JSON.stringify(next)));
    p = next;
    pages++;
    onProgress?.(p.index, p.tables.length, { table, rows });
  }
  // Ready only if the file reads back correctly; a damaged one is copied again from the start.
  if (pages && !m.sound()) {
    m.setMeta("replica_fill", "null");
    throw new Error("This computer's copy did not pass its check. It will be copied again.");
  }
  // Changes made while copying are applied next from the position taken before the copy started.
  m.setMeta("replica_tables", m.meta("replica_all") ?? "[]");
  if (!copyReady(m)) {
    m.setMeta("replica_cursor", String(p.seq));
    m.setMeta("replica_shared_cursor", String(p.seq));
    m.setMeta("replica_shared_at", new Date().toISOString());
  }
  m.setMeta("replica_ready", "1");
  m.setMeta("replica_fill", "null");
  m.setMeta("replica_filled_at", new Date().toISOString());
  if (pages) m.analyze();
  return pages;
}

/** Forgets that the copy is complete, so it is copied again. */
export function restartCopy(m: Mirror) {
  for (const k of ["replica_ready", "replica_cursor", "replica_shared_cursor", "replica_shared_at"]) m.setMeta(k, "");
  m.setMeta("replica_tables", "[]");
  m.setMeta("replica_fill", "null");
}

/** Brings a ready copy up to date from the change log: the business's own
 * records, and with `shared` (the default) the shared catalogue too. Returns rows changed. */
export async function followCopy(m: Mirror, call: ReplicaCall, o: { shared?: boolean; onProgress?: (rows: number) => void } = {}): Promise<number> {
  if (!copyReady(m)) return 0;
  const shared = o.shared !== false;
  let n = 0;
  for (let i = 0; i < 100; i++) {
    const since = Number(m.meta("replica_cursor") ?? 0);
    const sharedSince = Number(m.meta("replica_shared_cursor") || since);
    const r = await call<{ upserts: Record<string, Record<string, unknown>[]>; deletes: Record<string, string[]>; seq: number; sharedSeq?: number; more: boolean; reset?: boolean }>({ action: "changes", since, sharedSince, shared });
    if (r.reset) {
      // Off for longer than MAVIN.pk keeps its change log: copy everything again (screens use MAVIN.pk meanwhile).
      restartCopy(m);
      await fillCopy(m, call);
      continue;
    }
    // An older server answers both from the one position.
    m.applyChanges(r.upserts, r.deletes, keyOf, () => { m.setMeta("replica_cursor", String(r.seq)); m.setMeta("replica_shared_cursor", String(r.sharedSeq ?? r.seq)); });
    n += Object.values(r.upserts).reduce((s, x) => s + x.length, 0) + Object.values(r.deletes).reduce((s, x) => s + x.length, 0);
    if (!r.more) break;
    o.onProgress?.(n);
  }
  m.setMeta("replica_followed_at", new Date().toISOString());
  if (shared) m.setMeta("replica_shared_at", new Date().toISOString());
  // A large catch-up changes the tables' sizes: measure them again.
  if (n > 5000) m.analyze();
  return n;
}

const WORD = /[A-Za-z_][A-Za-z0-9_]*/g;

/** A read the copy can answer: no word of it names a table the copy leaves
 * out (such as FBR submissions), wherever it appears (FROM, JOIN, a comma
 * list, a subquery). Strict on purpose: when unsure, the server answers. */
export function answerableLocally(sql: string, copied: Set<string>, schemaTables: Set<string>): boolean {
  for (const t of tablesNamed(sql, schemaTables)) if (!copied.has(t)) return false;
  return true;
}

/** The database tables a statement names anywhere (comments and quoted text aside). */
export function tablesNamed(sql: string, schemaTables: Set<string>): Set<string> {
  const body = sql.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/'(?:[^']|'')*'/g, "''");
  const found = new Set<string>();
  for (const m of body.matchAll(WORD)) {
    const t = m[0].toLowerCase();
    if (schemaTables.has(t)) found.add(t);
  }
  return found;
}

/** A read of the catalogue alone. */
export function catalogueOnly(sql: string, schemaTables: Set<string>): boolean {
  const named = tablesNamed(sql, schemaTables);
  return named.size > 0 && [...named].every((t) => CATALOGUE_TABLES.has(t));
}
