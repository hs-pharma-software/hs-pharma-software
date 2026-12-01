/** Super Admin billing: invoices to tenants, payments that renew the package,
 * the list of tenants to invoice, and who may use it. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import type { Sql } from "@/server/subSupers";
import type { Caller } from "@/server/sqlPolicy";
import * as billing from "@/server/platformBilling";
import { DEFAULT_SETTINGS, computeTotals, expiryBucket, invoiceState, messageFor, parseSettings, prettyDate } from "@/lib/platformBilling";
import { analyzeSql, authorize } from "@/server/sqlPolicy";
import { REPLICA_EXCLUDED } from "@/server/replicaTables";

let db: DatabaseSync;
const args = (a: unknown[] = []) => a.map((v) => (v === undefined ? null : v)) as never[];
const sql: Sql = {
  async execute(s, a) {
    const st = db.prepare(s);
    if (/^\s*(select|with)\b/i.test(s)) return { rows: st.all(...args(a)) as Record<string, unknown>[], rowsAffected: 0 };
    return { rows: [], rowsAffected: Number(st.run(...args(a)).changes) };
  },
  async batch(list) {
    db.exec("BEGIN");
    try {
      const out = list.map((x) => Number(db.prepare(x.sql).run(...args(x.args)).changes));
      db.exec("COMMIT");
      return out;
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  },
};

const sa: Caller = { userId: "sa", role: "super_admin", tenantId: null };
const owner: Caller = { userId: "o", role: "owner", tenantId: "t1" };
// 1 December 2026, noon in Pakistan.
const now = new Date("2026-12-01T07:00:00.000Z");
const at = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
  db = fullSchemaDb();
  db.prepare(`INSERT INTO subscription_plans (id, name, price, duration_days, created_at, updated_at) VALUES ('p1', 'Standard', 3000, 30, ?, ?)`).run(at, at);
  const tenant = db.prepare(`INSERT INTO tenants (id, name, owner_name, phone, business_type, subscription_plan_id, subscription_status, subscription_expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'retail_pharmacy', ?, 'active', ?, ?, ?)`);
  tenant.run("t1", "Alpha Pharmacy", "Ali", "03001234567", "p1", "2026-12-10T00:00:00.000Z", at, at);
  tenant.run("t2", "Beta Store", null, null, "p1", "2026-10-01T00:00:00.000Z", at, at);
  tenant.run("t3", "Gamma Shop", null, null, null, "2026-12-03T00:00:00.000Z", at, at);
  tenant.run("t4", "Delta Mart", null, null, "p1", "2027-06-01T00:00:00.000Z", at, at);
});

const expiry = (id: string) => String((db.prepare(`SELECT subscription_expires_at AS e FROM tenants WHERE id = ?`).get(id) as { e: string }).e);

test("only the Super Admin reaches billing, and its tables are not reachable from the browser or copied to computers", async () => {
  for (const who of [owner, { ...sa, platformRole: "distributor" } as Caller]) {
    await assert.rejects(billing.overview(sql, who, now), /Only MAVIN\.pk/);
    await assert.rejects(billing.createInvoice(sql, who, { tenantId: "t1" }, now), /Only MAVIN\.pk/);
    await assert.rejects(billing.saveSettings(sql, who, {}, now), /Only MAVIN\.pk/);
    await assert.rejects(billing.recordPayment(sql, who, "x", {}, now), /Only MAVIN\.pk/);
  }
  for (const table of ["platform_settings", "platform_invoices", "platform_payments", "platform_reminders"]) {
    assert.ok(REPLICA_EXCLUDED.has(table), table);
    const statement = `SELECT * FROM ${table}`;
    // Not even the Super Admin reads them through /api/db.
    for (const who of [sa, owner]) assert.equal(authorize(analyzeSql(statement), who, new Set([table])).ok, false, `${who.role} ${table}`);
  }
});

test("settings are completed and kept in range", async () => {
  assert.deepEqual(await billing.getSettings(sql, sa), DEFAULT_SETTINGS);
  const saved = await billing.saveSettings(sql, sa, { company: { name: "  ", ntn: "1234567-8" }, invoice: { prefix: "HS-", startNo: 500, taxPct: 900, dueDays: "10", template: "nope" }, alerts: { expiryDays: 0 } }, now);
  assert.equal(saved.company.name, "MAVIN.pk");
  assert.equal(saved.company.ntn, "1234567-8");
  assert.equal(saved.invoice.taxPct, 50);
  assert.equal(saved.invoice.dueDays, 10);
  assert.equal(saved.invoice.template, "classic");
  assert.equal(saved.alerts.expiryDays, 1);
  assert.deepEqual(await billing.getSettings(sql, sa), saved);
  assert.deepEqual(parseSettings("junk"), DEFAULT_SETTINGS);
});

test("an invoice takes the package price, a running number and the due date from settings", async () => {
  await billing.saveSettings(sql, sa, { invoice: { prefix: "HS-", startNo: 500, dueDays: 5, taxPct: 10 } }, now);
  const a = await billing.createInvoice(sql, sa, { tenantId: "t1" }, now);
  assert.equal(a.number, "HS-0500");
  assert.deepEqual([a.subtotal, a.tax, a.total, a.renewDays], [3000, 300, 3300, 30]);
  assert.deepEqual([a.issueDate, a.dueDate, a.status], ["2026-12-01", "2026-12-06", "pending"]);
  const year = await billing.createInvoice(sql, sa, { tenantId: "t4", term: "year", taxPct: 0 }, now);
  assert.equal(year.number, "HS-0501");
  assert.deepEqual([year.total, year.renewDays], [28800, 365]);
  await assert.rejects(billing.createInvoice(sql, sa, { tenantId: "t3" }, now), /has no package/);
  const custom = await billing.createInvoice(sql, sa, { tenantId: "t3", term: "custom", lines: [{ description: "Setup", qty: 2, rate: 750 }], discount: 100, taxPct: 0 }, now);
  assert.deepEqual([custom.total, custom.renewDays, custom.planName], [1400, 0, null]);
  await assert.rejects(billing.createInvoice(sql, sa, { tenantId: "t3", term: "custom", lines: [] }, now), /1 to 20 lines/);
  await assert.rejects(billing.createInvoice(sql, sa, { tenantId: "t1", dueDate: "2026-11-01" }, now), /before the invoice date/);
  await assert.rejects(billing.createInvoice(sql, sa, { tenantId: "t1", discount: 5000 }, now), /more than zero/);
});

test("paying in full renews the package once, from its end; part payments renew nothing yet", async () => {
  const i = await billing.createInvoice(sql, sa, { tenantId: "t1" }, now);
  await assert.rejects(billing.recordPayment(sql, sa, i.id, { amount: 4000, method: "Cash" }, now), /Only Rs 3,000/);
  await assert.rejects(billing.recordPayment(sql, sa, i.id, { amount: 100, method: "Barter" }, now), /how it was paid/);
  const part = await billing.recordPayment(sql, sa, i.id, { amount: 1000, method: "Cash" }, now);
  assert.deepEqual([part.invoice.paid, part.invoice.status, part.renewedTo], [1000, "pending", null]);
  assert.equal(expiry("t1"), "2026-12-10T00:00:00.000Z");
  const rest = await billing.recordPayment(sql, sa, i.id, { amount: 2000, method: "JazzCash", reference: "TX1" }, new Date(now.getTime() + 1000));
  assert.equal(rest.invoice.status, "paid");
  assert.equal(rest.renewedTo, "2027-01-09T00:00:00.000Z");
  assert.equal(expiry("t1"), "2027-01-09T00:00:00.000Z");
  await assert.rejects(billing.recordPayment(sql, sa, i.id, { amount: 1, method: "Cash" }, now), /already paid/);
  assert.equal(expiry("t1"), "2027-01-09T00:00:00.000Z");
  // An expired package renews from today.
  const old = await billing.createInvoice(sql, sa, { tenantId: "t2" }, now);
  const paid = await billing.recordPayment(sql, sa, old.id, { amount: 3000, method: "Cash" }, now);
  assert.equal(paid.renewedTo, "2026-12-31T07:00:00.000Z");
});

test("a payment entered by mistake is removed and the package goes back, unless changed since", async () => {
  const i = await billing.createInvoice(sql, sa, { tenantId: "t1" }, now);
  await billing.recordPayment(sql, sa, i.id, { amount: 3000, method: "Cash" }, now);
  await assert.rejects(billing.cancelInvoice(sql, sa, i.id, "wrong", now), /nothing paid/);
  await assert.rejects(billing.reversePayment(sql, sa, i.id, "", now), /why/);
  const back = await billing.reversePayment(sql, sa, i.id, "wrong tenant", now);
  assert.deepEqual([back.invoice.status, back.invoice.paid, back.packageRestored], ["pending", 0, true]);
  assert.equal(expiry("t1"), "2026-12-10T00:00:00.000Z");
  assert.match(String(back.invoice.notes), /wrong tenant/);
  await billing.recordPayment(sql, sa, i.id, { amount: 3000, method: "Cash" }, now);
  db.prepare(`UPDATE tenants SET subscription_expires_at = '2028-01-01' WHERE id = 't1'`).run();
  const kept = await billing.reversePayment(sql, sa, i.id, "again", now);
  assert.equal(kept.packageRestored, false);
  assert.equal(expiry("t1"), "2028-01-01");
  const gone = await billing.cancelInvoice(sql, sa, i.id, "not needed", now);
  assert.equal(gone.status, "cancelled");
});

test("invoice all ending soon: each tenant once, those without a price named", async () => {
  const p = await billing.bulkPreview(sql, sa, { withinDays: 15 }, now);
  assert.deepEqual(p.ready.map((r) => r.tenantId), ["t2", "t1"]);
  assert.deepEqual(p.noPrice, ["Gamma Shop"]);
  assert.deepEqual(await billing.bulkCreate(sql, sa, { tenantIds: ["t1", "t2", "t4"], withinDays: 15 }, now), { created: 2, skipped: 1 });
  assert.deepEqual(await billing.bulkCreate(sql, sa, { tenantIds: ["t1", "t2"], withinDays: 15 }, now), { created: 0, skipped: 2 });
  assert.equal((await billing.bulkPreview(sql, sa, { withinDays: 15 }, now)).invoiced, 2);
});

test("the overview and reports add up what is pending, overdue and received", async () => {
  const a = await billing.createInvoice(sql, sa, { tenantId: "t1" }, now);
  await billing.createInvoice(sql, sa, { tenantId: "t2", issueDate: "2026-10-01", dueDate: "2026-10-08" }, now);
  await billing.recordPayment(sql, sa, a.id, { amount: 500, method: "Cash" }, now);
  await billing.logReminder(sql, sa, { tenantId: "t2", kind: "payment" }, now);
  const o = await billing.overview(sql, sa, now);
  assert.deepEqual(o.totals, { pendingCount: 2, pending: 5500, overdueCount: 1, overdue: 3000 });
  assert.equal(o.revenue.length, 12);
  assert.deepEqual(o.revenue.at(-1), { month: "2026-12", amount: 500 });
  const t2 = o.tenants.find((t) => t.id === "t2")!;
  assert.deepEqual([t2.pending, t2.overdue, Boolean(t2.remindedAt)], [3000, 3000, true]);
  assert.equal((await billing.listInvoices(sql, sa, { status: "overdue" }, now)).invoices.length, 1);
  assert.equal((await billing.listInvoices(sql, sa, { q: "alpha" }, now)).invoices.length, 1);
  assert.equal((await billing.listInvoices(sql, sa, { q: "100%" }, now)).invoices.length, 0);
  const r = await billing.reports(sql, sa, {}, now);
  assert.deepEqual([r.from, r.to, r.payments.length, r.issued.length, r.pending.length], ["2026-12-01", "2026-12-01", 1, 1, 2]);
});

test("expiry groups, invoice states and WhatsApp messages", () => {
  const t = (expiresAt: string | null, active = true) => expiryBucket({ expiresAt, active }, "2026-12-01", 15);
  assert.deepEqual([t("2026-11-30"), t("2026-12-01"), t("2026-12-08"), t("2026-12-16"), t("2026-12-17"), t(null), t("2026-11-01", false)],
    ["expired", "week", "week", "soon", "ok", "none", "inactive"]);
  assert.equal(invoiceState({ status: "pending", paid: 0, dueDate: "2026-11-30" }, "2026-12-01"), "overdue");
  assert.equal(invoiceState({ status: "pending", paid: 5, dueDate: "2026-12-30" }, "2026-12-01"), "part");
  assert.equal(prettyDate("2026-12-05T10:00:00Z"), "5 Dec 2026");
  assert.equal(computeTotals([{ description: "x", qty: 3, rate: 33.33 }], 0, 17).total, 116.99);
  const s = parseSettings({ bank: { jazzcash: "0300 0000000" } });
  const m = messageFor(s, "payment", "2026-12-01", { name: "Alpha Pharmacy", ownerName: "Ali" }, { number: "MVN-0001", dueDate: "2026-12-05", status: "pending", total: 3000, paid: 1000 });
  assert.match(m, /Assalam o Alaikum Ali,/);
  assert.match(m, /Rs 2,000 is pending on invoice MVN-0001 for Alpha Pharmacy \(due 5 Dec 2026\)/);
  assert.match(m, /JazzCash: 0300 0000000/);
  assert.doesNotMatch(m, /\{[a-z]+\}/);
});
