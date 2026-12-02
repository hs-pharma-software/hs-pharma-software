"use client";

import { useEffect, useState } from "react";
import { desktopBridge, desktopCall, isDesktopApp } from "@/lib/desktopBridge";
import { useAuthStore } from "@/store/authStore";

const input = "mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-500";

/** The signed-in login's own 4-digit PIN on this computer (MAVIN Offline for Windows only).
 * Every login saved here has its own PIN: one person's PIN never opens another person's account. */
export function DesktopPinCard() {
  const user = useAuthStore((s) => s.currentUser);
  const [available, setAvailable] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setAvailable(isDesktopApp()); }, []);
  useEffect(() => {
    if (!available || !user) return;
    void desktopCall((b) => b.hasSavedPin!()).then(setHasPin).catch(() => setHasPin(false));
  }, [available, user]);

  if (!available || !user) return null;

  async function save() {
    if (!/^\d{4}$/.test(pin) || pin !== confirm) { setMsg({ ok: false, text: "Use the same 4-digit PIN in both boxes." }); return; }
    setBusy(true);
    setMsg(null);
    try {
      await desktopCall((b) => b.setPin!({ userId: user!.id, pin }));
      setMsg({ ok: true, text: hasPin ? "PIN changed." : "PIN saved. It opens this account when you start the app or switch accounts." });
      setHasPin(true);
      setPin("");
      setConfirm("");
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "The PIN could not be saved." });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setMsg(null);
    try {
      await desktopCall((b) => b.clearPin!());
      setHasPin(false);
      setMsg({ ok: true, text: "PIN removed. This account now needs its password to open or to switch to." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "The PIN could not be removed." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm" aria-labelledby="desktop-pin-title">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 id="desktop-pin-title" className="text-sm font-semibold text-neutral-900">App PIN for {user.displayName || user.username}</h2>
          <p className="mt-0.5 text-xs text-neutral-500">
            A 4-digit PIN opens this account on this computer, also without the internet. Every account saved here has its own PIN, so you can switch between accounts from your profile (top right).
          </p>
        </div>
        {hasPin && <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-800">PIN is set</span>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-neutral-700">
          {hasPin ? "New PIN" : "PIN"} (4 digits)
          <input type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))} className={input} />
        </label>
        <label className="block text-sm font-medium text-neutral-700">
          Same PIN again
          <input type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={confirm} onChange={(e) => setConfirm(e.target.value.replace(/\D/g, "").slice(0, 4))} className={input} />
        </label>
      </div>
      {msg && <p role="status" className={`mt-3 rounded-md px-2 py-1 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{msg.text}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void save()} className="rounded-md bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white disabled:opacity-60">{busy ? "Saving…" : hasPin ? "Change PIN" : "Save PIN"}</button>
        {hasPin && <button type="button" disabled={busy} onClick={() => void remove()} className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 disabled:opacity-60">Remove PIN</button>}
        {desktopBridge()?.switchAccount && (
          <button type="button" disabled={busy} onClick={() => void desktopCall((b) => b.switchAccount!()).catch(() => undefined)} className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 disabled:opacity-60">Switch account</button>
        )}
      </div>
    </section>
  );
}
