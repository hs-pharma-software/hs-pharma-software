"use client";

/** A MAVIN.pk invoice to a tenant, as printed. Three looks (Settings). */
import { money, paymentLines, prettyDate, STATE_LABEL, invoiceState, balanceOf, type BillingSettings, type InvoiceTemplate, type PlatformInvoice, type PlatformPayment } from "@/lib/platformBilling";

export interface InvoicePrintProps {
  invoice: PlatformInvoice;
  payments: PlatformPayment[];
  settings: BillingSettings;
  template: InvoiceTemplate;
  today: string;
}

function parts({ invoice: i, settings: s, today }: InvoicePrintProps) {
  const c = s.company;
  const state = invoiceState(i, today);
  return {
    state,
    company: [c.address, c.city].filter(Boolean).join(", "),
    contact: [c.phone && `Phone ${c.phone}`, c.email, c.website].filter(Boolean).join(" · "),
    tax: [c.ntn && `NTN ${c.ntn}`, c.strn && `STRN ${c.strn}`].filter(Boolean).join(" · "),
    pay: paymentLines(s),
    due: balanceOf(i),
  };
}

function Totals({ i, label, small }: { i: PlatformInvoice; label: string; small?: boolean }) {
  const row = (name: string, value: string, strong = false) => (
    <div className={`flex justify-between gap-6 ${strong ? "border-t border-neutral-400 pt-1 font-bold" : ""}`}>
      <span>{name}</span><span className="tabular-nums">{value}</span>
    </div>
  );
  return (
    <div className={`ml-auto space-y-0.5 ${small ? "w-full" : "w-64"}`}>
      {row("Subtotal", money(i.subtotal))}
      {i.discount > 0 && row("Discount", `− ${money(i.discount)}`)}
      {i.tax > 0 && row(`${label} ${i.taxPct}%`, money(i.tax))}
      {row("Total", money(i.total), true)}
      {i.paid > 0 && row("Paid", money(i.paid))}
      {i.status === "pending" && row("Amount due", money(balanceOf(i)), true)}
    </div>
  );
}

export function InvoicePrint(p: InvoicePrintProps) {
  const { invoice: i, settings: s, payments, template } = p;
  const x = parts(p);

  if (template === "receipt") {
    return (
      <div className="w-[72mm] font-mono text-[11px] leading-snug text-black">
        <div className="text-center">
          <p className="text-sm font-bold">{s.company.name}</p>
          {x.company && <p>{x.company}</p>}
          {s.company.phone && <p>{s.company.phone}</p>}
          {x.tax && <p>{x.tax}</p>}
        </div>
        <div className="my-1 border-t border-dashed border-black" />
        <p>Invoice {i.number} · {x.state === "paid" ? "PAID" : STATE_LABEL[x.state]}</p>
        <p>Date {prettyDate(i.issueDate)} · Due {prettyDate(i.dueDate)}</p>
        <p className="font-bold">{i.tenantName}</p>
        {i.tenantPhone && <p>{i.tenantPhone}</p>}
        <div className="my-1 border-t border-dashed border-black" />
        {i.lines.map((l, n) => (
          <div key={n} className="mb-0.5">
            <p>{l.description}</p>
            <p className="flex justify-between"><span>{l.qty} × {money(l.rate)}</span><span>{money(l.qty * l.rate)}</span></p>
          </div>
        ))}
        <div className="my-1 border-t border-dashed border-black" />
        <Totals i={i} label={s.invoice.taxLabel} small />
        {x.pay && x.due > 0 && <p className="mt-1 whitespace-pre-line border-t border-dashed border-black pt-1">{x.pay}</p>}
        {s.invoice.footer && <p className="mt-1 text-center">{s.invoice.footer}</p>}
      </div>
    );
  }

  const modern = template === "modern";
  return (
    <div className="w-[190mm] max-w-full bg-white text-[12px] leading-relaxed text-neutral-900 print:w-full">
      <header className={modern ? "flex items-start justify-between gap-4 rounded-lg bg-[#0b2a6b] p-5 text-white [print-color-adjust:exact] [-webkit-print-color-adjust:exact]" : "flex items-start justify-between gap-4 border-b-2 border-neutral-900 pb-3"}>
        <div>
          <p className="text-2xl font-bold">{s.company.name}</p>
          {x.company && <p>{x.company}</p>}
          {x.contact && <p>{x.contact}</p>}
          {x.tax && <p>{x.tax}</p>}
        </div>
        <div className="text-right">
          <p className="text-xl font-bold tracking-wide">INVOICE</p>
          <p className="font-semibold">{i.number}</p>
          <p>Date: {prettyDate(i.issueDate)}</p>
          <p>Due: {prettyDate(i.dueDate)}</p>
        </div>
      </header>

      <section className="mt-4 flex items-start justify-between gap-4">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Billed to</p>
          <p className="text-base font-semibold">{i.tenantName}</p>
          {i.tenantOwner && <p>{i.tenantOwner}</p>}
          {i.tenantAddress && <p>{i.tenantAddress}</p>}
          {[i.tenantPhone, i.tenantEmail].filter(Boolean).length > 0 && <p>{[i.tenantPhone, i.tenantEmail].filter(Boolean).join(" · ")}</p>}
        </div>
        <div className="text-right">
          {modern && i.status === "pending" ? (
            <>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Amount due</p>
              <p className="text-2xl font-bold tabular-nums">{money(x.due)}</p>
            </>
          ) : null}
          <p className="inline-block rounded border border-neutral-800 px-2 py-0.5 text-sm font-bold uppercase">{STATE_LABEL[x.state]}</p>
        </div>
      </section>

      <table className="mt-4 w-full border-collapse">
        <thead>
          <tr className="border-b border-neutral-800 text-left">
            <th className="py-1 pr-2 font-semibold">Description</th>
            <th className="w-16 py-1 pr-2 text-right font-semibold">Qty</th>
            <th className="w-28 py-1 pr-2 text-right font-semibold">Rate</th>
            <th className="w-28 py-1 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {i.lines.map((l, n) => (
            <tr key={n} className="border-b border-neutral-200 align-top">
              <td className="py-1.5 pr-2">{l.description}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{l.qty}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{money(l.rate)}</td>
              <td className="py-1.5 text-right tabular-nums">{money(l.qty * l.rate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3"><Totals i={i} label={s.invoice.taxLabel} /></div>

      {i.renewDays > 0 && (
        <p className="mt-3">{i.renewedTo ? `Package renewed up to ${prettyDate(i.renewedTo)}.` : `Paying this invoice renews your package for ${i.renewDays} days.`}</p>
      )}
      {payments.length > 0 && (
        <section className="mt-3">
          <p className="font-semibold">Payments received</p>
          {payments.map((r) => <p key={r.id}>{prettyDate(r.paidOn)} · {r.method}{r.reference ? ` (${r.reference})` : ""} · {money(r.amount)}</p>)}
        </section>
      )}
      <section className="mt-4 grid grid-cols-2 gap-4 border-t border-neutral-300 pt-3">
        <div>{x.pay && <><p className="font-semibold">How to pay</p><p className="whitespace-pre-line">{x.pay}</p></>}</div>
        <div>{s.invoice.terms && <><p className="font-semibold">Terms</p><p className="whitespace-pre-line">{s.invoice.terms}</p></>}</div>
      </section>
      {i.status === "cancelled" && <p className="mt-3 font-semibold">Cancelled: {i.cancelReason}</p>}
      {s.invoice.footer && <p className="mt-4 text-center text-neutral-600">{s.invoice.footer}</p>}
    </div>
  );
}
