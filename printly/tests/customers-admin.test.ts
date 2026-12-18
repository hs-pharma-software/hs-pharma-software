// Super Admin: customer accounts, password resets, and "forgot password" by emailed code.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { liveShop, world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { useMailer } from "../src/server/mail.ts";

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
let custId = "";
let custToken = "";
const sent: { to: string; text: string }[] = [];
before(async () => {
  useMailer(async (m) => void sent.push(m));
  w = await world();
  shop = await liveShop(w);
  const { token } = await w.ok("POST", "/customer/signup", { headers: { "x-forwarded-for": "10.7.0.1" }, body: { name: "Hina Khan", phone: "03001110000", password: "secret1" } });
  custToken = token;
  const found = await w.ok("GET", "/admin/customers?q=0300111", { token: w.admin });
  custId = found[0].id;
});
after(() => {
  useMailer(undefined);
  return w.db.close();
});

const customerCall = (path: string) => w.call("GET", path, { headers: { "x-customer-token": custToken } });
const admin = (method: string, path: string, body?: unknown, token = w.admin) => w.call(method, path, { token, body });

test("customers can be found by name, number or user ID, and opened", async () => {
  assert.equal((await w.ok("GET", "/admin/customers?q=hina", { token: w.admin })).length, 1);
  const d = await w.ok("GET", `/admin/customers/${custId}`, { token: w.admin });
  assert.equal(d.name, "Hina Khan");
  assert.equal(d.paid, false);
  assert.ok(!JSON.stringify(d).includes("password"));
  assert.equal((await w.ok("GET", `/admin/customers?q=${d.public_id}`, { token: w.admin })).length, 1);
  assert.equal((await w.ok("GET", "/admin/customers?q=nobody", { token: w.admin })).length, 0);
});

test("only platform staff can see customers", async () => {
  assert.equal((await admin("GET", "/admin/customers", undefined, shop.owner)).status, 403);
  assert.equal((await admin("GET", `/admin/customers/${custId}`, undefined, shop.owner)).status, 403);
  assert.equal((await admin("POST", `/admin/customers/${custId}/reset-password`, {}, shop.owner)).status, 403);
});

test("editing changes the name and number, and refuses a number already in use", async () => {
  await w.ok("POST", "/customer/signup", { headers: { "x-forwarded-for": "10.7.0.2" }, body: { name: "Other", phone: "03002220000", password: "secret1" } });
  assert.equal((await admin("POST", `/admin/customers/${custId}`, { name: "Hina K.", phone: "0300 2220000" })).status, 409);
  assert.equal((await admin("POST", `/admin/customers/${custId}`, { name: "", phone: "03001110000" })).status, 400);
  assert.equal((await admin("POST", `/admin/customers/${custId}`, { name: "Hina K.", phone: "03001119999" })).status, 200);
  const d = await w.ok("GET", `/admin/customers/${custId}`, { token: w.admin });
  assert.equal(d.phone, "03001119999");
  assert.equal(d.name, "Hina K.");
});

test("suspending signs the customer out and blocks sign-in until reactivated", async () => {
  assert.equal((await customerCall("/customer/me")).status, 200);
  assert.equal((await admin("POST", `/admin/customers/${custId}/decision`, { suspend: true })).status, 400, "a reason is needed");
  assert.equal((await admin("POST", `/admin/customers/${custId}/decision`, { suspend: true, note: "Fake top-ups" })).status, 200);
  assert.equal((await customerCall("/customer/me")).status, 401, "signed out");
  const login = await w.call("POST", "/customer/login", { headers: { "x-forwarded-for": "10.7.0.3" }, body: { phone: "03001119999", password: "secret1" } });
  assert.equal(login.status, 403);
  assert.equal(login.data.code, "suspended");
  assert.equal((await w.ok("GET", `/admin/customers/${custId}`, { token: w.admin })).suspended_note, "Fake top-ups");
  assert.equal((await admin("POST", `/admin/customers/${custId}/decision`, { suspend: false })).status, 200);
  const again = await w.ok("POST", "/customer/login", { headers: { "x-forwarded-for": "10.7.0.3" }, body: { phone: "03001119999", password: "secret1" } });
  assert.ok(again.token);
});

test("a customer's password can be reset, and the old one stops working", async () => {
  const given = await w.ok("POST", `/admin/customers/${custId}/reset-password`, { token: w.admin, body: {} });
  assert.match(given.password, /^[A-Z0-9]{8}$/);
  const old = await w.call("POST", "/customer/login", { headers: { "x-forwarded-for": "10.7.0.4" }, body: { phone: "03001119999", password: "secret1" } });
  assert.equal(old.status, 401);
  await w.ok("POST", "/customer/login", { headers: { "x-forwarded-for": "10.7.0.4" }, body: { phone: "03001119999", password: given.password } });
});

test("a shop login's password can be reset; it must be changed at the next sign-in", async () => {
  const d = await w.ok("GET", `/admin/shops/${shop.tenantId}`, { token: w.admin });
  const email = d.people[0].email as string;
  assert.equal((await admin("POST", `/admin/shops/${shop.tenantId}/reset-password`, { email: "someone@else.test" })).status, 400);
  assert.equal((await admin("POST", `/admin/shops/${shop.tenantId}/reset-password`, { email }, shop.owner)).status, 403);
  const given = await w.ok("POST", `/admin/shops/${shop.tenantId}/reset-password`, { token: w.admin, body: { email } });
  assert.equal(given.login, email);
  assert.equal((await w.call("GET", "/shop/overview", { token: shop.owner })).status, 401, "signed out everywhere");
  assert.equal((await w.call("POST", "/auth/login", { body: { email, password: "owner-password" } })).status, 401);
  const login = await w.ok("POST", "/auth/login", { body: { email, password: given.password, client: "app" } });
  assert.equal(login.me.mustChangePassword, true);
});

test("forgot password: a code is emailed, and the new password works", async () => {
  const email = "owner1@printly.test";
  sent.length = 0;
  const req = await w.ok("POST", "/auth/forgot", { headers: { "x-forwarded-for": "10.8.0.1" }, body: { email } });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, email);
  const code = /code is (\d{6})/.exec(sent[0].text)![1];
  const reset = (body: object, ip = "10.8.0.1") => w.call("POST", "/auth/forgot/reset", { headers: { "x-forwarded-for": ip }, body });
  assert.equal((await reset({ requestId: req.requestId, code: "000000" === code ? "111111" : "000000", password: "brand-new-pass" })).status, 400);
  assert.equal((await reset({ requestId: req.requestId, code, password: "short" })).status, 400);
  assert.equal((await reset({ requestId: req.requestId, code, password: "brand-new-pass" })).status, 200);
  assert.equal((await w.call("POST", "/auth/login", { body: { email, password: "brand-new-pass" } })).status, 200);
  // A code works once.
  assert.equal((await reset({ requestId: req.requestId, code, password: "another-pass-1" })).status, 400);
});

test("forgot password: the answer doesn't reveal whether a login exists, and wrong guesses lock the code", async () => {
  sent.length = 0;
  const ghost = await w.call("POST", "/auth/forgot", { headers: { "x-forwarded-for": "10.8.0.2" }, body: { email: "nobody@printly.test" } });
  assert.equal(ghost.status, 200);
  assert.ok(ghost.data.requestId);
  assert.equal(sent.length, 0);
  const req = await w.ok("POST", "/auth/forgot", { headers: { "x-forwarded-for": "10.8.0.3" }, body: { email: "admin@printly.test" } });
  const code = /code is (\d{6})/.exec(sent[0].text)![1];
  const wrong = code === "123456" ? "654321" : "123456";
  for (let i = 0; i < 5; i++) assert.equal((await w.call("POST", "/auth/forgot/reset", { headers: { "x-forwarded-for": "10.8.0.3" }, body: { requestId: req.requestId, code: wrong, password: "brand-new-pass" } })).status, 400);
  // Even the right code is refused after five wrong tries.
  assert.equal((await w.call("POST", "/auth/forgot/reset", { headers: { "x-forwarded-for": "10.8.0.3" }, body: { requestId: req.requestId, code, password: "brand-new-pass" } })).status, 400);
});

test("forgot password says so when email isn't set up", async () => {
  useMailer(null);
  const res = await w.call("POST", "/auth/forgot", { headers: { "x-forwarded-for": "10.8.0.4" }, body: { email: "owner1@printly.test" } });
  assert.equal(res.status, 503);
  assert.equal(res.data.code, "mail_off");
  useMailer(async (m) => void sent.push(m));
});

test("Super Admin can mark a customer premium, and the customer's app is told", async () => {
  const { token } = await w.ok("POST", "/customer/signup", { headers: { "x-forwarded-for": "10.7.0.9" }, body: { name: "Sara Ali", phone: "03003330000", password: "secret1" } });
  const id = (await w.ok("GET", "/admin/customers?q=0300333", { token: w.admin }))[0].id;
  const me = async () => (await w.ok("GET", "/customer/me", { headers: { "x-customer-token": token } })).premium;
  assert.equal(await me(), false);
  assert.equal((await admin("POST", `/admin/customers/${id}/premium`, { premium: true }, "nope")).status, 401);
  await w.ok("POST", `/admin/customers/${id}/premium`, { token: w.admin, body: { premium: true } });
  assert.ok((await w.ok("GET", `/admin/customers/${id}`, { token: w.admin })).premium_at);
  assert.equal(await me(), true);
  await w.ok("POST", `/admin/customers/${id}/premium`, { token: w.admin, body: { premium: false } });
  assert.equal(await me(), false);
});
