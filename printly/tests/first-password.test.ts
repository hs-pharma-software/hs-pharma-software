import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { hashPassword } from "../src/server/util.ts";
import { randomUUID } from "node:crypto";

let w: World;
before(async () => {
  w = await world();
  await w.db.query("INSERT INTO users (id, email, name, password_hash, platform_role, must_change_password) VALUES ($1,'printley','Super Admin',$2,'admin',true)", [randomUUID(), await hashPassword("one-time-pass")]);
});
after(() => w.db.close());

const signIn = (password: string) => w.call("POST", "/auth/login", { body: { email: "PrintLey", password, client: "app" } });

test("a one-time password opens nothing until the person sets their own", async () => {
  const first = await signIn("one-time-pass");
  assert.equal(first.status, 200);
  assert.equal(first.data.me.mustChangePassword, true);
  const token = first.data.token as string;

  const blocked = await w.call("GET", "/admin/shops", { token });
  assert.deepEqual([blocked.status, blocked.data.code], [403, "must_change_password"]);
  const change = (current: string, password: string) => w.call("POST", "/auth/password", { token, body: { current, password } });
  assert.equal((await change("wrong-password", "my-own-password")).status, 400);
  assert.equal((await change("one-time-pass", "one-time-pass")).status, 400, "must be different");
  assert.equal((await change("one-time-pass", "short")).status, 400);
  assert.equal((await change("one-time-pass", "my-own-password")).status, 200);

  assert.equal((await w.call("GET", "/admin/shops", { token })).status, 200);
  assert.equal((await signIn("one-time-pass")).status, 401, "the one-time password is finished");
  const again = await signIn("my-own-password");
  assert.equal(again.data.me.mustChangePassword, false);
});
