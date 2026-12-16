"use client";

import { AlignCenter, AlignJustify, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, Bold, BringToFront, ClipboardPaste, Copy, Droplet, FilePlus, FolderOpen, Hash, Image as ImageIcon, Italic, Languages, List, Mic, MonitorPlay, Palette, PenLine, Plus, Presentation, Printer, Redo2, Replace, Save, SaveAll, Scissors, Search, SendToBack, Shapes, SpellCheck, Table as TableIcon, Trash2, Type, Underline as UnderIcon, Undo2, ZoomIn, ZoomOut, ALargeSmall, StickyNote } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toUrdu, urduMark } from "../roman-urdu.ts";
import { fontFaceCss, fontNames, loadFontLibrary } from "./fonts-client.ts";
import { pickFile, saveFile } from "./files.ts";
import type { Picked } from "./files.ts";
import { BackstageView, pageShell, printPages } from "./office-backstage.tsx";
import type { FileType } from "./files.ts";
import { Group, Line, RBtn, RColor, Ribbon, RSelect, Stack, TitleBar, useAsk, useShortcuts } from "./office-ui.tsx";
import { deckHtml, exportPptx, importPptx } from "./slides-io.ts";
import { slidesTabs } from "./slides-tabs.tsx";
import type { RibbonTab } from "./office-ui.tsx";
import { LAYOUTS, newDeck, newSlide, SHAPES, slideBg, textColour, THEMES, uid } from "./slides-model.ts";
import type { Deck, El, ShapeKind, Slide } from "./slides-model.ts";

const PPTX: FileType[] = [{ description: "PowerPoint presentation", accept: { "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"] } }];
const SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 54, 60, 72, 96];
const TRANSITIONS: [string, string][] = [["none", "None"], ["fade", "Fade"], ["slide", "Push"], ["zoom", "Zoom"]];
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

/** A shape's outline as SVG, drawn at the size of its box. */
function ShapeSvg({ el, deck }: { el: El; deck: Deck }) {
  const { w, h } = el;
  const stroke = el.line ?? (el.shape === "line" ? textColour(el, deck) : "none");
  const sw = el.lineW ?? (el.shape === "line" ? 3 : 1);
  const p = { fill: el.fill ?? "none", stroke, strokeWidth: sw };
  const star = Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.42 : 1; return `${w / 2 + (w / 2) * r * Math.cos(a)},${h / 2 + (h / 2) * r * Math.sin(a)}`; }).join(" ");
  return (
    <svg width={w} height={h} style={{ position: "absolute", left: 0, top: 0, overflow: "visible", pointerEvents: "none" }}>
      {el.shape === "rect" && <rect width={w} height={h} {...p} />}
      {el.shape === "round" && <rect width={w} height={h} rx={Math.min(w, h) * 0.15} {...p} />}
      {el.shape === "ellipse" && <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} {...p} />}
      {el.shape === "triangle" && <polygon points={`${w / 2},0 ${w},${h} 0,${h}`} {...p} />}
      {el.shape === "diamond" && <polygon points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`} {...p} />}
      {el.shape === "arrow" && <polygon points={`0,${h * 0.3} ${w * 0.6},${h * 0.3} ${w * 0.6},0 ${w},${h / 2} ${w * 0.6},${h} ${w * 0.6},${h * 0.7} 0,${h * 0.7}`} {...p} />}
      {el.shape === "star" && <polygon points={star} {...p} />}
      {el.shape === "line" && <line x1={0} y1={h / 2} x2={w} y2={h / 2} {...p} />}
    </svg>
  );
}

interface ViewProps {
  slide: Slide; deck: Deck; scale: number; live?: boolean; selId?: string | null; editing?: string | null; present?: boolean;
  onDown?: (e: React.PointerEvent, el: El) => void; onHandle?: (e: React.PointerEvent, el: El, h: string) => void;
  onEdit?: (el: El) => void; onCommit?: (el: El, patch: Partial<El>) => void; onKey?: (e: React.KeyboardEvent) => void; slideNo?: number; gridOn?: boolean;
}

/** One slide: the page and everything on it. Used big for editing, small for thumbnails, and full screen for presenting. */
function SlideView({ slide, deck, scale, live, selId, editing, onDown, onHandle, onEdit, onCommit, onKey, present, slideNo, gridOn }: ViewProps) {
  return (
    <div className="sl-wrap" style={{ width: deck.w * scale, height: deck.h * scale }}>
      <div className="sl-slide" style={{ width: deck.w, height: deck.h, transform: `scale(${scale})`, background: slideBg(slide, deck) }}>
        {slide.els.map((el) => {
          const selected = !!live && selId === el.id;
          const isEditing = !!live && editing === el.id;
          const justify = { top: "flex-start", middle: "center", bottom: "flex-end" }[el.valign ?? (el.type === "shape" ? "middle" : "top")];
          return (
            <div key={el.id} data-el={el.id} className={`sl-el${selected ? " sel" : ""}${present && el.anim ? ` an-${el.anim}` : ""}`} style={{ left: el.x, top: el.y, width: el.w, height: el.h, cursor: live && !isEditing ? "move" : undefined, animationDelay: present && el.anim ? `${0.35 + slide.els.indexOf(el) * 0.45}s` : undefined, animationFillMode: present && el.anim ? "backwards" : undefined }}
              onPointerDown={live && onDown ? (e) => onDown(e, el) : undefined} onDoubleClick={live && onEdit ? () => onEdit(el) : undefined}>
              {el.type === "shape" && <ShapeSvg el={el} deck={deck} />}
              {el.type === "image" && <img src={el.src} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: "fill", pointerEvents: "none" }} />}
              {el.type === "table" && (
                <table className="sl-table" style={{ width: "100%", height: "100%", font: `${el.size ?? 16}px ${el.font ?? "Calibri"}`, color: textColour(el, deck) }}>
                  <tbody>{(el.rows ?? []).map((row, r) => <tr key={r}>{row.map((cell, c) => (
                    <td key={c} dir="auto" contentEditable={isEditing} suppressContentEditableWarning onBlur={isEditing && onCommit ? (e) => { const rows = (el.rows ?? []).map((x) => [...x]); rows[r][c] = e.currentTarget.innerText; onCommit(el, { rows }); } : undefined}>{cell}</td>
                  ))}</tr>)}</tbody>
                </table>
              )}
              {(el.type === "text" || el.type === "shape") && (
                <div className="sl-box" style={{ justifyContent: justify }}>
                  <div className={`sl-text${el.bullets ? " bul" : ""}`} dir="auto" data-ph={present || !live ? undefined : el.ph} contentEditable={isEditing} suppressContentEditableWarning spellCheck
                    style={{ font: `${el.italic ? "italic " : ""}${el.bold ? "bold " : ""}${el.size ?? 18}px ${el.font ?? "Calibri"}, "Noto Nastaliq Urdu", sans-serif`, color: textColour(el, deck), textAlign: el.align ?? (el.type === "shape" ? "center" : "left"), textDecoration: el.underline ? "underline" : undefined }}
                    onKeyDown={isEditing ? onKey : undefined}
                    onBlur={isEditing && onCommit ? (e) => { const html = e.currentTarget.innerHTML; onCommit(el, { html: html === "<br>" ? "" : html }); } : undefined}
                    dangerouslySetInnerHTML={{ __html: el.html ?? "" }} />
                </div>
              )}
              {selected && !isEditing && onHandle && ["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((h) => <span key={h} className={`sl-h ${h}`} onPointerDown={(e) => onHandle(e, el, h)} />)}
            </div>
          );
        })}
        {deck.footer && (deck.footer.text || deck.footer.num || deck.footer.date) && (
          <div style={{ position: "absolute", left: 24, right: 24, bottom: 10, display: "flex", justifyContent: "space-between", font: "14px Calibri, sans-serif", color: textColour({ color: "auto" } as El, deck), opacity: 0.7, pointerEvents: "none" }}>
            <span>{deck.footer.date ? new Date().toLocaleDateString() : ""}</span><span>{deck.footer.text}</span><span>{deck.footer.num ? slideNo : ""}</span>
          </div>
        )}
        {gridOn && <div style={{ position: "absolute", inset: 0, pointerEvents: "none", backgroundImage: "linear-gradient(rgba(120,120,120,.35) 1px,transparent 1px),linear-gradient(90deg,rgba(120,120,120,.35) 1px,transparent 1px)", backgroundSize: "40px 40px" }} />}
      </div>
    </div>
  );
}

const mapText = (html: string, fn: (t: string) => string) => {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const walk = (n: Node) => { if (n.nodeType === 3) n.textContent = fn(n.textContent ?? ""); else n.childNodes.forEach(walk); };
  walk(doc.body);
  return doc.body.innerHTML;
};

export default function Slides() {
  const [deck, setDeckRaw] = useState<Deck>(newDeck);
  const deckRef = useRef(deck); deckRef.current = deck;
  const [past, setPast] = useState<Deck[]>([]);
  const [future, setFuture] = useState<Deck[]>([]);
  const [cur, setCur] = useState(0);
  const [selId, setSelId] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("Presentation1");
  const [handle, setHandle] = useState<any>(null);
  const [saved, setSaved] = useState("");
  const [tab, setTab] = useState("home");
  const [fonts, setFonts] = useState<string[]>([]);
  const [zoom, setZoom] = useState(100);
  const [notesOn, setNotesOn] = useState(true);
  const [said, setSaid] = useState("");
  const [present, setPresent] = useState<number | null>(null);
  const [showNotes, setShowNotes] = useState(false);
  const [pane, setPane] = useState(false);
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [roman, setRoman] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceLang, setVoiceLang] = useState("ur-PK");
  const [spell, setSpell] = useState(true);
  const [shape, setShape] = useState<ShapeKind>("rect");
  const [layout, setLayout] = useState<(typeof LAYOUTS)[number]>("Title and Content");
  const [clip, setClip] = useState<El | null>(null);
  const [fit, setFit] = useState({ w: 800, h: 450 });
  const stage = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLInputElement>(null);
  const recogniser = useRef<any>(null);
  const lastKey = useRef({ key: "", at: 0 });
  const dragFrom = useRef<number | null>(null);
  const [ask, askNode] = useAsk();
  const [bs, setBs] = useState<"" | "home" | "open" | "print">("");
  const [paper, setPaper] = useState("A4"); const [landscape, setLandscape] = useState(true); const [per, setPer] = useState("1"); const [frame, setFrame] = useState(true); const [mono, setMono] = useState(false);
  const [loop, setLoop] = useState(false); const [grid, setGrid] = useState(false); const [sorter, setSorter] = useState(false); const [help, setHelp] = useState(false);
  const [picker, setPicker] = useState<{ title: string; items: { key: string; label: string; run: () => void }[] } | null>(null);
  void past; void future; void spell;

  useEffect(() => { void loadFontLibrary().then((f) => setFonts(fontNames(f))); }, []);
  useEffect(() => () => recogniser.current?.stop?.(), []);
  useLayoutEffect(() => {
    const el = stage.current; if (!el) return;
    const measure = () => setFit({ w: el.clientWidth - 40, h: el.clientHeight - 40 });
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const slide = deck.slides[Math.min(cur, deck.slides.length - 1)];
  const sel = slide.els.find((e) => e.id === selId) ?? null;
  const scale = Math.max(0.1, Math.min(fit.w / deck.w, fit.h / deck.h) * (zoom / 100));

  // ── Changing the deck, with undo ──
  const commit = useCallback((fn: (d: Deck) => Deck, mergeKey = "") => {
    const before = deckRef.current;
    const next = fn(before);
    if (next === before) return;
    const now = Date.now();
    const merge = !!mergeKey && lastKey.current.key === mergeKey && now - lastKey.current.at < 1200;
    lastKey.current = { key: mergeKey, at: now };
    if (!merge) setPast((p) => [...p.slice(-99), before]);
    setFuture([]);
    setDeckRaw(next);
    setSaved("");
  }, []);
  const undo = () => setPast((p) => { if (!p.length) return p; setFuture((f) => [deckRef.current, ...f]); setDeckRaw(p[p.length - 1]); return p.slice(0, -1); });
  const redo = () => setFuture((f) => { if (!f.length) return f; setPast((p) => [...p, deckRef.current]); setDeckRaw(f[0]); return f.slice(1); });
  const patchEl = (id: string, patch: Partial<El>, key = "") => commit((d) => ({ ...d, slides: d.slides.map((s, i) => (i === cur ? { ...s, els: s.els.map((e) => (e.id === id ? { ...e, ...patch } : e)) } : s)) }), key);
  const patchSlide = (patch: Partial<Slide>, key = "") => commit((d) => ({ ...d, slides: d.slides.map((s, i) => (i === cur ? { ...s, ...patch } : s)) }), key);
  const addEl = (el: El) => { commit((d) => ({ ...d, slides: d.slides.map((s, i) => (i === cur ? { ...s, els: [...s.els, el] } : s)) })); setSelId(el.id); };
  const deleteEl = () => { if (!sel) return; commit((d) => ({ ...d, slides: d.slides.map((s, i) => (i === cur ? { ...s, els: s.els.filter((e) => e.id !== sel.id) } : s)) })); setSelId(null); };

  // ── Dragging and resizing ──
  const raw = (id: string, patch: Partial<El>) => setDeckRaw((d) => ({ ...d, slides: d.slides.map((s, i) => (i === cur ? { ...s, els: s.els.map((e) => (e.id === id ? { ...e, ...patch } : e)) } : s)) }));
  const onDown = (e: React.PointerEvent, el: El) => {
    if (editing === el.id) return;
    e.stopPropagation();
    setSelId(el.id); setEditing(null);
    const sx = e.clientX, sy = e.clientY, ox = el.x, oy = el.y;
    let moved = false;
    const move = (m: PointerEvent) => {
      const dx = (m.clientX - sx) / scale, dy = (m.clientY - sy) / scale;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) { moved = true; setPast((p) => [...p.slice(-99), deckRef.current]); setFuture([]); }
      raw(el.id, { x: Math.round(ox + dx), y: Math.round(oy + dy) });
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); if (moved) setSaved(""); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const onHandle = (e: React.PointerEvent, el: El, h: string) => {
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY, o = { x: el.x, y: el.y, w: el.w, h: el.h };
    setPast((p) => [...p.slice(-99), deckRef.current]); setFuture([]);
    const move = (m: PointerEvent) => {
      const dx = (m.clientX - sx) / scale, dy = (m.clientY - sy) / scale;
      let { x, y, w, h: hh } = o;
      if (h.includes("e")) w = Math.max(10, o.w + dx);
      if (h.includes("s")) hh = Math.max(10, o.h + dy);
      if (h.includes("w")) { w = Math.max(10, o.w - dx); x = o.x + o.w - w; }
      if (h.includes("n")) { hh = Math.max(10, o.h - dy); y = o.y + o.h - hh; }
      raw(el.id, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh) });
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); setSaved(""); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const startEdit = (el: El) => {
    if (el.type === "image") return;
    setSelId(el.id); setEditing(el.id);
    setTimeout(() => {
      const node = stage.current?.querySelector<HTMLElement>(`[data-el="${el.id}"] ${el.type === "table" ? "td" : ".sl-text"}`);
      if (!node) return;
      node.focus();
      const range = document.createRange(); range.selectNodeContents(node); range.collapse(false);
      const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(range);
    }, 0);
  };

  // ── Roman Urdu and speech inside a text box ──
  const onKey = (e: React.KeyboardEvent) => {
    if (!roman || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!(e.key === " " || /^[,.?;]$/.test(e.key))) return;
    const s = window.getSelection();
    if (!s || !s.isCollapsed || !s.anchorNode || s.anchorNode.nodeType !== 3) return;
    const node = s.anchorNode as Text, at = s.anchorOffset;
    const m = /([A-Za-z][A-Za-z'-]*)$/.exec(node.data.slice(0, at));
    if (!m) { if (/^[,.?;]$/.test(e.key) && /[؀-ۿ]$/.test(node.data.slice(0, at))) { e.preventDefault(); document.execCommand("insertText", false, urduMark(e.key)); } return; }
    e.preventDefault();
    const range = document.createRange(); range.setStart(node, at - m[1].length); range.setEnd(node, at);
    s.removeAllRanges(); s.addRange(range);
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
    r.onend = () => setListening(false);
    recogniser.current = r; setListening(true); setSaid(""); r.start();
  };

  // ── Formatting: the picked words while typing, otherwise the whole box ──
  const typing = () => !!editing && !!window.getSelection()?.rangeCount && !window.getSelection()!.isCollapsed;
  const style = (key: "bold" | "italic" | "underline") => {
    if (editing) { document.execCommand(key); return; }
    if (sel) patchEl(sel.id, { [key]: !sel[key] });
  };
  const colourText = (v: string) => { if (typing()) document.execCommand("foreColor", false, v); else if (sel) patchEl(sel.id, { color: v }, "colour"); };
  const setAll = (patch: Partial<El>, key = "") => { if (sel) patchEl(sel.id, patch, key); else setSaid("Click a box on the slide first."); };

  // ── Slides ──
  const goto = (i: number) => { setCur(Math.max(0, Math.min(deck.slides.length - 1, i))); setSelId(null); setEditing(null); };
  const addSlide = (l = layout) => { const s = newSlide(l, deck); commit((d) => ({ ...d, slides: [...d.slides.slice(0, cur + 1), s, ...d.slides.slice(cur + 1)] })); setCur(cur + 1); setSelId(null); };
  const dupSlide = () => { const copy: Slide = { ...slide, id: uid(), els: slide.els.map((e) => ({ ...e, id: uid() })) }; commit((d) => ({ ...d, slides: [...d.slides.slice(0, cur + 1), copy, ...d.slides.slice(cur + 1)] })); setCur(cur + 1); };
  const delSlide = () => { if (deck.slides.length < 2) return setSaid("A presentation needs at least one slide."); commit((d) => ({ ...d, slides: d.slides.filter((_, i) => i !== cur) })); setCur(Math.max(0, cur - 1)); setSelId(null); };
  const moveSlide = (from: number, to: number) => { if (to < 0 || to >= deck.slides.length || from === to) return; commit((d) => { const s = [...d.slides]; const [m] = s.splice(from, 1); s.splice(to, 0, m); return { ...d, slides: s }; }); setCur(to); };

  // ── Files ──
  const newFile = () => { if (confirm("Start a new empty presentation? Unsaved work will be lost.")) { setDeckRaw(newDeck()); setPast([]); setFuture([]); setCur(0); setName("Presentation1"); setHandle(null); setSaved(""); } };
  const openFile = async (given?: Picked) => {
    const picked = given ?? await pickFile(PPTX, ".pptx"); if (!picked) return;
    try { const d = await importPptx(picked.file); setDeckRaw(d); setPast([]); setFuture([]); setCur(0); setSelId(null); setName(picked.file.name.replace(/\.[^.]+$/, "")); setHandle(picked.handle ?? null); setSaved(""); setSaid(""); }
    catch { setSaid("That file couldn't be opened. Choose a PowerPoint (.pptx) file."); }
  };
  const saveNow = async (as = false) => {
    try {
      const result = await saveFile(await exportPptx(deck), `${name || "Presentation1"}.pptx`, PPTX, handle, as);
      if (result) { setHandle(result.handle ?? null); if (result.handle) setName(result.name.replace(/\.[^.]+$/, "")); setSaved("Saved"); setSaid(""); }
    } catch (e) { console.error("pptx export failed", e); setSaid("The PowerPoint file couldn't be made."); }
  };
  const SHEET: Record<string, [number, number]> = { A4: [794, 1123], Letter: [816, 1056], A3: [1123, 1587] };
  const [sw, sh] = SHEET[paper] ?? SHEET.A4, pageW = landscape ? sh : sw, pageH = landscape ? sw : sh;
  const slideCss = ".bul>div{display:list-item;list-style:disc;margin-left:1.2em}";
  /** One slide to a page, or a handout with several slides on each page. */
  const slidePages = () => {
    const n = Number(per), cols = n === 1 ? 1 : n === 2 ? (landscape ? 2 : 1) : n === 4 ? 2 : n === 6 ? (landscape ? 3 : 2) : 3, rows = Math.ceil(n / cols), pad = n === 1 ? 24 : 36, gap = 14;
    const cw = (pageW - pad * 2 - gap * (cols - 1)) / cols, chh = (pageH - pad * 2 - gap * (rows - 1)) / rows, k = Math.min(cw / deck.w, chh / deck.h);
    const out: string[] = [];
    for (let i = 0; i < deck.slides.length; i += n) {
      const cells = deck.slides.slice(i, i + n).map((s, j) => {
        const r = Math.floor(j / cols), c = j % cols, html = deckHtml({ ...deck, slides: [s] }).replace(/page-break-after:always;break-after:page/, "");
        return `<div style="position:absolute;left:${pad + c * (cw + gap) + (cw - deck.w * k) / 2}px;top:${pad + r * (chh + gap) + (chh - deck.h * k) / 2}px;width:${deck.w * k}px;height:${deck.h * k}px;${frame ? "outline:1px solid #888;" : ""}overflow:hidden"><div style="width:${deck.w}px;height:${deck.h}px;transform:scale(${k});transform-origin:0 0">${html}</div></div>`;
      }).join("");
      out.push(pageShell(`<div style="position:relative;width:100%;height:100%;${mono ? "filter:grayscale(1);" : ""}">${cells}</div>`, pageW, pageH, 0));
    }
    return out;
  };
  const print = async () => { await printPages(slidePages(), pageW, pageH, name, slideCss, await fontFaceCss()); };
  const backstage = bs ? (
    <BackstageView app="slides" accent="#b7472a" kind="presentation" name={`${name || "Presentation1"}.pptx`} where={handle?.name ?? "Not saved yet"} start={bs}
      info={[["Slides", String(deck.slides.length)], ["Slide size", `${deck.w} × ${deck.h}`]]}
      onClose={() => setBs("")} onNew={newFile} onOpen={(g) => void openFile(g)} onSave={() => void saveNow(false)} onSaveAs={() => void saveNow(true)}
      exports={[{ label: "Save as PowerPoint presentation", desc: "A .pptx file you can open in PowerPoint", run: () => void saveNow(true) }, { label: "Create PDF or handouts", desc: "Choose Save as PDF in the printer list", to: "print" }]}
      print={{ key: JSON.stringify([paper, landscape, per, frame, mono, JSON.stringify(deck).length]), pageW, pageH, css: slideCss, build: slidePages, onPrint: () => void print(), note: "The printer and number of copies are chosen in the next window.",
        options: [{ label: "Slides per page", value: per, options: [["1", "Full page slides"], ["2", "Handout: 2 slides"], ["4", "Handout: 4 slides"], ["6", "Handout: 6 slides"], ["9", "Handout: 9 slides"]], set: setPer }, { label: "Orientation", value: landscape ? "Landscape" : "Portrait", options: ["Landscape", "Portrait"], set: (v) => setLandscape(v === "Landscape") }, { label: "Paper size", value: paper, options: Object.keys(SHEET), set: setPaper }, { label: "Frame slides", value: frame ? "on" : "off", options: [["on", "Frame slides"], ["off", "No frame"]], set: (v) => setFrame(v === "on") }, { label: "Colour", value: mono ? "mono" : "colour", options: [["colour", "Colour"], ["mono", "Grayscale"]], set: (v) => setMono(v === "mono") }] }} />
  ) : null;
  const addPicture = (file: File) => {
    const rd = new FileReader();
    rd.onload = () => {
      const src = String(rd.result); const img = new window.Image();
      img.onload = () => { const k = Math.min(1, (deck.w * 0.6) / img.width, (deck.h * 0.6) / img.height); const w = Math.round(img.width * k), h = Math.round(img.height * k); addEl({ id: uid(), type: "image", x: Math.round((deck.w - w) / 2), y: Math.round((deck.h - h) / 2), w, h, src }); };
      img.src = src;
    };
    rd.readAsDataURL(file);
  };
  const addTable = async () => {
    const v = await ask("Insert table", [{ name: "rows", label: "Rows", value: "3", type: "number" }, { name: "cols", label: "Columns", value: "3", type: "number" }]);
    if (!v) return;
    const r = Math.min(20, Math.max(1, Number(v.rows) || 3)), c = Math.min(10, Math.max(1, Number(v.cols) || 3));
    addEl({ id: uid(), type: "table", x: deck.w * 0.1, y: deck.h * 0.3, w: deck.w * 0.8, h: r * 44, size: 18, font: "Calibri", color: "auto", rows: Array.from({ length: r }, () => Array(c).fill("")) });
  };
  const addText = () => { const el: El = { id: uid(), type: "text", x: deck.w * 0.2, y: deck.h * 0.4, w: deck.w * 0.6, h: 70, html: "", ph: "Click to add text", size: 24, font: "Calibri", color: "auto", align: "left", valign: "top" }; addEl(el); startEdit(el); };
  const addShape = (k = shape) => addEl({ id: uid(), type: "shape", shape: k, x: deck.w * 0.35, y: deck.h * 0.35, w: k === "line" ? 240 : 200, h: k === "line" ? 20 : 140, fill: k === "line" ? null : "#6d28d9", line: k === "line" ? null : "#3b1d7a", lineW: 2, html: "", size: 20, font: "Calibri", color: k === "line" ? "auto" : "#ffffff", align: "center", valign: "middle" });
  const arrange = (front: boolean) => { if (!sel) return; commit((d) => ({ ...d, slides: d.slides.map((s, i) => (i === cur ? { ...s, els: front ? [...s.els.filter((e) => e.id !== sel.id), sel] : [sel, ...s.els.filter((e) => e.id !== sel.id)] } : s)) })); };
  const copyEl = () => { if (sel) setClip(sel); };
  const pasteEl = () => { if (clip) addEl({ ...clip, id: uid(), x: clip.x + 20, y: clip.y + 20 }); };
  const replaceAll = () => {
    if (!find) return;
    const re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"); let n = 0;
    commit((d) => ({ ...d, slides: d.slides.map((s) => ({ ...s, els: s.els.map((e) => (e.html ? { ...e, html: mapText(e.html, (t) => t.replace(re, () => (n++, replace))) } : e)) })) }));
    setSaid(n ? `${n} replaced` : "Nothing found.");
  };
  const findNext = () => {
    const needle = find.toLowerCase(); if (!needle) return;
    for (let k = 1; k <= deck.slides.length; k++) { const i = (cur + k) % deck.slides.length; if (deck.slides[i].els.some((e) => (e.html ?? "").replace(/<[^>]*>/g, "").toLowerCase().includes(needle))) { goto(i); return; } }
    setSaid("Nothing found.");
  };
  const wordCount = () => { const t = deck.slides.flatMap((s) => s.els.map((e) => (e.html ?? "").replace(/<[^>]*>/g, " "))).join(" ").trim(); alert(`Slides: ${deck.slides.length}\nWords: ${t ? t.split(/\s+/).length : 0}`); };

  const keys: Record<string, () => unknown> = {
    "ctrl+s": () => void saveNow(false), "f12": () => void saveNow(true), "ctrl+o": () => setBs("open"), "ctrl+p": () => setBs("print"), "ctrl+n": newFile,
    "ctrl+m": () => addSlide(), "ctrl+z": () => { if (editing) return false; undo(); }, "ctrl+y": () => { if (editing) return false; redo(); },
    "ctrl+f": () => setPane(true), "ctrl+h": () => setPane(true), "f5": () => setPresent(0), "shift+f5": () => setPresent(cur),
    "ctrl+d": () => { if (sel) addEl({ ...sel, id: uid(), x: sel.x + 20, y: sel.y + 20 }); else dupSlide(); },
    "ctrl+c": () => { if (editing || !sel) return false; copyEl(); }, "ctrl+x": () => { if (editing || !sel) return false; copyEl(); deleteEl(); }, "ctrl+v": () => { if (editing || !clip) return false; pasteEl(); },
    "ctrl+b": () => { if (editing) return false; style("bold"); }, "ctrl+i": () => { if (editing) return false; style("italic"); }, "ctrl+u": () => { if (editing) return false; style("underline"); },
    "ctrl+e": () => { if (editing) return false; setAll({ align: "center" }); }, "ctrl+l": () => { if (editing) return false; setAll({ align: "left" }); }, "ctrl+r": () => { if (editing) return false; setAll({ align: "right" }); },
    "delete": () => { if (editing || !sel) return false; deleteEl(); }, "backspace": () => { if (editing || !sel) return false; deleteEl(); },
    "arrowleft": () => { if (editing || !sel) return false; patchEl(sel.id, { x: sel.x - 5 }, "nudge"); }, "arrowright": () => { if (editing || !sel) return false; patchEl(sel.id, { x: sel.x + 5 }, "nudge"); },
    "arrowup": () => { if (editing || !sel) return false; patchEl(sel.id, { y: sel.y - 5 }, "nudge"); }, "arrowdown": () => { if (editing || !sel) return false; patchEl(sel.id, { y: sel.y + 5 }, "nudge"); },
    "pageup": () => { if (editing) return false; goto(cur - 1); }, "pagedown": () => { if (editing) return false; goto(cur + 1); },
    "escape": () => { if (present !== null) return false; if (editing) { (document.activeElement as HTMLElement)?.blur(); return; } if (selId) setSelId(null); else return false; },
    "f7": wordCount, "enter": () => { if (!sel || editing) return false; startEdit(sel); },
  };
  useShortcuts(Object.fromEntries(Object.entries(keys).map(([k, f]) => [k, () => (present !== null ? false : f())])));

  const x = slidesTabs({ deck, slide, sel, cur, ask, say: setSaid, commit, patchEl, patchSlide, addEl, addText, addShape, addSlide: () => addSlide(), addTable, picture, shape, setShape, editing, uid, setPresent, loop, setLoop, showNotes, setShowNotes, notesOn, setNotesOn, zoom, setZoom, grid, setGrid, sorter, setSorter, setPicker, setHelp, setBs });
  const tabs: RibbonTab[] = [
    { id: "file", label: "File", content: (<>
      <Group label="Presentation"><RBtn big icon={FilePlus} label="New" shortcut="Ctrl+N" onClick={newFile} /><RBtn big icon={FolderOpen} label="Open" shortcut="Ctrl+O" onClick={openFile} /><RBtn big icon={Save} label="Save" shortcut="Ctrl+S" onClick={() => saveNow(false)} /><RBtn big icon={SaveAll} label="Save as…" shortcut="F12" onClick={() => saveNow(true)} /></Group>
      <Group label="Print"><RBtn big icon={Printer} label="Print / PDF" shortcut="Ctrl+P" onClick={print} /></Group>
    </>) },
    { id: "home", label: "Home", content: (<>
      <Group label="Clipboard"><RBtn big icon={ClipboardPaste} label="Paste" shortcut="Ctrl+V" onClick={pasteEl} /><Stack><RBtn icon={Scissors} label="Cut" shortcut="Ctrl+X" onClick={() => { copyEl(); deleteEl(); }} /><RBtn icon={Copy} label="Copy" shortcut="Ctrl+C" onClick={copyEl} /></Stack></Group>
      <Group label="Slides"><RBtn big icon={Plus} label="New slide" shortcut="Ctrl+M" onClick={() => addSlide()} />
        <Stack><RSelect title="Layout" value={layout} width={130} onChange={(v) => setLayout(v as any)} options={[...LAYOUTS]} /><RBtn icon={Copy} label="Duplicate slide" onClick={dupSlide} /><RBtn icon={Trash2} label="Delete slide" onClick={delSlide} /></Stack></Group>
      <Group label="Font"><Stack>
        <Line><RSelect title="Font" value={sel?.font ?? ""} width={140} onChange={(v) => v && setAll({ font: v })} options={[["", "Font"], ...fonts.map((f) => [f, f] as [string, string])]} />
          <RSelect title="Font size" value={String(sel?.size ?? "")} width={64} onChange={(v) => v && setAll({ size: Number(v) })} options={[["", "Size"], ...SIZES.map((s) => [String(s), String(s)] as [string, string])]} />
          <RBtn icon={ZoomIn} title="Bigger text" onClick={() => sel && patchEl(sel.id, { size: Math.min(200, (sel.size ?? 18) + 2) })} /><RBtn icon={ZoomOut} title="Smaller text" onClick={() => sel && patchEl(sel.id, { size: Math.max(6, (sel.size ?? 18) - 2) })} /></Line>
        <Line><RBtn icon={Bold} title="Bold" shortcut="Ctrl+B" active={!!sel?.bold} onClick={() => style("bold")} /><RBtn icon={Italic} title="Italic" shortcut="Ctrl+I" active={!!sel?.italic} onClick={() => style("italic")} /><RBtn icon={UnderIcon} title="Underline" shortcut="Ctrl+U" active={!!sel?.underline} onClick={() => style("underline")} />
          <RColor icon={Palette} title="Font colour" value={sel?.color && sel.color !== "auto" ? sel.color : deck.theme.fg} onChange={colourText} /></Line>
      </Stack></Group>
      <Group label="Paragraph"><Stack>
        <Line><RBtn icon={List} title="Bullets" active={!!sel?.bullets} onClick={() => setAll({ bullets: !sel?.bullets })} /><RBtn icon={AlignLeft} title="Align left" shortcut="Ctrl+L" onClick={() => setAll({ align: "left" })} /><RBtn icon={AlignCenter} title="Centre" shortcut="Ctrl+E" onClick={() => setAll({ align: "center" })} /><RBtn icon={AlignRight} title="Align right" shortcut="Ctrl+R" onClick={() => setAll({ align: "right" })} /><RBtn icon={AlignJustify} title="Justify" onClick={() => setAll({ align: "justify" })} /></Line>
        <Line><RBtn icon={AlignVerticalJustifyStart} title="Top" onClick={() => setAll({ valign: "top" })} /><RBtn icon={AlignVerticalJustifyCenter} title="Middle" onClick={() => setAll({ valign: "middle" })} /><RBtn icon={AlignVerticalJustifyEnd} title="Bottom" onClick={() => setAll({ valign: "bottom" })} /></Line>
      </Stack></Group>
      <Group label="Drawing"><RBtn big icon={Shapes} label="Add shape" onClick={() => addShape()} /><Stack><RSelect title="Shape" value={shape} width={130} onChange={(v) => setShape(v as ShapeKind)} options={SHAPES} /><Line><RColor icon={Droplet} title="Shape fill" value={sel?.fill ?? "#6d28d9"} onChange={(v) => setAll({ fill: v }, "fill")} /><RColor icon={PenLine} title="Shape outline" value={sel?.line ?? "#3b1d7a"} onChange={(v) => setAll({ line: v }, "line")} /><RBtn icon={BringToFront} title="Bring to front" onClick={() => arrange(true)} /><RBtn icon={SendToBack} title="Send to back" onClick={() => arrange(false)} /></Line></Stack></Group>
      <Group label="Editing"><Stack><RBtn icon={Search} label="Find" shortcut="Ctrl+F" onClick={() => setPane(true)} /><RBtn icon={Replace} label="Replace" shortcut="Ctrl+H" onClick={() => setPane(true)} /></Stack></Group>
    </>) },
    x.insert,
    { id: "design", label: "Design", content: (<>
      <Group label="Themes">{THEMES.map((t) => <button key={t.name} type="button" className={`sl-theme${deck.theme.name === t.name ? " on" : ""}`} title={t.name} style={{ background: t.bg, color: t.fg }} onClick={() => commit((d) => ({ ...d, theme: t }))}>Aa<small>{t.name}</small></button>)}</Group>
      <Group label="Customise"><Stack><Line><span>Slide size</span><RSelect title="Slide size" value={deck.w === 960 && deck.h === 540 ? "16:9" : "4:3"} onChange={(v) => commit((d) => (v === "16:9" ? { ...d, w: 960, h: 540 } : { ...d, w: 720, h: 540 }))} options={["16:9", "4:3"]} /></Line>
        <Line><RColor icon={Droplet} title="Slide background colour" value={slideBg(slide, deck)} onChange={(v) => patchSlide({ bg: v }, "bg")} /><RBtn label="Reset background" onClick={() => patchSlide({ bg: null })} /></Line></Stack></Group>
      {x.designExtra.content}
    </>) },
    { id: "urdu", label: "Urdu / Voice", content: (<>
      <Group label="Roman to Urdu"><RBtn big icon={Languages} label={roman ? "Roman Urdu on" : "Roman Urdu"} active={roman} title="Type Roman letters in a text box; each word turns into Urdu when you press space" onClick={() => setRoman(!roman)} /></Group>
      <Group label="Speak to type"><RBtn big icon={Mic} label={listening ? "Listening… stop" : "Speak"} active={listening} onClick={toggleVoice} /><Stack><span>Language</span><RSelect title="Speaking language" value={voiceLang} onChange={setVoiceLang} options={[["ur-PK", "Urdu"], ["en-US", "English"], ["en-GB", "English (UK)"], ["en-IN", "English (India)"]]} /></Stack></Group>
    </>) },
    x.transitions, x.animations, x.show, x.review, x.view, x.format, x.help,
  ];

  return (
    <div className="ofc slides" style={{ ["--ofc" as any]: "#b7472a" }}>
      <TitleBar app="Mavin Slides" accent="#b7472a" name={name} onName={setName} saved={saved}>
        <RBtn icon={Save} title="Save" shortcut="Ctrl+S" onClick={() => saveNow(false)} /><RBtn icon={Undo2} title="Undo" shortcut="Ctrl+Z" onClick={undo} /><RBtn icon={Redo2} title="Redo" shortcut="Ctrl+Y" onClick={redo} /><RBtn icon={MonitorPlay} title="Start from the beginning" shortcut="F5" onClick={() => setPresent(0)} />
      </TitleBar>
      <Ribbon tabs={tabs} active={tab} onActive={(id) => (id === "file" ? setBs("home") : setTab(id))} />
      {backstage}
      <input ref={picture} style={{ display: "none" }} type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) addPicture(f); }} />
      {pane && (
        <div className="ofc-pane" role="search">
          <input aria-label="Find" placeholder="Find" value={find} autoFocus onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === "Enter" && findNext()} />
          <input aria-label="Replace with" placeholder="Replace with" value={replace} onChange={(e) => setReplace(e.target.value)} />
          <button onClick={findNext}>Find next</button><button onClick={replaceAll}>Replace all</button><button className="ghost" onClick={() => setPane(false)}>Close</button>
        </div>
      )}
      <div className="sl-main">
        <div className="sl-thumbs" aria-label="Slides">
          {deck.slides.map((s, i) => (
            <div key={s.id} className={`sl-thumb${i === cur ? " on" : ""}`} draggable onClick={() => goto(i)} onDragStart={() => (dragFrom.current = i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (dragFrom.current !== null) moveSlide(dragFrom.current, i); dragFrom.current = null; }}>
              <span className="n">{i + 1}</span><SlideView slide={s} deck={deck} scale={0.16} slideNo={i + 1} />
            </div>
          ))}
          <button className="ghost" onClick={() => addSlide()}>+ New slide</button>
        </div>
        {sorter ? (
          <div className="sl-sorter" aria-label="Slide sorter">
            {deck.slides.map((s, i) => (
              <div key={s.id} className={`sl-thumb${i === cur ? " on" : ""}`} style={{ opacity: s.hidden ? 0.45 : 1 }} draggable onClick={() => goto(i)} onDoubleClick={() => { goto(i); setSorter(false); }} onDragStart={() => (dragFrom.current = i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (dragFrom.current !== null) moveSlide(dragFrom.current, i); dragFrom.current = null; }}>
                <span className="n">{i + 1}</span><SlideView slide={s} deck={deck} scale={0.3} slideNo={i + 1} />
              </div>
            ))}
          </div>
        ) : (
        <div className="sl-center">
          <div className="sl-stage" ref={stage} onPointerDown={() => { if (!editing) setSelId(null); }}>
            <SlideView slide={slide} deck={deck} scale={scale} live slideNo={cur + 1} gridOn={grid} selId={selId} editing={editing} onDown={onDown} onHandle={onHandle} onEdit={startEdit} onKey={onKey}
              onCommit={(el, patch) => { patchEl(el.id, patch); setEditing(null); }} />
          </div>
          {notesOn && <textarea className="sl-notes" aria-label="Notes" placeholder="Click to add notes" value={slide.notes} onChange={(e) => patchSlide({ notes: e.target.value }, "notes")} />}
        </div>
        )}
      </div>
      <div className="ofc-status"><span>Slide {cur + 1} of {deck.slides.length}</span>{said && <span role="alert">{said}</span>}
        <label style={{ marginLeft: "auto" }}>{zoom}% <input type="range" aria-label="Zoom" min={30} max={200} step={10} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} /></label></div>
      {picker && (
        <div className="ofc-modal" role="dialog" aria-label={picker.title} onClick={(e) => { if (e.target === e.currentTarget) setPicker(null); }}>
          <div className="card" style={{ width: "min(40rem, 94vw)" }}><h3>{picker.title}</h3><div className="pk-grid sym">{picker.items.map((i) => <button key={i.key} type="button" className="pk-item" onClick={() => i.run()}>{i.label}</button>)}</div><div className="row"><button className="ghost" onClick={() => setPicker(null)}>Close</button></div></div>
        </div>
      )}
      {help && (
        <div className="ofc-modal" role="dialog" aria-label="Help" onClick={(e) => { if (e.target === e.currentTarget) setHelp(false); }}>
          <div className="card"><h3>Mavin Slides help</h3><ul className="help-keys">{[["Ctrl+S", "Save"], ["F12", "Save as"], ["Ctrl+O", "Open"], ["Ctrl+P", "Print and handouts"], ["Ctrl+M", "New slide"], ["Ctrl+D", "Duplicate"], ["F5 / Shift+F5", "Start slide show / from this slide"], ["Esc", "Leave the slide show"], ["Enter", "Edit the chosen box"], ["Arrow keys", "Nudge the chosen box"], ["F7", "Word count"]].map(([k, v]) => <li key={k}><kbd>{k}</kbd> {v}</li>)}</ul><div className="row"><button onClick={() => setHelp(false)}>Close</button></div></div>
        </div>
      )}
      {askNode}
      {present !== null && <Presenter deck={deck} start={present} notes={showNotes} loop={loop} onExit={() => setPresent(null)} />}
    </div>
  );
}

/** The slide show: full screen, arrow keys or clicks to move on, Esc to stop. */
function Presenter({ deck, start, notes, loop, onExit }: { deck: Deck; start: number; notes: boolean; loop: boolean; onExit: () => void }) {
  const [i, setI] = useState(start);
  const [box, setBox] = useState({ w: 1280, h: 720 });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.focus();
    void root.current?.requestFullscreen?.().catch(() => undefined);
    const measure = () => setBox({ w: window.innerWidth, h: window.innerHeight });
    measure(); window.addEventListener("resize", measure);
    const leave = () => { if (!document.fullscreenElement) onExit(); };
    document.addEventListener("fullscreenchange", leave);
    return () => { window.removeEventListener("resize", measure); document.removeEventListener("fullscreenchange", leave); if (document.fullscreenElement) void document.exitFullscreen(); };
  }, [onExit]);
  const shown = (k: number) => !deck.slides[k]?.hidden;
  const next = () => setI((n) => { let k = n + 1; while (k < deck.slides.length && !shown(k)) k++; if (k >= deck.slides.length) { if (loop) { k = 0; while (k < n && !shown(k)) k++; return k; } onExit(); return n; } return k; });
  const prev = () => setI((n) => { let k = n - 1; while (k > 0 && !shown(k)) k--; return k < 0 || !shown(k) ? n : k; });
  const wait = deck.slides[i]?.advance ?? 0;
  useEffect(() => { if (!wait) return; const t = setTimeout(next, wait * 1000); return () => clearTimeout(t); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, wait]);
  const scale = Math.min(box.w / deck.w, (box.h - (notes ? 90 : 0)) / deck.h);
  const s = deck.slides[i];
  return (
    <div ref={root} className="sl-present" tabIndex={0} onClick={next} onKeyDown={(e) => {
      e.stopPropagation();
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n"].includes(e.key)) { e.preventDefault(); next(); }
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p"].includes(e.key)) { e.preventDefault(); prev(); }
      else if (e.key === "Home") setI(0); else if (e.key === "End") setI(deck.slides.length - 1);
      else if (e.key === "Escape") onExit();
    }}>
      <div key={i} className={`sl-tr-${s.transition}`}><SlideView slide={s} deck={deck} scale={scale} present slideNo={i + 1} /></div>
      {notes && <div className="sl-pnotes">{s.notes || "No notes for this slide."}</div>}
      <span className="sl-pnum">{i + 1} / {deck.slides.length}</span>
    </div>
  );
}
