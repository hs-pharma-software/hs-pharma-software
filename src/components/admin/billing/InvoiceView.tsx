"use client";

/** Super Admin: one invoice — print it, send it on WhatsApp, record or remove
 * a payment, or cancel it. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Ban, MessageCircle, Printer, Undo2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { FormError } from "@/components/ui/FormError";
import { notify } from "@/lib/notify";
import { printDirect } from "@/lib/print";
import { billing, errorText, openWhatsApp } from "@/lib/billingClient";
import {
  INVOICE_TEMPLATES, PAYMENT_METHODS, balanceOf, messageFor, money, prettyDate,
  type BillingSettings, type BillingTenant, type InvoiceTemplate, type PlatformInvoice, type PlatformPayment,
} from "@/lib/platformBilling";
import { InvoicePrint } from "./InvoicePrint";
import { Loading } from "./shared";

interface Detail { invoice: PlatformInvoice; payments: PlatformPayment[]; settings: BillingSettings; tenant: BillingTenant | null }
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());

export function InvoiceView({ id, startPaying = false, onClose }: { id: string; startPaying?: boolean; onClose: (changed: boolean) => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [template, setTemplate] = useState<InvoiceTemplate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState(startPaying);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>("Bank transfer");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [busy, setBusy] = useState(false);
  /** Removing a payment or cancelling: the reason is asked first. */
  const [asking, setAsking] = useState<"remove" | "cancel" | null>(null);
  const [why, setWhy] = useState("");
  const changed = useRef(false);
  const area = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await billing<Detail>("invoice", { id });
      setD(r);
      setAmount(String(balanceOf(r.invoice)));
    } catch (e) { setError(errorText(e)); }
  }, [id]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const inv = d?.invoice;
  const look = template ?? d?.settings.invoice.template ?? "classic";

  async function change(run: () => Promise<string>) {
    setBusy(true);
    setError(null);
    try {
      const said = await run();
      changed.current = true;
      await load();
      notify(said);
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }

  const pay = (e: React.FormEvent) => {
    e.preventDefault();
    void change(async () => {
      const r = await billing<{ invoice: PlatformInvoice; renewedTo: string | null }>("pay", { id, amount: Number(amount), method, reference, paidOn });
      setPaying(false);
      setReference("");
      return r.renewedTo ? `Paid. The package now runs to ${prettyDate(r.renewedTo)}.` : r.invoice.status === "paid" ? "Invoice paid." : `Payment saved. ${money(balanceOf(r.invoice))} still pending.`;
    });
  };

  const ask = (what: "remove" | "cancel") => { setAsking(what); setWhy(""); setError(null); };
  function confirmAsked(e: React.FormEvent) {
    e.preventDefault();
    const what = asking, reason = why.trim();
    if (!what || !reason) return;
    void change(async () => {
      if (what === "cancel") {
        await billing("cancel", { id, reason });
        setAsking(null);
        return "Invoice cancelled.";
      }
      const r = await billing<{ renewed: boolean; packageRestored: boolean }>("reversePayment", { id, reason });
      setAsking(null);
      return r.renewed && !r.packageRestored ? "Payment removed. The package was changed since, so its end date stays: check it under Tenants." : "Payment removed.";
    });
  }
  async function whatsapp() {
    if (!d || !inv) return;
    const tenant = d.tenant ?? { name: inv.tenantName, ownerName: inv.tenantOwner, planName: inv.planName, expiresAt: null, phone: inv.tenantPhone };
    const kind = inv.status === "pending" && (inv.paid > 0 || inv.dueDate <= today()) ? "payment" : "invoice";
    const message = messageFor(d.settings, kind, today(), tenant, inv);
    const problem = await openWhatsApp(tenant.phone ?? inv.tenantPhone, message, { tenantId: inv.tenantId, invoiceId: inv.id, kind });
    if (problem) setError(problem);
    else changed.current = true;
  }
  async function print() {
    try { await printDirect(look === "receipt" ? "thermal" : "a4", area.current); } catch (e) { setError(errorText(e)); }
  }

  return (
    <Modal title={inv ? `Invoice ${inv.number}` : "Invoice"} onClose={() => onClose(changed.current)} width="max-w-4xl">
      {!d || !inv ? (error ? <FormError message={error} /> : <Loading rows={5} />) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2 print:hidden">
            <label className="flex items-center gap-2 text-sm text-neutral-600">Print look
              <Select className="!w-auto" value={look} onChange={(e) => setTemplate(e.target.value as InvoiceTemplate)}>
                {INVOICE_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </Select>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void print()}><Printer size={14} />Print or save PDF</Button>
              {inv.status !== "cancelled" && <Button onClick={() => void whatsapp()}><MessageCircle size={14} />WhatsApp</Button>}
              {inv.status === "pending" && !paying && <Button variant="primary" onClick={() => setPaying(true)}>Record payment</Button>}
            </div>
          </div>

          {paying && inv.status === "pending" && (
            <form onSubmit={pay} className="space-y-2 rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-200 print:hidden">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Field label="Amount received (Rs)" required><Input autoFocus type="number" inputMode="decimal" min="0.01" max={balanceOf(inv)} step="any" required value={amount} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setAmount(e.target.value)} /></Field>
                <Field label="Paid by"><Select value={method} onChange={(e) => setMethod(e.target.value)}>{PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</Select></Field>
                <Field label="Reference / receipt no"><Input maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
                <Field label="Date received" required><Input type="date" required max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
              </div>
              <p className="text-xs text-emerald-900">
                {inv.renewDays > 0
                  ? Number(amount) >= balanceOf(inv) ? `This pays the invoice in full and adds ${inv.renewDays} days to the package.` : `A part payment: the package is renewed once the full ${money(balanceOf(inv))} is received.`
                  : "Paying this invoice changes no package."}
              </p>
              <div className="flex justify-end gap-2">
                <Button type="button" onClick={() => setPaying(false)}>Close</Button>
                <Button type="submit" variant="primary" loading={busy}>Save payment</Button>
              </div>
            </form>
          )}
          <FormError message={error} />

          <div className="max-h-[55vh] overflow-auto rounded-xl bg-neutral-100 p-3 print:max-h-none print:overflow-visible print:bg-white print:p-0">
            <div ref={area} className="print-area mx-auto w-fit max-w-full bg-white p-4 shadow-sm print:p-0 print:shadow-none">
              <InvoicePrint invoice={inv} payments={d.payments} settings={d.settings} template={look} today={today()} />
            </div>
          </div>

          {asking && (
            <form onSubmit={confirmAsked} className="space-y-2 rounded-xl bg-rose-50 p-3 ring-1 ring-rose-200 print:hidden">
              <p className="text-sm font-medium text-rose-900">
                {asking === "cancel" ? `Cancel invoice ${inv.number}? It stays in the list as cancelled.` : "Remove the latest payment of this invoice? If it renewed the package, the old end date comes back."}
              </p>
              <Field label="Reason" required><Input autoFocus required maxLength={200} value={why} onChange={(e) => setWhy(e.target.value)} /></Field>
              <div className="flex justify-end gap-2">
                <Button type="button" onClick={() => setAsking(null)}>Keep as it is</Button>
                <Button type="submit" variant="danger" loading={busy} disabled={!why.trim()}>{asking === "cancel" ? "Cancel invoice" : "Remove payment"}</Button>
              </div>
            </form>
          )}
          <div className="flex flex-wrap justify-end gap-2 border-t border-neutral-200 pt-3 print:hidden">
            {!asking && d.payments.length > 0 && <Button onClick={() => ask("remove")}><Undo2 size={14} />Remove last payment</Button>}
            {!asking && inv.status === "pending" && inv.paid === 0 && <Button variant="danger" onClick={() => ask("cancel")}><Ban size={14} />Cancel invoice</Button>}
            <Button onClick={() => onClose(changed.current)}>Close</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
