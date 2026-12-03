/**
 * Loads db/supplier-directory.json (made by scripts/parse-distributors.py from the DRAP
 * "Distributors List.pdf") into supplier_directory in the shared Turso database in .env.local.
 * Run after migrate-turso.cjs has applied v118 and v119. Safe to run again: a row already there
 * (same district, name and licence) is left as it is.
 *
 *   node scripts/import-supplier-directory.cjs --check   what would be added; nothing written
 *   node scripts/import-supplier-directory.cjs           add the rows
 */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const envPath = path.join(__dirname, '..', '.env.local');
const env = fs.existsSync(envPath)
  ? Object.fromEntries(fs.readFileSync(envPath, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }))
  : {};
const URL = ((env.TURSO_DATABASE_URL || env.NEXT_PUBLIC_TURSO_DATABASE_URL) ?? '').replace('libsql://', 'https://');
const TOKEN = (env.TURSO_AUTH_TOKEN || env.NEXT_PUBLIC_TURSO_AUTH_TOKEN) ?? '';
if (!URL || !TOKEN) { console.error('Missing TURSO_DATABASE_URL / TURSO_AUTH_TOKEN in .env.local'); process.exit(1); }
const CHECK = process.argv.includes('--check');

const val = (v) => (v == null || v === '' ? { type: 'null' } : { type: 'text', value: String(v) });
const nameKey = (n) => { const t = n.trim(); return (/^m\/s /i.test(t) ? t.slice(4) : t).trim().toLowerCase(); };

async function pipeline(stmts) {
  const res = await fetch(`${URL}/v2/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [...stmts.map((s) => ({ type: 'execute', stmt: { sql: s.sql, args: (s.args ?? []).map(val) } })), { type: 'close' }] }),
  });
  const data = await res.json();
  for (const r of data.results ?? []) if (r.type === 'error') throw new Error(r.error?.message ?? 'SQL error');
  return data.results.slice(0, -1).map((r) => r.response?.result);
}

(async () => {
  const rows = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'db', 'supplier-directory.json'), 'utf8'));
  const have = (await pipeline([{ sql: 'SELECT COUNT(*) AS n FROM supplier_directory' }]))[0].rows[0][0].value;
  console.log(`${rows.length} rows in the file, ${have} already in the directory.`);
  // A row without a licence number is a repeat when the same name has one in the same district.
  const licensed = new Set(rows.filter((r) => r.licence).map((r) => `${r.district}|${nameKey(r.name)}`));
  const todo = rows.filter((r) => r.licence || !licensed.has(`${r.district}|${nameKey(r.name)}`));
  if (CHECK) { console.log(`Would add up to ${todo.length} (rows already there are skipped).`); return; }
  const now = new Date().toISOString();
  let added = 0;
  const SQL = `INSERT OR IGNORE INTO supplier_directory (id, district, town, name, name_key, licence_no, licence_key, address, source, approved, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'licence', 1, ?, ?)`;
  for (let i = 0; i < todo.length; i += 200) {
    const part = todo.slice(i, i + 200);
    const out = await pipeline(part.map((r) => ({ sql: SQL, args: [randomUUID(), r.district, r.town, r.name, nameKey(r.name), r.licence, r.licence ?? '', r.address, now, now] })));
    added += out.reduce((n, x) => n + Number(x?.affected_row_count ?? 0), 0);
    process.stdout.write(`\r${Math.min(i + 200, todo.length)} / ${todo.length}`);
  }
  const after = (await pipeline([{ sql: 'SELECT COUNT(*) AS n FROM supplier_directory' }]))[0].rows[0][0].value;
  console.log(`\nAdded ${added}. The directory now has ${after}.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
