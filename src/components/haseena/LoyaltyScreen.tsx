"use client";

import { useCallback, useEffect, useState } from "react";
import { Gift, MessageCircle, RefreshCw, Settings2, Star } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { FormError } from "@/components/ui/FormError";
import { Skeleton } from "@/components/haseena/Skeleton";
import { useAuthStore } from "@/store/authStore";
import { isTauri, useIsTauri } from "@/lib/platform";
import { notify } from "@/lib/notify";
import { normalizePhone } from "@/lib/invoiceShare";
import { hasLoyalty, loadRules, members, redeem, saveRules, DEFAULT_RULES, type LoyaltyRules, type Member } from "@/lib/haseena/loyalty";
import { STANDALONE } from "@/lib/edition";

const card = "rounded-2xl bg-white shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]";
const money = (v: number) => `Rs ${Math.round(v).toLocaleString("en-PK")}`;
const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function LoyaltyScreen() {
  const tenant = useAuthStore((s) => s.currentTenant);
  const owner = useAuthStore((s) => s.currentUser?.role !== "staff");
  const typeId = tenant?.businessType ?? "";
  const ready = useIsTauri();
  const [rules, setRules] = useState<LoyaltyRules | null>(null);
  const [list, setList] = useState<Member[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [editing, setEditing] = useState(false);
  const [using, setUsing] = useState<Member | null>(null);

  const load = useCallback(async () => {
    if (!isTauri() || !tenant?.id) return;
    setError(null);
    try {
      const r = await loadRules();
      setRules(r);
      setList(r.on ? await members(typeId, r) : []);
    } catch (e) {
      setList([]);
      setRules((r) => r ?? DEFAULT_RULES);
      setError(`Could not read the points: ${errorOf(e)}`);
    }
  }, [tenant?.id, typeId]);
  useEffect(() => { void load(); }, [load]);

  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list ?? []).filter((m) => words.every((w) => `${m.name} ${m.phone ?? ""}`.toLowerCase().includes(w)));

  function tell(m: Member) {
    const phone = normalizePhone(m.phone ?? "");
    if (!phone.ok || !rules) return notify(phone.ok ? "The rules are not loaded." : phone.error, "error");
    const text = `Assalam o Alaikum ${m.name}, you have ${m.points} loyalty points at ${tenant?.name}, worth ${money(m.points * rules.pointValue)}. Thank you for shopping with us.`;
    window.open(`https://wa.me/${phone.intl}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  }

  if (tenant && !hasLoyalty(typeId)) {
    return (
      <div>
        <PageHeader title="Loyalty Points" />
        <p className={`${card} px-4 py-10 text-center text-sm text-neutral-500`}>Loyalty points are not used by this kind of business.</p>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Loyalty Points" actions={<>
        {owner && <Button onClick={() => setEditing(true)} disabled={!rules}><Settings2 size={14} aria-hidden="true" />Rules</Button>}
        <Button onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" />Refresh</Button>
      </>} />
      <FormError message={error} className="mb-3" />
      {!rules || (rules.on && list === null) ? (ready ? <Skeleton rows={5} label="Reading points" /> : null) : !rules.on ? (
        <div className={`${card} flex flex-col items-center gap-3 px-4 py-12 text-center`}>
          <span className="grid h-16 w-16 place-items-center rounded-2xl bg-amber-100 text-amber-600"><Gift size={32} aria-hidden="true" /></span>
          <p className="text-lg font-semibold text-neutral-900">Reward your regular customers</p>
          <p className="max-w-md text-sm text-neutral-500">Customers earn points on what they pay for. They get money off when they use them.</p>
          {owner ? <Button variant="primary" onClick={() => setEditing(true)}>Set up loyalty points</Button> : <p className="text-sm text-neutral-500">The owner switches this on.</p>}
        </div>
      ) : (
        <>
          <div className={`${card} mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 p-4`}>
            <p className="text-sm text-neutral-600"><b className="text-neutral-900">1 point</b> for every {money(rules.rupeesPerPoint)} paid since {rules.startDate}. <b className="text-neutral-900">1 point</b> gives Rs {rules.pointValue} off.</p>
            <div className="min-w-52 flex-1"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a customer" aria-label="Find a customer" /></div>
          </div>
          {shown.length === 0 ? (
            <div className={`${card} px-4 py-12 text-center text-sm text-neutral-500`}>{find ? "Nobody matches." : "No points earned yet. Sales to saved customers appear here."}</div>
          ) : (
            <ul className={`${card} divide-y divide-neutral-100`}>
              {shown.map((m, i) => (
                <li key={m.id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 ${i < 12 ? "row-in" : ""}`} style={i < 12 ? { animationDelay: `${i * 25}ms` } : undefined}>
                  <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${i < 3 && !find ? "bg-amber-100 text-amber-600" : "bg-neutral-100 text-neutral-500"}`}><Star size={18} fill={i < 3 && !find ? "currentColor" : "none"} aria-hidden="true" /></span>
                  <div className="min-w-44 flex-1">
                    <p className="font-medium text-neutral-900">{m.name}</p>
                    <p className="text-xs text-neutral-500">{m.phone ?? "No number"} · {money(m.spent)} paid in {m.bills} bills{m.used ? ` · ${m.used} points used` : ""}</p>
                  </div>
                  <div className="text-right"><p className="text-lg font-bold tabular-nums text-neutral-900">{m.points} <span className="text-xs font-medium text-neutral-500">points</span></p><p className="text-xs text-emerald-700">{money(Math.max(0, m.points) * rules.pointValue)}</p></div>
                  <div className="flex gap-2">
                    {/* The offline edition opens no outside links. */}
                    {!STANDALONE && <Button onClick={() => tell(m)} disabled={!m.phone || m.points <= 0} aria-label={`Tell ${m.name} on WhatsApp`}><MessageCircle size={14} aria-hidden="true" /></Button>}
                    <Button variant="primary" disabled={m.points < rules.minRedeem} onClick={() => setUsing(m)} title={m.points < rules.minRedeem ? `Needs ${rules.minRedeem} points` : undefined}><Gift size={14} aria-hidden="true" />Use points</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {editing && rules && <RulesForm rules={rules} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void load(); }} />}
      {using && rules && <UsePoints member={using} rules={rules} typeId={typeId} onClose={() => setUsing(null)} onDone={() => void load()} />}
    </div>
  );
}

function RulesForm({ rules, onClose, onSaved }: { rules: LoyaltyRules; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ on: rules.on, rupeesPerPoint: String(rules.rupeesPerPoint), pointValue: String(rules.pointValue), startDate: rules.startDate, minRedeem: String(rules.minRedeem) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const back = (Number(f.pointValue) || 0) / (Number(f.rupeesPerPoint) || 1) * 100;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await saveRules({ on: f.on, rupeesPerPoint: Number(f.rupeesPerPoint), pointValue: Number(f.pointValue), startDate: f.startDate, minRedeem: Number(f.minRedeem) });
      notify("Saved the loyalty rules.", "success");
      onSaved();
    } catch (err) {
      setError(errorOf(err));
      setSaving(false);
    }
  }

  return (
    <Modal title="Loyalty rules" onClose={onClose} width="max-w-lg">
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <label className="flex min-h-10 items-center gap-2 text-sm font-medium text-neutral-800"><input type="checkbox" checked={f.on} onChange={(e) => setF({ ...f, on: e.target.checked })} className="h-4 w-4 accent-[var(--accent)]" />Give loyalty points</label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Rupees paid for 1 point" required><Input type="number" min="1" step="any" required value={f.rupeesPerPoint} onChange={(e) => setF({ ...f, rupeesPerPoint: e.target.value })} /></Field>
          <Field label="Rupees off for 1 point" required><Input type="number" min="0.01" step="any" required value={f.pointValue} onChange={(e) => setF({ ...f, pointValue: e.target.value })} /></Field>
          <Field label="Count purchases from" required><Input type="date" required value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
          <Field label="Points needed to use" required><Input type="number" min="1" step="1" required value={f.minRedeem} onChange={(e) => setF({ ...f, minRedeem: e.target.value })} /></Field>
        </div>
        <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Customers get back about <b>{back.toFixed(2)}%</b> of what they pay.</p>
        <FormError message={error} />
        <div className="form-actions"><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={saving}>Save rules</Button></div>
      </form>
    </Modal>
  );
}

function UsePoints({ member, rules, typeId, onClose, onDone }: { member: Member; rules: LoyaltyRules; typeId: string; onClose: () => void; onDone: () => void }) {
  const [points, setPoints] = useState(String(member.points));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [given, setGiven] = useState<{ value: number; left: number } | null>(null);
  const value = Math.max(0, Math.floor(Number(points) || 0)) * rules.pointValue;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const r = await redeem(typeId, member.id, Number(points));
      setGiven({ value: r.value, left: r.member.points });
      onDone();
    } catch (err) {
      setError(errorOf(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Use points: ${member.name}`} onClose={onClose} width="max-w-md">
      {given ? (
        <div className="space-y-3 text-center">
          <p className="text-sm text-neutral-500">Take this off the customer&apos;s bill</p>
          <p className="pop-in text-4xl font-bold text-emerald-700">Rs {given.value.toLocaleString("en-PK")}</p>
          <p className="text-sm text-neutral-500">Enter it as the discount in rupees. {given.left} points are left.</p>
          <Button variant="primary" onClick={onClose}>Done</Button>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <Field label={`Points to use (${member.points} available)`} required><Input autoFocus type="number" min={rules.minRedeem} max={member.points} step="1" required value={points} onChange={(e) => setPoints(e.target.value)} /></Field>
          <p className="text-sm text-neutral-600">Money off: <b className="text-lg text-neutral-900">{money(value)}</b></p>
          {member.history.length > 0 && <p className="text-xs text-neutral-500">Last used: {member.history.at(-1)!.points} points on {member.history.at(-1)!.at.slice(0, 10)} by {member.history.at(-1)!.by}</p>}
          <FormError message={error} />
          <div className="form-actions"><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={saving}>Use points</Button></div>
        </form>
      )}
    </Modal>
  );
}
