"use client";

/** Super Admin > Reports: money received, invoices raised, what is pending and
 * how late, packages ending, and tenants by type and package. Print or save
 * as a spreadsheet (CSV). */
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Printer } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { FormError } from "@/components/ui/FormError";
import { Loading, card, td, th, typeLabel } from "@/components/admin/billing/shared";
import { billing, errorText } from "@/lib/billingClient";
import { exportCsv } from "@/lib/csv";
import { printDirect } from "@/lib/print";
import { notify } from "@/lib/notify";
import { STATE_LABEL, addDays, balanceOf, daysLeft, invoiceState, money, prettyDate, round2, type BillingTenant, type PlatformInvoice, type PlatformPayment } from "@/lib/platformBilling";

interface Data {
  from: string; to: string; today: string; payments: (PlatformPayment & { number: string; tenantName: string; planName: string | null })[];
  issued: PlatformInvoice[]; pending: PlatformInvoice[]; tenants: BillingTenant[];
}
type Kind = "received" | "issued" | "pending" | "expiry" | "tenants";
const KINDS: { id: Kind; label: string; dated: boolean }[] = [
  { id: "received", label: "Payments received", dated: true }, { id: "issued", label: "Invoices raised", dated: true },
  { id: "pending", label: "Pending and overdue", dated: false }, { id: "expiry", label: "Packages ending", dated: false }, { id: "tenants", label: "Tenants by type and package", dated: false },
];
interface Table { head: string[]; rows: (string | number)[][]; money: number[]; summary: [string, string][] }

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
const sum = <T,>(list: T[], f: (x: T) => number) => round2(list.reduce((s, x) => s + f(x), 0));
const group = <T,>(list: T[], key: (x: T) => string) => list.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) ?? []), x]), new Map<string, T[]>());

function build(kind: Kind, d: Data, within: number): Table {
  if (kind === "received") {
    return {
      head: ["Date", "Invoice", "Tenant", "Package", "Paid by", "Reference", "Amount"], money: [6],
      rows: d.payments.map((p) => [p.paidOn, p.number, p.tenantName, p.planName ?? "", p.method, p.reference ?? "", p.amount]),
      summary: [["Total received", money(sum(d.payments, (p) => p.amount))], ...[...group(d.payments, (p) => p.method)].map(([m, l]): [string, string] => [m, money(sum(l, (p) => p.amount))])],
    };
  }
  if (kind === "issued") {
    const live = d.issued.filter((i) => i.status !== "cancelled");
    return {
      head: ["Date", "Invoice", "Tenant", "Due", "Status", "Tax", "Total", "Pending"], money: [5, 6, 7],
      rows: d.issued.map((i) => [i.issueDate, i.number, i.tenantName, i.dueDate, STATE_LABEL[invoiceState(i, d.today)], i.tax, i.total, balanceOf(i)]),
      summary: [["Invoices (without cancelled)", String(live.length)], ["Billed", money(sum(live, (i) => i.total))], ["Tax in it", money(sum(live, (i) => i.tax))], ["Still pending", money(sum(live, balanceOf))]],
    };
  }
  if (kind === "pending") {
    const late = (i: PlatformInvoice) => Math.max(0, -(daysLeft(i.dueDate, d.today) ?? 0));
    const bands: [string, (n: number) => boolean][] = [["Not yet due", (n) => n === 0], ["1–7 days late", (n) => n >= 1 && n <= 7], ["8–30 days late", (n) => n >= 8 && n <= 30], ["Over 30 days late", (n) => n > 30]];
    return {
      head: ["Invoice", "Tenant", "Phone", "Due", "Days late", "Total", "Pending"], money: [5, 6],
      rows: d.pending.map((i) => [i.number, i.tenantName, i.tenantPhone ?? "", i.dueDate, late(i), i.total, balanceOf(i)]),
      summary: [["All pending", money(sum(d.pending, balanceOf))], ...bands.map(([name, in_]): [string, string] => [name, money(sum(d.pending.filter((i) => in_(late(i))), balanceOf))])],
    };
  }
  if (kind === "expiry") {
    const last = addDays(d.today, within);
    const list = d.tenants.filter((t) => t.active && t.expiresAt && t.expiresAt.slice(0, 10) <= last).sort((a, b) => a.expiresAt!.localeCompare(b.expiresAt!));
    return {
      head: ["Ends", "Days left", "Tenant", "Owner", "Phone", "Package", "Price"], money: [6],
      rows: list.map((t) => [t.expiresAt!.slice(0, 10), daysLeft(t.expiresAt, d.today) ?? 0, t.name, t.ownerName ?? "", t.phone ?? "", t.planName ?? "", t.planPrice]),
      summary: [["Already ended", String(list.filter((t) => (daysLeft(t.expiresAt, d.today) ?? 0) < 0).length)], [`Ending within ${within} days`, String(list.filter((t) => (daysLeft(t.expiresAt, d.today) ?? 0) >= 0).length)], ["One renewal each", money(sum(list, (t) => t.planPrice))]],
    };
  }
  const rows = [...group(d.tenants, (t) => `${typeLabel(t.businessType)}|${t.planName ?? "No package"}`)].map(([k, l]) => {
    const [type, plan] = k.split("|");
    const ended = l.filter((t) => t.active && (daysLeft(t.expiresAt, d.today) ?? 0) < 0).length;
    return [type, plan, l.length, l.filter((t) => t.active).length - ended, ended, l.filter((t) => !t.active).length, sum(l, (t) => t.pending)] as (string | number)[];
  }).sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
  return {
    head: ["Business type", "Package", "Tenants", "Running", "Expired", "Switched off", "Pending"], money: [6], rows,
    summary: [["Tenants", String(d.tenants.length)], ["Switched on", String(d.tenants.filter((t) => t.active).length)], ["Pending", money(sum(d.tenants, (t) => t.pending))]],
  };
}

export default function AdminReportsPage() {
  const [kind, setKind] = useState<Kind>("received");
  const [from, setFrom] = useState(() => `${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [within, setWithin] = useState("30");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);

  const load = useCallback(async () => {
    if (!from || !to) return;
    const n = ++asked.current;
    try {
      const r = await billing<Data>("reports", { from, to });
      if (n === asked.current) { setData(r); setError(null); }
    } catch (e) { if (n === asked.current) setError(errorText(e)); }
  }, [from, to]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const meta = KINDS.find((k) => k.id === kind)!;
  const table = data ? build(kind, data, Math.max(0, Number(within) || 0)) : null;
  const heading = `${meta.label}${meta.dated && data ? `, ${prettyDate(data.from)} to ${prettyDate(data.to)}` : data ? `, as on ${prettyDate(data.today)}` : ""}`;
  const range = (a: string, b: string) => { setFrom(a); setTo(b); };
  const now = today();
  const lastMonthEnd = addDays(`${now.slice(0, 7)}-01`, -1);
  const shownValue = (v: string | number, c: number) => (table!.money.includes(c) ? money(Number(v)) : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? prettyDate(String(v)) : v);

  return (
    <div className="space-y-4">
      <PageHeader title="Reports" actions={<>
        <Button disabled={!table?.rows.length} onClick={() => exportCsv(`mavin-${kind}-${now}.csv`, table!.head, table!.rows)}><Download size={14} />Save as spreadsheet</Button>
        <Button variant="primary" disabled={!table} onClick={() => void printDirect("a4").catch((e) => notify(errorText(e)))}><Printer size={14} />Print or save PDF</Button>
      </>} />
      <div role="tablist" aria-label="Report" className="flex flex-wrap gap-1 rounded-xl bg-neutral-200/70 p-1 print:hidden">
        {KINDS.map((k) => <button key={k.id} type="button" role="tab" aria-selected={kind === k.id} onClick={() => setKind(k.id)} className={`min-h-9 rounded-lg px-3 py-1 text-sm font-medium sm:min-h-0 ${kind === k.id ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-600 hover:text-neutral-900"}`}>{k.label}</button>)}
      </div>
      {meta.dated && (
        <div className="flex flex-wrap items-end gap-2 print:hidden">
          <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
          <Button onClick={() => range(`${now.slice(0, 7)}-01`, now)}>This month</Button>
          <Button onClick={() => range(`${lastMonthEnd.slice(0, 7)}-01`, lastMonthEnd)}>Last month</Button>
          <Button onClick={() => range(`${now.slice(0, 4)}-01-01`, now)}>This year</Button>
        </div>
      )}
      {kind === "expiry" && <div className="max-w-xs print:hidden"><Field label="Ending within (days)"><Input type="number" inputMode="numeric" min="0" max="365" value={within} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setWithin(e.target.value)} /></Field></div>}
      <FormError message={error} />
      {!table ? <Loading rows={6} /> : (
        <div className="print-area space-y-3">
          <h2 className="text-base font-semibold text-neutral-900">{heading}</h2>
          <div className="flex flex-wrap gap-2">
            {table.summary.map(([name, value]) => <div key={name} className={`${card} !p-3`}><p className="text-xs text-neutral-500">{name}</p><p className="text-lg font-bold tabular-nums">{value}</p></div>)}
          </div>
          <div className={`${card} !p-0 overflow-x-auto`}>
            {table.rows.length === 0 ? <p className="p-6 text-center text-sm text-neutral-500">Nothing in this report.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="border-b border-neutral-200">{table.head.map((h, c) => <th key={h} className={`${th} ${table.money.includes(c) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
                <tbody>{table.rows.map((r, n) => <tr key={n} className="border-b border-neutral-50">{r.map((v, c) => <td key={c} className={`${td} ${table.money.includes(c) ? "text-right tabular-nums" : ""}`}>{shownValue(v, c)}</td>)}</tr>)}</tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
