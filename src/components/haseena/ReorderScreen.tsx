"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, Copy, MessageCircle, PackageCheck, Printer, RefreshCw, ShoppingCart } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { FormError } from "@/components/ui/FormError";
import { Skeleton } from "@/components/haseena/Skeleton";
import { useAuthStore } from "@/store/authStore";
import { isTauri, useIsTauri } from "@/lib/platform";
import { localDate } from "@/lib/localDate";
import { notify } from "@/lib/notify";
import { familyOf } from "@/lib/haseena/family";
import { canOpen } from "@/lib/haseena/search";
import { orderText, stockUsage, suggest, WINDOW_DAYS, type Suggestion, type Usage } from "@/lib/haseena/supply";
import { saveOrder } from "@/lib/repo/orders";
import { normalizePhone } from "@/lib/invoiceShare";
import { STANDALONE } from "@/lib/edition";

const COVER = [7, 15, 30, 45];
const card = "rounded-2xl bg-white shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]";
const money = (v: number) => `Rs ${Math.round(v).toLocaleString("en-PK")}`;

interface Group { key: string; supplierId: string | null; name: string; phone: string | null; lines: Suggestion[] }

export function ReorderScreen() {
  const tenant = useAuthStore((s) => s.currentTenant);
  const typeId = tenant?.businessType ?? "";
  const ready = useIsTauri();
  const [items, setItems] = useState<Usage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cover, setCover] = useState(15);
  const [find, setFind] = useState("");
  // The user's own changes: quantity typed, and lines left out.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState<string | null>(null);
  const [ordered, setOrdered] = useState<Set<string>>(new Set());
  const canOrder = familyOf(typeId) === "retail" && canOpen("/orders");

  const load = useCallback(async () => {
    if (!isTauri() || !tenant?.id) return;
    setError(null);
    try {
      setItems(await stockUsage(typeId));
    } catch (e) {
      setItems([]);
      setError(`Could not read the stock: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [tenant?.id, typeId]);
  useEffect(() => { void load(); }, [load]);

  const suggestions = useMemo(() => suggest(items ?? [], cover), [items, cover]);
  const quantity = (s: Suggestion) => (typed[s.id] !== undefined ? Math.max(0, Number(typed[s.id]) || 0) : s.order);
  const groups = useMemo(() => {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const by = new Map<string, Group>();
    for (const s of suggestions) {
      if (words.length && !words.every((w) => `${s.name} ${s.detail} ${s.supplierName ?? ""}`.toLowerCase().includes(w))) continue;
      const key = s.supplierId ?? "";
      let g = by.get(key);
      if (!g) { g = { key, supplierId: s.supplierId, name: s.supplierName ?? "No supplier yet", phone: s.supplierPhone, lines: [] }; by.set(key, g); }
      g.lines.push(s);
    }
    // Suppliers whose goods run out soonest come first.
    return [...by.values()].sort((a, b) => Number(!a.supplierId) - Number(!b.supplierId) || (a.lines[0].daysLeft ?? 9999) - (b.lines[0].daysLeft ?? 9999));
  }, [suggestions, find]);

  const chosen = (g: Group) => g.lines.filter((s) => !left.has(s.id) && quantity(s) > 0);
  const total = groups.reduce((sum, g) => sum + chosen(g).reduce((t, s) => t + s.cost * quantity(s), 0), 0);
  const message = (g: Group) => orderText(tenant?.name ?? "", g.supplierId ? g.name : null, chosen(g).map((s) => ({ name: s.name, order: quantity(s), unit: s.unit })));

  async function createOrder(g: Group) {
    const lines = chosen(g);
    if (!g.supplierId || !lines.length) return;
    setSaving(g.key);
    try {
      const order = await saveOrder(null,
        { supplierId: g.supplierId, orderType: "Smart reorder", advancePayment: 0, paymentMethod: "Cash", description: `Smart reorder for ${cover} days` },
        lines.map((s) => ({ productId: s.id, packing: s.packing, uomId: s.uomId, qty: quantity(s), purchasePrice: s.cost })),
        localDate());
      setOrdered((x) => new Set(x).add(g.key));
      notify(`Saved order #${order.order_no ?? ""} for ${g.name}.`, "success");
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setSaving(null);
    }
  }

  async function copy(g: Group) {
    try { await navigator.clipboard.writeText(message(g)); notify("Copied the order.", "success"); }
    catch { notify("Could not copy. Select the text and copy it yourself.", "error"); }
  }

  function whatsapp(g: Group) {
    const phone = normalizePhone(g.phone ?? "");
    const to = phone.ok ? phone.intl : "";
    window.open(`https://wa.me/${to}?text=${encodeURIComponent(message(g))}`, "_blank", "noopener");
  }

  return (
    <div>
      <PageHeader title="Smart Reorder" actions={<Button onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" />Refresh</Button>} />
      <div className={`${card} mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 p-4 print:hidden`}>
        <div>
          <p className="mb-1 text-xs font-medium text-neutral-500">Keep stock for</p>
          <div role="radiogroup" aria-label="Keep stock for" className="flex gap-1 rounded-full bg-neutral-100 p-1">
            {COVER.map((d) => (
              <button key={d} type="button" role="radio" aria-checked={cover === d} onClick={() => { setCover(d); setTyped({}); }}
                className={`min-h-9 rounded-full px-3 text-sm font-medium ${cover === d ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500"}`}>{d} days</button>
            ))}
          </div>
        </div>
        <div className="min-w-52 flex-1"><p className="mb-1 text-xs font-medium text-neutral-500">Find</p><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Product, company or supplier" aria-label="Find" /></div>
        <div className="text-right"><p className="text-xs text-neutral-500">Estimated cost</p><p className="text-xl font-bold tabular-nums text-neutral-900">{money(total)}</p></div>
      </div>
      <p className="mb-3 text-sm text-neutral-500 print:hidden">Quantities come from what went out in the last {WINDOW_DAYS} days and your reorder levels. Change any number, or untick a line.</p>
      <FormError message={error} className="mb-3" />

      {items === null && ready ? <Skeleton rows={5} label="Working out the order" /> : groups.length === 0 ? (
        <div className={`${card} flex flex-col items-center gap-2 px-4 py-12 text-center`}>
          <PackageCheck size={34} className="text-emerald-600" aria-hidden="true" />
          <p className="font-semibold text-neutral-800">{find ? "Nothing matches." : "Nothing needs ordering."}</p>
          {!find && <p className="text-sm text-neutral-500">Stock covers the next {cover} days at the present speed of sales.</p>}
        </div>
      ) : (
        <div className="print-area flex flex-col gap-4">
          {groups.map((g) => (
            <section key={g.key} className={`${card} overflow-hidden`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-4 py-3">
                <div className="min-w-0">
                  <h2 className="truncate font-semibold text-neutral-900">{g.name}</h2>
                  <p className="text-xs text-neutral-500">{chosen(g).length} of {g.lines.length} lines · {money(chosen(g).reduce((t, s) => t + s.cost * quantity(s), 0))}</p>
                </div>
                <div className="flex flex-wrap gap-2 print:hidden">
                  <Button onClick={() => void copy(g)} disabled={!chosen(g).length}><Copy size={14} aria-hidden="true" />Copy</Button>
                  {!STANDALONE && <Button onClick={() => whatsapp(g)} disabled={!chosen(g).length}><MessageCircle size={14} aria-hidden="true" />WhatsApp</Button>}
                  <Button onClick={() => window.print()}><Printer size={14} aria-hidden="true" />Print</Button>
                  {canOrder && g.supplierId && (ordered.has(g.key)
                    ? <Link href="/orders"><Button><Check size={14} aria-hidden="true" />Saved: see orders</Button></Link>
                    : <Button variant="primary" loading={saving === g.key} disabled={!chosen(g).length || saving !== null} onClick={() => void createOrder(g)}><ShoppingCart size={14} aria-hidden="true" />Save as order</Button>)}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="rt w-full text-sm">
                  <thead><tr className="text-left text-[10px] font-semibold uppercase tracking-widest text-neutral-400">
                    <th className="w-10 px-4 py-2 print:hidden"><span className="sr-only">Include</span></th><th className="px-2 py-2">Product</th><th className="px-2 py-2 text-right">In stock</th>
                    <th className="px-2 py-2 text-right">Out in {WINDOW_DAYS} days</th><th className="px-2 py-2">Lasts</th><th className="px-4 py-2 text-right">Order</th>
                  </tr></thead>
                  <tbody>
                    {g.lines.map((s) => (
                      <tr key={s.id} className={`border-t border-neutral-100 ${left.has(s.id) ? "opacity-45 print:hidden" : ""}`}>
                        <td data-label="Include" className="px-4 py-2 print:hidden">
                          <input type="checkbox" aria-label={`Include ${s.name}`} checked={!left.has(s.id)} onChange={() => setLeft((x) => { const next = new Set(x); if (next.has(s.id)) next.delete(s.id); else next.add(s.id); return next; })} className="h-4 w-4 accent-[var(--accent)]" />
                        </td>
                        <td data-label="" className="rt-title px-2 py-2"><span className="font-medium text-neutral-900">{s.name}</span>{s.detail && <span className="block text-xs capitalize text-neutral-500">{s.detail}</span>}</td>
                        <td data-label="In stock" className="px-2 py-2 text-right tabular-nums">{s.stock} {s.unit}</td>
                        <td data-label={`Out in ${WINDOW_DAYS} days`} className="px-2 py-2 text-right tabular-nums">{Math.round(s.used * 100) / 100}</td>
                        <td data-label="Lasts" className="px-2 py-2">
                          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${s.stock <= 0 ? "bg-rose-100 text-rose-700" : s.daysLeft !== null && s.daysLeft <= 3 ? "bg-amber-100 text-amber-800" : "bg-neutral-100 text-neutral-600"}`}>
                            {s.stock <= 0 ? "Out of stock" : s.daysLeft === null ? "At reorder level" : s.daysLeft === 0 ? "Less than a day" : `${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"}`}
                          </span>
                        </td>
                        <td data-label="Order" className="px-4 py-2 text-right">
                          <Input type="number" min="0" step="any" aria-label={`Quantity of ${s.name}`} value={typed[s.id] ?? String(s.order)} onChange={(e) => setTyped((x) => ({ ...x, [s.id]: e.target.value }))} className="!w-24 text-right" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
