/** Briefing, reorder suggestions and payment reminders: every business type's
 * queries run on the real tables, and a shop's figures are right. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { setTestDb } from "../shims/db.ts";
import { useAuthStore, type SessionTenant } from "@/store/authStore";
import { BUSINESS_TYPES } from "@/config/businessTypes";
import { dbExecute } from "@/lib/db";
import { productsRepo, productBatchesRepo } from "@/lib/repo/products";
import { customersRepo } from "@/lib/repo/customers";
import { suppliersRepo } from "@/lib/repo/suppliers";
import { invoicesRepo, invoiceItemsRepo } from "@/lib/repo/invoices";
import { receivables, reminderText } from "@/lib/haseena/money";
import { stockUsage, suggest, orderText, type Usage } from "@/lib/haseena/supply";
import { loadBriefing } from "@/lib/haseena/briefing";

let db: DatabaseSync;
const tenant = (id: string, businessType: string): SessionTenant => ({
  id, name: id, subscriptionStatus: "active", subscriptionExpiresAt: null, allowedModules: [], maxStaffLogins: 5,
  maxInvoicesPerMonth: null, mrpDiscountPct: 0, sourceTenantId: null, businessType,
});
const ALL = ["dashboard", "products", "customers", "suppliers", "invoices", "purchase", "order", "stock", "reports"];
const as = (id: string, type: string) =>
  useAuthStore.setState({ currentUser: { id: `${id}-owner`, username: "o", displayName: "Owner", role: "owner", tenantId: id, permissions: null }, currentTenant: { ...tenant(id, type), allowedModules: ALL } });

beforeEach(() => {
  db = fullSchemaDb();
  setTestDb(db);
  as("shop-a", "retail_pharmacy");
});

const TODAY = "2027-01-10";

test("every business type's briefing, dues and stock queries run", async () => {
  for (const type of BUSINESS_TYPES) {
    as("shop-a", type.id);
    await assert.doesNotReject(receivables(type.id, TODAY), `${type.id}: dues`);
    await assert.doesNotReject(stockUsage(type.id, TODAY), `${type.id}: stock`);
    const brief = await loadBriefing(type.id, TODAY);
    assert.equal(brief.failed, false, `${type.id}: briefing`);
  }
});

test("suggestions: days left at the last month's speed, ordered by urgency", () => {
  const item = (name: string, stock: number, used: number, reorderLevel = 0): Usage =>
    ({ id: name, name, detail: "", stock, used, unit: "pk", reorderLevel, supplierId: null, supplierName: null, supplierPhone: null, cost: 1, packing: 1, uomId: null });
  const out = suggest([item("fast", 10, 150), item("plenty", 500, 30), item("idle", 0, 0), item("low", 2, 0, 10), item("out", 0, 30)], 7);
  assert.deepEqual(out.map((s) => [s.name, s.order, s.daysLeft]), [["out", 7, 0], ["fast", 25, 2], ["low", 18, null]]);
  assert.match(orderText("Demo", "Noor", out.slice(0, 1)), /1\. out — 7 pk/);
});

test("a shop: sales, dues, running out and expiring", async () => {
  const supplier = await suppliersRepo.create({ name: "Noor Enterprises", phone: "03001112222" } as never);
  const p = await productsRepo.create({ name: "Panadol", packing: 1, max_stock_qty: 100 } as never);
  await productBatchesRepo.create({ product_id: p.id, batch_no: "A", qty: 5, expiry_date: "2027-02-01", purchase_price: 4 } as never);
  await dbExecute(`INSERT INTO purchases (id, tenant_id, purchase_no, date, supplier_id, is_return, created_at, updated_at) VALUES ('pu', 'shop-a', 1, '2027-01-01', ?, 0, 'x', 'x')`, [supplier.id]);
  await dbExecute(`INSERT INTO purchase_items (id, tenant_id, purchase_id, product_id, purchase_price, created_at, updated_at) VALUES ('pi', 'shop-a', 'pu', ?, 4.5, 'x', 'x')`, [p.id]);
  const ali = await customersRepo.create({ name: "Ali Raza", phone: "03009998888", opening_balance: 100 } as never);
  const sale = await invoicesRepo.create({ invoice_no: 1, date: "2027-01-09", customer_id: ali.id, total: 600, balance: 400, is_return: 0, is_memorized: 0, is_quotation: 0 } as never);
  await invoiceItemsRepo.create({ invoice_id: sale.id, product_id: p.id, qty: 90, bonus_qty: 0, sale_price: 6 } as never);
  await invoicesRepo.create({ invoice_no: 2, date: TODAY, customer_name: "Walk Credit", customer_phone: "0321", total: 50, balance: 50, is_return: 0, is_memorized: 0, is_quotation: 0 } as never);

  const dues = await receivables("retail_pharmacy", TODAY);
  assert.deepEqual(dues.map((d) => [d.name, d.balance]), [["Ali Raza", 500], ["Walk Credit", 50]]);
  assert.equal(dues[0].since, "2027-01-09");
  assert.match(reminderText("", dues[0], "Demo Pharmacy"), /Ali Raza.*Demo Pharmacy: Rs 500/);

  const [need] = suggest(await stockUsage("retail_pharmacy", TODAY), 15);
  assert.deepEqual([need.name, need.stock, need.used, need.supplierName, need.cost, need.order], ["Panadol", 5, 90, "Noor Enterprises", 4.5, 40]);

  const brief = await loadBriefing("retail_pharmacy", TODAY);
  const tile = (id: string) => brief.tiles.find((t) => t.id === id);
  assert.equal(tile("yesterday")?.value, "Rs 600");
  assert.equal(tile("today")?.value, "Rs 50");
  assert.equal(tile("dues")?.value, "Rs 550");
  assert.equal(tile("low")?.value, "1");
  assert.equal(tile("expiry")?.value, "1");

  as("shop-b", "retail_pharmacy");
  assert.equal((await receivables("retail_pharmacy", TODAY)).length, 0);
  assert.equal((await stockUsage("retail_pharmacy", TODAY)).length, 0);
});

test("a login limited to invoices sees no dues or stock in the briefing", async () => {
  useAuthStore.setState({ currentUser: { id: "s", username: "s", displayName: "S", role: "staff", tenantId: "shop-a", permissions: ["invoices"] } });
  const brief = await loadBriefing("retail_pharmacy", TODAY);
  assert.deepEqual(brief.tiles.map((t) => t.id), ["yesterday", "today"]);
});
