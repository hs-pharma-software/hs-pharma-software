/** A figure that takes reading the whole shared catalogue and changes rarely:
 * kept on this computer for some hours instead of being worked out on every
 * visit (the online database is billed for each row it reads). Where there is
 * no browser storage it is simply worked out each time. */
const PREFIX = "mavin.cached.";

export async function cachedForHours<T>(key: string, hours: number, load: () => Promise<T>, now: number = Date.now()): Promise<T> {
  const store = typeof localStorage === "undefined" ? null : localStorage;
  try {
    const saved = JSON.parse(store?.getItem(PREFIX + key) ?? "null") as { at: number; value: T } | null;
    if (saved && now >= saved.at && now - saved.at < hours * 3_600_000) return saved.value;
  } catch { /* unreadable: worked out again */ }
  const value = await load();
  try { store?.setItem(PREFIX + key, JSON.stringify({ at: now, value })); } catch { /* storage full or off: worked out next time too */ }
  return value;
}
