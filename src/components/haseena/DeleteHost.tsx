"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Trash2, Undo2 } from "lucide-react";
import {
  HOLD_MS, UNDO_MS, cancelDelete, confirmHeld, deleteState, registerDeleteHost, subscribeDeletes, type DeleteAsk,
} from "@/lib/haseena/confirmDelete";

const EMPTY = { asks: [], pending: [] } as ReturnType<typeof deleteState>;

/** The hold-to-delete box and the Undo bar, for the whole app. */
export function DeleteHost() {
  const { asks, pending } = useSyncExternalStore(subscribeDeletes, deleteState, () => EMPTY);
  useEffect(() => registerDeleteHost(), []);
  // Closing the page now would leave the record in place: say so.
  const waiting = pending.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [waiting]);

  return (
    <div className="print:hidden">
      {asks[0] && <HoldDialog key={asks[0].id} ask={asks[0]} />}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-[75] flex flex-col items-center gap-2 md:bottom-5">
        <AnimatePresence initial={false}>
          {pending.map((p) => (
            <motion.div
              key={p.id}
              layout
              initial={{ opacity: 0, y: 20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, transition: { duration: 0.12 } }}
              className="keep-light pointer-events-auto relative w-full max-w-md overflow-hidden rounded-xl bg-neutral-900 text-sm text-white shadow-2xl"
              style={{ background: "#171717" }}
            >
              <div className="flex items-center gap-3 py-2 pl-4 pr-2">
                <Trash2 size={17} className="shrink-0 text-rose-400" aria-hidden="true" />
                <p className="line-clamp-2 min-w-0 flex-1 leading-snug">{p.action} in a few seconds: {p.message}</p>
                <button type="button" onClick={() => cancelDelete(p.id)} className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 font-bold text-amber-300 hover:bg-white/10">
                  <Undo2 size={16} aria-hidden="true" /> Undo
                </button>
              </div>
              <span aria-hidden="true" className="undo-timer absolute inset-x-0 bottom-0 h-1 bg-amber-400" style={{ "--undo-ms": `${UNDO_MS}ms` } as React.CSSProperties} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

function HoldDialog({ ask }: { ask: DeleteAsk }) {
  const [reason, setReason] = useState("");
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const text = useRef(reason);
  useEffect(() => { text.current = reason; }, [reason]);

  const start = () => {
    if (timer.current) return;
    setHint(false);
    setHolding(true);
    timer.current = setTimeout(() => { timer.current = null; confirmHeld(ask.id, text.current.trim()); }, HOLD_MS);
  };
  const stop = () => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
    setHint(true);
  };

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(document.activeElement)) cancel.current?.focus();
    // This box is on top: its keys do not reach a dialog underneath.
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); cancelDelete(ask.id); return; }
      if (e.key !== "Tab" || !box.current) return;
      const items = Array.from(box.current.querySelectorAll<HTMLElement>("input, button"));
      const at = items.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      e.stopImmediatePropagation();
      items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
    };
    window.addEventListener("keydown", keys, true);
    return () => {
      window.removeEventListener("keydown", keys, true);
      if (timer.current) clearTimeout(timer.current);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [ask.id]);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }} className="fixed inset-0 z-[80] flex items-end justify-center bg-black/45 p-3 backdrop-blur-sm sm:items-center">
      <motion.div
        ref={box}
        role="alertdialog"
        aria-modal="true"
        aria-label={ask.message}
        initial={{ opacity: 0, scale: 0.94, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 30 }}
        className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl ring-1 ring-black/5"
      >
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-rose-100 text-rose-600"><Trash2 size={24} aria-hidden="true" /></div>
        <p className="mt-3 whitespace-pre-line break-words text-center text-sm font-medium text-neutral-900">{ask.message}</p>
        {ask.withReason && (
          <input
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason (optional)"
            aria-label="Reason"
            className="mt-3 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-800 outline-none focus:border-[var(--accent)]"
          />
        )}
        <div className="mt-4 flex gap-2">
          <button ref={cancel} type="button" onClick={() => cancelDelete(ask.id)} className="min-h-11 flex-1 rounded-full bg-neutral-100 text-sm font-medium text-neutral-700 hover:bg-neutral-200">Keep</button>
          <button
            type="button"
            onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture?.(e.pointerId); start(); } }}
            onPointerUp={stop}
            onPointerCancel={stop}
            onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); start(); } }}
            onKeyUp={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); stop(); } }}
            onBlur={stop}
            onContextMenu={(e) => e.preventDefault()}
            className={`relative min-h-11 flex-1 touch-none select-none overflow-hidden rounded-full bg-rose-600 text-sm font-semibold text-white ${holding ? "hold-on" : ""}`}
            style={{ "--hold-ms": `${HOLD_MS}ms` } as React.CSSProperties}
          >
            <span aria-hidden="true" className="hold-fill absolute inset-0 bg-rose-900/60" />
            <span className="relative">Hold to {ask.action.toLowerCase()}</span>
          </button>
        </div>
        <p role="status" className="mt-2 h-4 text-center text-xs text-neutral-500">{hint ? "Keep holding the red button until it fills." : ""}</p>
      </motion.div>
    </motion.div>
  );
}
