import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { world } from "./helpers.ts";
import type { World } from "./helpers.ts";

let w: World;
before(async () => {
  process.env.PRINTLY_DATA_KEY_FILE = join(mkdtempSync(join(tmpdir(), "printly-key-")), "key");
  w = await world();
});
after(() => w.db.close());

let n = 0;
async function person() {
  const i = ++n;
  const phone = `0301111${String(i).padStart(4, "0")}`;
  const { token } = await w.ok("POST", "/customer/signup", { headers: { "x-forwarded-for": `10.9.0.${i}` }, body: { name: `Del ${i}`, phone, password: "secret1" } });
  return { phone, headers: { "x-customer-token": token as string }, ip: { "x-forwarded-for": `10.9.1.${i}` } };
}
const del = (p: Awaited<ReturnType<typeof person>>, body: Record<string, unknown>) => w.call("POST", "/customer/delete-account", { headers: p.ip, body: { phone: p.phone, ...body } });

test("a wrong password deletes nothing", async () => {
  const p = await person();
  assert.equal((await del(p, { password: "nope" })).status, 401);
  assert.equal((await w.call("GET", "/customer/me", { headers: p.headers })).status, 200);
});

test("deleting removes the name, number and password, signs every phone out, and the number can be used again", async () => {
  const p = await person();
  assert.equal((await del(p, { password: "secret1" })).status, 200);
  assert.equal((await w.call("GET", "/customer/me", { headers: p.headers })).status, 401, "signed out");
  assert.equal((await w.call("POST", "/customer/login", { headers: p.ip, body: { phone: p.phone, password: "secret1" } })).status, 401, "can't sign in");
  const [row] = await w.db.query("SELECT name, phone, deleted_at FROM customers WHERE phone LIKE 'deleted-%' ORDER BY deleted_at DESC LIMIT 1");
  assert.equal(row.name, "Deleted account");
  assert.ok(row.deleted_at);
  assert.equal((await del(p, { password: "secret1" })).status, 401, "already gone");
  await w.ok("POST", "/customer/signup", { headers: { "x-forwarded-for": "10.9.9.9" }, body: { name: "Again", phone: p.phone, password: "secret2" } });
});

test("money left in the wallet needs an explicit yes", async () => {
  const p = await person();
  const [c] = await w.db.query("SELECT id FROM customers WHERE phone=$1", [p.phone]);
  await w.db.query("INSERT INTO wallet_entries (id, customer_id, kind, amount_paisa, ref) VALUES ($1,$2,'topup',50000,'t1')", ["00000000-0000-4000-8000-000000000001", c.id]);
  const refused = await del(p, { password: "secret1" });
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, "balance_left");
  assert.equal((await del(p, { password: "secret1", confirmBalance: true })).status, 200);
});

test("a top-up that is still being checked blocks it", async () => {
  const p = await person();
  const [c] = await w.db.query("SELECT id FROM customers WHERE phone=$1", [p.phone]);
  await w.db.query("INSERT INTO topups (id, customer_id, method, amount_paisa, reference) VALUES ($1,$2,'jazzcash',1000,'ref-x')", ["00000000-0000-4000-8000-000000000002", c.id]);
  const refused = await del(p, { password: "secret1" });
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, "topup_pending");
});
