/** What the Android app's general screen understands (mobile/lib/ui/page_screen.dart).
 * A page is described here and drawn natively by the app: summary figures,
 * rows that open other pages, and actions with their forms. */

export type Tone = "good" | "warn" | "bad" | "info" | "muted";

export interface Option { value: string; label: string; detail?: string }

export interface Field {
  key: string;
  label: string;
  type: "text" | "number" | "phone" | "multiline" | "date" | "month" | "time" | "choice" | "multi" | "switch" | "location" | "rows";
  /** For "rows": what each line has; the value is a list of such lines. */
  columns?: Field[];
  value?: unknown;
  required?: boolean;
  options?: Option[];
  help?: string;
}

/** Another page of this kind. */
export interface Link { page: string; params?: Record<string, string> }

export interface Action {
  label: string;
  /** Run on the server (the page's ops). */
  op?: string;
  args?: Record<string, unknown>;
  fields?: Field[];
  /** Asked before running. */
  confirm?: string;
  danger?: boolean;
  /** Or: open another page, a phone number, a web address. */
  open?: Link;
  call?: string;
  url?: string;
  icon?: "add" | "edit" | "delete" | "money" | "check" | "close" | "call" | "map" | "print" | "send" | "people" | "box";
}

export interface Row {
  title: string;
  detail?: string;
  amount?: string;
  pill?: { text: string; tone: Tone };
  open?: Link;
  actions?: Action[];
}

export interface Section {
  title?: string;
  note?: string;
  figures?: { label: string; value: string; strong?: boolean }[];
  rows?: Row[];
  /** Said when there are no rows. */
  empty?: string;
  actions?: Action[];
}

export interface Screen {
  title: string;
  /** A search box; what is typed comes back as params.q. */
  search?: string;
  filters?: Field[];
  actions?: Action[];
  sections: Section[];
  /** Ask again every this many seconds while it is looked at. */
  refresh?: number;
}

export interface Done {
  message?: string;
  open?: Link;
  /** Leave the page (what it showed is gone). */
  back?: boolean;
}

export type Params = Record<string, string>;
export type Values = Record<string, unknown>;

export interface Op<S> {
  /** The table whose new record takes the phone's id, so sending again changes nothing. */
  once?: string;
  /** Not in a transaction: it talks to another service (PRA, FBR). */
  direct?: boolean;
  run(s: S, args: Values, values: Values): Promise<Done | void>;
}

export interface Page<S> {
  /** The website page this belongs to: a login that cannot see it in its menu cannot open it. Several: any one will do. */
  menu: string | string[];
  view(s: S, params: Params): Promise<Screen>;
  ops?: Record<string, Op<S>>;
}

// ── Small helpers the pages share ──

export const rs = (n: number | null | undefined) => `Rs ${(Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
export const num = (v: unknown) => (v === "" || v == null ? 0 : Number(v) || 0);
export const numOrNull = (v: unknown) => (v === "" || v == null ? null : Number(v));
export const str = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
export const strOrNull = (v: unknown) => str(v) || null;
export const dmy = (d: string | null | undefined) => {
  if (!d) return "";
  const x = new Date(`${d.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
export const options = <T extends { id: string; name: string }>(list: T[], none?: string): Option[] =>
  [...(none == null ? [] : [{ value: "", label: none }]), ...list.map((x) => ({ value: x.id, label: x.name }))];
export const pick = (labels: Record<string, string>): Option[] => Object.entries(labels).map(([value, label]) => ({ value, label }));
/** At most this many rows go to a phone; the search finds the rest. */
export const LIMIT = 150;
export const shown = <T>(rows: T[]) => rows.slice(0, LIMIT);
export const more = (rows: unknown[]) => (rows.length > LIMIT ? `Showing ${LIMIT} of ${rows.length}. Search to find the others.` : undefined);
