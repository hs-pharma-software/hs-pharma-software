"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { lastPurchaseRate, type LastRate } from "@/lib/repo/stockLedger";

type Rates = Awaited<ReturnType<typeof lastPurchaseRate>>;

/** What this product was last bought at, shown at the top right of the window
 * while the cursor is in its purchase rate box (as the purchase rate shows on an
 * invoice's quantity box). It goes away when the cursor moves on. */
export function LastRateBubble({ productId, supplierId, purchaseId, perUnit, unit }: {
  productId: string;
  supplierId: string | null;
  /** The purchase being edited, left out of "last". */
  purchaseId: string | null;
  /** Turns a saved rate (per pack) into the line's unit. */
  perUnit: (packRate: number) => number;
  unit: string | null;
}) {
  const [state, setState] = useState<{ key: string; rates: Rates | null; failed: boolean }>({ key: "", rates: null, failed: false });
  const key = `${productId}|${supplierId ?? ""}`;

  useEffect(() => {
    let live = true;
    lastPurchaseRate(productId, supplierId, purchaseId)
      .then((rates) => { if (live) setState({ key, rates, failed: false }); })
      .catch((e) => { console.error("Last purchase rate", e); if (live) setState({ key, rates: null, failed: true }); });
    return () => { live = false; };
  }, [productId, supplierId, purchaseId, key]);

  if (typeof document === "undefined") return null;
  const now = state.key === key ? state : null;
  const line = (r: LastRate) => (
    <>
      <span className="block text-2xl font-bold tabular-nums leading-tight text-neutral-900">{perUnit(r.price).toFixed(2)}</span>
      <span className="block truncate text-[11px] text-neutral-600">{[r.date, r.supplier].filter(Boolean).join(" · ")}</span>
      {(r.bonus > 0 || r.discPct > 0) && <span className="block text-[11px] text-emerald-700">{[r.bonus > 0 ? `bonus ${r.bonus} on ${r.qty}` : "", r.discPct > 0 ? `${r.discPct}% extra off` : ""].filter(Boolean).join(" · ")}</span>}
    </>
  );
  return createPortal(
    <div role="status" aria-live="polite" data-last-rate className="pointer-events-none fixed right-4 top-16 z-[100] w-56 rounded-2xl bg-amber-50 p-3 text-center shadow-xl ring-2 ring-amber-400 print:hidden">
      <span className="block text-[10px] font-bold uppercase tracking-widest text-amber-700">Last purchase rate{unit ? ` / ${unit}` : ""}</span>
      {!now ? <span className="block py-2 text-sm text-neutral-500">Looking it up…</span>
        : now.failed ? <span className="block py-2 text-sm text-rose-700">Could not be read.</span>
        : !now.rates?.latest ? <span className="block py-2 text-sm text-neutral-600">Never bought before.</span>
        : (
          <>
            {line(now.rates.latest)}
            {now.rates.fromSupplier && (
              <div className="mt-2 border-t border-amber-200 pt-1.5">
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-amber-700">From this distributor</span>
                {line(now.rates.fromSupplier)}
              </div>
            )}
          </>
        )}
    </div>,
    document.body
  );
}
