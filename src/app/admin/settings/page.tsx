"use client";

/** Super Admin > Settings: MAVIN.pk's own details, bank accounts, invoice
 * numbering, tax and print look, expiry warning, and WhatsApp messages. */
import { useCallback, useEffect, useState } from "react";
import { Save } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { FormError } from "@/components/ui/FormError";
import { InvoicePrint } from "@/components/admin/billing/InvoicePrint";
import { Loading, card } from "@/components/admin/billing/shared";
import { billing, errorText } from "@/lib/billingClient";
import { notify } from "@/lib/notify";
import { DesktopPinCard } from "@/components/desktop/DesktopPinCard";
import { INVOICE_TEMPLATES, MESSAGE_KINDS, PLACEHOLDERS, computeTotals, messageFor, parseSettings, type BillingSettings, type PlatformInvoice } from "@/lib/platformBilling";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());

/** An invented invoice, to show how the settings print. */
function sample(s: BillingSettings, day: string): PlatformInvoice {
  const lines = [{ description: "Standard package — 30 days", qty: 1, rate: 3000 }];
  return {
    ...computeTotals(lines, 0, s.invoice.taxPct), lines, id: "sample", number: `${s.invoice.prefix}${String(s.invoice.startNo).padStart(4, "0")}`, tenantId: "sample",
    tenantName: "Sample Pharmacy", tenantOwner: "Owner name", tenantPhone: "0300 0000000", tenantEmail: null, tenantAddress: "Shop address", issueDate: day, dueDate: day,
    planName: "Standard", renewDays: 30, paid: 0, status: "pending", notes: null, renewedTo: null, paidAt: null, cancelReason: null, createdAt: day,
  };
}

export default function AdminSettingsPage() {
  const [saved, setSaved] = useState<BillingSettings | null>(null);
  const [s, setS] = useState<BillingSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const r = await billing<BillingSettings>("settings"); setSaved(r); setS(r); setError(null); } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const dirty = Boolean(s && saved && JSON.stringify(s) !== JSON.stringify(saved));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (!s) {
    return (
      <div><PageHeader title="Settings" />{error ? <div className="space-y-2"><FormError message={error} /><Button onClick={() => void load()}>Try again</Button></div> : <Loading rows={8} />}</div>
    );
  }
  const set = <K extends keyof BillingSettings>(section: K, key: keyof BillingSettings[K], value: string | number) =>
    setS((x) => (x ? { ...x, [section]: { ...x[section], [key]: value } } : x));
  const field = <K extends "company" | "bank">(section: K, key: keyof BillingSettings[K] & string, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}><Input maxLength={200} {...extra} value={String(s[section][key])} onChange={(e) => set(section, key, e.target.value)} /></Field>
  );
  const number = (value: number, onChange: (n: string) => void, extra: React.InputHTMLAttributes<HTMLInputElement>) =>
    <Input type="number" inputMode="decimal" value={String(value)} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => onChange(e.target.value)} {...extra} />;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await billing<BillingSettings>("saveSettings", { settings: s });
      setSaved(r); setS(r);
      notify("Settings saved.");
    } catch (err) { setError(errorText(err)); }
    setBusy(false);
  }

  const preview = parseSettings(s);
  const day = today();
  const h = "text-sm font-semibold text-neutral-900";

  return (
    <>
    <form onSubmit={save} className="space-y-4 pb-4">
      <PageHeader title="Settings" actions={<Button type="submit" variant="primary" loading={busy} disabled={!dirty}><Save size={14} />Save settings</Button>} />
      <FormError message={error} />

      <section className={`${card} space-y-3`}>
        <h2 className={h}>Your business (printed on invoices)</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {field("company", "name", "Business name", { required: true })}
          {field("company", "address", "Address")}
          {field("company", "city", "City")}
          {field("company", "phone", "Phone", { type: "tel", maxLength: 40 })}
          {field("company", "whatsapp", "WhatsApp number", { type: "tel", maxLength: 40 })}
          {field("company", "email", "Email", { type: "email" })}
          {field("company", "website", "Website")}
          {field("company", "ntn", "NTN", { maxLength: 40 })}
          {field("company", "strn", "STRN (sales tax number)", { maxLength: 40 })}
        </div>
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className={h}>Where tenants pay</h2>
        <p className="text-xs text-neutral-500">Printed on unpaid invoices and added to WhatsApp messages where {"{payment}"} stands. Empty ones are left out.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {field("bank", "bankName", "Bank name")}
          {field("bank", "accountTitle", "Account title")}
          {field("bank", "accountNo", "Account number", { maxLength: 60 })}
          {field("bank", "iban", "IBAN", { maxLength: 40 })}
          {field("bank", "jazzcash", "JazzCash number", { type: "tel", maxLength: 40 })}
          {field("bank", "easypaisa", "Easypaisa number", { type: "tel", maxLength: 40 })}
        </div>
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className={h}>Invoices</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Number starts with"><Input maxLength={12} value={s.invoice.prefix} onChange={(e) => set("invoice", "prefix", e.target.value)} /></Field>
          <Field label="First number" hint="Later invoices count up from the highest one.">{number(s.invoice.startNo, (v) => set("invoice", "startNo", v), { min: 1, step: 1 })}</Field>
          <Field label="Due after (days)">{number(s.invoice.dueDays, (v) => set("invoice", "dueDays", v), { min: 0, max: 365, step: 1 })}</Field>
          <Field label="Warn before a package ends (days)">{number(s.alerts.expiryDays, (v) => set("alerts", "expiryDays", v), { min: 1, max: 90, step: 1 })}</Field>
          <Field label="Tax name"><Input maxLength={40} value={s.invoice.taxLabel} onChange={(e) => set("invoice", "taxLabel", e.target.value)} /></Field>
          <Field label="Tax %" hint="0 if no tax is charged.">{number(s.invoice.taxPct, (v) => set("invoice", "taxPct", v), { min: 0, max: 50, step: "any" })}</Field>
          <Field label="Print look">
            <Select value={s.invoice.template} onChange={(e) => set("invoice", "template", e.target.value)}>{INVOICE_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</Select>
          </Field>
        </div>
        <p className="text-xs text-neutral-500">{INVOICE_TEMPLATES.find((t) => t.id === s.invoice.template)?.note}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Terms"><Textarea rows={3} maxLength={800} value={s.invoice.terms} onChange={(e) => set("invoice", "terms", e.target.value)} /></Field>
          <Field label="Line at the bottom"><Textarea rows={3} maxLength={300} value={s.invoice.footer} onChange={(e) => set("invoice", "footer", e.target.value)} /></Field>
        </div>
        <details className="rounded-xl bg-neutral-50 p-3">
          <summary className="cursor-pointer text-sm font-medium text-neutral-700">Preview an invoice (invented tenant)</summary>
          <div className="mt-3 overflow-auto"><div className="mx-auto w-fit bg-white p-4 shadow-sm"><InvoicePrint invoice={sample(preview, day)} payments={[]} settings={preview} template={preview.invoice.template} today={day} /></div></div>
        </details>
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className={h}>WhatsApp messages</h2>
        <p className="text-xs text-neutral-500">These words are filled in: {PLACEHOLDERS.join(" ")}. You can write in English or Urdu. Clearing a message brings the usual one back.</p>
        {MESSAGE_KINDS.map((k) => (
          <div key={k.id} className="grid gap-3 lg:grid-cols-2">
            <Field label={k.label}><Textarea rows={5} maxLength={900} dir="auto" value={s.messages[k.id]} onChange={(e) => set("messages", k.id, e.target.value)} /></Field>
            <div>
              <p className="text-xs font-medium text-neutral-600">How it reads</p>
              <p dir="auto" className="mt-1 whitespace-pre-line rounded-xl bg-emerald-50 p-3 text-sm text-neutral-800 ring-1 ring-emerald-200">
                {messageFor(preview, k.id, day, { name: "Sample Pharmacy", ownerName: "Owner name", planName: "Standard", expiresAt: day }, sample(preview, day))}
              </p>
            </div>
          </div>
        ))}
      </section>

      {dirty && (
        <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl bg-white p-3 shadow-lg ring-1 ring-black/10">
          <span className="mr-auto text-sm font-medium text-amber-800">Changes are not saved yet.</span>
          <Button type="button" onClick={() => setS(saved)}>Discard</Button>
          <Button type="submit" variant="primary" loading={busy}>Save settings</Button>
        </div>
      )}
    </form>
    <div className="pb-16"><DesktopPinCard /></div>
    </>
  );
}
