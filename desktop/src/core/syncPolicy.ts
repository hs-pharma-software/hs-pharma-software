/** When MAVIN Offline talks to MAVIN.pk: only when there is something to do.
 * - Something saved here is waiting: sent at once, and again until it arrives.
 * - The connection comes back, or the app starts.
 * - Something saved online from this computer: the offline stock catches up.
 * - Screens in use: the local copy is brought up to date when they read it.
 * - The shared catalogue (products, pack sizes, units): every 3 hours, and on
 *   "Sync now". The business's own records stay current meanwhile.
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

/** Whether the copy that caught up from `caughtUpFrom` may still answer a screen. */
export const copyFresh = (caughtUpFrom: number, now: number) => now - caughtUpFrom <= COPY_FRESH_MS;

/** Whether a complete copy answers a read now. Never while something saved on
 * this computer is not in it yet. The catalogue is answered even when the copy
 * is waiting to be refreshed (at start, or after a pause); stock, money and
 * everything else only from a copy refreshed recently. */
export function answerFromCopy(s: { savedNotYetCopied: boolean; catalogueOnly: boolean; caughtUpFrom: number; now: number }): boolean {
  return !s.savedNotYetCopied && (s.catalogueOnly || copyFresh(s.caughtUpFrom, s.now));
}
