/** App-wide search: every business type's sources run against the real tables,
 * spelling mistakes are forgiven, and one business never sees another's records. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { setTestDb } from "../shims/db.ts";
import { useAuthStore, type SessionTenant } from "@/store/authStore";
import { BUSINESS_TYPES } from "@/config/businessTypes";
import { productsRepo, productBatchesRepo } from "@/lib/repo/products";
import { customersRepo } from "@/lib/repo/customers";
import { distance, fragments, score } from "@/lib/haseena/fuzzy";
import { searchRecords, searchSource, sourcesFor, splitAsk } from "@/lib/haseena/search";

let db: DatabaseSync;
const tenant = (id: string, businessType: string): SessionTenant => ({
  id, name: id, subscriptionStatus: "active", subscriptionExpiresAt: null,
  allowedModules: ["products", "customers", "suppliers", "invoices", "reports", "purchase", "stock"], maxStaffLogins: 5,
  maxInvoicesPerMonth: null, mrpDiscountPct: 0, sourceTenantId: null, businessType,
});
const as = (id: string, type: string) =>
  useAuthStore.setState({ currentUser: { id: `${id}-owner`, username: "o", displayName: "Owner", role: "owner", tenantId: id, permissions: null }, currentTenant: tenant(id, type) });

beforeEach(() => {
  db = fullSchemaDb();
  setTestDb(db);
  as("shop-a", "retail_pharmacy");
});

test("spelling mistakes, word order and numbers", () => {
  assert.equal(distance("panadl", "panadol", 2), 1);
  assert.equal(distance("pandaol", "panadol", 2), 1); // two letters swapped
  assert.ok(score("panadl", "Panadol Extra 500mg") > 0);
  assert.ok(score("extra panadol", "Panadol Extra") > 0);
  assert.ok(score("agmentin", "Augmentin 625") > 0);
  assert.equal(score("brufen", "Panadol"), 0);
  assert.equal(score("626", "Augmentin 625"), 0); // numbers are exact
  assert.ok(score("panadol", "Panadol") > score("panadol", "Calpol Panadol Substitute"));
  assert.ok(fragments("augmentin").every((f) => f.length === 3));
});

test("'ali balance' asks about money owed", () => {
  assert.deepEqual(splitAsk("ali balance"), { text: "ali", balancesOnly: true });
  assert.deepEqual(splitAsk("ali"), { text: "ali", balancesOnly: false });
});

test("every business type's search runs on the real tables", async () => {
  for (const type of BUSINESS_TYPES) {
    as("shop-a", type.id);
    for (const source of sourcesFor(type.id)) {
      await assert.doesNotReject(searchSource(source, "shop-a", "panadl 12"), `${type.id}: ${source.kind} on ${source.page}`);
    }
  }
});

test("a misspelt product is found with stock, price and expiry; a generic name shows its brand", async () => {
  const p = await productsRepo.create({ name: "Panadol Extra", description: "Paracetamol + Caffeine", company_name: "Haleon", packing: 1, location: "B2" } as never);
  await productBatchesRepo.create({ product_id: p.id, batch_no: "A1", qty: 30, expiry_date: "2099-01-31", purchase_price: 4 } as never);
  const typo = (await searchRecords("panadl")).hits.find((h) => h.kind === "product");
  assert.equal(typo?.title, "Panadol Extra");
  assert.match(typo!.note!, /30 in stock · exp 2099-01/);
  assert.match(typo!.sub, /Haleon · Rack B2/);
  const generic = (await searchRecords("paracetamol")).hits.find((h) => h.kind === "product");
  assert.equal(generic?.title, "Panadol Extra");
});

test("a customer's balance, and nothing of another business", async () => {
  const c = await customersRepo.create({ name: "Ali Raza", phone: "03001234567", opening_balance: 750 } as never);
  const found = await searchRecords("ali balance");
  assert.deepEqual(found.hits.map((h) => [h.kind, h.id, h.value, h.note]), [["customer", c.id, "Rs 750", "owes you"]]);
  assert.equal(found.failed, false);
  as("shop-b", "retail_pharmacy");
  assert.equal((await searchRecords("ali")).hits.length, 0);
});

test("a login without a section does not see its records", async () => {
  await customersRepo.create({ name: "Ali Raza" } as never);
  useAuthStore.setState({ currentUser: { id: "s1", username: "s", displayName: "Staff", role: "staff", tenantId: "shop-a", permissions: ["invoices"] } });
  assert.equal((await searchRecords("ali")).hits.filter((h) => h.kind === "customer").length, 0);
});
