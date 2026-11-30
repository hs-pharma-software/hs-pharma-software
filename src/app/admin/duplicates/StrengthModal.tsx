"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FormError } from "@/components/ui/FormError";
import { notify } from "@/lib/notify";
import type { StrengthGroup, StrengthPlan, StrengthResult } from "@/server/productDuplicates";
import { BATCH, PAGE, check, count, details, msg, useBatches, Running, Finished, type Call } from "./bulkParts";

type Item = { keepId: string; newName: string; mergeIds: string[] };
type Chunk = Item[];
const sizeOf = (c: Chunk) => c.reduce((s, i) => s + 1 + i.mergeIds.length, 0);

/** The ticked products, at most BATCH to a call. A name's products go together;
 * a very large one goes over several calls, taking its new name with the last
 * (until then the others still share its old name). */
function chunks(groups: StrengthGroup[], off: Set<string>): Chunk[] {
  const out: Chunk[] = [];
  let cur: Chunk = [];
  const flush = () => { if (cur.length) { out.push(cur); cur = []; } };
  for (const g of groups) {
    const items = g.items.filter((i) => !off.has(i.keep.id))
      .map((i) => ({ keepId: i.keep.id, old: i.keep.name, newName: i.newName, mergeIds: i.merge.map((m) => m.id).filter((id) => !off.has(id)) }))
      .filter((i) => i.mergeIds.length || i.newName !== i.old);
    const whole = sizeOf(items);
    if (sizeOf(cur) + whole > BATCH) flush();
    for (const { old, ...i } of items) {
      const ids = [...i.mergeIds];
      while (ids.length >= BATCH) { flush(); out.push([{ keepId: i.keepId, newName: old, mergeIds: ids.splice(0, BATCH - 1) }]); }
      const last = { keepId: i.keepId, newName: i.newName, mergeIds: ids };
      if (sizeOf(cur) + 1 + ids.length > BATCH) flush();
      cur.push(last);
    }
  }
  flush();
  return out;
}

/** Super Admin > Duplicate Products > Same names: shared products with one name,
 * told apart by the strength in their descriptions and merged where it is the same. */
export function StrengthModal({ call, group, catalogue, q, onClose }: {
  call: Call; group: string; catalogue: string; q: string; onClose: (changed: boolean) => void;
}) {
  const [plan, setPlan] = useState<StrengthPlan | null>(null);
  /** Unticked: a kept product (its rename and merges), or one merged product. */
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
      const r = await call<StrengthPlan>("strength-plan", { group, q });
      if (n === asked.current) setPlan(r);
    } catch (e) {
      if (n === asked.current) { setError(msg(e)); setPlan({ groups: [], totalGroups: 0, totalRenames: 0, totalMerges: 0 }); }
    }
  }, [call, group, q]); // eslint-disable-line react-hooks/exhaustive-deps -- clear and setError only set state
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const items = plan?.groups.flatMap((g) => g.items) ?? [];
  const renames = items.filter((i) => !off.has(i.keep.id) && i.newName !== i.keep.name).length;
  const merges = items.reduce((s, i) => s + (off.has(i.keep.id) ? 0 : i.merge.filter((m) => !off.has(m.id)).length), 0);
  const toggle = (id: string, on: boolean) => { setOff((s) => { const next = new Set(s); if (on) next.delete(id); else next.add(id); return next; }); setSure(false); };
  const setAll = (on: boolean) => { setOff(on ? new Set() : new Set(items.flatMap((i) => [i.keep.id, ...i.merge.map((m) => m.id)]))); setSure(false); };

  const apply = () => plan && batches.run(chunks(plan.groups, off), sizeOf, (part) => call<StrengthResult>("strength-apply", { group, fillBlanks: fill, items: part }));
  const close = () => {
    if (batches.running) { notify("Saving is in progress. Press Stop first."); return; }
    onClose(batches.changed.current);
  };
  const listed = plan?.groups.length ?? 0;
  const what = [renames ? `rename ${renames.toLocaleString()}` : null, merges ? `merge ${merges.toLocaleString()}` : null].filter(Boolean).join(", ");

  return (
    <Modal title={`Same names — ${catalogue}`} onClose={close} width="max-w-3xl" closeOnEscape={false}>
      {batches.progress ? <Running progress={batches.progress} stopping={batches.stopping} onStop={batches.stopNow} />
        : batches.done ? <Finished done={batches.done} error={batches.error} onClose={close} onAgain={() => void load()} /> : (
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-neutral-600">Shared products with the same name. Where their descriptions give different strengths (or forms), each name gets its strength. Products with the same name, strength, form, ingredients and company are merged.{q ? ` Only names matching "${q}" are listed.` : ""}</p>
            <FormError message={batches.error} />
            {plan === null ? (
              <div className="h-48 animate-pulse rounded-xl bg-neutral-100" aria-busy="true"><span className="sr-only">Reading descriptions…</span></div>
            ) : listed === 0 ? <p className="rounded-xl bg-neutral-50 p-4 text-neutral-500">No repeated names to change.</p> : (
              <>
                <p className="text-neutral-500"><b className="text-neutral-800">{count(plan.totalGroups, "name")}</b> to change: {plan.totalRenames.toLocaleString()} to rename, {plan.totalMerges.toLocaleString()} to merge.{plan.totalGroups > listed ? ` The first ${listed.toLocaleString()} names are listed: save them, then press Check again.` : ""}</p>
                <div className="rounded-xl ring-1 ring-neutral-200">
                  <label className="flex min-h-11 items-center gap-2.5 border-b border-neutral-200 bg-neutral-50 px-3 py-2 font-medium">
                    <input type="checkbox" className={check} checked={off.size === 0} ref={(el) => { if (el) el.indeterminate = off.size > 0 && renames + merges > 0; }} onChange={(e) => setAll(e.target.checked)} />
                    <span className="whitespace-nowrap">Select all</span>
                    <span className="ml-auto text-right text-xs font-normal text-neutral-600">{renames.toLocaleString()} to rename, {merges.toLocaleString()} to merge</span>
                  </label>
                  <ul className="max-h-[42vh] divide-y divide-neutral-200 overflow-y-auto">
                    {plan.groups.slice(0, shown).map((g) => (
                      <li key={g.items[0].keep.id} className="px-3 py-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{g.name}</p>
                        {g.items.map((i) => {
                          const on = !off.has(i.keep.id);
                          return (
                            <div key={i.keep.id} className="mt-1">
                              <label className="flex min-h-9 cursor-pointer items-start gap-2.5 rounded-lg py-1 pl-1 hover:bg-neutral-50">
                                <input type="checkbox" className={`${check} mt-0.5`} checked={on} onChange={(e) => toggle(i.keep.id, e.target.checked)} />
                                <span className={`min-w-0 flex-1 ${on ? "text-neutral-900" : "text-neutral-400"}`}>
                                  <b>{i.newName}</b>{" "}
                                  <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800">{i.newName === i.keep.name ? "name kept" : "new name"}</span>{" "}
                                  <span className="text-xs text-neutral-500">{details(i.keep)}</span>
                                  <span className="block text-xs text-neutral-500">{i.keep.description}</span>
                                </span>
                              </label>
                              {i.merge.map((m) => (
                                <label key={m.id} className="ml-7 flex min-h-9 cursor-pointer items-start gap-2.5 rounded-lg py-1 pl-1 hover:bg-neutral-50">
                                  <input type="checkbox" className={`${check} mt-0.5`} disabled={!on} checked={on && !off.has(m.id)} onChange={(e) => toggle(m.id, e.target.checked)} />
                                  <span className={`min-w-0 flex-1 ${on && !off.has(m.id) ? "text-neutral-700" : "text-neutral-400"}`}>
                                    <span className="font-medium">Merge in:</span> {m.name} <span className="text-xs text-neutral-500">{details(m)}</span>
                                    <span className="block text-xs text-neutral-500">{m.description}</span>
                                  </span>
                                </label>
                              ))}
                            </div>
                          );
                        })}
                        {g.left.map((l) => <p key={l.product.id} className="pl-8 text-xs text-amber-800">Left as it is: {l.product.name} ({l.reason})</p>)}
                      </li>
                    ))}
                    {listed > shown && <li className="flex justify-center py-2"><Button onClick={() => setShown((n) => n + PAGE * 2)}>Show more ({(listed - shown).toLocaleString()} left)</Button></li>}
                  </ul>
                </div>
                <label className="flex items-start gap-2"><input type="checkbox" className={`${check} mt-0.5`} checked={fill} onChange={(e) => setFill(e.target.checked)} />
                  <span>Fill each kept product&apos;s empty fields (barcode, company, HS code, units) from the merged ones</span></label>
                <label className="flex items-start gap-2"><input type="checkbox" className={`${check} mt-0.5`} checked={sure} onChange={(e) => setSure(e.target.checked)} />
                  <span>I have checked the list. Every business sees the new names, and merging cannot be undone.</span></label>
              </>
            )}
            <div className="form-actions flex justify-end gap-2 border-t border-neutral-200 pt-3">
              <Button onClick={close}>Cancel</Button>
              <Button variant="primary" disabled={!plan || !sure || !what} onClick={() => void apply()}>
                <Check size={14} className="mr-1" />{what ? `Save: ${what}` : "Nothing selected"}
              </Button>
            </div>
          </div>
        )}
    </Modal>
  );
}
