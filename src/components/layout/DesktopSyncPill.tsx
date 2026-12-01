"use client";

import { useState } from "react";
import { AlertTriangle, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { desktopCall, type DesktopStatus } from "@/lib/desktopBridge";
import { useAuthStore } from "@/store/authStore";

const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" }) : "not yet");
const count = (products: number, shared: number | undefined) => `${products.toLocaleString("en-PK")} products${shared ? ` (${shared.toLocaleString("en-PK")} from the shared list)` : ""}`;

/** MAVIN desktop app: connection, sales waiting to sync and the offline copy,
 * in the header's sync spot. "Online" does not mean everything is sent: the
 * pending count says that. */
export function DesktopSyncPill({ status }: { status: DesktopStatus }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [reenrolRequest, setReenrolRequest] = useState<{ requestId: string; email: string } | null>(null);
  const [reenrolCode, setReenrolCode] = useState("");
  const user = useAuthStore((s) => s.currentUser);
  const billing = status.billing ?? null;
  const pending = (status.pending ?? 0) + (billing?.waiting ?? 0);
  const problems = (status.conflicts ?? 0) + (status.held ?? 0) + (status.rejected ?? 0) + (billing?.problems.length ?? 0);
  const off = status.online === false;
  // A device that cannot sync until the owner confirms it by email: its key is lost, or it was removed.
  const recover = !status.provisioned ? null : status.keyMissing ? "key" : status.deviceRemoved ? "removed" : null;
  const sales = status.salesCopy ?? null;
  const syncFailure = status.lastError ?? (sales?.result && !sales.result.ok ? sales.result.message : null);
  // Something on this computer is old or failed: said on the button too, not only inside.
  const stale = !off && !recover && Boolean((sales?.behind && !sales.note) || (status.localCopy?.behind && !status.localCopy.note) || syncFailure);

  const syncNow = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await desktopCall((b) => b.syncNow());
      const failed = r.lastError ?? (r.salesCopy?.result && !r.salesCopy.result.ok ? r.salesCopy.result.message : null) ?? (r.localCopy?.error ? `This login's copy could not be updated: ${r.localCopy.error}` : null);
      setMsg(r.online === false ? "No internet: nothing was synced. It is tried again when the internet returns." : failed ? `Sync failed. ${failed}` : "Sync finished.");
    } catch (e) { setMsg(`Sync failed. ${e instanceof Error ? e.message : String(e)}`); }
    setBusy(false);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={off ? "Offline: sales are saved on this computer" : "Online"}
        className="flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-2 py-1.5 text-xs font-medium text-neutral-700 shadow-sm hover:bg-neutral-50 sm:px-3"
      >
        {off ? <WifiOff size={14} className="text-amber-600" /> : <Wifi size={14} className="text-emerald-600" />}
        <span className={off ? "text-amber-700" : "text-emerald-700"}>{off ? "Offline" : "Online"}</span>
        {pending > 0 && <span className="rounded-full bg-amber-100 px-1.5 font-semibold text-amber-800" title={`${pending} waiting to sync`}>{pending}</span>}
        {problems > 0 && <span className="rounded-full bg-rose-100 px-1.5 font-semibold text-rose-700" title="Need attention">{problems}</span>}
        {recover && <span className="rounded-full bg-rose-100 px-1.5 font-semibold text-rose-700" title="This device needs the business owner">!</span>}
        {status.localCopy && !status.localCopy.ready && <span className="rounded-full bg-sky-100 px-1.5 font-semibold text-sky-800" title={status.localCopy.note ?? "Copying to this computer"}><RefreshCw size={11} className="animate-spin" aria-hidden="true" /></span>}
        {stale && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-amber-800" title="This computer's copy is behind: open and press Sync now"><AlertTriangle size={11} aria-label="This computer's copy is behind" /></span>}
        {status.update?.ready && <span className="rounded-full bg-emerald-100 px-1.5 font-semibold text-emerald-800" title={`Version ${status.update.version} installs when you close the app`}>new</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" aria-hidden onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-10 z-20 w-72 space-y-1.5 rounded-xl border border-neutral-200 bg-white p-3 text-xs shadow-xl ring-1 ring-black/5">
            <p className="font-medium text-neutral-800">{off ? "Offline" : "Online"} · {pending ? `${pending} ${billing ? "change" : "sale"}${pending === 1 ? "" : "s"} saved on this device, waiting to sync` : "nothing waiting to sync"}</p>
            {problems - (billing?.problems.length ?? 0) > 0 && <p className="text-rose-700">{problems - (billing?.problems.length ?? 0)} need attention (see Settings &gt; Offline Desktop online).</p>}
            {billing && billing.problems.length > 0 && (
              <section className="space-y-1 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-800">
                <p className="font-medium">MAVIN.pk did not accept these billing changes. Check them on the Invoices screen.</p>
                <ul className="max-h-32 space-y-1 overflow-y-auto">{billing.problems.map((p) => <li key={p.id}><b>{p.what}:</b> {p.error}</li>)}</ul>
                <button type="button" onClick={() => void desktopCall((b) => b.dismissBillingProblems!()).catch(() => undefined)} className="rounded-md border border-rose-300 bg-white px-2.5 py-1 font-medium">I have read this</button>
              </section>
            )}
            {recover ? (
              <section className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                <p className="font-medium text-amber-900">{recover === "key" ? "This computer's device key is lost or no longer accepted." : "This device was removed by MAVIN.pk."}</p>
                <p className="text-amber-800">{recover === "key"
                  ? "Sales are still saved here but cannot be sent. The business owner can get a new key by email: it stays the same device, so waiting sales go through."
                  : "The computer's local data and pending sales are still here. The business owner can confirm this device by email to restore it."}</p>
                {pending > 0 && <p className="font-medium text-rose-700">{pending} sale{pending === 1 ? "" : "s"} still need to sync. Reconnect before using another computer.</p>}
                {user?.role !== "owner" ? <p className="text-amber-800">Sign in as the business owner to request the confirmation code.</p>
                  : off ? <p className="text-amber-800">Connect to the internet to restore this device.</p>
                  : !reenrolRequest ? (
                    <button type="button" disabled={busy} onClick={async () => {
                      setBusy(true); setMsg(null);
                      try {
                        const r = await desktopCall((b) => (recover === "key" ? b.requestDeviceKey() : b.requestDeviceReenrol()));
                        setReenrolRequest(r);
                        setReenrolCode("");
                        setMsg(`A confirmation code was emailed to ${r.email}.`);
                      } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
                      setBusy(false);
                    }} className="rounded-md bg-neutral-900 px-3 py-1.5 font-medium text-white disabled:opacity-50">
                      {busy ? "Sending…" : "Email confirmation code"}
                    </button>
                  ) : (
                    <form className="space-y-2" onSubmit={async (e) => {
                      e.preventDefault(); setBusy(true); setMsg(null);
                      try {
                        const answer = { requestId: reenrolRequest.requestId, code: reenrolCode };
                        await desktopCall((b) => (recover === "key" ? b.confirmDeviceKey(answer) : b.confirmDeviceReenrol(answer)));
                        setReenrolRequest(null); setReenrolCode("");
                        setMsg(recover === "key" ? "New key saved. Syncing pending sales." : "Device restored. Syncing pending sales and refreshing this computer.");
                      } catch (err) { setMsg(err instanceof Error ? err.message : String(err)); }
                      setBusy(false);
                    }}>
                      <label className="block text-amber-900">Email code
                        <input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={reenrolCode} onChange={(e) => setReenrolCode(e.target.value.replace(/\D/g, "").slice(0, 6))} className="mt-1 w-full rounded-md border border-amber-300 bg-white px-2 py-1.5 text-neutral-900" />
                      </label>
                      <div className="flex gap-2">
                        <button type="submit" disabled={busy || reenrolCode.length !== 6} className="rounded-md bg-neutral-900 px-3 py-1.5 font-medium text-white disabled:opacity-50">{busy ? "Confirming…" : recover === "key" ? "Restore key" : "Restore device"}</button>
                        <button type="button" disabled={busy} onClick={() => setReenrolRequest(null)} className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-neutral-700 disabled:opacity-50">Cancel</button>
                      </div>
                    </form>
                  )}
              </section>
            ) : status.provisioned ? (
              <>
                <p className="text-neutral-500">Last synced: {when(status.lastSyncOk)}</p>
                {syncFailure && !off && <p className="text-rose-700">Last sync failed: {syncFailure}</p>}
                {sales?.products != null && <p className="text-neutral-500">For offline screens: {count(sales.products, sales.shared)}</p>}
                {sales?.note && <p className="text-sky-700" aria-live="polite">{sales.note}</p>}
                {sales?.behind && !sales.note && !off && <p className="text-amber-700">Behind: not synced for more than 3 hours. Press Sync now.</p>}
                <p className="text-neutral-500">Stock and prices on this computer: as of {when(status.copyRefreshedAt)}</p>
                {status.allowanceEndsAt && <p className="text-neutral-500">Offline selling allowed until {when(status.allowanceEndsAt)}</p>}
                {status.sellBlock && <p className="text-amber-700">{status.sellBlock}</p>}
                <p className="text-neutral-400">Device {status.deviceCode} · {status.tenantName} · {status.branchName}</p>
                <button type="button" disabled={busy || off} onClick={() => void syncNow()} className="mt-1 inline-flex items-center gap-1 rounded-full border border-neutral-200 px-2.5 py-1 font-medium hover:bg-neutral-50 disabled:opacity-50">
                  <RefreshCw size={12} className={busy ? "animate-spin" : ""} /> {busy ? "Syncing…" : "Sync now"}
                </button>
              </>
            ) : user?.role === "super_admin" ? null : user?.role === "owner" && !off ? (
              <form className="space-y-1.5" onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setMsg(null);
                try {
                  const r = await desktopCall((b) => b.provision({ username: user.username, password }));
                  setMsg(`Set up as device ${r.deviceCode} for ${r.branchName}. Stock and prices are downloading.`);
                  setPassword("");
                } catch (err) { setMsg(err instanceof Error ? err.message : String(err)); }
                setBusy(false);
              }}>
                <p className="text-neutral-600">This computer can keep making cash sales when the internet drops. Set it up once (one offline computer per branch):</p>
                <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" autoComplete="current-password" className="w-full rounded-lg border border-neutral-300 px-2 py-1.5" />
                <button type="submit" disabled={busy} className="rounded-full bg-neutral-900 px-3 py-1 font-medium text-white disabled:opacity-50">{busy ? "Setting up…" : "Set up offline sales"}</button>
              </form>
            ) : (
              <p className="text-neutral-500">Offline sales are not set up on this computer. The business owner sets it up while online.</p>
            )}
            {status.update && (
              <p className={status.update.ready ? "text-emerald-700" : "text-neutral-500"}>
                {status.update.ready
                  ? `Version ${status.update.version} is ready: it installs when you close the app. Your sales and pending sync are kept.`
                  : `Downloading version ${status.update.version} (only the changed parts)…`}
              </p>
            )}
            {status.localCopy && (
              <section aria-live="polite" className="space-y-1 rounded-lg bg-neutral-50 p-2">
                <p className="font-medium text-neutral-700">{status.localCopy.ready ? (status.localCopy.admin ? "The catalogue and admin lists are read from this computer" : "Products are read from this computer") : "Not ready yet: screens read MAVIN.pk"}</p>
                <p className="text-neutral-500">
                  {status.localCopy.note ?? (status.localCopy.ready ? `This computer's copy was last updated: ${when(status.localCopy.updatedAt)}` : "Preparing this computer's copy…")}
                </p>
                {status.localCopy.ready && status.localCopy.products != null && <p className="text-neutral-500">In this login&apos;s copy: {count(status.localCopy.products, status.localCopy.shared)}</p>}
                {status.localCopy.ready && !status.localCopy.admin && <p className="text-neutral-500">Shared catalogue as of {when(status.localCopy.catalogueAt)}: updated every 3 hours, or with Sync now.</p>}
                {status.localCopy.behind && !status.localCopy.note && !off && <p className="text-amber-700">Behind: the product list is more than 3 hours old. Press Sync now.</p>}
                {status.localCopy.admin && off && <p className="text-amber-700">Without internet, Overview, Invoices, Reports and Settings work and send their changes later. Other Super Admin screens show what was last saved; their changes need internet.</p>}
                {status.localCopy.error && <p className="text-rose-700">The last update failed: {status.localCopy.error}. It is tried again by itself.</p>}
                {/* Without an offline sales device, this is the only sync button. */}
                {!status.provisioned && (
                  <button type="button" disabled={busy || off} onClick={() => void syncNow()} className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-2.5 py-1 font-medium hover:bg-neutral-50 disabled:opacity-50">
                    <RefreshCw size={12} className={busy ? "animate-spin" : ""} /> {busy ? "Syncing…" : "Sync now"}
                  </button>
                )}
              </section>
            )}
            <p className="text-neutral-400">App version {status.appVersion ?? "?"}</p>
            {msg && <p role="status" className={msg.startsWith("Sync failed") ? "text-rose-700" : "text-neutral-700"}>{msg}</p>}
          </div>
        </>
      )}
    </div>
  );
}
