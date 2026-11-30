/**
 * Catalogue performance on a representative dataset (invented): 73,000 shared
 * medicines plus a pharmacy's own 2,000 stocked products. Runs the real app,
 * server-copy and desktop-copy code on SQLite files on this computer (no
 * network: transfer sizes are reported so network time can be worked out).
 *
 *   node --import ./tests/register.mjs --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning tests/bench/catalogue.bench.mts [label]
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestSchemaVersion, applySchema } from "../catalog/fullDb.ts";
import { sqliteSql } from "../server/sqliteSql.ts";
import { setTestDb } from "../shims/db.ts";
import { useAuthStore, type SessionTenant } from "@/store/authStore";
import type { Caller } from "@/server/sqlPolicy";
import type { Schema, Scope } from "@/server/tenantScope";
import { replicaChanges, replicaPage, replicaTables, type ReplicaInfo } from "@/server/replica";
import { Mirror } from "../../desktop/src/core/mirror.ts";
import { copyReady, fillCopy, followCopy, type ReplicaCall } from "../../desktop/src/core/replicaSync.ts";
import * as products from "@/lib/repo/products";

const SHARED = Number(process.env.BENCH_SHARED ?? 73_000);
const OWN = 2_000;
const label = process.argv[2] ?? "run";
const root = mkdtempSync(join(tmpdir(), "mavin-bench-"));
const SCHEMA_SQL = (() => {
  const rs = readFileSync(new URL("../../src-tauri/src/lib.rs", import.meta.url), "utf8");
  const parts: string[] = [];
  for (let v = 1; ; v++) {
    const m = new RegExp(String.raw`fn ${v === 1 ? "schema_sql" : `schema_sql_v${v}`}\(\)[^{]*\{\s*r#"([\s\S]*?)"#`).exec(rs);
    if (!m) break;
    parts.push(`${m[1]}\n;`);
  }
  return parts.join("\n");
})();

const results: Record<string, unknown> = { label, shared: SHARED, own: OWN };
const ms = (n: number) => Math.round(n * 10) / 10;
async function timed<T>(fn: () => T | Promise<T>): Promise<[number, T]> {
  const a = performance.now();
  const out = await fn();
  return [ms(performance.now() - a), out];
}
async function median(fn: () => unknown | Promise<unknown>, times = 15) {
  const all: number[] = [];
  let last: unknown;
  for (let i = 0; i < times; i++) { const [t, o] = await timed(fn); all.push(t); last = o; }
  all.sort((a, b) => a - b);
  return { medianMs: all[Math.floor(times / 2)], maxMs: all[times - 1], rows: Array.isArray(last) ? last.length : (last as { rows?: unknown[] })?.rows?.length };
}

// ── The server's database ───────────────────────────────────────────
const serverFile = join(root, "server.db");
const server = new DatabaseSync(serverFile, { enableForeignKeyConstraints: false });
for (let v = 1; v <= latestSchemaVersion(); v++) applySchema(server, v);
const at = "2026-11-01T00:00:00.000Z";
const GENERICS = ["Paracetamol", "Ibuprofen", "Amoxicillin + Clavulanic acid", "Omeprazole", "Metformin", "Amlodipine", "Atorvastatin", "Cetirizine", "Azithromycin", "Ciprofloxacin", "Diclofenac", "Salbutamol", "Montelukast", "Losartan", "Esomeprazole"];
const BRANDS = ["Panadol", "Brufen", "Augmentin", "Risek", "Glucophage", "Norvasc", "Lipitor", "Zyrtec", "Zetro", "Ciproxin", "Voltral", "Ventolin", "Myteka", "Cozaar", "Nexum"];
const COMPANIES = ["GSK", "Abbott", "Getz", "Haleon", "Searle", "Sami", "Martin Dow", "Hilton"];
const digits = (n: number) => `896${String(n).padStart(10, "0")}`;
server.exec("BEGIN");
server.prepare(`INSERT INTO tenants (id, name, business_type, subscription_status, created_at, updated_at) VALUES ('t1', 'Bench Pharmacy', 'retail_pharmacy', 'active', ?, ?)`).run(at, at);
server.prepare(`INSERT INTO users (id, tenant_id, username, password_hash, password_salt, role, is_active, created_at, updated_at) VALUES ('u1', 't1', 'o', 'h', 's', 'owner', 1, ?, ?)`).run(at, at);
const prod = server.prepare(`INSERT INTO products (id, tenant_id, catalog_group, name, description, company_name, barcode, packing, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 10, ?, ?)`);
for (let i = 0; i < SHARED + OWN; i++) {
  const own = i >= SHARED;
  const g = i % GENERICS.length;
  const created = new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString();
  // Stable, random-looking ids, as the app's own (key order differs from name order).
  const id = `${((i * 2654435761) % 4294967296).toString(16).padStart(8, "0")}-${i}`;
  prod.run(id, own ? "t1" : null, own ? null : "pharma", `${BRANDS[g]} ${own ? "Own " : ""}${(i % 40) * 25 + 25}mg ${["Tab", "Cap", "Syp", "Inj"][i % 4]} ${i}`, GENERICS[g], COMPANIES[i % COMPANIES.length], digits(i), created, created);
  if (own) {
    server.prepare(`INSERT INTO product_batches (id, tenant_id, product_id, batch_no, qty, purchase_price, created_at, updated_at) VALUES (?, 't1', ?, 'B1', ?, 5, ?, ?)`).run(`b-${i}`, id, i % 30, at, at);
    server.prepare(`INSERT INTO price_list (id, tenant_id, product_id, sale_price, wholesale_price, mrp, created_at, updated_at) VALUES (?, 't1', ?, 8, 7, 9, ?, ?)`).run(`pl-${i}`, id, at, at);
  }
}
server.exec("COMMIT");
const schema: Schema = new Map();
for (const r of server.prepare(`SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table'`).all() as { t: string; c: string }[]) {
  if (!schema.has(r.t)) schema.set(r.t, new Set());
  schema.get(r.t)!.add(r.c);
}
const info: ReplicaInfo = { names: new Set(schema.keys()), schema };
const owner: Caller = { userId: "u1", role: "owner", tenantId: "t1", permissions: null, actions: [], tenantDeniedActions: [], businessType: "retail_pharmacy" };
const branch: Scope["branch"] = undefined;
const sql = sqliteSql(server);
const traffic = { calls: 0, bytes: 0 };
const call: ReplicaCall = async <R,>(body: Record<string, unknown>): Promise<R> => {
  let out: unknown;
  if (body.action === "tables") out = await replicaTables(sql, owner, info, branch);
  else if (body.action === "page") out = await replicaPage(sql, owner, info, branch, body.table, body.after);
  else out = await replicaChanges(sql, owner, info, branch, body.since, async () => new Set((await replicaTables(sql, owner, info, branch)).tables));
  const text = JSON.stringify(out);
  traffic.calls++;
  traffic.bytes += text.length;
  return JSON.parse(text) as R;
};

// ── The desktop's copy ──────────────────────────────────────────────
const copyFile = join(root, "copy.db");
const [coldOpen, m] = await timed(() => new Mirror(copyFile, SCHEMA_SQL));
const [fillMs] = await timed(() => fillCopy(m, call));
results.initialDownload = { ms: fillMs, requests: traffic.calls, megabytes: ms(traffic.bytes / 1e6), localFileMB: ms(statSync(copyFile).size / 1e6) };
m.close();
const [warmOpen] = await timed(() => { const again = new Mirror(copyFile, SCHEMA_SQL); copyReady(again); again.close(); });
results.startup = { coldOpenMs: coldOpen, warmOpenMs: warmOpen };

// ── Screens reading the local copy (the app's own functions) ───────
useAuthStore.setState({
  currentUser: { id: "u1", username: "o", displayName: "O", role: "owner", tenantId: "t1", permissions: null },
  currentTenant: { id: "t1", name: "Bench", businessType: "retail_pharmacy", subscriptionStatus: "active", allowedModules: [] } as unknown as SessionTenant,
});
// The connection the app itself reads the copy through (with its settings and indexes).
const reader = new Mirror(copyFile, SCHEMA_SQL);
setTestDb((reader as unknown as { ro: DatabaseSync }).ro);
const repo = products as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
const screens: Record<string, unknown> = {};
if (repo.listProductsForGrid) {
  const [t, rows] = await timed(() => repo.listProductsForGrid() as Promise<unknown[]>);
  screens.productPageAll = { ms: t, rows: rows.length, megabytes: ms(JSON.stringify(rows).length / 1e6) };
}
if (repo.listProductsPage) {
  screens.productPageFirst = await median(() => repo.listProductsPage({ search: "", page: 0 }), 7);
  screens.productPageSearch = await median(() => repo.listProductsPage({ search: "augmentin 625", page: 0 }), 7);
  screens.productPageGeneric = await median(() => repo.listProductsPage({ search: "paracetamol", page: 0 }), 7);
  screens.productPageDeep = await median(() => repo.listProductsPage({ search: "", page: 1000 }), 5);
}
screens.nameSearch = await median(() => repo.searchProductsByNameOrBarcode("augmentin"));
screens.nameSearchRare = await median(() => repo.searchProductsByNameOrBarcode("panadol own 25mg tab 74"));
screens.genericSearch = await median(() => repo.searchProductsByNameOrBarcode("ciprofloxacin"));
screens.noMatch = await median(() => repo.searchProductsByNameOrBarcode("zzzzqqq"));
screens.barcodeExact = await median(() => repo.searchProductsByNameOrBarcode(digits(SHARED - 7)));
if (repo.findProductByBarcode) screens.barcodeLookup = await median(() => repo.findProductByBarcode(digits(SHARED - 7)));
results.localReads = screens;
reader.close();

// ── Changes afterwards ──────────────────────────────────────────────
const follow = new Mirror(copyFile, SCHEMA_SQL);
Object.assign(traffic, { calls: 0, bytes: 0 });
const [idle] = await timed(() => followCopy(follow, call));
results.followNothingNew = { ms: idle, requests: traffic.calls, bytes: traffic.bytes };
server.exec(`UPDATE products SET name = name || ' New', updated_at = '2026-11-02' WHERE rowid IN (SELECT rowid FROM products ORDER BY rowid LIMIT 100)`);
Object.assign(traffic, { calls: 0, bytes: 0 });
const [hundred, n] = await timed(() => followCopy(follow, call));
results.follow100Changes = { ms: hundred, rows: n, requests: traffic.calls, kilobytes: ms(traffic.bytes / 1e3) };
follow.close();

const outDir = new URL("../../.demo/bench/", import.meta.url);
mkdirSync(outDir, { recursive: true });
writeFileSync(new URL(`${label}.json`, outDir), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
server.close();
rmSync(root, { recursive: true, force: true });
