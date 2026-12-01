/** MAVIN for Windows: the Super Admin's billing without internet, and sending
 * it to MAVIN.pk afterwards, once. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import * as server from "../../src/server/platformBilling.ts";
import { HttpError } from "../../src/server/httpError.ts";
import { AdminBilling, LOCAL_SCHEMA, type Send } from "../../desktop/src/core/adminBilling.ts";

let cloud: DatabaseSync;
const args = (a: unknown[] = []) => a.map((v) => (v === undefined ? null : v)) as never[];
const sql: server.Sql = {
  async execute(s, a) {
    const st = cloud.prepare(s);
    if (st.columns().length) return { rows: st.all(...args(a)) as Record<string, unknown>[], rowsAffected: 0 };
    return { rows: [], rowsAffected: Number(st.run(...args(a)).changes) };
  },
  async batch(list) {
    cloud.exec("BEGIN");
    try { const out = list.map((x) => Number(cloud.prepare(x.sql).run(...args(x.args)).changes)); cloud.exec("COMMIT"); return out; } catch (e) { cloud.exec("ROLLBACK"); throw e; }
  },
};
const sa: server.Caller = { userId: "sa", role: "super_admin" };
let clock = new Date("2026-12-01T07:00:00.000Z");
const net = { down: false, loseAnswers: 0, sent: [] as string[] };

/** MAVIN.pk, answering as its route does. */
const send: Send = async (b) => {
  if (net.down) return { status: 0, body: "" };
  net.sent.push(String(b.action));
  try {
    const run: Record<string, () => Promise<unknown>> = {
      overview: () => server.overview(sql, sa, clock), settings: () => server.getSettings(sql, sa), tenants: () => server.listTenants(sql, sa, clock),
      invoices: () => server.listInvoices(sql, sa, b, clock), invoice: () => server.getInvoice(sql, sa, b.id), bulkPreview: () => server.bulkPreview(sql, sa, b, clock),
      reports: () => server.reports(sql, sa, b, clock), sync: () => server.applyOps(sql, sa, b.ops, clock), snapshot: () => server.snapshot(sql, sa, clock),
    };
    const result = await run[String(b.action)]();
    if (b.action === "sync" && net.loseAnswers > 0) { net.loseAnswers--; return { status: 0, body: "" }; }
    return { status: 200, body: JSON.stringify({ result }) };
  } catch (e) {
    return { status: e instanceof HttpError ? e.status : 500, body: JSON.stringify({ error: (e as Error).message }) };
  }
};

let dir = "";
let app: AdminBilling;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the screens' answers
const ask = async (action: string, body: Record<string, unknown> = {}): Promise<{ status: number; result: any; error?: string }> => {
  const r = await app.handle(JSON.stringify({ action, ...body }));
  const j = JSON.parse(r.body || "{}") as { result?: unknown; error?: string };
  return { status: r.status, result: j.result, error: j.error };
};
const count = (t: string) => Number((cloud.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n);
const expiry = () => String((cloud.prepare(`SELECT subscription_expires_at AS e FROM tenants WHERE id = 't1'`).get() as { e: string }).e);
const at = "2026-01-01T00:00:00.000Z";

beforeEach(async () => {
  cloud = fullSchemaDb();
  cloud.prepare(`INSERT INTO subscription_plans (id, name, price, duration_days, created_at, updated_at) VALUES ('p1', 'Standard', 3000, 30, ?, ?)`).run(at, at);
  const t = cloud.prepare(`INSERT INTO tenants (id, name, owner_name, phone, business_type, subscription_plan_id, subscription_status, subscription_expires_at, created_at, updated_at) VALUES (?, ?, 'Ali', '03001234567', 'retail_pharmacy', 'p1', 'active', ?, ?, ?)`);
  t.run("t1", "Alpha Pharmacy", "2026-12-10T00:00:00.000Z", at, at);
  t.run("t2", "Beta Store", "2026-12-03T00:00:00.000Z", at, at);
  clock = new Date("2026-12-01T07:00:00.000Z");
  Object.assign(net, { down: false, loseAnswers: 0, sent: [] });
  dir = mkdtempSync(join(tmpdir(), "mavin-billing-"));
  app = new AdminBilling(join(dir, "billing.db"), "sa", send, () => clock);
  await app.sync();
});
afterEach(() => { app.close(); rmSync(dir, { recursive: true, force: true }); });

test("the copy's billing tables have the server's columns", () => {
  const local = new DatabaseSync(":memory:");
  local.exec(LOCAL_SCHEMA);
  const cols = (db: DatabaseSync, t: string) => (db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all() as { name: string }[]).map((c) => c.name).sort();
  const full = fullSchemaDb();
  for (const t of ["platform_settings", "platform_invoices", "platform_payments", "platform_reminders"]) assert.deepEqual(cols(local, t), cols(full, t), t);
  for (const t of ["tenants", "subscription_plans", "users"]) for (const c of cols(local, t)) assert.ok(cols(full, t).includes(c), `${t}.${c}`);
  assert.match(readFileSync(new URL("../../desktop/src/core/adminBilling.ts", import.meta.url), "utf8"), /server\/platformBilling/);
});

test("without internet: figures, an invoice with its own number, a payment that renews, and all of it arrives later once", async () => {
  net.down = true;
  const before = await ask("overview");
  assert.equal(before.status, 200);
  // The same tenants as MAVIN.pk (the database's own starting one among them).
  assert.deepEqual(before.result.tenants.map((t: { id: string }) => t.id).sort(), (await server.listTenants(sql, sa, clock)).map((t) => t.id).sort());
  const made = await ask("create", { tenantId: "t1", term: "plan" });
  assert.equal(made.status, 200);
  assert.match(made.result.number, /^MVN-OFF[0-9A-F]{2}-001$/);
  const paid = await ask("pay", { id: made.result.id, amount: 3000, method: "Cash" });
  assert.equal(paid.result.invoice.status, "paid");
  assert.equal(paid.result.renewedTo, "2027-01-09T00:00:00.000Z");
  await ask("reminder", { tenantId: "t1", kind: "invoice" });
  const settings = await ask("saveSettings", { settings: { bank: { bankName: "HBL" } } });
  assert.equal(settings.result.bank.bankName, "HBL");
  assert.equal((await ask("invoices", { status: "paid", q: "" })).result.invoices.length, 1);
  assert.equal((await ask("overview")).result.revenue.at(-1).amount, 3000);
  assert.equal((await ask("reports", {})).result.payments.length, 1);
  assert.equal(app.status().waiting, 4);
  assert.equal(count("platform_invoices"), 0, "nothing reached MAVIN.pk yet");

  // The app closed and opened again keeps what is waiting.
  app.close();
  app = new AdminBilling(join(dir, "billing.db"), "sa", send, () => clock);
  assert.equal(app.status().waiting, 4);

  net.down = false;
  clock = new Date("2026-12-02T07:00:00.000Z");
  await app.sync();
  assert.deepEqual([app.status().waiting, app.status().problems.length], [0, 0]);
  assert.deepEqual([count("platform_invoices"), count("platform_payments"), count("platform_reminders")], [1, 1, 1]);
  const inv = cloud.prepare(`SELECT number, status, created_at, invoice_no FROM platform_invoices`).get() as { number: string; status: string; created_at: string; invoice_no: number };
  assert.deepEqual([inv.number, inv.status, inv.created_at], [made.result.number, "paid", "2026-12-01T07:00:00.000Z"]);
  assert.equal(expiry(), "2027-01-09T00:00:00.000Z");
  assert.equal((await server.getSettings(sql, sa)).bank.bankName, "HBL");
  await app.sync();
  assert.equal(count("platform_payments"), 1);
  // The website's own numbering was not pushed on.
  const online = await ask("create", { tenantId: "t2", term: "plan" });
  assert.equal(online.result.number, "MVN-0001");
});

test("a lost answer never makes a second invoice or payment", async () => {
  net.loseAnswers = 1;
  const made = await ask("create", { tenantId: "t1", term: "plan" });
  assert.equal(made.status, 200);
  assert.equal(count("platform_invoices"), 1, "MAVIN.pk had saved it");
  await app.sync();
  assert.equal(count("platform_invoices"), 1);
  assert.equal(app.status().waiting, 0);
  const list = (await ask("invoices", { status: "all", q: "" })).result.invoices;
  assert.equal(list.length, 1);
  net.loseAnswers = 1;
  await ask("pay", { id: list[0].id, amount: 3000, method: "Cash" });
  await app.sync();
  assert.equal(count("platform_payments"), 1);
  assert.equal(expiry(), "2027-01-09T00:00:00.000Z");
});

test("what MAVIN.pk cannot accept is shown, not lost or forced", async () => {
  const made = (await ask("create", { tenantId: "t1", term: "plan" })).result;
  await app.sync();
  net.down = true;
  assert.equal((await ask("pay", { id: made.id, amount: 3000, method: "Cash" })).status, 200);
  // Paid on the website meanwhile.
  await server.recordPayment(sql, sa, made.id, { amount: 3000, method: "JazzCash" }, clock);
  net.down = false;
  await app.sync();
  const s = app.status();
  assert.equal(s.waiting, 0);
  assert.equal(s.problems.length, 1);
  assert.match(s.problems[0].error, /already paid/);
  assert.match(s.problems[0].what, /Payment of Rs 3000/);
  assert.equal(count("platform_payments"), 1);
  assert.equal((await ask("invoice", { id: made.id })).result.payments[0].method, "JazzCash");
  app.dismissProblems();
  assert.equal(app.status().problems.length, 0);
});

test("invoice all ending soon, removing a payment and cancelling, without internet", async () => {
  net.down = true;
  const preview = await ask("bulkPreview", { withinDays: 15 });
  assert.deepEqual(preview.result.ready.map((r: { tenantId: string }) => r.tenantId), ["t2", "t1"]);
  assert.deepEqual((await ask("bulkCreate", { tenantIds: ["t1", "t2"], withinDays: 15 })).result, { created: 2, skipped: 0 });
  assert.deepEqual((await ask("bulkCreate", { tenantIds: ["t1"], withinDays: 15 })).result, { created: 0, skipped: 1 });
  const list = (await ask("invoices", { status: "all", q: "alpha" })).result.invoices;
  await ask("pay", { id: list[0].id, amount: 3000, method: "Cash" });
  assert.equal((await ask("reversePayment", { id: list[0].id, reason: "mistake" })).result.invoice.status, "pending");
  assert.equal((await ask("cancel", { id: list[0].id, reason: "not needed" })).result.status, "cancelled");
  const refused = await ask("cancel", { id: "nothing", reason: "x" });
  assert.equal(refused.status, 404);
  net.down = false;
  await app.sync();
  assert.deepEqual([app.status().waiting, app.status().problems], [0, []]);
  assert.deepEqual([count("platform_invoices"), count("platform_payments")], [2, 0]);
  assert.equal(expiry(), "2026-12-10T00:00:00.000Z");
});

test("a computer that never had the copy says so, and unknown requests are refused", async () => {
  app.close();
  net.down = true;
  app = new AdminBilling(join(dir, "new.db"), "sa", send, () => clock);
  assert.match(String((await ask("overview")).error), /no billing copy yet/);
  assert.equal((await ask("create", { tenantId: "t1" })).status, 503);
  assert.equal((await ask("sync", { ops: [] })).status, 400);
  assert.equal((await ask("snapshot")).status, 400);
});
