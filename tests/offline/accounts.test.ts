/** Several logins on one computer: each has its own PIN, saved session and server cookies. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PIN_LOCKOUT_MS, PIN_MAX_ATTEMPTS, checkPin, clearPin, hasPin, jarKey, migrateLegacyPin, readJar, savedAccounts, sessionKey, setPin, takeSetCookies, writeJar, type Secrets } from "../../desktop/src/core/accounts.ts";

function store(): Secrets & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all,
    get: (k) => all.get(k) ?? null,
    set: (k, v) => void all.set(k, v),
    del: (k) => void all.delete(k),
    list: (prefix) => [...all.keys()].filter((k) => k.startsWith(prefix)),
  };
}
const save = (s: Secrets, id: string, o: { username: string; name?: string; role: string; platformRole?: string | null; business?: string }) =>
  s.set(sessionKey(id), JSON.stringify({ username: o.username, session: { user: { id, username: o.username, displayName: o.name ?? null, role: o.role, platformRole: o.platformRole ?? null }, tenant: o.business ? { name: o.business } : null } }));

test("each login has its own PIN: one never opens another's account", () => {
  const s = store();
  setPin(s, "pharmacy-owner", "1234");
  setPin(s, "admin", "9876");
  checkPin(s, "pharmacy-owner", "1234");
  checkPin(s, "admin", "9876");
  assert.throws(() => checkPin(s, "admin", "1234"), /Incorrect PIN/, "the pharmacy's PIN does not open the Super Admin");
  assert.throws(() => checkPin(s, "pharmacy-owner", "9876"), /Incorrect PIN/);
  assert.throws(() => checkPin(s, "someone-else", "1234"), /Incorrect PIN/, "a login without a PIN cannot be opened with one");
  assert.equal(hasPin(s, "admin"), true);
  clearPin(s, "admin");
  assert.equal(hasPin(s, "admin"), false);
  assert.equal(hasPin(s, "pharmacy-owner"), true, "removing one PIN leaves the other");
  assert.throws(() => setPin(s, "admin", "12"), /4-digit/);
  assert.throws(() => setPin(s, "admin", "12ab"), /4-digit/);
});

test("too many wrong PINs lock only that login, for a while", () => {
  const s = store();
  setPin(s, "a", "1111");
  setPin(s, "b", "2222");
  const t0 = Date.parse("2026-12-02T10:00:00Z");
  for (let i = 1; i < PIN_MAX_ATTEMPTS; i++) assert.throws(() => checkPin(s, "a", "0000", t0), /Incorrect PIN/);
  assert.throws(() => checkPin(s, "a", "0000", t0), /Try again in 5 minutes/);
  assert.throws(() => checkPin(s, "a", "1111", t0 + 60_000), /Try again in 4 minutes/, "even the right PIN waits");
  checkPin(s, "b", "2222", t0 + 60_000);
  checkPin(s, "a", "1111", t0 + PIN_LOCKOUT_MS + 1);
  // The count starts again after the wait and after a right PIN.
  assert.throws(() => checkPin(s, "a", "0000", t0 + PIN_LOCKOUT_MS + 2), /Incorrect PIN/);
});

test("the one PIN of earlier versions becomes that login's own PIN", () => {
  const s = store();
  assert.equal(migrateLegacyPin(s), false);
  s.set("app-pin-user", "u1");
  setPin(s, "tmp", "4321");
  s.set("app-pin-hash", s.get("pin-hash-tmp")!);
  s.set("app-pin-attempts", "{}");
  assert.equal(migrateLegacyPin(s), true);
  checkPin(s, "u1", "4321");
  assert.equal(s.get("app-pin-user"), null);
  assert.equal(s.get("app-pin-hash"), null);
  assert.equal(migrateLegacyPin(s), false);
});

test("the logins saved on a computer are listed with their role, business and PIN", () => {
  const s = store();
  save(s, "adm", { username: "admin", name: "MAVIN Admin", role: "super_admin" });
  save(s, "own", { username: "pharmacy", name: "Hadayat Ullah", role: "owner", business: "Pharmacy" });
  save(s, "stf", { username: "ali", role: "staff", business: "Pharmacy" });
  s.set(sessionKey("bad"), "not json");
  setPin(s, "own", "5555");
  const list = savedAccounts(s);
  assert.deepEqual(list.map((a) => [a.name, a.role, a.business, a.hasPin]), [
    ["ali", "Staff", "Pharmacy", false],
    ["Hadayat Ullah", "Owner", "Pharmacy", true],
    ["MAVIN Admin", "Super Admin", null, false],
  ]);
});

test("each login's server cookies are kept apart and follow Set-Cookie", () => {
  const s = store();
  const a = new Map<string, string>(), b = new Map<string, string>();
  assert.equal(takeSetCookies(a, ["hs_session=AAA; Path=/; HttpOnly; Max-Age=3600"]), true);
  assert.equal(takeSetCookies(b, ["hs_session=BBB; Path=/; HttpOnly"]), true);
  writeJar(s, "adm", a);
  writeJar(s, "own", b);
  assert.equal(readJar(s, "adm").get("hs_session"), "AAA");
  assert.equal(readJar(s, "own").get("hs_session"), "BBB");
  assert.notEqual(jarKey("adm"), jarKey("own"));
  // A renewal changes it; the same again does not; an ended session leaves.
  assert.equal(takeSetCookies(a, ["hs_session=AAA2; Path=/"]), true);
  assert.equal(takeSetCookies(a, ["hs_session=AAA2; Path=/"]), false);
  assert.equal(takeSetCookies(a, ["hs_session=; Path=/; Max-Age=0"]), true);
  assert.equal(a.size, 0);
  assert.equal(takeSetCookies(b, ["hs_session=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT"]), true);
  assert.equal(b.size, 0);
  assert.equal(readJar(s, "nobody").size, 0);
  s.set(jarKey("broken"), "{{");
  assert.equal(readJar(s, "broken").size, 0);
});
