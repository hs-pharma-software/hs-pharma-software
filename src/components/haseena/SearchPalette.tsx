"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import {
  BedDouble, CalendarDays, CornerDownLeft, FileText, Loader2, Package, Search, Star, Truck, UserRound, Users, UtensilsCrossed, Zap, History, X,
} from "lucide-react";
import { create } from "zustand";
import { useAuthStore } from "@/store/authStore";
import { useAppStore } from "@/store/appStore";
import { useFormTabs } from "@/store/formTabsStore";
import { businessType } from "@/config/businessTypes";
import { usePraContractor } from "@/lib/praClient";
import { KIND_LABELS, searchRecords, type Hit, type HitKind } from "@/lib/haseena/search";
import { actionCommands, matchCommands, pageCommands, type Command } from "@/lib/haseena/commands";
import { readMemory, remember, togglePin, type Memory, type Saved } from "@/lib/haseena/recent";
import { findOnPage } from "@/lib/haseena/findOnPage";
import { familyOf } from "@/lib/haseena/family";
import { setThemeMode, themeMode } from "@/lib/haseena/themeMode";
import { invoiceViewRow } from "@/lib/repo/invoices";
import { InvoiceViewModal } from "@/components/invoices/InvoiceViewModal";
import { DUR, SPRING_PANEL } from "@/lib/motion";
import { VoiceButton } from "./VoiceButton";
import { CameraScanner } from "./CameraScanner";

export const useSearchPalette = create<{ open: boolean; show: () => void; hide: () => void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

/** The search box in the top bar. */
export function SearchTrigger() {
  const show = useSearchPalette((s) => s.show);
  return (
    <>
      <button type="button" onClick={show} className="group hidden h-9 w-full max-w-md items-center gap-2 rounded-full border border-neutral-200 bg-neutral-50 px-3 text-sm text-neutral-400 transition-[border-color,box-shadow] hover:border-[var(--accent)] hover:shadow-[0_0_0_4px_color-mix(in_srgb,var(--accent)_12%,transparent)] md:flex">
        <Search size={16} className="text-neutral-500 transition-transform group-hover:scale-110" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left">Search anything…</span>
        <kbd className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 font-sans text-[10px] font-semibold text-neutral-500">Ctrl K</kbd>
      </button>
      <button type="button" onClick={show} title="Search (Ctrl+K)" aria-label="Search" className="flex h-10 w-10 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 md:hidden">
        <Search size={19} aria-hidden="true" />
      </button>
    </>
  );
}

const KIND_ICON: Record<HitKind, typeof Search> = {
  product: Package, customer: Users, supplier: Truck, invoice: FileText, patient: UserRound, booking: CalendarDays, visit: BedDouble, dish: UtensilsCrossed,
};
const KIND_COLOR: Record<HitKind, string> = {
  product: "bg-emerald-100 text-emerald-700", customer: "bg-sky-100 text-sky-700", supplier: "bg-violet-100 text-violet-700", invoice: "bg-amber-100 text-amber-700",
  patient: "bg-sky-100 text-sky-700", booking: "bg-rose-100 text-rose-700", visit: "bg-violet-100 text-violet-700", dish: "bg-amber-100 text-amber-700",
};
const TONE = { good: "text-emerald-700", warn: "text-amber-700", bad: "text-rose-600" };

const savedOfHit = (hit: Hit): Saved => ({ key: `${hit.kind}:${hit.id}`, type: "hit", hit });
const savedOfCommand = (command: Command): Saved => ({ key: command.id, type: "command", command });

export function SearchPalette() {
  const open = useSearchPalette((s) => s.open);
  const [invoice, setInvoice] = useState<React.ComponentProps<typeof InvoiceViewModal>["row"] | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const s = useSearchPalette.getState();
        if (s.open) s.hide();
        else s.show();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="print:hidden">
      <AnimatePresence>{open && <Panel onInvoice={setInvoice} />}</AnimatePresence>
      {invoice && <InvoiceViewModal row={invoice} onClose={() => setInvoice(null)} />}
    </div>
  );
}

interface Row { saved: Saved; group: string }

function Panel({ onInvoice }: { onInvoice: (row: React.ComponentProps<typeof InvoiceViewModal>["row"]) => void }) {
  const router = useRouter();
  const hide = useSearchPalette((s) => s.hide);
  const tenant = useAuthStore((s) => s.currentTenant);
  const user = useAuthStore((s) => s.currentUser);
  const typeId = businessType(tenant?.businessType).id;
  const pra = usePraContractor();
  const owner = `${tenant?.id ?? ""}:${user?.id ?? ""}`;
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const [memory, setMemory] = useState<Memory>(() => readMemory(owner));
  const [scanning, setScanning] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = query.trim();

  const pages = useMemo(
    () => pageCommands(typeId, tenant?.allowedModules ?? null, user?.permissions ?? null, { pra: pra.integrated, eprocurement: tenant?.eprocurementAllowed === true }),
    [typeId, tenant?.allowedModules, tenant?.eprocurementAllowed, user?.permissions, pra.integrated],
  );
  const actions = useMemo(() => actionCommands(typeId), [typeId]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    const body = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = body;
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, []);

  // Records are looked up a moment after typing stops; older answers are dropped.
  useEffect(() => {
    setActive(0);
    if (typed.length < 2) { setHits([]); setLoading(false); setFailed(false); return; }
    let live = true;
    setLoading(true);
    const timer = setTimeout(() => {
      void searchRecords(typed)
        .then((r) => { if (live) { setHits(r.hits); setFailed(r.failed); } })
        .catch(() => { if (live) { setHits([]); setFailed(true); } })
        .finally(() => { if (live) setLoading(false); });
    }, 220);
    return () => { live = false; clearTimeout(timer); };
  }, [typed]);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    const add = (group: string, items: Saved[]) => items.forEach((saved) => { if (!out.some((r) => r.saved.key === saved.key)) out.push({ saved, group }); });
    if (!typed) {
      add("Pinned", memory.pinned);
      add("Recent", memory.recent);
      add("Quick actions", actions.map(savedOfCommand));
      return out;
    }
    add("Pinned", memory.pinned.filter((s) => (s.type === "hit" ? s.hit.title : s.command.title).toLowerCase().includes(typed.toLowerCase())));
    add("Quick actions", matchCommands(actions, typed, 3).map(savedOfCommand));
    for (const kind of Object.keys(KIND_LABELS) as HitKind[]) add(KIND_LABELS[kind], hits.filter((h) => h.kind === kind).map(savedOfHit));
    add("Pages", matchCommands(pages, typed, 6).map(savedOfCommand));
    return out;
  }, [typed, memory, actions, pages, hits]);

  const at = Math.min(active, Math.max(0, rows.length - 1));
  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at]);

  async function choose(saved: Saved) {
    setMemory(remember(owner, saved));
    if (saved.type === "command") {
      const c = saved.command;
      if (c.run === "scan") return setScanning(true);
      hide();
      if (c.run === "new-invoice" || c.run === "new-purchase") return useFormTabs.getState().openNew(c.run === "new-invoice" ? "invoice" : "purchase");
      if (c.run === "calculator") return useAppStore.getState().setCalculatorOpen(true);
      if (c.run === "dark") return setThemeMode(themeMode() === "dark" ? "light" : "dark");
      if (c.run === "new-expense" || c.run === "new-order") {
        useAppStore.getState().setPendingAction(c.run);
        return router.push(c.run === "new-expense" ? "/expenses" : "/orders");
      }
      if (c.href) router.push(c.href);
      return;
    }
    const hit = saved.hit;
    hide();
    // A shop's bill opens at once.
    if (hit.kind === "invoice" && familyOf(typeId) === "retail") {
      const row = await invoiceViewRow(hit.id).catch(() => null);
      if (row) return onInvoice(row);
    }
    findOnPage(hit.page, hit.find);
    router.push(hit.page);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (query) setQuery(""); else hide(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive(rows.length ? (at + 1) % rows.length : 0); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(rows.length ? (at - 1 + rows.length) % rows.length : 0); }
    else if (e.key === "Enter" && e.target === input.current) { e.preventDefault(); if (rows[at]) void choose(rows[at].saved); }
    else if (e.key === "Tab") { e.preventDefault(); input.current?.focus(); }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: DUR.fast } }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) hide(); }}
      className="fixed inset-0 z-[55] flex items-start justify-center bg-black/40 p-2 backdrop-blur-sm sm:p-6 sm:pt-[10vh]"
      onKeyDown={onKeyDown}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        initial={{ opacity: 0, y: -18, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_PANEL }}
        exit={{ opacity: 0, y: -10, scale: 0.97, transition: { duration: DUR.fast } }}
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/10 sm:max-h-[75vh]"
      >
        <div className="flex shrink-0 items-center gap-1.5 border-b border-neutral-100 px-3 py-2">
          {loading ? <Loader2 size={19} className="shrink-0 animate-spin text-[var(--accent)]" aria-hidden="true" /> : <Search size={19} className="shrink-0 text-neutral-400" aria-hidden="true" />}
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            role="combobox"
            aria-expanded="true"
            aria-controls="hs-search-list"
            aria-activedescendant={rows[at] ? `hs-search-${at}` : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Name, bill number, “Ali balance”, or a page…"
            className="min-w-0 flex-1 bg-transparent px-1 py-2 text-base text-neutral-900 outline-none placeholder:text-neutral-400"
          />
          {query && <button type="button" onClick={() => { setQuery(""); input.current?.focus(); }} aria-label="Clear" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-neutral-400 hover:bg-neutral-100"><X size={16} /></button>}
          <VoiceButton onText={setQuery} />
          <button type="button" onClick={hide} className="shrink-0 rounded-lg border border-neutral-200 px-2 py-1 text-[11px] font-semibold text-neutral-500 hover:bg-neutral-100">Esc</button>
        </div>

        <div ref={list} id="hs-search-list" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
          {failed && <p role="alert" className="mx-3 my-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Some records could not be searched. Check the connection.</p>}
          {rows.length === 0 && !loading && (
            <p className="px-4 py-10 text-center text-sm text-neutral-400">{typed.length < 2 ? "Type two letters or more." : `Nothing found for “${typed}”.`}</p>
          )}
          {rows.map((r, i) => {
            const pinned = memory.pinned.some((p) => p.key === r.saved.key);
            const hit = r.saved.type === "hit" ? r.saved.hit : null;
            const command = r.saved.type === "command" ? r.saved.command : null;
            const Icon = hit ? KIND_ICON[hit.kind] : command!.sub === "Quick action" ? Zap : r.group === "Recent" ? History : CornerDownLeft;
            const on = i === at;
            return (
              <div key={r.saved.key}>
                {rows[i - 1]?.group !== r.group && <p className="px-4 pb-1 pt-2.5 text-[10px] font-bold uppercase tracking-widest text-neutral-400">{r.group}</p>}
                <div data-i={i} onMouseMove={() => setActive(i)} className={`group/row relative mx-1.5 flex items-center rounded-xl ${on ? "bg-[color-mix(in_srgb,var(--accent)_12%,transparent)]" : ""}`}>
                  {on && <span aria-hidden="true" className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-[var(--accent)]" />}
                  <button type="button" id={`hs-search-${i}`} role="option" aria-selected={on} tabIndex={-1} onClick={() => void choose(r.saved)} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 py-1.5 text-left">
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${hit ? KIND_COLOR[hit.kind] : "bg-neutral-100 text-neutral-600"}`}><Icon size={16} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-neutral-900">{hit ? hit.title : command!.title}</span>
                      <span className="block truncate text-xs text-neutral-500">{hit ? hit.sub : command!.sub}</span>
                    </span>
                    {hit && (hit.value || hit.note) && (
                      <span className="shrink-0 text-right">
                        {hit.value && <span className="block text-sm font-semibold tabular-nums text-neutral-900">{hit.value}</span>}
                        {hit.note && <span className={`block text-[11px] font-medium ${hit.tone ? TONE[hit.tone] : "text-neutral-500"}`}>{hit.note}</span>}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => { setMemory(togglePin(owner, r.saved)); input.current?.focus(); }}
                    aria-label={pinned ? "Unpin" : "Pin"}
                    title={pinned ? "Unpin" : "Pin for next time"}
                    className={`me-1 grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-black/5 ${pinned ? "text-amber-500" : "text-neutral-300 opacity-60 group-hover/row:opacity-100"}`}
                  >
                    <Star size={16} fill={pinned ? "currentColor" : "none"} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <p className="hidden shrink-0 gap-4 border-t border-neutral-100 px-4 py-2 text-[11px] text-neutral-400 sm:flex">
          <span>↑ ↓ to move</span><span>Enter to open</span><span>★ to pin</span>
        </p>
      </motion.div>
      {scanning && <CameraScanner onClose={() => setScanning(false)} onCode={(code) => { setScanning(false); setQuery(code); setTimeout(() => input.current?.focus(), 50); }} />}
    </motion.div>
  );
}
