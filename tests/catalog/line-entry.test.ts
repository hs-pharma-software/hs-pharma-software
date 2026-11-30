/** Entering a product line: the cursor visits every box in turn, filled or
 * not, then returns to the product search. And the last purchase rate. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "./fullDb.ts";
import { setTestDb } from "../shims/db.ts";
import { useAuthStore, type SessionTenant } from "@/store/authStore";
import { lineNext } from "@/lib/formKeys";
import { lastPurchaseRate } from "@/lib/repo/stockLedger";

// Just enough of the browser for the key handler.
class FakeInput {
  focused = false;
  name: string;
  value: string;
  disabled: boolean;
  constructor(name: string, value: string, disabled = false) { this.name = name; this.value = value; this.disabled = disabled; }
  type = "number";
  readOnly = false;
  tabIndex = 0;
  row!: FakeRow;
  getClientRects() { return { length: 1 }; }
  focus() { this.focused = true; }
  select() {}
  closest() { return this.row; }
}
class FakeRow {
  cells: FakeInput[];
  constructor(cells: FakeInput[]) { this.cells = cells; cells.forEach((c) => { c.row = this; }); }
  querySelectorAll() { return this.cells; }
}
Object.assign(globalThis, { HTMLInputElement: FakeInput, HTMLSelectElement: class {} });

function press(key: string, from: FakeInput, shift = false) {
  let prevented = false, home = false;
  const handled = lineNext({ key, shiftKey: shift, ctrlKey: false, altKey: false, metaKey: false, nativeEvent: {}, target: from, preventDefault: () => { prevented = true; } } as never, () => { home = true; });
  return { handled, prevented, home };
}

test("Enter and Tab go through every box, filled ones too, then to the product search", () => {
  // A purchase line whose sale rate is already filled in; the third box is locked.
  const rate = new FakeInput("purchase", "0"), retail = new FakeInput("retail", "25"), locked = new FakeInput("locked", "1", true),
    qty = new FakeInput("qty", "1"), bonus = new FakeInput("bonus", "0");
  new FakeRow([rate, retail, locked, qty, bonus]);
  const visited: string[] = [];
  let at = rate;
  for (const key of ["Enter", "Tab", "Enter"]) {
    const r = press(key, at);
    assert.deepEqual([r.handled, r.prevented, r.home], [true, true, false]);
    at = [rate, retail, qty, bonus].find((c) => c.focused && !visited.includes(c.name) && c !== at)!;
    visited.push(at.name);
  }
  assert.deepEqual(visited, ["retail", "qty", "bonus"]);
  assert.equal(locked.focused, false);
  assert.equal(press("Enter", bonus).home, true, "after the last box: the next product");
  assert.equal(press("Tab", rate, true).handled, false, "Shift+Tab is left to the browser");
});

let db: DatabaseSync;
beforeEach(() => {
  db = fullSchemaDb();
  setTestDb(db);
  useAuthStore.setState({
    currentUser: { id: "u", username: "o", displayName: "O", role: "owner", tenantId: "t1", permissions: null },
    currentTenant: { id: "t1", name: "T", businessType: "retail_pharmacy", subscriptionStatus: "active", allowedModules: [] } as unknown as SessionTenant,
  });
});

const seed = (sql: string, args: unknown[] = []) => void db.prepare(sql).run(...(args as never[]));

async function bought(id: string, date: string, supplier: string, price: number, extra: { tenant?: string; ret?: number; bonus?: number } = {}) {
  const t = extra.tenant ?? "t1";
  seed(`INSERT OR IGNORE INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x')`, [supplier, t, supplier]);
  seed(`INSERT INTO purchases (id, tenant_id, purchase_no, date, supplier_id, is_return, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?, ?, ?)`, [id, t, date, supplier, extra.ret ?? 0, date, date]);
  seed(`INSERT INTO purchase_items (id, tenant_id, purchase_id, product_id, purchase_price, received_qty, bonus_qty, created_at, updated_at) VALUES (?, ?, ?, 'p', ?, 10, ?, ?, ?)`, [`${id}-i`, t, id, price, extra.bonus ?? 0, date, date]);
}

test("the last purchase rate: latest of all, and this distributor's own when different", async () => {
  for (const [id, name] of [["s1", "Noor"], ["s2", "Karam"]]) seed(`INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES (?, 't1', ?, 'x', 'x')`, [id, name]);
  seed(`INSERT INTO products (id, tenant_id, name, created_at, updated_at) VALUES ('p', 't1', 'Panadol', 'x', 'x')`);
  assert.deepEqual(await lastPurchaseRate("p", "s1"), { latest: null, fromSupplier: null });
  await bought("a", "2027-01-01", "s1", 4, { bonus: 1 });
  await bought("b", "2027-01-05", "s2", 5);
  await bought("r", "2027-01-06", "s2", 9, { ret: 1 }); // a return is not a purchase
  await bought("free", "2027-01-07", "s2", 0); // free goods have no rate
  await bought("x", "2027-01-08", "s2", 99, { tenant: "t2" }); // another business
  const r = await lastPurchaseRate("p", "s1");
  assert.deepEqual([r.latest?.price, r.latest?.supplier, r.latest?.date], [5, "Karam", "2027-01-05"]);
  assert.deepEqual([r.fromSupplier?.price, r.fromSupplier?.bonus], [4, 1]);
  assert.equal((await lastPurchaseRate("p", "s2")).fromSupplier, null);
  assert.equal((await lastPurchaseRate("p", null, "b")).latest?.price, 4, "the purchase being edited is left out");
});
