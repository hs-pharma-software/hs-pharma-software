"use client";

/** Pieces the Super Admin billing screens share. */
import { BUSINESS_TYPES } from "@/config/businessTypes";
import { STATE_LABEL, daysLeft, type ExpiryBucket, type InvoiceState } from "@/lib/platformBilling";

export const card = "rounded-2xl bg-white p-4 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]";
export const th = "px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500";
export const td = "px-3 py-2 align-top";

export const typeLabel = (id: string | null) => BUSINESS_TYPES.find((t) => t.id === id)?.label ?? (id || "Not set");

const STATE_TONE: Record<InvoiceState, string> = {
  paid: "bg-emerald-100 text-emerald-800", pending: "bg-amber-100 text-amber-800", part: "bg-sky-100 text-sky-800",
  overdue: "bg-rose-100 text-rose-800", cancelled: "bg-neutral-100 text-neutral-600",
};
export const StatePill = ({ state }: { state: InvoiceState }) => <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATE_TONE[state]}`}>{STATE_LABEL[state]}</span>;

const BUCKET_TONE: Record<ExpiryBucket, string> = {
  expired: "bg-rose-100 text-rose-800", week: "bg-orange-100 text-orange-800", soon: "bg-amber-100 text-amber-800",
  ok: "bg-emerald-100 text-emerald-800", none: "bg-neutral-100 text-neutral-600", inactive: "bg-neutral-200 text-neutral-600",
};
/** "12 days left", "Expired 3 days ago": said in words, not by colour alone. */
export function DaysPill({ expiresAt, today, bucket }: { expiresAt: string | null; today: string; bucket: ExpiryBucket }) {
  const left = daysLeft(expiresAt, today);
  const text = bucket === "inactive" ? "Switched off" : left === null ? "No expiry date"
    : left < 0 ? `Expired ${-left} day${left === -1 ? "" : "s"} ago` : left === 0 ? "Ends today" : `${left} day${left === 1 ? "" : "s"} left`;
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${BUCKET_TONE[bucket]}`}>{text}</span>;
}

/** Grey bars while figures are on their way. */
export function Loading({ rows = 4, className = "" }: { rows?: number; className?: string }) {
  return (
    <div className={`space-y-2 ${className}`} aria-busy="true">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-9 animate-pulse rounded-lg bg-neutral-100" />)}
    </div>
  );
}

/** A figure that filters the list below when pressed. */
export function Tile({ label, value, note, active, tone = "text-neutral-900", onClick }: {
  label: string; value: React.ReactNode; note?: string; active?: boolean; tone?: string; onClick?: () => void;
}) {
  const body = (
    <>
      <span className="block text-xs text-neutral-500">{label}</span>
      <span className={`mt-1 block text-xl font-bold tabular-nums sm:text-2xl ${tone}`}>{value}</span>
      {note && <span className="mt-0.5 block text-[11px] leading-snug text-neutral-500">{note}</span>}
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} aria-pressed={active} className={`${card} cursor-pointer text-left transition hover:ring-[var(--accent)] ${active ? "!ring-2 !ring-[var(--accent)]" : ""}`}>{body}</button>
  ) : <div className={card}>{body}</div>;
}
