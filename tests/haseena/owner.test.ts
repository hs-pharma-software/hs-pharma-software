/** Loyalty points, owner alerts and Ask Haseena's lookups. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { setTestDb } from "../shims/db.ts";
import { useAuthStore, type SessionTenant } from "@/store/authStore";
import { BUSINESS_TYPES } from "@/config/businessTypes";
import { dbExecute } from "@/lib/db";
import { productsRepo } from "@/lib/repo/products";
import { customersRepo } from "@/lib/repo/customers";
import { invoicesRepo, invoiceItemsRepo } from "@/lib/repo/invoices";
import { loadRules, saveRules, members, redeem, hasLoyalty, DEFAULT_RULES } from "@/lib/haseena/loyalty";
import { loadAlerts } from "@/lib/haseena/alerts";
import { figures, topItems, moneyOwed, stockNeeds, expiringStock, findRecords } from "@/lib/haseena/insights";

let db: DatabaseSync;
const ALL = ["dashboard", "products", "customers", "suppliers", "invoices", "purchase", "order", "stock", "reports", "expenses", "utilities"];
const tenant = (id: string, businessType: string): SessionTenant => ({
  id, name: id, subscriptionStatus: "active", subscriptionExpiresAt: null, allowedModules: ALL, maxStaffLogins: 5,
  maxInvoicesPerMonth: null, mrpDiscountPct: 0, sourceTenantId: null, businessType,
});
const as = (id: string, type: string, role: "owner" | "staff" = "owner", permissions: string[] | null = null) =>
  useAuthStore.setState({ currentUser: { id: `${id}-${role}`, username: role, displayName: role === "owner" ? "Owner" : "Cashier", role, tenantId: id, permissions }, currentTenant: tenant(id, type) });

beforeEach(() => {
  db = fullSchemaDb();
  setTestDb(db);
  as("shop-a", "retail_pharmacy");
});

const sale = (data: Record<string, unknown>) => invoicesRepo.create({ is_return: 0, is_memorized: 0, is_quotation: 0, balance: 0, ...data } as never);

test("every business type's alerts, loyalty and lookups run on the real tables", async () => {
  for (const type of BUSINESS_TYPES) {
    as("shop-a", type.id);
    const a = await loadAlerts(type.id, "2000-01-01");
    assert.equal(a.failed, false, `${type.id}: alerts`);
    if (hasLoyalty(type.id)) await assert.doesNotReject(members(type.id, { ...DEFAULT_RULES, on: true }), `${type.id}: loyalty`);
    for (const by of ["amount", "quantity", "profit"]) await assert.doesNotReject(topItems(type.id, "2027-01-01", "2027-01-31", by), `${type.id}: top items`);
    await assert.doesNotReject(figures(type.id, "2027-01-01", "2027-01-31"), `${type.id}: figures`);
    await assert.doesNotReject(moneyOwed(type.id), `${type.id}: owed`);
    await assert.doesNotReject(stockNeeds(type.id, "7"), `${type.id}: stock`);
    await assert.doesNotReject(expiringStock(type.id, "90"), `${type.id}: expiry`);
  }
});

test("a distributor's and an electric store's profit leaves out tax and counts every unit that left", async () => {
  const at = "x";
  for (const [type, docs, items, extra] of [
    ["distributor", "dist_docs", "dist_doc_items", { cols: "qty, bonus_qty, sales_tax", vals: "10, 2, 18" }],
    ["electronics_solar", "es_docs", "es_doc_items", { cols: "qty, base_qty, tax", vals: "1, 12, 18" }],
  ] as const) {
    as("shop-a", type);
    await dbExecute(`INSERT INTO ${docs} (id, tenant_id, doc_type, party_type, party_id, party_name, doc_no, date, status, created_at, updated_at) VALUES ('d-${type}', 'shop-a', 'sale', 'customer', 'c', 'C', 1, '2027-01-02', 'final', '${at}', '${at}')`);
    await dbExecute(`INSERT INTO ${items} (id, tenant_id, doc_id, product_id, name, price, line_total, cost, ${extra.cols}, created_at, updated_at) VALUES ('i-${type}', 'shop-a', 'd-${type}', 'p', 'Item', 10, 118, 5, ${extra.vals}, '${at}', '${at}')`);
    assert.match(await topItems(type, "2027-01-01", "2027-01-31", "profit"), /Item: quantity \d+, amount Rs 118, profit Rs 40/, type);
  }
});

test("points: earned on what was paid, taken back by returns, used once", async () => {
  const c = await customersRepo.create({ name: "Ali Raza", phone: "03001234567" } as never);
  await sale({ invoice_no: 1, date: "2026-12-31", customer_id: c.id, total: 9000 }); // before the start date
  await sale({ invoice_no: 2, date: "2027-01-02", customer_id: c.id, total: 10000, balance: 2000 }); // 8,000 paid
  await sale({ invoice_no: 3, date: "2027-01-03", customer_id: c.id, total: 500, is_return: 1 });
  assert.equal((await loadRules()).on, false);
  await assert.rejects(redeem("retail_pharmacy", c.id, 50), /switched off/);
  const rules = await saveRules({ on: true, rupeesPerPoint: 100, pointValue: 2, startDate: "2027-01-01", minRedeem: 10 });
  let [m] = await members("retail_pharmacy", rules);
  assert.deepEqual([m.spent, m.earned, m.points], [7500, 75, 75]);
  await assert.rejects(redeem("retail_pharmacy", c.id, 5), /at least 10/);
  await assert.rejects(redeem("retail_pharmacy", c.id, 76), /Only 75 points/);
  const r = await redeem("retail_pharmacy", c.id, 60);
  assert.deepEqual([r.value, r.member.points], [120, 15]);
  await assert.rejects(redeem("retail_pharmacy", c.id, 60), /Only 15 points/);
  [m] = await members("retail_pharmacy", rules);
  assert.deepEqual([m.used, m.points, m.history[0].by], [60, 15, "Owner"]);

  // Rs 2,000 received later on the account earns its 20 points.
  await dbExecute(`INSERT INTO ledger_adjustments (id, tenant_id, party_type, party_id, date, balance_type, paid_amount, created_at, updated_at) VALUES ('l1', 'shop-a', 'customer', ?, '2027-01-04', 'adjustment', 2000, 'x', 'x')`, [c.id]);
  [m] = await members("retail_pharmacy", rules);
  assert.deepEqual([m.spent, m.earned, m.points], [9500, 95, 35]);

  // Another business sees neither the customer nor the points; staff cannot change the rules.
  as("shop-b", "retail_pharmacy");
  assert.equal((await members("retail_pharmacy", rules)).length, 0);
  as("shop-a", "retail_pharmacy", "staff");
  await assert.rejects(saveRules(rules), /owner/);
});

test("alerts: deletions, large discounts and returns, newest first", async () => {
  await sale({ invoice_no: 1, date: "2027-01-02", total: 10000, discount_rs: 100 }); // small
  await sale({ invoice_no: 2, date: "2027-01-02", total: 800, discount_pct: 20 }); // large by percent
  await sale({ invoice_no: 3, date: "2027-01-02", total: 300, is_return: 1 });
  await dbExecute(`INSERT INTO delete_history (id, tenant_id, date, delete_from, delete_by, reason, created_at) VALUES ('d1', 'shop-a', ?, 'Invoice', 'Cashier', 'Wrong bill', ?)`, ["2099-01-01", "2099-01-01T00:00:00Z"]);
  const { alerts } = await loadAlerts("retail_pharmacy", "2000-01-01");
  assert.equal(alerts[0].title, "Invoice deleted");
  assert.match(alerts[0].detail, /by Cashier · Wrong bill/);
  assert.deepEqual(alerts.map((a) => a.kind).sort(), ["deleted", "discount", "refund"]);
  assert.match(alerts.find((a) => a.kind === "discount")!.detail, /Bill #2/);
  as("shop-b", "retail_pharmacy");
  assert.equal((await loadAlerts("retail_pharmacy", "2000-01-01")).alerts.length, 0);
});

test("Ask Haseena: figures and top items, without phone numbers, within the login's rights", async () => {
  const p = await productsRepo.create({ name: "Panadol", packing: 1 } as never);
  await customersRepo.create({ name: "Ali Raza", phone: "03001234567", opening_balance: 900 } as never);
  const s = await sale({ invoice_no: 1, date: "2027-01-02", total: 60 });
  await invoiceItemsRepo.create({ invoice_id: s.id, product_id: p.id, qty: 10, sale_price: 6, purchase_price: 4, total: 60 } as never);
  const f = await figures("retail_pharmacy", "2027-01-31", "2027-01-01"); // dates the wrong way round
  assert.match(f, /From 2027-01-01 to 2027-01-31: sale Rs 60 \(1 bills\)/);
  assert.match(f, /Gross profit.*Rs 20/);
  assert.match(await topItems("retail_pharmacy", "2027-01-01", "2027-01-31", "profit"), /1\. Panadol: quantity 10, amount Rs 60, profit Rs 20/);
  assert.match(await moneyOwed("retail_pharmacy"), /Ali Raza: Rs 900/);
  assert.doesNotMatch(`${await moneyOwed("retail_pharmacy")}${await findRecords("ali")}`, /0300/);

  as("shop-a", "retail_pharmacy", "staff", ["invoices"]);
  assert.doesNotMatch(await figures("retail_pharmacy", "2027-01-01", "2027-01-31"), /profit/i);
  assert.match(await moneyOwed("retail_pharmacy"), /not allowed/);
  assert.match(await stockNeeds("retail_pharmacy", "7"), /not allowed|Stock covers/);
});

test("Ask Haseena is never given a patient's name", async () => {
  as("shop-a", "clinic");
  await dbExecute(`INSERT INTO clinic_patients (id, tenant_id, mrn, name, phone, created_at, updated_at) VALUES ('cp', 'shop-a', 'M1', 'Zainab Bibi', '03110000000', 'x', 'x')`);
  await sale({ invoice_no: 1, date: "2027-01-02", customer_name: "Zainab Bibi", total: 700, balance: 700 });
  useAuthStore.setState((s) => ({ currentTenant: { ...s.currentTenant!, allowedModules: [...ALL, "clinic_dashboard", "clinic_patients"] } }));
  const owed = await moneyOwed("clinic");
  assert.match(owed, /1 people owe Rs 700/);
  assert.doesNotMatch(`${owed}${await findRecords("zainab")}`, /Zainab|0311/);
});

