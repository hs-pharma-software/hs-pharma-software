// Super Admin: opening a shop, editing it and suspending it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { liveShop, world } from "./helpers.ts";
import type { World } from "./helpers.ts";

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
let other: Awaited<ReturnType<typeof liveShop>>;
before(async () => {
  w = await world();
  shop = await liveShop(w);
  other = await liveShop(w);
});
after(() => w.db.close());

const details = () => w.ok("GET", `/admin/shops/${shop.tenantId}`, { token: w.admin });
const open = async () => (await w.ok("GET", `/public/shops/${shop.slug}`)).open as boolean;
const edit = (changes: Record<string, unknown>, token = w.admin) =>
  w.call("POST", `/admin/shops/${shop.tenantId}`, {
    token,
    body: { name: "Campus Corner", ownerName: "Bilal Ahmed", email: "bilal@printly.test", phone: "03119876543", city: "Multan", address: "Gate 2", planId: "growth", billingCycle: "monthly", ...changes },
  });

test("the detail view shows the shop, its owner, printers and invoices", async () => {
  const d = await details();
  assert.equal(d.approval, "approved");
  assert.equal(d.people[0].role, "owner");
  assert.equal(d.printers.length, 1);
  assert.equal(d.computers[0].online, true);
  assert.equal(d.invoices[0].status, "paid");
  assert.ok(d.checks.every((c: any) => c.ok));
  assert.ok(!JSON.stringify(d).includes("password"));
});

test("editing changes the details, keeps the QR address and is recorded", async () => {
  assert.equal((await edit({})).status, 200);
  const d = await details();
  assert.equal(d.name, "Campus Corner");
  assert.equal(d.branches[0].city, "Multan");
  assert.equal(d.branches[0].slug, shop.slug);
  assert.equal(d.plan_id, "growth");
  assert.equal(d.people[0].email, "bilal@printly.test");
  // The owner signs in with the new email and the same password.
  await w.ok("POST", "/auth/login", { body: { email: "bilal@printly.test", password: "owner-password", client: "app" } });
  const trail = await w.ok("GET", "/admin/audit", { token: w.admin });
  assert.ok(trail.some((a: any) => a.action === "shop.edited"));
});

test("an unpaid invoice follows a change of plan", async () => {
  const reg = await w.ok("POST", "/auth/signup", {
    headers: { "x-forwarded-for": "10.9.0.1" },
    body: { shopName: "New Shop", ownerName: "Sana", email: "sana@printly.test", password: "owner-password", phone: "03001112233", city: "Lahore", address: "Mall Road", planId: "starter" },
  });
  const plans = await w.ok("GET", "/public/plans");
  const growth = plans.find((p: any) => p.id === "growth");
  await w.ok("POST", `/admin/shops/${reg.tenantId}`, {
    token: w.admin,
    body: { name: "New Shop", ownerName: "Sana", email: "sana@printly.test", phone: "03001112233", city: "Lahore", address: "Mall Road", planId: "growth", billingCycle: "yearly" },
  });
  const d = await w.ok("GET", `/admin/shops/${reg.tenantId}`, { token: w.admin });
  assert.equal(d.invoices[0].status, "due");
  assert.equal(Number(d.invoices[0].amount_paisa), Number(growth.yearly_paisa));
});

test("bad details are refused and nothing changes", async () => {
  assert.equal((await edit({ name: "" })).status, 400);
  assert.equal((await edit({ phone: "123" })).status, 400);
  assert.equal((await edit({ planId: "free-forever" })).status, 400);
  assert.equal((await edit({ email: "owner2@printly.test" })).status, 409);
  assert.equal((await details()).name, "Campus Corner");
});

test("a shop owner can't open or edit shops", async () => {
  assert.equal((await w.call("GET", `/admin/shops/${other.tenantId}`, { token: shop.owner })).status, 403);
  assert.equal((await edit({}, other.owner)).status, 403);
});

test("suspending closes the shop to customers, reactivating opens it again", async () => {
  const decide = (decision: string, note = "") => w.call("POST", `/admin/shops/${shop.tenantId}/decision`, { token: w.admin, body: { decision, note } });
  assert.equal(await open(), true);
  assert.equal((await decide("suspended")).status, 400, "a reason is needed");
  assert.equal((await decide("suspended", "Unpaid")).status, 200);
  assert.equal(await open(), false);
  assert.equal((await details()).approval_note, "Unpaid");
  assert.equal((await decide("approved")).status, 200);
  assert.equal(await open(), true);
});

test("Super Admin switches a shop's scan and PDF tools off and on", async () => {
  const set = (off: unknown, token = w.admin) => w.call("POST", `/admin/shops/${shop.tenantId}/tools`, { token, body: { off } });
  const seen = async () => (await w.ok("GET", "/shop/overview", { token: shop.owner })).tenant.tools_off;
  assert.deepEqual(await seen(), []);
  // Made-up names are dropped.
  assert.equal((await set(["merge", "ocr", "rm -rf"])).status, 200);
  assert.deepEqual(await seen(), ["merge", "ocr"]);
  assert.deepEqual((await details()).tools_off, ["merge", "ocr"]);
  assert.equal((await set("all")).status, 400);
  assert.equal((await set([], shop.owner)).status, 403);
  assert.equal((await set([], other.owner)).status, 403);
  assert.equal((await set([])).status, 200);
  assert.deepEqual(await seen(), []);
});

test("staff can make a connection code that connects a computer to that shop only", async () => {
  const made = await w.ok("POST", `/admin/shops/${shop.tenantId}/pairing-code`, { token: w.admin, body: {} });
  const paired = await w.ok("POST", "/agent/pair", { body: { code: made.code, name: "COUNTER-PC" } });
  assert.ok(paired.token);
  assert.ok((await details()).computers.some((c: any) => c.name === "COUNTER-PC"));
  const theirs = await w.ok("GET", `/admin/shops/${other.tenantId}`, { token: w.admin });
  assert.ok(!theirs.computers.some((c: any) => c.name === "COUNTER-PC"));
  assert.equal((await w.call("POST", `/admin/shops/${shop.tenantId}/pairing-code`, { body: {} })).status, 401);
});
