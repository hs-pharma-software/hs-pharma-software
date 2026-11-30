"use client";

/** The parts "Select all" and "Same names" share: sending batch after batch,
 * the progress with Stop, and what was done. */
import { useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FormError } from "@/components/ui/FormError";
import type { BulkResult, DupProduct } from "@/server/productDuplicates";

export type Call = <T>(action: string, body?: Record<string, unknown>) => Promise<T>;

/** Products sent in one call (the server's limit). */
export const BATCH = 100;
/** Groups drawn at first, and added by "Show more". */
export const PAGE = 100;

export const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
export const check = "h-4 w-4 shrink-0 accent-[var(--accent)]";
export const details = (p: DupProduct) =>
  [p.owner === "own" ? `Own product of ${p.tenantName}` : null, p.company, p.barcode, p.unitsSet ? `packing ${p.packing}` : "units not set"].filter(Boolean).join(" · ");

export interface Outcome { merged: number; renamed?: number; moved: number; skipped: BulkResult["skipped"] }
export interface Done extends Outcome { stopped: boolean }

/** Runs the batches one after another, until the end, Stop or an error. */
export function useBatches() {
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const stop = useRef(false);
  const changed = useRef(false);
  const running = progress !== null;
  useEffect(() => () => { stop.current = true; }, []);
  // Leaving the page stops after the batch in progress: ask first.
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  async function run<T>(batches: T[], size: (b: T) => number, send: (b: T) => Promise<Outcome>) {
    const total = batches.reduce((s, b) => s + size(b), 0);
    const sum: Done = { merged: 0, renamed: 0, moved: 0, skipped: [], stopped: false };
    stop.current = false;
    setStopping(false);
    setError(null);
    setProgress({ done: 0, of: total });
    let sent = 0;
    try {
      for (const b of batches) {
        if (stop.current) { sum.stopped = true; break; }
        const r = await send(b);
        sum.merged += r.merged; sum.renamed! += r.renamed ?? 0; sum.moved += r.moved; sum.skipped.push(...r.skipped);
        if (r.merged || r.renamed) changed.current = true;
        sent += size(b);
        setProgress({ done: sent, of: total });
      }
    } catch (e) {
      // The failed batch may have been saved if only its answer was lost.
      changed.current = true;
      sum.stopped = true;
      setError(`Stopped: ${msg(e)} Press "Check again" to see what is left.`);
    }
    setProgress(null);
    setDone(sum);
  }
  return {
    progress, done, error, stopping, changed, running, run, setError,
    stopNow: () => { stop.current = true; setStopping(true); },
    clear: () => { setDone(null); setError(null); },
  };
}

export function Running({ progress, stopping, onStop }: { progress: { done: number; of: number }; stopping: boolean; onStop: () => void }) {
  return (
    <div className="flex flex-col gap-3 py-4 text-sm" aria-live="polite">
      <p className="font-medium text-neutral-900">Saving… {progress.done.toLocaleString()} of {count(progress.of, "product")}</p>
      <div role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={progress.of} aria-valuenow={progress.done} className="h-2.5 overflow-hidden rounded-full bg-neutral-200">
        <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${Math.round((progress.done / Math.max(1, progress.of)) * 100)}%` }} />
      </div>
      <p className="text-neutral-500">Keep this window open. Stop ends after the batch now being saved; what is saved stays saved.</p>
      <div className="flex justify-end"><Button disabled={stopping} onClick={onStop}>{stopping ? "Stopping…" : "Stop"}</Button></div>
    </div>
  );
}

export function Finished({ done, error, onClose, onAgain }: { done: Done; error: string | null; onClose: () => void; onAgain: () => void }) {
  const title = [done.renamed ? `${count(done.renamed, "product")} renamed` : null, `${count(done.merged, "product")} merged`].filter(Boolean).join(", ");
  return (
    <div className="flex flex-col gap-3 text-sm" aria-live="polite">
      <p className="flex items-center gap-2 text-base font-semibold text-neutral-900">
        <CheckCircle2 size={20} className="shrink-0 text-emerald-600" aria-hidden="true" />{title}{done.stopped ? " before stopping" : ""}
      </p>
      <p className="text-neutral-600">{count(done.moved, "record")} moved to the kept products. Each merge is listed under Merged.</p>
      {done.skipped.length > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200">
          <p className="font-medium">{count(done.skipped.length, "product")} left unchanged:</p>
          <ul className="mt-1 max-h-40 overflow-y-auto text-xs">{done.skipped.map((s, i) => <li key={`${s.id}-${i}`}>{s.name}: {s.reason}</li>)}</ul>
        </div>
      )}
      <FormError message={error} />
      <div className="form-actions flex justify-end gap-2 border-t border-neutral-200 pt-3">
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" onClick={onAgain}>Check again</Button>
      </div>
    </div>
  );
}
