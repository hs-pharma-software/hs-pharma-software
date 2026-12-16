import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { liveShop, world } from "./helpers.ts";
import type { World } from "./helpers.ts";

let w: World;
before(async () => (w = await world()));
after(() => w.db.close());

const job = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), device: "Ali's phone", bytes: 120_000, copies: 2, colour: false, duplex: "none", pay: "cash", state: "printed", cash: 80, at: Date.now(), ...over });

test("offline prints reach the shop's records once, and the shop sees totals but never a file name", async () => {
  const shop = await liveShop(w);
  const a = job(), b = job({ state: "sent", cash: 20 });
  const first = await w.ok("POST", "/agent/offline-jobs", { token: shop.agent, body: { jobs: [{ ...a, fileName: "secret-cnic.pdf" }, b] } });
  assert.deepEqual(first.accepted.sort(), [a.id, b.id].sort());
  // Reporting again (a lost reply) changes nothing, apart from bringing a job up to date.
  await w.ok("POST", "/agent/offline-jobs", { token: shop.agent, body: { jobs: [a, { ...b, state: "printed" }] } });
  const seen = await w.ok("GET", "/shop/offline-jobs", { token: shop.owner });
  assert.equal(seen.jobs.length, 2);
  assert.deepEqual(seen.last30, { printed: 2, cashPaisa: 10_000 });
  assert.equal(JSON.stringify(seen).includes("secret-cnic"), false);
});

test("junk is dropped, the batch is capped, and another shop can't see or change these jobs", async () => {
  const mine = await liveShop(w), other = await liveShop(w);
  const good = job();
  const res = await w.ok("POST", "/agent/offline-jobs", { token: mine.agent, body: { jobs: [good, { id: "nope", state: "printed", at: Date.now() }, { id: randomUUID(), state: "weird", at: Date.now() }, { id: randomUUID(), state: "printed", at: "x" }, null] } });
  assert.deepEqual(res.accepted, [good.id]);
  // Someone else claiming the same job number does not take it over.
  await w.ok("POST", "/agent/offline-jobs", { token: other.agent, body: { jobs: [{ ...good, state: "cancelled", cash: 999 }] } });
  const mineNow = await w.ok("GET", "/shop/offline-jobs", { token: mine.owner });
  assert.equal(mineNow.jobs[0].state, "printed");
  assert.equal((await w.ok("GET", "/shop/offline-jobs", { token: other.owner })).jobs.length, 0);
  assert.equal((await w.call("POST", "/agent/offline-jobs", { token: "wrong", body: { jobs: [good] } })).status, 401);
  assert.equal((await w.call("GET", "/shop/offline-jobs", {})).status, 401);
  const many = Array.from({ length: 130 }, () => job());
  assert.equal((await w.ok("POST", "/agent/offline-jobs", { token: mine.agent, body: { jobs: many } })).accepted.length, 100);
});
