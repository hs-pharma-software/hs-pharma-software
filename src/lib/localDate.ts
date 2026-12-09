import { serverHere } from "./serverHere";

const pad = (n: number) => String(n).padStart(2, "0");
/** On the server the business's clock, not the server's (UTC); elsewhere the computer's own. */
const clock = (d: Date) => serverHere()?.wall(d) ?? d;

/** Today's date on this computer's clock, "YYYY-MM-DD". `toISOString()` gives the
 * UTC date instead, which is yesterday for the first hours after midnight in
 * Pakistan (UTC+5), so appointments and episodes landed on the wrong day. */
export function localDate(d: Date = new Date()): string {
  return ymd(clock(d));
}
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Local date and time, "YYYY-MM-DD HH:MM". */
export function localDateTime(d: Date = new Date()): string {
  d = clock(d);
  return `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The first moment of a local day and of the next one, as UTC ISO text: for
 * finding a day's records among those stamped in UTC (created_at). */
export function localDayUtcRange(date: string): [string, string] {
  const [y, m, d] = date.split("-").map(Number);
  // The day starts where the business clock (not the computer's own) says midnight is.
  const at = (day: number) => { const t = new Date(y, m - 1, day); return new Date(t.getTime() - (clock(t).getTime() - t.getTime())).toISOString(); };
  return [at(d), at(d + 1)];
}

/** A UTC stamp (created_at) on this computer's clock, "YYYY-MM-DD HH:MM". */
export function localStamp(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : localDateTime(d);
}
