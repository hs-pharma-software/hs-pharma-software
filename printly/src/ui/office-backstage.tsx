"use client";

/**
 * The File screen of Mavin Office, laid out like Word and Excel: a coloured column of choices on the left
 * (Home, New, Open, Info, Save, Save as, Print, Export) and the chosen page on the right. The Print page has
 * the settings beside a live preview of the pages.
 */
import { ArrowLeft, Clock, Download, FileOutput, FilePlus, FolderOpen, Home, Info, Printer, Save, SaveAll, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { forgetRecent, listRecent, reopen } from "./recent.ts";
import type { Recent } from "./recent.ts";
import type { Picked } from "./files.ts";
import { deskPrintHtml } from "./desk-print.ts";
import { leaveOffice } from "./office-ui.tsx";

export interface PrintOption { label: string; value: string; options: (string | [string, string])[]; set: (v: string) => void }
export interface PrintSpec {
  options: PrintOption[];
  /** The pages as HTML, each exactly pageW by pageH pixels. */
  build: () => string[] | Promise<string[]>;
  pageW: number; pageH: number; css?: string;
  /** Changes whenever a setting or the content changes, so the preview is made again. */
  key: string;
  onPrint: () => void;
  note?: string; empty?: string;
}
export interface Backstage {
  app: string; accent: string; kind: string; name: string; where: string;
  info: [string, string][];
  start?: string;
  onClose: () => void; onNew?: () => void; onOpen: (given?: Picked) => void; onSave: () => void; onSaveAs: () => void;
  exports: { label: string; desc: string; run?: () => void; to?: "print" }[];
  print?: PrintSpec;
}

// ── Pages of blocks ──
/** The page markup around some content. */
export const pageShell = (inner: string, w: number, h: number, pad: number, css = "") => `<div style="width:${w}px;height:${h}px;box-sizing:border-box;padding:${pad}px;overflow:hidden;background:#fff;color:#111;${css}">${inner}</div>`;

/** Decides which blocks share a page, never splitting one in half unless it is taller than the page. */
export function paginateBlocks(blocks: string[], innerW: number, innerH: number, css: string): number[][] {
  const probe = document.createElement("div");
  probe.style.cssText = `position:fixed;left:-20000px;top:0;width:${innerW}px;${css}`;
  probe.innerHTML = blocks.map((b) => `<div>${b}</div>`).join(""); document.body.appendChild(probe);
  const marks = (Array.from(probe.children) as HTMLElement[]).map((k) => ({ top: k.offsetTop, bottom: k.offsetTop + k.offsetHeight }));
  probe.remove();
  const out: number[][] = []; let cur: number[] = [], start = 0;
  marks.forEach((m, i) => { if (cur.length && m.bottom - start > innerH) { out.push(cur); cur = []; } if (!cur.length) start = m.top; cur.push(i); });
  if (cur.length) out.push(cur);
  return out;
}

/** Prints finished pages through a hidden frame, so what was previewed is what comes out. */
export async function printPages(pages: string[], w: number, h: number, title: string, css: string, faces: string) {
  const body = `<!doctype html><title>${title.replace(/[<&]/g, "")}</title><style>${faces}@page{size:${w}px ${h}px;margin:0}body{margin:0}.pp{break-after:page;page-break-after:always;width:${w}px;height:${h}px;overflow:hidden}.pp:last-child{break-after:auto}${css}</style>${pages.map((p) => `<div class="pp">${p}</div>`).join("")}`;
  // The Windows app has no browser print window: it asks for a printer itself.
  if (await deskPrintHtml(body, w, h, title)) return;
  const frame = document.createElement("iframe"); frame.style.cssText = "position:fixed;width:0;height:0;border:0"; document.body.append(frame);
  const d = frame.contentDocument!; d.open();
  d.write(body);
  d.close(); await d.fonts.ready.catch(() => undefined); await new Promise((r) => setTimeout(r, 600));
  frame.contentWindow!.focus(); frame.contentWindow!.print(); setTimeout(() => frame.remove(), 60_000);
}

function Preview({ spec }: { spec: PrintSpec }) {
  const [pages, setPages] = useState<string[] | null>(null), [zoom, setZoom] = useState(100), [at, setAt] = useState(1);
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(600);
  useEffect(() => { let live = true; setPages(null); void Promise.resolve(spec.build()).then((p) => { if (live) setPages(p); }).catch(() => { if (live) setPages([]); }); return () => { live = false; }; }, [spec.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth); return () => ro.disconnect(); }, []);
  const k = Math.max(0.1, Math.min(1, (w - 56) / spec.pageW)) * (zoom / 100);
  const onScroll = () => { const el = box.current; if (!el) return; const mid = el.scrollTop + el.clientHeight / 3; const n = Math.floor(mid / (spec.pageH * k + 18)) + 1; setAt(Math.max(1, Math.min(pages?.length ?? 1, n))); };
  return (
    <div className="bs-preview">
      <style>{spec.css}</style>
      <div className="bs-sheets" ref={box} onScroll={onScroll}>
        {pages === null && <p className="muted">Preparing the preview…</p>}
        {pages?.length === 0 && <p className="muted">{spec.empty ?? "There is nothing to print."}</p>}
        {pages?.map((p, i) => (
          <div className="bs-paper" key={i} style={{ width: spec.pageW * k, height: spec.pageH * k }}>
            <div style={{ width: spec.pageW, height: spec.pageH, transform: `scale(${k})`, transformOrigin: "0 0" }} dangerouslySetInnerHTML={{ __html: p }} />
          </div>
        ))}
      </div>
      <div className="bs-bar"><span>{pages?.length ? `Page ${at} of ${pages.length}` : ""}</span><span className="grow" /><input type="range" min={30} max={200} value={zoom} aria-label="Zoom" onChange={(e) => setZoom(Number(e.target.value))} /><span>{Math.round(k * 100)}%</span></div>
    </div>
  );
}

const ago = (t: number) => { const d = Math.round((Date.now() - t) / 60000); return d < 1 ? "Just now" : d < 60 ? `${d} min ago` : d < 1440 ? `${Math.round(d / 60)} hours ago` : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "long" }); };

export function BackstageView(p: Backstage) {
  const [page, setPage] = useState<string>(p.start ?? "home"), [recent, setRecent] = useState<Recent[]>([]), [msg, setMsg] = useState("");
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const parent = root.current?.parentElement, bar = parent?.querySelector<HTMLElement>(".ofc-title"); if (root.current && bar) root.current.style.top = `${bar.offsetHeight}px`; }, []);
  useEffect(() => { void listRecent(p.app).then(setRecent); }, [p.app]);
  useEffect(() => { const on = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); p.onClose(); } }; window.addEventListener("keydown", on); return () => window.removeEventListener("keydown", on); }, [p]);
  const go = (id: string, then?: () => void) => () => { if (then) { then(); p.onClose(); } else setPage(id); };
  const openRecent = async (r: Recent) => {
    const got = await reopen(r);
    if (!got) { setMsg(`${r.name} can't be reached. It may have been moved, or permission wasn't given.`); return; }
    p.onClose(); p.onOpen(got);
  };
  const Item = ({ id, icon: Icon, label, then }: { id: string; icon: any; label: string; then?: () => void }) => (
    <button className={`bs-item${page === id ? " on" : ""}`} onClick={go(id, then)}><Icon size={18} aria-hidden />{label}</button>
  );
  const list = (
    <div className="bs-recent">
      <h3><Clock size={16} aria-hidden /> Recent</h3>
      {!recent.length && <p className="muted">Files you open or save here will be listed so you can open them again. This browser keeps the list on this computer only.</p>}
      {recent.map((r) => (
        <div className="bs-file" key={r.id}>
          <button onClick={() => openRecent(r)} title={r.name}><b>{r.name.replace(/\.[^.]+$/, "")}</b><span className="muted">{r.name.split(".").pop()?.toUpperCase()} · {ago(r.at)}</span></button>
          <button className="ghost" aria-label={`Remove ${r.name} from the list`} title="Remove from the list" onClick={() => { void forgetRecent(r.id).then(() => setRecent((l) => l.filter((x) => x.id !== r.id))); }}><X size={14} aria-hidden /></button>
        </div>
      ))}
      {msg && <p role="alert" className="muted">{msg}</p>}
    </div>
  );
  return (
    <div className="bs" ref={root} style={{ ["--bs" as any]: p.accent }}>
      <nav className="bs-nav" aria-label="File">
        <button className="bs-back" onClick={p.onClose} aria-label="Back to the document" title="Back (Esc)"><ArrowLeft size={22} aria-hidden /></button>
        <Item id="home" icon={Home} label="Home" />
        {p.onNew && <Item id="new" icon={FilePlus} label="New" />}
        <Item id="open" icon={FolderOpen} label="Open" />
        <hr />
        <Item id="info" icon={Info} label="Info" />
        <Item id="save" icon={Save} label="Save" then={p.onSave} />
        <Item id="saveas" icon={SaveAll} label="Save As" then={p.onSaveAs} />
        <Item id="print" icon={Printer} label="Print" />
        <Item id="export" icon={Download} label="Export" />
        <hr />
        <button className="bs-item" onClick={() => leaveOffice(true)} title="Close this file and go back to PrintLey"><X size={18} aria-hidden />Close</button>
      </nav>
      <div className={`bs-page${page === "print" ? " print" : ""}`}>
        {page === "home" && (<>
          <h1>Good {new Date().getHours() < 12 ? "morning" : new Date().getHours() < 18 ? "afternoon" : "evening"}</h1>
          {p.onNew && <div className="bs-new"><button className="bs-tile" onClick={go("", () => p.onNew!())}><FilePlus size={34} aria-hidden /><span>Blank {p.kind}</span></button><button className="bs-tile" onClick={go("", () => p.onOpen())}><FolderOpen size={34} aria-hidden /><span>Open a file</span></button></div>}
          {list}
        </>)}
        {page === "new" && (<><h1>New</h1><div className="bs-new"><button className="bs-tile" onClick={go("", () => p.onNew!())}><FilePlus size={34} aria-hidden /><span>Blank {p.kind}</span></button></div><p className="muted">Your current {p.kind} is closed first; you're asked before anything unsaved is lost.</p></>)}
        {page === "open" && (<><h1>Open</h1><button className="bs-browse" onClick={go("", () => p.onOpen())}><FolderOpen size={20} aria-hidden /> Browse this computer…</button>{list}</>)}
        {page === "info" && (<><h1>Info</h1><h2>{p.name}</h2><dl className="bs-info">{p.info.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}<div><dt>Saved to</dt><dd>{p.where}</dd></div></dl></>)}
        {page === "export" && (<><h1>Export</h1>{p.exports.map((e) => (
          <button key={e.label} className="bs-export" onClick={e.to === "print" ? () => setPage("print") : go("", e.run)}><FileOutput size={26} aria-hidden /><span><b>{e.label}</b><span className="muted">{e.desc}</span></span></button>
        ))}</>)}
        {page === "print" && (
          <div className="bs-printwrap">
            <div className="bs-settings">
              <h1>Print</h1>
              <button className="bs-go" onClick={() => { p.print ? p.print.onPrint() : undefined; }} disabled={!p.print}><Printer size={34} aria-hidden /><span>Print</span></button>
              {p.print?.note && <p className="muted">{p.print.note}</p>}
              {p.print?.options.map((o) => (
                <label key={o.label} className="bs-opt"><span>{o.label}</span><select value={o.value} onChange={(e) => o.set(e.target.value)}>{o.options.map((x) => (Array.isArray(x) ? <option key={x[0]} value={x[0]}>{x[1]}</option> : <option key={x} value={x}>{x}</option>))}</select></label>
              ))}
            </div>
            {p.print ? <Preview spec={p.print} /> : <p className="muted">Nothing to preview.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
