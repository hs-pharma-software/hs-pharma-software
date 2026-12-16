"use client";

import { transformExcelToFortune, transformFortuneToExcel } from "@corbe30/fortune-excel";
import { Workbook } from "@fortune-sheet/react";
import "@fortune-sheet/react/dist/index.css";
import { AlignCenter, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, ArrowDownAZ, ArrowUpAZ, BarChart3, Bold, ClipboardPaste, Columns3, Copy, Eraser, FilePlus, FolderOpen, Hash, Highlighter, Italic, MergeIcon, PanelTop, Palette, Percent, Plus, Printer, Redo2, Replace, Rows3, Save, SaveAll, Scissors, Search, Sigma, SplitSquareHorizontal, Strikethrough, Trash2, Type, Underline as UnderIcon, Undo2, WrapText, FileSpreadsheet, Calculator, Snowflake, Wrench, CalendarClock, DollarSign } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fontFaceCss, fontNames, loadFontLibrary } from "./fonts-client.ts";
import { pickFile, saveFile, whatsappFile } from "./files.ts";
import type { Picked } from "./files.ts";
import { BackstageView, pageShell, printPages } from "./office-backstage.tsx";
import type { FileType } from "./files.ts";
import { Group, Line, RBtn, RColor, Ribbon, RSelect, Stack, TitleBar, useAsk, useShortcuts } from "./office-ui.tsx";
import { sheetsTabs } from "./sheets-tabs.tsx";
import type { Area } from "./sheets-tabs.tsx";
import type { RibbonTab } from "./office-ui.tsx";
import { chartFrom, SheetChart } from "./sheet-chart.tsx";
import type { ChartData } from "./sheet-chart.tsx";

const blank = () => [{ name: "Sheet1", id: "1", status: 1, order: 0, row: 100, column: 26, celldata: [] as unknown[] }];
const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const escape = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const letter = (n: number) => { let s = ""; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const PAPERS: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210], A3: [297, 420], Letter: [216, 279], Legal: [216, 356] };
const MARGINS: Record<string, number> = { Narrow: 8, Normal: 15, Wide: 25 };
const SCALES: [string, string][] = [["fit", "Fit all columns on one page"], ["100", "No scaling (100%)"], ["75", "75%"], ["50", "50%"]];
const mmPx = (n: number) => Math.round((n / 25.4) * 96);
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];
const FORMATS: [string, string][] = [["General", "General"], ["#,##0", "Number"], ["#,##0.00", "Number (2 decimals)"], ["Rs #,##0.00", "Currency (Rs)"], ["0%", "Percent"], ["0.00%", "Percent (2 decimals)"], ["yyyy-mm-dd", "Date"], ["@", "Text"]];
const FUNCTIONS = ["SUM", "AVERAGE", "COUNT", "MAX", "MIN", "IF", "VLOOKUP", "SUMIF", "COUNTIF", "ROUND", "CONCATENATE", "LEN", "UPPER", "LOWER", "TODAY", "NOW", "AND", "OR"];
const XLSX: FileType[] = [{ description: "Excel workbook", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }];
const CSV: FileType[] = [{ description: "CSV (comma separated)", accept: { "text/csv": [".csv"] } }];

/** An Excel file's numbers arrive as text; make them numbers again so sums, sorting and saving behave. */
function numbersBack(sheets: any[]) {
  for (const sheet of sheets ?? []) {
    for (const entry of sheet.celldata ?? []) {
      const cell = entry?.v;
      if (cell && typeof cell.v === "string" && !cell.qp && cell.ct?.t !== "s" && cell.ct?.t !== "inlineStr" && cell.ct?.t !== "d" && NUMBER.test(cell.v)) {
        cell.m = cell.v; cell.v = Number(cell.v);
        cell.ct = { fa: cell.ct?.fa ?? "General", t: "n" };
      }
    }
  }
  return sheets;
}

/** Mavin Sheets: a spreadsheet laid out like Excel: tabs, a ribbon, the grid, sheet tabs and a status bar. */
export default function Sheets() {
  const ref = useRef<any>(null);
  const [key, setKey] = useState(0);
  const [sheets, setSheets] = useState<any[]>(blank());
  const [name, setName] = useState("Book1");
  const [handle, setHandle] = useState<any>(null);
  const [saved, setSaved] = useState("");
  const [tab, setTab] = useState("home");
  const [said, setSaid] = useState("");
  const [chart, setChart] = useState<ChartData | null>(null);
  const [fonts, setFonts] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [pane, setPane] = useState(false);
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [stats, setStats] = useState("");
  const [fn, setFn] = useState("SUM");
  const [ask, askNode] = useAsk();
  const [bs, setBs] = useState<"" | "home" | "open" | "print">("");
  const [paper, setPaper] = useState("A4"); const [landscape, setLandscape] = useState(false); const [margin, setMargin] = useState("Normal");
  const [headings, setHeadings] = useState(false); const [repeatRow, setRepeatRow] = useState(false); const [area, setArea] = useState<Area | null>(null);
  const [hf, setHf] = useState<{ header: [string, string, string]; footer: [string, string, string] }>({ header: ["", "", ""], footer: ["", "", ""] });
  const [locked, setLocked] = useState(false); const [formulaBar, setFormulaBar] = useState(true); const [recent, setRecent] = useState<string[]>([]);
  const [help, setHelp] = useState(false); const [picker, setPicker] = useState<{ title: string; items: { key: string; label: string; run: () => void }[] } | null>(null);
  const [scale, setScale] = useState("fit"); const [grid, setGrid] = useState(true); const [allSheets, setAllSheets] = useState(false);

  useEffect(() => { void loadFontLibrary().then((f) => setFonts(fontNames(f))); }, []);

  const sel = () => ref.current?.getSelection?.()?.[0] as { row: number[]; column: number[] } | undefined;
  const active = () => (ref.current?.getAllSheets?.() ?? []).find((s: any) => s.status === 1);
  const cellAt = (r: number, c: number) => active()?.data?.[r]?.[c];
  const fmt = (attr: string, value: any) => { const s = sel(); if (!s) return setSaid("Select cells first."); ref.current.setCellFormatByRange(attr, value, s); setSaved(""); };
  const toggle = (attr: string) => { const s = sel(); if (!s) return setSaid("Select cells first."); const now = cellAt(s.row[0], s.column[0])?.[attr]; fmt(attr, now ? 0 : 1); };
  const isOn = (attr: string) => { const s = sel(); return !!(s && cellAt(s.row[0], s.column[0])?.[attr]); };

  // ── File ──
  const newBook = () => { if (confirm("Start a new empty workbook? Unsaved work will be lost.")) { setSheets(blank()); setKey((k) => k + 1); setName("Book1"); setHandle(null); setSaved(""); } };
  const openBook = async (given?: Picked) => {
    const picked = given ?? await pickFile([...XLSX, ...CSV], ".xlsx,.csv");
    if (!picked) return;
    try {
      await transformExcelToFortune(picked.file, (d: any) => setSheets(numbersBack(typeof d === "function" ? d([]) : d)), setKey, ref);
      setName(picked.file.name.replace(/\.[^.]+$/, ""));
      setHandle(/\.xlsx$/i.test(picked.file.name) ? picked.handle ?? null : null);
      setSaved(""); setSaid("");
    } catch {
      setSaid("That file couldn't be opened. Choose an Excel (.xlsx) or CSV file.");
    }
  };
  const openRef = useRef<(g?: Picked) => Promise<void>>(async () => {});
  openRef.current = openBook;
  useEffect(() => { whatsappFile().then((p) => p && setTimeout(() => void openRef.current(p), 400)).catch((e) => alert(e.message)); }, []);
  const saveBook = async (as = false, type: "xlsx" | "csv" = "xlsx") => {
    try {
      const blob: Blob = await transformFortuneToExcel(ref, type as any, false);
      const result = await saveFile(blob, `${name || "Book1"}.${type}`, type === "csv" ? CSV : XLSX, type === "csv" ? undefined : handle, as || type === "csv");
      if (result) { if (type === "xlsx") { setHandle(result.handle ?? null); if (result.handle) setName(result.name.replace(/\.[^.]+$/, "")); } setSaved("Saved"); setSaid(""); }
    } catch {
      setSaid("The file couldn't be saved.");
    }
  };
  const [pw, ph] = PAPERS[paper] ?? PAPERS.A4, pageW = mmPx(landscape ? ph : pw), pageH = mmPx(landscape ? pw : ph), pad = mmPx(MARGINS[margin]);
  const sheetCss = ".pp-sheet{font:12px Calibri,Arial,'Noto Nastaliq Urdu',sans-serif}.pp-sheet table{border-collapse:collapse;table-layout:fixed}.pp-sheet td{padding:2px 5px;height:22px;box-sizing:border-box;overflow:hidden;white-space:nowrap}";
  /** Every printed page of the chosen sheets: rows go down the page, and columns that don't fit carry on to the next pages. */
  const sheetPages = () => {
    const list: any[] = allSheets ? ref.current?.getAllSheets?.() ?? [] : [active()].filter(Boolean);
    const out: string[] = [], innerW = pageW - pad * 2, innerH = pageH - pad * 2 - 18, rowH = 22;
    for (const sheet of list) {
      let rows: any[][] = sheet?.data ?? [];
      if (area && !allSheets) rows = rows.slice(0, area.r[1] + 1).map((row, r) => (r < area.r[0] ? [] : (row ?? []).map((cell, c) => (c >= area.c[0] && c <= area.c[1] ? cell : null))));
      let last = -1, wide = -1;
      rows.forEach((row, r) => row?.forEach((cell, c) => { if (cell && cell.v !== null && cell.v !== undefined && String(cell.m ?? cell.v) !== "") { last = Math.max(last, r); wide = Math.max(wide, c); } }));
      if (last < 0) continue;
      const widths = Array.from({ length: wide + 1 }, (_, c) => { let n = 3; for (let r = 0; r <= last; r++) { const cell = rows[r]?.[c]; if (cell) n = Math.max(n, String(cell.m ?? cell.v ?? "").length); } return Math.max(48, Math.min(280, n * 7 + 14)); });
      const total = widths.reduce((a, b) => a + b, 0), k = scale === "fit" ? Math.min(1, innerW / total) : Number(scale) / 100;
      const cols: number[][] = []; let cur: number[] = [], used = 0;
      widths.forEach((w, c) => { if (cur.length && (used + w) * k > innerW) { cols.push(cur); cur = []; used = 0; } cur.push(c); used += w; });
      if (cur.length) cols.push(cur);
      const first = area && !allSheets ? area.r[0] : 0;
      const perPage = Math.max(1, Math.floor(innerH / (rowH * k)));
      for (let r0 = first; r0 <= last; r0 += perPage) for (const cg of cols) {
        const slice = rows.slice(r0, Math.min(last + 1, r0 + perPage));
        if (repeatRow && r0 > first) slice.unshift(rows[first] ?? []);
        const body = slice.map((row) => `<tr>${cg.map((c) => { const cell = row?.[c]; return `<td dir="auto" style="width:${widths[c]}px;${grid ? "border:1px solid #999;" : ""}${cell?.bl ? "font-weight:bold;" : ""}${cell?.it ? "font-style:italic;" : ""}${cell?.fc ? `color:${cell.fc};` : ""}${cell?.bg ? `background:${cell.bg};` : ""}${cell?.ht === 0 ? "text-align:center;" : cell?.ht === 2 ? "text-align:right;" : typeof cell?.v === "number" ? "text-align:right;" : ""}">${escape(String(cell?.m ?? cell?.v ?? ""))}</td>`; }).join("")}</tr>`).join("");
        const head = headings ? `<tr>${cg.map((c) => `<td style="width:${widths[c]}px;background:#eee;text-align:center;font-weight:bold;border:1px solid #999">${letter(c)}</td>`).join("")}</tr>` : "";
        out.push(pageShell(`<div class="pp-sheet" style="zoom:${k}"><table style="width:${cg.reduce((a, c) => a + widths[c], 0)}px">${head}${body}</table></div>`, pageW, pageH, pad, "position:relative;"));
      }
    }
    const has = hf.header.some(Boolean) || hf.footer.some(Boolean);
    if (!has) return out;
    const fill = (t: string, n: number) => escape(t.replace(/\{page\}/g, String(n)).replace(/\{pages\}/g, String(out.length)).replace(/\{date\}/g, new Date().toLocaleDateString()));
    const bar = (cells: string[], n: number, at: string) => `<div style="position:absolute;left:${pad}px;right:${pad}px;${at};display:flex;justify-content:space-between;font:10px Calibri,Arial,sans-serif;color:#444"><span>${fill(cells[0], n)}</span><span>${fill(cells[1], n)}</span><span>${fill(cells[2], n)}</span></div>`;
    return out.map((p, i) => p.replace(/<\/div>$/, `${bar(hf.header, i + 1, "top:" + Math.round(pad / 3) + "px")}${bar(hf.footer, i + 1, "bottom:" + Math.round(pad / 3) + "px")}</div>`));
  };
  const print = async () => { const pages = sheetPages(); if (!pages.length) return setSaid("There is nothing on this sheet to print."); await printPages(pages, pageW, pageH, name, sheetCss, await fontFaceCss()); };
  const backstage = bs ? (
    <BackstageView app="sheets" accent="#217346" kind="workbook" name={`${name || "Book1"}.xlsx`} where={handle?.name ?? "Not saved yet"} start={bs}
      info={[["Sheets", String((ref.current?.getAllSheets?.() ?? sheets).length)], ["Paper", `${paper}, ${landscape ? "landscape" : "portrait"}`]]}
      onClose={() => setBs("")} onNew={newBook} onOpen={(g) => void openBook(g)} onSave={() => void saveBook(false)} onSaveAs={() => void saveBook(true)}
      exports={[{ label: "Save as Excel workbook", desc: "An .xlsx file you can open in Excel", run: () => void saveBook(true) }, { label: "Save as CSV", desc: "Plain comma-separated text, one sheet", run: () => void saveBook(true, "csv") }, { label: "Create PDF", desc: "Choose Save as PDF in the printer list", to: "print" }]}
      print={{ key: JSON.stringify([paper, landscape, margin, scale, grid, allSheets, headings, repeatRow, area, hf, JSON.stringify((ref.current?.getAllSheets?.() ?? []).map((x: any) => x.data)).length]), pageW, pageH, css: sheetCss, build: sheetPages, onPrint: () => void print(), empty: "There is nothing on this sheet to print.", note: "The printer and number of copies are chosen in the next window.",
        options: [{ label: "What to print", value: allSheets ? "all" : "active", options: [["active", "Print active sheet"], ["all", "Print entire workbook"]], set: (v) => setAllSheets(v === "all") }, { label: "Orientation", value: landscape ? "Landscape" : "Portrait", options: ["Portrait", "Landscape"], set: (v) => setLandscape(v === "Landscape") }, { label: "Paper size", value: paper, options: Object.keys(PAPERS), set: setPaper }, { label: "Margins", value: margin, options: Object.keys(MARGINS), set: setMargin }, { label: "Scaling", value: scale, options: SCALES, set: setScale }, { label: "Gridlines", value: grid ? "on" : "off", options: [["on", "Print gridlines"], ["off", "No gridlines"]], set: (v) => setGrid(v === "on") }] }} />
  ) : null;

  // ── Formulas, sorting, searching ──
  const autoSum = (func = "SUM") => {
    const s = sel(); if (!s) return setSaid("Select the numbers to add up first.");
    const [r1, r2] = s.row, [c1, c2] = s.column;
    for (let c = c1; c <= c2; c++) ref.current.setCellValue(r2 + 1, c, `=${func}(${letter(c)}${r1 + 1}:${letter(c)}${r2 + 1})`);
  };
  const useFn = async (name: string) => { const s = sel(); if (!s) return setSaid("Select a cell first."); const v = await ask(`Insert ${name}`, [{ name: "args", label: "Arguments, for example A1:A10", value: "" }]); if (v) { ref.current.setCellValue(s.row[0], s.column[0], `=${name}(${v.args})`); setRecent((r) => [name, ...r.filter((n) => n !== name)].slice(0, 8)); } };
  const insertFn = async () => { const s = sel(); if (!s) return setSaid("Select a cell first."); const v = await ask(`Insert ${fn}`, [{ name: "args", label: "Arguments, for example A1:A10", value: "" }]); if (v) ref.current.setCellValue(s.row[0], s.column[0], `=${fn}(${v.args})`); };
  const sort = (desc: boolean) => {
    const s = sel(); if (!s) return setSaid("Select the cells to sort first.");
    const cells: any[][] = ref.current.getCellsByRange(s);
    const key = (r: any[]) => r[0]?.v ?? "";
    const rows = [...cells].sort((a, b) => { const x = key(a), y = key(b); const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }); return desc ? -cmp : cmp; });
    ref.current.setCellValuesByRange(rows.map((r) => r.map((c) => c?.f ?? c?.v ?? "")), { row: s.row, column: s.column });
  };
  const hits = () => {
    const out: { r: number; c: number }[] = [];
    const needle = find.toLowerCase();
    if (!needle) return out;
    (active()?.data ?? []).forEach((row: any[], r: number) => row?.forEach((cell, c) => { if (cell && String(cell.m ?? cell.v ?? "").toLowerCase().includes(needle)) out.push({ r, c }); }));
    return out;
  };
  const findNext = () => {
    const all = hits(); if (!all.length) return setSaid("Nothing found.");
    const s = sel(); const at = s ? s.row[0] * 100000 + s.column[0] : -1;
    const hit = all.find((h) => h.r * 100000 + h.c > at) ?? all[0];
    ref.current.setSelection({ row: [hit.r, hit.r], column: [hit.c, hit.c] }); setSaid(`${all.length} found`);
  };
  const replaceAll = () => {
    const all = hits(); if (!all.length) return setSaid("Nothing found.");
    const re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    for (const h of all) ref.current.setCellValue(h.r, h.c, String(cellAt(h.r, h.c)?.m ?? cellAt(h.r, h.c)?.v).replace(re, replace));
    setSaid(`${all.length} replaced`);
  };
  const makeChart = () => {
    const s = sel(); const sheet = active();
    if (!s || !sheet) return setSaid("Select the cells to chart first, including their headings.");
    const rows = (sheet.data ?? []).slice(s.row[0], s.row[1] + 1).map((r: any[]) => (r ?? []).slice(s.column[0], s.column[1] + 1));
    const data = chartFrom(rows);
    if (!data) return setSaid("Select cells that have numbers to chart.");
    setSaid(""); setChart(data);
  };
  const insert = (type: "row" | "column", dir: "lefttop" | "rightbottom") => { const s = sel(); if (!s) return; const i = type === "row" ? (dir === "lefttop" ? s.row[0] : s.row[1]) : dir === "lefttop" ? s.column[0] : s.column[1]; ref.current.insertRowOrColumn(type, i, 1, dir); };
  const remove = (type: "row" | "column") => { const s = sel(); if (s) ref.current.deleteRowOrColumn(type, ...(type === "row" ? s.row : s.column) as [number, number]); };
  const freeze = (type: "row" | "column" | "both") => { const s = sel(); if (s) ref.current.freeze(type, { row: s.row[0], column: s.column[0] }); };
  const currentFont = () => { const s = sel(); const f = s ? cellAt(s.row[0], s.column[0])?.ff : ""; return typeof f === "string" ? f : ""; };

  useShortcuts({
    "ctrl+s": () => void saveBook(false), "f12": () => void saveBook(true), "ctrl+o": () => setBs("open"), "ctrl+p": () => setBs("print"), "ctrl+n": newBook,
    "ctrl+b": () => toggle("bl"), "ctrl+i": () => toggle("it"), "ctrl+u": () => toggle("un"), "ctrl+5": () => toggle("cl"),
    "ctrl+f": () => setPane(true), "ctrl+h": () => setPane(true), "alt+=": () => autoSum("SUM"), "ctrl+;": () => { const s = sel(); if (s) ref.current.setCellValue(s.row[0], s.column[0], new Date().toISOString().slice(0, 10)); },
    "ctrl+shift+4": () => fmt("ct", { fa: "Rs #,##0.00", t: "n" }), "ctrl+shift+5": () => fmt("ct", { fa: "0%", t: "n" }), "ctrl+shift+1": () => fmt("ct", { fa: "#,##0.00", t: "n" }), "ctrl+shift+~": () => fmt("ct", { fa: "General", t: "g" }),
    "ctrl+e": () => fmt("ht", 0), "ctrl+l": () => fmt("ht", 1), "ctrl+r": () => fmt("ht", 2),
  });

  const x = sheetsTabs({ ref, sel, active, ask, say: setSaid, fmt, autoSum, sort, freeze, insert, remove, makeChart, more, setMore, setPane, paper, setPaper, papers: Object.keys(PAPERS), landscape, setLandscape, margin, setMargin, margins: Object.keys(MARGINS), scale, setScale, scales: SCALES, grid, setGrid, headings, setHeadings, repeatRow, setRepeatRow, area, setArea, hf, setHf, locked, setLocked, formulaBar, setFormulaBar, recent, useFn, setBs, setHelp, setPicker });
  const tabs: RibbonTab[] = [
    { id: "file", label: "File", content: (<>
      <Group label="Workbook"><RBtn big icon={FilePlus} label="New" shortcut="Ctrl+N" onClick={newBook} /><RBtn big icon={FolderOpen} label="Open" shortcut="Ctrl+O" onClick={openBook} /><RBtn big icon={Save} label="Save" shortcut="Ctrl+S" onClick={() => saveBook(false)} /><RBtn big icon={SaveAll} label="Save as…" shortcut="F12" onClick={() => saveBook(true)} /></Group>
      <Group label="Export"><RBtn big icon={FileSpreadsheet} label="Save as CSV" onClick={() => saveBook(true, "csv")} /><RBtn big icon={Printer} label="Print" shortcut="Ctrl+P" onClick={print} /></Group>
    </>) },
    { id: "home", label: "Home", content: (<>
      <Group label="Clipboard"><RBtn big icon={ClipboardPaste} label="Paste" shortcut="Ctrl+V" onClick={() => setSaid("Press Ctrl+V to paste.")} /><Stack><RBtn icon={Scissors} label="Cut" shortcut="Ctrl+X" onClick={() => setSaid("Press Ctrl+X to cut.")} /><RBtn icon={Copy} label="Copy" shortcut="Ctrl+C" onClick={() => setSaid("Press Ctrl+C to copy.")} /></Stack></Group>
      <Group label="Font"><Stack>
        <Line><RSelect title="Font" value={currentFont()} width={140} onChange={(v) => v && fmt("ff", v)} options={[["", "Font"], ...fonts.map((f) => [f, f] as [string, string])]} />
          <RSelect title="Font size" value="" width={64} onChange={(v) => v && fmt("fs", Number(v))} options={[["", "Size"], ...SIZES.map((s) => [String(s), String(s)] as [string, string])]} /></Line>
        <Line><RBtn icon={Bold} title="Bold" shortcut="Ctrl+B" active={isOn("bl")} onClick={() => toggle("bl")} /><RBtn icon={Italic} title="Italic" shortcut="Ctrl+I" active={isOn("it")} onClick={() => toggle("it")} /><RBtn icon={UnderIcon} title="Underline" shortcut="Ctrl+U" active={isOn("un")} onClick={() => toggle("un")} /><RBtn icon={Strikethrough} title="Strikethrough" shortcut="Ctrl+5" active={isOn("cl")} onClick={() => toggle("cl")} />
          <RColor icon={Highlighter} title="Fill colour" value="#ffff00" onChange={(v) => fmt("bg", v)} /><RColor icon={Palette} title="Font colour" value="#000000" onChange={(v) => fmt("fc", v)} /></Line>
      </Stack></Group>
      <Group label="Alignment"><Stack>
        <Line><RBtn icon={AlignVerticalJustifyStart} title="Top" onClick={() => fmt("vt", 1)} /><RBtn icon={AlignVerticalJustifyCenter} title="Middle" onClick={() => fmt("vt", 0)} /><RBtn icon={AlignVerticalJustifyEnd} title="Bottom" onClick={() => fmt("vt", 2)} /><RBtn icon={WrapText} title="Wrap text" onClick={() => fmt("tb", "2")} /></Line>
        <Line><RBtn icon={AlignLeft} title="Align left" shortcut="Ctrl+L" onClick={() => fmt("ht", 1)} /><RBtn icon={AlignCenter} title="Centre" shortcut="Ctrl+E" onClick={() => fmt("ht", 0)} /><RBtn icon={AlignRight} title="Align right" shortcut="Ctrl+R" onClick={() => fmt("ht", 2)} />
          <RBtn icon={MergeIcon} title="Merge and centre" onClick={() => { const s = sel(); if (s) ref.current.mergeCells([s], "merge-all"); }} /><RBtn icon={SplitSquareHorizontal} title="Unmerge cells" onClick={() => { const s = sel(); if (s) ref.current.cancelMerge([s]); }} /></Line>
      </Stack></Group>
      <Group label="Number"><Stack>
        <Line><RSelect title="Number format" value="" width={150} onChange={(v) => v && fmt("ct", { fa: v, t: v === "@" ? "s" : v === "General" ? "g" : "n" })} options={[["", "Number format"], ...FORMATS]} /></Line>
        <Line><RBtn icon={DollarSign} title="Currency" shortcut="Ctrl+Shift+4" onClick={() => fmt("ct", { fa: "Rs #,##0.00", t: "n" })} /><RBtn icon={Percent} title="Percent" shortcut="Ctrl+Shift+5" onClick={() => fmt("ct", { fa: "0%", t: "n" })} /><RBtn icon={Hash} title="Comma style" shortcut="Ctrl+Shift+1" onClick={() => fmt("ct", { fa: "#,##0.00", t: "n" })} /></Line>
      </Stack></Group>
      <Group label="Cells"><RBtn big icon={Eraser} label="Clear" onClick={() => { const s = sel(); if (s) ref.current.setCellValuesByRange(Array.from({ length: s.row[1] - s.row[0] + 1 }, () => Array(s.column[1] - s.column[0] + 1).fill("")), s); }} /></Group>
      <Group label="Editing"><RBtn big icon={Sigma} label="AutoSum" shortcut="Alt+=" onClick={() => autoSum("SUM")} /><Stack><RBtn icon={ArrowDownAZ} label="Sort A→Z" onClick={() => sort(false)} /><RBtn icon={ArrowUpAZ} label="Sort Z→A" onClick={() => sort(true)} /><RBtn icon={Search} label="Find" shortcut="Ctrl+F" onClick={() => setPane(true)} /></Stack></Group>
    </>) },
    x.insert, x.pagelayout, x.formulas, x.data, x.review, x.view, x.help,
  ];

  return (
    <div className="ofc sheets" style={{ ["--ofc" as any]: "#217346" }}>
      <TitleBar app="Mavin Sheets" accent="#217346" name={name} onName={setName} saved={saved}>
        <RBtn icon={Save} title="Save" shortcut="Ctrl+S" onClick={() => saveBook(false)} /><RBtn icon={Undo2} title="Undo" shortcut="Ctrl+Z" onClick={() => ref.current?.handleUndo()} /><RBtn icon={Redo2} title="Redo" shortcut="Ctrl+Y" onClick={() => ref.current?.handleRedo()} />
      </TitleBar>
      <Ribbon tabs={tabs} active={tab} onActive={(id) => (id === "file" ? setBs("home") : setTab(id))} />
      {backstage}
      {pane && (
        <div className="ofc-pane" role="search">
          <input aria-label="Find" placeholder="Find" value={find} autoFocus onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === "Enter" && findNext()} />
          <input aria-label="Replace with" placeholder="Replace with" value={replace} onChange={(e) => setReplace(e.target.value)} />
          <button onClick={findNext}>Find next</button><button onClick={replaceAll}>Replace all</button><button className="ghost" onClick={() => setPane(false)}>Close</button>
        </div>
      )}
      {chart && <SheetChart data={chart} onClose={() => setChart(null)} />}
      <div className="ofc-body office-sheet" onMouseUp={() => {
        const s = sel(); if (!s) return setStats("");
        const vals = (ref.current.getCellsByRange(s) as any[][]).flat().map((c) => c?.v).filter((v) => typeof v === "number") as number[];
        setStats(vals.length ? `Average: ${Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100}   Count: ${vals.length}   Sum: ${Math.round(vals.reduce((a, b) => a + b, 0) * 100) / 100}` : "");
      }}>
        <Workbook key={key} data={sheets} ref={ref} showFormulaBar={formulaBar} showToolbar={more} showSheetTabs allowEdit={!locked} onChange={(d: any[]) => setSheets(d)} />
      </div>
      <div className="ofc-status"><span>Ready</span>{said && <span role="alert">{said}</span>}<span style={{ marginLeft: "auto" }}>{stats}</span></div>
      {picker && (
        <div className="ofc-modal" role="dialog" aria-label={picker.title} onClick={(e) => { if (e.target === e.currentTarget) setPicker(null); }}>
          <div className="card" style={{ width: "min(40rem, 94vw)" }}><h3>{picker.title}</h3><div className="pk-grid sym">{picker.items.map((i) => <button key={i.key} type="button" className="pk-item" onClick={() => i.run()}>{i.label}</button>)}</div><div className="row"><button className="ghost" onClick={() => setPicker(null)}>Close</button></div></div>
        </div>
      )}
      {help && (
        <div className="ofc-modal" role="dialog" aria-label="Help" onClick={(e) => { if (e.target === e.currentTarget) setHelp(false); }}>
          <div className="card"><h3>Mavin Sheets help</h3><ul className="help-keys">{[["Ctrl+S", "Save"], ["F12", "Save as"], ["Ctrl+O", "Open"], ["Ctrl+P", "Print and preview"], ["Ctrl+Z / Ctrl+Y", "Undo / Redo"], ["Ctrl+B / I / U", "Bold, italic, underline"], ["Ctrl+F / Ctrl+H", "Find / Replace"], ["Alt+=", "AutoSum"], ["Ctrl+;", "Today's date"], ["Ctrl+Shift+4 / 5 / 1", "Currency / percent / comma"]].map(([k, v]) => <li key={k}><kbd>{k}</kbd> {v}</li>)}</ul><div className="row"><button onClick={() => setHelp(false)}>Close</button></div></div>
        </div>
      )}
      {askNode}
    </div>
  );
}
