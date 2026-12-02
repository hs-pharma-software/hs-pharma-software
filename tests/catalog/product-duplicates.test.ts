/** Super Admin > Duplicate Products (schema v112): names that match by more
 * than half, in a shared catalogue or a business's own product against a
 * shared one (never two businesses' own); a merge moves every record of the
 * merged product to the kept one, in one transaction; "not duplicates" hides
 * a pair. */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { fullSchemaDb } from "./fullDb.ts";
import { setTestDb } from "../shims/db.ts";
import { sqliteSql } from "../server/sqliteSql.ts";
import { duplicatesAction, nameSimilarity, normalizeName, numbersDiffer, type BulkPlan, type BulkResult, type DupPair, type MergeResult, type StrengthPlan, type StrengthResult } from "@/server/productDuplicates";
import { analyzeSql, authorize, type Caller } from "@/server/sqlPolicy";
import { unitsSet, missingUnitLabel } from "@/lib/uom";
import { nameWithStrength, strengthOf } from "@/lib/medicineStrength";

let db: DatabaseSync;
const sa: Caller = { userId: "sa", role: "super_admin", tenantId: null, permissions: null };
const run = (body: Record<string, unknown>, c: Caller = sa) => duplicatesAction(sqliteSql(db), c, body);
const T = "2026-11-27T10:00:00.000Z";

function product(id: string, name: string, o: { tenant?: string | null; group?: string | null; barcode?: string; units?: boolean } = {}) {
  db.prepare(`INSERT INTO products (id, tenant_id, name, catalog_group, barcode, base_unit_id, secondary_unit_id, packing, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, o.tenant ?? null, name, o.tenant ? null : (o.group ?? "pharma"), o.barcode ?? null, o.units ? "u-strip" : null, o.units ? "u-tab" : null, o.units ? 10 : 1, T, T);
}

beforeEach(() => {
  db = fullSchemaDb();
  setTestDb(db);
  for (const [id, type] of [["pharm-a", "retail_pharmacy"], ["pharm-b", "retail_pharmacy"], ["shop", "general_store"]]) {
    db.prepare(`INSERT INTO tenants (id, name, business_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(id, id === "shop" ? "Corner Shop" : `Pharmacy ${id.slice(-1).toUpperCase()}`, type, T, T);
  }
  db.prepare(`INSERT INTO uoms (id, tenant_id, name, created_at, updated_at) VALUES ('u-strip', NULL, 'Strip', ?, ?), ('u-tab', NULL, 'Tablet', ?, ?)`).run(T, T, T, T);
  product("p1", "PANADOL 500MG TAB", { units: true });
  product("p2", "Panadol 500 mg Tablets", { barcode: "5000168002658" });
  product("p3", "BRUFEN 400MG TAB", { units: true });
  product("p4", "PANADOL 1000MG TAB", { units: true });
  product("own-a", "Panadol 500mg tab.", { tenant: "pharm-a" });
  product("own-b", "PANADOL 500MG TAB", { tenant: "pharm-b" });
  product("shop-own", "Panadol 500mg tab", { tenant: "shop" });
});

test("name matching: the same medicine written differently is a full match; another strength still matches but is flagged", () => {
  assert.equal(normalizeName("Panadol 500 mg Tablets"), "PANADOL 500MG TAB");
  assert.equal(nameSimilarity("Panadol 500 mg Tablets", "PANADOL 500MG TAB"), 1);
  assert.ok(nameSimilarity("PANADOL 500MG TAB", "PANADOL 1000MG TAB") > 0.5);
  assert.equal(numbersDiffer("PANADOL 500MG TAB", "PANADOL 1000MG TAB"), "500MG / 1000MG");
  assert.equal(numbersDiffer("Panadol 500 mg Tablets", "PANADOL 500MG TAB"), null);
  assert.ok(nameSimilarity("PANADOL 500MG TAB", "BRUFEN 400MG TAB") < 0.5);
});

test("pairs: shared with shared, and a business's own with the shared catalogue it uses; never two businesses' own products", async () => {
  const r = (await run({ action: "pairs", group: "pharma", minScore: 0.5 })) as { pairs: DupPair[]; compared: number };
  const keys = r.pairs.map((p) => [p.a.id, p.b.id].sort().join("+")).sort();
  assert.ok(keys.includes("p1+p2"));
  assert.ok(keys.includes("own-a+p1") && keys.includes("own-b+p1"));
  assert.ok(keys.includes("p1+p4"), "another strength is offered, flagged");
  assert.ok(!keys.some((k) => k.includes("own-a") && k.includes("own-b")), "never two businesses' own products");
  assert.ok(!keys.some((k) => k.includes("shop-own")), "a general store does not use the pharmacy catalogue");
  assert.ok(!keys.some((k) => k.includes("p3")));
  const p12 = r.pairs.find((p) => [p.a.id, p.b.id].sort().join("+") === "p1+p2")!;
  assert.deepEqual([p12.score, p12.numbersDiffer, p12.keep.length], [1, null, 2]);
  const own = r.pairs.find((p) => p.a.id === "own-a" || p.b.id === "own-a")!;
  assert.deepEqual(own.keep, [own.a.owner === "shared" ? "a" : "b"], "the shared product is the one kept");
  // At 90% the other strength drops out; a search narrows.
  const strict = (await run({ action: "pairs", group: "pharma", minScore: 0.9 })) as { pairs: DupPair[] };
  assert.ok(!strict.pairs.some((p) => [p.a.id, p.b.id].includes("p4")));
  const brufen = (await run({ action: "pairs", group: "pharma", q: "brufen" })) as { pairs: DupPair[] };
  assert.equal(brufen.pairs.length, 0);
  // The general store catalogue compares the shop's own products with it.
  product("g1", "Surf Excel 1kg", { group: "general_store" });
  product("g-own", "SURF EXCEL 1 KG", { tenant: "shop" });
  const g = (await run({ action: "pairs", group: "general_store" })) as { pairs: DupPair[] };
  assert.deepEqual(g.pairs.map((p) => [p.a.id, p.b.id].sort().join("+")), ["g-own+g1"]);
});

test("merge: every record of every business moves to the kept product, blanks are filled, the merged one is removed and logged", async () => {
  db.prepare(`INSERT INTO invoices (id, tenant_id, invoice_no, date, total, paid, created_at, updated_at) VALUES ('inv1', 'pharm-a', 'INV-1', '2026-11-27', 50, 50, ?, ?)`).run(T, T);
  db.prepare(`INSERT INTO invoice_items (id, invoice_id, product_id, qty, sale_price, total, created_at, updated_at) VALUES ('ii1', 'inv1', 'p2', 10, 5, 50, ?, ?)`).run(T, T);
  db.prepare(`INSERT INTO product_batches (id, tenant_id, product_id, batch_no, qty, purchase_price, created_at, updated_at) VALUES ('b-a', 'pharm-a', 'p2', 'A1', 40, 3, ?, ?), ('b-b', 'pharm-b', 'p2', 'B1', 7, 3, ?, ?)`).run(T, T, T, T);
  // Pharmacy A has a flat discount and a website entry for both: its kept product's ones stay.
  db.prepare(`INSERT INTO product_flat_discounts (id, tenant_id, product_id, discount_pct, created_at, updated_at) VALUES ('fd1', 'pharm-a', 'p1', 5, ?, ?), ('fd2', 'pharm-a', 'p2', 8, ?, ?), ('fd3', 'pharm-b', 'p2', 3, ?, ?)`).run(T, T, T, T, T, T);
  db.prepare(`INSERT INTO web_products (tenant_id, product_id, slug, created_at, updated_at) VALUES ('pharm-a', 'p1', 'panadol', ?, ?), ('pharm-a', 'p2', 'panadol-2', ?, ?)`).run(T, T, T, T);

  const r = (await run({ action: "merge", survivorId: "p1", mergeIds: ["p2"] })) as MergeResult;
  assert.equal(r.merged, 1);
  assert.equal(r.moved.product_batches, 2);
  assert.equal(r.moved.invoice_items, 1);
  assert.deepEqual(db.prepare(`SELECT tenant_id, qty FROM product_batches WHERE product_id = 'p1' ORDER BY tenant_id`).all().map((x) => ({ ...(x as Record<string, unknown>) })), [{ tenant_id: "pharm-a", qty: 4 }, { tenant_id: "pharm-b", qty: 0.7 }], "40 and 7 packs of 1 are 4 and 0.7 packs of 10");
  assert.equal((db.prepare(`SELECT product_id FROM invoice_items WHERE id = 'ii1'`).get() as { product_id: string }).product_id, "p1");
  const fd = db.prepare(`SELECT id, product_id, deleted_at FROM product_flat_discounts ORDER BY id`).all() as { id: string; product_id: string; deleted_at: string | null }[];
  assert.deepEqual(fd.map((x) => [x.id, x.product_id, Boolean(x.deleted_at)]), [["fd1", "p1", false], ["fd2", "p1", true], ["fd3", "p1", false]]);
  assert.deepEqual(db.prepare(`SELECT slug FROM web_products WHERE tenant_id = 'pharm-a'`).all().map((x) => (x as { slug: string }).slug), ["panadol"]);
  const p1 = db.prepare(`SELECT barcode, deleted_at FROM products WHERE id = 'p1'`).get() as { barcode: string; deleted_at: string | null };
  assert.deepEqual([p1.barcode, p1.deleted_at], ["5000168002658", null], "blank barcode filled from the merged product");
  assert.ok((db.prepare(`SELECT deleted_at FROM products WHERE id = 'p2'`).get() as { deleted_at: string | null }).deleted_at);
  const log = (await run({ action: "log" })) as { survivorName: string; mergedName: string }[];
  assert.deepEqual(log.map((l) => [l.mergedName, l.survivorName]), [["Panadol 500 mg Tablets", "PANADOL 500MG TAB"]]);
  // The merged product is no longer offered.
  const pairs = (await run({ action: "pairs", group: "pharma" })) as { pairs: DupPair[] };
  assert.ok(!pairs.pairs.some((p) => p.a.id === "p2" || p.b.id === "p2"));
  await assert.rejects(run({ action: "merge", survivorId: "p1", mergeIds: ["p2"] }), /not found/);
});

test("a business's own product merges into the shared one (never the other way); not duplicates hides a pair; Super Admin only", async () => {
  db.prepare(`INSERT INTO product_batches (id, tenant_id, product_id, qty, purchase_price, created_at, updated_at) VALUES ('b-own', 'pharm-a', 'own-a', 12, 3, ?, ?)`).run(T, T);
  await assert.rejects(run({ action: "merge", survivorId: "own-a", mergeIds: ["p1"] }), /Keep the shared catalogue product/);
  await assert.rejects(run({ action: "merge", survivorId: "p1", mergeIds: ["shop-own"] }), /does not use this catalogue/);
  await run({ action: "merge", survivorId: "p1", mergeIds: ["own-a"] });
  assert.equal((db.prepare(`SELECT product_id FROM product_batches WHERE id = 'b-own'`).get() as { product_id: string }).product_id, "p1");
  await run({ action: "dismiss", aId: "p4", bId: "p1" });
  await run({ action: "dismiss", aId: "p1", bId: "p4" });
  const pairs = (await run({ action: "pairs", group: "pharma" })) as { pairs: DupPair[] };
  assert.ok(!pairs.pairs.some((p) => [p.a.id, p.b.id].sort().join("+") === "p1+p4"));
  const owner: Caller = { userId: "o", role: "owner", tenantId: "pharm-a", permissions: null };
  await assert.rejects(run({ action: "pairs", group: "pharma" }, owner), /platform owner/);
  const known = new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((x) => x.name));
  for (const s of ["SELECT * FROM product_merges", "DELETE FROM product_duplicate_dismissals"]) assert.equal(authorize(analyzeSql(s), sa, known).ok, false, s);
});

const plan = async (o: Record<string, unknown> = {}) => (await run({ action: "plan", group: "pharma", minScore: 1, ...o })) as BulkPlan;
const many = async (groups: { survivorId: string; mergeIds: string[] }[], o: Record<string, unknown> = {}) => (await run({ action: "merge-many", group: "pharma", minScore: 1, groups, ...o })) as BulkResult;
const asGroups = (p: BulkPlan) => p.groups.map((g) => ({ survivorId: g.keep.id, mergeIds: g.merge.map((m) => m.product.id) }));
const listed = (p: BulkPlan) => p.groups.map((g) => [g.keep.id, ...g.merge.map((m) => m.product.id).sort()]);
const live = () => db.prepare(`SELECT id FROM products WHERE deleted_at IS NULL ORDER BY id`).all().map((x) => (x as { id: string }).id);

test("select all at 100%: every same-named product under the best shared one; a product with another strength stays", async () => {
  const p = await plan();
  // p1 has its units set, so it is kept; both businesses' own products join it.
  assert.deepEqual(listed(p), [["p1", "own-a", "own-b", "p2"]]);
  assert.deepEqual([p.totalProducts, p.listedProducts], [3, 3]);
  assert.equal((await plan({ q: "brufen" })).totalProducts, 0);
});

test("select all below 100%: close spellings join, but never another strength, form or variant", async () => {
  product("s1", "AUGMENTIN DUO 625MG TAB", { units: true });
  product("s2", "AUGMENTN DUO 625MG TAB");
  product("s3", "AUGMENTIN DUO 625MG SYP");
  product("s4", "AUGMENTIN DUO XR 625MG TAB");
  product("s5", "AUGMENTIN DUO 375MG TAB");
  product("s6", "AUGMENTIN+ DUO 625MG TAB");
  assert.ok(!listed(await plan()).some((g) => g.includes("s2")), "a spelling mistake is not a 100% match");
  const p = await plan({ minScore: 0.8 });
  assert.deepEqual(listed(p).find((g) => g[0] === "s1"), ["s1", "s2"]);
  for (const id of ["s3", "s4", "s5", "s6", "p4"]) assert.ok(!listed(p).some((g) => g.includes(id)), id);
  assert.ok(p.skipped.numbers > 0 && p.skipped.form > 0 && p.skipped.variant > 0);
  // The pairs left out can be looked at, with the reason, and are as many as the counts say.
  assert.equal(p.leftOutTotal, Object.values(p.skipped).reduce((n, v) => n + v, 0));
  assert.ok(p.leftOut.length > 0 && p.leftOut.length <= p.leftOutTotal);
  assert.ok(p.leftOut.some((x) => x.reason === "form" && x.a.name && x.b.name), "a left-out pair names both products and the reason");
  assert.ok(p.leftOut.every((x, i, all) => i === 0 || all[i - 1].score >= x.score), "best match first");
  // Lower matches are offered down to 60%; anything under that is not.
  const low = await plan({ minScore: 0.6 });
  assert.ok(low.leftOutTotal + low.listedProducts >= p.leftOutTotal + p.listedProducts, "a lower match finds at least as many pairs");
  assert.deepEqual(listed(await plan({ minScore: 0.1 })), listed(low));
});

test("select all: a different company or barcode is left out unless that rule is switched off", async () => {
  product("c1", "RISEK 20MG CAP", { units: true, barcode: "111" });
  product("c2", "Risek 20mg Capsules", { barcode: "222" });
  product("c3", "RISEK 20MG CAP.");
  db.prepare(`UPDATE products SET company_name = ? WHERE id = ?`).run("Getz Pharma (Pvt) Ltd", "c1");
  db.prepare(`UPDATE products SET company_name = ? WHERE id = ?`).run("GETZ", "c2");
  db.prepare(`UPDATE products SET company_name = ? WHERE id = ?`).run("Other Labs", "c3");
  const p = await plan({ q: "risek" });
  assert.equal(p.totalProducts, 0);
  assert.ok(p.skipped.barcode > 0 && p.skipped.company > 0);
  assert.deepEqual(listed(await plan({ q: "risek", rules: { barcode: false } })), [["c1", "c2"]], "Getz is one company however written");
  assert.deepEqual(listed(await plan({ q: "risek", rules: { barcode: false, company: false } })), [["c1", "c2", "c3"]]);
  // The server applies the rules again when merging.
  const r = await many([{ survivorId: "c1", mergeIds: ["c2", "c3"] }]);
  assert.deepEqual([r.merged, r.skipped.map((x) => x.reason)], [0, ["different barcode", "different company"]]);
  assert.ok(live().includes("c2"));
});

test("select all: a company written with its address is the same company", async () => {
  medicine("x1", "Axibol 550mg tab", "RIFAXIMIN", "GENETICS PHARMACEUTICALS");
  medicine("x2", "Axibol 550mg Tablet", "Rifaximin_ 550 mg-", "Genetics Pharmaceuticals (Pvt) Ltd, Plot No.539-A, Sundar Industrial Estate, Lahore, Lahore");
  medicine("x3", "Axibol 550mg Tablet.", "Rifaximin_ 550 mg-", "Other Pharmaceuticals Plot No.539-A Lahore");
  // Without a comma too: the address starts at "Plot".
  medicine("x4", "Cetzin 10mg Tab", "Cetirizine 10mg", "Getz Pharma Plot No. 29 Korangi Karachi");
  medicine("x5", "Cetzin 10mg Tablet", "Cetirizine 10mg", "GETZ");
  assert.deepEqual(listed(await plan({ q: "cetzin" })).map((g) => [...g].sort()), [["x4", "x5"]]);
  const group = listed(await plan({ q: "axibol" }));
  assert.equal(group.length, 1);
  assert.deepEqual([...group[0]].sort(), ["x1", "x2"]);
});

test("select all: not-duplicate pairs never end up in one product", async () => {
  await run({ action: "dismiss", aId: "p2", bId: "own-a" });
  const group = listed(await plan()).find((g) => g[0] === "p1")!;
  assert.ok(!(group.includes("p2") && group.includes("own-a")));
  const r = await many([{ survivorId: "p1", mergeIds: ["p2", "own-a"] }]);
  assert.deepEqual([r.merged, r.skipped.map((x) => [x.id, x.reason])], [1, [["own-a", "marked as not duplicates"]]]);
});

test("merge many: every record moves to the right kept product, one row per business where only one is allowed, all logged", async () => {
  product("b1", "BRUFEN 400 MG TABLETS");
  db.prepare(`INSERT INTO invoices (id, tenant_id, invoice_no, date, total, paid, created_at, updated_at) VALUES ('inv1', 'pharm-a', 'INV-1', '2026-11-27', 50, 50, ?, ?)`).run(T, T);
  db.prepare(`INSERT INTO invoice_items (id, invoice_id, product_id, qty, sale_price, total, created_at, updated_at) VALUES ('ii1', 'inv1', 'p2', 10, 5, 50, ?, ?), ('ii2', 'inv1', 'b1', 1, 5, 5, ?, ?), ('ii3', 'inv1', 'p4', 1, 5, 5, ?, ?)`).run(T, T, T, T, T, T);
  db.prepare(`INSERT INTO product_batches (id, tenant_id, product_id, batch_no, qty, purchase_price, created_at, updated_at) VALUES ('b-a', 'pharm-a', 'p2', 'A1', 40, 3, ?, ?), ('b-own', 'pharm-a', 'own-a', 'O1', 12, 3, ?, ?)`).run(T, T, T, T);
  // Two merged products carry a discount, website entry and catalogue price where the kept one has none.
  db.prepare(`INSERT INTO product_flat_discounts (id, tenant_id, product_id, discount_pct, created_at, updated_at) VALUES ('fd2', 'pharm-a', 'p2', 8, ?, ?), ('fd3', 'pharm-a', 'own-a', 3, ?, ?)`).run(T, T, T, T);
  db.prepare(`INSERT INTO web_products (tenant_id, product_id, slug, created_at, updated_at) VALUES ('pharm-a', 'p2', 'one', ?, ?), ('pharm-a', 'own-a', 'two', ?, ?)`).run(T, T, T, T);
  db.prepare(`INSERT INTO catalog_prices (product_id, sale_price, mrp, updated_at) VALUES ('p2', 10, 11, ?), ('own-b', 20, 21, ?), ('b1', 30, 31, ?)`).run(T, T, T);

  const p = await plan();
  assert.deepEqual(listed(p).map((g) => g[0]).sort(), ["p1", "p3"]);
  const r = await many(asGroups(p));
  assert.deepEqual([r.merged, r.skipped], [4, []]);
  assert.deepEqual(live(), ["p1", "p3", "p4", "shop-own"]);
  assert.deepEqual(db.prepare(`SELECT id, product_id FROM invoice_items ORDER BY id`).all().map((x) => Object.values(x as object)), [["ii1", "p1"], ["ii2", "p3"], ["ii3", "p4"]]);
  assert.equal((db.prepare(`SELECT SUM(qty) AS n FROM product_batches WHERE product_id = 'p1'`).get() as { n: number }).n, 5.2, "52 units from packs of 1, in packs of 10");
  const fd = db.prepare(`SELECT product_id, deleted_at FROM product_flat_discounts`).all() as { product_id: string; deleted_at: string | null }[];
  assert.deepEqual([fd.every((x) => x.product_id === "p1"), fd.filter((x) => !x.deleted_at).length], [true, 1]);
  assert.equal(db.prepare(`SELECT * FROM web_products`).all().length, 1);
  assert.deepEqual(db.prepare(`SELECT product_id FROM catalog_prices ORDER BY product_id`).all().map((x) => (x as { product_id: string }).product_id), ["p1", "p3"]);
  assert.equal((db.prepare(`SELECT barcode FROM products WHERE id = 'p1'`).get() as { barcode: string }).barcode, "5000168002658", "blank barcode filled");
  const log = (await run({ action: "log" })) as { mergedName: string; moved: Record<string, number> }[];
  assert.equal(log.length, 4);
  assert.deepEqual([log.find((l) => l.mergedName === "Panadol 500 mg Tablets")!.moved.invoice_items, r.moved > 0], [1, true]);
  // Asking again merges nothing.
  const again = await many([{ survivorId: "p1", mergeIds: ["p2"] }]);
  assert.deepEqual([again.merged, again.skipped.map((x) => x.reason)], [0, ["merged or deleted meanwhile"]]);
});

test("merge many: all or nothing, at most 100 at a time, never into a business's own product, Super Admin only", async () => {
  db.prepare(`INSERT INTO product_batches (id, tenant_id, product_id, qty, purchase_price, created_at, updated_at) VALUES ('b-a', 'pharm-a', 'p2', 40, 3, ?, ?)`).run(T, T);
  const sql = sqliteSql(db);
  // The kept product is deleted by someone else just before the write.
  const racing = { ...sql, batch: async (s: Parameters<typeof sql.batch>[0]) => { db.prepare(`UPDATE products SET deleted_at = ? WHERE id = 'p1'`).run(T); return sql.batch(s); } };
  await assert.rejects(duplicatesAction(racing, sa, { action: "merge-many", group: "pharma", minScore: 1, groups: [{ survivorId: "p1", mergeIds: ["p2"] }] }), /NOT NULL/);
  assert.equal((db.prepare(`SELECT product_id FROM product_batches WHERE id = 'b-a'`).get() as { product_id: string }).product_id, "p2");
  assert.equal(db.prepare(`SELECT * FROM product_merges`).all().length, 0);
  db.prepare(`UPDATE products SET deleted_at = NULL WHERE id = 'p1'`).run();
  assert.equal((await many([{ survivorId: "own-a", mergeIds: ["own-b"] }])).merged, 0);
  assert.deepEqual((await many([{ survivorId: "p1", mergeIds: ["shop-own"] }])).skipped.map((x) => x.reason), ["not in this catalogue"]);
  await assert.rejects(many([{ survivorId: "p1", mergeIds: Array.from({ length: 101 }, (_, i) => `x${i}`) }]), /At most 100/);
  await assert.rejects(many([]), /Choose the products/);
  const owner: Caller = { userId: "o", role: "owner", tenantId: "pharm-a", permissions: null };
  for (const action of ["plan", "merge-many"]) await assert.rejects(run({ action, group: "pharma" }, owner), /platform owner/);
});

test("strengths read from descriptions: one key however written, a label for the name", () => {
  const key = (d: string) => strengthOf(d)?.key ?? null;
  assert.equal(strengthOf("Esomeprazole as magnesium eq. to Esomeprazole_ 20 mg-")?.label, "20mg");
  assert.equal(strengthOf("Each tablet contains:- Artemether ..... 20mg, Lumefantrine ..... 120mg")?.label, "20mg+120mg");
  assert.equal(strengthOf("Each 5ml contains:- Artemether ..... 15mg, Lumefantrine ..... 90mg")?.label, "15mg+90mg/5ml");
  assert.equal(key("Paracetamol…..1g"), key("Paracetamol 1000 mg"));
  assert.equal(key("Each 5ml contains: Paracetamol 125mg"), key("Paracetamol 125mg/5ml"));
  assert.equal(key("Amoxicillin trihydrate 574mg eq. to Amoxicillin 500mg"), "500mg");
  assert.equal(strengthOf("AMPICILLIN BASE 62.5mgCLOXACILLIN BASE 62.5mg")?.label, "62.5mg+62.5mg");
  assert.equal(key("Sterile Water for Injection"), null);
  assert.equal(key("Water for injection_ 5 mL-"), null);
  const s = strengthOf("Esomeprazole 20mg")!;
  assert.equal(nameWithStrength("Ekma Capsule", s, "Cap"), "Ekma 20mg Cap");
  assert.equal(nameWithStrength("Ekma", s, "Cap"), "Ekma 20mg Cap");
  assert.equal(nameWithStrength("EKMA CAPSULES", s, "Cap"), "EKMA 20MG CAP");
  assert.equal(nameWithStrength("Ekma 20mg Capsule", s, "Cap"), "Ekma 20mg Capsule");
  assert.equal(nameWithStrength("Ekma 40mg Capsule", s, "Cap"), null, "the name and description disagree");
  assert.equal(nameWithStrength("E-Zinc Granules for suspension", strengthOf("Zinc 10 mg")!, "Susp"), "E-Zinc Granules for suspension 10mg");
});

function medicine(id: string, name: string, description: string | null, company = "Magns Pharmaceuticals") {
  product(id, name);
  db.prepare(`UPDATE products SET description = ?, company_name = ? WHERE id = ?`).run(description, company, id);
}
const ESO = (mg: number) => `Esomeprazole as magnesium eq. to Esomeprazole_ ${mg} mg-`;
function ekma() {
  medicine("e20", "Ekma Capsule", ESO(20));
  medicine("e20b", "EKMA CAPSULES", "Each capsule contains:- Esomeprazole ..... 20mg");
  medicine("e40", "Ekma Capsule", ESO(40));
  medicine("e40b", "Ekma Cap", ESO(40));
  medicine("e-none", "Ekma Capsule", null);
}
const names = async (q = "ekma") => (await run({ action: "strength-plan", group: "pharma", q })) as StrengthPlan;
const asItems = (p: StrengthPlan) => p.groups.flatMap((g) => g.items.map((i) => ({ keepId: i.keep.id, newName: i.newName, mergeIds: i.merge.map((m) => m.id) })));
const nameOf = (id: string) => db.prepare(`SELECT name, deleted_at FROM products WHERE id = ?`).get(id) as { name: string; deleted_at: string | null };

test("same names: each strength gets its name, and one name and strength is merged", async () => {
  ekma();
  const p = await names();
  assert.deepEqual(p.groups.map((g) => g.items.map((i) => [i.newName, i.merge.length])), [[["Ekma 20mg Cap", 1], ["Ekma 40mg Cap", 1]]]);
  assert.deepEqual([p.totalRenames, p.totalMerges], [2, 2]);
  assert.deepEqual(p.groups[0].left.map((l) => [l.product.id, l.reason]), [["e-none", "no strength in its description"]]);
  db.prepare(`INSERT INTO product_batches (id, tenant_id, product_id, qty, purchase_price, created_at, updated_at) VALUES ('bx', 'pharm-a', ?, 9, 3, ?, ?)`).run(p.groups[0].items[1].merge[0].id, T, T);
  const r = (await run({ action: "strength-apply", group: "pharma", items: asItems(p) })) as StrengthResult;
  assert.deepEqual([r.renamed, r.merged, r.moved, r.skipped], [2, 2, 1, []]);
  const [a, b] = p.groups[0].items;
  assert.deepEqual([nameOf(a.keep.id).name, nameOf(b.keep.id).name], ["Ekma 20mg Cap", "Ekma 40mg Cap"]);
  assert.ok(nameOf(a.merge[0].id).deleted_at && nameOf(b.merge[0].id).deleted_at && !nameOf("e-none").deleted_at);
  assert.equal((db.prepare(`SELECT product_id FROM product_batches WHERE id = 'bx'`).get() as { product_id: string }).product_id, b.keep.id);
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM server_audit_log WHERE verb = 'RENAME'`).get() as { n: number }).n, 2);
  assert.equal((await names()).groups.length, 0, "nothing left to change");
});

test("same names: one strength is only merged; another company, ingredient or form stays its own product", async () => {
  medicine("a1", "Cardio Tablet", "Losartan 50mg");
  medicine("a2", "Cardio Tablet", "Losartan Potassium_ 50 mg-");
  const one = await names("cardio");
  assert.deepEqual(one.groups[0].items.map((i) => [i.newName, i.merge.length]), [["Cardio Tablet", 1]], "the name stays");
  medicine("a3", "Cardio Tablet", "Losartan 50mg", "Another Pharma");
  medicine("a4", "Cardio Tablet", "Valsartan 50mg");
  const p = await names("cardio");
  assert.deepEqual(p.groups[0].items.map((i) => i.merge.length), [1], "only the same drug of the same company");
  // The server checks again: nothing of another strength, drug or company is merged, whatever is asked.
  medicine("a5", "Cardio Tablet", "Losartan 100mg");
  const r = (await run({ action: "strength-apply", group: "pharma", items: [{ keepId: "a1", newName: "Cardio Tablet", mergeIds: ["a3", "a4", "a5", "p3"] }] })) as StrengthResult;
  assert.deepEqual([r.merged, r.skipped.map((s) => s.reason)], [0, ["different company", "different ingredients", "different strength", "the names differ"]]);
  const wrong = (await run({ action: "strength-apply", group: "pharma", items: [{ keepId: "a1", newName: "Anything Else", mergeIds: [] }] })) as StrengthResult;
  assert.deepEqual([wrong.renamed, nameOf("a1").name], [0, "Cardio Tablet"]);
});

test("select all never merges two strengths that share a name", async () => {
  ekma();
  const p = await plan({ q: "ekma" });
  for (const g of p.groups) assert.equal(new Set([g.keep, ...g.merge.map((m) => m.product)].map((x) => strengthOf(x.description)?.key)).size, 1);
  assert.ok(!listed(p).some((g) => g.includes("e-none")), "a name without numbers and no description: its strength is unknown");
  assert.ok(p.skipped.strength > 0);
  const r = await many([{ survivorId: "e20", mergeIds: ["e40", "e-none"] }]);
  assert.deepEqual([r.merged, r.skipped.map((s) => s.reason)], [0, ["different strength", "different strength"]]);
  const pairs = (await run({ action: "pairs", group: "pharma", q: "ekma", minScore: 0.9 })) as { pairs: DupPair[] };
  assert.ok(pairs.pairs.some((x) => x.strengthDiffer === "20mg / 40mg" || x.strengthDiffer === "40mg / 20mg"));
});

/** A shared product in packs of 10 and a business's own in packs of 1, with its records. */
function repackSetup() {
  product("big", "Axibol 550mg Tab", { units: true });
  product("mine", "Axibol 550mg Tablet", { tenant: "pharm-a" });
  db.prepare(`INSERT INTO product_batches (id, tenant_id, product_id, batch_no, qty, purchase_price, created_at, updated_at) VALUES ('rb1', 'pharm-a', 'mine', 'A', 50, 8, ?, ?), ('rb2', 'pharm-b', 'big', 'B', 3, 80, ?, ?)`).run(T, T, T, T);
  db.prepare(`INSERT INTO price_list (id, tenant_id, product_id, sale_price, wholesale_price, mrp, created_at, updated_at) VALUES ('rp1', 'pharm-a', 'mine', 10, 9, 12, ?, ?), ('rp2', 'pharm-b', 'big', 100, 90, 120, ?, ?)`).run(T, T, T, T);
  db.prepare(`INSERT INTO invoices (id, tenant_id, invoice_no, date, total, paid, created_at, updated_at) VALUES ('rinv', 'pharm-a', 'INV-9', '2026-11-30', 50, 50, ?, ?)`).run(T, T);
  db.prepare(`INSERT INTO invoice_items (id, invoice_id, product_id, packing, qty, sale_price, total, created_at, updated_at) VALUES ('rii', 'rinv', 'mine', '1', 5, 10, 50, ?, ?)`).run(T, T);
}
const one = (q: string) => ({ ...(db.prepare(q).get() as Record<string, unknown>) });
function assertRepacked() {
  // 50 packs of 1 are 5 packs of 10: the same 50 units, and every money total the same.
  assert.deepEqual(one(`SELECT product_id, qty, purchase_price FROM product_batches WHERE id = 'rb1'`), { product_id: "big", qty: 5, purchase_price: 80 });
  assert.deepEqual(one(`SELECT product_id, sale_price, wholesale_price, mrp FROM price_list WHERE id = 'rp1'`), { product_id: "big", sale_price: 100, wholesale_price: 90, mrp: 120 });
  const line = one(`SELECT product_id, packing, qty, sale_price, total FROM invoice_items WHERE id = 'rii'`);
  assert.deepEqual([line.product_id, Number(line.packing), line.qty, line.sale_price, line.total], ["big", 10, 0.5, 100, 50]);
  // The kept product's own records are untouched.
  assert.deepEqual(one(`SELECT qty, purchase_price FROM product_batches WHERE id = 'rb2'`), { qty: 3, purchase_price: 80 });
  assert.deepEqual(one(`SELECT sale_price, mrp FROM price_list WHERE id = 'rp2'`), { sale_price: 100, mrp: 120 });
  assert.equal(one(`SELECT packing FROM products WHERE id = 'big'`).packing, 10);
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM server_audit_log WHERE verb = 'REPACK'`).get() as { n: number }).n, 1);
}

test("merging another pack size converts the merged product's records: units and money stay the same (one pair)", async () => {
  repackSetup();
  await run({ action: "merge", survivorId: "big", mergeIds: ["mine"] });
  assertRepacked();
});

test("own products already shared: listed with the stock that converts, merged many at once with units kept", async () => {
  repackSetup();
  const p = await plan({ own: true, q: "axibol", rules: { packing: false } });
  assert.deepEqual(listed(p), [["big", "mine"]]);
  assert.equal(p.groups[0].merge[0].stock, 50);
  // Only businesses' own products into the shared catalogue: shared-with-shared is not listed.
  const all = await plan({ own: true, rules: { packing: false } });
  assert.ok(all.groups.every((g) => g.keep.owner === "shared" && g.merge.every((m) => m.product.owner === "own")));
  const r = await many(asGroups(p), { rules: { packing: false } });
  assert.deepEqual([r.merged, r.skipped], [1, []]);
  assertRepacked();
});

test("filling blanks never changes the pack size of a product that has stock or prices of its own", async () => {
  product("keep", "Zentel 400mg Tab");
  product("other", "Zentel 400mg Tablet", { units: true });
  db.prepare(`INSERT INTO product_batches (id, tenant_id, product_id, qty, purchase_price, created_at, updated_at) VALUES ('zk', 'pharm-b', 'keep', 4, 5, ?, ?), ('zo', 'pharm-a', 'other', 2, 50, ?, ?)`).run(T, T, T, T);
  await run({ action: "merge", survivorId: "keep", mergeIds: ["other"] });
  assert.deepEqual(one(`SELECT packing, secondary_unit_id FROM products WHERE id = 'keep'`), { packing: 1, secondary_unit_id: null });
  // The merged one (packs of 10) came into packs of 1: 2 packs are 20 units.
  assert.deepEqual(one(`SELECT qty, purchase_price FROM product_batches WHERE id = 'zo'`), { qty: 20, purchase_price: 5 });
  assert.deepEqual(one(`SELECT qty FROM product_batches WHERE id = 'zk'`), { qty: 4 });
  // A product with nothing of its own takes the units and pack size.
  product("empty", "Flagyl 400mg Tab");
  product("full", "Flagyl 400mg Tablet", { units: true });
  await run({ action: "merge", survivorId: "empty", mergeIds: ["full"] });
  assert.deepEqual(one(`SELECT packing, secondary_unit_id FROM products WHERE id = 'empty'`), { packing: 10, secondary_unit_id: "u-tab" });
});

test("units: a product needs its base unit, secondary unit and packing before it can be purchased", () => {
  assert.equal(unitsSet({ base_unit_id: "u1", secondary_unit_id: "u2", packing: 10 }), true);
  assert.equal(missingUnitLabel({ base_unit_id: null, secondary_unit_id: "u2", packing: 10 }), "no base unit");
  assert.equal(missingUnitLabel({ base_unit_id: "u1", secondary_unit_id: null, packing: 10 }), "no secondary unit");
  assert.equal(missingUnitLabel({ base_unit_id: "u1", secondary_unit_id: "u2", packing: 0 }), "no packing");
});
