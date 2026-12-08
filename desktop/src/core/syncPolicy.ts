/** When MAVIN Offline talks to MAVIN.pk: only when there is something to do.
 * - Something saved here is waiting: sent at once, and again until it arrives.
 * - The connection comes back, or the app starts.
 * - Something saved online from this computer: the offline stock catches up.
 * - Screens in use: the local copy is brought up to date when they read it.
 * - The shared catalogue (products, pack sizes, units): every 3 hours, and on
 *   "Sync now". The business's own records stay current meanwhile.
 * - The offline billing lists (this computer's device): every 3 hours too,
 *   whoever is signed in, so they never fall days behind.
 * - Back at the window after a while.
 * - "Sync now".
 * A computer left alone with nothing waiting asks nothing, except to renew its
 * offline selling allowance before it ends. */

/** The shared catalogue is asked for this often. */
export const CATALOGUE_SYNC_MS = 3 * 3_600_000;
export function catalogueDue(lastAt: string | null | undefined, now: number): boolean {
  const last = lastAt ? Date.parse(lastAt) : NaN;
  return !Number.isFinite(last) || now - last >= CATALOGUE_SYNC_MS;
}
/** How long a screen waits for the copy to catch up before MAVIN.pk answers it instead. */
export const CATCH_UP_WAIT_MS = 4_000;
/** A copy older than this does not answer an online screen: MAVIN.pk does, while the copy is brought up to date. */
export const COPY_FRESH_MS = 2 * 60_000;
/** Back at the window after this long: changes made elsewhere are fetched, so they are here if the internet drops. */
export const REFRESH_AFTER_AWAY_MS = 10 * 60_000;
/** After saves made online from here, the offline stock and prices catch up this long after the last one. */
export const AFTER_SAVE_MS = 60_000;
/** While the app is being used, the copy is brought up to date this often (one
 * small question to MAVIN.pk when nothing changed). Never while the computer is
 * left alone. Set "syncIntervalSeconds" in the app's settings file to change it. */
export const IN_USE_SYNC_MS = 90_000;
export const MIN_SYNC_MS = 30_000;
/** No key or mouse for this long: the computer is left alone. */
export const IDLE_AFTER_S = 300;
export function syncInterval(seconds: unknown): number {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? Math.max(MIN_SYNC_MS, Math.min(3_600_000, n * 1000)) : IN_USE_SYNC_MS;
}
export function dueWhileInUse(s: { focused: boolean; idleSeconds: number; lastRunAt: number; now: number; everyMs: number }): boolean {
  return s.focused && s.idleSeconds < IDLE_AFTER_S && s.now - s.lastRunAt >= s.everyMs;
}

/** The offline allowance is renewed when less than this is left of it... */
export const RENEW_ALLOWANCE_MS = 24 * 3_600_000;
/** ...asking at most this often. */
export const RENEW_RETRY_MS = 3_600_000;

/** Whether the regular check has a reason to sync (a failed send waits for its own back-off). */
export function syncNeeded(s: { hasUnsent: boolean; allowanceEndsAt: string | null | undefined; lastSyncAt: number; now: number }): boolean {
  if (s.hasUnsent) return true;
  const ends = s.allowanceEndsAt ? Date.parse(s.allowanceEndsAt) : NaN;
  return Number.isFinite(ends) && ends - s.now < RENEW_ALLOWANCE_MS && s.now - s.lastSyncAt >= RENEW_RETRY_MS;
}

/** The offline billing lists are brought up to date this often by themselves. */
export const SALES_SYNC_MS = CATALOGUE_SYNC_MS;
/** ...trying again no sooner than this after a run that did not succeed. */
export const SALES_SYNC_RETRY_MS = 10 * 60_000;
export function salesSyncDue(s: { lastOkAt: string | null | undefined; lastRunAt: number; now: number }): boolean {
  const ok = s.lastOkAt ? Date.parse(s.lastOkAt) : NaN;
  return (!Number.isFinite(ok) || s.now - ok >= SALES_SYNC_MS) && s.now - s.lastRunAt >= SALES_SYNC_RETRY_MS;
}

/** Whether a save writes the shared catalogue's products, units or categories (a medicine's units or pack size).
 * Such an edit must be in this computer's copy at once: waiting for the next 3-hourly catalogue refresh made the
 * product form show the old units again, and saving it again wrote the old units back over the new ones. */
export function writesCatalogue(path: string, body: string | undefined): boolean {
  if (!path.startsWith("/api/db") || !body) return false;
  try {
    const b = JSON.parse(body) as { statements?: { sql?: unknown }[] };
    return Array.isArray(b.statements) && b.statements.some((s) => typeof s?.sql === "string" && /^\s*(?:UPDATE|INSERT(?:\s+OR\s+\w+)?\s+INTO)\s+["`]?(?:products|uoms|categories|sub_categories)\b/i.test(s.sql));
  } catch {
    return false;
  }
}

/** Whether a copy last brought up to date at `at` is behind: more than the 3 hours it is given, and some slack. */
export function copyBehind(at: string | null | undefined, now: number): boolean {
  const t = at ? Date.parse(at) : NaN;
  return !Number.isFinite(t) || now - t > CATALOGUE_STALE_MS;
}

/** Whether the copy that caught up from `caughtUpFrom` may still answer a screen. */
export const copyFresh = (caughtUpFrom: number, now: number) => now - caughtUpFrom <= COPY_FRESH_MS;

/** A copy whose catalogue is older than this does not answer even catalogue screens. */
export const CATALOGUE_STALE_MS = CATALOGUE_SYNC_MS + 30 * 60_000;

/** A save counts as running this long after its last write: its steps follow one another. */
export const SAVE_RUNNING_MS = 10_000;
/** A look-up for the bill being typed, while another one is being saved: the copy answers at once, although it
 * may not hold that save yet. Waiting for MAVIN.pk stopped the next bill's products from being entered. */
export function entryFromCopy(s: { entry: boolean; savesOnTheWay: number; lastWriteAt: number; caughtUpFrom: number; now: number }): boolean {
  return s.entry && (s.savesOnTheWay > 0 || (s.lastWriteAt > 0 && s.now - s.lastWriteAt < SAVE_RUNNING_MS)) && copyFresh(s.caughtUpFrom, s.now);
}

/** Whether a complete copy answers a read now. Never while something saved on
 * this computer is not in it yet. The catalogue is answered while the copy
 * waits for its next refresh, but not once it is hours behind (a computer
 * switched off, or used by another login); stock, money and everything else
 * only from a copy refreshed recently. */
export function answerFromCopy(s: { savedNotYetCopied: boolean; catalogueOnly: boolean; caughtUpFrom: number; now: number; catalogueAt?: string | null }): boolean {
  const at = s.catalogueAt ? Date.parse(s.catalogueAt) : NaN;
  const recentCatalogue = Number.isFinite(at) && s.now - at <= CATALOGUE_STALE_MS;
  return !s.savedNotYetCopied && ((s.catalogueOnly && recentCatalogue) || copyFresh(s.caughtUpFrom, s.now));
}

/** What the page may ask MAVIN.pk through the app: its API, except the offline
 * device's own address (the app alone calls that). "Offline Tenants" is a
 * different address and is allowed. */
export function pageMayCall(path: string): boolean {
  if (!/^\/api\/[A-Za-z0-9/_\-.?=&%]*$/.test(path)) return false;
  const route = new URL(path, "https://mavin.invalid").pathname;
  return route.startsWith("/api/") && !/^\/api\/offline(\/|$)/.test(route);
}

/** The tables the offline sales copy holds whole: its own reads may come from it when it is the newer one. */
export const SALES_COPY_TABLES = ["products", "categories", "sub_categories", "uoms", "price_list", "product_batches"];
/** Without internet: whether the sales copy (refreshed with every sync) is much newer than the login's copy. */
export function salesCopyNewer(salesAt: string | null | undefined, copyAt: string | null | undefined): boolean {
  const sales = salesAt ? Date.parse(salesAt) : NaN, copy = copyAt ? Date.parse(copyAt) : NaN;
  return Number.isFinite(sales) && (!Number.isFinite(copy) || sales - copy > CATALOGUE_SYNC_MS);
}
