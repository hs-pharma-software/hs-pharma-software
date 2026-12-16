"use client";

import { Extension, Node } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { Table, TableRow } from "@tiptap/extension-table";
import { Comment, ParaSpacing, ShadedCell, ShadedHeader } from "./docs-ext.ts";
import { lookCss, marginContent } from "./docs-model.ts";
import { useDocsExtras } from "./docs-tabs.tsx";
import TextAlign from "@tiptap/extension-text-align";
import { Color, FontFamily, FontSize, LineHeight, TextStyle } from "@tiptap/extension-text-style";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toUrdu, urduMark } from "../roman-urdu.ts";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, CalendarClock, ClipboardPaste, Copy, Eraser, FilePlus, FolderOpen, Highlighter, IndentDecrease, IndentIncrease, Italic, Languages, Link as LinkIcon, List, ListOrdered, Minus, Mic, Palette, Pilcrow, Printer, Quote, Redo2, Replace, Save, SaveAll, Scissors, Search, SeparatorHorizontal, Strikethrough, Subscript as SubIcon, Superscript as SupIcon, Table as TableIcon, Image as ImageIcon, Type, Underline as UnderIcon, Undo2, ZoomIn, ZoomOut, ArrowLeftToLine, ArrowRightToLine, Heading1, Heading2, Heading3, Hash, SpellCheck, TableCellsMerge, TableCellsSplit, Trash2, Rows3, Columns3, Plus, ALargeSmall } from "lucide-react";
import { fontFaceCss, fontNames, loadFontLibrary } from "./fonts-client.ts";
import { deskPrintHtml } from "./desk-print.ts";
import { pickFile, saveFile, whatsappFile } from "./files.ts";
import type { Picked } from "./files.ts";
import { BackstageView, pageShell, paginateBlocks } from "./office-backstage.tsx";
import type { FileType } from "./files.ts";
import { Group, Line, RBtn, RColor, Ribbon, RSelect, Stack, TitleBar, useAsk, useShortcuts } from "./office-ui.tsx";
import type { RibbonTab } from "./office-ui.tsx";

// ── Editor pieces Mavin Docs adds ──

/** Text direction for a paragraph: left to right, right to left, or follow the words. */
const Direction = Extension.create({
  name: "direction",
  addGlobalAttributes() {
    return [{ types: ["paragraph", "heading", "listItem"], attributes: { dir: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute("dir"), renderHTML: (a: any) => (a.dir ? { dir: a.dir } : {}) } } }];
  },
});

const PageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  parseHTML: () => [{ tag: "div.page-break" }],
  renderHTML: () => ["div", { class: "page-break", style: "page-break-after: always" }],
});

/** Type Roman Urdu; each word turns into Urdu letters when a space or punctuation mark follows. */
const RomanUrdu = Extension.create({
  name: "romanUrdu",
  addStorage() {
    return { on: false };
  },
  addProseMirrorPlugins() {
    const storage = this.storage as { on: boolean };
    const wordBefore = (state: any, pos: number) => {
      const $p = state.doc.resolve(pos);
      const before = $p.parent.textBetween(0, $p.parentOffset, undefined, "\ufffc");
      return { before, match: /([A-Za-z][A-Za-z'-]*)$/.exec(before) };
    };
    return [
      new Plugin({
        key: new PluginKey("romanUrdu"),
        props: {
          handleTextInput(view, from, to, text) {
            if (!storage.on || text.length !== 1 || /[A-Za-z0-9'-]/.test(text)) return false;
            const { before, match } = wordBefore(view.state, from);
            if (!match) {
              if (/[,?;.]/.test(text) && /[؀-ۿ]$/.test(before)) { view.dispatch(view.state.tr.insertText(urduMark(text), from, to)); return true; }
              return false;
            }
            view.dispatch(view.state.tr.insertText(toUrdu(match[1]) + urduMark(text), from - match[1].length, to));
            return true;
          },
          handleKeyDown(view, event) {
            if (!storage.on || (event.key !== "Enter" && event.key !== "Tab")) return false;
            const { from, empty } = view.state.selection;
            const { match } = wordBefore(view.state, from);
            if (empty && match) view.dispatch(view.state.tr.insertText(toUrdu(match[1]), from - match[1].length, from));
            return false;
          },
        },
      }),
    ];
  },
});

const PAPERS: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210], Letter: [216, 279], Legal: [216, 356] };
const MARGINS: Record<string, number> = { Narrow: 12, Normal: 20, Wide: 30 };
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];
const mm = (n: number) => Math.round((n / 25.4) * 96);
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A Word file to editor HTML, keeping fonts, sizes and alignment that the usual conversion drops. */
async function wordToHtml(file: File) {
  const mammoth: any = (await import("mammoth/mammoth.browser" as any)).default ?? (await import("mammoth/mammoth.browser" as any));
  const keys: string[] = [];
  const aligns = new Set<string>();
  const transformDocument = (doc: any) => {
    const walk = (node: any): any => {
      const kids = node.children ? node.children.map(walk) : node.children;
      let next = kids === node.children ? node : { ...node, children: kids };
      if (node.type === "run" && (node.font || node.fontSize)) {
        const key = `${node.font ?? ""}|${node.fontSize ?? ""}`;
        let i = keys.indexOf(key);
        if (i < 0) i = keys.push(key) - 1;
        next = { ...next, styleId: `fs${i}`, styleName: `fs${i}` };
      }
      if (node.type === "paragraph" && node.alignment && !node.numbering && !node.styleName && ["center", "right", "both", "justify", "left"].includes(node.alignment)) {
        const a = node.alignment === "both" ? "justify" : node.alignment;
        aligns.add(a);
        next = { ...next, styleId: `al-${a}`, styleName: `al-${a}` };
      }
      return next;
    };
    return walk(doc);
  };
  // The style map has to name every class, so convert once to learn them, then again with the map.
  const first = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, { transformDocument });
  const map = [...keys.map((_, i) => `r[style-name='fs${i}'] => span.fs${i}:fresh`), ...[...aligns].map((a) => `p[style-name='al-${a}'] => p.al-${a}:fresh`)];
  const { value } = map.length ? await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, { transformDocument, styleMap: map }) : first;
  const doc = new DOMParser().parseFromString(value, "text/html");
  doc.querySelectorAll<HTMLElement>("[class]").forEach((el) => {
    for (const cls of [...el.classList]) {
      if (cls.startsWith("fs")) {
        const [font, size] = (keys[Number(cls.slice(2))] ?? "|").split("|");
        if (font) el.style.fontFamily = `"${font}"`;
        if (size) el.style.fontSize = `${size}pt`;
      } else if (cls.startsWith("al-")) el.style.textAlign = cls.slice(3);
    }
    el.removeAttribute("class");
  });
  return doc.body.innerHTML;
}

// ── The app ──

const WORD_TYPE: FileType[] = [{ description: "Word document", accept: { "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"] } }];
const OPEN_TYPES: FileType[] = [{ description: "Documents", accept: { "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"], "text/plain": [".txt"], "text/html": [".html", ".htm"] } }];

export default function Docs() {
  const [name, setName] = useState("Document1");
  const [handle, setHandle] = useState<any>(null);
  const [saved, setSaved] = useState("");
  const [tab, setTab] = useState("home");
  const [fonts, setFonts] = useState<string[]>([]);
  const [bs, setBs] = useState<"" | "home" | "open" | "print">("");
  const [paper, setPaper] = useState("A4");
  const [landscape, setLandscape] = useState(false);
  const [margin, setMargin] = useState("Normal");
  const [zoom, setZoom] = useState(100);
  const [message, setMessage] = useState("");
  const [roman, setRoman] = useState(false);
  const [pending, setPending] = useState("");
  const [pane, setPane] = useState<"" | "find">("");
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceLang, setVoiceLang] = useState("ur-PK");
  const [interim, setInterim] = useState("");
  const [spell, setSpell] = useState(true);
  const picture = useRef<HTMLInputElement>(null);
  const recogniser = useRef<any>(null);
  const [ask, askNode] = useAsk();

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({ link: { openOnClick: false } }),
      TextStyle, Color, FontFamily, FontSize, LineHeight,
      Highlight.configure({ multicolor: true }),
      Subscript, Superscript,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Table.configure({ resizable: true }), TableRow, ShadedHeader, ShadedCell,
      Image.configure({ allowBase64: true }),
      Direction, PageBreak, RomanUrdu, ParaSpacing, Comment,
    ],
    content: "",
    editorProps: { attributes: { class: "doc-body" } },
    onUpdate: ({ editor }) => {
      setSaved("");
      try { localStorage.setItem("mavin-docs-draft", JSON.stringify({ name, html: editor.getHTML() })); } catch { /* storage full */ }
    },
  });

  useEffect(() => { void loadFontLibrary().then((f) => setFonts(fontNames(f))); }, []);
  const openRef = useRef<(g?: Picked) => Promise<void>>(async () => {});
  useEffect(() => { if (!editor || fromWhatsapp.current) return; fromWhatsapp.current = true; whatsappFile().then((p) => p && openRef.current(p)).catch((e) => alert(e.message)); }, [editor]);
  useEffect(() => {
    if (!editor) return;
    try {
      const draft = JSON.parse(localStorage.getItem("mavin-docs-draft") ?? "null");
      if (draft?.html) { editor.commands.setContent(draft.html); setName(draft.name || "Document1"); }
    } catch { /* no draft */ }
  }, [editor]);
  useEffect(() => { if (editor) (editor.storage as any).romanUrdu.on = roman; }, [editor, roman]);
  useEffect(() => { editor?.view.dom.setAttribute("spellcheck", String(spell)); }, [editor, spell]);
  useEffect(() => () => recogniser.current?.stop?.(), []);

  useEffect(() => {
    if (!editor || !roman) return setPending("");
    const { from } = editor.state.selection;
    const $p = editor.state.doc.resolve(from);
    const m = /([A-Za-z][A-Za-z'-]*)$/.exec($p.parent.textBetween(0, $p.parentOffset, undefined, "\ufffc"));
    setPending(m ? toUrdu(m[1]) : "");
  });

  const text = editor?.getText() ?? "";
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const [w, h] = PAPERS[paper];
  const pageW = mm(landscape ? h : w), pageH = mm(landscape ? w : h), pad = mm(MARGINS[margin]);
  const say = (t: string) => setMessage(t);

  // ── File ──
  const newDoc = () => { if (confirm("Start a new empty document? Unsaved work will be lost.")) { editor?.commands.clearContent(); setName("Document1"); setHandle(null); setSaved(""); localStorage.removeItem("mavin-docs-draft"); } };
  const fromWhatsapp = useRef(false);
  const openDoc = async (given?: Picked) => {
    const picked = given ?? await pickFile(OPEN_TYPES, ".docx,.txt,.html,.htm");
    if (!picked || !editor) return;
    const { file } = picked;
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".docx")) editor.commands.setContent(await wordToHtml(file));
      else if (/\.html?$/.test(lower)) editor.commands.setContent(await file.text());
      else editor.commands.setContent((await file.text()).split(/\r?\n/).map((l) => `<p>${escapeHtml(l)}</p>`).join(""));
      setName(file.name.replace(/\.[^.]+$/, ""));
      setHandle(lower.endsWith(".docx") ? picked.handle ?? null : null);
      setSaved("");
      say("");
    } catch {
      say("That file couldn't be opened. Choose a Word (.docx), text or web page file.");
    }
  };
  openRef.current = openDoc;
  const saveDoc = async (as = false) => {
    if (!editor) return;
    try {
      const HTMLtoDOCX = (await import("html-to-docx")).default as any;
      const html = `<!DOCTYPE html><html><body>${editor.getHTML()}</body></html>`;
      const m = Math.round(MARGINS[margin] * 56.7);
      const hf = (l: [string, string, string]) => l.filter(Boolean).join("   |   ").replace(/\{pages?\}|\{date\}/g, (t) => (t === "{date}" ? new Date().toLocaleDateString("en-GB") : "")).trim();
      const wantsNumber = ex.look.header.concat(ex.look.footer).some((t) => t.includes("{page"));
      const out = await HTMLtoDOCX(html, hf(ex.look.header) ? `<p>${escapeHtml(hf(ex.look.header))}</p>` : null, { header: !!hf(ex.look.header), footer: !!hf(ex.look.footer) || wantsNumber, pageNumber: wantsNumber, table: { row: { cantSplit: true } }, pageSize: { width: Math.round(w * 56.7), height: Math.round(h * 56.7) }, orientation: landscape ? "landscape" : "portrait", margins: { top: m, right: m, bottom: m, left: m } }, hf(ex.look.footer) ? `<p>${escapeHtml(hf(ex.look.footer))}</p>` : null);
      const blob = out instanceof Blob ? out : new Blob([out], { type: WORD_TYPE[0].description });
      const result = await saveFile(blob, `${name || "Document1"}.docx`, WORD_TYPE, handle, as);
      if (result) { setHandle(result.handle ?? null); if (result.handle) setName(result.name.replace(/\.[^.]+$/, "")); setSaved("Saved"); say(""); }
    } catch {
      say("The Word file couldn't be made.");
    }
  };
  const print = async () => {
    if (!editor) return;
    const faces = await fontFaceCss();
    const html = `<!doctype html><title>${escapeHtml(name)}</title><style>${faces}
@page{size:${paper} ${landscape ? "landscape" : "portrait"}}
${hfCss()}
body{margin:0;font:12pt Calibri,Arial,"Noto Nastaliq Urdu",sans-serif;line-height:1.35}
p,li,h1,h2,h3{unicode-bidi:plaintext;margin:0 0 .5em}
[dir=rtl]{line-height:2.2}
table{border-collapse:collapse}td,th{border:1px solid #888;padding:4px 6px;vertical-align:top}
img{max-width:100%}.page-break{break-after:page}mark{background:#ff0}
${printCss()}
</style><body>${editor.getHTML()}</body>`;
    // The Windows app has no browser print window: it asks for a printer itself.
    if (await deskPrintHtml(html, 0, 0, name)) return;
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0";
    document.body.append(frame);
    const d = frame.contentDocument!;
    d.open();
    d.write(html);
    d.close();
    await d.fonts.ready.catch(() => undefined);
    await new Promise((r) => setTimeout(r, 600));
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 60_000);
  };

  // ── Find and replace ──
  const ranges = () => {
    if (!editor || !find) return [] as { from: number; to: number }[];
    const out: { from: number; to: number }[] = [];
    const needle = matchCase ? find : find.toLowerCase();
    editor.state.doc.descendants((node, pos) => {
      if (!node.isText) return;
      const hay = matchCase ? node.text! : node.text!.toLowerCase();
      for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) out.push({ from: pos + i, to: pos + i + find.length });
    });
    return out;
  };
  const findNext = () => {
    const all = ranges();
    if (!all.length) return say("Nothing found.");
    const at = editor!.state.selection.to;
    const hit = all.find((r) => r.from >= at) ?? all[0];
    editor!.chain().focus().setTextSelection(hit).scrollIntoView().run();
    say(`${all.length} found`);
  };
  const replaceOne = () => {
    const { from, to } = editor!.state.selection;
    const sel = editor!.state.doc.textBetween(from, to);
    if (sel && (matchCase ? sel === find : sel.toLowerCase() === find.toLowerCase())) editor!.chain().focus().insertContentAt({ from, to }, replace).run();
    findNext();
  };
  const replaceAll = () => {
    const all = ranges();
    if (!all.length) return say("Nothing found.");
    const chain = editor!.chain().focus();
    for (const r of [...all].reverse()) chain.insertContentAt(r, replace);
    chain.run();
    say(`${all.length} replaced`);
  };

  // ── Speaking to type ──
  const toggleVoice = () => {
    if (listening) { recogniser.current?.stop(); return; }
    const Rec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Rec) return say("Speaking to type needs Google Chrome or Microsoft Edge.");
    const r = new Rec();
    r.lang = voiceLang;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e: any) => {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript as string;
        if (e.results[i].isFinal) { editor?.chain().focus().insertContent(t.trim() + " ").run(); live = ""; } else live += t;
      }
      setInterim(live);
    };
    r.onerror = (e: any) => say(e.error === "not-allowed" ? "Allow the microphone to speak to type." : e.error === "network" ? "Speaking to type needs an internet connection (use Chrome or Edge)." : e.error === "no-speech" ? "" : "Speaking to type stopped.");
    r.onend = () => { setListening(false); setInterim(""); };
    recogniser.current = r;
    setListening(true);
    say("");
    r.start();
  };

  const c = () => editor!.chain().focus();
  const on = (n: string, a?: object) => !!editor?.isActive(n, a);
  const attrs = editor?.getAttributes("textStyle") ?? {};
  const dirOf = (d: string | null) => c().updateAttributes("paragraph", { dir: d }).updateAttributes("heading", { dir: d }).updateAttributes("listItem", { dir: d }).run();
  const size = () => Number(String(attrs.fontSize ?? "12pt").replace("pt", "")) || 12;
  const bump = (d: number) => { const i = SIZES.findIndex((s) => s >= size()); const next = d > 0 ? SIZES[Math.min(SIZES.length - 1, (SIZES[i] > size() ? i : i + 1))] : SIZES[Math.max(0, (i < 0 ? SIZES.length : i) - 1)]; c().setFontSize(`${next}pt`).run(); };
  const insertTable = async () => { const v = await ask("Insert table", [{ name: "rows", label: "Rows", value: "3", type: "number" }, { name: "cols", label: "Columns", value: "3", type: "number" }]); if (v) c().insertTable({ rows: Math.min(50, Math.max(1, Number(v.rows) || 3)), cols: Math.min(20, Math.max(1, Number(v.cols) || 3)), withHeaderRow: true }).run(); };
  const insertLink = async () => { const v = await ask("Link", [{ name: "url", label: "Web address", value: editor?.getAttributes("link").href ?? "https://" }]); if (!v) return; if (v.url) c().setLink({ href: v.url }).run(); else c().unsetLink().run(); };
  const paste = async () => { try { const t = await navigator.clipboard.readText(); c().insertContent(t.split(/\r?\n/).map((l) => `<p>${escapeHtml(l)}</p>`).join("")).run(); } catch { say("Press Ctrl+V to paste."); } };
  const style = on("heading", { level: 1 }) ? "1" : on("heading", { level: 2 }) ? "2" : on("heading", { level: 3 }) ? "3" : "0";
  const setStyle = (l: number) => (l ? c().setHeading({ level: l as 1 | 2 | 3 }).run() : c().setParagraph().run());
  const wordCount = () => alert(`Words: ${words}\nCharacters (with spaces): ${text.length}\nCharacters (no spaces): ${text.replace(/\s/g, "").length}\nParagraphs: ${editor!.state.doc.childCount}`);

  useShortcuts({
    "ctrl+s": () => void saveDoc(false), "f12": () => void saveDoc(true), "ctrl+o": () => setBs("open"), "ctrl+p": () => setBs("print"), "ctrl+n": newDoc,
    "ctrl+f": () => setPane("find"), "ctrl+h": () => setPane("find"), "ctrl+k": () => void insertLink(),
    "ctrl+e": () => c().setTextAlign("center").run(), "ctrl+l": () => c().setTextAlign("left").run(), "ctrl+r": () => c().setTextAlign("right").run(), "ctrl+j": () => c().setTextAlign("justify").run(),
    "ctrl+enter": () => c().insertContent({ type: "pageBreak" }).run(),
    "ctrl+shift+l": () => c().toggleBulletList().run(), "ctrl+shift+>": () => bump(1), "ctrl+shift+<": () => bump(-1), "ctrl+]": () => bump(1), "ctrl+[": () => bump(-1),
    "ctrl+shift+s": () => c().toggleStrike().run(), "ctrl+=": () => c().toggleSubscript().run(), "ctrl+shift+=": () => c().toggleSuperscript().run(),
    "ctrl+alt+1": () => setStyle(1), "ctrl+alt+2": () => setStyle(2), "ctrl+alt+3": () => setStyle(3), "ctrl+shift+n": () => setStyle(0),
    "ctrl+shift+c": () => void navigator.clipboard?.writeText?.(""), "f7": wordCount, "ctrl+0": () => setZoom(100),
  });


  const ex = useDocsExtras({ editor, ask, say, setBs, zoom, setZoom, pageW, pageH, paper, setPaper, papers: Object.keys(PAPERS), margin, setMargin, margins: Object.keys(MARGINS), landscape, setLandscape, picture, words, text, dirOf, insertTable, insertLink, wordCount, inTable: !!editor?.isActive("table"), spell, setSpell, setFind: () => setPane("find") });
  const hfCss = (l = ex.look) => `@page{margin:${MARGINS[margin]}mm;${(["header", "footer"] as const).map((k) => l[k].map((t, i) => (t ? `@${k === "header" ? "top" : "bottom"}-${["left", "center", "right"][i]}{content:${marginContent(t)};font:9pt Calibri,Arial,sans-serif;color:#555}` : "")).join("")).join("")}}`;
  const printCss = () => `${lookCss(ex.look, "body")}body{background:${ex.look.pageColour};-webkit-print-color-adjust:exact;print-color-adjust:exact}${ex.look.watermark ? `body::before{content:"${ex.look.watermark.replace(/["\\]/g, "")}";position:fixed;top:40%;left:0;right:0;text-align:center;font:bold 110px Arial;color:rgba(120,120,120,.18);transform:rotate(-35deg);z-index:-1}` : ""}`;

  // ── The File screen ──
  const DOC_CSS = `font:12pt Calibri,Arial,"Noto Nastaliq Urdu",sans-serif;line-height:1.35;p,li,h1,h2,h3{unicode-bidi:plaintext}`;
  const PAGE_RULES = `.pp-doc p,.pp-doc li,.pp-doc h1,.pp-doc h2,.pp-doc h3{unicode-bidi:plaintext;margin:0 0 .5em}.pp-doc [dir=rtl]{line-height:2.2}.pp-doc table{border-collapse:collapse}.pp-doc td,.pp-doc th{border:1px solid #888;padding:4px 6px;vertical-align:top}.pp-doc img{max-width:100%}.pp-doc mark{background:#ff0}`;
  const docPages = () => {
    if (!editor) return [];
    const blocks = Array.from(new DOMParser().parseFromString(editor.getHTML(), "text/html").body.children).map((e) => e.outerHTML);
    if (!blocks.length || !text.trim() && !editor.getHTML().includes("<img")) return [];
    const css = `font:12pt Calibri,Arial,"Noto Nastaliq Urdu",sans-serif;line-height:1.35;`;
    const groups = paginateBlocks(blocks, pageW - pad * 2, pageH - pad * 2, `${css}`);
    const hfRow = (l: [string, string, string], n: number, top: boolean) => (l.some(Boolean) ? `<div style="position:absolute;${top ? "top" : "bottom"}:${Math.round(pad / 2.4)}px;left:${pad}px;right:${pad}px;display:flex;justify-content:space-between;font:9pt Calibri,Arial,sans-serif;color:#555"><span>${l[0]}</span><span>${l[1]}</span><span>${l[2]}</span></div>`.replace(/\{page\}/g, String(n)).replace(/\{pages\}/g, String(groups.length)).replace(/\{date\}/g, new Date().toLocaleDateString("en-GB")) : "");
    const wm = ex.look.watermark ? `<div style="position:absolute;top:40%;left:0;right:0;text-align:center;font:bold 110px Arial;color:rgba(120,120,120,.18);transform:rotate(-35deg)">${escapeHtml(ex.look.watermark)}</div>` : "";
    return groups.map((g, gi) => pageShell(`<style>${lookCss(ex.look, ".pp-doc")}</style>${wm}${hfRow(ex.look.header, gi + 1, true)}${hfRow(ex.look.footer, gi + 1, false)}<div class="pp-doc" style="${css}position:relative">${g.map((i) => blocks[i]).join("")}</div>`, pageW, pageH, pad, `position:relative;background:${ex.look.pageColour};`));
  };
  const backstage = bs ? (
    <BackstageView app="docs" accent="#2b579a" kind="document" name={`${name || "Document1"}.docx`} where={handle?.name ?? "Not saved yet"} start={bs}
      info={[["Words", String(words)], ["Paper", `${paper}, ${landscape ? "landscape" : "portrait"}`], ["Margins", margin]]}
      onClose={() => setBs("")} onNew={newDoc} onOpen={(g) => void openDoc(g)} onSave={() => void saveDoc(false)} onSaveAs={() => void saveDoc(true)}
      exports={[{ label: "Save as Word document", desc: "A .docx file you can open in Word", run: () => void saveDoc(true) }, { label: "Create PDF", desc: "Choose Save as PDF in the printer list", to: "print" }]}
      print={{ key: JSON.stringify([paper, landscape, margin, editor?.getHTML().length, text.length, ex.look]), pageW, pageH, css: PAGE_RULES, build: docPages, onPrint: () => void print(), empty: "This document is empty.", note: "The printer and number of copies are chosen in the next window.",
        options: [{ label: "Paper size", value: paper, options: Object.keys(PAPERS), set: setPaper }, { label: "Orientation", value: landscape ? "Landscape" : "Portrait", options: ["Portrait", "Landscape"], set: (v) => setLandscape(v === "Landscape") }, { label: "Margins", value: margin, options: Object.keys(MARGINS), set: setMargin }] }} />
  ) : null;

  if (!editor) return <p className="muted">Opening Mavin Docs…</p>;
  const inTable = on("table");
  const sel = editor.state.selection;
  const clip = (cmd: string) => { editor.view.focus(); document.execCommand(cmd); };

  const tabs: RibbonTab[] = [
    { id: "file", label: "File", content: (<>
      <Group label="Document"><RBtn big icon={FilePlus} label="New" shortcut="Ctrl+N" onClick={newDoc} /><RBtn big icon={FolderOpen} label="Open" shortcut="Ctrl+O" onClick={openDoc} /><RBtn big icon={Save} label="Save" shortcut="Ctrl+S" onClick={() => saveDoc(false)} /><RBtn big icon={SaveAll} label="Save as…" shortcut="F12" onClick={() => saveDoc(true)} /></Group>
      <Group label="Print"><RBtn big icon={Printer} label="Print / PDF" shortcut="Ctrl+P" onClick={print} /></Group>
      <Group label="Info"><RBtn big icon={Hash} label="Word count" shortcut="F7" onClick={wordCount} /></Group>
    </>) },
    { id: "home", label: "Home", content: (<>
      <Group label="Clipboard"><RBtn big icon={ClipboardPaste} label="Paste" shortcut="Ctrl+V" onClick={paste} /><Stack><RBtn icon={Scissors} label="Cut" shortcut="Ctrl+X" onClick={() => clip("cut")} /><RBtn icon={Copy} label="Copy" shortcut="Ctrl+C" onClick={() => clip("copy")} /></Stack></Group>
      <Group label="Font">
        <Stack>
          <Line><RSelect title="Font" value={(attrs.fontFamily ?? "").replace(/"/g, "")} width={140} onChange={(v) => (v ? c().setFontFamily(`"${v}"`).run() : c().unsetFontFamily().run())} options={[["", "Font"], ...fonts.map((f) => [f, f] as [string, string])]} />
            <RSelect title="Font size" value={String(attrs.fontSize ?? "").replace("pt", "")} width={64} onChange={(v) => (v ? c().setFontSize(`${v}pt`).run() : c().unsetFontSize().run())} options={[["", "Size"], ...SIZES.map((s) => [String(s), String(s)] as [string, string])]} />
            <RBtn icon={ZoomIn} title="Bigger text" shortcut="Ctrl+Shift+>" onClick={() => bump(1)} /><RBtn icon={ZoomOut} title="Smaller text" shortcut="Ctrl+Shift+<" onClick={() => bump(-1)} />
            <RBtn icon={Eraser} title="Clear formatting" onClick={() => c().unsetAllMarks().clearNodes().run()} /></Line>
          <Line><RBtn icon={Bold} title="Bold" shortcut="Ctrl+B" active={on("bold")} onClick={() => c().toggleBold().run()} /><RBtn icon={Italic} title="Italic" shortcut="Ctrl+I" active={on("italic")} onClick={() => c().toggleItalic().run()} /><RBtn icon={UnderIcon} title="Underline" shortcut="Ctrl+U" active={on("underline")} onClick={() => c().toggleUnderline().run()} />
            <RBtn icon={Strikethrough} title="Strikethrough" shortcut="Ctrl+Shift+S" active={on("strike")} onClick={() => c().toggleStrike().run()} /><RBtn icon={SubIcon} title="Subscript" shortcut="Ctrl+=" active={on("subscript")} onClick={() => c().toggleSubscript().run()} /><RBtn icon={SupIcon} title="Superscript" shortcut="Ctrl+Shift+=" active={on("superscript")} onClick={() => c().toggleSuperscript().run()} />
            <RColor icon={Highlighter} title="Highlight colour" value="#ffff00" onChange={(v) => c().toggleHighlight({ color: v }).run()} /><RColor icon={Palette} title="Font colour" value={attrs.color ?? "#000000"} onChange={(v) => c().setColor(v).run()} /></Line>
        </Stack>
      </Group>
      <Group label="Paragraph">
        <Stack>
          <Line><RBtn icon={List} title="Bullets" shortcut="Ctrl+Shift+L" active={on("bulletList")} onClick={() => c().toggleBulletList().run()} /><RBtn icon={ListOrdered} title="Numbering" active={on("orderedList")} onClick={() => c().toggleOrderedList().run()} />
            <RBtn icon={IndentDecrease} title="Decrease indent" onClick={() => c().liftListItem("listItem").run()} /><RBtn icon={IndentIncrease} title="Increase indent" onClick={() => c().sinkListItem("listItem").run()} />
            <RBtn icon={ArrowLeftToLine} title="Text direction: left to right" onClick={() => dirOf("ltr")} /><RBtn icon={ArrowRightToLine} title="Text direction: right to left" onClick={() => dirOf("rtl")} />
            <RSelect title="Line spacing" value="" width={80} onChange={(v) => (v ? c().setLineHeight(v).run() : c().unsetLineHeight().run())} options={[["", "Spacing"], "1", "1.15", "1.5", "2", "2.5"]} /></Line>
          <Line><RBtn icon={AlignLeft} title="Align left" shortcut="Ctrl+L" active={!!editor.isActive({ textAlign: "left" })} onClick={() => c().setTextAlign("left").run()} /><RBtn icon={AlignCenter} title="Centre" shortcut="Ctrl+E" active={!!editor.isActive({ textAlign: "center" })} onClick={() => c().setTextAlign("center").run()} /><RBtn icon={AlignRight} title="Align right" shortcut="Ctrl+R" active={!!editor.isActive({ textAlign: "right" })} onClick={() => c().setTextAlign("right").run()} /><RBtn icon={AlignJustify} title="Justify" shortcut="Ctrl+J" active={!!editor.isActive({ textAlign: "justify" })} onClick={() => c().setTextAlign("justify").run()} />
            <RBtn icon={Quote} title="Quote" active={on("blockquote")} onClick={() => c().toggleBlockquote().run()} /><RBtn icon={Pilcrow} title="Normal paragraph" onClick={() => c().setParagraph().run()} /></Line>
        </Stack>
      </Group>
      <Group label="Styles"><RBtn big icon={Type} label="Normal" active={style === "0"} shortcut="Ctrl+Shift+N" onClick={() => setStyle(0)} /><RBtn big icon={Heading1} label="Heading 1" active={style === "1"} shortcut="Ctrl+Alt+1" onClick={() => setStyle(1)} /><RBtn big icon={Heading2} label="Heading 2" active={style === "2"} shortcut="Ctrl+Alt+2" onClick={() => setStyle(2)} /><RBtn big icon={Heading3} label="Heading 3" active={style === "3"} shortcut="Ctrl+Alt+3" onClick={() => setStyle(3)} /></Group>
      <Group label="Editing"><Stack><RBtn icon={Search} label="Find" shortcut="Ctrl+F" onClick={() => setPane("find")} /><RBtn icon={Replace} label="Replace" shortcut="Ctrl+H" onClick={() => setPane("find")} /></Stack></Group>
    </>) },
    { id: "urdu", label: "Urdu / Voice", content: (<>
      <Group label="Roman to Urdu"><RBtn big icon={Languages} label={roman ? "Roman Urdu on" : "Roman Urdu"} active={roman} title="Type Roman letters; each word turns into Urdu when you press space" onClick={() => setRoman(!roman)} /></Group>
      <Group label="Speak to type"><RBtn big icon={Mic} label={listening ? "Listening… stop" : "Speak"} active={listening} onClick={toggleVoice} /><Stack><span>Language</span><RSelect title="Speaking language" value={voiceLang} onChange={setVoiceLang} options={[["ur-PK", "Urdu"], ["en-US", "English"], ["en-GB", "English (UK)"], ["en-IN", "English (India)"]]} /></Stack></Group>
      <Group label="Direction"><RBtn big icon={ArrowRightToLine} label="Right to left" onClick={() => dirOf("rtl")} /><RBtn big icon={ArrowLeftToLine} label="Left to right" onClick={() => dirOf("ltr")} /></Group>
    </>) },
  ];
  tabs.splice(2, 0, ex.tabs.insert, ex.tabs.design, ex.tabs.layout, ex.tabs.references, ex.tabs.mailings, ex.tabs.review, ex.tabs.view, ex.tabs.help);
  tabs.push(ex.tabs.tableDesign, ex.tabs.tableLayout);
  void sel;

  return (
    <div className="ofc docs" style={{ ["--ofc" as any]: "#2b579a" }}>
      <TitleBar app="Mavin Docs" accent="#2b579a" name={name} onName={setName} saved={saved}>
        <RBtn icon={Save} title="Save" shortcut="Ctrl+S" onClick={() => saveDoc(false)} /><RBtn icon={Undo2} title="Undo" shortcut="Ctrl+Z" onClick={() => c().undo().run()} /><RBtn icon={Redo2} title="Redo" shortcut="Ctrl+Y" onClick={() => c().redo().run()} />
      </TitleBar>
      {ex.mode !== "read" && <Ribbon tabs={tabs} active={tab} onActive={(id) => (id === "file" ? setBs("home") : setTab(id))} />}
      {backstage}
      <input ref={picture} style={{ display: "none" }} type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; const rd = new FileReader(); rd.onload = () => c().setImage({ src: String(rd.result) }).run(); rd.readAsDataURL(f); }} />
      {pane === "find" && (
        <div className="ofc-pane" role="search">
          <input aria-label="Find" placeholder="Find" value={find} autoFocus onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === "Enter" && findNext()} />
          <input aria-label="Replace with" placeholder="Replace with" value={replace} onChange={(e) => setReplace(e.target.value)} />
          <button onClick={findNext}>Find next</button><button onClick={replaceOne}>Replace</button><button onClick={replaceAll}>Replace all</button>
          <label className="check"><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} />Match case</label>
          <button className="ghost" onClick={() => setPane("")}>Close</button>
        </div>
      )}
      <div className={`doc-stage${ex.mode === "web" ? " web" : ""}${ex.mode === "read" ? " read" : ""}`}>
        {ex.sidePane}
        <div className="doc-col">
          {ex.mode === "read" && <div className="doc-readbar"><span>Read mode</span><button onClick={ex.exitRead}>Edit document</button></div>}
          {ex.ruler && <div className="doc-ruler" aria-hidden style={{ width: pageW, zoom: zoom / 100, backgroundImage: ex.tickBg }} />}
          <div className={`doc-page${ex.mode === "outline" ? " outline" : ""}${ex.gridOn ? " grid" : ""}`} style={{ width: pageW, minHeight: pageH, padding: pad, zoom: zoom / 100, ...ex.pageStyle }}>
            <style>{lookCss(ex.look, ".doc-body")}</style>
            {ex.look.watermark && <div className="doc-wm" aria-hidden>{ex.look.watermark}</div>}
            {ex.look.header.some(Boolean) && <div className="doc-hf top" style={{ left: pad, right: pad }}>{ex.look.header.map((t, i) => <span key={i}>{t.replace(/\{pages\}/g, "1").replace(/\{page\}/g, "1").replace(/\{date\}/g, new Date().toLocaleDateString("en-GB"))}</span>)}</div>}
            {ex.previewHtml !== null ? <div className="doc-body" dangerouslySetInnerHTML={{ __html: ex.previewHtml }} /> : <EditorContent editor={editor} />}
            {ex.look.footer.some(Boolean) && <div className="doc-hf bottom" style={{ left: pad, right: pad }}>{ex.look.footer.map((t, i) => <span key={i}>{t.replace(/\{pages\}/g, "1").replace(/\{page\}/g, "1").replace(/\{date\}/g, new Date().toLocaleDateString("en-GB"))}</span>)}</div>}
          </div>
        </div>
      </div>
      <div className="ofc-status">
        <span>{words} words</span><span>{paper} {landscape ? "landscape" : "portrait"}</span>{ex.pvLabel && <span>{ex.pvLabel}</span>}{ex.locked && <span>Read-only</span>}
        {roman && <span className="roman-preview" dir="rtl">{pending || "…"}</span>}
        {interim && <span className="muted">{interim}</span>}
        {message && <span role="alert">{message}</span>}
        <label style={{ marginLeft: "auto" }}>{zoom}% <input type="range" aria-label="Zoom" min={50} max={200} step={10} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} /></label>
      </div>
      {askNode}
      {ex.overlay}
    </div>
  );
}
