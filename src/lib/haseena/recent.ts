/** Recent and pinned searches, kept on this device for each login. */
import type { Hit } from "./search";
import type { Command } from "./commands";

export type Saved = { key: string } & ({ type: "hit"; hit: Hit } | { type: "command"; command: Command });
export interface Memory { recent: Saved[]; pinned: Saved[] }

const MAX_RECENT = 6;
const MAX_PINNED = 10;
const EMPTY: Memory = { recent: [], pinned: [] };
const keyOf = (owner: string) => `mavin-search:${owner}`;

export function readMemory(owner: string): Memory {
  try {
    const m = JSON.parse(window.localStorage.getItem(keyOf(owner)) ?? "null") as Partial<Memory> | null;
    return { recent: Array.isArray(m?.recent) ? m.recent : [], pinned: Array.isArray(m?.pinned) ? m.pinned : [] };
  } catch {
    return EMPTY;
  }
}

function write(owner: string, m: Memory): Memory {
  try { window.localStorage.setItem(keyOf(owner), JSON.stringify(m)); } catch { /* storage off */ }
  return m;
}

/** Prices and stock change: a remembered result keeps its name, not its figures. */
const bare = (s: Saved): Saved => (s.type === "hit" ? { ...s, hit: { ...s.hit, value: undefined, note: undefined, tone: undefined } } : s);

export function remember(owner: string, item: Saved): Memory {
  const m = readMemory(owner);
  if (m.pinned.some((x) => x.key === item.key)) return m;
  return write(owner, { ...m, recent: [bare(item), ...m.recent.filter((x) => x.key !== item.key)].slice(0, MAX_RECENT) });
}

export function togglePin(owner: string, item: Saved): Memory {
  const m = readMemory(owner);
  const pinned = m.pinned.some((x) => x.key === item.key);
  return write(owner, {
    recent: pinned ? [bare(item), ...m.recent].slice(0, MAX_RECENT) : m.recent.filter((x) => x.key !== item.key),
    pinned: pinned ? m.pinned.filter((x) => x.key !== item.key) : [...m.pinned, bare(item)].slice(-MAX_PINNED),
  });
}
