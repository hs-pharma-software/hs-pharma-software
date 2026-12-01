/** Making the database read rows by their key. Without it, a list of ids plus
 * a business rule ("this business or the shared catalogue") can be answered by
 * gathering every row of the business first, and Turso bills each row read. */
type Reader = { execute(sql: string, args?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };

const keyIndexes = new WeakMap<Reader, Map<string, string | null>>();

/** " INDEXED BY <the table's primary-key index>", or "" when it has none. */
export async function keyIndex(sql: Reader, table: string): Promise<string> {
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
