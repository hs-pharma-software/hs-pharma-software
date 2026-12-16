"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, ChevronDown, Sunrise } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { isTauri } from "@/lib/platform";
import { localDate } from "@/lib/localDate";
import { loadBriefing, type Briefing, type Tile } from "@/lib/haseena/briefing";
import { Skeleton } from "./Skeleton";
import { DUR, EASE_OUT } from "@/lib/motion";

const TONE: Record<Tile["tone"], string> = { good: "text-emerald-700", warn: "text-amber-700", bad: "text-rose-700", plain: "text-neutral-900" };
const EDGE = { warn: "border-amber-400", bad: "border-rose-400", plain: "border-sky-400" };

const greeting = (hour: number) => (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

/** Open on a day's first visit; once closed it stays closed until tomorrow. */
function closedOn(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

/** Today's briefing, at the top of each business's home page. */
export function BriefingCard() {
  const tenant = useAuthStore((s) => s.currentTenant);
  const user = useAuthStore((s) => s.currentUser);
  const today = localDate();
  const key = `mavin-briefing:${tenant?.id}:${user?.id}`;
  const [open, setOpen] = useState(() => (typeof window === "undefined" ? true : closedOn(key) !== today));
  const [data, setData] = useState<Briefing | null>(null);

  useEffect(() => {
    if (!isTauri() || !tenant?.id) return;
    let live = true;
    setData(null);
    void loadBriefing(tenant.businessType ?? "").then((b) => { if (live) setData(b); }).catch((e) => { console.error("Briefing", e); if (live) setData({ tiles: [], warnings: [], failed: true }); });
    return () => { live = false; };
  }, [tenant?.id, tenant?.businessType, user?.id]);

  // A login with nothing to be told about sees no card.
  if (data && !data.failed && data.tiles.length === 0) return null;

  function toggle() {
    setOpen((v) => {
      try { if (v) window.localStorage.setItem(key, today); else window.localStorage.removeItem(key); } catch { /* storage off */ }
      return !v;
    });
  }
  const urgent = data?.tiles.filter((t) => t.tone === "bad" && t.value !== "0") ?? [];

  return (
    <section aria-label="Today's briefing" className="mb-4 overflow-hidden rounded-2xl bg-white shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04] print:hidden">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-3 bg-gradient-to-r from-[color-mix(in_srgb,var(--accent)_14%,transparent)] to-transparent px-4 py-3 text-left">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"><Sunrise size={19} aria-hidden="true" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-neutral-900">{greeting(new Date().getHours())}{user?.displayName ? `, ${user.displayName}` : ""}</span>
          <span className="block truncate text-xs text-neutral-500">
            {open || !data ? `Your briefing for ${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}`
              : urgent.length ? urgent.map((t) => `${t.label}: ${t.value}`).join(" · ") : "Your briefing is ready"}
          </span>
        </span>
        <ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-neutral-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="body" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: DUR.slow, ease: EASE_OUT }} className="overflow-hidden">
            <div className="space-y-3 p-4 pt-3">
              {!data ? <Skeleton rows={2} label="Preparing your briefing" /> : (
                <>
                  {data.failed && <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Some figures could not be read. They appear when the connection is back.</p>}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
                    {data.tiles.map((t, i) => {
                      const body = (
                        <>
                          <span className="block text-xs text-neutral-500">{t.label}</span>
                          <span className={`mt-0.5 block truncate text-xl font-bold tabular-nums ${TONE[t.tone]}`}>{t.value}</span>
                          <span className="block truncate text-[11px] text-neutral-500">{t.sub}</span>
                        </>
                      );
                      const look = "row-in block rounded-xl bg-neutral-50 p-3 ring-1 ring-black/[0.04]";
                      const delay = { animationDelay: `${i * 40}ms` };
                      return t.page
                        ? <Link key={t.id} href={t.page} style={delay} className={`${look} transition-[box-shadow,translate] hover:-translate-y-0.5 hover:shadow-md`}>{body}</Link>
                        : <div key={t.id} style={delay} className={look}>{body}</div>;
                    })}
                  </div>
                  {data.warnings.length > 0 && (
                    <div className="grid gap-2 lg:grid-cols-3">
                      {data.warnings.map((w) => (
                        <div key={w.id} className={`rounded-xl border-s-4 bg-neutral-50 p-3 ${EDGE[w.tone]}`}>
                          <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">{w.title}</p>
                          <ul className="mt-1.5 space-y-1">
                            {w.items.map((it, i) => (
                              <li key={`${it.name}-${i}`} className="flex items-baseline justify-between gap-3 text-sm"><span className="truncate text-neutral-800">{it.name}</span><span className="shrink-0 tabular-nums text-neutral-500">{it.right}</span></li>
                            ))}
                          </ul>
                          <div className="mt-2 flex items-center justify-between gap-2">
                            <span className="text-xs text-neutral-400">{w.more ? `and ${w.more} more` : ""}</span>
                            {w.page && <Link href={w.page} className="group inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)]">{w.pageLabel}<ArrowRight size={13} aria-hidden="true" className="transition-transform group-hover:translate-x-0.5" /></Link>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
