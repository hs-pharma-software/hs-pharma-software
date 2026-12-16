"use client";

/** The Microsoft Office look shared by Mavin Docs, Sheets and Slides: a title bar, tabs, a ribbon of grouped tools, and a status bar. */
import { ArrowLeft } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface RibbonTab { id: string; label: string; content: React.ReactNode; show?: boolean }

export function Ribbon({ tabs, active, onActive }: { tabs: RibbonTab[]; active: string; onActive: (id: string) => void }) {
  const [hidden, setHidden] = useState(false);
  const shown = tabs.filter((t) => t.show !== false);
  const current = shown.find((t) => t.id === active) ?? shown[0];
  return (
    <div className="rb">
      <div className="rb-tabs" role="tablist">
        {shown.map((t) => (
          <button key={t.id} role="tab" aria-selected={t.id === current.id} className={`rb-tab${t.id === current.id ? " on" : ""}${t.id === "file" ? " file" : ""}`} onClick={() => { onActive(t.id); setHidden(false); }} onDoubleClick={() => setHidden(!hidden)}>{t.label}</button>
        ))}
        <button className="rb-collapse" title={hidden ? "Show the ribbon" : "Hide the ribbon"} onClick={() => setHidden(!hidden)}>{hidden ? "⌄" : "⌃"}</button>
      </div>
      {!hidden && <div className="rb-panel" role="tabpanel">{current.content}</div>}
    </div>
  );
}

export const Group = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="rb-group"><div className="rb-items">{children}</div><div className="rb-label">{label}</div></div>
);
/** Small tools stacked in rows inside a group. */
export const Stack = ({ children }: { children: React.ReactNode }) => <div className="rb-stack">{children}</div>;
export const Line = ({ children }: { children: React.ReactNode }) => <div className="rb-line">{children}</div>;

export function RBtn({ icon: Icon, label, onClick, active, big, title, disabled, shortcut }: { icon?: LucideIcon; label?: string; onClick: () => void; active?: boolean; big?: boolean; title?: string; disabled?: boolean; shortcut?: string }) {
  return (
    <button type="button" disabled={disabled} className={`rb-btn${big ? " big" : ""}${active ? " on" : ""}`} title={`${title ?? label ?? ""}${shortcut ? ` (${shortcut})` : ""}`} aria-label={title ?? label} aria-pressed={active} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {Icon && <Icon size={big ? 26 : 16} aria-hidden />}
      {label && <span>{label}</span>}
    </button>
  );
}

export function RSelect({ value, onChange, options, title, width }: { value: string; onChange: (v: string) => void; options: (string | [string, string])[]; title: string; width?: number }) {
  return (
    <select className="rb-select" aria-label={title} title={title} value={value} style={width ? { width } : undefined} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>))}
    </select>
  );
}

export function RColor({ icon: Icon, title, value, onChange }: { icon: LucideIcon; title: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="rb-btn rb-color" title={title}>
      <Icon size={16} aria-hidden />
      <span className="swatch" style={{ background: value }} />
      <input type="color" aria-label={title} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** Leaves Mavin Office for the shop's page. Anything unsaved is asked about first. */
export function leaveOffice(askFirst: boolean) {
  if (askFirst && !confirm("Close this file and go back to PrintLey? Anything you haven't saved will be lost.")) return;
  try { if (history.length > 1 && new URL(document.referrer).origin === location.origin) return history.back(); } catch { /* no page before this one */ }
  location.href = "/portal";
}

export function TitleBar({ app, accent, name, onName, saved, children }: { app: string; accent: string; name: string; onName: (n: string) => void; saved: string; children?: React.ReactNode }) {
  return (
    <div className="ofc-title" style={{ background: accent }}>
      <button className="ofc-back" onClick={() => leaveOffice(saved !== "Saved")} title="Close this file and go back to PrintLey"><ArrowLeft size={16} aria-hidden /> PrintLey</button>
      <nav className="ofc-suite" aria-label="Mavin Office">
        <a href="/portal" title="Back to PrintLey">Mavin Office</a>
        {[["docs", "Docs"], ["sheets", "Sheets"], ["slides", "Slides"], ["pdf", "PDF"]].map(([id, label]) => <a key={id} href={`/office/${id}`} aria-current={app === `Mavin ${label}` ? "page" : undefined}>{label}</a>)}
      </nav>
      <div className="row">{children}</div>
      <input aria-label="File name" value={name} onChange={(e) => onName(e.target.value)} />
      <span className="ofc-app">{saved ? `${saved} · ` : ""}{app}</span>
    </div>
  );
}

/** Keys as Microsoft Office has them: "ctrl+s", "ctrl+shift+l", "f7". Handled while the app is on screen. */
export function useShortcuts(map: Record<string, () => unknown>) {
  const latest = useRef(map);
  latest.current = map;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const k = [e.ctrlKey || e.metaKey ? "ctrl" : "", e.shiftKey ? "shift" : "", e.altKey ? "alt" : "", e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase()].filter(Boolean).join("+");
      const run = latest.current[k];
      if (run) { const handled = run() as unknown; if (handled !== false) { e.preventDefault(); e.stopPropagation(); } }
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
}

// ── A small question box (the browser's own prompt does not exist in the PrintLey Shop window) ──

export interface Field { name: string; label: string; value?: string; type?: "text" | "number" }
export function useAsk() {
  const [open, setOpen] = useState<{ title: string; fields: Field[]; done: (v: Record<string, string> | null) => void } | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const ask = (title: string, fields: Field[]) => new Promise<Record<string, string> | null>((resolve) => {
    setVals(Object.fromEntries(fields.map((f) => [f.name, f.value ?? ""])));
    setOpen({ title, fields, done: resolve });
  });
  const close = (v: Record<string, string> | null) => { open?.done(v); setOpen(null); };
  const node = open && (
    <div className="ofc-modal" role="dialog" aria-label={open.title}>
      <form className="card" onSubmit={(e) => { e.preventDefault(); close(vals); }}>
        <h3>{open.title}</h3>
        {open.fields.map((f, i) => (
          <label key={f.name}>{f.label}<input autoFocus={i === 0} type={f.type ?? "text"} value={vals[f.name] ?? ""} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} /></label>
        ))}
        <div className="row"><button>OK</button><button type="button" className="ghost" onClick={() => close(null)}>Cancel</button></div>
      </form>
    </div>
  );
  return [ask, node] as const;
}
