"use client";

/**
 * The Word-style tabs of Mavin Docs beyond Home: Insert, Design, Layout, References, Mailings, Review, View, Help,
 * and Table Design / Table Layout. Everything here works on the editor and the page; Docs plugs the results in.
 */
import type { Editor } from "@tiptap/core";
import { Accessibility, ALargeSmall, ArrowLeftToLine, ArrowRightToLine, BarChart3, BookMarked, BookOpen, CalendarClock, ChevronLeft, ChevronRight, CircleHelp, Columns2, Columns3, Droplets, Eye, FileText, FilePlus2, Frame, Grid3x3, Hash, Image as ImageIcon, Keyboard, Library, Link as LinkIcon, ListOrdered, ListTree, Lock, Mail, MessageSquarePlus, Minus, Newspaper, Omega, PaintBucket, Palette, PanelBottom, PanelTop, PenLine, Plus, Quote, Rows3, Ruler, SeparatorHorizontal, Shapes, Sigma, Smile, SpellCheck, Table as TableIcon, TableCellsMerge, TableCellsSplit, TextCursorInput, Trash2, Type, Users, Video, Volume2, Maximize2, ZoomIn, ZoomOut, Asterisk, Printer } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { COLOUR_SETS, DEFAULT_LOOK, ICONS, SHAPES, SYMBOLS, THEMES, chartSvg, headingsOf, iconSvg, mergeTag, merge, parseDelimited, shapeSvg, tocHtml } from "./docs-model.ts";
import type { Look, Recipients } from "./docs-model.ts";
import { pickFile } from "./files.ts";
import type { FileType } from "./files.ts";
import { Group, Line, RBtn, RColor, RSelect, Stack } from "./office-ui.tsx";
import type { RibbonTab } from "./office-ui.tsx";

const LOOK_KEY = "mavin-docs-look", SOURCES_KEY = "mavin-docs-sources";
const LIST: FileType[] = [{ description: "Recipient list", accept: { "text/csv": [".csv"], "text/tab-separated-values": [".tsv", ".txt"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const todayLong = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

type Ask = (title: string, fields: { name: string; label: string; value?: string; type?: "number" | "text" }[]) => Promise<Record<string, string> | null>;
export interface Extras {
  editor: Editor | null; ask: Ask; say: (t: string) => void; setBs: (v: "" | "home" | "open" | "print") => void;
  zoom: number; setZoom: (n: number) => void; pageW: number; pageH: number;
  paper: string; setPaper: (v: string) => void; papers: string[]; margin: string; setMargin: (v: string) => void; margins: string[]; landscape: boolean; setLandscape: (v: boolean) => void;
  picture: React.RefObject<HTMLInputElement | null>; words: number; text: string; dirOf: (d: string | null) => void; insertTable: () => void; insertLink: () => void; wordCount: () => void;
  inTable: boolean; spell: boolean; setSpell: (v: boolean) => void; setFind: () => void;
}

interface Note { id: string; text: string; who: string; from: number; to: number; quote: string }

export function useDocsExtras(x: Extras) {
  const { editor, ask, say } = x;
  const [look, setLookRaw] = useState<Look>(DEFAULT_LOOK);
  const [picker, setPicker] = useState<{ title: string; items: { key: string; node: React.ReactNode; run: () => void }[]; wide?: boolean } | null>(null);
  const [notes, setNotes] = useState(false), [nav, setNav] = useState(false), [ruler, setRuler] = useState(false), [gridOn, setGridOn] = useState(false);
  const [mode, setMode] = useState<"print" | "web" | "outline" | "read">("print");
  const [locked, setLocked] = useState(false), [reading, setReading] = useState(false), [lang, setLang] = useState("en");
  const [rcpt, setRcpt] = useState<Recipients | null>(null), [pv, setPv] = useState<number | null>(null);
  const [topt, setTopt] = useState({ header: true, banded: true, first: false }), [tstyle, setTstyle] = useState("Blue"), [tcolour, setTcolour] = useState("#2b579a");
  const [helpOpen, setHelpOpen] = useState(false);
  const stage = () => document.querySelector<HTMLElement>(".doc-stage");

  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "null"); if (v) setLookRaw({ ...DEFAULT_LOOK, ...v }); } catch { /* none saved */ } }, []);
  const setLook = (p: Partial<Look>) => setLookRaw((l) => { const n = { ...l, ...p }; try { localStorage.setItem(LOOK_KEY, JSON.stringify(n)); } catch { /* full */ } return n; });
  useEffect(() => { editor?.setEditable(!locked && pv === null && mode !== "read"); }, [editor, locked, pv, mode]);
  useEffect(() => { editor?.setOptions({ editorProps: { attributes: { class: "doc-body", lang } } }); }, [editor, lang]);

  const c = () => editor!.chain().focus();
  const need = () => { if (!editor) return false; if (locked) { say("Editing is restricted. Turn off Restrict Editing on the Review tab."); return false; } return true; };

  // ── Pictures made here: shapes, icons, charts ──
  const putImage = (src: string, alt: string) => { if (need()) c().insertContentAt(editor!.state.selection.to, { type: "image", attrs: { src, alt } }).run(); };
  const shapes = () => setPicker({ title: "Shapes", items: SHAPES.map(([k, n]) => ({ key: k, node: <><img src={shapeSvg(k)} alt="" width={70} /><span>{n}</span></>, run: () => putImage(shapeSvg(k), n) })) });
  const icons = () => setPicker({ title: "Icons", items: ICONS.map(([n, d]) => ({ key: n, node: <><img src={iconSvg(d)} alt="" width={40} /><span>{n}</span></>, run: () => putImage(iconSvg(d), n) })) });
  const symbols = () => setPicker({ title: "Symbols", wide: true, items: SYMBOLS.map((s) => ({ key: s, node: <span className="pk-sym">{s}</span>, run: () => { if (need()) c().insertContent(s).run(); } })) });
  const equations = () => setPicker({ title: "Equation", items: ["x² + y² = z²", "a / b", "√x", "x = (−b ± √(b² − 4ac)) / 2a", "∑ xᵢ = x₁ + x₂ + … + xₙ", "E = mc²", "A = πr²", "Rs = qty × price"].map((t) => ({ key: t, node: <span className="pk-eq">{t}</span>, run: () => { if (need()) c().insertContent(`<em style="font-family:Cambria,'Times New Roman',serif">${esc(t)}</em>`).run(); } })) });
  const chart = async () => {
    const v = await ask("Insert chart", [{ name: "kind", label: "Type: bar, line or pie", value: "bar" }, { name: "title", label: "Title", value: "Sales" }, { name: "data", label: "Data as Label:Value, separated by commas", value: "Jan:120, Feb:150, Mar:90, Apr:180" }]); if (!v) return;
    const rows = v.data.split(",").map((p) => p.split(":")).map(([l, n]) => ({ label: (l ?? "").trim(), value: Number(String(n ?? "").replace(/[^0-9.-]/g, "")) })).filter((r) => r.label && Number.isFinite(r.value));
    if (!rows.length) return say("Type the data as Label:Value, for example Jan:120, Feb:150.");
    putImage(chartSvg(/^l/i.test(v.kind) ? "line" : /^p/i.test(v.kind) ? "pie" : "bar", v.title, rows), v.title || "Chart");
  };
  const coverPage = async () => {
    const v = await ask("Cover page", [{ name: "title", label: "Title", value: "Document title" }, { name: "sub", label: "Subtitle", value: "" }, { name: "by", label: "Author", value: "" }, { name: "style", label: "Style: 1 centred, 2 banner, 3 simple", value: "1" }]); if (!v || !need()) return;
    const colour = look.headColour || "#2b579a", t = esc(v.title), s = esc(v.sub), b = esc(v.by), d = todayLong();
    const html = v.style === "2"
      ? `<h1 style="text-align:left"><span style="color:${colour};font-size:40pt">${t}</span></h1><hr><p><span style="font-size:18pt">${s}</span></p><p></p><p></p><p>${b}</p><p>${d}</p>`
      : v.style === "3" ? `<h1>${t}</h1><p>${s}</p><p>${b} — ${d}</p>`
      : `<p></p><p></p><p></p><p style="text-align:center"><span style="font-size:36pt;color:${colour}"><strong>${t}</strong></span></p><p style="text-align:center"><span style="font-size:18pt">${s}</span></p><p></p><p></p><p style="text-align:center">${b}</p><p style="text-align:center">${d}</p>`;
    editor!.chain().focus().insertContentAt(0, `${html}<div class="page-break" style="page-break-after: always"></div>`).run();
  };

  // ── Header, footer, watermark ──
  const headerFooter = async (which: "header" | "footer") => {
    const cur = look[which];
    const v = await ask(`${which === "header" ? "Header" : "Footer"} — use {page}, {pages} and {date}`, [{ name: "l", label: "Left", value: cur[0] }, { name: "c", label: "Centre", value: cur[1] }, { name: "r", label: "Right", value: cur[2] }]);
    if (v) setLook({ [which]: [v.l, v.c, v.r] } as Partial<Look>);
  };
  const pageNumber = (where: string) => { if (!where) return; const [row, col] = where.split("-"), i = col === "left" ? 0 : col === "center" ? 1 : 2, key = row === "top" ? "header" : "footer"; const n = [...look[key]] as [string, string, string]; n[i] = "{page}"; setLook({ [key]: n } as Partial<Look>); };
  const watermark = async () => { const v = await ask("Watermark text (leave empty to remove)", [{ name: "t", label: "Text", value: look.watermark || "DRAFT" }]); if (v) setLook({ watermark: v.t.trim() }); };

  // ── Comments ──
  const noteList = (): Note[] => {
    if (!editor) return [];
    const out: Note[] = [];
    editor.state.doc.descendants((node, pos) => { if (!node.isText) return; const m = node.marks.find((k) => k.type.name === "comment"); if (m) { const prev = out[out.length - 1]; if (prev && prev.id === m.attrs.id && prev.to === pos) { prev.to = pos + node.nodeSize; prev.quote += node.text; } else out.push({ id: m.attrs.id, text: m.attrs.text, who: m.attrs.who, from: pos, to: pos + node.nodeSize, quote: node.text ?? "" }); } });
    return out;
  };
  const newComment = async () => {
    if (!need()) return; const { from, to } = editor!.state.selection; if (from === to) return say("Select the words to comment on first.");
    const v = await ask("New comment", [{ name: "t", label: "Comment" }]); if (!v?.t.trim()) return;
    editor!.chain().focus().setTextSelection({ from, to }).setMark("comment", { id: `c${Date.now().toString(36)}`, text: v.t.trim(), who: "" }).run(); setNotes(true);
  };
  const dropComment = (n: Note) => { if (need()) editor!.chain().focus().setTextSelection({ from: n.from, to: n.to }).unsetMark("comment").run(); };
  const stepComment = (d: number) => { const list = noteList(); if (!list.length) return say("There are no comments."); const at = editor!.state.selection.from; const hit = d > 0 ? list.find((n) => n.from > at) ?? list[0] : [...list].reverse().find((n) => n.to < at) ?? list[list.length - 1]; editor!.chain().focus().setTextSelection({ from: hit.from, to: hit.to }).scrollIntoView().run(); setNotes(true); };

  // ── Read aloud, accessibility ──
  const readAloud = () => {
    const synth = window.speechSynthesis; if (!synth) return say("Reading aloud isn't available in this browser.");
    if (reading) { synth.cancel(); setReading(false); return; }
    const { from, to } = editor!.state.selection, t = from === to ? x.text : editor!.state.doc.textBetween(from, to, " ");
    if (!t.trim()) return say("There is nothing to read.");
    const u = new SpeechSynthesisUtterance(t); u.lang = /[؀-ۿ]/.test(t) ? "ur-PK" : "en-US"; u.onend = () => setReading(false); u.onerror = () => setReading(false);
    synth.cancel(); synth.speak(u); setReading(true);
  };
  const checkAccess = () => {
    const issues: string[] = []; let hs = 0;
    editor!.state.doc.descendants((n) => { if (n.type.name === "image" && !n.attrs.alt) issues.push("A picture has no description (alt text)."); if (n.type.name === "heading") { hs++; if (!n.textContent.trim()) issues.push("A heading is empty."); } });
    if (x.words > 300 && !hs) issues.push("A long document with no headings is hard to move around in.");
    alert(issues.length ? `Accessibility check found ${issues.length} thing${issues.length === 1 ? "" : "s"} to look at:\n\n• ${[...new Set(issues)].join("\n• ")}` : "Accessibility check found nothing to fix.");
  };

  // ── References ──
  const toc = () => { if (!need()) return; const hs = headingsOf(editor!.state.doc); if (!hs.length) return say("Add some headings first (Home → Heading 1, 2, 3), then insert the table of contents."); c().insertContent(tocHtml(hs)).run(); };
  const footnote = async () => {
    if (!need()) return; const v = await ask("Insert footnote", [{ name: "t", label: "Footnote text" }]); if (!v?.t.trim()) return;
    let n = 1; editor!.state.doc.descendants((node) => { if (node.type.name === "paragraph" && /^⁠?\d+\.⁠/.test(node.textContent)) n++; });
    c().insertContent(`<sup>${n}</sup>`).run();
    const end = editor!.state.doc.content.size;
    editor!.chain().insertContentAt(end, `${n === 1 ? "<hr>" : ""}<p style="font-size:9pt">\u2060${n}.\u2060 ${esc(v.t.trim())}</p>`).run();
  };
  const caption = async () => { if (!need()) return; const v = await ask("Insert caption", [{ name: "k", label: "Label: Figure, Table…", value: "Figure" }, { name: "t", label: "Caption", value: "" }]); if (!v) return; let n = 1; const re = new RegExp(`^${v.k}\\s+\\d+`, "i"); editor!.state.doc.descendants((nd) => { if (nd.type.name === "paragraph" && re.test(nd.textContent)) n++; }); c().insertContent(`<p style="text-align:center"><em>${esc(v.k)} ${n}${v.t ? `: ${esc(v.t)}` : ""}</em></p>`).run(); };
  const sources = (): { author: string; year: string; title: string }[] => { try { return JSON.parse(localStorage.getItem(SOURCES_KEY) ?? "[]"); } catch { return []; } };
  const citation = async () => {
    if (!need()) return; const v = await ask("Insert citation", [{ name: "author", label: "Author" }, { name: "year", label: "Year" }, { name: "title", label: "Title of the work" }]); if (!v?.author.trim()) return;
    const list = sources(); if (!list.some((s) => s.author === v.author && s.year === v.year && s.title === v.title)) localStorage.setItem(SOURCES_KEY, JSON.stringify([...list, { author: v.author, year: v.year, title: v.title }]));
    c().insertContent(`(${esc(v.author.trim())}${v.year ? `, ${esc(v.year.trim())}` : ""})`).run();
  };
  const bibliography = () => { if (!need()) return; const list = sources(); if (!list.length) return say("Insert a citation first; its source is kept for the bibliography."); c().insertContent(`<h2>Bibliography</h2>${[...list].sort((a, b) => a.author.localeCompare(b.author)).map((s) => `<p>${esc(s.author)}${s.year ? ` (${esc(s.year)})` : ""}. <em>${esc(s.title)}</em>.</p>`).join("")}`).run(); };

  // ── Mail merge ──
  const recipients = async () => {
    const p = await pickFile(LIST, ".csv,.tsv,.txt,.xlsx"); if (!p) return;
    try {
      let r: Recipients;
      if (/\.xlsx$/i.test(p.file.name)) {
        const ExcelJS: any = (await import("exceljs/dist/exceljs.min.js" as any)).default ?? (await import("exceljs/dist/exceljs.min.js" as any));
        const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await p.file.arrayBuffer()); const ws = wb.worksheets[0]; const rows: string[][] = [];
        ws.eachRow({ includeEmpty: false }, (row: any) => { const a: string[] = []; for (let i = 1; i <= ws.columnCount; i++) a.push(String(row.getCell(i).text ?? "")); rows.push(a); });
        const fields = (rows[0] ?? []).map((f) => f.trim()); r = { fields, rows: rows.slice(1).map((v) => Object.fromEntries(fields.map((f, i) => [f, (v[i] ?? "").trim()]))) };
      } else r = parseDelimited(await p.file.text());
      if (!r.fields.length || !r.rows.length) return say("That list has no rows. The first row should be the field names, such as Name, Address.");
      setRcpt(r); setPv(null); say(`${r.rows.length} recipients loaded. Insert merge fields where each name or address goes.`);
    } catch { say("That list couldn't be read. Use an Excel (.xlsx) or CSV file."); }
  };
  const finishMerge = () => {
    if (!rcpt || !need()) return; if (!confirm(`Replace this letter with ${rcpt.rows.length} merged copies, one per page? Press Undo (Ctrl+Z) to get the letter back.`)) return;
    const html = editor!.getHTML(); editor!.commands.setContent(rcpt.rows.map((r) => merge(html, r)).join('<div class="page-break" style="page-break-after: always"></div>')); setPv(null);
  };
  const previewHtml = pv !== null && rcpt ? merge(editor?.getHTML() ?? "", rcpt.rows[Math.min(pv, rcpt.rows.length - 1)]) : null;

  // ── Tables ──
  const inTableCells = (fn: (cell: any, pos: number, ri: number, ci: number, rows: number) => Record<string, any> | null) => {
    const { state } = editor!, { $from } = state.selection; let d = $from.depth; while (d > 0 && $from.node(d).type.name !== "table") d--;
    if (!d) { say("Click inside a table first."); return; }
    const table = $from.node(d), before = $from.before(d); let tr = state.tr;
    table.forEach((row, rowOff, ri) => row.forEach((cell, cellOff, ci) => { const patch = fn(cell, before + 1 + rowOff + 1 + cellOff, ri, ci, table.childCount); if (patch) tr = tr.setNodeMarkup(before + 1 + rowOff + 1 + cellOff, undefined, { ...cell.attrs, ...patch }); }));
    editor!.view.dispatch(tr);
  };
  const lighter = (hex: string) => { const n = parseInt(hex.slice(1), 16), m = (v: number) => Math.round(v + (255 - v) * 0.88); return `#${[m((n >> 16) & 255), m((n >> 8) & 255), m(n & 255)].map((v) => v.toString(16).padStart(2, "0")).join("")}`; };
  const styleTable = (name: string, accent = tcolour, o = topt) => {
    setTstyle(name);
    inTableCells((_c, _p, ri, ci) => {
      const head = o.header && ri === 0, band = o.banded && ri > 0 && ri % 2 === 1, first = o.first && ci === 0;
      if (name === "Plain") return { bg: head ? "#eeeeee" : null, fg: null, bd: "none" };
      if (name === "Grid") return { bg: head ? "#f1eefa" : null, fg: null, bd: "1px solid #888" };
      if (name === "Light") return { bg: band ? "#f2f2f2" : null, fg: null, bd: "1px solid #d9d9d9" };
      return { bg: head ? accent : first ? lighter(accent) : band ? lighter(accent) : null, fg: head ? "#ffffff" : null, bd: `1px solid ${accent}` };
    });
  };
  const borders = (v: string) => { if (!v) return; inTableCells((_c, _p, ri, ci, rows) => ({ bd: v === "none" ? "none" : v === "all" ? "1px solid #555" : v === "thick" ? "2px solid #333" : v === "dotted" ? "1px dotted #555" : ri === 0 || ri === rows - 1 || ci === 0 ? "1px solid #555" : "1px solid #555" })); };

  // ── Zoom ──
  const fitWidth = () => x.setZoom(Math.max(50, Math.min(200, Math.floor(((stage()?.clientWidth ?? 900) - 40) / x.pageW * 100))));
  const fitPage = () => x.setZoom(Math.max(50, Math.min(200, Math.floor(Math.min(((stage()?.clientWidth ?? 900) - 40) / x.pageW, ((stage()?.clientHeight ?? 700) - 30) / x.pageH) * 100))));
  const zoomTo = async () => { const v = await ask("Zoom", [{ name: "z", label: "Percent, 50 to 200", value: String(x.zoom), type: "number" }]); if (v) x.setZoom(Math.max(50, Math.min(200, Number(v.z) || 100))); };

  const T = (id: string, label: string, content: React.ReactNode, show?: boolean): RibbonTab => ({ id, label, content, show });
  const spaceSel = (key: "indentLeft" | "indentRight" | "spaceBefore" | "spaceAfter", v: string) => { if (!need()) return; const val = v === "" ? null : `${v}`; c().updateAttributes("paragraph", { [key]: val }).updateAttributes("heading", { [key]: val }).run(); };
  const mm = (n: number) => `${n}mm`;
  const IND = [["", "—"], ["0", "0"], [mm(5), "5 mm"], [mm(10), "10 mm"], [mm(15), "15 mm"], [mm(20), "20 mm"], [mm(30), "30 mm"]] as [string, string][];
  const SPC = [["", "—"], ["0", "0 pt"], ["4pt", "4 pt"], ["8pt", "8 pt"], ["12pt", "12 pt"], ["18pt", "18 pt"], ["24pt", "24 pt"]] as [string, string][];

  const tabs: Record<string, RibbonTab> = {
    insert: T("insert", "Insert", <>
      <Group label="Pages"><RBtn big icon={Newspaper} label="Cover page" onClick={coverPage} /><RBtn big icon={FilePlus2} label="Blank page" onClick={() => { if (need()) c().insertContent([{ type: "pageBreak" }, { type: "paragraph" }]).run(); }} /><RBtn big icon={SeparatorHorizontal} label="Page break" shortcut="Ctrl+Enter" onClick={() => { if (need()) c().insertContent({ type: "pageBreak" }).run(); }} /></Group>
      <Group label="Tables"><RBtn big icon={TableIcon} label="Table" onClick={x.insertTable} /></Group>
      <Group label="Illustrations"><RBtn big icon={ImageIcon} label="Pictures" onClick={() => x.picture.current?.click()} /><RBtn big icon={Shapes} label="Shapes" onClick={shapes} /><RBtn big icon={Smile} label="Icons" onClick={icons} /><RBtn big icon={BarChart3} label="Chart" onClick={chart} /></Group>
      <Group label="Media"><RBtn big icon={Video} label="Online video" title="Add a link to a video" onClick={async () => { const v = await ask("Online video", [{ name: "u", label: "Video web address", value: "https://" }]); if (v?.u && need()) c().insertContent(`<p>▶ Video: <a href="${esc(v.u)}">${esc(v.u)}</a></p>`).run(); }} /></Group>
      <Group label="Links"><RBtn big icon={LinkIcon} label="Link" shortcut="Ctrl+K" onClick={x.insertLink} /></Group>
      <Group label="Comments"><RBtn big icon={MessageSquarePlus} label="Comment" onClick={newComment} /></Group>
      <Group label="Header & Footer"><RBtn big icon={PanelTop} label="Header" active={look.header.some(Boolean)} onClick={() => headerFooter("header")} /><RBtn big icon={PanelBottom} label="Footer" active={look.footer.some(Boolean)} onClick={() => headerFooter("footer")} />
        <Stack><span>Page number</span><RSelect title="Page number" value="" onChange={pageNumber} options={[["", "Choose…"], ["bottom-center", "Bottom centre"], ["bottom-right", "Bottom right"], ["bottom-left", "Bottom left"], ["top-right", "Top right"], ["top-center", "Top centre"], ["top-left", "Top left"]]} /></Stack></Group>
      <Group label="Text"><RBtn big icon={TextCursorInput} label="Text box" onClick={() => { if (need()) c().insertContent(`<table><tbody><tr><td><p>Type here</p></td></tr></tbody></table><p></p>`).run(); }} />
        <RBtn big icon={Type} label="WordArt" onClick={async () => { const v = await ask("WordArt", [{ name: "t", label: "Text", value: "Your text" }]); if (v?.t && need()) c().insertContent(`<p style="text-align:center"><span style="font-size:40pt;color:${look.headColour || "#2b579a"}"><strong>${esc(v.t)}</strong></span></p>`).run(); }} />
        <Stack><RBtn icon={PenLine} label="Signature line" onClick={() => { if (need()) c().insertContent(`<p> </p><p>________________________________</p><p style="font-size:9pt">Signature</p>`).run(); }} /><RBtn icon={CalendarClock} label="Date & time" onClick={() => { if (need()) c().insertContent(new Date().toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" })).run(); }} /><RBtn icon={Minus} label="Line" onClick={() => { if (need()) c().setHorizontalRule().run(); }} /></Stack></Group>
      <Group label="Symbols"><RBtn big icon={Sigma} label="Equation" onClick={equations} /><RBtn big icon={Omega} label="Symbol" onClick={symbols} /></Group>
    </>),
    design: T("design", "Design", <>
      <Group label="Document formatting">{THEMES.map((t) => <button key={t.name} type="button" className={`rb-btn big theme-btn${look.theme === t.name ? " on" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => setLook({ theme: t.name, headFont: t.headFont, bodyFont: t.bodyFont, headColour: t.headColour, spacing: t.spacing })}><span className="theme-aa" style={{ fontFamily: t.headFont || "inherit", color: t.headColour || "#222" }}>Aa</span><span>{t.name}</span></button>)}</Group>
      <Group label="Colours"><Stack><Line>{COLOUR_SETS.slice(0, 4).map(([n, v]) => <button key={n} type="button" className={`swatch-btn${look.headColour === v ? " on" : ""}`} title={n} aria-label={`${n} headings`} style={{ background: v }} onClick={() => setLook({ headColour: v })} />)}</Line><Line>{COLOUR_SETS.slice(4).map(([n, v]) => <button key={n} type="button" className={`swatch-btn${look.headColour === v ? " on" : ""}`} title={n} aria-label={`${n} headings`} style={{ background: v }} onClick={() => setLook({ headColour: v })} />)}</Line></Stack><RColor icon={Palette} title="Heading colour" value={look.headColour || "#2b579a"} onChange={(v) => setLook({ headColour: v })} /></Group>
      <Group label="Fonts"><Stack><Line><span>Headings</span><RSelect title="Heading font" value={look.headFont} width={120} onChange={(v) => setLook({ headFont: v })} options={[["", "Default"], "Arial", "Calibri", "Cambria", "Georgia", "Times New Roman", "Courier New", "Tahoma", "Verdana"]} /></Line><Line><span>Body</span><RSelect title="Body font" value={look.bodyFont} width={120} onChange={(v) => setLook({ bodyFont: v })} options={[["", "Default"], "Arial", "Calibri", "Cambria", "Georgia", "Times New Roman", "Courier New", "Tahoma", "Verdana"]} /></Line></Stack></Group>
      <Group label="Paragraph spacing"><Stack><RSelect title="Paragraph spacing" value={look.spacing} onChange={(v) => setLook({ spacing: v })} options={[["tight", "Compact"], ["normal", "Normal"], ["relaxed", "Relaxed"]]} /><RBtn icon={Eye} label="Reset look" onClick={() => setLook({ ...DEFAULT_LOOK })} /></Stack></Group>
      <Group label="Page background"><RBtn big icon={Droplets} label="Watermark" active={!!look.watermark} onClick={watermark} /><Stack><Line><RColor icon={PaintBucket} title="Page colour" value={look.pageColour} onChange={(v) => setLook({ pageColour: v })} /><span>Page colour</span></Line><Line><Frame size={16} aria-hidden /><RSelect title="Page borders" value={look.border} onChange={(v) => setLook({ border: v })} options={[["none", "No border"], ["box", "Box"], ["double", "Double line"], ["shadow", "Shadow"]]} /></Line></Stack></Group>
    </>),
    layout: T("layout", "Layout", <>
      <Group label="Page setup"><Stack><Line><span>Size</span><RSelect title="Paper size" value={x.paper} onChange={x.setPaper} options={x.papers} /></Line><Line><span>Margins</span><RSelect title="Margins" value={x.margin} onChange={x.setMargin} options={x.margins} /></Line><Line><span>Orientation</span><RSelect title="Orientation" value={x.landscape ? "Landscape" : "Portrait"} onChange={(v) => x.setLandscape(v === "Landscape")} options={["Portrait", "Landscape"]} /></Line></Stack>
        <Stack><Line><Columns2 size={16} aria-hidden /><RSelect title="Columns" value={String(look.columns)} onChange={(v) => setLook({ columns: Number(v) })} options={[["1", "One column"], ["2", "Two columns"], ["3", "Three columns"]]} /></Line><Line><RBtn icon={ListOrdered} label="Line numbers" active={look.lineNumbers} onClick={() => setLook({ lineNumbers: !look.lineNumbers })} /></Line><Line><RBtn icon={ALargeSmall} label="Hyphenation" active={look.hyphens} onClick={() => setLook({ hyphens: !look.hyphens })} /></Line></Stack></Group>
      <Group label="Breaks"><RBtn big icon={SeparatorHorizontal} label="Page break" onClick={() => { if (need()) c().insertContent({ type: "pageBreak" }).run(); }} /></Group>
      <Group label="Paragraph"><Stack><Line><span>Indent left</span><RSelect title="Indent left" value="" width={84} onChange={(v) => spaceSel("indentLeft", v)} options={IND} /></Line><Line><span>Indent right</span><RSelect title="Indent right" value="" width={84} onChange={(v) => spaceSel("indentRight", v)} options={IND} /></Line></Stack>
        <Stack><Line><span>Before</span><RSelect title="Spacing before" value="" width={84} onChange={(v) => spaceSel("spaceBefore", v)} options={SPC} /></Line><Line><span>After</span><RSelect title="Spacing after" value="" width={84} onChange={(v) => spaceSel("spaceAfter", v)} options={SPC} /></Line></Stack>
        <Stack><RBtn icon={ArrowLeftToLine} label="Left to right" onClick={() => x.dirOf("ltr")} /><RBtn icon={ArrowRightToLine} label="Right to left" onClick={() => x.dirOf("rtl")} /></Stack></Group>
    </>),
    references: T("references", "References", <>
      <Group label="Table of contents"><RBtn big icon={ListTree} label="Contents" title="Insert a list of the headings" onClick={toc} /></Group>
      <Group label="Footnotes"><RBtn big icon={Asterisk} label="Footnote" onClick={footnote} /></Group>
      <Group label="Citations"><RBtn big icon={Quote} label="Citation" onClick={citation} /><RBtn big icon={Library} label="Bibliography" onClick={bibliography} /></Group>
      <Group label="Captions"><RBtn big icon={BookMarked} label="Caption" onClick={caption} /></Group>
    </>),
    mailings: T("mailings", "Mailings", <>
      <Group label="Start mail merge"><RBtn big icon={Users} label="Select recipients" title="Choose an Excel or CSV list; the first row has the field names" onClick={recipients} />{rcpt && <Stack><span>{rcpt.rows.length} recipients</span><RBtn icon={Trash2} label="Clear list" onClick={() => { setRcpt(null); setPv(null); }} /></Stack>}</Group>
      <Group label="Write & insert fields"><Stack><span>Merge field</span><RSelect title="Insert merge field" value="" width={140} onChange={(v) => { if (v && need()) c().insertContent(mergeTag(v)).run(); }} options={[["", rcpt ? "Insert field…" : "Select recipients first"], ...(rcpt?.fields ?? []).map((f) => [f, f] as [string, string])]} /></Stack></Group>
      <Group label="Preview results"><RBtn big icon={Eye} label="Preview" active={pv !== null} disabled={!rcpt} onClick={() => setPv(pv === null ? 0 : null)} /><Stack><Line><RBtn icon={ChevronLeft} title="Previous record" disabled={pv === null || pv <= 0} onClick={() => setPv((p) => Math.max(0, (p ?? 0) - 1))} /><span>{pv === null ? "" : `${pv + 1} of ${rcpt?.rows.length}`}</span><RBtn icon={ChevronRight} title="Next record" disabled={pv === null || !rcpt || pv >= rcpt.rows.length - 1} onClick={() => setPv((p) => Math.min((rcpt?.rows.length ?? 1) - 1, (p ?? 0) + 1))} /></Line></Stack></Group>
      <Group label="Finish"><RBtn big icon={Mail} label="Finish & merge" disabled={!rcpt} title="One copy of the letter for each recipient, one per page" onClick={finishMerge} /></Group>
    </>),
    review: T("review", "Review", <>
      <Group label="Proofing"><RBtn big icon={SpellCheck} label={x.spell ? "Spelling on" : "Spelling off"} active={x.spell} onClick={() => x.setSpell(!x.spell)} /><RBtn big icon={Hash} label="Word count" shortcut="F7" onClick={x.wordCount} /><Stack><span>Language</span><RSelect title="Proofing language" value={lang} onChange={setLang} options={[["en", "English"], ["en-GB", "English (UK)"], ["ur", "Urdu"], ["ar", "Arabic"]]} /></Stack></Group>
      <Group label="Speech"><RBtn big icon={Volume2} label={reading ? "Stop reading" : "Read aloud"} active={reading} onClick={readAloud} /></Group>
      <Group label="Accessibility"><RBtn big icon={Accessibility} label="Check accessibility" onClick={checkAccess} /></Group>
      <Group label="Comments"><RBtn big icon={MessageSquarePlus} label="New comment" onClick={newComment} /><Stack><RBtn icon={ChevronLeft} label="Previous" onClick={() => stepComment(-1)} /><RBtn icon={ChevronRight} label="Next" onClick={() => stepComment(1)} /></Stack><RBtn big icon={Quote} label="Show comments" active={notes} onClick={() => setNotes(!notes)} /></Group>
      <Group label="Find"><RBtn big icon={FileText} label="Find & replace" shortcut="Ctrl+H" onClick={x.setFind} /></Group>
      <Group label="Protect"><RBtn big icon={Lock} label="Restrict editing" active={locked} title="Make the document read-only" onClick={() => setLocked(!locked)} /></Group>
    </>),
    view: T("view", "View", <>
      <Group label="Views"><RBtn big icon={BookOpen} label="Read mode" active={mode === "read"} onClick={() => setMode(mode === "read" ? "print" : "read")} /><RBtn big icon={FileText} label="Print layout" active={mode === "print"} onClick={() => setMode("print")} /><RBtn big icon={Frame} label="Web layout" active={mode === "web"} onClick={() => setMode("web")} /><RBtn big icon={ListTree} label="Outline" active={mode === "outline"} title="Show only the headings" onClick={() => setMode(mode === "outline" ? "print" : "outline")} /></Group>
      <Group label="Show"><Stack><RBtn icon={Ruler} label="Ruler" active={ruler} onClick={() => setRuler(!ruler)} /><RBtn icon={Grid3x3} label="Gridlines" active={gridOn} onClick={() => setGridOn(!gridOn)} /><RBtn icon={ListTree} label="Navigation pane" active={nav} onClick={() => setNav(!nav)} /></Stack></Group>
      <Group label="Zoom"><RBtn big icon={ZoomIn} label="Zoom" onClick={zoomTo} /><RBtn big icon={ALargeSmall} label="100%" shortcut="Ctrl+0" onClick={() => x.setZoom(100)} /><Stack><RBtn icon={Maximize2} label="One page" onClick={fitPage} /><RBtn icon={Columns3} label="Multiple pages" onClick={() => x.setZoom(50)} /><RBtn icon={ZoomOut} label="Page width" onClick={fitWidth} /></Stack></Group>
      <Group label="Window"><RBtn big icon={Plus} label="New window" onClick={() => window.open(location.href, "_blank")} /></Group>
    </>),
    help: T("help", "Help", <>
      <Group label="Help"><RBtn big icon={CircleHelp} label="Help" onClick={() => setHelpOpen(true)} /><RBtn big icon={Keyboard} label="Shortcuts" onClick={() => setHelpOpen(true)} /></Group>
    </>),
    tableDesign: T("tabledesign", "Table Design", <>
      <Group label="Table style options"><Stack><RBtn icon={Rows3} label="Header row" active={topt.header} onClick={() => { const o = { ...topt, header: !topt.header }; setTopt(o); styleTable(tstyle, tcolour, o); }} /><RBtn icon={Rows3} label="Banded rows" active={topt.banded} onClick={() => { const o = { ...topt, banded: !topt.banded }; setTopt(o); styleTable(tstyle, tcolour, o); }} /><RBtn icon={Columns3} label="First column" active={topt.first} onClick={() => { const o = { ...topt, first: !topt.first }; setTopt(o); styleTable(tstyle, tcolour, o); }} /></Stack></Group>
      <Group label="Table styles">{["Grid", "Light", "Blue", "Plain"].map((n) => <button key={n} type="button" className={`rb-btn big ts-btn${tstyle === n ? " on" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => styleTable(n)}><span className="ts-sample" data-style={n} style={{ ["--ts" as any]: tcolour }} /><span>{n}</span></button>)}<Stack><span>Accent</span><RColor icon={Palette} title="Table accent colour" value={tcolour} onChange={(v) => { setTcolour(v); styleTable(tstyle === "Grid" || tstyle === "Light" || tstyle === "Plain" ? "Blue" : tstyle, v); }} /></Stack></Group>
      <Group label="Shading"><RColor icon={PaintBucket} title="Shading for the chosen cells" value="#ffff99" onChange={(v) => { if (editor) editor.chain().focus().setCellAttribute("bg", v).run(); }} /><RBtn label="No shading" onClick={() => editor?.chain().focus().setCellAttribute("bg", null).run()} /></Group>
      <Group label="Borders"><Stack><RSelect title="Borders" value="" onChange={borders} options={[["", "Borders…"], ["all", "All borders"], ["none", "No borders"], ["thick", "Thick borders"], ["dotted", "Dotted"]]} /></Stack></Group>
    </>, x.inTable),
    tableLayout: T("tablelayout", "Table Layout", <>
      <Group label="Rows and columns"><RBtn big icon={Rows3} label="Row below" onClick={() => c().addRowAfter().run()} /><RBtn big icon={Rows3} label="Row above" onClick={() => c().addRowBefore().run()} /><RBtn big icon={Columns3} label="Column right" onClick={() => c().addColumnAfter().run()} /><RBtn big icon={Columns3} label="Column left" onClick={() => c().addColumnBefore().run()} /></Group>
      <Group label="Delete"><RBtn big icon={Trash2} label="Row" onClick={() => c().deleteRow().run()} /><RBtn big icon={Trash2} label="Column" onClick={() => c().deleteColumn().run()} /><RBtn big icon={Trash2} label="Table" onClick={() => c().deleteTable().run()} /></Group>
      <Group label="Merge"><RBtn big icon={TableCellsMerge} label="Merge cells" onClick={() => c().mergeCells().run()} /><RBtn big icon={TableCellsSplit} label="Split cell" onClick={() => c().splitCell().run()} /><RBtn big icon={Plus} label="Header row" onClick={() => c().toggleHeaderRow().run()} /></Group>
    </>, x.inTable),
  };

  // ── What goes on and around the page ──
  const notesNow = notes ? noteList() : [];
  const heads = useMemo(() => (nav && editor ? (() => { const out: { level: number; text: string; pos: number }[] = []; editor.state.doc.descendants((n, pos) => { if (n.type.name === "heading" && n.textContent.trim()) out.push({ level: n.attrs.level, text: n.textContent.trim(), pos }); }); return out; })() : []), [nav, editor, editor?.state.doc]);
  const overlay = (
    <>
      {picker && (
        <div className="ofc-modal" role="dialog" aria-label={picker.title} onClick={(e) => { if (e.target === e.currentTarget) setPicker(null); }}>
          <div className="card" style={{ width: picker.wide ? "min(40rem, 94vw)" : "min(34rem, 94vw)" }}>
            <h3>{picker.title}</h3>
            <div className={`pk-grid${picker.wide ? " sym" : ""}`}>{picker.items.map((i) => <button key={i.key} type="button" className="pk-item" onClick={() => { i.run(); if (!picker.wide) setPicker(null); }}>{i.node}</button>)}</div>
            <div className="row"><button className="ghost" onClick={() => setPicker(null)}>Close</button></div>
          </div>
        </div>
      )}
      {helpOpen && (
        <div className="ofc-modal" role="dialog" aria-label="Help" onClick={(e) => { if (e.target === e.currentTarget) setHelpOpen(false); }}>
          <div className="card" style={{ width: "min(36rem, 94vw)" }}>
            <h3>Mavin Docs help</h3>
            <p className="muted">Tabs work like Microsoft Word. Choose a tab, then a tool. Your work is kept safe on this computer as you type, and File → Save writes a Word file.</p>
            <ul className="help-keys">{[["Ctrl+S", "Save"], ["F12", "Save as"], ["Ctrl+O", "Open"], ["Ctrl+P", "Print and preview"], ["Ctrl+Z / Ctrl+Y", "Undo / Redo"], ["Ctrl+B / I / U", "Bold, italic, underline"], ["Ctrl+K", "Insert link"], ["Ctrl+H", "Find and replace"], ["Ctrl+Enter", "Page break"], ["Ctrl+Alt+1, 2, 3", "Headings"], ["F7", "Word count"]].map(([k, v]) => <li key={k}><kbd>{k}</kbd> {v}</li>)}</ul>
            <div className="row"><button onClick={() => setHelpOpen(false)}>Close</button></div>
          </div>
        </div>
      )}
    </>
  );
  const sidePane = (nav || notes) && (
    <aside className="doc-side" aria-label={notes ? "Comments" : "Navigation"}>
      {nav && <><h3>Navigation</h3>{!heads.length && <p className="muted">Headings you add will be listed here.</p>}{heads.map((h) => <button key={h.pos} className="doc-nav" style={{ paddingLeft: `${0.5 + (h.level - 1) * 0.9}rem` }} onClick={() => editor?.chain().focus().setTextSelection(h.pos + 1).scrollIntoView().run()}>{h.text}</button>)}</>}
      {notes && <><h3>Comments ({notesNow.length})</h3>{!notesNow.length && <p className="muted">Select words, then New comment.</p>}{notesNow.map((n) => <div className="doc-note" key={n.id + n.from}><button onClick={() => editor?.chain().focus().setTextSelection({ from: n.from, to: n.to }).scrollIntoView().run()}><em>“{n.quote.slice(0, 60)}”</em><span>{n.text}</span></button><button className="ghost" aria-label="Delete comment" onClick={() => dropComment(n)}><Trash2 size={14} aria-hidden /></button></div>)}</>}
    </aside>
  );
  const pageStyle: React.CSSProperties = { background: look.pageColour, position: "relative", ...(look.border === "box" ? { border: "2px solid #333" } : look.border === "double" ? { border: "5px double #333" } : look.border === "shadow" ? { boxShadow: "0 0 0 1px #333, 5px 5px 0 #333" } : {}) };
  const tickBg = "repeating-linear-gradient(90deg,#666 0 1px,transparent 1px 37.8px)";
  return {
    tabs, overlay, sidePane, look, setLook, previewHtml, mode, pageStyle, tickBg, ruler, gridOn, locked, rcpt, pvLabel: pv === null ? "" : `Preview ${pv + 1} of ${rcpt?.rows.length}`,
    exitRead: () => setMode("print"),
  };
}
