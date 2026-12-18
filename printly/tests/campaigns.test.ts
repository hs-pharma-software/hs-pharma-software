// Premium campaigns: invite friends or bring customers, reach the target in the month, get premium.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { liveShop, world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { countWithCarry } from "../src/server/campaigns.ts";

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
before(async () => {
  w = await world();
  shop = await liveShop(w);
});
after(() => w.db.close());

let n = 0;
const signup = (inviteCode?: string) => {
  n++;
  return w.ok("POST", "/customer/signup", { headers: { "x-forwarded-for": `10.8.0.${n}` }, body: { name: `Friend ${n}`, phone: `0310000${String(1000 + n)}`, password: "secret1", inviteCode } });
};
const me = async (token: string) => w.ok("GET", "/customer/me", { headers: { "x-customer-token": token } });

test("with no campaign running nobody is premium and there is no progress line", async () => {
  const a = await signup();
  const m = await me(a.token);
  assert.equal(m.premium, false);
  assert.equal(m.campaign, null);
});

const LEVELS = { customerLevels: [{ at: 2, unlock: ["no_logo"] }, { at: 3, unlock: ["gold", "merge"] }], shopLevels: [{ at: 2, unlock: ["no_logo", "gold"] }] };

test("each level a customer reaches unlocks what Super Admin chose for it", async () => {
  await w.ok("POST", "/admin/campaigns", { token: w.admin, body: { name: "Invite friends", ...LEVELS, countWhen: "signup" } });
  const a = await signup();
  const code = (await me(a.token)).userId as string;
  assert.equal((await me(a.token)).campaign.done, 0);
  await signup(code);
  const near = await me(a.token);
  assert.equal(near.premium, false);
  assert.match(near.campaign.line, /Only 1 more friend for level 1/);
  await signup(code);
  const one = await me(a.token);
  assert.equal(one.premium, true, "level 1 removes the logo");
  assert.equal(one.crown, false, "but the crown is for level 2");
  assert.deepEqual(one.unlocked, ["no_logo"]);
  await signup(code);
  const two = await me(a.token);
  assert.equal(two.crown, true);
  assert.deepEqual(two.unlocked.sort(), ["gold", "merge", "no_logo"]);
  assert.equal(two.campaign.next, null);
  assert.match(two.campaign.line, /Top level reached/);
});

test("friends above the top level count for next month, until the campaign ends", () => {
  const start = new Date("2027-01-10T00:00:00Z");
  // 14 in January with a top level of 10 leaves 4 over; 3 more in February make 7; March starts with 0 left over.
  const counts = new Map([["2027-01", 14], ["2027-02", 3]]);
  assert.deepEqual(countWithCarry(counts, start, new Date("2027-01-20T00:00:00Z"), 10), { done: 14, carried: 0 });
  assert.deepEqual(countWithCarry(counts, start, new Date("2027-02-05T00:00:00Z"), 10), { done: 7, carried: 4 });
  assert.deepEqual(countWithCarry(counts, start, new Date("2027-03-05T00:00:00Z"), 10), { done: 0, carried: 0 });
  // 35 in January: 25 left over for February, 15 left over for March.
  assert.deepEqual(countWithCarry(new Map([["2027-01", 35]]), start, new Date("2027-03-01T00:00:00Z"), 10), { done: 15, carried: 15 });
});

test("a friend counts only after their first paid print when Super Admin says so", async () => {
  const { campaigns } = await w.ok("GET", "/admin/campaigns", { token: w.admin });
  const edit = (countWhen: string) => w.ok("POST", `/admin/campaigns/${campaigns[0].id}`, { token: w.admin, body: { name: "Invite friends", ...LEVELS, countWhen } });
  await edit("first_print");
  const a = await signup();
  await signup((await me(a.token)).userId);
  assert.equal((await me(a.token)).campaign.done, 0, "signing up is not enough now");
  await edit("signup");
  assert.equal((await me(a.token)).campaign.done, 1);
});

test("a campaign past its end date gives nothing", async () => {
  const { campaigns } = await w.ok("GET", "/admin/campaigns", { token: w.admin });
  await w.ok("POST", `/admin/campaigns/${campaigns[0].id}`, { token: w.admin, body: { name: "Invite friends", ...LEVELS, endsAt: "2020-01-01" } });
  const a = await signup();
  assert.equal((await me(a.token)).campaign, null);
  await w.ok("POST", `/admin/campaigns/${campaigns[0].id}`, { token: w.admin, body: { name: "Invite friends", ...LEVELS } });
});

test("levels must rise and use real unlocks", async () => {
  const bad = (body: object) => w.call("POST", "/admin/campaigns", { token: w.admin, body: { name: "X", ...LEVELS, ...body } });
  assert.equal((await bad({ customerLevels: [{ at: 5, unlock: [] }, { at: 5, unlock: [] }] })).status, 400);
  assert.equal((await bad({ customerLevels: [{ at: 5, unlock: ["nonsense"] }] })).status, 400);
  assert.equal((await bad({ shopLevels: [{ at: 5, unlock: ["merge"] }] })).status, 400, "shops cannot be given phone PDF tools");
});

test("a shop gets premium when customers sign up with its shop code, or when Super Admin marks it", async () => {
  const o = await w.ok("GET", "/shop/overview", { token: shop.owner });
  assert.match(o.shopCode, /^SH-/);
  assert.equal(o.premium, false);
  assert.equal(o.campaign.next, 2);
  await signup(o.shopCode);
  assert.equal((await w.ok("GET", "/shop/overview", { token: shop.owner })).campaign.done, 1);
  await signup(o.shopCode);
  const done = await w.ok("GET", "/shop/overview", { token: shop.owner });
  assert.equal(done.premium, true);
  const bad = await w.call("POST", "/customer/signup", { headers: { "x-forwarded-for": "10.8.9.9" }, body: { name: "X", phone: "03109990000", password: "secret1", inviteCode: "SH-NOPE9" } });
  assert.equal(bad.status, 400);
});

test("Super Admin can mark a shop premium without a task, and only operations staff can", async () => {
  const other = await liveShop(w);
  assert.equal((await w.ok("GET", "/shop/overview", { token: other.owner })).premium, false);
  assert.equal((await w.call("POST", `/admin/shops/${other.tenantId}/premium`, { token: other.owner, body: { premium: true } })).status >= 400, true);
  await w.ok("POST", `/admin/shops/${other.tenantId}/premium`, { token: w.admin, body: { premium: true } });
  assert.equal((await w.ok("GET", "/shop/overview", { token: other.owner })).premium, true);
  assert.equal((await w.ok("GET", "/agent/settings", { token: other.agent })).premium, true);
  await w.ok("POST", `/admin/shops/${other.tenantId}/premium`, { token: w.admin, body: { premium: false } });
  assert.equal((await w.ok("GET", "/shop/overview", { token: other.owner })).premium, false);
});
