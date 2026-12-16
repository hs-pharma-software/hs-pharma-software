/** Times of a lab's work: how long something has waited, and the turnaround
 * report's figures. Stamps are local "YYYY-MM-DD HH:MM". No imports. */

/** A local stamp as a moment, or null when it is not one. */
export function stampTime(s: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s ?? "");
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : null;
}

/** Whole minutes from one stamp to another; null when either is missing or they are out of order. */
export function minutesBetween(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = stampTime(from), b = stampTime(to);
  return a === null || b === null || b < a ? null : Math.round((b - a) / 60_000);
}

/** "45 min", "3 h 5 min", "2 d 4 h". */
export function duration(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes)) return "—";
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return `${d} d${h ? ` ${h} h` : ""}`;
}

export const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const average = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

export interface ReleasedTest { name: string; ordered_at: string | null; collected_at: string | null; verified_at: string | null }
export interface TurnaroundRow {
  name: string;
  released: number;
  /** Registration to release, in minutes. */
  median: number | null;
  average: number | null;
  longest: number | null;
  /** The two parts of it (medians): registration to sample, sample to release. */
  toSample: number | null;
  toRelease: number | null;
}

function figures(name: string, tests: ReleasedTest[]): TurnaroundRow {
  const part = (from: "ordered_at" | "collected_at", to: "collected_at" | "verified_at") =>
    tests.map((t) => minutesBetween(t[from], t[to])).filter((v): v is number => v !== null);
  const total = part("ordered_at", "verified_at");
  return {
    name, released: tests.length, median: median(total), average: average(total), longest: total.length ? Math.max(...total) : null,
    toSample: median(part("ordered_at", "collected_at")), toRelease: median(part("collected_at", "verified_at")),
  };
}

/** Each test's turnaround (slowest first), and all tests together. */
export function turnaround(tests: ReleasedTest[]): { rows: TurnaroundRow[]; all: TurnaroundRow } {
  const by = new Map<string, ReleasedTest[]>();
  for (const t of tests) { const l = by.get(t.name); if (l) l.push(t); else by.set(t.name, [t]); }
  const rows = [...by].map(([name, l]) => figures(name, l)).sort((a, b) => (b.median ?? -1) - (a.median ?? -1) || a.name.localeCompare(b.name));
  return { rows, all: figures("All tests", tests) };
}
