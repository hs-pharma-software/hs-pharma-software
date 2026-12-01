"use client";

/** Super Admin: a new invoice for one tenant. */
import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { FormError } from "@/components/ui/FormError";
import { billing, errorText } from "@/lib/billingClient";
import { addDays, computeTotals, money, planCharge, prettyDate, type BillingSettings, type BillingTenant, type PlatformInvoice, type Term } from "@/lib/platformBilling";

interface Line { description: string; qty: string; rate: string }

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());

export function InvoiceForm({ tenants, settings, tenantId, onClose, onSaved }: {
  tenants: BillingTenant[]; settings: BillingSettings; tenantId?: string; onClose: () => void; onSaved: (i: PlatformInvoice) => void;
}) {
  const [tid, setTid] = useState(tenantId ?? "");
  const [term, setTerm] = useState<Term>("plan");
  const [lines, setLines] = useState<Line[]>([]);
  const [discount, setDiscount] = useState("");
  const [taxPct, setTaxPct] = useState(String(settings.invoice.taxPct));
  const [issue, setIssue] = useState(today);
  const [due, setDue] = useState(() => addDays(today(), settings.invoice.dueDays));
  const [renewDays, setRenewDays] = useState("0");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tenant = tenants.find((t) => t.id === tid) ?? null;
  const yearly = tenant ? planCharge(tenant, "year") : null;

  /** The line and renewal days of a package choice; "Custom" starts empty. */
  function choose(t: BillingTenant | null, wanted: Term) {
    const c = t ? planCharge(t, wanted === "custom" ? "plan" : wanted) : null;
    const next: Term = wanted === "custom" || !c || c.line.rate <= 0 ? "custom" : wanted;
    setTerm(next);
    if (next === "custom") {
      setLines([{ description: "", qty: "1", rate: "" }]);
      setRenewDays("0");
    } else {
      setLines([{ description: c!.line.description, qty: String(c!.line.qty), rate: String(c!.line.rate) }]);
      setRenewDays(String(c!.days));
    }
  }
  useEffect(() => {
    const t = setTimeout(() => choose(tenants.find((x) => x.id === tenantId) ?? null, "plan"), 0);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- the starting values only

  const parsed = lines.map((l) => ({ description: l.description.trim(), qty: Number(l.qty) || 0, rate: Number(l.rate) || 0 }));
  const totals = computeTotals(parsed, Number(discount) || 0, Number(taxPct) || 0);
  const sorted = useMemo(() => [...tenants].sort((a, b) => a.name.localeCompare(b.name)), [tenants]);
  const set = (n: number, k: keyof Line, v: string) => setLines((all) => all.map((l, i) => (i === n ? { ...l, [k]: v } : l)));
  const renewsTo = tenant && Number(renewDays) > 0
    ? addDays(tenant.expiresAt && tenant.expiresAt.slice(0, 10) > today() ? tenant.expiresAt.slice(0, 10) : today(), Number(renewDays))
    : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!tid) { setError("Choose the tenant."); return; }
    setBusy(true);
    setError(null);
    try {
      onSaved(await billing<PlatformInvoice>("create", { tenantId: tid, term, lines: parsed, discount: Number(discount) || 0, taxPct: Number(taxPct) || 0, issueDate: issue, dueDate: due, renewDays: Number(renewDays) || 0, notes }));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Modal title="New invoice" onClose={onClose} width="max-w-2xl" closeOnEscape={false}>
      <form onSubmit={save} className="space-y-3">
        <Field label="Tenant" required>
          <Select value={tid} required onChange={(e) => { setTid(e.target.value); choose(tenants.find((t) => t.id === e.target.value) ?? null, "plan"); }}>
            <option value="">Choose a tenant…</option>
            {sorted.map((t) => <option key={t.id} value={t.id}>{t.name}{t.planName ? ` — ${t.planName}` : " — no package"}</option>)}
          </Select>
        </Field>
        {tenant && <p className="text-xs text-neutral-500">Package ends {prettyDate(tenant.expiresAt)}{tenant.pending > 0 ? ` · ${money(tenant.pending)} already pending on ${tenant.pendingCount} invoice(s)` : ""}</p>}

        <Field label="Charge for">
          <Select value={term} onChange={(e) => choose(tenant, e.target.value as Term)}>
            {tenant && planCharge(tenant, "plan") && tenant.planPrice > 0 && <option value="plan">Package for {tenant.planDays || 30} days</option>}
            {yearly && <option value="year">Package for 1 year (with yearly discount)</option>}
            <option value="custom">Custom amount</option>
          </Select>
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-neutral-600">Lines</legend>
          {lines.map((l, n) => (
            <div key={n} className="grid grid-cols-[1fr_4.5rem_7rem_auto] items-center gap-2">
              <Input aria-label={`Line ${n + 1} description`} value={l.description} required placeholder="What it is for" onChange={(e) => set(n, "description", e.target.value)} />
              <Input aria-label={`Line ${n + 1} quantity`} type="number" inputMode="decimal" min="0.01" step="any" required value={l.qty} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => set(n, "qty", e.target.value)} />
              <Input aria-label={`Line ${n + 1} rate`} type="number" inputMode="decimal" min="0" step="any" required value={l.rate} placeholder="Rate" onWheel={(e) => e.currentTarget.blur()} onChange={(e) => set(n, "rate", e.target.value)} />
              <button type="button" aria-label={`Remove line ${n + 1}`} disabled={lines.length === 1} onClick={() => setLines((all) => all.filter((_, i) => i !== n))} className="flex h-9 w-9 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 disabled:opacity-30"><Trash2 size={15} /></button>
            </div>
          ))}
          {lines.length < 20 && <Button type="button" onClick={() => setLines((all) => [...all, { description: "", qty: "1", rate: "" }])}><Plus size={14} />Add line</Button>}
        </fieldset>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Discount (Rs)"><Input type="number" inputMode="decimal" min="0" step="any" value={discount} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setDiscount(e.target.value)} /></Field>
          <Field label={`${settings.invoice.taxLabel} %`}><Input type="number" inputMode="decimal" min="0" max="50" step="any" value={taxPct} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setTaxPct(e.target.value)} /></Field>
          <Field label="Invoice date" required><Input type="date" required value={issue} onChange={(e) => { setIssue(e.target.value); if (e.target.value) setDue(addDays(e.target.value, settings.invoice.dueDays)); }} /></Field>
          <Field label="Due date" required><Input type="date" required min={issue} value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        </div>
        <Field label="Days added to the package when paid" hint={renewsTo ? `If paid today, the package runs to ${prettyDate(renewsTo)}.` : "0: paying it changes no package."}>
          <Input type="number" inputMode="numeric" min="0" max="3660" step="1" value={renewDays} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setRenewDays(e.target.value)} />
        </Field>
        <Field label="Note (kept with the invoice)"><Textarea rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>

        <p className="text-right text-sm text-neutral-600" aria-live="polite">
          {totals.discount > 0 || totals.tax > 0 ? `${money(totals.subtotal)} − ${money(totals.discount)} + ${money(totals.tax)} = ` : "Total "}
          <b className="text-lg text-neutral-900">{money(totals.total)}</b>
        </p>
        <FormError message={error} />
        <div className="form-actions">
          <Button type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>Create invoice</Button>
        </div>
      </form>
    </Modal>
  );
}
