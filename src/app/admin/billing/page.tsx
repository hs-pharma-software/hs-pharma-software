"use client";

/** Super Admin > Invoices: MAVIN.pk's invoices to tenants — pending, overdue,
 * paid and cancelled — new ones, and all packages ending soon at once. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, FilePlus2, Files, Search } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { FormError } from "@/components/ui/FormError";
import { InvoiceForm } from "@/components/admin/billing/InvoiceForm";
import { InvoiceView } from "@/components/admin/billing/InvoiceView";
import { Loading, StatePill, Tile, card, td, th } from "@/components/admin/billing/shared";
import { billing, errorText } from "@/lib/billingClient";
import { notify } from "@/lib/notify";
import { balanceOf, invoiceState, money, prettyDate, type BillingSettings, type BillingTenant, type PlatformInvoice } from "@/lib/platformBilling";

type Status = "all" | "pending" | "overdue" | "paid" | "cancelled";
const TABS: { id: Status; label: string }[] = [{ id: "all", label: "All" }, { id: "pending", label: "Pending" }, { id: "overdue", label: "Overdue" }, { id: "paid", label: "Paid" }, { id: "cancelled", label: "Cancelled" }];
interface List { invoices: PlatformInvoice[]; totals: { pendingCount: number; pending: number; overdueCount: number; overdue: number } }
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());

export default function AdminInvoicesPage() {
  const [status, setStatus] = useState<Status>("all");
  const [q, setQ] = useState("");
  const [list, setList] = useState<List | null>(null);
  const [setup, setSetup] = useState<{ tenants: BillingTenant[]; settings: BillingSettings } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [viewing, setViewing] = useState<{ id: string; pay: boolean } | null>(null);
  const asked = useRef(0);

  const load = useCallback(async () => {
    const n = ++asked.current;
    try {
      const r = await billing<List>("invoices", { status, q: q.trim() });
      if (n === asked.current) { setList(r); setError(null); }
    } catch (e) { if (n === asked.current) setError(errorText(e)); }
  }, [status, q]);
  useEffect(() => { const t = setTimeout(() => void load(), q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  const loadSetup = useCallback(async () => {
    try {
      const [tenants, settings] = await Promise.all([billing<BillingTenant[]>("tenants"), billing<BillingSettings>("settings")]);
      setSetup({ tenants, settings });
    } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { const t = setTimeout(() => void loadSetup(), 0); return () => clearTimeout(t); }, [loadSetup]);
  const refresh = () => { void load(); void loadSetup(); };
  const now = today();

  return (
    <div className="space-y-4">
      <PageHeader title="Invoices" actions={<>
        <Button disabled={!setup} onClick={() => setBulk(true)}><Files size={14} />Invoice all ending soon</Button>
        <Button variant="primary" disabled={!setup} onClick={() => setCreating(true)}><FilePlus2 size={14} />New invoice</Button>
      </>} />
      {list && (
        <div className="grid grid-cols-2 gap-3 sm:max-w-xl">
          <Tile label="Pending" value={money(list.totals.pending)} note={`${list.totals.pendingCount} unpaid invoice(s)`} active={status === "pending"} onClick={() => setStatus("pending")} />
          <Tile label="Overdue" value={money(list.totals.overdue)} tone={list.totals.overdue > 0 ? "text-rose-700" : "text-neutral-900"} note={`${list.totals.overdueCount} past the due date`} active={status === "overdue"} onClick={() => setStatus("overdue")} />
        </div>
      )}
      <FormError message={error} />
      <section className={`${card} !p-0`}>
        <div className="flex flex-wrap items-center gap-2 border-b border-neutral-100 p-3">
          <div role="tablist" aria-label="Invoice status" className="mr-auto flex flex-wrap gap-1 rounded-xl bg-neutral-100 p-1">
            {TABS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={status === t.id} onClick={() => setStatus(t.id)} className={`min-h-9 rounded-lg px-3 py-1 text-sm font-medium sm:min-h-0 ${status === t.id ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-600 hover:text-neutral-900"}`}>{t.label}</button>)}
          </div>
          <label className="relative">
            <span className="sr-only">Search invoices</span>
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
            <Input type="search" className="!w-60 !pl-8" placeholder="Number, tenant, owner or phone" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
        {!list ? <Loading rows={6} className="p-3" /> : list.invoices.length === 0 ? (
          <p className="p-6 text-center text-sm text-neutral-500">{q || status !== "all" ? "No invoice matches." : "No invoice yet. Use “New invoice” or “Invoice all ending soon”."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="rt w-full text-sm">
              <thead><tr className="border-b border-neutral-100"><th className={th}>Invoice</th><th className={th}>Tenant</th><th className={th}>Due</th><th className={`${th} text-right`}>Total</th><th className={`${th} text-right`}>Pending</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {list.invoices.map((i) => (
                  <tr key={i.id} className="border-b border-neutral-50">
                    <td className={td} data-label="Invoice"><span className="font-medium text-neutral-900">{i.number}</span><span className="block text-xs text-neutral-500">{prettyDate(i.issueDate)}</span></td>
                    <td className={td} data-label="Tenant">{i.tenantName}<span className="block text-xs text-neutral-500">{[i.tenantPhone, i.planName].filter(Boolean).join(" · ")}</span></td>
                    <td className={`${td} tabular-nums`} data-label="Due">{prettyDate(i.dueDate)}</td>
                    <td className={`${td} text-right tabular-nums`} data-label="Total">{money(i.total)}</td>
                    <td className={`${td} text-right tabular-nums`} data-label="Pending">{balanceOf(i) > 0 ? money(balanceOf(i)) : "—"}</td>
                    <td className={td} data-label="Status"><StatePill state={invoiceState(i, now)} /></td>
                    <td className={`${td} text-right`} data-label="">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button onClick={() => setViewing({ id: i.id, pay: false })} aria-label={`Open ${i.number}`}><Eye size={14} />Open</Button>
                        {i.status === "pending" && <Button variant="primary" onClick={() => setViewing({ id: i.id, pay: true })} aria-label={`Record payment for ${i.number}`}>Payment</Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.invoices.length >= 500 && <p className="p-3 text-xs text-neutral-500">The newest 500 are listed. Search for an older one.</p>}
          </div>
        )}
      </section>
      {creating && setup && <InvoiceForm tenants={setup.tenants} settings={setup.settings} onClose={() => setCreating(false)} onSaved={(i) => { setCreating(false); setViewing({ id: i.id, pay: false }); refresh(); }} />}
      {bulk && setup && <BulkModal days={setup.settings.alerts.expiryDays} onClose={(changed) => { setBulk(false); if (changed) { setStatus("pending"); refresh(); } }} />}
      {viewing && <InvoiceView key={viewing.id} id={viewing.id} startPaying={viewing.pay} onClose={(changed) => { setViewing(null); if (changed) refresh(); }} />}
    </div>
  );
}

interface Preview { ready: { tenantId: string; name: string; planName: string; expiresAt: string; amount: number }[]; invoiced: number; noPrice: string[] }

function BulkModal({ days, onClose }: { days: number; onClose: (changed: boolean) => void }) {
  const [within, setWithin] = useState(String(days));
  const [p, setP] = useState<Preview | null>(null);
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);

  useEffect(() => {
    const n = ++asked.current;
    const t = setTimeout(async () => {
      try {
        const r = await billing<Preview>("bulkPreview", { withinDays: Number(within) || 0 });
        if (n === asked.current) { setP(r); setOff(new Set()); setError(null); }
      } catch (e) { if (n === asked.current) setError(errorText(e)); }
    }, 300);
    return () => clearTimeout(t);
  }, [within]);

  const chosen = p?.ready.filter((r) => !off.has(r.tenantId)).slice(0, 100) ?? [];
  const total = chosen.reduce((s, r) => s + r.amount, 0);
  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await billing<{ created: number; skipped: number }>("bulkCreate", { tenantIds: chosen.map((c) => c.tenantId), withinDays: Number(within) || 0 });
      notify(`${r.created} invoice(s) created${r.skipped ? `, ${r.skipped} left out (already invoiced)` : ""}. Send them on WhatsApp from the list.`);
      onClose(true);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  return (
    <Modal title="Invoice all ending soon" onClose={() => onClose(false)} width="max-w-2xl">
      <div className="space-y-3 text-sm">
        <div className="max-w-xs"><Field label="Packages ending within (days), and those already ended"><Input type="number" inputMode="numeric" min="0" max="90" value={within} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setWithin(e.target.value)} /></Field></div>
        <FormError message={error} />
        {!p ? <Loading rows={4} /> : (
          <>
            {p.ready.length === 0 ? <p className="rounded-xl bg-neutral-50 p-4 text-neutral-500">No tenant needs an invoice.</p> : (
              <ul className="max-h-[45vh] divide-y divide-neutral-100 overflow-y-auto rounded-xl ring-1 ring-neutral-200">
                {p.ready.map((r) => (
                  <li key={r.tenantId}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-neutral-50">
                      <input type="checkbox" className="h-4 w-4" checked={!off.has(r.tenantId)} onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(r.tenantId); else n.add(r.tenantId); return n; })} />
                      <span className="min-w-0 flex-1"><b className="font-medium">{r.name}</b><span className="block text-xs text-neutral-500">{r.planName} · ends {prettyDate(r.expiresAt)}</span></span>
                      <span className="tabular-nums">{money(r.amount)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {p.invoiced > 0 && <p className="text-xs text-neutral-500">{p.invoiced} tenant(s) already have an unpaid renewal invoice and are left out.</p>}
            {p.noPrice.length > 0 && <p className="text-xs text-amber-800">No package price, invoice these by hand: {p.noPrice.join(", ")}.</p>}
            {p.ready.length - off.size > 100 && <p className="text-xs text-amber-800">100 are created at a time.</p>}
          </>
        )}
        <div className="form-actions">
          <Button onClick={() => onClose(false)}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!chosen.length} onClick={() => void create()}>Create {chosen.length} invoice{chosen.length === 1 ? "" : "s"}{chosen.length ? ` (${money(total)})` : ""}</Button>
        </div>
      </div>
    </Modal>
  );
}
