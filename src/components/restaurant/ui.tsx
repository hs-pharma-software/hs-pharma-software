"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "react-qr-code";
import { useIsTauri } from "@/lib/platform";
import { useAuthStore } from "@/store/authStore";
import { businessType } from "@/config/businessTypes";
import { errorText, praServerManaged } from "@/lib/restaurant";
import { tenantsRepo } from "@/lib/repo/tenants";
import { serverJson } from "@/lib/serverMode";
import { praVerifyUrl } from "@/lib/restaurant/praModel";
import { printDirect } from "@/lib/print";
import { restPrinters } from "@/lib/restaurant/printers";
import type { KotRow, OrderItemRow, OrderRow } from "@/lib/restaurant/store";
import { BranchPrintLine } from "@/components/branches/BranchSwitcher";
import { PoweredByFooter } from "@/components/brand/PoweredByFooter";

export const money = (n: number | null | undefined) =>
  `Rs ${(Number(n) || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const ORDER_TYPE_LABEL: Record<string, string> = { dine_in: "Dine-in", takeaway: "Takeaway", delivery: "Delivery" };

export const KITCHEN_BADGE: Record<string, string> = {
  new: "bg-sky-100 text-sky-800",
  sent: "bg-amber-100 text-amber-800",
  preparing: "bg-orange-100 text-orange-800",
  ready: "bg-emerald-100 text-emerald-800",
  served: "bg-neutral-100 text-neutral-600",
  cancelled: "bg-rose-100 text-rose-700 line-through",
};

export const PRA_BADGE: Record<string, string> = {
  not_required: "bg-neutral-100 text-neutral-500",
  pending: "bg-sky-100 text-sky-800",
  queued: "bg-sky-100 text-sky-800",
  submitting: "bg-sky-100 text-sky-800",
  accepted: "bg-emerald-100 text-emerald-800",
  rejected: "bg-rose-100 text-rose-700",
  retry_pending: "bg-amber-100 text-amber-800",
  manual_review: "bg-orange-100 text-orange-800",
  credited: "bg-violet-100 text-violet-800",
};

export function Badge({ cls, children }: { cls?: string; children: React.ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${cls ?? "bg-neutral-100 text-neutral-600"}`}>{children}</span>;
}

/** Restaurant screens only for restaurant tenants inside the desktop app. */
export function RestGuard({ children }: { children: React.ReactNode }) {
  const tauri = useIsTauri();
  const type = useAuthStore((s) => businessType(s.currentTenant?.businessType).id);
  if (!tauri) return <Note tone="amber">Run inside the desktop app to use the restaurant module.</Note>;
  if (type !== "restaurant") return <Note tone="amber">These screens are for Restaurant accounts.</Note>;
  return <>{children}</>;
}

export function Note({ tone = "neutral", children }: { tone?: "neutral" | "amber" | "rose" | "emerald"; children: React.ReactNode }) {
  const cls = {
    neutral: "border-neutral-200 bg-neutral-50 text-neutral-700",
    amber: "border-amber-300 bg-amber-50 text-amber-800",
    rose: "border-rose-200 bg-rose-50 text-rose-700",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
  }[tone];
  return <div className={`rounded-xl border px-4 py-2.5 text-sm ${cls}`}>{children}</div>;
}

/** Loads data with the restaurant store; `reload` re-runs it. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const ref = useRef(loader);
  useEffect(() => {
    ref.current = loader;
  });
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await ref.current());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading, reload, setData };
}

/** Runs an action and reports its error text. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Resolves to the result, `true` for actions that return nothing, or
   * `undefined` when the action failed (error text in `error`). */
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      const value = await fn();
      return value === undefined ? (true as T) : value;
    } catch (e) {
      setError(errorText(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

// ── Printing ──────────────────────────────────────────────────────────

export interface ReceiptData {
  order: OrderRow;
  items: OrderItemRow[];
  /** pntn: Punjab sales tax registration number; branchAddress: the branch's (PRA receipt findings). */
  business: { name: string; address?: string | null; phone?: string | null; pntn?: string | null; branchAddress?: string | null };
  /** PRA texts once approved: the current QR link (with {fiscal}) and the outage wording. */
  pra?: { qrTemplate?: string | null; outageText?: string | null } | null;
  tableName: string | null;
  change?: number;
  duplicate?: boolean;
}

export interface KotData {
  kot: KotRow;
  items: OrderItemRow[];
  order: OrderRow;
  tableName: string | null;
  reprint: boolean;
  copy: number;
}

const mods = (i: OrderItemRow): string[] => {
  try {
    return JSON.parse(i.modifiers ?? "[]") as string[];
  } catch {
    return [];
  }
};

const fmtTime = (s: string | null) => (s ? new Date(s).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" }) : "");

/** The business details a receipt needs: name and phone, the branch's address and the PRA
 * registration number (PNTN) and texts when MAVIN's server fiscalises for this business. */
export function useReceiptBusiness(): { business: ReceiptData["business"]; pra: ReceiptData["pra"] } {
  const tenant = useAuthStore((s) => s.currentTenant);
  const [v, setV] = useState<{ business: ReceiptData["business"]; pra: ReceiptData["pra"] }>({ business: { name: tenant?.name ?? "Restaurant" }, pra: null });
  useEffect(() => {
    if (!tenant?.id) return;
    let live = true;
    void (async () => {
      const t = await tenantsRepo.get(tenant.id).catch(() => null);
      const s = (await praServerManaged().catch(() => false))
        ? await serverJson<{ result: { receipt: { pntn: string | null; branchAddress: string | null; qrTemplate: string | null; outageText: string | null } | null } }>("/api/pra/", { action: "status" }).then((r) => r.result.receipt).catch(() => null)
        : null;
      if (!live) return;
      setV({
        business: { name: t?.name ?? tenant.name ?? "Restaurant", address: t?.address, phone: t?.phone, pntn: s?.pntn ?? null, branchAddress: s?.branchAddress ?? null },
        pra: s ? { qrTemplate: s.qrTemplate, outageText: s.outageText } : null,
      });
    })();
    return () => { live = false; };
  }, [tenant?.id, tenant?.name]);
  return v;
}

export function ReceiptView({ data }: { data: ReceiptData }) {
  const { order, items, business } = data;
  const lines = items.filter((i) => !i.parent_item_id && i.kitchen_status !== "cancelled");
  const comps = (id: string) => items.filter((i) => i.parent_item_id === id);
  const pays = order.payments ? (JSON.parse(order.payments) as { method: string; amount: number }[]) : [];
  const offers = order.offers ? (JSON.parse(order.offers) as { applied?: { code: string; name: string; discountPaisa: number }[]; manualDiscount?: number }) : null;
  const credit = !!order.refund_of;
  const row = (label: string, value: string, bold = false) => (
    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: bold ? 700 : 400 }}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
  return (
    <div style={{ width: "74mm", fontFamily: "Arial, sans-serif", fontSize: 11, color: "#000", lineHeight: 1.35 }}>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{business.name}</div>
        {(business.branchAddress || business.address) && <div>{business.branchAddress || business.address}</div>}
        {business.phone && <div>Ph: {business.phone}</div>}
        {business.pntn && <div>PRA PNTN: {business.pntn}</div>}
        <div style={{ marginTop: 4, fontWeight: 700, letterSpacing: 1 }}>{credit ? "CREDIT NOTE / REFUND" : "SALES INVOICE"}</div>
        {data.duplicate && <div style={{ fontWeight: 700 }}>*** DUPLICATE ***</div>}
      </div>
      <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
      {row(`Invoice #${order.invoice_no ?? "-"}`, fmtTime(order.invoiced_at))}
      {row(ORDER_TYPE_LABEL[order.order_type] + (data.tableName ? ` · ${data.tableName}` : ""), `Order #${order.order_no}`)}
      {order.cashier_name && row("Cashier", order.cashier_name)}
      {order.customer_name && row("Customer", order.customer_name)}
      {credit && order.notes && <div>{order.notes}</div>}
      <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
      {lines.map((i) => (
        <div key={i.id} style={{ marginBottom: 2 }}>
          <div style={{ fontWeight: 600 }}>{i.name}</div>
          {mods(i).length > 0 && <div style={{ paddingLeft: 8 }}>+ {mods(i).join(", ")}</div>}
          {comps(i.id).map((c) => (
            <div key={c.id} style={{ paddingLeft: 8 }}>
              - {c.qty} x {c.name}
            </div>
          ))}
          {row(`  ${i.qty} x ${i.unit_price.toFixed(2)}`, i.line_total.toFixed(2))}
        </div>
      ))}
      <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
      {row("Total", order.gross.toFixed(2))}
      {(offers?.applied ?? []).map((o) => row(`Offer ${o.code}`, `-${(o.discountPaisa / 100).toFixed(2)}`))}
      {offers?.manualDiscount ? row("Discount", `-${offers.manualDiscount.toFixed(2)}`) : null}
      {!offers && order.discount > 0 && row("Discount", `-${order.discount.toFixed(2)}`)}
      {order.service_charge > 0 && row("Service charge", order.service_charge.toFixed(2))}
      {order.tax > 0 && row("Amount before tax", (order.total - order.tax).toFixed(2))}
      {order.tax > 0 && row(`Sales tax (${order.tax_rate}%)`, order.tax.toFixed(2))}
      {row(credit ? "Refund total" : "Grand total", order.total.toFixed(2), true)}
      {pays.map((p, i) => (
        <div key={i}>{row(`Paid (${p.method})`, Number(p.amount).toFixed(2))}</div>
      ))}
      {!!data.change && data.change > 0 && row("Change", data.change.toFixed(2))}
      {order.pra_invoice_no && order.pra_status === "accepted" ? (
        <div style={{ textAlign: "center", marginTop: 6 }}>
          <div style={{ fontWeight: 700 }}>PRA Invoice No</div>
          <div style={{ wordBreak: "break-all" }}>{order.pra_invoice_no}</div>
          <div style={{ display: "inline-block", background: "#fff", padding: 3, marginTop: 3 }}>
            <QRCode value={data.pra?.qrTemplate ? data.pra.qrTemplate.replace("{fiscal}", encodeURIComponent(order.pra_invoice_no)) : praVerifyUrl(order.pra_invoice_no)} size={92} />
          </div>
          <div style={{ fontSize: 9 }}>Verify at PRA or the FBR Asaan app</div>
        </div>
      ) : order.pra_status !== "not_required" && data.pra?.outageText ? (
        // Shown only with wording PRA approved; otherwise the receipt carries no PRA claim at all.
        <div style={{ textAlign: "center", marginTop: 6, fontSize: 10 }}>{data.pra.outageText}</div>
      ) : null}
      <div style={{ borderTop: "1px dashed #000", margin: "6px 0 2px" }} />
      <div style={{ textAlign: "center", fontSize: 9 }}>Thank you!</div>
    </div>
  );
}

export function KotView({ data }: { data: KotData }) {
  const { kot, items, order, tableName } = data;
  return (
    <div style={{ width: "74mm", fontFamily: "Arial, sans-serif", fontSize: 12, color: "#000", lineHeight: 1.35 }}>
      <div style={{ textAlign: "center", fontWeight: 700, fontSize: 15 }}>KITCHEN ORDER #{kot.kot_no}</div>
      {data.reprint && <div style={{ textAlign: "center", fontWeight: 700 }}>*** REPRINT (copy {data.copy}) ***</div>}
      <div style={{ textAlign: "center" }}>{kot.station}</div>
      <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
        <span>{tableName ? `Table ${tableName}` : ORDER_TYPE_LABEL[order.order_type]}</span>
        <span>Order #{order.order_no}</span>
      </div>
      <div>{fmtTime(kot.created_at)}</div>
      <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
      {items.map((i) => (
        <div key={i.id} style={{ marginBottom: 4 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>
            {i.qty} x {i.name}
          </div>
          {mods(i).length > 0 && <div style={{ paddingLeft: 10 }}>+ {mods(i).join(", ")}</div>}
          {i.notes && <div style={{ paddingLeft: 10, fontStyle: "italic" }}>Note: {i.notes}</div>}
          {i.kitchen_status === "cancelled" && <div style={{ paddingLeft: 10, fontWeight: 700 }}>CANCELLED</div>}
        </div>
      ))}
    </div>
  );
}

export interface SlipData {
  order: OrderRow;
  items: OrderItemRow[];
  business: ReceiptData["business"];
  tableName: string | null;
}

/** The customer's copy of an order that has just gone to the kitchen. Not a bill:
 * discount, tax and the PRA number come on the receipt at payment. */
export function SlipView({ data }: { data: SlipData }) {
  const { order, items, business, tableName } = data;
  const lines = items.filter((i) => !i.parent_item_id && i.kitchen_status !== "cancelled");
  const line = { borderTop: "1px dashed #000", margin: "4px 0" };
  const row = { display: "flex", justifyContent: "space-between" } as const;
  return (
    <div style={{ width: "74mm", fontFamily: "Arial, sans-serif", fontSize: 11, color: "#000", lineHeight: 1.35 }}>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{business.name}</div>
        {business.phone && <div>Ph: {business.phone}</div>}
        <div style={{ marginTop: 4, fontWeight: 700, letterSpacing: 1 }}>CUSTOMER ORDER SLIP</div>
        <div style={{ fontWeight: 700, fontSize: 18 }}>Order #{order.order_no}</div>
        <div style={{ fontWeight: 700 }}>{tableName ? (/^table/i.test(tableName) ? tableName : `Table ${tableName}`) : ORDER_TYPE_LABEL[order.order_type]}</div>
        <div>{fmtTime(new Date().toISOString())}</div>
        {order.customer_name && <div>{order.customer_name}</div>}
      </div>
      <div style={line} />
      {lines.map((i) => (
        <div key={i.id} style={{ marginBottom: 2 }}>
          <div style={{ ...row, gap: 6 }}>
            <span>{i.qty} x {i.name}</span>
            <span>{i.line_total.toFixed(2)}</span>
          </div>
          {mods(i).length > 0 && <div style={{ paddingLeft: 8 }}>+ {mods(i).join(", ")}</div>}
        </div>
      ))}
      <div style={line} />
      <div style={{ ...row, fontWeight: 700 }}>
        <span>Total before tax</span>
        <span>{lines.reduce((s, i) => s + i.line_total, 0).toFixed(2)}</span>
      </div>
      <div style={{ textAlign: "center", marginTop: 6, fontSize: 9 }}>This is not a tax invoice. Your receipt is given at payment.</div>
    </div>
  );
}

type PrintJob =
  | { kind: "receipt"; data: ReceiptData }
  | { kind: "kot"; data: KotData }
  | { kind: "slip"; data: SlipData }
  | { kind: "test"; to: "counter" | "kitchen" };

/** Prints one after another: kitchen tickets on this computer's kitchen printer,
 * receipts and customer slips on its counter printer. */
export function usePrinter() {
  const [job, setJob] = useState<PrintJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const queue = useRef<PrintJob[]>([]);
  const busy = useRef(false);

  const next = useCallback(() => {
    const j = queue.current.shift();
    if (!j) {
      busy.current = false;
      setJob(null);
      return;
    }
    busy.current = true;
    setJob(j);
  }, []);

  useEffect(() => {
    if (!job) return;
    const handle = requestAnimationFrame(() => {
      const chosen = restPrinters();
      const toKitchen = job.kind === "kot" || (job.kind === "test" && job.to === "kitchen");
      void printDirect("thermal", area.current, toKitchen ? chosen.kitchen : chosen.counter)
        .catch((e) => setError(`${toKitchen ? "The kitchen ticket" : "The counter slip"} did not print. ${errorText(e)}`))
        .finally(next);
    });
    return () => cancelAnimationFrame(handle);
  }, [job, next]);

  const print = useCallback(
    (j: PrintJob) => {
      setError(null);
      queue.current.push(j);
      if (!busy.current) next();
    },
    [next]
  );

  const view = (
    <>
      {error && (
        <button type="button" onClick={() => setError(null)} className="fixed bottom-4 left-1/2 z-50 w-[min(92vw,32rem)] -translate-x-1/2 text-left shadow-lg print:hidden">
          <Note tone="rose">{error} (tap to close)</Note>
        </button>
      )}
      {job && (
        <div className="pointer-events-none fixed inset-0 -z-10 opacity-0 print:z-auto print:opacity-100">
          <div ref={area} className="print-area bg-white">
            <BranchPrintLine />
            {job.kind === "receipt" && <ReceiptView data={job.data} />}
            {job.kind === "kot" && <KotView data={job.data} />}
            {job.kind === "slip" && <SlipView data={job.data} />}
            {job.kind === "test" && (
              <div style={{ width: "74mm", fontFamily: "Arial, sans-serif", fontSize: 14, fontWeight: 700, color: "#000", textAlign: "center", padding: "6mm 0" }}>
                TEST PRINT
                <br />
                {job.to === "kitchen" ? "Kitchen printer" : "Counter printer"}
              </div>
            )}
            {(job.kind === "receipt" || job.kind === "slip") && <PoweredByFooter />}
          </div>
        </div>
      )}
    </>
  );

  return { print, view };
}
