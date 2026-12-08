/** Searching the product catalogue without reading all of it. The online
 * database is billed for every row it reads, and a word looked for anywhere in
 * a name reads every product. So a search reads, from the index, the names and
 * then the generic names that START WITH the first word typed (the other words
 * may be anywhere); only when nothing starts with it are the words looked for
 * anywhere. */
import { dbSelect } from "../db";

/** At most six words; the rest of a longer search adds nothing. */
export const searchWords = (term: string): string[] => term.trim().split(/\s+/).filter(Boolean).slice(0, 6);

/** "Each of these words somewhere in one of these columns" (of products `p`). */
export function wordsAnywhere(words: string[], columns: string[] = ["name", "barcode", "description"]): { clause: string; params: string[] } {
  const one = `(${columns.map((c) => `p.${c} LIKE ?`).join(" OR ")})`;
  return {
    clause: words.map(() => ` AND ${one}`).join(""),
    params: words.flatMap((w) => columns.map(() => `%${w}%`)),
  };
}

/** "This column starts with this word", written so the database reads only that
 * part of the column's index (schema v115, whatever the letters' case). */
export function startsWith(column: "name" | "description", word: string): { clause: string; params: string[] } {
  return { clause: `p.${column} COLLATE NOCASE >= ? AND p.${column} COLLATE NOCASE < ?`, params: [word, `${word}￿`] };
}

/** Looking anywhere reads every product: not for one or two letters. */
export const ANYWHERE_FROM = 3;

export interface CatalogueSearch {
  /** The columns to return, from products `p`. */
  columns?: string;
  /** Which rows of the catalogue this business reads (conditions on `p`). */
  where: string;
  params: unknown[];
  term: string;
  limit: number;
  /** The columns the other words, and a search anywhere, look in. */
  in?: string[];
  /** False when something was already found elsewhere: no search anywhere then. */
  anywhere?: boolean;
  /** A look-up for the bill being typed (see `ReadOptions` in db.ts). */
  entry?: boolean;
}

export async function searchCatalogue<T extends { id: string }>(q: CatalogueSearch): Promise<T[]> {
  const words = searchWords(q.term);
  const columns = q.columns ?? "p.*";
  // Nothing typed: the first names.
  if (!words.length) return dbSelect<T>(`SELECT ${columns} FROM products p WHERE ${q.where} ORDER BY p.name LIMIT ${q.limit}`, q.params, { entry: q.entry });
  const found = new Map<string, T>();
  const rest = wordsAnywhere(words.slice(1), q.in);
  for (const column of ["name", "description"] as const) {
    if (found.size >= q.limit) break;
    const start = startsWith(column, words[0]);
    const rows = await dbSelect<T>(
      `SELECT ${columns} FROM products p WHERE ${start.clause} AND ${q.where}${rest.clause} ORDER BY p.${column} COLLATE NOCASE LIMIT ${q.limit}`,
      [...start.params, ...q.params, ...rest.params],
      { entry: q.entry }
    );
    for (const r of rows) if (found.size < q.limit) found.set(r.id, r);
  }
  if (!found.size && q.anywhere !== false && q.term.trim().length >= ANYWHERE_FROM) {
    // "+p.name": every product is read once and the few found are sorted, rather
    // than the products being fetched one by one in name order.
    const all = wordsAnywhere(words, q.in);
    return dbSelect<T>(
      `SELECT ${columns} FROM products p WHERE ${q.where}${all.clause} ORDER BY +p.name LIMIT ${q.limit}`,
      [...q.params, ...all.params],
      { entry: q.entry }
    );
  }
  return [...found.values()];
}
