"use client";

/** Mavin PDF: open, read, comment on, fill in and save PDF files. The ribbon, shortcuts and saving follow Adobe Acrobat. */
import { ALargeSmall, ArrowUpRight, Calendar, Check, Circle, FolderOpen, Hand, Highlighter, Image as ImageIcon, Languages, ListChecks, MessageSquare, Mic, MousePointer2, PanelLeft, Pencil, Printer, Redo2, Save, SaveAll, Search, Square, StickyNote, Stamp, Strikethrough, Trash2, Type, Underline as UnderIcon, Undo2, X, ZoomIn, ZoomOut, Minus, Eraser, Maximize2, RotateCcw, RotateCw, FilePlus, Files, Scissors, Crop, Link as LinkIcon, Droplets, PaintBucket, PanelTop, PencilLine, ArrowUp, ArrowDown, FileOutput, FileText, Lock, LockOpen, EyeOff, PenLine, Minimize2, ImagePlus, Info, ShieldCheck, FileCheck, ScanText, FileSpreadsheet, Presentation, FileImage, FileType as FileTypeIcon, ClipboardCopy } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toUrdu, urduMark } from "../roman-urdu.ts";
import { fontNames, loadFontLibrary } from "./fonts-client.ts";
import { deskPrintPdf } from "./desk-print.ts";
import { pickFile, saveFile, whatsappFile } from "./files.ts";
import type { Picked } from "./files.ts";
import { BackstageView } from "./office-backstage.tsx";
import type { FileType } from "./files.ts";
import { Group, Line, RBtn, RColor, Ribbon, RSelect, Stack, TitleBar, useAsk, useShortcuts } from "./office-ui.tsx";
import { bbox, blankPage, compressPdf, cropPages, decoText, deletePages, extractPages, insertPdf, moveAnn, movePages, picturesToPdf, readForm, replacePagesWithImages, rotatePages, setPdfPassword, splitPages, uid, writePdf } from "./pdf-model.ts";
import type { Ann, Deco, FormField, Geo, Kind, Rect } from "./pdf-model.ts";
import { excelToPdf, pageLines, plainText, slidesToPdf, toExcel, toPictures, toPowerPoint, toWord, wordToPdf } from "./pdf-convert.ts";
import type { PageLines } from "./pdf-convert.ts";
import { OCR_LANGS, addTextLayer, recognise } from "./pdf-ocr.ts";
import type { OcrLang, Word } from "./pdf-ocr.ts";

const PDF: FileType[] = [{ description: "PDF document", accept: { "application/pdf": [".pdf"] } }];
type Tool = "select" | "hand" | "highlight" | "underline" | "strike" | "ink" | "rect" | "ellipse" | "line" | "arrow" | "text" | "note" | "stamp" | "link" | "edittext" | "redact";
const DRAW: Tool[] = ["ink", "rect", "ellipse", "line", "arrow", "text", "note", "stamp", "link", "redact"];
const TOOL_COLOUR: Partial<Record<Tool, string>> = { highlight: "#ffd400", underline: "#d32f2f", strike: "#d32f2f", ink: "#d32f2f", rect: "#d32f2f", ellipse: "#d32f2f", line: "#d32f2f", arrow: "#d32f2f", link: "#0f6cbd", redact: "#000000", text: "#111111", note: "#111111" };
const STAMPS: [string, string][] = [["APPROVED", "#2e7d32"], ["DRAFT", "#616161"], ["CONFIDENTIAL", "#c62828"], ["PAID", "#2e7d32"], ["RECEIVED", "#1565c0"], ["REJECTED", "#c62828"], ["URGENT", "#ef6c00"], ["COPY", "#6a1b9a"]];
const WORD_T: FileType[] = [{ description: "Word document", accept: { "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"] } }];
const EXCEL_T: FileType[] = [{ description: "Excel workbook", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }];
const PPT_T: FileType[] = [{ description: "PowerPoint presentation", accept: { "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"] } }];
const TXT_T: FileType[] = [{ description: "Text file", accept: { "text/plain": [".txt"] } }];
const SIZES = [8, 10, 12, 14, 16, 18, 24, 32, 48];
const PX = 96 / 72;

let pdfjsLoad: Promise<any> | null = null;
const getPdfjs = () => (pdfjsLoad ??= import("pdfjs-dist/legacy/build/pdf.mjs").then((m: any) => { m.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString(); return m; }));

const isBox = (k: Kind) => k === "rect" || k === "ellipse" || k === "text" || k === "note" || k === "stamp" || k === "image";
const typingNow = () => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable); };

interface Api {
  tool: Tool; scale: number; selId: string | null; editing: string | null; colour: string; width: number;
  add: (a: Ann) => void; select: (id: string | null) => void; snap: () => void; undoSnap: () => void; live: (id: string, fn: (a: Ann) => Ann) => void;
  edit: (id: string | null) => void; endEdit: (id: string, text: string) => void; place: (page: number, p: [number, number]) => void;
  setValue: (name: string, v: string | boolean) => void; onKey: (e: React.KeyboardEvent) => void;
  editSpan: (page: number, r: Rect, text: string) => void; addLink: (a: Ann) => void;
}

/** One page: the picture, the selectable text, the marks, and the form fields. */
function PageView({ doc, n, geo, anns, form, values, fieldsOn, find, root, api, deco, pages }: { doc: any; n: number; geo: Geo; anns: Ann[]; form: FormField[]; values: Record<string, string | boolean>; fieldsOn: boolean; find: string; root: React.RefObject<HTMLDivElement | null>; api: Api; deco: Deco; pages: number }) {
  const { scale, tool } = api;
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), text = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [tick, setTick] = useState(0);
  const [draft, setDraft] = useState<Ann | null>(null);
  const W = geo.vw * scale, H = geo.vh * scale;

  useEffect(() => {
    const el = box.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { root: root.current, rootMargin: "900px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const c = canvas.current;
    if (!visible) { if (c) { c.width = 0; c.height = 0; } text.current?.replaceChildren(); return; }
    let stop = false, task: any;
    void (async () => {
      const page = await doc.getPage(n + 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: scale * dpr });
      if (!c) return;
      c.width = vp.width; c.height = vp.height;
      task = page.render({ canvas: c, viewport: vp, annotationMode: 2, background: deco.background ?? "rgb(255,255,255)" });
      await task.promise.catch(() => undefined);
      if (stop) return;
      const t = text.current; if (!t) return;
      t.replaceChildren();
      t.style.setProperty("--total-scale-factor", String(scale)); t.style.setProperty("--scale-factor", String(scale));
      const pdfjs = await getPdfjs();
      await new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: t, viewport: page.getViewport({ scale }) }).render().catch(() => undefined);
      if (!stop) setTick((x) => x + 1);
    })();
    return () => { stop = true; task?.cancel(); };
  }, [doc, n, scale, visible, deco.background]);

  useEffect(() => {
    const q = find.trim().toLowerCase();
    text.current?.querySelectorAll("span").forEach((s) => s.classList.toggle("hit", !!q && (s.textContent ?? "").toLowerCase().includes(q)));
  }, [find, tick]);

  const pt = (e: React.PointerEvent): [number, number] => { const r = box.current!.getBoundingClientRect(); return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale]; };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const p = pt(e);
    if (tool === "text" || tool === "note" || tool === "stamp") { e.preventDefault(); api.place(n, p); return; }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDraft({ id: "draft", page: n, kind: tool as Kind, x: p[0], y: p[1], w: 0, h: 0, color: api.colour, width: api.width, pts: [p] });
  };
  const move = (e: React.PointerEvent) => {
    if (!draft) return;
    const p = pt(e);
    setDraft(draft.kind === "ink" ? { ...draft, pts: [...(draft.pts ?? []), p] } : { ...draft, w: p[0] - draft.x, h: p[1] - draft.y, pts: [draft.pts![0], p] });
  };
  const up = () => {
    if (!draft) return;
    const d = draft; setDraft(null);
    const big = d.kind === "ink" ? (d.pts?.length ?? 0) > 2 : Math.abs(d.w) > 3 || Math.abs(d.h) > 3;
    if (!big) return;
    const done: Ann = { ...d, id: uid() };
    if (d.kind === "rect" || d.kind === "ellipse" || d.kind === "link" || d.kind === "redact") Object.assign(done, { x: Math.min(d.x, d.x + d.w), y: Math.min(d.y, d.y + d.h), w: Math.abs(d.w), h: Math.abs(d.h), pts: undefined });
    if (d.kind === "link") api.addLink(done); else api.add(done);
  };

  const drag = (e: React.PointerEvent, a: Ann, mode: "move" | "size") => {
    if (api.tool !== "select" || e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    api.select(a.id);
    const sx = e.clientX, sy = e.clientY, ratio = a.h ? a.w / a.h : 1;
    let moved = false, last = [0, 0];
    api.snap();
    const mv = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / scale, dy = (ev.clientY - sy) / scale;
      if (!moved && Math.hypot(dx, dy) * scale < 3) return;
      moved = true;
      if (mode === "move") { const step = [dx - last[0], dy - last[1]]; last = [dx, dy]; api.live(a.id, (x) => moveAnn(x, step[0], step[1])); }
      else api.live(a.id, (x) => (x.kind === "image" ? { ...x, w: Math.max(20, a.w + dx), h: Math.max(20, (a.w + dx) / ratio) } : x.kind === "text" || x.kind === "note" ? { ...x, w: Math.max(40, a.w + dx) } : { ...x, w: Math.max(12, a.w + dx), h: Math.max(12, a.h + dy) }));
    };
    const end = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", end); if (!moved) api.undoSnap(); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", end);
  };

  const selectable = tool === "select";
  const shown = draft ? [...anns, draft] : anns;
  const svgBits = shown.map((a) => {
    const sel = api.selId === a.id;
    const hit = selectable ? { onPointerDown: (e: React.PointerEvent) => drag(e, a, "move"), style: { pointerEvents: "stroke" as const, cursor: "move" } } : { style: { pointerEvents: "none" as const } };
    const b = bbox(a);
    const outline = sel && !isBox(a.kind) && <rect key={`${a.id}o`} x={b.x - 3} y={b.y - 3} width={b.w + 6} height={b.h + 6} fill="none" stroke="#0f6cbd" strokeDasharray="4 3" strokeWidth={1 / scale * 1.4} pointerEvents="none" />;
    let node: React.ReactNode = null;
    if (a.kind === "highlight") node = (a.rects ?? []).map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={a.color} opacity={0.45} style={{ mixBlendMode: "multiply", pointerEvents: selectable ? "all" : "none", cursor: "move" }} onPointerDown={selectable ? (e) => drag(e, a, "move") : undefined} />);
    else if (a.kind === "underline" || a.kind === "strike") node = (a.rects ?? []).map((r, i) => { const y = a.kind === "underline" ? r.y + r.h - 1 : r.y + r.h / 2; return <g key={i}><line x1={r.x} x2={r.x + r.w} y1={y} y2={y} stroke={a.color} strokeWidth={1.2} /><rect x={r.x} y={r.y} width={r.w} height={r.h} fill="transparent" style={{ pointerEvents: selectable ? "all" : "none", cursor: "move" }} onPointerDown={selectable ? (e) => drag(e, a, "move") : undefined} /></g>; });
    else if (a.kind === "ink") node = <polyline points={(a.pts ?? []).map((p) => p.join(",")).join(" ")} fill="none" stroke={a.color} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round" {...hit} />;
    else if (a.kind === "line" || a.kind === "arrow") {
      const [[x1, y1], [x2, y2]] = a.pts && a.pts.length > 1 ? a.pts : [[a.x, a.y], [a.x + a.w, a.y + a.h]];
      const ang = Math.atan2(y2 - y1, x2 - x1), len = 6 + a.width * 2;
      node = <g><line x1={x1} y1={y1} x2={x2} y2={y2} stroke={a.color} strokeWidth={a.width} strokeLinecap="round" {...hit} />{a.kind === "arrow" && [0.5, -0.5].map((d) => <line key={d} x1={x2} y1={y2} x2={x2 - len * Math.cos(ang - d)} y2={y2 - len * Math.sin(ang - d)} stroke={a.color} strokeWidth={a.width} strokeLinecap="round" pointerEvents="none" />)}</g>;
    } else if (a.kind === "redact") node = <g><rect x={a.x} y={a.y} width={Math.abs(a.w)} height={Math.abs(a.h)} fill="rgba(0,0,0,.55)" stroke="#d32f2f" strokeWidth={1.5} strokeDasharray="5 3" style={{ pointerEvents: selectable ? "all" : "none", cursor: "move" }} onPointerDown={selectable ? (e) => drag(e, a, "move") : undefined} /><text x={a.x + 3} y={a.y + 10} fontSize={8} fill="#fff" pointerEvents="none">REDACT</text></g>;
    else if (a.kind === "link") node = <rect x={a.x} y={a.y} width={Math.abs(a.w)} height={Math.abs(a.h)} fill="rgba(15,108,189,.1)" stroke="#0f6cbd" strokeDasharray="4 3" strokeWidth={1.2} style={{ pointerEvents: selectable ? "all" : "none", cursor: "move" }} onPointerDown={selectable ? (e) => drag(e, a, "move") : undefined}><title>{a.text}</title></rect>;
    else if (a.kind === "rect") node = <rect x={a.x} y={a.y} width={Math.abs(a.w)} height={Math.abs(a.h)} fill={a.fill ?? "none"} stroke={a.color} strokeWidth={a.width} {...hit} />;
    else if (a.kind === "ellipse") node = <ellipse cx={a.x + Math.abs(a.w) / 2} cy={a.y + Math.abs(a.h) / 2} rx={Math.abs(a.w) / 2} ry={Math.abs(a.h) / 2} fill={a.fill ?? "none"} stroke={a.color} strokeWidth={a.width} {...hit} />;
    return <g key={a.id}>{node}{outline}</g>;
  });

  const boxes = anns.filter((a) => a.kind === "text" || a.kind === "note" || a.kind === "stamp" || a.kind === "image");
  const mine = form.filter((f) => f.widgets.some((w) => w.page === n));

  return (
    <div ref={box} className="pdf-page" data-page={n} style={{ width: W, height: H }}>
      <canvas ref={canvas} style={{ width: W, height: H }} />
      <div ref={text} className="pdf-text" style={{ pointerEvents: tool === "select" || tool === "highlight" || tool === "underline" || tool === "strike" || tool === "edittext" ? "auto" : "none", cursor: tool === "edittext" ? "pointer" : undefined }}
        onClick={tool === "edittext" ? (e) => { const sp = (e.target as HTMLElement).closest("span"); if (!sp || !sp.textContent?.trim()) return; const r = sp.getBoundingClientRect(), b = box.current!.getBoundingClientRect(); api.editSpan(n, { x: (r.left - b.left) / scale, y: (r.top - b.top) / scale, w: r.width / scale, h: r.height / scale }, sp.textContent); } : undefined} />
      <Decoration deco={deco} geo={geo} scale={scale} n={n} pages={pages} />
      <svg className="pdf-marks" width={W} height={H} viewBox={`0 0 ${geo.vw} ${geo.vh}`}>{svgBits}</svg>
      {boxes.map((a) => {
        const sel = api.selId === a.id, editing = api.editing === a.id;
        const fs = (a.size ?? 14) * scale;
        const common: React.CSSProperties = { left: a.x * scale, top: a.y * scale, width: a.w * scale };
        return (
          <div key={a.id} className={`pdf-ann ${a.kind}${sel ? " sel" : ""}`} style={{ ...common, height: a.kind === "image" || a.kind === "stamp" ? a.h * scale : undefined, pointerEvents: selectable ? "auto" : "none", cursor: editing ? "text" : "move" }}
            onPointerDown={(e) => { if (!editing) drag(e, a, "move"); }} onDoubleClick={() => { if (a.kind === "text" || a.kind === "note") { api.select(a.id); api.edit(a.id); } }}>
            {a.kind === "image" && <img src={a.src} alt="" draggable={false} />}
            {a.kind === "stamp" && <div className="stamp" style={{ color: a.color, borderColor: a.color, fontSize: fs }}>{a.text}</div>}
            {(a.kind === "text" || a.kind === "note") && (
              <div className="txt" dir="auto" contentEditable={editing} suppressContentEditableWarning spellCheck={false} onKeyDown={editing ? api.onKey : undefined}
                ref={(el) => { if (el && editing && document.activeElement !== el) { el.focus(); const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r); } }}
                onBlur={editing ? (e) => api.endEdit(a.id, e.currentTarget.innerText.replace(/\n$/, "")) : undefined}
                style={{ fontFamily: `${a.font || "Arial"}, "Noto Nastaliq Urdu", sans-serif`, fontSize: fs, color: a.color, fontWeight: a.bold ? 700 : 400, fontStyle: a.italic ? "italic" : "normal", background: a.kind === "note" ? "#fff3a3" : undefined, padding: a.kind === "note" ? 6 * scale : 0 }}>{a.text}</div>
            )}
            {sel && isBox(a.kind) && selectable && !editing && <span className="handle" onPointerDown={(e) => drag(e, a, "size")} />}
          </div>
        );
      })}
      {DRAW.includes(tool) && <div className="pdf-capture" style={{ cursor: tool === "text" || tool === "note" || tool === "stamp" ? "text" : "crosshair" }} onPointerDown={down} onPointerMove={move} onPointerUp={up} />}
      {mine.length > 0 && (
        <div className={`pdf-form${fieldsOn ? " show" : ""}`}>
          {mine.map((f) => f.widgets.filter((w) => w.page === n).map((w, i) => {
            const st: React.CSSProperties = { left: w.x * scale, top: w.y * scale, width: w.w * scale, height: w.h * scale, fontSize: Math.max(8, Math.min(w.h * 0.7, 13)) * scale };
            const v = values[f.name] ?? f.value;
            if (f.kind === "check") return <input key={f.name + i} className="pdf-field" aria-label={f.name} type="checkbox" style={st} checked={!!v} onChange={(e) => api.setValue(f.name, e.target.checked)} />;
            if (f.kind === "radio") return <input key={f.name + i} className="pdf-field" aria-label={f.name} type="radio" style={st} checked={v === w.on} onChange={() => api.setValue(f.name, w.on ?? "")} />;
            if (f.kind === "select" || f.kind === "list") return <select key={f.name + i} className="pdf-field" aria-label={f.name} style={st} value={String(v)} onChange={(e) => api.setValue(f.name, e.target.value)}><option value="" />{f.options.map((o) => <option key={o}>{o}</option>)}</select>;
            return f.multiline
              ? <textarea key={f.name + i} className="pdf-field" aria-label={f.name} style={st} maxLength={f.max} value={String(v)} onChange={(e) => api.setValue(f.name, e.target.value)} />
              : <input key={f.name + i} className="pdf-field" aria-label={f.name} style={st} maxLength={f.max} value={String(v)} onChange={(e) => api.setValue(f.name, e.target.value)} />;
          }))}
        </div>
      )}
    </div>
  );
}

/** Watermark, header and footer as they will print. */
function Decoration({ deco, geo, scale, n, pages }: { deco: Deco; geo: Geo; scale: number; n: number; pages: number }) {
  const w = deco.watermark, size = (deco.hfSize ?? 10) * scale;
  const row = (r: [string, string, string] | undefined, at: React.CSSProperties) => r && r.some(Boolean) && (
    <div className="pdf-hf" style={{ ...at, left: 36 * scale, right: 36 * scale, fontSize: size }}>{r.map((t, i) => <span key={i} dir="auto" style={{ textAlign: i === 0 ? "left" : i === 1 ? "center" : "right" }}>{decoText(t, n + 1, pages)}</span>)}</div>
  );
  return (
    <div className="pdf-deco" aria-hidden>
      {w?.text && <div className="pdf-wm" dir="auto" style={{ fontSize: w.size * scale, color: w.color, opacity: w.opacity, transform: `translate(-50%, -50%) rotate(${-w.angle}deg)` }}>{w.text}</div>}
      {row(deco.header, { top: 24 * scale })}
      {row(deco.footer, { bottom: 24 * scale })}
    </div>
  );
}

const SIG_KEY = "mavin-pdf-signatures";
const trim = (c: HTMLCanvasElement) => {
  const g = c.getContext("2d")!, d = g.getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0 || y1 <= y0) return null;
  const o = document.createElement("canvas"); o.width = x1 - x0 + 8; o.height = y1 - y0 + 8; o.getContext("2d")!.drawImage(c, x0 - 4, y0 - 4, o.width, o.height, 0, 0, o.width, o.height); return o.toDataURL("image/png");
};
/** Draw, type or bring in a signature picture. The last few are kept on this computer. */
function SignatureModal({ onDone, onClose }: { onDone: (src: string) => void; onClose: () => void }) {
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const pad = useRef<HTMLCanvasElement>(null), file = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(""); const [face, setFace] = useState("Segoe Script");
  const [kept, setKept] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(SIG_KEY) || "[]"); } catch { return []; } });
  const drawing = useRef(false);
  const keep = (src: string) => { const next = [src, ...kept.filter((k) => k !== src)].slice(0, 4); try { localStorage.setItem(SIG_KEY, JSON.stringify(next)); } catch { /* storage full */ } onDone(src); };
  const at = (e: React.PointerEvent) => { const r = pad.current!.getBoundingClientRect(); return [(e.clientX - r.left) * (pad.current!.width / r.width), (e.clientY - r.top) * (pad.current!.height / r.height)]; };
  const useDrawn = () => { const t = trim(pad.current!); if (t) keep(t); };
  const useTyped = () => {
    if (!typed.trim()) return; const c = document.createElement("canvas"); c.width = 900; c.height = 260; const g = c.getContext("2d")!;
    g.font = `120px "${face}", "Brush Script MT", cursive`; g.fillStyle = "#1a237e"; g.textBaseline = "middle"; g.fillText(typed, 20, 130); const t = trim(c); if (t) keep(t);
  };
  return (
    <div className="ofc-modal" role="dialog" aria-label="Signature">
      <div className="card" style={{ width: "min(30rem, 94vw)" }}>
        <h3>Signature</h3>
        <div className="row"><button className={mode === "draw" ? "" : "ghost"} onClick={() => setMode("draw")}>Draw</button><button className={mode === "type" ? "" : "ghost"} onClick={() => setMode("type")}>Type</button><button className="ghost" onClick={() => file.current?.click()}>Picture…</button></div>
        <input ref={file} style={{ display: "none" }} type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; const r = new FileReader(); r.onload = () => keep(String(r.result)); r.readAsDataURL(f); }} />
        {mode === "draw" ? (<>
          <canvas ref={pad} width={840} height={280} className="pdf-sigpad" onPointerDown={(e) => { drawing.current = true; e.currentTarget.setPointerCapture(e.pointerId); const g = pad.current!.getContext("2d")!, [x, y] = at(e); g.strokeStyle = "#1a237e"; g.lineWidth = 5; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath(); g.moveTo(x, y); }} onPointerMove={(e) => { if (!drawing.current) return; const g = pad.current!.getContext("2d")!, [x, y] = at(e); g.lineTo(x, y); g.stroke(); }} onPointerUp={() => { drawing.current = false; }} />
          <div className="row"><button onClick={useDrawn}>Use this signature</button><button className="ghost" onClick={() => pad.current!.getContext("2d")!.clearRect(0, 0, 840, 280)}>Clear</button></div>
        </>) : (<>
          <label>Your name<input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
          <label>Style<select value={face} onChange={(e) => setFace(e.target.value)}>{["Segoe Script", "Brush Script MT", "Lucida Handwriting", "Ink Free", "cursive"].map((f) => <option key={f}>{f}</option>)}</select></label>
          <p className="pdf-typed" style={{ fontFamily: `"${face}", cursive` }}>{typed || "Your name"}</p>
          <div className="row"><button onClick={useTyped}>Use this signature</button></div>
        </>)}
        {kept.length > 0 && <div><span className="muted">Used before</span><div className="row">{kept.map((k) => <button key={k.slice(-24)} className="ghost pdf-kept" onClick={() => onDone(k)}><img src={k} alt="Saved signature" /></button>)}</div></div>}
        <div className="row"><button className="ghost" onClick={onClose}>Cancel</button></div>
        <p className="muted" style={{ fontSize: ".75rem" }}>This puts the picture of your signature on the page. It is not a digital certificate signature.</p>
      </div>
    </div>
  );
}

/** A small picture of a page for the side strip. */
function Thumb({ doc, n, geo, on, onGo, root, onDragStart, onDropHere }: { doc: any; n: number; geo: Geo; on: boolean; onGo: (e: React.MouseEvent) => void; root: React.RefObject<HTMLDivElement | null>; onDragStart: () => void; onDropHere: () => void }) {
  const box = useRef<HTMLButtonElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const w = 120, s = w / geo.vw;
  useEffect(() => { const el = box.current; if (!el) return; const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { root: root.current, rootMargin: "300px" }); io.observe(el); return () => io.disconnect(); }, [root]);
  useEffect(() => {
    if (!seen) return;
    let task: any, stop = false;
    void (async () => { const page = await doc.getPage(n + 1); const vp = page.getViewport({ scale: s * 1.5 }); const c = canvas.current; if (!c || stop) return; c.width = vp.width; c.height = vp.height; task = page.render({ canvas: c, viewport: vp }); await task.promise.catch(() => undefined); })();
    return () => { stop = true; task?.cancel(); };
  }, [seen, doc, n, s]);
  return <button ref={box} type="button" draggable className={`pdf-thumb${on ? " on" : ""}`} onClick={onGo} onDragStart={onDragStart} onDragOver={(e) => e.preventDefault()} onDrop={onDropHere} aria-label={`Page ${n + 1}`}><canvas ref={canvas} style={{ width: w, height: geo.vh * s }} /><span>{n + 1}</span></button>;
}

export default function MavinPdf() {
  const [doc, setDoc] = useState<any>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [geos, setGeos] = useState<Geo[]>([]);
  const [anns, setAnns] = useState<Ann[]>([]);
  const annsRef = useRef<Ann[]>([]); annsRef.current = anns;
  const past = useRef<Ann[][]>([]), future = useRef<Ann[][]>([]);
  const [form, setForm] = useState<FormField[]>([]);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [fieldsOn, setFieldsOn] = useState(true);
  const [name, setName] = useState("Document");
  const [handle, setHandle] = useState<any>(null);
  const [saved, setSaved] = useState(""); const [said, setSaid] = useState(""); const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState("home");
  const [tool, setToolState] = useState<Tool>("select");
  const [colour, setColour] = useState("#d32f2f"); const [width, setWidth] = useState(2);
  const [size, setSize] = useState(14); const [font, setFont] = useState("Arial"); const [fonts, setFonts] = useState<string[]>([]);
  const [bold, setBold] = useState(false); const [italic, setItalic] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [zoom, setZoom] = useState<"auto" | "width" | "page" | number>("auto");
  const [cur, setCur] = useState(0);
  const [deco, setDeco] = useState<Deco>({}); const [sigOpen, setSigOpen] = useState(false); const pics = useRef<HTMLInputElement>(null); const [picked, setPicked] = useState<number[]>([]);
  const hist = useRef<{ bytes: Uint8Array; anns: Ann[]; values: Record<string, string | boolean>; deco: Deco; form: FormField[]; geos: Geo[]; cur: number }[]>([]);
  const [selId, setSelId] = useState<string | null>(null); const [editing, setEditing] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState(true); const [listOn, setListOn] = useState(false);
  const [pane, setPane] = useState(false); const [find, setFind] = useState(""); const [found, setFound] = useState<number[]>([]);
  const [roman, setRoman] = useState(false); const [voiceLang, setVoiceLang] = useState("ur-PK"); const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(""); const [box, setBox] = useState({ w: 900, h: 600 });
  const scroller = useRef<HTMLDivElement>(null), strip = useRef<HTMLDivElement>(null), picture = useRef<HTMLInputElement>(null), recogniser = useRef<any>(null);
  const textsRef = useRef<string[] | null>(null);
  const [ask, askNode] = useAsk();
  const [bs, setBs] = useState<"" | "home" | "open" | "print">("");
  const [ocrLang, setOcrLang] = useState<OcrLang>("eng"); const [readText, setReadText] = useState<string | null>(null); const ocrText = useRef("");

  useEffect(() => { void loadFontLibrary().then((f) => setFonts(["Arial", "Times New Roman", "Courier New", ...fontNames(f).filter((x) => !["Arial", "Times New Roman", "Courier New"].includes(x))])).catch(() => setFonts(["Arial", "Times New Roman", "Courier New"])); }, []);
  useEffect(() => { const el = scroller.current; if (!el) return; const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); return () => ro.disconnect(); }, [doc]);
  useEffect(() => { const on = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); }; window.addEventListener("beforeunload", on); return () => window.removeEventListener("beforeunload", on); }, [dirty]);

  const maxW = Math.max(1, ...geos.map((g) => g.vw)), curGeo = geos[cur] ?? geos[0];
  const scale = !doc ? 1 : zoom === "auto" ? Math.max(0.2, Math.min((box.w - 56) / maxW, 1.25 * PX)) : zoom === "width" ? Math.max(0.2, (box.w - 56 - (listOn ? 0 : 0)) / maxW) : zoom === "page" ? Math.max(0.2, Math.min((box.w - 56) / (curGeo?.vw ?? 1), (box.h - 32) / (curGeo?.vh ?? 1))) : (zoom / 100) * PX;
  const pct = Math.round((scale / PX) * 100);

  // ── Marks and their undo ──
  const commit = (next: Ann[]) => { past.current.push(annsRef.current); if (past.current.length > 100) past.current.shift(); future.current = []; setAnns(next); setDirty(true); setSaved(""); };
  const snap = () => { past.current.push(annsRef.current); future.current = []; };
  const undoSnap = () => { past.current.pop(); };
  const live = (id: string, fn: (a: Ann) => Ann) => { setAnns((l) => l.map((a) => (a.id === id ? fn(a) : a))); setDirty(true); setSaved(""); };
  const undo = () => { const p = past.current.pop(); if (!p) return; future.current.push(annsRef.current); setAnns(p); setSelId(null); };
  const redo = () => { const f = future.current.pop(); if (!f) return; past.current.push(annsRef.current); setAnns(f); setSelId(null); };
  const sel = anns.find((a) => a.id === selId) ?? null;
  const patchSel = (patch: Partial<Ann>) => { if (sel) { snap(); live(sel.id, (a) => ({ ...a, ...patch })); } };
  const del = () => { if (sel) { commit(anns.filter((a) => a.id !== sel.id)); setSelId(null); } };

  const setTool = (t: Tool) => { setToolState(t); setEditing(null); if (t !== "select") setSelId(null); const c = TOOL_COLOUR[t]; if (c) setColour(c); };
  const textStyle = { font, size, bold, italic };

  const place = (page: number, p: [number, number]) => {
    if (tool === "stamp") {
      const [label, c] = STAMPS[stamp] ?? STAMPS[0];
      const text = label, sz = 22;
      const a: Ann = { id: uid(), page, kind: "stamp", x: p[0] - 70, y: p[1] - 18, w: Math.max(80, text.length * sz * 0.72 + 20), h: sz * 1.7, color: c, width: 2, text, size: sz };
      commit([...annsRef.current, a]); setSelId(a.id); setToolState("select"); return;
    }
    const a: Ann = { id: uid(), page, kind: tool as Kind, x: p[0], y: p[1], w: tool === "note" ? 170 : 220, h: 0, color: colour, width, text: "", ...textStyle };
    commit([...annsRef.current, a]); setSelId(a.id); setEditing(a.id); setToolState("select");
  };
  const quickMark = (text: string) => {
    if (!doc) return; const page = cur, g = geos[page];
    const a: Ann = { id: uid(), page, kind: "text", x: g.vw / 2 - 20, y: g.vh / 2, w: Math.max(30, text.length * 12), h: 0, color: "#111111", width, text, size: 18, font: "Arial" };
    commit([...annsRef.current, a]); setSelId(a.id); setToolState("select");
  };
  const endEdit = (id: string, text: string) => { setEditing(null); if (!text.trim()) { setAnns((l) => l.filter((a) => a.id !== id)); return; } setAnns((l) => l.map((a) => (a.id === id ? { ...a, text } : a))); setDirty(true); };

  // Highlight, underline and strike-out act on the words picked with the mouse.
  useEffect(() => {
    const el = scroller.current; if (!el || !doc) return;
    const kinds: Partial<Record<Tool, Kind>> = { highlight: "highlight", underline: "underline", strike: "strike" };
    const up = () => {
      const kind = kinds[tool]; const s = window.getSelection();
      if (!kind || !s || s.isCollapsed || !s.rangeCount) return;
      const range = s.getRangeAt(0); const byPage = new Map<number, Rect[]>();
      for (const r of Array.from(range.getClientRects())) {
        if (r.width < 1 || r.height < 1) continue;
        const pageEl = (document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).find((x) => (x as HTMLElement).classList?.contains("pdf-page")) as HTMLElement | undefined);
        if (!pageEl) continue;
        const pr = pageEl.getBoundingClientRect(), n = Number(pageEl.dataset.page);
        const list = byPage.get(n) ?? []; list.push({ x: (r.left - pr.left) / scale, y: (r.top - pr.top) / scale, w: r.width / scale, h: r.height / scale }); byPage.set(n, list);
      }
      if (!byPage.size) return;
      const made = [...byPage].map(([page, rects]) => { const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y)); return { id: uid(), page, kind, x, y, w: 0, h: 0, color: colour, width, rects } as Ann; });
      commit([...annsRef.current, ...made]); s.removeAllRanges();
    };
    el.addEventListener("pointerup", up);
    return () => el.removeEventListener("pointerup", up);
  });
  // The hand tool pans the page by dragging.
  useEffect(() => {
    const el = scroller.current; if (!el || tool !== "hand") return;
    const down = (e: PointerEvent) => { const sx = e.clientX, sy = e.clientY, l = el.scrollLeft, t = el.scrollTop; const mv = (ev: PointerEvent) => { el.scrollLeft = l - (ev.clientX - sx); el.scrollTop = t - (ev.clientY - sy); }; const end = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", end); }; window.addEventListener("pointermove", mv); window.addEventListener("pointerup", end); };
    el.addEventListener("pointerdown", down); return () => el.removeEventListener("pointerdown", down);
  }, [tool, doc]);
  // Which page is in front.
  useEffect(() => {
    const el = scroller.current; if (!el || !doc) return;
    const on = () => { const mid = el.getBoundingClientRect().top + el.clientHeight / 2; let best = 0, gap = Infinity; el.querySelectorAll<HTMLElement>(".pdf-page").forEach((p) => { const r = p.getBoundingClientRect(); const d = Math.abs((r.top + r.bottom) / 2 - mid); if (d < gap) { gap = d; best = Number(p.dataset.page); } }); setCur(best); };
    el.addEventListener("scroll", on, { passive: true }); return () => el.removeEventListener("scroll", on);
  }, [doc, geos]);
  const goto = (n: number) => { const i = Math.max(0, Math.min(geos.length - 1, n)); scroller.current?.querySelector<HTMLElement>(`.pdf-page[data-page="${i}"]`)?.scrollIntoView({ block: "start" }); setCur(i); };

  // ── Files ──
  /** Reads a PDF: the viewer's copy, where each page sits, and its form fields. */
  const parse = async (data: Uint8Array, fresh = false) => {
    const pdfjs = await getPdfjs();
    if (fresh) setPdfPassword(undefined);
    let password: string | undefined, pdf: any;
    for (;;) {
      try { pdf = await pdfjs.getDocument({ data: data.slice(), password, fontExtraProperties: true }).promise; break; }
      catch (e: any) {
        if (e?.name !== "PasswordException") throw e;
        const r = await ask(e.code === 2 ? "Wrong password. Try again" : "This PDF is password protected", [{ name: "pw", label: "Password" }]);
        if (!r) return null;
        password = r.pw;
      }
    }
    const list: Geo[] = [];
    for (let i = 1; i <= pdf.numPages; i++) { const p = await pdf.getPage(i); const v = p.getViewport({ scale: 1 }); const [x0, y0, x1, y1] = p.view; list.push({ x0, y0, x1, y1, rotate: ((p.rotate % 360) + 360) % 360, vw: v.width, vh: v.height }); }
    if (password) setPdfPassword(password);
    let fields: FormField[] = []; try { fields = await readForm(data, list); } catch { /* no form, or one we can't read */ }
    return { pdf, list, fields, password };
  };
  const load = async (file: File, h?: any) => {
    setBusy("Opening…");
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const r = await parse(data, true);
      if (!r) { setBusy(""); return; }
      doc?.destroy?.();
      past.current = []; future.current = []; textsRef.current = null; hist.current = [];
      setDoc(r.pdf); setBytes(data); setGeos(r.list); setAnns([]); setDeco(r.password ? { protect: { user: r.password, owner: r.password, print: true, copy: true, modify: true } } : {}); setPicked([]); setForm(r.fields); setValues(Object.fromEntries(r.fields.map((f) => [f.name, f.value]))); setSelId(null); setEditing(null);
      setName(file.name.replace(/\.pdf$/i, "")); setHandle(h ?? null); setSaved(""); setSaid(r.fields.length ? `${r.fields.length} fillable fields found` : ""); setDirty(false); setCur(0); setZoom("auto"); setFound([]);
    } catch { setSaid("That file couldn't be opened. Choose a PDF file."); }
    setBusy("");
  };
  const hasDeco = () => JSON.stringify(deco) !== "{}";
  /** The PDF with every mark, filled field and page setting written in. */
  const bake = async () => (anns.length || hasDeco() || form.length ? (await writePdf(bytes!, anns, geos, form, values, deco)).data : bytes!);
  const take = (r: NonNullable<Awaited<ReturnType<typeof parse>>>, data: Uint8Array) => {
    doc?.destroy?.(); textsRef.current = null;
    setDoc(r.pdf); setBytes(data); setGeos(r.list); setForm(r.fields); setValues(Object.fromEntries(r.fields.map((f) => [f.name, f.value])));
  };
  /** A change to the pages themselves. The marks so far are written in first, so Undo page change brings everything back. */
  const structural = async (fn: (b: Uint8Array) => Promise<Uint8Array>, goTo?: number) => {
    if (!bytes) return; setBusy("Working…");
    const before = { bytes, anns, values, deco, form, geos, cur };
    try {
      const out = await fn(await bake());
      const r = await parse(out); if (!r) { setBusy(""); return; }
      hist.current.push(before);
      take(r, out); setAnns([]); setDeco((d) => ({ ...(d.protect ? { protect: d.protect } : {}), ...(d.meta ? { meta: d.meta } : {}), ...(d.sanitize ? { sanitize: true } : {}), ...(d.flatten ? { flatten: true } : {}) })); past.current = []; future.current = []; setSelId(null); setPicked([]); setDirty(true); setSaved("");
      const to = Math.max(0, Math.min(r.list.length - 1, goTo ?? cur)); setCur(to); setTimeout(() => goto(to), 150);
    } catch (e: any) { setSaid(/encrypt/i.test(String(e?.message)) ? "This PDF is protected, so its pages can't be changed yet." : "That change couldn't be made."); }
    setBusy("");
  };
  const undoPages = async () => {
    const h = hist.current.pop(); if (!h) return; setBusy("Working…");
    try {
      const r = await parse(h.bytes); if (!r) return;
      take(r, h.bytes); setAnns(h.anns); setValues(h.values); setDeco(h.deco); setForm(h.form); setPicked([]); setSelId(null); past.current = []; future.current = []; setCur(h.cur); setTimeout(() => goto(h.cur), 150);
    } catch { setSaid("That change couldn't be undone."); }
    setBusy("");
  };
  const chosen = () => (picked.length ? [...picked].sort((a, b) => a - b) : [cur]);
  const pageText = (idx: number[]) => (idx.length === 1 ? `page ${idx[0] + 1}` : `${idx.length} pages`);
  const download = (data: Uint8Array, file: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/pdf" })); a.download = file; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30_000); };
  const rotate = (d: number) => { const idx = chosen(); void structural((b) => rotatePages(b, idx, d)); };
  const removePages = () => { const idx = chosen(); if (idx.length >= geos.length) return setSaid("A PDF needs at least one page."); void structural((b) => deletePages(b, idx), Math.max(0, idx[0] - 1)); };
  const extract = async () => { const idx = chosen(); const data = await extractPages(await bake(), idx); const r = await saveFile(new Blob([data as BlobPart], { type: "application/pdf" }), `${name || "Document"}-${pageText(idx).replace(" ", "")}.pdf`, PDF, undefined, true); if (r) setSaid(`Saved ${pageText(idx)} as ${r.name}`); };
  const split = async () => {
    const r = await ask("Split into files", [{ name: "n", label: "Pages in each file", value: "1", type: "number" }]); if (!r) return;
    const n = Math.max(1, Math.floor(Number(r.n) || 1)); const files = await splitPages(await bake(), n);
    files.forEach((f, k) => setTimeout(() => download(f, `${name || "Document"}-part${k + 1}.pdf`), k * 400)); setSaid(`Split into ${files.length} file${files.length === 1 ? "" : "s"}`);
  };
  const addBlank = () => { const g = geos[cur]; void structural((b) => blankPage(b, cur, [g.x1 - g.x0, g.y1 - g.y0]), cur + 1); };
  const mergeIn = async (end: boolean) => {
    const f = await pickFile(PDF, ".pdf,application/pdf"); if (!f) return;
    const other = new Uint8Array(await f.file.arrayBuffer()), after = end ? geos.length - 1 : cur;
    void structural((b) => insertPdf(b, other, after), after + 1);
  };
  const moveBy = (dir: -1 | 1) => { const idx = chosen(); const to = dir < 0 ? Math.max(0, idx[0] - 1) : Math.min(geos.length, idx[idx.length - 1] + 2); void structural((b) => movePages(b, idx, to), dir < 0 ? to : to - idx.length); };
  const dragFrom = useRef<number[]>([]);
  const dropAt = (to: number) => { const idx = dragFrom.current; dragFrom.current = []; if (!idx.length || idx.includes(to)) return; void structural((b) => movePages(b, idx, to), to > idx[0] ? to - idx.length : to); };
  const crop = async () => {
    const idx = chosen(); const r = await ask(`Crop ${pageText(idx)} (points to cut off)`, ["top", "bottom", "left", "right"].map((k) => ({ name: k, label: k[0].toUpperCase() + k.slice(1), value: "0", type: "number" as const }))); if (!r) return;
    const m = { top: +r.top || 0, bottom: +r.bottom || 0, left: +r.left || 0, right: +r.right || 0 }; void structural((b) => cropPages(b, idx, geos, m));
  };
  const pickPage = (i: number, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey) setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
    else if (e.shiftKey) { const from = picked.length ? picked[picked.length - 1] : cur; const [a, b] = from < i ? [from, i] : [i, from]; setPicked(Array.from({ length: b - a + 1 }, (_, k) => a + k)); }
    else setPicked([i]);
    goto(i);
  };
  const setPassword = async () => {
    const p = deco.protect;
    const r = await ask("Protect with a password (leave the open password empty to remove it)", [{ name: "user", label: "Password to open the file", value: p?.user ?? "" }, { name: "owner", label: "Password to change the settings later (optional)", value: p?.owner ?? "" }, { name: "print", label: "Allow printing? (yes or no)", value: p?.print === false ? "no" : "yes" }, { name: "copy", label: "Allow copying text? (yes or no)", value: p?.copy === false ? "no" : "yes" }, { name: "modify", label: "Allow editing pages? (yes or no)", value: p?.modify === false ? "no" : "yes" }]);
    if (!r) return;
    const yes = (v: string) => !/^\s*n/i.test(v);
    setDeco((d) => ({ ...d, protect: r.user ? { user: r.user, owner: r.owner, print: yes(r.print), copy: yes(r.copy), modify: yes(r.modify) } : undefined })); setDirty(true); setSaved("");
    setSaid(r.user ? "Password set. It is written when you save." : "Password removed. It is gone from the file when you save.");
  };
  const applyRedactions = async () => {
    const marks = anns.filter((a) => a.kind === "redact");
    if (!marks.length) return setSaid("Mark the areas to black out first.");
    await structural(async (b) => {
      const pdfjs = await getPdfjs(); const src = await pdfjs.getDocument({ data: b.slice() }).promise; const S = 2.5; const items: { page: number; jpeg: Uint8Array; w: number; h: number }[] = [];
      for (const pageNo of [...new Set(marks.map((m) => m.page))]) {
        const page = await src.getPage(pageNo + 1), vp = page.getViewport({ scale: S });
        const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
        await page.render({ canvas: c, viewport: vp }).promise;
        const g = c.getContext("2d")!; g.fillStyle = "#000";
        for (const m of marks.filter((x) => x.page === pageNo)) g.fillRect(m.x * S, m.y * S, m.w * S, m.h * S);
        const blob: Blob = await new Promise((done) => c.toBlob((x) => done(x!), "image/jpeg", 0.88));
        items.push({ page: pageNo, jpeg: new Uint8Array(await blob.arrayBuffer()), w: geos[pageNo].vw, h: geos[pageNo].vh });
      }
      src.destroy?.();
      return replacePagesWithImages(b, items);
    });
    setSaid(`${marks.length} area${marks.length === 1 ? "" : "s"} blacked out for good. The pages that had them are now pictures.`);
  };
  const searchRedact = async () => {
    const r = await ask("Find text and black it out", [{ name: "q", label: "Text to remove from every page" }]); const q = r?.q.trim().toLowerCase(); if (!q) return;
    setBusy("Searching…"); const pdfjs = await getPdfjs(); const made: Ann[] = [];
    for (let i = 0; i < doc.numPages; i++) {
      const page = await doc.getPage(i + 1), vp = page.getViewport({ scale: 1 }), content = await page.getTextContent();
      for (const it of content.items as any[]) {
        if (!it.str) continue; const low = it.str.toLowerCase(); const t = pdfjs.Util.transform(vp.transform, it.transform);
        for (let at = low.indexOf(q); at >= 0; at = low.indexOf(q, at + q.length)) {
          const per = it.width / it.str.length;
          made.push({ id: uid(), page: i, kind: "redact", x: t[4] + per * at - 1, y: t[5] - it.height * 1.0, w: per * q.length + 2, h: it.height * 1.2, color: "#000000", width: 1 });
        }
      }
    }
    setBusy(""); if (!made.length) return setSaid("Nothing found.");
    commit([...annsRef.current, ...made]); setSaid(`${made.length} place${made.length === 1 ? "" : "s"} marked. Press Apply redactions to remove them for good.`);
  };
  const addSignature = (src: string) => {
    const im = new window.Image();
    im.onload = () => { const g = geos[cur]; const w = Math.min(180, g.vw * 0.4), h = w * (im.height / im.width); const a: Ann = { id: uid(), page: cur, kind: "image", x: (g.vw - w) / 2, y: g.vh * 0.7, w, h, color: "#000000", width: 0, src }; commit([...annsRef.current, a]); setSelId(a.id); setToolState("select"); };
    im.src = src; setSigOpen(false);
  };
  const compress = async () => {
    const r = await ask("Make the file smaller", [{ name: "q", label: "Picture quality, 20 to 95", value: "60", type: "number" }, { name: "max", label: "Biggest picture side in pixels", value: "1600", type: "number" }]); if (!r) return;
    const before = bytes!.length; setBusy("Compressing…"); let saved = "", after = before;
    await structural(async (b) => { const o = await compressPdf(b, Math.min(0.95, Math.max(0.2, (+r.q || 60) / 100)), Math.max(400, +r.max || 1600)); saved = `${o.images} picture${o.images === 1 ? "" : "s"} made smaller`; after = o.data.length; return o.data; });
    setSaid(`${saved}. Size now ${((after / 1024) | 0).toLocaleString()} KB (was ${((before / 1024) | 0).toLocaleString()} KB). Pictures that aren't ordinary JPEGs are left as they are.`);
  };
  const makeFromPictures = async (files: FileList) => {
    setBusy("Making PDF…");
    try {
      const list: { data: Uint8Array; png: boolean }[] = [];
      for (const f of Array.from(files)) {
        if (f.type === "image/png" || f.type === "image/jpeg") { list.push({ data: new Uint8Array(await f.arrayBuffer()), png: f.type === "image/png" }); continue; }
        const bmp = await createImageBitmap(f), c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height; c.getContext("2d")!.drawImage(bmp, 0, 0);
        list.push({ data: new Uint8Array(await (await new Promise<Blob>((d) => c.toBlob((x) => d(x!), "image/png"))).arrayBuffer()), png: true });
      }
      const out = await picturesToPdf(list); await load(new File([out as BlobPart], "Pictures.pdf", { type: "application/pdf" })); setDirty(true);
    } catch { setSaid("Those pictures couldn't be turned into a PDF."); }
    setBusy("");
  };
  const properties = async () => {
    let info: any = {}; try { info = (await doc.getMetadata()).info ?? {}; } catch { /* none */ }
    const m = deco.meta;
    const r = await ask("Document properties", [{ name: "title", label: "Title", value: m?.title ?? info.Title ?? "" }, { name: "author", label: "Author", value: m?.author ?? info.Author ?? "" }, { name: "subject", label: "Subject", value: m?.subject ?? info.Subject ?? "" }, { name: "keywords", label: "Keywords, separated by commas", value: m?.keywords ?? info.Keywords ?? "" }]);
    if (!r) return; setDeco((d) => ({ ...d, meta: { title: r.title, author: r.author, subject: r.subject, keywords: r.keywords } })); setDirty(true); setSaved("");
  };
  const watermark = async () => {
    const w = deco.watermark;
    const r = await ask("Watermark (leave the text empty to remove it)", [{ name: "text", label: "Text", value: w?.text ?? "CONFIDENTIAL" }, { name: "size", label: "Size", value: String(w?.size ?? 72), type: "number" }, { name: "color", label: "Colour (hex)", value: w?.color ?? "#999999" }, { name: "opacity", label: "Strength, 5 to 100", value: String(Math.round((w?.opacity ?? 0.3) * 100)), type: "number" }, { name: "angle", label: "Turn, in degrees", value: String(w?.angle ?? 45), type: "number" }]);
    if (!r) return;
    setDeco((d) => ({ ...d, watermark: r.text.trim() ? { text: r.text.trim(), size: Math.max(8, +r.size || 72), color: /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : "#999999", opacity: Math.min(1, Math.max(0.05, (+r.opacity || 30) / 100)), angle: +r.angle || 0 } : undefined })); setDirty(true); setSaved("");
  };
  const headerFooter = async () => {
    const h = deco.header ?? ["", "", ""], f = deco.footer ?? ["", "", ""];
    const r = await ask("Header and footer — use {page}, {pages} and {date}", [{ name: "h0", label: "Header, left", value: h[0] }, { name: "h1", label: "Header, centre", value: h[1] }, { name: "h2", label: "Header, right", value: h[2] }, { name: "f0", label: "Footer, left", value: f[0] }, { name: "f1", label: "Footer, centre", value: f[1] || (h.some(Boolean) || f.some(Boolean) ? "" : "Page {page} of {pages}") }, { name: "f2", label: "Footer, right", value: f[2] }, { name: "size", label: "Text size", value: String(deco.hfSize ?? 10), type: "number" }]);
    if (!r) return;
    const hh: [string, string, string] = [r.h0, r.h1, r.h2], ff: [string, string, string] = [r.f0, r.f1, r.f2];
    setDeco((d) => ({ ...d, header: hh.some(Boolean) ? hh : undefined, footer: ff.some(Boolean) ? ff : undefined, hfSize: Math.max(6, +r.size || 10) })); setDirty(true); setSaved("");
  };
  const addLink = async (a: Ann) => {
    const r = await ask("Add link", [{ name: "to", label: "Web address, or a page number to jump to" }]); if (!r?.to.trim()) return;
    const v = r.to.trim(); const src = /^\d+$/.test(v) ? `#page=${v}` : /^[a-z]+:/i.test(v) ? v : `https://${v}`;
    commit([...annsRef.current, { ...a, src, text: v }]); setSelId(a.id);
  };
  const editSpan = (page: number, r: Rect, text: string) => {
    const cover: Ann = { id: uid(), page, kind: "rect", x: r.x - 1, y: r.y - 1, w: r.w * 1.15 + 8, h: r.h + 2, color: "#ffffff", fill: "#ffffff", width: 0 };
    const t: Ann = { id: uid(), page, kind: "text", x: r.x, y: r.y - r.h * 0.05, w: r.w + 24, h: 0, color: "#111111", width: 1, text, size: Math.round(r.h * 0.9 * 10) / 10, font: "Arial" };
    commit([...annsRef.current, cover, t]); setSelId(t.id); setEditing(t.id); setToolState("select");
  };
  const open = async () => { const picked = await pickFile(PDF, ".pdf,application/pdf"); if (picked) await load(picked.file, picked.handle); };
  const build = async (final = false) => {
    if (!bytes) return null;
    if (anns.some((a) => a.kind === "redact")) { setSaid("Apply the redactions first (Protect tab). Until then the hidden words are still in the file."); setTab("protect"); return null; }
    try { const r = await writePdf(bytes, anns, geos, form, values, deco, final); if (r.skipped.length) setSaid(`Some fields couldn't take that text: ${r.skipped.slice(0, 3).join(", ")}`); return new Blob([r.data as BlobPart], { type: "application/pdf" }); }
    catch (e: any) { setSaid(/encrypt/i.test(String(e?.message)) ? "This PDF is protected, so changes can't be saved into it yet." : "The PDF couldn't be saved."); return null; }
  };
  const loadRef = useRef<(f: File, h?: any) => Promise<void>>(async () => {});
  loadRef.current = load;
  useEffect(() => { whatsappFile().then((p) => p && void loadRef.current(p.file)).catch((e) => alert(e.message)); }, []);
  const save = async (as = false) => {
    if (!doc) return; setBusy("Saving…");
    const blob = await build(true);
    if (blob) { const r = await saveFile(blob, `${name || "Document"}.pdf`, PDF, handle, as); if (r) { setHandle(r.handle ?? null); if (r.handle) setName(r.name.replace(/\.pdf$/i, "")); setSaved("Saved"); setDirty(false); if (!said.startsWith("Some")) setSaid(""); } }
    setBusy("");
  };
  const print = async () => {
    const blob = await build(); if (!blob) return;
    // The Windows app has no browser print window: it asks for a printer itself.
    try { if (await deskPrintPdf(async () => new Uint8Array(await blob.arrayBuffer()), name || "PDF")) return; } catch (e) { setSaid((e as Error).message); return; }
    const f = document.createElement("iframe"); f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0"; f.src = URL.createObjectURL(blob);
    f.onload = () => { try { f.contentWindow?.focus(); f.contentWindow?.print(); } catch { window.open(f.src); } setTimeout(() => { URL.revokeObjectURL(f.src); f.remove(); }, 60_000); };
    document.body.appendChild(f);
  };
  const addPicture = (file: File) => {
    if (!doc) return; const r = new FileReader();
    r.onload = () => { const src = String(r.result), im = new window.Image(); im.onload = () => { const g = geos[cur]; const w = Math.min(g.vw * 0.5, im.width), h = w * (im.height / im.width); const a: Ann = { id: uid(), page: cur, kind: "image", x: (g.vw - w) / 2, y: (g.vh - h) / 2, w, h, color: "#000000", width: 0, src }; commit([...annsRef.current, a]); setSelId(a.id); setTool("select"); }; im.src = src; };
    r.readAsDataURL(file);
  };


  // ── Convert and read scanned pages ──
  /** The PDF as pdf.js sees it with every mark written in, so a conversion matches what is on screen. */
  const forConvert = async () => {
    if (anns.some((a) => a.kind === "redact")) { setSaid("Apply the redactions first (Protect tab)."); setTab("protect"); return null; }
    if (!anns.length && !hasDeco() && !form.length) return doc;
    const pdfjs = await getPdfjs(); return pdfjs.getDocument({ data: (await bake()).slice() }).promise;
  };
  const reader = (lang: OcrLang) => async (canvas: HTMLCanvasElement, scale: number) => (await recognise(canvas, scale, lang, setBusy)).lines;
  const gather = async (d: any, ocr: boolean) => {
    const out: PageLines[] = [];
    for (let i = 0; i < d.numPages; i++) { setBusy(`Reading page ${i + 1} of ${d.numPages}…`); out.push(await pageLines(d, i, ocr ? reader(ocrLang) : undefined)); }
    return out;
  };
  const convertFrom = async (kind: "word" | "excel" | "ppt" | "jpg" | "png" | "text") => {
    if (!doc) return; setBusy("Starting…"); setSaid("");
    try {
      const d = await forConvert(); if (!d) { setBusy(""); return; }
      const base = name || "Document"; let blob: Blob, file: string, types: FileType[] | undefined, note = "";
      if (kind === "jpg" || kind === "png") {
        const r = await toPictures(d, kind === "png", 150, base, (n) => setBusy(`Page ${n} of ${d.numPages}…`)); blob = r.blob; file = r.file;
        types = file.endsWith(".zip") ? [{ description: "Zip of pictures", accept: { "application/zip": [".zip"] } }] : [{ description: "Picture", accept: kind === "png" ? { "image/png": [".png"] } : { "image/jpeg": [".jpg"] } }];
      } else {
        const pages = await gather(d, true), scanned = pages.filter((p) => p.scanned).length;
        if (!pages.some((p) => p.lines.length)) { setSaid("No words could be found on these pages."); setBusy(""); return; }
        if (scanned) { ocrText.current = plainText(pages); note = ` ${scanned} scanned page${scanned === 1 ? " was" : "s were"} read with the page reader, so check the words.`; }
        setBusy("Making the file…");
        if (kind === "word") { blob = await toWord(pages); file = `${base}.docx`; types = WORD_T; }
        else if (kind === "excel") { blob = await toExcel(pages); file = `${base}.xlsx`; types = EXCEL_T; }
        else if (kind === "ppt") { blob = await toPowerPoint(d, pages, (n) => setBusy(`Slide ${n} of ${d.numPages}…`)); file = `${base}.pptx`; types = PPT_T; }
        else { blob = new Blob(["\ufeff" + plainText(pages)], { type: "text/plain;charset=utf-8" }); file = `${base}.txt`; types = TXT_T; }
      }
      if (d !== doc) d.destroy?.();
      const r = await saveFile(blob, file, types!, undefined, true);
      setSaid(r ? `Saved ${r.name}.${note}${kind === "ppt" ? " Each page is a picture on its slide; the page's words are in the slide notes." : ""}` : "");
    } catch (e: any) { console.error("convert failed", e); setSaid("That conversion didn't work."); }
    setBusy("");
  };
  const convertTo = async (kind: "word" | "excel" | "ppt") => {
    const picked = await pickFile(kind === "word" ? WORD_T : kind === "excel" ? EXCEL_T : PPT_T, kind === "word" ? ".docx" : kind === "excel" ? ".xlsx" : ".pptx");
    if (!picked) return; setBusy("Making the PDF…"); setSaid("");
    try {
      const f = picked.file, prog = (n: number, of: number) => setBusy(`Page ${n} of ${of}…`);
      const out = kind === "word" ? await wordToPdf(f, prog) : kind === "excel" ? await excelToPdf(f, prog) : await slidesToPdf(f, prog);
      await load(new File([out as BlobPart], `${f.name.replace(/\.[^.]+$/, "")}.pdf`, { type: "application/pdf" })); setDirty(true);
      setSaid("Made from the file. Pages are pictures of the original, so they can't be searched until you press Make searchable (Convert tab).");
    } catch (e: any) { console.error("to pdf failed", e); setSaid("That file couldn't be turned into a PDF."); }
    setBusy("");
  };
  const makeSearchable = async () => {
    if (!doc) return; setBusy("Starting the reader…"); setSaid("");
    try {
      const d = await forConvert(); if (!d) { setBusy(""); return; }
      const words = new Map<number, Word[]>(), texts: string[] = []; let todo = 0, conf = 0;
      for (let i = 0; i < d.numPages; i++) {
        const page = await d.getPage(i + 1);
        if ((await page.getTextContent()).items.some((x: any) => x.str?.trim())) { texts.push(""); continue; }
        todo++; setBusy(`Reading page ${i + 1} of ${d.numPages}…`);
        const { renderPage } = await import("./pdf-convert.ts"), canvas = await renderPage(d, i, 2.5);
        const r = await recognise(canvas, 2.5, ocrLang, (m) => setBusy(`Page ${i + 1}: ${m}`));
        words.set(i, r.words); texts.push(r.lines.map((l) => l.text).join("\n")); conf += r.confidence;
      }
      if (d !== doc) d.destroy?.();
      if (!todo) { setSaid("Every page already has text you can search. Nothing to do."); setBusy(""); return; }
      ocrText.current = texts.map((t, i) => (t ? `— Page ${i + 1} —\n${t}` : "")).filter(Boolean).join("\n\n");
      let written = 0, skipped = 0;
      await structural(async (b) => { const o = await addTextLayer(b, words, geos); written = o.written; skipped = o.skipped; return o.data; });
      setSaid(`${todo} scanned page${todo === 1 ? "" : "s"} read (about ${Math.round(conf / todo)}% sure). ${written} words can now be searched${skipped ? `; ${skipped} words (such as Urdu) can't be hidden in the file, so use Recognised text to copy them` : ""}.`);
      setReadText(ocrText.current);
    } catch (e: any) { console.error("ocr failed", e); setSaid("The scanned pages couldn't be read."); }
    setBusy("");
  };

  // ── Find ──
  const runFind = async (next = true) => {
    if (!doc || !find.trim()) { setFound([]); return; }
    if (!textsRef.current) { const t: string[] = []; for (let i = 1; i <= doc.numPages; i++) { const c = await (await doc.getPage(i)).getTextContent(); t.push(c.items.map((x: any) => x.str).join(" ").toLowerCase()); } textsRef.current = t; }
    const q = find.trim().toLowerCase(); const hits = textsRef.current.map((t, i) => (t.includes(q) ? i : -1)).filter((i) => i >= 0);
    setFound(hits);
    if (!hits.length) { setSaid("Nothing found."); return; }
    setSaid(`Found on ${hits.length} page${hits.length === 1 ? "" : "s"}`);
    const after = next ? hits.find((i) => i > cur) : [...hits].reverse().find((i) => i < cur);
    goto(after ?? (next ? hits[0] : hits[hits.length - 1]));
  };

  // ── Roman Urdu and speech inside a text box ──
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { (e.currentTarget as HTMLElement).blur(); return; }
    if (!roman || e.ctrlKey || e.metaKey || e.altKey || !(e.key === " " || /^[,.?;]$/.test(e.key))) return;
    const s = window.getSelection(); if (!s || !s.isCollapsed || !s.anchorNode || s.anchorNode.nodeType !== 3) return;
    const node = s.anchorNode as Text, at = s.anchorOffset, m = /([A-Za-z][A-Za-z'-]*)$/.exec(node.data.slice(0, at));
    if (!m) { if (/^[,.?;]$/.test(e.key) && /[؀-ۿ]$/.test(node.data.slice(0, at))) { e.preventDefault(); document.execCommand("insertText", false, urduMark(e.key)); } return; }
    e.preventDefault();
    const range = document.createRange(); range.setStart(node, at - m[1].length); range.setEnd(node, at); s.removeAllRanges(); s.addRange(range);
    document.execCommand("insertText", false, toUrdu(m[1]) + urduMark(e.key));
  };
  const toggleVoice = () => {
    if (listening) { recogniser.current?.stop(); return; }
    const Rec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Rec) return setSaid("Speaking to type needs Google Chrome or Microsoft Edge.");
    if (!editing) return setSaid("Double-click a text box first, then speak.");
    const r = new Rec(); r.lang = voiceLang; r.continuous = true; r.interimResults = false;
    r.onresult = (e: any) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) document.execCommand("insertText", false, e.results[i][0].transcript.trim() + " "); };
    r.onerror = (e: any) => setSaid(e.error === "not-allowed" ? "Allow the microphone to speak to type." : e.error === "network" ? "Speaking to type needs an internet connection (use Chrome or Edge)." : "");
    r.onend = () => setListening(false); recogniser.current = r; setListening(true); setSaid(""); r.start();
  };

  const setValue = (n: string, v: string | boolean) => { setValues((x) => ({ ...x, [n]: v })); setDirty(true); setSaved(""); };
  const zoomBy = (d: number) => setZoom(Math.max(25, Math.min(500, Math.round(pct / 5) * 5 + d)));
  const idle = (fn: () => unknown) => () => (typingNow() ? false : fn());
  useShortcuts({
    "ctrl+o": () => setBs("open"), "ctrl+s": () => void save(false), "ctrl+shift+s": () => void save(true), "ctrl+p": () => setBs("print"),
    "ctrl+f": () => { setPane(true); setTab("home"); }, "f3": idle(() => runFind(true)), "shift+f3": idle(() => runFind(false)),
    "ctrl+z": idle(undo), "ctrl+y": idle(redo), "ctrl+shift+z": idle(redo),
    "ctrl+=": () => zoomBy(25), "ctrl++": () => zoomBy(25), "ctrl+shift++": () => zoomBy(25), "ctrl+-": () => zoomBy(-25),
    "ctrl+0": () => setZoom("page"), "ctrl+1": () => setZoom(100), "ctrl+2": () => setZoom("width"),
    pagedown: idle(() => goto(cur + 1)), pageup: idle(() => goto(cur - 1)),
    delete: idle(() => (sel ? del() : false)), backspace: idle(() => (sel ? del() : false)),
    escape: () => { if (editing) return false; if (pane) { setPane(false); return; } if (selId) { setSelId(null); return; } if (tool !== "select") { setTool("select"); return; } return false; },
    v: idle(() => setTool("select")), h: idle(() => setTool("hand")), u: idle(() => setTool("highlight")), t: idle(() => setTool("text")),
  });

  const api: Api = { tool, scale, selId, editing, colour, width, add: (a) => { commit([...annsRef.current, a]); setSelId(a.id); }, select: setSelId, snap, undoSnap, live, edit: setEditing, endEdit, place, setValue, onKey, editSpan, addLink };
  const T = (t: Tool, icon: any, label: string, shortcut?: string) => <RBtn big icon={icon} label={label} shortcut={shortcut} active={tool === t} onClick={() => setTool(t)} />;
  const comments = useMemo(() => anns.slice().sort((a, b) => a.page - b.page || bbox(a).y - bbox(b).y), [anns]);
  const label: Record<Kind, string> = { highlight: "Highlight", underline: "Underline", strike: "Strikethrough", ink: "Drawing", rect: "Rectangle", ellipse: "Ellipse", line: "Line", arrow: "Arrow", text: "Text", note: "Note", stamp: "Stamp", image: "Image", link: "Link", redact: "Redaction" };

  const tabs = [
    { id: "file", label: "File", content: (<>
      <Group label="Document"><RBtn big icon={FolderOpen} label="Open" shortcut="Ctrl+O" onClick={open} /><RBtn big icon={Save} label="Save" shortcut="Ctrl+S" onClick={() => save(false)} disabled={!doc} /><RBtn big icon={SaveAll} label="Save as…" shortcut="Ctrl+Shift+S" onClick={() => save(true)} disabled={!doc} /></Group>
      <Group label="Print"><RBtn big icon={Printer} label="Print" shortcut="Ctrl+P" onClick={print} disabled={!doc} /></Group>
    </>) },
    { id: "home", label: "Home", content: (<>
      <Group label="Tools">{T("select", MousePointer2, "Select", "V")}{T("hand", Hand, "Hand", "H")}</Group>
      <Group label="Text markup">{T("highlight", Highlighter, "Highlight", "U")}{T("underline", UnderIcon, "Underline")}{T("strike", Strikethrough, "Strikethrough")}</Group>
      <Group label="Add">{T("text", Type, "Text box", "T")}{T("note", StickyNote, "Note")}{T("ink", Pencil, "Pen")}</Group>
      <Group label="Style"><Stack>
        <Line><RColor icon={Highlighter} title="Colour" value={sel ? sel.color : colour} onChange={(v) => (sel ? patchSel({ color: v }) : setColour(v))} /><RSelect title="Line width" value={String(sel ? sel.width : width)} onChange={(v) => (sel ? patchSel({ width: Number(v) }) : setWidth(Number(v)))} options={[["1", "1 pt"], ["2", "2 pt"], ["3", "3 pt"], ["5", "5 pt"], ["8", "8 pt"]]} /></Line>
        <Line><RSelect title="Font" value={sel?.font ?? font} width={120} onChange={(v) => (sel && (sel.kind === "text" || sel.kind === "note") ? patchSel({ font: v }) : setFont(v))} options={fonts.length ? fonts : ["Arial"]} /><RSelect title="Text size" value={String(sel?.size ?? size)} onChange={(v) => (sel && (sel.kind === "text" || sel.kind === "note") ? patchSel({ size: Number(v) }) : setSize(Number(v)))} options={SIZES.map(String)} /></Line>
      </Stack></Group>
      <Group label="Edit"><Stack><Line><RBtn icon={Undo2} label="Undo" shortcut="Ctrl+Z" onClick={undo} /><RBtn icon={Redo2} label="Redo" shortcut="Ctrl+Y" onClick={redo} /></Line><Line><RBtn icon={Trash2} label="Delete" shortcut="Del" disabled={!sel} onClick={del} /></Line></Stack></Group>
      <Group label="Find"><RBtn big icon={Search} label="Find" shortcut="Ctrl+F" onClick={() => setPane(true)} /></Group>
    </>) },
    { id: "edit", label: "Edit", content: (<>
      <Group label="Text">{T("edittext", PencilLine, "Edit text", "")}{T("text", Type, "Add text", "T")}</Group>
      <Group label="Objects">{T("link", LinkIcon, "Add link")}<RBtn big icon={ImageIcon} label="Image" title="Add a picture to the page" onClick={() => picture.current?.click()} disabled={!doc} /></Group>
      <Group label="Page look"><RBtn big icon={Droplets} label="Watermark" active={!!deco.watermark} onClick={watermark} disabled={!doc} />
        <Stack><Line><RColor icon={PaintBucket} title="Page colour" value={deco.background ?? "#ffffff"} onChange={(v) => { setDeco((d) => ({ ...d, background: v })); setDirty(true); setSaved(""); }} /><span>Background</span></Line><Line><RBtn label="No colour" disabled={!deco.background} onClick={() => setDeco((d) => ({ ...d, background: undefined }))} /></Line></Stack>
        <RBtn big icon={PanelTop} label="Header & Footer" active={!!(deco.header || deco.footer)} onClick={headerFooter} disabled={!doc} /></Group>
    </>) },
    { id: "comment", label: "Comment", content: (<>
      <Group label="Shapes">{T("rect", Square, "Rectangle")}{T("ellipse", Circle, "Ellipse")}{T("line", Minus, "Line")}{T("arrow", ArrowUpRight, "Arrow")}</Group>
      <Group label="Stamps"><Stack>{[0, 1, 2, 3].map((r) => <Line key={r}>{STAMPS.slice(r * 2, r * 2 + 2).map(([t, c], i) => <button key={t} type="button" className={`pdf-stampbtn${tool === "stamp" && stamp === r * 2 + i ? " on" : ""}`} style={{ color: c, borderColor: c }} onClick={() => { setStamp(r * 2 + i); setToolState("stamp"); }}>{t}</button>)}</Line>)}</Stack></Group>
      <Group label="Comments"><RBtn big icon={MessageSquare} label="Comment list" active={listOn} onClick={() => setListOn(!listOn)} /><RBtn big icon={Eraser} label="Remove all" disabled={!anns.length} onClick={() => { commit([]); setSelId(null); }} /></Group>
    </>) },
    { id: "convert", label: "Convert", content: (<>
      <Group label="PDF to"><RBtn big icon={FileTypeIcon} label="Word" onClick={() => convertFrom("word")} disabled={!doc} /><RBtn big icon={FileSpreadsheet} label="Excel" onClick={() => convertFrom("excel")} disabled={!doc} /><RBtn big icon={Presentation} label="PowerPoint" onClick={() => convertFrom("ppt")} disabled={!doc} /><RBtn big icon={FileImage} label="JPG" title="One picture for each page" onClick={() => convertFrom("jpg")} disabled={!doc} /><RBtn big icon={FileImage} label="PNG" onClick={() => convertFrom("png")} disabled={!doc} /><RBtn big icon={FileText} label="Text" onClick={() => convertFrom("text")} disabled={!doc} /></Group>
      <Group label="To PDF from"><RBtn big icon={FileTypeIcon} label="Word" onClick={() => convertTo("word")} /><RBtn big icon={FileSpreadsheet} label="Excel" onClick={() => convertTo("excel")} /><RBtn big icon={Presentation} label="PowerPoint" onClick={() => convertTo("ppt")} /><RBtn big icon={ImagePlus} label="Pictures" onClick={() => pics.current?.click()} /></Group>
      <Group label="Scanned pages (OCR)"><RBtn big icon={ScanText} label="Make searchable" title="Read pages that are only pictures, so their words can be searched" onClick={makeSearchable} disabled={!doc} /><RBtn big icon={ClipboardCopy} label="Recognised text" title="The words found on the last scan" onClick={() => setReadText(ocrText.current || "")} disabled={!ocrText.current} /><Stack><span>Language</span><RSelect title="Language of the scanned pages" value={ocrLang} onChange={(v) => setOcrLang(v as OcrLang)} options={OCR_LANGS} /></Stack></Group>
    </>) },
    { id: "organize", label: "Organize", content: (<>
      <Group label="Rotate"><RBtn big icon={RotateCcw} label="Left" onClick={() => rotate(-90)} disabled={!doc} /><RBtn big icon={RotateCw} label="Right" onClick={() => rotate(90)} disabled={!doc} /></Group>
      <Group label="Pages"><RBtn big icon={Trash2} label="Delete" onClick={removePages} disabled={!doc} /><RBtn big icon={FileOutput} label="Extract" onClick={extract} disabled={!doc} /><RBtn big icon={Scissors} label="Split" onClick={split} disabled={!doc} /><RBtn big icon={Crop} label="Crop" onClick={crop} disabled={!doc} /></Group>
      <Group label="Insert"><RBtn big icon={FilePlus} label="Blank page" onClick={addBlank} disabled={!doc} /><RBtn big icon={Files} label="From PDF" title="Insert the pages of another PDF after this page" onClick={() => mergeIn(false)} disabled={!doc} /><RBtn big icon={FileText} label="Add at end" title="Add the pages of another PDF at the end" onClick={() => mergeIn(true)} disabled={!doc} /></Group>
      <Group label="Order"><RBtn big icon={ArrowUp} label="Move earlier" onClick={() => moveBy(-1)} disabled={!doc} /><RBtn big icon={ArrowDown} label="Move later" onClick={() => moveBy(1)} disabled={!doc} /><RBtn big icon={Undo2} label="Undo page change" onClick={undoPages} disabled={!hist.current.length} /></Group>
      <Group label="Tip"><span className="muted" style={{ maxWidth: "14rem", fontSize: ".78rem" }}>Click a page picture on the left to choose it. Ctrl-click or Shift-click chooses more. Drag a page picture to move it.</span></Group>
    </>) },
    { id: "protect", label: "Protect", content: (<>
      <Group label="Password"><RBtn big icon={Lock} label="Set password" active={!!deco.protect?.user} onClick={setPassword} disabled={!doc} /><RBtn big icon={LockOpen} label="Remove password" disabled={!deco.protect?.user} onClick={() => { setDeco((d) => ({ ...d, protect: undefined })); setDirty(true); setSaved(""); setSaid("Password removed. It is gone from the file when you save."); }} /></Group>
      <Group label="Redact">{T("redact", EyeOff, "Mark area")}<RBtn big icon={Search} label="Find text" title="Mark every place a word or number appears" onClick={searchRedact} disabled={!doc} /><RBtn big icon={ShieldCheck} label={`Apply redactions${anns.some((a) => a.kind === "redact") ? ` (${anns.filter((a) => a.kind === "redact").length})` : ""}`} disabled={!anns.some((a) => a.kind === "redact")} onClick={applyRedactions} /></Group>
      <Group label="Sign"><RBtn big icon={PenLine} label="Signature" title="Draw, type or add a picture of your signature" onClick={() => setSigOpen(true)} disabled={!doc} /></Group>
      <Group label="Hidden data"><RBtn big icon={Eraser} label="Remove hidden info" active={!!deco.sanitize} title="Clear the title, author and other hidden details when saving" onClick={() => { setDeco((d) => ({ ...d, sanitize: !d.sanitize })); setDirty(true); setSaved(""); }} disabled={!doc} /></Group>
    </>) },
    { id: "tools", label: "Tools", content: (<>
      <Group label="Optimize"><RBtn big icon={Minimize2} label="Compress" onClick={compress} disabled={!doc} /></Group>
      <Group label="Create"><RBtn big icon={ImagePlus} label="Pictures to PDF" title="Make a new PDF from pictures" onClick={() => pics.current?.click()} /></Group>
      <Group label="Document"><RBtn big icon={Info} label="Properties" onClick={properties} disabled={!doc} /><RBtn big icon={FileCheck} label="Flatten form" active={!!deco.flatten} title="Turn the filled-in fields into plain page content when saving" onClick={() => { setDeco((d) => ({ ...d, flatten: !d.flatten })); setDirty(true); setSaved(""); }} disabled={!form.length} /></Group>
    </>) },
    { id: "fill", label: "Form", content: (<>
      <Group label="Form"><RBtn big icon={ListChecks} label={fieldsOn ? "Fields shown" : "Show fields"} active={fieldsOn} title="Highlight the form fields" onClick={() => setFieldsOn(!fieldsOn)} /><RBtn big icon={Eraser} label="Clear form" disabled={!form.length} onClick={() => { setValues(Object.fromEntries(form.map((f) => [f.name, f.kind === "check" ? false : ""]))); setDirty(true); }} /></Group>
      <Group label="Type on the page">{T("text", Type, "Add text", "T")}<RBtn big icon={Check} label="Tick" onClick={() => quickMark("✓")} disabled={!doc} /><RBtn big icon={X} label="Cross" onClick={() => quickMark("✗")} disabled={!doc} /><RBtn big icon={Calendar} label="Today" onClick={() => quickMark(new Date().toLocaleDateString("en-GB"))} disabled={!doc} /></Group>
      <Group label="Picture"><RBtn big icon={ImageIcon} label="Add picture" title="Add a picture, such as a signature or stamp image" onClick={() => picture.current?.click()} disabled={!doc} /></Group>
    </>) },
    { id: "urdu", label: "Urdu / Voice", content: (<>
      <Group label="Roman to Urdu"><RBtn big icon={Languages} label={roman ? "Roman Urdu on" : "Roman Urdu"} active={roman} title="Type Roman letters in a text box; each word turns into Urdu when you press space" onClick={() => setRoman(!roman)} /></Group>
      <Group label="Speak to type"><RBtn big icon={Mic} label={listening ? "Listening… stop" : "Speak"} active={listening} onClick={toggleVoice} /><Stack><span>Language</span><RSelect title="Speaking language" value={voiceLang} onChange={setVoiceLang} options={[["ur-PK", "Urdu"], ["en-US", "English"], ["en-GB", "English (UK)"], ["en-IN", "English (India)"]]} /></Stack></Group>
    </>) },
    { id: "view", label: "View", content: (<>
      <Group label="Zoom"><RBtn big icon={ZoomIn} label="Zoom in" shortcut="Ctrl++" onClick={() => zoomBy(25)} /><RBtn big icon={ZoomOut} label="Zoom out" shortcut="Ctrl+-" onClick={() => zoomBy(-25)} /><Stack><RBtn icon={Maximize2} label="Fit width" shortcut="Ctrl+2" onClick={() => setZoom("width")} /><RBtn icon={ALargeSmall} label="Fit page" shortcut="Ctrl+0" onClick={() => setZoom("page")} /><RBtn label="Actual size" shortcut="Ctrl+1" onClick={() => setZoom(100)} /></Stack></Group>
      <Group label="Show"><RBtn big icon={PanelLeft} label="Pages" active={thumbs} onClick={() => setThumbs(!thumbs)} /><RBtn big icon={MessageSquare} label="Comments" active={listOn} onClick={() => setListOn(!listOn)} /></Group>
    </>) },
  ];

  return (
    <div className="ofc pdf" style={{ ["--ofc" as any]: "#c8102e" }}
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && /pdf$/i.test(f.type || f.name)) void load(f); }}>
      <TitleBar app="Mavin PDF" accent="#b3202a" name={name} onName={setName} saved={busy || saved}>
        <RBtn icon={Save} title="Save" shortcut="Ctrl+S" onClick={() => save(false)} /><RBtn icon={Undo2} title="Undo" shortcut="Ctrl+Z" onClick={undo} /><RBtn icon={Redo2} title="Redo" shortcut="Ctrl+Y" onClick={redo} />
      </TitleBar>
      <Ribbon tabs={tabs} active={tab} onActive={(id) => (id === "file" ? setBs("home") : setTab(id))} />
      {bs && <BackstageView app="pdf" accent="#b3202a" kind="PDF" name={`${name || "Document"}.pdf`} where={handle?.name ?? "Not saved yet"} start={bs}
        info={[["Pages", String(geos.length)], ["Marks added", String(anns.length)], ["Password", deco.protect?.user ? "Set" : "None"]]}
        onClose={() => setBs("")} onOpen={(g?: Picked) => (g ? void load(g.file, g.handle) : void open())} onSave={() => void save(false)} onSaveAs={() => void save(true)}
        exports={[{ label: "Save a copy as PDF", desc: "Write the PDF with your marks into a new file", run: () => void save(true) }, { label: "Convert to Word, Excel or pictures", desc: "Use the Convert tab", run: () => setTab("convert") }]}
        print={{ key: "pdf", pageW: 1, pageH: 1, build: () => [], onPrint: () => { setBs(""); void print(); }, empty: "The PDF is shown on the page itself; press Print to choose a printer.", options: [] }} />}
      <input ref={pics} style={{ display: "none" }} type="file" accept="image/*" multiple onChange={(e) => { const f = e.target.files; if (f?.length) void makeFromPictures(f); e.target.value = ""; }} />
      <input ref={picture} style={{ display: "none" }} type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) addPicture(f); }} />
      {pane && (
        <div className="ofc-pane" role="search">
          <input aria-label="Find" placeholder="Find in this PDF" value={find} autoFocus onChange={(e) => { setFind(e.target.value); setFound([]); }} onKeyDown={(e) => e.key === "Enter" && runFind(!e.shiftKey)} />
          <button onClick={() => runFind(false)}>Previous</button><button onClick={() => runFind(true)}>Next</button>
          <span className="muted">{found.length ? `${found.length} page${found.length === 1 ? "" : "s"}` : ""}</span><button className="ghost" onClick={() => setPane(false)}>Close</button>
        </div>
      )}
      {!doc ? (
        <div className="pdf-empty">
          <div className="card">
            <h2>Mavin PDF</h2>
            <p>Open a PDF to read it, highlight, write on it, stamp it and fill in its forms.</p>
            <button onClick={open}>Open a PDF</button>
            <p className="muted">or drop a PDF file here · Ctrl+O</p>
            {said && <p className="muted" role="status">{said}</p>}
            {busy && <p className="muted" role="status">{busy}</p>}
          </div>
        </div>
      ) : (
        <div className="pdf-main">
          {thumbs && <div className="pdf-thumbs" ref={strip} aria-label="Pages">{geos.map((g, i) => <Thumb key={i} doc={doc} n={i} geo={g} on={picked.includes(i) || (!picked.length && cur === i)} onGo={(e) => pickPage(i, e)} root={strip} onDragStart={() => { dragFrom.current = picked.includes(i) ? [...picked].sort((a, b) => a - b) : [i]; }} onDropHere={() => dropAt(i)} />)}</div>}
          <div className="pdf-scroll" ref={scroller} style={{ cursor: tool === "hand" ? "grab" : undefined }}>
            {geos.map((g, i) => <PageView key={i} doc={doc} n={i} geo={g} anns={anns.filter((a) => a.page === i)} form={form} values={values} fieldsOn={fieldsOn} find={find} root={scroller} api={api} deco={deco} pages={geos.length} />)}
          </div>
          {listOn && (
            <aside className="pdf-list" aria-label="Comments">
              <h3>Comments ({comments.length})</h3>
              {!comments.length && <p className="muted">Nothing added yet.</p>}
              {comments.map((a) => <button key={a.id} className={`pdf-item${a.id === selId ? " on" : ""}`} onClick={() => { goto(a.page); setSelId(a.id); setToolState("select"); }}><b>{label[a.kind]}</b> <span className="muted">page {a.page + 1}</span>{a.text && <em>{a.text.slice(0, 80)}</em>}</button>)}
            </aside>
          )}
        </div>
      )}
      {readText !== null && (
        <div className="ofc-modal" role="dialog" aria-label="Recognised text">
          <div className="card" style={{ width: "min(40rem, 92vw)" }}>
            <h3>Recognised text</h3>
            <textarea dir="auto" readOnly value={readText || "No text yet."} style={{ width: "100%", minHeight: "16rem", fontSize: ".95rem" }} />
            <div className="row"><button onClick={() => { void navigator.clipboard.writeText(readText); setSaid("Copied."); }}>Copy</button><button onClick={() => void saveFile(new Blob(["\ufeff" + readText], { type: "text/plain;charset=utf-8" }), `${name || "Document"}.txt`, TXT_T, undefined, true)}>Save as text</button><button className="ghost" onClick={() => setReadText(null)}>Close</button></div>
          </div>
        </div>
      )}
      {askNode}
      {sigOpen && <SignatureModal onDone={addSignature} onClose={() => setSigOpen(false)} />}
      <div className="ofc-status">
        {doc ? <><span>Page <input aria-label="Page number" className="pdf-pageno" type="number" min={1} max={geos.length} value={cur + 1} onChange={(e) => goto(Number(e.target.value) - 1)} /> of {geos.length}</span><span>{said}</span><span className="grow" /><span>{pct}%</span></> : <span>{said || "Ready"}</span>}
      </div>
    </div>
  );
}
