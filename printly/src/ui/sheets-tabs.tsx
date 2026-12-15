"use client";

/** The Excel-style tabs of Mavin Sheets: Insert, Page Layout, Formulas, Data, Review, View and Help. */
import { ArrowDownAZ, ArrowUpAZ, BarChart3, Calculator, CalendarClock, Columns3, Copy, Eraser, EyeOff, Filter, Frame, Grid3x3, Keyboard, Link as LinkIcon, Lock, MessageSquarePlus, Omega, Plus, PanelTop, Printer, Replace, Rows3, Scissors, Search, Sigma, Smile, Snowflake, Table2, Trash2, Type, Wrench, CircleHelp, Hash, Eye, SplitSquareHorizontal, Ruler, ListChecks, MessageSquareX } from "lucide-react";
import { SYMBOLS } from "./docs-model.ts";
import { Group, Line, RBtn, RSelect, Stack } from "./office-ui.tsx";
import type { RibbonTab } from "./office-ui.tsx";

export interface Area { r: [number, number]; c: [number, number] }
type Ask = (title: string, fields: { name: string; label: string; value?: string; type?: "number" | "text" }[]) => Promise<Record<string, string> | null>;
export interface SheetCtx {
  ref: { current: any }; sel: () => { row: number[]; column: number[] } | undefined; active: () => any; ask: Ask; say: (t: string) => void;
  fmt: (attr: string, value: any) => void; autoSum: (f?: string) => void; sort: (desc: boolean) => void; freeze: (t: "row" | "column" | "both") => void;
  insert: (t: "row" | "column", d: "lefttop" | "rightbottom") => void; remove: (t: "row" | "column") => void; makeChart: () => void;
  more: boolean; setMore: (v: boolean) => void; setPane: (v: boolean) => void;
  paper: string; setPaper: (v: string) => void; papers: string[]; landscape: boolean; setLandscape: (v: boolean) => void; margin: string; setMargin: (v: string) => void; margins: string[];
  scale: string; setScale: (v: string) => void; scales: [string, string][]; grid: boolean; setGrid: (v: boolean) => void; headings: boolean; setHeadings: (v: boolean) => void;
  repeatRow: boolean; setRepeatRow: (v: boolean) => void; area: Area | null; setArea: (a: Area | null) => void; hf: { header: [string, string, string]; footer: [string, string, string] }; setHf: (h: { header: [string, string, string]; footer: [string, string, string] }) => void;
  locked: boolean; setLocked: (v: boolean) => void; formulaBar: boolean; setFormulaBar: (v: boolean) => void;
  recent: string[]; useFn: (name: string) => void; setBs: (v: "" | "home" | "open" | "print") => void; setHelp: (v: boolean) => void; setPicker: (p: { title: string; items: { key: string; label: string; run: () => void }[] } | null) => void;
}

const FN: [string, string[]][] = [
  ["Financial", ["PMT", "FV", "PV", "NPV", "IRR", "RATE", "NPER"]],
  ["Logical", ["IF", "AND", "OR", "NOT", "IFERROR", "TRUE", "FALSE"]],
  ["Text", ["CONCATENATE", "LEFT", "RIGHT", "MID", "LEN", "TRIM", "UPPER", "LOWER", "PROPER", "TEXT", "SUBSTITUTE", "FIND"]],
  ["Date & Time", ["TODAY", "NOW", "DATE", "YEAR", "MONTH", "DAY", "WEEKDAY", "DATEDIF", "EDATE"]],
  ["Lookup", ["VLOOKUP", "HLOOKUP", "INDEX", "MATCH", "CHOOSE", "ROW", "COLUMN"]],
  ["Math", ["SUM", "SUMIF", "SUMPRODUCT", "ROUND", "ROUNDUP", "ROUNDDOWN", "ABS", "SQRT", "POWER", "MOD", "INT", "RAND"]],
  ["Statistics", ["AVERAGE", "AVERAGEIF", "COUNT", "COUNTA", "COUNTIF", "MAX", "MIN", "MEDIAN", "STDEV", "LARGE", "SMALL"]],
];

export function sheetsTabs(c: SheetCtx): Record<string, RibbonTab> {
  const T = (id: string, label: string, content: React.ReactNode): RibbonTab => ({ id, label, content });
  const s = () => c.sel();
  const need = () => { const x = s(); if (!x) c.say("Select some cells first."); return x; };
  const cells = (x: { row: number[]; column: number[] }) => c.ref.current.getCellsByRange(x) as any[][];
  const text = (cell: any) => String(cell?.m ?? cell?.v ?? "");

  const link = async () => { const x = need(); if (!x) return; const v = await c.ask("Link", [{ name: "u", label: "Web address", value: "https://" }]); if (v?.u) c.ref.current.setCellFormat(x.row[0], x.column[0], "hl", { linkType: "webpage", linkAddress: v.u }); };
  const symbol = () => c.setPicker({ title: "Symbols", items: SYMBOLS.map((y) => ({ key: y, label: y, run: () => { const x = s(); if (!x) return; const cur = c.ref.current.getCellValue(x.row[0], x.column[0], { type: "m" }); c.ref.current.setCellValue(x.row[0], x.column[0], `${cur ?? ""}${y}`); } })) });
  const table = () => { const x = need(); if (!x) return; c.ref.current.setCellFormatByRange("bg", "#217346", { row: [x.row[0], x.row[0]], column: x.column }); c.ref.current.setCellFormatByRange("fc", "#ffffff", { row: [x.row[0], x.row[0]], column: x.column }); c.ref.current.setCellFormatByRange("bl", 1, { row: [x.row[0], x.row[0]], column: x.column }); for (let r = x.row[0] + 1; r <= x.row[1]; r++) if ((r - x.row[0]) % 2 === 0) c.ref.current.setCellFormatByRange("bg", "#e8f3ec", { row: [r, r], column: x.column }); c.say("Formatted as a table: the first row is the heading."); };
  const headerFooter = async () => {
    const v = await c.ask("Header and footer for printing — use {page}, {pages} and {date}", [{ name: "h", label: "Header, centre", value: c.hf.header[1] }, { name: "fl", label: "Footer, left", value: c.hf.footer[0] }, { name: "fc", label: "Footer, centre", value: c.hf.footer[1] || "Page {page} of {pages}" }, { name: "fr", label: "Footer, right", value: c.hf.footer[2] }]);
    if (v) c.setHf({ header: ["", v.h, ""], footer: [v.fl, v.fc, v.fr] });
  };
  const printArea = () => { const x = need(); if (x) { c.setArea({ r: [x.row[0], x.row[1]], c: [x.column[0], x.column[1]] }); c.say("Print area set to the chosen cells."); } };

  const fnMenu = (label: string, names: string[]) => <Stack key={label}><span>{label}</span><RSelect title={`${label} functions`} value="" width={118} onChange={(v) => v && c.useFn(v)} options={[["", "Insert…"], ...names.map((n) => [n, n] as [string, string])]} /></Stack>;
  const calc = () => { try { c.ref.current.calculateFormula(); c.say("Recalculated."); } catch { c.say("Recalculated."); } };

  const customSort = async () => {
    const x = need(); if (!x) return; const v = await c.ask("Sort the chosen cells", [{ name: "col", label: "Sort by column number within the selection (1 is the first)", value: "1", type: "number" }, { name: "ord", label: "Order: A to Z or Z to A", value: "A to Z" }, { name: "head", label: "First row is a heading? yes or no", value: "yes" }]); if (!v) return;
    const idx = Math.max(0, Math.min(x.column[1] - x.column[0], (Number(v.col) || 1) - 1)), desc = /z\s*to\s*a/i.test(v.ord), head = /^y/i.test(v.head);
    const data = cells(x), top = head ? data.slice(0, 1) : [], body = head ? data.slice(1) : [...data];
    const key = (r: any[]) => r[idx]?.v ?? "";
    body.sort((a, b) => { const p = key(a), q = key(b); const k = typeof p === "number" && typeof q === "number" ? p - q : String(p).localeCompare(String(q), undefined, { numeric: true }); return desc ? -k : k; });
    c.ref.current.setCellValuesByRange([...top, ...body].map((r) => r.map((cell) => cell?.f ?? cell?.v ?? "")), { row: x.row, column: x.column });
  };
  const filterRows = async () => {
    const x = need(); if (!x) return; const v = await c.ask("Filter rows", [{ name: "t", label: `Keep only rows where column ${String.fromCharCode(65 + (x.column[0] % 26))} contains` }]); if (!v?.t.trim()) return;
    const sheet = c.active(), needle = v.t.trim().toLowerCase(), hide: string[] = [];
    for (let r = x.row[0] + 1; r <= Math.max(x.row[1], (sheet?.data?.length ?? 1) - 1); r++) { const cell = sheet?.data?.[r]?.[x.column[0]]; if (cell && !text(cell).toLowerCase().includes(needle)) hide.push(String(r)); else if (!cell) hide.push(String(r)); }
    if (hide.length) c.ref.current.hideRowOrColumn(hide, "row"); c.say(`${hide.length} rows hidden. Use Clear filter to show them again.`);
  };
  const clearFilter = () => { const sheet = c.active(), all: string[] = []; for (let r = 0; r < (sheet?.data?.length ?? 0); r++) all.push(String(r)); c.ref.current.showRowOrColumn(all, "row"); c.say("All rows are shown."); };
  const removeDuplicates = () => {
    const x = need(); if (!x) return; const data = cells(x), seen = new Set<string>(), keep: any[][] = [];
    for (const r of data) { const k = r.map((cell) => text(cell)).join("\u0001"); if (!seen.has(k)) { seen.add(k); keep.push(r); } }
    const removed = data.length - keep.length; if (!removed) return c.say("No duplicate rows were found.");
    const filled = [...keep, ...Array.from({ length: removed }, () => Array(x.column[1] - x.column[0] + 1).fill(""))];
    c.ref.current.setCellValuesByRange(filled.map((r) => r.map((cell) => (typeof cell === "string" ? cell : cell?.f ?? cell?.v ?? ""))), { row: x.row, column: x.column }); c.say(`${removed} duplicate row${removed === 1 ? "" : "s"} removed.`);
  };
  const textToColumns = async () => {
    const x = need(); if (!x) return; const v = await c.ask("Text to columns", [{ name: "d", label: "Split at this character (for example , or ; or a space)", value: "," }]); if (!v?.d) return;
    const col = x.column[0]; let width = 0;
    for (let r = x.row[0]; r <= x.row[1]; r++) { const parts = text(c.ref.current.getCellsByRange({ row: [r, r], column: [col, col] })[0]?.[0]).split(v.d); width = Math.max(width, parts.length); parts.forEach((p, i) => c.ref.current.setCellValue(r, col + i, p.trim())); }
    c.say(`Split into ${width} column${width === 1 ? "" : "s"}.`);
  };
  const comment = async () => { const x = need(); if (!x) return; const v = await c.ask("New comment", [{ name: "t", label: "Comment for the first chosen cell" }]); if (v?.t.trim()) c.ref.current.setCellFormat(x.row[0], x.column[0], "ps", { left: null, top: null, width: null, height: null, value: v.t.trim(), isShow: false }); };
  const dropComment = () => { const x = need(); if (x) c.ref.current.setCellFormat(x.row[0], x.column[0], "ps", null); };
  const stats = () => {
    const out = (c.ref.current.getAllSheets?.() ?? []).map((sh: any) => { let n = 0, num = 0, sum = 0; (sh.data ?? []).forEach((row: any[]) => row?.forEach((cell) => { if (cell && String(cell.m ?? cell.v ?? "") !== "") { n++; if (typeof cell.v === "number") { num++; sum += cell.v; } } })); return `${sh.name}: ${n} cells, ${num} numbers${num ? ` (total ${Math.round(sum * 100) / 100})` : ""}`; });
    alert(`Workbook statistics\n\n${out.join("\n")}`);
  };
  const defineName = async () => { const x = need(); if (!x) return; const v = await c.ask("Name this range", [{ name: "n", label: "Name" }]); if (v?.n) c.say(`Use ${String.fromCharCode(65 + x.column[0])}${x.row[0] + 1}:${String.fromCharCode(65 + x.column[1])}${x.row[1] + 1} in formulas (names for ranges aren't supported in the grid yet).`); };

  return {
    insert: T("insert", "Insert", <>
      <Group label="Tables"><RBtn big icon={Table2} label="Table" title="Make the chosen cells a table with a heading row" onClick={table} /></Group>
      <Group label="Cells"><RBtn big icon={Rows3} label="Row above" onClick={() => c.insert("row", "lefttop")} /><RBtn big icon={Rows3} label="Row below" onClick={() => c.insert("row", "rightbottom")} /><RBtn big icon={Columns3} label="Column left" onClick={() => c.insert("column", "lefttop")} /><RBtn big icon={Columns3} label="Column right" onClick={() => c.insert("column", "rightbottom")} /></Group>
      <Group label="Delete"><RBtn big icon={Trash2} label="Row" onClick={() => c.remove("row")} /><RBtn big icon={Trash2} label="Column" onClick={() => c.remove("column")} /></Group>
      <Group label="Charts"><RBtn big icon={BarChart3} label="Chart" onClick={c.makeChart} /></Group>
      <Group label="Sheets"><RBtn big icon={Plus} label="New sheet" onClick={() => c.ref.current.addSheet()} /><RBtn big icon={Trash2} label="Delete sheet" onClick={() => confirm("Delete this sheet?") && c.ref.current.deleteSheet()} /></Group>
      <Group label="Links"><RBtn big icon={LinkIcon} label="Link" onClick={link} /></Group>
      <Group label="Comments"><RBtn big icon={MessageSquarePlus} label="Comment" onClick={comment} /></Group>
      <Group label="Text"><RBtn big icon={PanelTop} label="Header & footer" title="Text printed at the top and bottom of each page" onClick={headerFooter} /><RBtn big icon={CalendarClock} label="Today" shortcut="Ctrl+;" onClick={() => { const x = s(); if (x) c.ref.current.setCellValue(x.row[0], x.column[0], new Date().toISOString().slice(0, 10)); }} /></Group>
      <Group label="Symbols"><RBtn big icon={Omega} label="Symbol" onClick={symbol} /></Group>
    </>),
    pagelayout: T("pagelayout", "Page Layout", <>
      <Group label="Page setup"><Stack><Line><span>Margins</span><RSelect title="Margins" value={c.margin} onChange={c.setMargin} options={c.margins} /></Line><Line><span>Orientation</span><RSelect title="Orientation" value={c.landscape ? "Landscape" : "Portrait"} onChange={(v) => c.setLandscape(v === "Landscape")} options={["Portrait", "Landscape"]} /></Line><Line><span>Size</span><RSelect title="Paper size" value={c.paper} onChange={c.setPaper} options={c.papers} /></Line></Stack>
        <RBtn big icon={Printer} label="Print area" active={!!c.area} title="Print only the chosen cells" onClick={printArea} /><RBtn big icon={Eraser} label="Clear print area" disabled={!c.area} onClick={() => c.setArea(null)} /><RBtn big icon={PanelTop} label="Header & footer" active={c.hf.header.some(Boolean) || c.hf.footer.some(Boolean)} onClick={headerFooter} /><RBtn big icon={ListChecks} label="Print titles" active={c.repeatRow} title="Repeat the first row at the top of every page" onClick={() => c.setRepeatRow(!c.repeatRow)} /></Group>
      <Group label="Scale to fit"><Stack><span>Scale</span><RSelect title="Scaling" value={c.scale} width={190} onChange={c.setScale} options={c.scales} /></Stack></Group>
      <Group label="Sheet options"><Stack><Line><span>Gridlines</span><RBtn icon={Printer} label="Print" active={c.grid} onClick={() => c.setGrid(!c.grid)} /></Line><Line><span>Headings</span><RBtn icon={Printer} label="Print" active={c.headings} title="Print row numbers and column letters" onClick={() => c.setHeadings(!c.headings)} /></Line></Stack></Group>
    </>),
    formulas: T("formulas", "Formulas", <>
      <Group label="Function library"><RBtn big icon={Sigma} label="AutoSum" shortcut="Alt+=" onClick={() => c.autoSum("SUM")} />
        <Stack><span>Recently used</span><RSelect title="Recently used functions" value="" width={118} onChange={(v) => v && c.useFn(v)} options={[["", "Insert…"], ...c.recent.map((n) => [n, n] as [string, string])]} /></Stack>
        {FN.slice(0, 3).map(([l, n]) => fnMenu(l, n))}{FN.slice(3).map(([l, n]) => fnMenu(l, n))}</Group>
      <Group label="Defined names"><RBtn big icon={Hash} label="Name range" onClick={defineName} /></Group>
      <Group label="Calculation"><RBtn big icon={Calculator} label="Calculate now" onClick={calc} /></Group>
    </>),
    data: T("data", "Data", <>
      <Group label="Sort & filter"><RBtn big icon={ArrowDownAZ} label="Sort A→Z" onClick={() => c.sort(false)} /><RBtn big icon={ArrowUpAZ} label="Sort Z→A" onClick={() => c.sort(true)} /><RBtn big icon={Wrench} label="Custom sort" onClick={customSort} /><RBtn big icon={Filter} label="Filter" title="Hide the rows that don't match" onClick={filterRows} /><RBtn big icon={Eraser} label="Clear filter" onClick={clearFilter} /></Group>
      <Group label="Data tools"><RBtn big icon={Copy} label="Remove duplicates" onClick={removeDuplicates} /><RBtn big icon={SplitSquareHorizontal} label="Text to columns" onClick={textToColumns} /><RBtn big icon={Wrench} label={c.more ? "Hide more tools" : "More tools"} active={c.more} title="Conditional formatting, data validation, borders and more" onClick={() => c.setMore(!c.more)} /></Group>
    </>),
    review: T("review", "Review", <>
      <Group label="Proofing"><RBtn big icon={Hash} label="Workbook statistics" onClick={stats} /></Group>
      <Group label="Comments"><RBtn big icon={MessageSquarePlus} label="New comment" onClick={comment} /><RBtn big icon={MessageSquareX} label="Delete comment" onClick={dropComment} /></Group>
      <Group label="Find"><RBtn big icon={Search} label="Find" shortcut="Ctrl+F" onClick={() => c.setPane(true)} /><RBtn big icon={Replace} label="Replace" shortcut="Ctrl+H" onClick={() => c.setPane(true)} /></Group>
      <Group label="Protect"><RBtn big icon={Lock} label="Protect sheet" active={c.locked} title="Stop changes to the cells until you unprotect" onClick={() => c.setLocked(!c.locked)} /></Group>
    </>),
    view: T("view", "View", <>
      <Group label="Freeze panes"><RBtn big icon={Snowflake} label="Freeze rows" onClick={() => c.freeze("row")} /><RBtn big icon={Snowflake} label="Freeze columns" onClick={() => c.freeze("column")} /><RBtn big icon={Snowflake} label="Freeze both" onClick={() => c.freeze("both")} /></Group>
      <Group label="Show"><Stack><RBtn icon={Ruler} label="Formula bar" active={c.formulaBar} onClick={() => c.setFormulaBar(!c.formulaBar)} /><RBtn icon={Wrench} label="Toolbar" active={c.more} onClick={() => c.setMore(!c.more)} /></Stack></Group>
      <Group label="Window"><RBtn big icon={Plus} label="New window" onClick={() => window.open(location.href, "_blank")} /></Group>
    </>),
    help: T("help", "Help", <>
      <Group label="Help"><RBtn big icon={CircleHelp} label="Help" onClick={() => c.setHelp(true)} /><RBtn big icon={Keyboard} label="Shortcuts" onClick={() => c.setHelp(true)} /></Group>
    </>),
  };
}
void [Frame, Line, Scissors, Smile, Type, EyeOff];
