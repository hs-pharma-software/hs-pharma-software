/** Several logins on one computer (for example a pharmacy owner and the Super
 * Admin). Each login keeps, on this computer only and protected by Windows:
 *  - its saved page session (so it opens without the internet),
 *  - its own server session cookies (so its copy can be kept up to date while
 *    another login is the one in use),
 *  - its own 4-digit PIN (never shared with another login).
 * No Electron here: the secret store is passed in, so it is tested on its own. */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export interface Secrets {
  get(name: string): string | null;
  set(name: string, value: string): void;
  del(name: string): void;
  /** Names (without the file ending) that start with `prefix`. */
  list(prefix: string): string[];
}

export const safeId = (id: string) => id.replace(/[^\w-]/g, "_");
/** The page's session of a login that signed in online here (also used to sign in without internet). */
export const sessionKey = (userId: string) => `session-${safeId(userId)}`;
export const jarKey = (userId: string) => `web-cookies-${safeId(userId)}`;
const pinKey = (userId: string) => `pin-hash-${safeId(userId)}`;
const triesKey = (userId: string) => `pin-tries-${safeId(userId)}`;

export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCKOUT_MS = 5 * 60_000;

// ── PIN, one per login ────────────────────────────────────────────────────

function pinHash(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export const hasPin = (s: Secrets, userId: string | null | undefined): boolean => Boolean(userId && s.get(pinKey(userId)));

export function setPin(s: Secrets, userId: string, pin: string) {
  if (!userId) throw new Error("No signed-in user to save the PIN for.");
  if (!/^\d{4}$/.test(pin)) throw new Error("Enter a 4-digit PIN.");
  s.set(pinKey(userId), pinHash(pin));
  s.del(triesKey(userId));
}

export function clearPin(s: Secrets, userId: string) {
  s.del(pinKey(userId));
  s.del(triesKey(userId));
}

function tries(s: Secrets, userId: string): { failures: number; lockedUntil: number } {
  try {
    const t = JSON.parse(s.get(triesKey(userId)) ?? "null") as { failures?: unknown; lockedUntil?: unknown } | null;
    return {
      failures: Number.isInteger(t?.failures) && Number(t?.failures) >= 0 ? Number(t?.failures) : 0,
      lockedUntil: Number.isFinite(t?.lockedUntil) && Number(t?.lockedUntil) > 0 ? Number(t?.lockedUntil) : 0,
    };
  } catch {
    return { failures: 0, lockedUntil: 0 };
  }
}

/** Checks this login's PIN; throws when it is wrong or the login is locked for a while after too many wrong tries. */
export function checkPin(s: Secrets, userId: string, pin: string, now = Date.now()) {
  const t = tries(s, userId);
  if (t.lockedUntil > now) {
    const minutes = Math.ceil((t.lockedUntil - now) / 60_000);
    throw new Error(`Too many incorrect PIN attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`);
  }
  if (t.lockedUntil) s.del(triesKey(userId));
  const stored = s.get(pinKey(userId));
  const [, salt, hash] = (stored ?? "").split("$");
  let ok = false;
  if (/^\d{4}$/.test(pin) && salt && hash) {
    const want = Buffer.from(hash, "base64");
    const got = scryptSync(pin, Buffer.from(salt, "base64"), 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    ok = want.length === got.length && timingSafeEqual(want, got);
  }
  if (ok) { s.del(triesKey(userId)); return; }
  const failures = (t.lockedUntil ? 0 : t.failures) + 1;
  const lockedUntil = failures >= PIN_MAX_ATTEMPTS ? now + PIN_LOCKOUT_MS : 0;
  s.set(triesKey(userId), JSON.stringify({ failures, lockedUntil }));
  throw new Error(lockedUntil ? "Too many incorrect PIN attempts. Try again in 5 minutes." : "Incorrect PIN.");
}

/** Earlier versions kept one PIN for one login: it becomes that login's own PIN. */
export function migrateLegacyPin(s: Secrets): boolean {
  const user = s.get("app-pin-user"), hash = s.get("app-pin-hash");
  if (!user || !hash) return false;
  if (!s.get(pinKey(user))) s.set(pinKey(user), hash);
  for (const k of ["app-pin-user", "app-pin-hash", "app-pin-attempts"]) s.del(k);
  return true;
}

// ── Saved logins ──────────────────────────────────────────────────────────

export interface Account {
  id: string;
  username: string;
  name: string;
  role: string;
  business: string | null;
  hasPin: boolean;
}

/** The logins that signed in online on this computer. */
export function savedAccounts(s: Secrets): Account[] {
  const out: Account[] = [];
  for (const key of s.list("session-")) {
    try {
      const saved = JSON.parse(s.get(key) ?? "null") as { username?: string; session?: { user?: { id?: string; username?: string; displayName?: string | null; role?: string; platformRole?: string | null }; tenant?: { name?: string } | null } } | null;
      const u = saved?.session?.user;
      if (!u?.id || typeof u.id !== "string") continue;
      const role = u.role === "super_admin" && !u.platformRole ? "Super Admin" : u.platformRole === "distributor" ? "Sub Super" : u.role === "owner" ? "Owner" : "Staff";
      out.push({
        id: u.id, username: String(u.username ?? saved?.username ?? ""), name: String(u.displayName || u.username || saved?.username || u.id), role,
        business: saved?.session?.tenant?.name ?? null, hasPin: hasPin(s, u.id),
      });
    } catch { /* unreadable: not listed */ }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ── Each login's own server session cookies ───────────────────────────────

export type Jar = Map<string, string>;

export function readJar(s: Secrets, userId: string): Jar {
  try {
    const o = JSON.parse(s.get(jarKey(userId)) || "{}") as Record<string, unknown>;
    return new Map(Object.entries(o).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return new Map();
  }
}

export function writeJar(s: Secrets, userId: string, jar: Jar) {
  s.set(jarKey(userId), JSON.stringify(Object.fromEntries(jar)));
}

export const cookieHeader = (jar: Jar) => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

/** Takes the cookies a response sets into the jar (an ended one leaves it). True when the jar changed. */
export function takeSetCookies(jar: Jar, setCookies: string[], now = Date.now()): boolean {
  let changed = false;
  for (const c of setCookies) {
    const [pair, ...attrs] = c.split(";");
    const i = pair.indexOf("=");
    if (i < 1) continue;
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    const gone = !value || attrs.some((a) => /^\s*max-age\s*=\s*0\s*$/i.test(a) || (/^\s*expires=/i.test(a) && Date.parse(a.split("=")[1]) < now));
    if (gone) { if (jar.delete(name)) changed = true; } else if (jar.get(name) !== value) { jar.set(name, value); changed = true; }
  }
  return changed;
}
