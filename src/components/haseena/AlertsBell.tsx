"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { Bell, BellRing, CircleDollarSign, Lock, Percent, Settings2, Trash2, Undo2 } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { isTauri } from "@/lib/platform";
import { getSetting, setSetting } from "@/lib/repo/settings";
import { notify } from "@/lib/notify";
import { DEFAULT_ALERT_RULES, loadAlerts, type Alert, type AlertKind, type AlertRules } from "@/lib/haseena/alerts";
import { Input } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";

const EVERY = 3 * 60_000;
const DAYS_BACK = 7;
const RULES_KEY = "haseena_alert_rules";

const LOOK: Record<AlertKind, { Icon: typeof Bell; color: string; label: string }> = {
  deleted: { Icon: Trash2, color: "bg-rose-100 text-rose-700", label: "Deleted records" },
  discount: { Icon: Percent, color: "bg-amber-100 text-amber-700", label: "Large discounts" },
  refund: { Icon: Undo2, color: "bg-violet-100 text-violet-700", label: "Sales returns" },
  closing: { Icon: Lock, color: "bg-sky-100 text-sky-700", label: "Day closings" },
};

const read = (key: string) => { try { return window.localStorage.getItem(key) ?? ""; } catch { return ""; } };
const write = (key: string, v: string) => { try { window.localStorage.setItem(key, v); } catch { /* storage off */ } };
const canNotify = () => typeof window !== "undefined" && "Notification" in window;
const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** A pop-up from the device itself, also when this tab is behind others. */
async function deviceNotice(title: string, body: string) {
  if (!canNotify() || Notification.permission !== "granted") return;
  try { new Notification(title, { body, icon: "/mavin-mark.png", tag: "mavin-alerts" }); }
  catch {
    // Phones show notifications only through the app's service worker.
    const worker = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
    await worker?.showNotification(title, { body, icon: "/mavin-mark.png", tag: "mavin-alerts" }).catch(() => undefined);
  }
}

/** The owner's alerts, behind the bell in the top bar. */
export function AlertsBell() {
  const tenant = useAuthStore((s) => s.currentTenant);
  const user = useAuthStore((s) => s.currentUser);
  const owner = Boolean(tenant) && user?.role === "owner";
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [rules, setRules] = useState<AlertRules>(DEFAULT_ALERT_RULES);
  const [open, setOpen] = useState(false);
  const [setup, setSetup] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [seen, setSeen] = useState("");
  const [permission, setPermission] = useState<NotificationPermission | "none">("none");
  const key = `mavin-alerts:${tenant?.id}:${user?.id}`;
  const announced = useRef<string>("");

  useEffect(() => {
    setSeen(read(`${key}:seen`));
    announced.current = read(`${key}:told`) || new Date().toISOString();
    setPermission(canNotify() ? Notification.permission : "none");
  }, [key]);

  useEffect(() => {
    if (!owner || !isTauri()) return;
    void getSetting(RULES_KEY).then((v) => {
      setRulesError(null);
      if (!v) return;
      const saved = JSON.parse(v) as Partial<AlertRules>;
      setRules({ ...DEFAULT_ALERT_RULES, ...saved, kinds: { ...DEFAULT_ALERT_RULES.kinds, ...saved.kinds } });
    }).catch((e) => {
      console.error("Alert settings", e);
      setRulesError("Your alert settings could not be read, so the standard ones are used.");
    });
  }, [owner, tenant?.id]);

  const check = useCallback(async () => {
    if (!owner || !isTauri() || !tenant) return;
    const since = new Date(Date.now() - DAYS_BACK * 86_400_000).toISOString();
    try {
      const r = await loadAlerts(tenant.businessType ?? "", since, rules);
      setAlerts(r.alerts);
      setFailed(r.failed);
      const fresh = r.alerts.filter((a) => a.at > announced.current);
      if (fresh.length) {
        announced.current = fresh[0].at;
        write(`${key}:told`, fresh[0].at);
        void deviceNotice(fresh.length === 1 ? fresh[0].title : `${fresh.length} new alerts`, fresh.slice(0, 3).map((a) => (fresh.length === 1 ? a.detail : a.title)).join("\n"));
      }
    } catch (e) {
      console.error("Alerts", e);
      setFailed(true);
    }
  }, [owner, tenant, rules, key]);

  useEffect(() => {
    if (!owner) return;
    // After the page has loaded, then every few minutes (also in a background tab).
    const first = setTimeout(() => void check(), 4000);
    const timer = setInterval(() => void check(), EVERY);
    const back = () => { if (document.visibilityState === "visible") void check(); };
    window.addEventListener("focus", back);
    return () => { clearTimeout(first); clearInterval(timer); window.removeEventListener("focus", back); };
  }, [owner, check]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  if (!owner) return null;
  const unread = alerts.filter((a) => a.at > seen).length;

  function close() {
    setOpen(false);
    setSetup(false);
    const newest = alerts[0]?.at;
    if (newest && newest > seen) { setSeen(newest); write(`${key}:seen`, newest); }
  }

  async function allow() {
    const answer = await Notification.requestPermission();
    setPermission(answer);
    if (answer === "granted") void deviceNotice("Alerts are on", "New alerts show here while MAVIN.pk is open on this device.");
    else notify("Notifications are blocked. Allow them for this site in your browser settings.", "error");
  }

  function change(next: AlertRules) {
    setRules(next);
    void setSetting(RULES_KEY, JSON.stringify(next)).catch((e) => notify(`Could not save: ${e instanceof Error ? e.message : String(e)}`, "error"));
  }

  const Icon = unread ? BellRing : Bell;
  return (
    <div className="relative">
      <button type="button" onClick={() => (open ? close() : setOpen(true))} aria-expanded={open} title="Alerts" aria-label={unread ? `Alerts: ${unread} new` : "Alerts"}
        className="relative flex h-10 w-10 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100 sm:h-8 sm:w-8">
        <Icon size={18} className={unread ? "hs-ring text-amber-600" : ""} aria-hidden="true" />
        {unread > 0 && <span className="pop-in absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-rose-600 px-1 text-center text-[10px] font-bold leading-[1.1rem] text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-10" aria-hidden onClick={close} />
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8, scale: 0.97 }} transition={{ type: "spring", stiffness: 400, damping: 30 }}
              className="fixed right-2 top-12 z-20 flex max-h-[calc(100dvh-4rem)] w-[min(24rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xl ring-1 ring-black/5 sm:absolute sm:right-0 sm:top-10"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-2.5">
                <p className="text-sm font-bold text-neutral-900">Alerts <span className="font-normal text-neutral-400">· last {DAYS_BACK} days</span></p>
                <button type="button" onClick={() => setSetup((v) => !v)} aria-expanded={setup} aria-label="Alert settings" title="Alert settings" className="grid h-8 w-8 place-items-center rounded-full text-neutral-500 hover:bg-neutral-100"><Settings2 size={16} /></button>
              </div>
              <div className="min-h-0 overflow-y-auto">
                {setup && (
                  <div className="space-y-2 border-b border-neutral-100 bg-neutral-50 px-4 py-3 text-sm">
                    {(Object.keys(LOOK) as AlertKind[]).map((k) => (
                      <label key={k} className="flex items-center gap-2 text-neutral-800"><input type="checkbox" checked={rules.kinds[k]} onChange={(e) => change({ ...rules, kinds: { ...rules.kinds, [k]: e.target.checked } })} className="h-4 w-4 accent-[var(--accent)]" />{LOOK[k].label}</label>
                    ))}
                    <div className="flex items-center gap-2 text-neutral-600">A discount is large from
                      <Input type="number" min="1" max="100" aria-label="Large discount percent" value={rules.discountPct} onChange={(e) => change({ ...rules, discountPct: Math.max(1, Number(e.target.value) || 1) })} className="!w-16" />% or Rs
                      <Input type="number" min="1" aria-label="Large discount rupees" value={rules.discountRs} onChange={(e) => change({ ...rules, discountRs: Math.max(1, Number(e.target.value) || 1) })} className="!w-24" />
                    </div>
                  </div>
                )}
                {permission === "default" && (
                  <div className="flex items-center gap-3 border-b border-neutral-100 bg-sky-50 px-4 py-2.5 text-xs text-sky-900">
                    <span className="flex-1">Show a notification on this device when something new happens (while MAVIN.pk is open).</span>
                    <Button variant="primary" onClick={() => void allow()}>Turn on</Button>
                  </div>
                )}
                {failed && <p role="alert" className="px-4 py-2 text-xs text-amber-700">Some alerts could not be read just now.</p>}
                {rulesError && <p role="alert" className="px-4 py-2 text-xs text-amber-700">{rulesError}</p>}
                {alerts.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-neutral-400"><CircleDollarSign size={26} aria-hidden="true" />Nothing to report.</div>
                ) : (
                  <ul className="divide-y divide-neutral-100">
                    {alerts.slice(0, 40).map((a) => {
                      const look = LOOK[a.kind];
                      return (
                        <li key={a.id}>
                          <Link href={a.page} onClick={close} className="flex items-start gap-3 px-4 py-2.5 hover:bg-neutral-50">
                            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${look.color}`}><look.Icon size={15} aria-hidden="true" /></span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium text-neutral-900">{a.title}{a.at > seen && <span className="ms-1.5 inline-block h-2 w-2 rounded-full bg-rose-500" aria-label="new" />}</span>
                              {a.detail && <span className="block truncate text-xs text-neutral-500">{a.detail}</span>}
                              <span className="block text-[11px] text-neutral-400">{when(a.at)}</span>
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
