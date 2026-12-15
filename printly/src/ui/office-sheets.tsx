"use client";

import { transformExcelToFortune, transformFortuneToExcel } from "@corbe30/fortune-excel";
import { Workbook } from "@fortune-sheet/react";
import "@fortune-sheet/react/dist/index.css";
import { useRef, useState } from "react";

const blank = () => [{ name: "Sheet1", id: "1", status: 1, order: 0, row: 100, column: 26, celldata: [] as unknown[] }];

const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** An Excel file's numbers arrive as text; make them numbers again so sums, sorting and saving behave. */
function numbersBack(sheets: any[]) {
  for (const sheet of sheets ?? []) {
    for (const entry of sheet.celldata ?? []) {
      const cell = entry?.v;
      if (cell && typeof cell.v === "string" && !cell.qp && cell.ct?.t !== "s" && cell.ct?.t !== "inlineStr" && cell.ct?.t !== "d" && NUMBER.test(cell.v)) {
        cell.v = Number(cell.v);
        cell.ct = { fa: cell.ct?.fa ?? "General", t: "n" };
      }
    }
  }
  return sheets;
}

const escape = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

/** Mavin Sheets: a full spreadsheet in the browser. Opens and saves Excel (.xlsx) and CSV files, and prints. */
export default function Sheets() {
  const ref = useRef<any>(null);
  const [key, setKey] = useState(0);
  const [sheets, setSheets] = useState<any[]>(blank());
  const [name, setName] = useState("Untitled");
  const [said, setSaid] = useState("");
  const pick = useRef<HTMLInputElement>(null);

  const open = async (file: File | undefined) => {
    if (!file) return;
    try {
      await transformExcelToFortune(file, (d: any) => setSheets(numbersBack(typeof d === "function" ? d([]) : d)), setKey, ref);
      setName(file.name.replace(/\.[^.]+$/, ""));
      setSaid("");
    } catch {
      setSaid("That file couldn't be opened. Choose an Excel (.xlsx) or CSV file.");
    }
  };
  const save = async (type: "xlsx" | "csv") => {
    try {
      await transformFortuneToExcel(ref, type as any, true);
      setSaid("");
    } catch {
      setSaid("The file couldn't be saved.");
    }
  };

  /** The sheet being looked at, printed through a hidden page so only the cells come out. */
  const print = () => {
    const all: any[] = ref.current?.getAllSheets?.() ?? [];
    const sheet = all.find((s) => s.status === 1) ?? all[0];
    const rows: any[][] = sheet?.data ?? [];
    let last = -1, wide = -1;
    rows.forEach((row, r) => row?.forEach((cell, c) => { if (cell && (cell.m ?? cell.v) !== undefined && cell.v !== null && String(cell.m ?? cell.v) !== "") { last = Math.max(last, r); wide = Math.max(wide, c); } }));
    if (last < 0) return alert("There is nothing on this sheet to print.");
    const body = rows.slice(0, last + 1).map((row) => `<tr>${Array.from({ length: wide + 1 }, (_, c) => { const cell = row?.[c]; return `<td dir="auto" style="${cell?.bl ? "font-weight:bold;" : ""}${cell?.it ? "font-style:italic;" : ""}${cell?.fc ? `color:${cell.fc};` : ""}${cell?.bg ? `background:${cell.bg};` : ""}">${escape(String(cell?.m ?? cell?.v ?? ""))}</td>`; }).join("")}</tr>`).join("");
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0";
    document.body.append(frame);
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(`<!doctype html><title>${escape(name)}</title><style>body{font:12px Arial,"Noto Nastaliq Urdu",sans-serif}table{border-collapse:collapse}td{border:1px solid #999;padding:3px 6px}</style><table>${body}</table>`);
    doc.close();
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 60_000);
  };

  return (
    <div className="office-app">
      <div className="office-bar">
        <strong>Mavin Sheets</strong>
        <input aria-label="File name" value={name} onChange={(e) => setName(e.target.value)} />
        <button onClick={() => { if (confirm("Start a new empty sheet? Unsaved work will be lost.")) { setSheets(blank()); setKey((k) => k + 1); setName("Untitled"); } }}>New</button>
        <button onClick={() => pick.current?.click()}>Open file</button>
        <button onClick={() => save("xlsx")}>Save as Excel</button>
        <button onClick={() => save("csv")}>Save as CSV</button>
        <button onClick={print}>Print</button>
        <input ref={pick} hidden type="file" accept=".xlsx,.csv" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ""; }} />
        {said && <span role="alert" style={{ color: "var(--bad)" }}>{said}</span>}
      </div>
      <div className="office-sheet">
        <Workbook key={key} data={sheets} ref={ref} showFormulaBar showToolbar showSheetTabs allowEdit onChange={(d: any[]) => setSheets(d)} />
      </div>
    </div>
  );
}
