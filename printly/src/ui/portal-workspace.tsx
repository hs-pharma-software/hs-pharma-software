"use client";

/**
 * The parts of the shop's workspace: the left sidebar, the compact top bar, the four quick actions and the live print queue.
 * The portal page puts them together; the full Queue page stays for refunds, print settings and everything else that needs room.
 */
import { Crown, EllipsisVertical, FolderOpen, IdCard, LogOut, MessageCircle, Pause, PanelLeftClose, PanelLeftOpen, Play, Printer, ScanLine, Smartphone, Wifi, WifiOff } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { api, Brand, rupees, useAction, useLoad } from "./client.tsx";

// ── What the Windows app tells the page about phones sending over the shop's Wi-Fi ──
export interface LanState {
  enabled: boolean;
  running: boolean;
  printer: string;
  mode: "approval" | "auto";
  station: string;
  devices: number;
  uploads: { id: string; name: string; from: string; size: number; received: number; live: boolean }[];
  jobs: { id: string; state: string; detail: string; name: string; from: string; bytes: number; copies: number; colour: boolean; duplex: string; pay: string; cash?: number; printer: string; at: number }[];
}
export interface LanBridge {
  state: () => Promise<LanState>;
  release: (id: string, cash?: number) => Promise<void>;
  paidCash: (id: string, cash: number) => Promise<void>;
  reject: (id: string) => Promise<void>;
  markPrinted: (id: string) => Promise<void>;
  pairing: () => Promise<void>;
}

/** Reads the phone-transfer state now and every few seconds. Null outside the Windows app. */
export function useLan(every = 2000) {
  const bridge = typeof window === "undefined" ? undefined : ((window as unknown as { printleyShop?: { lan?: LanBridge } }).printleyShop?.lan);
  const [state, setState] = useState<LanState | null>(null);
  const [error, setError] = useState("");
  const refresh = async () => {
    if (!bridge) return;
    try { setState(await bridge.state()); setError(""); } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => {
    if (!bridge) return;
    void refresh();
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, every);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { bridge, state, error, refresh };
}

export type Section = { id: string; label: string; Icon: typeof Printer; badge?: number };

/** The sections, down the left. It folds to icons, and folds by itself on a narrow window. */
export function SideNav({ items, active, onPick, collapsed, onToggle }: { items: Section[]; active: string; onPick: (id: string) => void; collapsed: boolean; onToggle: () => void }) {
  return (
    <aside className={`ws-side${collapsed ? " folded" : ""}`}>
      <nav aria-label="Sections">
        {items.map(({ id, label, Icon, badge }) => (
          <button key={id} type="button" aria-current={active === id ? "page" : undefined} title={collapsed ? label : undefined} aria-label={collapsed ? label : undefined} onClick={() => onPick(id)}>
            <Icon size={20} aria-hidden />
            <span className="ws-label">{label}</span>
            {badge ? <b className="ws-badge">{badge}</b> : null}
          </button>
        ))}
      </nav>
      <button type="button" className="ws-fold" onClick={onToggle} aria-label={collapsed ? "Show the menu names" : "Fold the menu"} title={collapsed ? "Show the menu names" : "Fold the menu"}>
        {collapsed ? <PanelLeftOpen size={20} aria-hidden /> : <><PanelLeftClose size={20} aria-hidden /><span className="ws-label">Fold menu</span></>}
      </button>
    </aside>
  );
}

/** Shop name, whether it is taking prints, the printer and the phone receiver, in one slim bar. */
export function TopBar({ premium, name, open, paused, canPause, printer, lan, waBridge, waOpen, waCount, onWa, branches, branchId, onBranch, onPause, user, onSignOut }: {
  premium?: boolean; name: string; open: boolean; paused: boolean; canPause: boolean; printer: string; lan: LanState | null;
  waBridge: boolean; waOpen: boolean; waCount: number; onWa: () => void;
  branches: { id: string; name: string }[]; branchId: string; onBranch: (id: string) => void; onPause: () => void; user?: string; onSignOut: () => void;
}) {
  const receiving = lan?.uploads.filter((u) => u.live).length ?? 0;
  const lanText = !lan ? "" : !lan.enabled ? "Phone receiver off" : !lan.running ? "Phone receiver not running" : receiving ? `Receiving ${receiving} ${receiving === 1 ? "file" : "files"}` : lan.devices ? "Phone receiver ready" : "Phone receiver on, no phone paired";
  return (
    <header className="ws-top">
      <Brand />
      <h1 title={name} className={premium ? "gold-name" : undefined}>{premium ? <><span className="crowned"><Crown size={16} aria-label="Premium shop" />{name.charAt(0)}</span>{name.slice(1)}</> : name}</h1>
      {branches.length > 1 && (
        <select value={branchId} onChange={(e) => onBranch(e.target.value)} aria-label="Branch">
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      )}
      <span className={`tag dot ${open ? "good" : "warn"}`}>{open ? "Taking Prints" : paused ? "Paused" : "Not taking prints"}</span>
      {printer && <span className="ws-chip" title="The printer chosen on this computer"><Printer size={16} aria-hidden /><span>{printer}</span></span>}
      {lan && <span className={`ws-chip ${lan.enabled && lan.running ? "ok" : "off"}`} title="Phones sending files over the shop's Wi-Fi">{lan.enabled && lan.running ? <Wifi size={16} aria-hidden /> : <WifiOff size={16} aria-hidden />}<span>{lanText}</span></span>}
      <span className="ws-grow" />
      {waBridge && <button type="button" className={waOpen ? "" : "ghost"} onClick={onWa} aria-pressed={waOpen} aria-label="WhatsApp panel" title="Show or hide the WhatsApp panel"><MessageCircle size={18} aria-hidden /><span className="ws-hide-sm">WhatsApp</span>{waCount > 0 && <b className="badge">{waCount}</b>}</button>}
      {canPause && <button type="button" className="ghost" onClick={onPause} title={paused ? "Start taking prints again" : "Stop taking new prints for now"} aria-label={paused ? "Resume taking prints" : "Pause taking prints"}>{paused ? <><Play size={18} aria-hidden /><span className="ws-hide-sm">Resume</span></> : <><Pause size={18} aria-hidden /><span className="ws-hide-sm">Pause</span></>}</button>}
      {user && <span className="muted ws-hide-md">{user}</span>}
      <button type="button" className="ghost" onClick={onSignOut} aria-label="Sign out"><LogOut size={18} aria-hidden /><span className="ws-hide-sm">Sign out</span></button>
    </header>
  );
}

/** Four things a counter does all day, as equal tiles. */
export function QuickActions({ onOpenFile, onReceive, onScan, onPassport, canReceive, canScan }: { onOpenFile: () => void; onReceive: () => void; onScan: () => void; onPassport: () => void; canReceive: boolean; canScan: boolean }) {
  const tile = (Icon: typeof Printer, title: string, about: string, onClick: () => void, disabled = false, why = "") => (
    <button type="button" className="ws-tile" onClick={onClick} disabled={disabled} title={disabled ? why : undefined}>
      <span className="icon-chip solid"><Icon size={24} aria-hidden /></span>
      <span><strong>{title}</strong><small>{disabled ? why : about}</small></span>
    </button>
  );
  return (
    <section aria-label="Quick actions" className="ws-quick">
      {tile(FolderOpen, "Open File", "PDF, picture or Word file from this computer", onOpenFile)}
      {tile(Smartphone, "Receive from Mobile", "Pair a phone and take files over Wi-Fi", onReceive, !canReceive, "Works in the Windows app")}
      {tile(ScanLine, "Scan", "From the scanner on this computer", onScan, !canScan, "Works in the Windows app")}
      {tile(IdCard, "Passport Photos", "Photo sheets at the right size", onPassport)}
    </section>
  );
}

const JOB_WORDS: Record<string, string> = {
  held: "Waiting for payment", queued: "In queue", claimed: "Starting", downloading: "Downloading", submitting: "Sending", submitted: "Sent to printer",
  printing: "Printing", completed: "Printed", needs_attention: "Check the printer", failed: "Failed", cancelled: "Cancelled", expired: "Expired",
};
const LAN_WORDS: Record<string, string> = {
  receiving: "Receiving", awaiting_approval: "Waiting for you", queued: "In queue", on_hold_payment: "Waiting for payment", submitting: "Sending", sent: "Sent to printer",
  printed: "Printed", needs_attention: "Check the printer", cancelled: "Cancelled", rejected: "Rejected",
};

export interface Row {
  key: string;
  name: string;
  source: string;
  size: string;
  printer: string;
  status: string;
  tone: "good" | "warn" | "bad" | "";
  /** 0..1 while a file is still arriving. */
  progress?: number;
  /** Needs the operator now: shown first. */
  urgent: boolean;
  at: number;
  primary?: { label: string; run: () => void; busy?: boolean };
  menu: { label: string; run?: () => void; href?: string; danger?: boolean }[];
}

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

function RowMenu({ items, label }: { items: Row["menu"]; label: string }) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const open = !!pos;
  const box = useRef<HTMLDivElement>(null);
  const setOpen = (on: boolean) => {
    // The list sits on top of the page (fixed), so a short queue panel never cuts it off.
    const r = box.current?.getBoundingClientRect();
    setPos(on && r ? { top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) } : null);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setPos(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setPos(null); };
    const shut = () => setPos(null);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("resize", shut);
    window.addEventListener("scroll", shut, true);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); window.removeEventListener("resize", shut); window.removeEventListener("scroll", shut, true); };
  }, [open]);
  if (!items.length) return null;
  return (
    <div className="ws-menu" ref={box}>
      <button type="button" className="ghost icon" aria-haspopup="menu" aria-expanded={open} aria-label={`More for ${label}`} onClick={() => setOpen(!open)}><EllipsisVertical size={18} aria-hidden /></button>
      {pos && (
        <div role="menu" style={{ top: pos.top, insetInlineEnd: pos.right }}>
          {items.map((m) => m.href
            ? <a key={m.label} role="menuitem" href={m.href} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>{m.label}</a>
            : <button key={m.label} type="button" role="menuitem" className={m.danger ? "danger-text" : ""} onClick={() => { setOpen(false); m.run?.(); }}>{m.label}</button>)}
        </div>
      )}
    </div>
  );
}

/** One row. Only a row whose own values changed is drawn again, so a progress bar moving doesn't redraw the list. */
const QueueRow = memo(function QueueRow({ row }: { row: Row }) {
  return (
    <tr className={row.urgent ? "urgent" : undefined}>
      <td className="ws-name"><strong dir="auto" title={row.name}>{row.name}</strong>{row.progress !== undefined && <progress max={1} value={row.progress} aria-label={`${row.name} arriving`} />}</td>
      <td className="ws-source" title={row.source}>{row.source}</td>
      <td className="ws-num">{row.size}</td>
      <td className="ws-printer" title={row.printer}>{row.printer}</td>
      <td><span className={`tag ${row.tone}`}>{row.status}</span></td>
      <td className="ws-actions">
        {row.primary && <button type="button" onClick={row.primary.run} disabled={row.primary.busy}>{row.primary.label}</button>}
        <RowMenu items={row.menu} label={row.name} />
      </td>
    </tr>
  );
}, (a, b) => {
  const x = a.row, y = b.row;
  return x.key === y.key && x.name === y.name && x.source === y.source && x.size === y.size && x.printer === y.printer && x.status === y.status && x.tone === y.tone && x.progress === y.progress && x.urgent === y.urgent && x.primary?.label === y.primary?.label && x.primary?.busy === y.primary?.busy && x.menu.length === y.menu.length;
});

/**
 * Everything waiting to print, on one list: online orders and files sent by phones over Wi-Fi. "Release to Print" is the big button when a
 * job waits for the operator. A list that is longer than the panel scrolls inside the panel, not the page.
 */
export function LiveQueue({ branch, role, lan, bridge, refreshLan, onOpenQueue }: { branch: string; role: string; lan: LanState | null; bridge?: LanBridge; refreshLan: () => void; onOpenQueue: () => void }) {
  const { data, error, reload } = useLoad<any[]>(`/shop/queue?branch=${branch}`, 5000);
  const action = useAction();
  const money = role !== "counter";
  const printerName = lan?.printer || "Shop printer";
  const send = (path: string, body: unknown) => action.run(async () => { await api(path, { body }); await reload(); });
  const lanDo = (fn: () => Promise<void>) => action.run(async () => { await fn(); refreshLan(); });

  const rows: Row[] = [];
  for (const u of lan?.uploads ?? []) {
    rows.push({ key: `up-${u.id}`, name: u.name || "PDF from a phone", source: `Phone: ${u.from}`, size: mb(u.size), printer: printerName, status: u.live ? `Receiving ${Math.floor((u.received * 100) / u.size)}%` : "Waiting for the phone", tone: u.live ? "" : "warn", progress: u.received / u.size, urgent: false, at: Date.now(), menu: [] });
  }
  for (const j of lan?.jobs ?? []) {
    if (["printed", "cancelled", "rejected"].includes(j.state)) continue;
    const open = ["awaiting_approval", "needs_attention"].includes(j.state);
    const menu: Row["menu"] = [];
    if (j.state === "needs_attention" || j.state === "sent") menu.push({ label: "It printed", run: () => lanDo(() => bridge!.markPrinted(j.id)) });
    if (open || j.state === "queued" || j.state === "on_hold_payment") menu.push({ label: "Reject", danger: true, run: () => confirm(`Remove ${j.name} without printing?`) && lanDo(() => bridge!.reject(j.id)) });
    rows.push({
      key: `lan-${j.id}`, name: j.name, source: `Phone: ${j.from} (offline)`, size: mb(j.bytes), printer: j.printer || printerName,
      status: j.state === "on_hold_payment" ? "Waiting for payment" : LAN_WORDS[j.state] ?? j.state, tone: j.state === "needs_attention" ? "bad" : j.state === "sent" ? "good" : open ? "warn" : "",
      urgent: j.state === "awaiting_approval" || j.state === "needs_attention" || j.state === "on_hold_payment", at: j.at,
      primary: open ? { label: j.state === "needs_attention" ? "Print again" : "Release to Print", run: () => lanDo(() => bridge!.release(j.id)) }
        : j.state === "on_hold_payment" ? { label: "Customer paid cash", run: () => { const v = prompt("How many rupees did the customer pay?", "0"); if (v !== null) void lanDo(() => bridge!.paidCash(j.id, Number(v) || 0)); } } : undefined,
      menu,
    });
  }
  for (const o of data ?? []) {
    const held = o.pay_state === "paid" && o.jobs.some((j: any) => j.state === "held" && !j.by_hand);
    const waits = held || o.pay_state === "awaiting_cash" || o.pay_state === "verifying" || !!o.problem || o.pay_state.startsWith("refund_") || o.jobs.some((j: any) => ["needs_attention", "failed"].includes(j.state));
    if (!waits && o.jobs.every((j: any) => ["completed", "cancelled", "expired"].includes(j.state))) continue;
    o.jobs.forEach((j: any, i: number) => {
      const first = i === 0;
      const state = j.state === "held" && o.pay_state === "paid" ? (j.by_hand ? "Print by hand" : "Paid, not printed yet") : o.pay_state === "awaiting_cash" ? "Waiting for cash" : o.pay_state === "verifying" ? "Check the transfer" : JOB_WORDS[j.state] ?? j.state;
      const bad = ["needs_attention", "failed"].includes(j.state) || o.pay_state.startsWith("refund_");
      const menu: Row["menu"] = [];
      if (j.can_view) menu.push({ label: "View file", href: `/api/shop/jobs/${j.id}/file` });
      menu.push({ label: "Details and print settings", run: onOpenQueue });
      rows.push({
        key: `job-${j.id}`,
        name: j.by_hand ? j.file_name : `Order ${o.collection_code}${j.product === "cnic" ? " · CNIC copy" : j.product === "photos" ? " · passport photos" : ""}`,
        source: `Online · ${o.pay_method === "cash" ? "cash" : o.pay_method === "transfer" ? "transfer" : o.pay_method === "wallet" ? "wallet" : "paid online"}`,
        size: `${j.printed_pages} ${j.printed_pages === 1 ? "page" : "pages"}${j.options?.copies > 1 ? ` × ${j.options.copies}` : ""}`,
        printer: printerName, status: state, tone: bad ? "bad" : j.state === "completed" ? "good" : waits ? "warn" : "",
        urgent: waits, at: new Date(o.created_at).getTime(),
        primary: !first ? undefined : o.pay_state === "awaiting_cash"
          ? { label: "Paid & Print", busy: action.busy, run: () => confirm(`Have you received ${rupees(o.total_paisa)} cash?`) && void send(`/shop/orders/${o.id}/cash`, { amountPaisa: o.total_paisa }) }
          : held ? { label: "Release to Print", busy: action.busy, run: () => void send(`/shop/orders/${o.id}/print`, {}) }
          : bad || o.pay_state === "verifying" || o.problem ? { label: money ? "Open" : "Ask the owner", run: onOpenQueue } : undefined,
        menu,
      });
    });
  }
  rows.sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.at - a.at);

  return (
    <section className="card ws-queue" aria-labelledby="lq-title">
      <div className="row between">
        <h2 id="lq-title">Live print queue{rows.length > 0 && <span className="ws-count">{rows.length}</span>}</h2>
        <button type="button" className="ghost" onClick={onOpenQueue}>Open the full queue</button>
      </div>
      {(error || action.error) && <p className="note bad" role="alert">{error?.message ?? action.error}</p>}
      {!data && !error && !lan ? <div className="skeleton" /> : rows.length === 0 ? (
        <p className="muted ws-empty"><Printer size={18} aria-hidden /> Nothing is waiting. New orders and files from phones appear here by themselves.</p>
      ) : (
        <div className="ws-scroll" tabIndex={0} aria-label="Waiting prints">
          <table className="ws-table">
            <thead><tr><th>File</th><th>Source</th><th className="ws-num">Size</th><th>Printer</th><th>Status</th><th><span className="sr-only">Next action</span></th></tr></thead>
            <tbody>{rows.map((r) => <QueueRow key={r.key} row={r} />)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
