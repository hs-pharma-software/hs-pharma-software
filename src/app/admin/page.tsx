"use client";

/** Super Admin overview: packages ending or ended, money pending and received.
 * Every figure filters the list below; each tenant can be messaged or invoiced
 * from its row. */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FilePlus2, MessageCircle, RefreshCw, Search } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { BreakdownWheel, TrendBars } from "@/components/ui/charts";
import { InvoiceForm } from "@/components/admin/billing/InvoiceForm";
import { InvoiceView } from "@/components/admin/billing/InvoiceView";
import { DaysPill, Loading, Tile, card, td, th, typeLabel } from "@/components/admin/billing/shared";
import { billing, errorText, openWhatsApp } from "@/lib/billingClient";
import { notify } from "@/lib/notify";
import { BUCKET_LABEL, daysLeft, expiryBucket, messageFor, money, prettyDate, type BillingSettings, type BillingTenant, type ExpiryBucket, type MessageKind } from "@/lib/platformBilling";

interface Overview {
  today: string; tenants: BillingTenant[]; totals: { pendingCount: number; pending: number; overdueCount: number; overdue: number };
  revenue: { month: string; amount: number }[]; accounts: { active: number; inactive: number }; plans: number; settings: BillingSettings;
}
type Filter = "attention" | "expired" | "week" | "soon" | "ok" | "pending" | "overdue" | "all";

const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const SHOWN = 50;

export default function AdminOverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("attention");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(SHOWN);
  const [invoicing, setInvoicing] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await billing<Overview>("overview")); setError(null); } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const rows = useMemo(() => (data?.tenants ?? []).map((t) => ({ ...t, bucket: expiryBucket(t, data!.today, data!.settings.alerts.expiryDays) })), [data]);
  const count = (b: ExpiryBucket) => rows.filter((r) => r.bucket === b).length;
  const matches = (r: (typeof rows)[number]) =>
    filter === "all" ? true
      : filter === "attention" ? ["expired", "week", "soon"].includes(r.bucket) || (r.bucket !== "inactive" && r.overdue > 0)
        : filter === "pending" ? r.pending > 0 : filter === "overdue" ? r.overdue > 0 : r.bucket === filter;
  const list = rows
    .filter((r) => matches(r) && `${r.name} ${r.ownerName ?? ""} ${r.phone ?? ""} ${r.planName ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))
    // Soonest to end first (the longest expired at the top); money lists by amount.
    .sort((a, b) => (filter === "pending" || filter === "overdue" ? b.pending - a.pending : (daysLeft(a.expiresAt, data!.today) ?? 1e9) - (daysLeft(b.expiresAt, data!.today) ?? 1e9)));
  const pick = (f: Filter) => { setFilter(f); setShown(SHOWN); };

  async function remind(r: (typeof rows)[number]) {
    const kind: MessageKind = r.bucket === "expired" ? "expired" : r.overdue > 0 || (filter === "pending" && r.pending > 0) ? "payment" : "expiring";
    // A payment reminder names the amount; the newest pending invoice gives its number.
    let invoice = null;
    if (kind === "payment") {
      const found = await billing<{ invoices: { number: string; dueDate: string; status: "pending"; total: number; paid: number; tenantId: string }[] }>("invoices", { status: "pending", q: r.name }).catch(() => null);
      const mine = found?.invoices.filter((i) => i.tenantId === r.id) ?? [];
      invoice = mine.length ? { ...mine[0], number: mine.map((i) => i.number).join(", "), total: r.pending, paid: 0 } : null;
    }
    const problem = await openWhatsApp(r.phone, messageFor(data!.settings, kind, data!.today, r, invoice), { tenantId: r.id, kind });
    if (problem) notify(problem);
    else void load();
  }

  if (error && !data) {
    return (
      <div>
        <PageHeader title="Overview" />
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          The figures could not be loaded: {error} <button type="button" className="font-medium underline" onClick={() => void load()}>Try again</button>
        </div>
      </div>
    );
  }

  const soonDays = data?.settings.alerts.expiryDays ?? 15;
  const receivedThisMonth = data?.revenue.at(-1)?.amount ?? 0;
  const byType = Object.entries(rows.reduce<Record<string, number>>((m, r) => { const k = typeLabel(r.businessType); m[k] = (m[k] ?? 0) + 1; return m; }, {}))
    .map(([label, value]) => ({ label, value }));

  return (
    <div className="space-y-4">
      <PageHeader title="Overview" actions={<><Button onClick={() => void load()}><RefreshCw size={14} />Refresh</Button><Button variant="primary" disabled={!data} onClick={() => setInvoicing("")}><FilePlus2 size={14} />New invoice</Button></>} />
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {!data ? <Loading rows={8} /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Tile label="Expired" value={count("expired")} tone="text-rose-700" note="Package has ended" active={filter === "expired"} onClick={() => pick("expired")} />
            <Tile label="Ends within 7 days" value={count("week")} tone="text-orange-700" note="Remind them now" active={filter === "week"} onClick={() => pick("week")} />
            <Tile label={`Ends in 8–${Math.max(8, soonDays)} days`} value={count("soon")} tone="text-amber-700" note="Warning period (Settings)" active={filter === "soon"} onClick={() => pick("soon")} />
            <Tile label="Running" value={count("ok")} tone="text-emerald-700" note="More time left" active={filter === "ok"} onClick={() => pick("ok")} />
            <Tile label="Pending payments" value={money(data.totals.pending)} note={`${data.totals.pendingCount} unpaid invoice(s)`} active={filter === "pending"} onClick={() => pick("pending")} />
            <Tile label="Overdue" value={money(data.totals.overdue)} tone={data.totals.overdue > 0 ? "text-rose-700" : "text-neutral-900"} note={`${data.totals.overdueCount} past the due date`} active={filter === "overdue"} onClick={() => pick("overdue")} />
          </div>

          <section className={`${card} !p-0`} aria-label="Tenants">
            <div className="flex flex-wrap items-center gap-2 border-b border-neutral-100 p-3">
              <h2 className="mr-auto text-sm font-semibold text-neutral-900">
                {filter === "attention" ? "Needs attention" : filter === "all" ? "All tenants" : filter === "pending" ? "Pending payments" : filter === "overdue" ? "Overdue payments" : BUCKET_LABEL[filter]} ({list.length})
              </h2>
              <Button aria-pressed={filter === "attention"} onClick={() => pick("attention")}>Needs attention</Button>
              <Button aria-pressed={filter === "all"} onClick={() => pick("all")}>All {rows.length}</Button>
              <label className="relative">
                <span className="sr-only">Search tenants</span>
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
                <Input type="search" className="!w-52 !pl-8" placeholder="Name, owner or phone" value={q} onChange={(e) => { setQ(e.target.value); setShown(SHOWN); }} />
              </label>
            </div>
            {list.length === 0 ? <p className="p-6 text-center text-sm text-neutral-500">{filter === "attention" && !q ? "Nothing needs attention: no package is ending and no payment is overdue." : "No tenant here."}</p> : (
              <div className="overflow-x-auto">
                <table className="rt w-full text-sm">
                  <thead><tr className="border-b border-neutral-100"><th className={th}>Tenant</th><th className={th}>Package</th><th className={th}>Ends</th><th className={`${th} text-right`}>Pending</th><th className={th}>Last reminder</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {list.slice(0, shown).map((r) => (
                      <tr key={r.id} className="border-b border-neutral-50">
                        <td className={td} data-label="Tenant"><span className="font-medium text-neutral-900">{r.name}</span><span className="block text-xs text-neutral-500">{[r.ownerName, r.phone, typeLabel(r.businessType)].filter(Boolean).join(" · ")}</span></td>
                        <td className={td} data-label="Package">{r.planName ?? "—"}{r.status === "trial" && <span className="block text-xs text-sky-700">Free trial</span>}</td>
                        <td className={td} data-label="Ends"><span className="block tabular-nums">{prettyDate(r.expiresAt)}</span><DaysPill expiresAt={r.expiresAt} today={data.today} bucket={r.bucket} /></td>
                        <td className={`${td} text-right tabular-nums`} data-label="Pending">{r.pending > 0 ? <><span className="font-medium">{money(r.pending)}</span>{r.overdue > 0 && <span className="block text-xs font-medium text-rose-700">{money(r.overdue)} overdue</span>}</> : "—"}</td>
                        <td className={`${td} text-xs text-neutral-500`} data-label="Last reminder">{r.remindedAt ? prettyDate(r.remindedAt) : "Never"}</td>
                        <td className={`${td} text-right`} data-label="">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <Button onClick={() => void remind(r)} aria-label={`WhatsApp ${r.name}`}><MessageCircle size={14} />WhatsApp</Button>
                            <Button onClick={() => setInvoicing(r.id)} aria-label={`Invoice ${r.name}`}><FilePlus2 size={14} />Invoice</Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {list.length > shown && <div className="flex justify-center p-3"><Button onClick={() => setShown((n) => n + SHOWN)}>Show more ({list.length - shown} left)</Button></div>}
              </div>
            )}
          </section>

          <div className="grid gap-4 lg:grid-cols-3">
            <section className={`${card} lg:col-span-2`}>
              <div className="mb-2 flex items-baseline justify-between gap-2"><h2 className="text-sm font-semibold text-neutral-900">Payments received, last 12 months</h2><span className="text-xs text-neutral-500">This month {money(receivedThisMonth)}</span></div>
              {data.revenue.some((r) => r.amount > 0)
                ? <TrendBars points={data.revenue.map((r) => ({ label: monthName(r.month), value: r.amount }))} format={money} height={140} />
                : <p className="flex h-32 items-center justify-center text-xs text-neutral-400">No payment recorded yet.</p>}
            </section>
            <section className={card}>
              <h2 className="mb-2 text-sm font-semibold text-neutral-900">Tenants by business type</h2>
              <BreakdownWheel data={byType} centerLabel="Tenants" />
            </section>
          </div>
          <p className="text-xs text-neutral-500">
            <Link className="underline" href="/admin/tenants">{rows.length} tenants</Link> · <Link className="underline" href="/admin/plans">{data.plans} subscription plans</Link> · <Link className="underline" href="/admin/users">{data.accounts.active} active logins</Link>
            {data.accounts.inactive > 0 ? ` (${data.accounts.inactive} deactivated)` : ""} · <Link className="underline" href="/admin/billing">All invoices</Link> · <Link className="underline" href="/admin/reports">Reports</Link>
          </p>
        </>
      )}
      {data && invoicing !== null && (
        <InvoiceForm tenants={data.tenants} settings={data.settings} tenantId={invoicing || undefined} onClose={() => setInvoicing(null)}
          onSaved={(i) => { setInvoicing(null); setViewing(i.id); void load(); }} />
      )}
      {viewing && <InvoiceView id={viewing} onClose={(changed) => { setViewing(null); if (changed) void load(); }} />}
    </div>
  );
}
