"use client";

/** The PowerPoint-style tabs of Mavin Slides beyond Home: Insert, Design extras, Transitions, Animations, Slide Show, View, Format and Help. */
import { AlignCenter, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, BringToFront, CalendarClock, CircleHelp, Clock, Copy, EyeOff, Grid3x3, Hash, Image as ImageIcon, Keyboard, LayoutGrid, Link as LinkIcon, MonitorPlay, Omega, PanelTop, Plus, Presentation, Repeat, SendToBack, Shapes, Sparkles, Table as TableIcon, Type, WholeWord, Ruler, StickyNote, ZoomIn, ZoomOut, ALargeSmall, Wand2 } from "lucide-react";
import type { RefObject } from "react";
import { SYMBOLS } from "./docs-model.ts";
import { Group, Line, RBtn, RSelect, Stack } from "./office-ui.tsx";
import type { RibbonTab } from "./office-ui.tsx";
import type { Deck, El, ShapeKind, Slide } from "./slides-model.ts";
import { SHAPES } from "./slides-model.ts";

type Ask = (title: string, fields: { name: string; label: string; value?: string; type?: "number" | "text" }[]) => Promise<Record<string, string> | null>;
export const TRANSITION_LIST: [string, string][] = [["none", "None"], ["fade", "Fade"], ["slide", "Push"], ["zoom", "Zoom"], ["wipe", "Wipe"], ["flip", "Flip"]];
export const ANIMATIONS: [string, string][] = [["", "None"], ["appear", "Appear"], ["fade", "Fade"], ["fly", "Fly in"], ["zoom", "Zoom"], ["wipe", "Wipe"]];

export interface SlidesCtx {
  deck: Deck; slide: Slide; sel: El | null; cur: number; ask: Ask; say: (t: string) => void;
  commit: (fn: (d: Deck) => Deck, key?: string) => void; patchEl: (id: string, p: Partial<El>, key?: string) => void; patchSlide: (p: Partial<Slide>, key?: string) => void;
  addEl: (e: El) => void; addText: () => void; addShape: (k?: ShapeKind) => void; addSlide: () => void; addTable: () => void; picture: RefObject<HTMLInputElement | null>;
  shape: ShapeKind; setShape: (s: ShapeKind) => void; editing: string | null; uid: () => string;
  setPresent: (n: number | null) => void; loop: boolean; setLoop: (v: boolean) => void; showNotes: boolean; setShowNotes: (v: boolean) => void;
  notesOn: boolean; setNotesOn: (v: boolean) => void; zoom: number; setZoom: (n: number) => void; grid: boolean; setGrid: (v: boolean) => void; sorter: boolean; setSorter: (v: boolean) => void;
  setPicker: (p: { title: string; items: { key: string; label: string; run: () => void }[] } | null) => void; setHelp: (v: boolean) => void; setBs: (v: "" | "home" | "open" | "print") => void;
}

export function slidesTabs(c: SlidesCtx): Record<string, RibbonTab> {
  const T = (id: string, label: string, content: React.ReactNode, show?: boolean): RibbonTab => ({ id, label, content, show });
  const { deck, slide, sel } = c;
  const needSel = () => { if (!sel) c.say("Click a box on the slide first."); return sel; };
  const place = (patch: Partial<El>) => { const s = needSel(); if (s) c.patchEl(s.id, patch); };

  const link = async () => {
    if (c.editing) { const v = await c.ask("Link", [{ name: "u", label: "Web address", value: "https://" }]); if (v?.u) document.execCommand("createLink", false, v.u); return; }
    const s = needSel(); if (!s || s.type !== "text") return c.say("Click a text box, then choose Link.");
    const v = await c.ask("Link", [{ name: "u", label: "Web address", value: "https://" }]); if (v?.u) c.patchEl(s.id, { html: `<a href="${v.u.replace(/"/g, "")}">${s.html || v.u}</a>` });
  };
  const symbol = () => c.setPicker({ title: "Symbols", items: SYMBOLS.map((y) => ({ key: y, label: y, run: () => { if (c.editing) document.execCommand("insertText", false, y); else if (sel && (sel.type === "text" || sel.type === "shape")) c.patchEl(sel.id, { html: `${sel.html ?? ""}${y}` }); } })) });
  const footer = async () => {
    const f = deck.footer ?? { text: "", num: false, date: false };
    const v = await c.ask("Header and footer — type yes or no for the numbers and date", [{ name: "t", label: "Footer text", value: f.text }, { name: "n", label: "Show slide number? yes or no", value: f.num ? "yes" : "no" }, { name: "d", label: "Show today's date? yes or no", value: f.date ? "yes" : "no" }]);
    if (v) c.commit((d) => ({ ...d, footer: { text: v.t, num: /^y/i.test(v.n), date: /^y/i.test(v.d) } }));
  };
  const wordArt = () => c.addEl({ id: c.uid(), type: "text", x: deck.w * 0.15, y: deck.h * 0.35, w: deck.w * 0.7, h: 110, html: "Your text", size: 72, bold: true, italic: true, font: "Calibri", color: "#b7472a", align: "center", valign: "middle" });
  const customSize = async () => { const v = await c.ask("Slide size in pixels", [{ name: "w", label: "Width", value: String(deck.w), type: "number" }, { name: "h", label: "Height", value: String(deck.h), type: "number" }]); if (v) { const w = Math.max(320, Math.min(2400, Number(v.w) || deck.w)), h = Math.max(240, Math.min(1600, Number(v.h) || deck.h)); c.commit((d) => ({ ...d, w, h })); } };
  const advanceAfter = async () => { const v = await c.ask("Move to the next slide automatically", [{ name: "s", label: "After this many seconds (0 means wait for a click)", value: String(slide.advance ?? 0), type: "number" }]); if (v) c.patchSlide({ advance: Math.max(0, Number(v.s) || 0) }); };
  const allAdvance = () => c.commit((d) => ({ ...d, slides: d.slides.map((s) => ({ ...s, advance: slide.advance ?? 0 })) }));
  const align = (how: "l" | "c" | "r" | "t" | "m" | "b") => { const s = needSel(); if (!s) return; c.patchEl(s.id, how === "l" ? { x: 0 } : how === "c" ? { x: Math.round((deck.w - s.w) / 2) } : how === "r" ? { x: Math.round(deck.w - s.w) } : how === "t" ? { y: 0 } : how === "m" ? { y: Math.round((deck.h - s.h) / 2) } : { y: Math.round(deck.h - s.h) }); };
  const resize = async () => { const s = needSel(); if (!s) return; const v = await c.ask("Size in pixels", [{ name: "w", label: "Width", value: String(Math.round(s.w)), type: "number" }, { name: "h", label: "Height", value: String(Math.round(s.h)), type: "number" }]); if (v) c.patchEl(s.id, { w: Math.max(10, Number(v.w) || s.w), h: Math.max(10, Number(v.h) || s.h) }); };
  const accessibility = () => {
    const empties = deck.slides.map((s, i) => (s.els.some((e) => (e.html ?? "").replace(/<[^>]*>/g, "").trim() || e.type === "image" || e.type === "table") ? 0 : i + 1)).filter(Boolean);
    const pics = deck.slides.reduce((n, s) => n + s.els.filter((e) => e.type === "image").length, 0);
    alert(`Accessibility check\n\n${empties.length ? `Slides with nothing on them: ${empties.join(", ")}` : "Every slide has content."}\n${pics ? `${pics} picture${pics === 1 ? "" : "s"} have no description (descriptions aren't supported yet).` : "No pictures to describe."}`);
  };
  const nextWindow = () => window.open(location.href, "_blank");

  return {
    insert: T("insert", "Insert", <>
      <Group label="Slides"><RBtn big icon={Plus} label="New slide" shortcut="Ctrl+M" onClick={c.addSlide} /></Group>
      <Group label="Tables"><RBtn big icon={TableIcon} label="Table" onClick={c.addTable} /></Group>
      <Group label="Images"><RBtn big icon={ImageIcon} label="Picture" onClick={() => c.picture.current?.click()} /></Group>
      <Group label="Illustrations"><RBtn big icon={Shapes} label="Shape" onClick={() => c.addShape()} /><Stack><RSelect title="Shape" value={c.shape} width={130} onChange={(v) => c.setShape(v as ShapeKind)} options={SHAPES} /></Stack></Group>
      <Group label="Links"><RBtn big icon={LinkIcon} label="Link" onClick={link} /></Group>
      <Group label="Text"><RBtn big icon={Type} label="Text box" onClick={c.addText} /><RBtn big icon={Wand2} label="WordArt" onClick={wordArt} /><RBtn big icon={PanelTop} label="Header & footer" onClick={footer} /><RBtn big icon={Hash} label="Slide number" active={!!deck.footer?.num} onClick={() => c.commit((d) => ({ ...d, footer: { text: d.footer?.text ?? "", date: !!d.footer?.date, num: !d.footer?.num } }))} /><RBtn big icon={CalendarClock} label="Date" active={!!deck.footer?.date} onClick={() => c.commit((d) => ({ ...d, footer: { text: d.footer?.text ?? "", num: !!d.footer?.num, date: !d.footer?.date } }))} /></Group>
      <Group label="Symbols"><RBtn big icon={Omega} label="Symbol" onClick={symbol} /></Group>
    </>),
    designExtra: T("designExtra", "", <>
      <Group label="Customise"><RBtn big icon={Ruler} label="Custom size" onClick={customSize} /><RBtn big icon={Copy} label="Background to all" title="Use this slide's background colour on every slide" onClick={() => c.commit((d) => ({ ...d, slides: d.slides.map((s) => ({ ...s, bg: slide.bg ?? null })) }))} /></Group>
    </>),
    transitions: T("transitions", "Transitions", <>
      <Group label="Transition to this slide">{TRANSITION_LIST.map(([id, label]) => <RBtn key={id} big icon={Presentation} label={label} active={slide.transition === id} onClick={() => c.patchSlide({ transition: id })} />)}</Group>
      <Group label="Timing"><RBtn big icon={Clock} label={slide.advance ? `After ${slide.advance}s` : "On click"} title="Move on after some seconds, or wait for a click" onClick={advanceAfter} /><RBtn big icon={Copy} label="Apply to all" onClick={() => { c.commit((d) => ({ ...d, slides: d.slides.map((s) => ({ ...s, transition: slide.transition })) })); allAdvance(); }} /><RBtn big icon={MonitorPlay} label="Preview" onClick={() => c.setPresent(c.cur)} /></Group>
    </>),
    animations: T("animations", "Animations", <>
      <Group label="Animation for the chosen box">{ANIMATIONS.map(([id, label]) => <RBtn key={id || "none"} big icon={Sparkles} label={label} active={(sel?.anim ?? "") === id} disabled={!sel} onClick={() => place({ anim: id })} />)}</Group>
      <Group label="Timing"><RBtn big icon={Copy} label="Same on all boxes" disabled={!sel?.anim} onClick={() => c.commit((d) => ({ ...d, slides: d.slides.map((s, i) => (i === c.cur ? { ...s, els: s.els.map((e) => ({ ...e, anim: sel?.anim })) } : s)) }))} /><RBtn big icon={MonitorPlay} label="Preview" onClick={() => c.setPresent(c.cur)} /></Group>
    </>),
    show: T("show", "Slide Show", <>
      <Group label="Start slide show"><RBtn big icon={MonitorPlay} label="From beginning" shortcut="F5" onClick={() => c.setPresent(0)} /><RBtn big icon={MonitorPlay} label="From current slide" shortcut="Shift+F5" onClick={() => c.setPresent(c.cur)} /></Group>
      <Group label="Set up"><RBtn big icon={EyeOff} label="Hide slide" active={!!slide.hidden} onClick={() => c.patchSlide({ hidden: !slide.hidden })} /><RBtn big icon={Repeat} label="Loop" active={c.loop} onClick={() => c.setLoop(!c.loop)} /><RBtn big icon={StickyNote} label={c.showNotes ? "Hide notes" : "Show notes"} active={c.showNotes} onClick={() => c.setShowNotes(!c.showNotes)} /></Group>
    </>),
    review: T("review", "Review", <>
      <Group label="Proofing"><RBtn big icon={WholeWord} label="Accessibility" onClick={accessibility} /></Group>
    </>),
    view: T("view", "View", <>
      <Group label="Presentation views"><RBtn big icon={Presentation} label="Normal" active={!c.sorter} onClick={() => c.setSorter(false)} /><RBtn big icon={LayoutGrid} label="Slide sorter" active={c.sorter} onClick={() => c.setSorter(true)} /><RBtn big icon={StickyNote} label="Notes" active={c.notesOn} onClick={() => c.setNotesOn(!c.notesOn)} /></Group>
      <Group label="Show"><RBtn big icon={Grid3x3} label="Gridlines" active={c.grid} onClick={() => c.setGrid(!c.grid)} /></Group>
      <Group label="Zoom"><RBtn big icon={ZoomIn} label="Zoom in" onClick={() => c.setZoom(Math.min(200, c.zoom + 10))} /><RBtn big icon={ZoomOut} label="Zoom out" onClick={() => c.setZoom(Math.max(30, c.zoom - 10))} /><RBtn big icon={ALargeSmall} label="Fit" onClick={() => c.setZoom(100)} /></Group>
      <Group label="Window"><RBtn big icon={Plus} label="New window" onClick={nextWindow} /></Group>
    </>),
    format: T("format", "Format", <>
      <Group label="Arrange"><RBtn big icon={BringToFront} label="Bring forward" onClick={() => { const s = needSel(); if (s) c.commit((d) => ({ ...d, slides: d.slides.map((x, i) => (i === c.cur ? { ...x, els: [...x.els.filter((e) => e.id !== s.id), s] } : x)) })); }} /><RBtn big icon={SendToBack} label="Send backward" onClick={() => { const s = needSel(); if (s) c.commit((d) => ({ ...d, slides: d.slides.map((x, i) => (i === c.cur ? { ...x, els: [s, ...x.els.filter((e) => e.id !== s.id)] } : x)) })); }} /></Group>
      <Group label="Align to slide"><Stack><Line><RBtn icon={AlignLeft} title="Align left" onClick={() => align("l")} /><RBtn icon={AlignCenter} title="Align centre" onClick={() => align("c")} /><RBtn icon={AlignRight} title="Align right" onClick={() => align("r")} /></Line><Line><RBtn icon={AlignVerticalJustifyStart} title="Align top" onClick={() => align("t")} /><RBtn icon={AlignVerticalJustifyCenter} title="Align middle" onClick={() => align("m")} /><RBtn icon={AlignVerticalJustifyEnd} title="Align bottom" onClick={() => align("b")} /></Line></Stack></Group>
      <Group label="Size"><RBtn big icon={Ruler} label="Width & height" onClick={resize} /></Group>
    </>, !!sel),
    help: T("help", "Help", <>
      <Group label="Help"><RBtn big icon={CircleHelp} label="Help" onClick={() => c.setHelp(true)} /><RBtn big icon={Keyboard} label="Shortcuts" onClick={() => c.setHelp(true)} /></Group>
    </>),
  };
}
