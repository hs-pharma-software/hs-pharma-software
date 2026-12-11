/** PostgreSQL: a real server when DATABASE_URL is set, embedded PGlite otherwise. */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Row = Record<string, any>;
export interface Q {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Q {
  tx<T>(fn: (q: Q) => Promise<T>): Promise<T>;
  /** Several statements at once, for migrations. */
  script(sql: string): Promise<void>;
  close(): Promise<void>;
}

async function openPostgres(url: string): Promise<Db> {
  const { default: pg } = await import("pg");
  pg.types.setTypeParser(20, Number); // bigint: paisa totals stay well inside 2^53
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const wrap = (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }): Q => ({
    query: async <T>(sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows as T[],
  });
  const inTx = async <T>(fn: (c: any) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const out = await fn(client);
      await client.query("COMMIT");
      return out;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  };
  return {
    ...wrap(pool),
    tx: (fn) => inTx((c) => fn(wrap(c))),
    script: (sql) => inTx(async (c) => void (await c.query(sql))),
    close: () => pool.end(),
  };
}

async function openEmbedded(dir: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (!dir.startsWith("memory://")) mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir);
  await lite.waitReady;
  const wrap = (c: { query: (s: string, p?: any[]) => Promise<{ rows: unknown[] }> }): Q => ({
    query: async <T>(sql: string, params: unknown[] = []) => (await c.query(sql, params as any[])).rows as T[],
  });
  return {
    ...wrap(lite),
    tx: <T>(fn: (q: Q) => Promise<T>) => lite.transaction((t) => fn(wrap(t))) as Promise<T>,
    script: async (sql) => void (await lite.exec(sql)),
    close: () => lite.close(),
  };
}

export async function migrate(db: Db, dir = join(process.cwd(), "migrations")) {
  await db.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const done = new Set((await db.query<{ name: string }>("SELECT name FROM schema_migrations")).map((r) => r.name));
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    // One script: the migration and its record commit together.
    await db.script(`${readFileSync(join(dir, name), "utf8")}\n; INSERT INTO schema_migrations (name) VALUES ('${name.replace(/'/g, "")}');`);
  }
}

export async function openDb(url = process.env.DATABASE_URL || join(process.cwd(), "data", "pgdata")): Promise<Db> {
  const db = /^postgres(ql)?:\/\//.test(url) ? await openPostgres(url) : await openEmbedded(url);
  await migrate(db);
  return db;
}
