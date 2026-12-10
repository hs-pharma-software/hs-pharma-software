import assert from "node:assert/strict";
import { test } from "node:test";
import { WARRANTY_ACTION, warrantyEnd } from "@/lib/productWarranty";
import { clearBranchCache } from "@/server/branches";
import { contractorWarranty } from "@/server/productWarranty";
import { analyzeSql, authorize, type Caller } from "@/server/sqlPolicy";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { sqliteSql } from "./sqliteSql.ts";

test("warranty dates use calendar months and years, including short months", () => {
  assert.equal(warrantyEnd("2026-01-31", 1, "months"), "2026-02-28");
  assert.equal(warrantyEnd("2024-02-29", 1, "years"), "2025-02-28");
  assert.equal(warrantyEnd("2026-12-31", 1, "days"), "2027-01-01");
  assert.equal(warrantyEnd("2026-02-30", 1, "years"), null);
  assert.equal(warrantyEnd("9999-12-31", 1, "days"), null);
});

test("a contractor with opt-in and branch access can issue, reopen and retry a serial warranty", async () => {
  clearBranchCache();
  const db = fullSchemaDb();
  const sql = sqliteSql(db);
  const time = "2026-12-10T08:00:00.000Z";
  for (const id of ["contract-a", "contract-b"]) {
    db.prepare(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, 'contractor', ?, ?)`).run(id, id, time, time);
  }
  db.prepare(`INSERT INTO branches (id, tenant_id, code, name, is_main, status, created_at, updated_at)
    VALUES ('main-contract-a', 'contract-a', 'MAIN', 'Main', 1, 'active', ?, ?),
           ('other-branch', 'contract-a', 'OTHER', 'Other', 0, 'active', ?, ?)`).run(time, time, time, time);
  db.prepare(`INSERT INTO products (id, tenant_id, name, created_at, updated_at)
    VALUES ('pump', 'contract-a', 'Water pump', ?, ?)`).run(time, time);
  db.prepare(`INSERT INTO invoices (id, tenant_id, branch_id, date, invoice_no, created_at, updated_at)
    VALUES ('sale', 'contract-a', 'other-branch', '2026-12-10', 101, ?, ?)`).run(time, time);
  db.prepare(`INSERT INTO invoice_items (id, invoice_id, product_id, tenant_id, qty, created_at, updated_at)
    VALUES ('line', 'sale', 'pump', 'contract-a', 2, ?, ?)`).run(time, time);

  const owner: Caller = { role: "owner", userId: "owner", businessType: "contractor", tenantId: "contract-a", tenantDeniedActions: [`+${WARRANTY_ACTION}`] };
  const list = { action: "list", invoiceId: "sale" };
  await assert.rejects(contractorWarranty(sql, { ...owner, tenantDeniedActions: [] }, null, list), /unavailable/);
  await assert.rejects(contractorWarranty(sql, { ...owner, businessType: "retail_pharmacy" }, null, list), /unavailable/);
  await assert.rejects(contractorWarranty(sql, { ...owner, userId: "owner-b", tenantId: "contract-b" }, null, list), /Invoice not found/);
  await assert.rejects(contractorWarranty(sql, { ...owner, role: "staff", userId: "staff", permissions: ["invoices"] }, null, list), /Invoice not found/);
  assert.equal(authorize(analyzeSql("SELECT * FROM invoice_warranties"), owner, new Set(["invoice_warranties"])).ok, false);
  assert.deepEqual(await contractorWarranty(sql, owner, null, list), []);

  const draft = {
    action: "issue", invoiceId: "sale", productId: "pump", companyLogo: "data:image/png;base64,iVBORw0KGgo=",
    dealer: "Dealer A", statement: "Covers manufacturing defects.", model: "WP-200", serialNo: "SN-001",
    start: "2026-12-10", period: 1, unit: "years",
  };
  await assert.rejects(contractorWarranty(sql, owner, null, { ...draft, productId: "another-product" }), /product on this invoice/);
  const issued = await contractorWarranty(sql, owner, null, draft);
  assert.ok(!Array.isArray(issued));
  assert.match(issued.purchaseNo, /^[A-Z][A-Z0-9]{4}[0-9]$/);
  assert.equal(issued.end, "2027-12-10");
  assert.deepEqual(await contractorWarranty(sql, owner, null, draft), issued, "a retry keeps the same purchase number");
  await assert.rejects(contractorWarranty(sql, owner, null, { ...draft, serialNo: "sn-001", dealer: "Another dealer" }), /already issued/);
  assert.deepEqual(await contractorWarranty(sql, owner, null, list), [
    { id: issued.id, purchaseNo: issued.purchaseNo, productName: "Water pump", serialNo: "SN-001" },
  ]);
  assert.deepEqual(await contractorWarranty(sql, owner, null, { ...list, action: "get", id: issued.id }), issued);
  db.close();
});
