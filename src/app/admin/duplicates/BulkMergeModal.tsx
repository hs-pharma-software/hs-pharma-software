"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, GitMerge } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FormError } from "@/components/ui/FormError";
import { notify } from "@/lib/notify";
import type { BulkGroup, BulkPlan, BulkResult, BulkRules, SkipReason } from "@/server/productDuplicates";
import { BATCH, PAGE, check, count, details, msg, useBatches, Running, Finished, type Call } from "./bulkParts";

/** The name-match levels offered for merging many at once. */
export const BULK_LEVELS = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6];

const RULES: { key: keyof BulkRules; label: string }[] = [{ key: "company", label: "Company" }, { key: "barcode", label: "Barcode" }, { key: "packing", label: "Packing" }];
const SKIPPED: Record<SkipReason, string> = {
  numbers: "different numbers in the names", form: "different form", variant: "different name or variant", strength: "different or unclear strength in the description",
  ingredient: "different ingredients", company: "different company", barcode: "different barcode", packing: "different packing",
};
const NOTHING: Record<SkipReason, number> = { numbers: 0, form: 0, variant: 0, strength: 0, ingredient: 0, company: 0, barcode: 0, packing: 0 };

type Chunk = { survivorId: string; mergeIds: string[] }[];
const sizeOf = (c: Chunk) => c.reduce((s, g) => s + g.mergeIds.length, 0);

/** The ticked products, at most BATCH to a call (a large group goes over several calls). */
function chunks(groups: BulkGroup[], off: Set<string>): Chunk[] {
  const out: Chunk[] = [];
  let cur: Chunk = [], n = 0;
  for (const g of groups) {
    const ids = g.merge.map((m) => m.product.id).filter((id) => !off.has(id));
    while (ids.length) {
      const part = ids.splice(0, BATCH - n);
      cur.push({ survivorId: g.keep.id, mergeIds: part });
      n += part.length;
      if (n === BATCH) { out.push(cur); cur = []; n = 0; }
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

const packs = (n: number) => Number(n.toFixed(3)).toLocaleString();
/** What a different pack size does to the merged product's stock: the units stay the same. */
export function Repacked({ from, to, stock }: { from: number; to: number; stock?: number }) {
  if (from === to) return null;
  return (
    <span className="block text-xs font-medium text-sky-800">
      Pack size {from} → {to}{stock ? `: stock ${packs(stock)} packs becomes ${packs((stock * from) / to)} (${packs(stock * from)} units stay)` : ": no stock to convert"}
    </span>
  );
}

/** Super Admin > Duplicate Products > Select all: every product at the chosen name match, ticked, merged in one go.
 * `own`: only businesses' own products that are already in the shared catalogue. */
export function BulkMergeModal({ call, group, catalogue, q, level, own = false, onClose }: {
  call: Call; group: string; catalogue: string; q: string; level: number; own?: boolean; onClose: (changed: boolean) => void;
}) {
  const [minScore, setMinScore] = useState(level);
  // Own products often carry another pack size (imported as 1): it is converted, so it is not a reason to leave them out.
  const [rules, setRules] = useState<BulkRules>({ company: true, barcode: true, packing: !own });
  const [plan, setPlan] = useState<BulkPlan | null>(null);
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const [shown, setShown] = useState(PAGE);
  const [fill, setFill] = useState(true);
  const [sure, setSure] = useState(false);
  const batches = useBatches();
  const { clear, setError } = batches;
  const asked = useRef(0);

  const load = useCallback(async () => {
    const n = ++asked.current;
    setPlan(null); clear(); setOff(new Set()); setShown(PAGE); setSure(false);
    try {
      const r = await call<BulkPlan>("plan", { group, minScore, q, rules, own });
      if (n === asked.current) setPlan(r);
    } catch (e) {
      if (n === asked.current) { setError(msg(e)); setPlan({ groups: [], totalProducts: 0, listedProducts: 0, skipped: NOTHING, leftOut: [], leftOutTotal: 0 }); }
    }
  }, [call, group, minScore, q, rules, own]); // eslint-disable-line react-hooks/exhaustive-deps -- clear and setError only set state
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const selected = (plan?.listedProducts ?? 0) - off.size;
  const allOn = off.size === 0 && selected > 0;
  const toggle = (id: string, on: boolean) => { setOff((s) => { const next = new Set(s); if (on) next.delete(id); else next.add(id); return next; }); setSure(false); };
  const setAll = (on: boolean) => { setOff(on ? new Set() : new Set(plan?.groups.flatMap((g) => g.merge.map((m) => m.product.id)))); setSure(false); };
  const reasons = useMemo(() => plan ? (Object.keys(SKIPPED) as SkipReason[]).filter((k) => plan.skipped[k]).map((k) => `${plan.skipped[k].toLocaleString()} ${SKIPPED[k]}`) : [], [plan]);

  const merge = () => plan && batches.run(chunks(plan.groups, off), sizeOf, (groups) => call<BulkResult>("merge-many", { group, minScore, rules, fillBlanks: fill, groups }));
  const close = () => {
    if (batches.running) { notify("Merging is in progress. Press Stop first."); return; }
    onClose(batches.changed.current);
  };

  return (
    <Modal title={`${own ? "Own products already shared" : "Select all and merge"} — ${catalogue}`} onClose={close} width="max-w-3xl" closeOnEscape={false}>
      {batches.progress ? <Running progress={batches.progress} stopping={batches.stopping} onStop={batches.stopNow} />
        : batches.done ? <Finished done={batches.done} error={batches.error} onClose={close} onAgain={() => void load()} /> : (
          <div className="flex flex-col gap-3 text-sm">
            {own && <p className="text-neutral-600">Products a business added itself that are in the shared catalogue under the same name, strength, form and company. Merging moves the business&apos;s stock, prices and bills to the shared product. Where pack sizes differ, they are converted so the number of units stays the same.</p>}
            {!own && <fieldset className="flex flex-wrap items-center gap-2">
              <legend className="sr-only">Name match</legend>
              <span className="text-neutral-600" aria-hidden="true">Name match</span>
              <div className="flex flex-wrap gap-1 rounded-xl bg-neutral-200/70 p-1">
                {BULK_LEVELS.map((l) => (
                  <button key={l} type="button" aria-pressed={minScore === l} onClick={() => setMinScore(l)}
                    className={`min-h-9 rounded-lg px-3 py-1 font-medium sm:min-h-0 ${minScore === l ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-600 hover:text-neutral-900"}`}>{l === 1 ? "100%" : `${Math.round(l * 100)}% and up`}</button>
                ))}
              </div>
            </fieldset>}
            <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <legend className="sr-only">Leave out when these differ</legend>
              <span className="text-neutral-600" aria-hidden="true">Leave out when these differ:</span>
              {RULES.map((r) => (
                <label key={r.key} className="flex min-h-9 items-center gap-1.5 sm:min-h-0">
                  <input type="checkbox" className={check} checked={rules[r.key]} onChange={(e) => setRules((x) => ({ ...x, [r.key]: e.target.checked }))} />{r.label}
                </label>
              ))}
            </fieldset>
            <p className="text-xs text-neutral-500">Always left out: a different strength or ingredient in the description, different numbers in the names, a different form (tablet, syrup…) and names that differ by a word such as Forte, Plus, XR or &quot;+&quot;.{q ? ` Only products matching "${q}" are listed.` : ""}</p>
            {minScore < 1 && (
              <p className="flex gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-amber-900 ring-1 ring-amber-200">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />Below 100% the spellings differ. Two brand names one letter apart can be different medicines: read the list and untick those.
              </p>
            )}
            <FormError message={batches.error} />

            {plan === null ? (
              <div className="h-48 animate-pulse rounded-xl bg-neutral-100" aria-busy="true"><span className="sr-only">Finding products…</span></div>
            ) : (
              <>
                {reasons.length > 0 && <p className="text-xs text-neutral-500">Pairs left out: {reasons.join(", ")}.</p>}
                {plan.leftOut.length > 0 && (
                  <details className="rounded-xl bg-neutral-50 px-3 py-2 text-xs text-neutral-700 ring-1 ring-neutral-200">
                    <summary className="cursor-pointer font-medium text-neutral-800">See the pairs left out ({plan.leftOut.length < plan.leftOutTotal ? `best ${plan.leftOut.length.toLocaleString()} of ${plan.leftOutTotal.toLocaleString()}` : plan.leftOutTotal.toLocaleString()})</summary>
                    <ul className="mt-2 max-h-[30vh] divide-y divide-neutral-200 overflow-y-auto">
                      {plan.leftOut.map((p) => (
                        <li key={`${p.a.id}|${p.b.id}`} className="py-1.5">
                          <p className="flex flex-wrap items-baseline gap-x-2"><b>{p.a.name}</b><span className="text-neutral-500">{details(p.a)}</span></p>
                          <p className="flex flex-wrap items-baseline gap-x-2"><b>{p.b.name}</b><span className="text-neutral-500">{details(p.b)}</span></p>
                          <p className="text-neutral-500">{Math.floor(p.score * 100)}% match, left out: {SKIPPED[p.reason]}{p.reason === "company" || p.reason === "barcode" || p.reason === "packing" ? " (untick it above to include these)" : ""}</p>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {plan.groups.length === 0 ? <p className="rounded-xl bg-neutral-50 p-4 text-neutral-500">Nothing to merge at this name match.</p> : (
                  <div className="rounded-xl ring-1 ring-neutral-200">
                    <label className="flex min-h-11 items-center gap-2.5 border-b border-neutral-200 bg-neutral-50 px-3 py-2 font-medium">
                      <input type="checkbox" className={check} checked={allOn} ref={(el) => { if (el) el.indeterminate = off.size > 0 && selected > 0; }} onChange={(e) => setAll(e.target.checked)} />
                      <span className="whitespace-nowrap">Select all</span>
                      <span className="ml-auto text-right text-xs font-normal text-neutral-600">{selected.toLocaleString()} of {count(plan.listedProducts, "product")} selected, into {count(plan.groups.length, "kept product")}</span>
                    </label>
                    <ul className="max-h-[40vh] divide-y divide-neutral-100 overflow-y-auto">
                      {plan.groups.slice(0, shown).map((g) => (
                        <li key={g.keep.id} className="px-3 py-2">
                          <p className="flex flex-wrap items-baseline gap-x-2">
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Keep</span>
                            <b className="text-neutral-900">{g.keep.name}</b><span className="text-xs text-neutral-500">{details(g.keep)}</span>
                          </p>
                          {g.keep.description && <p className="text-xs text-neutral-500">{g.keep.description}</p>}
                          {g.merge.map((m) => (
                            <label key={m.product.id} className="flex min-h-9 cursor-pointer items-start gap-2.5 rounded-lg py-1 pl-1 hover:bg-neutral-50">
                              <input type="checkbox" className={`${check} mt-0.5`} checked={!off.has(m.product.id)} onChange={(e) => toggle(m.product.id, e.target.checked)} />
                              <span className={`min-w-0 flex-1 ${off.has(m.product.id) ? "text-neutral-400" : "text-neutral-800"}`}>{m.product.name} <span className="text-xs text-neutral-500">{details(m.product)}</span>
                                {m.product.description && <span className="block text-xs text-neutral-500">{m.product.description}</span>}
                                <Repacked from={m.product.packing} to={g.keep.packing} stock={m.stock} />
                              </span>
                              <span className="shrink-0 text-xs font-medium text-neutral-500">{Math.floor(m.score * 100)}%</span>
                            </label>
                          ))}
                        </li>
                      ))}
                      {plan.groups.length > shown && <li className="flex justify-center py-2"><Button onClick={() => setShown((n) => n + PAGE * 2)}>Show more ({(plan.groups.length - shown).toLocaleString()} left)</Button></li>}
                    </ul>
                  </div>
                )}
                {plan.totalProducts > plan.listedProducts && (
                  <p className="text-xs text-neutral-600">{count(plan.totalProducts, "product")} can be merged. The first {plan.listedProducts.toLocaleString()} are listed: merge them, then press Check again for the next.</p>
                )}
                {plan.groups.length > 0 && (
                  <>
                    <label className="flex items-start gap-2"><input type="checkbox" className={`${check} mt-0.5`} checked={fill} onChange={(e) => setFill(e.target.checked)} />
                      <span>Fill each kept product&apos;s empty fields (barcode, company, generic name, HS code, units) from the merged ones</span></label>
                    <label className="flex items-start gap-2"><input type="checkbox" className={`${check} mt-0.5`} checked={sure} onChange={(e) => setSure(e.target.checked)} />
                      <span>I have checked the list. Every business&apos;s records move to the kept products, and this cannot be undone.</span></label>
                  </>
                )}
              </>
            )}
            <div className="form-actions flex justify-end gap-2 border-t border-neutral-200 pt-3">
              <Button onClick={close}>Cancel</Button>
              <Button variant="primary" disabled={!plan || !sure || selected <= 0} onClick={() => void merge()}>
                {selected > 0 ? <><GitMerge size={14} className="mr-1" />Merge {count(selected, "product")}</> : <><Check size={14} className="mr-1" />Nothing selected</>}
              </Button>
            </div>
          </div>
        )}
    </Modal>
  );
}
