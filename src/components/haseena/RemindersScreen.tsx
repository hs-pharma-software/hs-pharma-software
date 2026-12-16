"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, MessageCircle, RefreshCw, Wallet } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Field";
import { FormError } from "@/components/ui/FormError";
import { Skeleton } from "@/components/haseena/Skeleton";
import { Rolling } from "@/components/haseena/Rolling";
import { useAuthStore } from "@/store/authStore";
import { isTauri, useIsTauri } from "@/lib/platform";
import { localDate } from "@/lib/localDate";
import { notify } from "@/lib/notify";
import { normalizePhone } from "@/lib/invoiceShare";
import { getSetting, setSetting } from "@/lib/repo/settings";
import { DEFAULT_MESSAGE, receivables, reminderText, type Due } from "@/lib/haseena/money";
import { STANDALONE } from "@/lib/edition";

const card = "rounded-2xl bg-white shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]";
const MESSAGE_KEY = "haseena_reminder_message";
const SENT_KEY = "haseena_reminders_sent";
const money = (v: number) => `Rs ${Math.round(v).toLocaleString("en-PK")}`;
const daysAgo = (day: string, today: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000));
const ago = (days: number) => (days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);

/** Who owes money, with a message ready for each. Nothing is sent on its own:
 * WhatsApp opens with the message and the user presses send. The offline
 * edition opens no outside links, so its messages are copied. */
export function RemindersScreen() {
  const tenant = useAuthStore((s) => s.currentTenant);
  const typeId = tenant?.businessType ?? "";
  const ready = useIsTauri();
  const today = localDate();
  const [dues, setDues] = useState<Due[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  /** When each person was last reminded (by anyone in the business). */
  const [sent, setSent] = useState<Record<string, string>>({});
  const [numbers, setNumbers] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!isTauri() || !tenant?.id) return;
    setError(null);
    try {
      setDues(await receivables(typeId, localDate()));
    } catch (e) {
      setDues([]);
      setError(`Could not read the balances: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    try {
      const [saved, log] = await Promise.all([getSetting(MESSAGE_KEY), getSetting(SENT_KEY)]);
      if (saved) setMessage(saved);
      setSent(JSON.parse(log ?? "{}") as Record<string, string>);
    } catch (e) {
      setError(`Your saved message and reminder history could not be read, so the standard message is shown: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [tenant?.id, typeId]);
  useEffect(() => { void load(); }, [load]);

  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (dues ?? []).filter((d) => words.every((w) => `${d.name} ${d.phone ?? ""}`.toLowerCase().includes(w)));
  const total = shown.reduce((s, d) => s + d.balance, 0);
  const text = (d: Due) => reminderText(message, d, tenant?.name ?? "");

  async function saveMessage() {
    setSaving(true);
    try {
      await setSetting(MESSAGE_KEY, message.trim() || DEFAULT_MESSAGE);
      setEditing(false);
      notify("Saved the message.", "success");
    } catch (e) {
      notify(`Could not save the message: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally {
      setSaving(false);
    }
  }

  function remind(d: Due) {
    const phone = normalizePhone(numbers[d.id] ?? d.phone ?? "");
    if (!phone.ok) return notify(phone.error, "error");
    window.open(`https://wa.me/${phone.intl}?text=${encodeURIComponent(text(d))}`, "_blank", "noopener");
    void note(d);
  }

  /** Remembers that a message was prepared today (only people who still owe are kept). */
  async function note(d: Due) {
    const next = { ...sent, [d.id]: today };
    const owing = new Set((dues ?? []).map((x) => x.id));
    try {
      await setSetting(SENT_KEY, JSON.stringify(Object.fromEntries(Object.entries(next).filter(([id]) => owing.has(id)))));
      setSent(next);
    } catch (e) {
      notify(`The reminder to ${d.name} could not be noted: ${e instanceof Error ? e.message : String(e)}`, "error");
    }
  }

  async function copy(d: Due) {
    try { await navigator.clipboard.writeText(text(d)); notify("Copied the message.", "success"); }
    catch { return notify("Could not copy the message.", "error"); }
    if (STANDALONE) await note(d);
  }

  return (
    <div>
      <PageHeader title="Payment Reminders" actions={<><Button onClick={() => setEditing((v) => !v)} aria-expanded={editing}>Change message</Button><Button onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" />Refresh</Button></>} />
      {editing && (
        <div className={`${card} pop-in mb-4 space-y-2 p-4`}>
          <label className="block text-xs font-medium text-neutral-600" htmlFor="hs-reminder">Message. {"{name}"}, {"{amount}"}, {"{about}"} and {"{business}"} are filled in for each person.</label>
          <Textarea id="hs-reminder" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
          {dues?.[0] && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{text(dues[0])}</p>}
          <div className="flex justify-end gap-2"><Button onClick={() => setMessage(DEFAULT_MESSAGE)}>Standard message</Button><Button variant="primary" loading={saving} onClick={() => void saveMessage()}>Save message</Button></div>
        </div>
      )}
      <div className={`${card} mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 p-4`}>
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-amber-100 text-amber-700"><Wallet size={22} aria-hidden="true" /></span>
        {/* No figure until the balances are read: "Rs 0" would be untrue. */}
        <div>
          <p className="text-xs text-neutral-500">{dues === null ? "Reading balances…" : error && !dues.length ? "Balances not read" : `To collect from ${shown.length} ${shown.length === 1 ? "person" : "people"}`}</p>
          <p className="text-2xl font-bold text-neutral-900">{dues === null || (error && !dues.length) ? "—" : <>Rs <Rolling value={total} format={(v) => Math.round(v).toLocaleString("en-PK")} /></>}</p>
        </div>
        <div className="min-w-52 flex-1"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a name or number" aria-label="Find a name or number" /></div>
      </div>
      <FormError message={error} className="mb-3" />

      {dues === null && ready ? <Skeleton rows={5} label="Reading balances" /> : error && !dues?.length ? null : shown.length === 0 ? (
        <div className={`${card} flex flex-col items-center gap-2 px-4 py-12 text-center`}>
          <Check size={34} className="text-emerald-600" aria-hidden="true" />
          <p className="font-semibold text-neutral-800">{find ? "Nobody matches." : "Nobody owes you anything."}</p>
        </div>
      ) : (
        <ul className={`${card} divide-y divide-neutral-100`}>
          {shown.map((d, i) => {
            const valid = normalizePhone(d.phone ?? "").ok;
            return (
              <li key={d.id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 ${i < 12 ? "row-in" : ""}`} style={i < 12 ? { animationDelay: `${i * 25}ms` } : undefined}>
                <div className="min-w-44 flex-1">
                  <p className="font-medium text-neutral-900">{d.name}</p>
                  <p className="text-xs text-neutral-500">{d.phone ?? "No number saved"} · {d.about}{d.since ? ` · since ${d.since} (${daysAgo(d.since, today)} days)` : ""}</p>
                  {sent[d.id] && <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-emerald-700"><Check size={12} aria-hidden="true" />{STANDALONE ? "Message copied" : "WhatsApp opened"} {ago(daysAgo(sent[d.id], today))}</p>}
                </div>
                <p className="text-lg font-bold tabular-nums text-rose-700">{money(d.balance)}</p>
                <div className="flex flex-wrap items-center gap-2">
                  {!STANDALONE && !valid && <Input value={numbers[d.id] ?? ""} onChange={(e) => setNumbers((x) => ({ ...x, [d.id]: e.target.value }))} placeholder="03xx-xxxxxxx" inputMode="tel" aria-label={`WhatsApp number of ${d.name}`} className="!w-40" />}
                  <Button onClick={() => void copy(d)} aria-label={`Copy the message for ${d.name}`}><Copy size={14} aria-hidden="true" />{STANDALONE ? "Copy message" : null}</Button>
                  {!STANDALONE && (
                    <button type="button" onClick={() => remind(d)} className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#128c4a] px-4 text-sm font-semibold text-white transition-[filter] hover:brightness-110">
                      <MessageCircle size={15} aria-hidden="true" />WhatsApp
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
