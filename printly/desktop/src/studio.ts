/**
 * What "Print a file" needs from Windows: this computer's printers, printing a
 * PDF the shop has just edited, and turning a Word file into a PDF. The page
 * that asks (the Tools window or the shop's portal) is checked by the caller.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserWindow } from "electron";
import mammoth from "mammoth";
import { NotSent } from "../../agent/src/agent.ts";
import type { PrintOptions } from "../../agent/src/agent.ts";
import { windowsDriver } from "../../agent/src/windows.ts";
import { htmlToPdf } from "./html.ts";

const MAX_BYTES = 200 * 1024 * 1024;

function bytesOf(value: unknown, what: string): Buffer {
  if (!(value instanceof Uint8Array) || !value.length || value.length > MAX_BYTES) throw new Error(`${what} is missing or too large.`);
  return Buffer.from(value.buffer, value.byteOffset, value.length);
}

export interface PrinterRow {
  name: string;
  ready: boolean;
  colour: boolean;
  duplex: boolean;
  paper: string[];
  photo: boolean;
}

export async function printers(): Promise<PrinterRow[]> {
  return (await windowsDriver.listPrinters()).map((p) => ({
    name: p.systemName,
    ready: p.health === "ready",
    colour: p.capabilities.colour,
    duplex: p.capabilities.duplex,
    paper: p.capabilities.paper,
    photo: !!p.capabilities.photo,
  }));
}

const one = <const T extends string>(value: unknown, allowed: readonly T[], or: T): T => (allowed.includes(value as T) ? (value as T) : or);

/** Sends a PDF to one of this computer's printers. Only a printer Windows itself lists is accepted. */
export async function print(job: { pdf: unknown; settings: Record<string, unknown> }) {
  const file = bytesOf(job?.pdf, "The file");
  if (file.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("That isn't a PDF.");
  const s = job.settings ?? {};
  const found = (await windowsDriver.listPrinters()).find((p) => p.systemName === s.printer);
  if (!found) throw new Error("That printer isn't on this computer any more.");
  const options: PrintOptions = {
    paper: String(s.paper ?? "A4"),
    colour: s.colour !== false,
    duplex: one(s.duplex, ["none", "long", "short"] as const, "none"),
    copies: Math.min(999, Math.max(1, Math.floor(Number(s.copies) || 1))),
    pages: /^\d{1,5}(-\d{1,5})?(,\d{1,5}(-\d{1,5})?)*$/.test(String(s.pages ?? "")) ? String(s.pages) : "all",
    orientation: "auto",
    scaling: s.actualSize ? "actual" : "fit",
    media: one(s.media, ["plain", "photo"] as const, "plain"),
    quality: one(s.quality, ["normal", "high"] as const, "normal"),
    finish: one(s.finish, ["glossy", "matte"] as const, "glossy"),
    ...(typeof s.photoSize === "string" && s.photoSize ? { photoSize: s.photoSize } : {}),
    ...(typeof s.borderless === "boolean" ? { borderless: s.borderless } : {}),
  };
  const dir = mkdtempSync(join(tmpdir(), "printley-file-"));
  try {
    const path = join(dir, "PrintLey file.pdf");
    writeFileSync(path, file);
    await windowsDriver.print(path, found.systemName, options);
  } catch (e) {
    if (e instanceof NotSent) throw new Error(`Nothing was printed. ${e.message}`);
    throw e;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Opens Windows' own printing preferences for one printer (paper type, quality, layout and the rest the maker's driver offers). */
export async function printerSettings(name: unknown) {
  const found = (await windowsDriver.listPrinters()).find((p) => p.systemName === name);
  if (!found) throw new Error("That printer isn't on this computer any more.");
  // No shell: the printer's name is one argument. The window stays open on its own.
  execFile("rundll32.exe", ["printui.dll,PrintUIEntry", "/e", "/n", found.systemName], { windowsHide: false }, () => {});
}

// ── Word to PDF ──

function powershell(script: string, env: Record<string, string>, timeout: number): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'; ${script}`],
      { env: { ...process.env, ...env }, timeout, windowsHide: true, maxBuffer: 1_000_000 },
      (e, out, err) => (e ? reject(new Error(err.trim().split("\n")[0] || e.message)) : resolve(out.trim())),
    ),
  );
}

// Word (or WPS Office, which answers to the same commands) opens the file read-only,
// with macros off, and writes the PDF. A Word window the person already has open is left alone.
const OFFICE = `
$app = New-Object -ComObject $env:PRINTLY_APP
try {
  $app.Visible = $false
  try { $app.DisplayAlerts = 0 } catch {}
  try { $app.AutomationSecurity = 3 } catch {}
  $doc = $app.Documents.Open($env:PRINTLY_IN, $false, $true)
  try { $doc.ExportAsFixedFormat($env:PRINTLY_OUT, 17) } finally { $doc.Close(0) }
} finally {
  try { if ($app.Documents.Count -eq 0) { $app.Quit(0) } } catch {}
}`;

const soffice = () =>
  [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs")]
    .filter(Boolean)
    .map((root) => join(root!, "LibreOffice", "program", "soffice.exe"))
    .find((p) => existsSync(p));

function viaLibreOffice(exe: string, input: string, dir: string): Promise<void> {
  const profile = join(dir, "profile").replace(/\\/g, "/");
  return new Promise((resolve, reject) =>
    execFile(exe, ["--headless", "--norestore", "--nolockcheck", `-env:UserInstallation=file:///${profile}`, "--convert-to", "pdf", "--outdir", join(dir, "out"), input], { timeout: 120_000, windowsHide: true }, (e) => (e ? reject(e) : resolve())),
  );
}

/** A simple conversion that needs no other program: the words, headings, lists, tables and pictures, in one column. */
async function viaBrowser(input: string, dir: string): Promise<Uint8Array> {
  const { value } = await mammoth.convertToHtml({ path: input });
  const page = join(dir, "page.html");
  writeFileSync(
    page,
    `<!doctype html><meta charset="utf-8"><style>@page{margin:18mm}body{font:11pt/1.4 "Segoe UI",Arial,sans-serif;color:#000}table{border-collapse:collapse}td,th{border:1px solid #999;padding:3px 6px}img{max-width:100%}</style>${value}`,
  );
  return htmlToPdf({ file: page });
}

/** Turns a Word file into a PDF using what is installed on this computer. */
export async function wordToPdf(file: { name: unknown; bytes: unknown }): Promise<Uint8Array> {
  const bytes = bytesOf(file?.bytes, "The file");
  const ext = /\.(docx?|rtf|odt)$/i.exec(String(file.name))?.[1]?.toLowerCase();
  if (!ext) throw new Error("Choose a Word file (.docx or .doc).");
  const dir = mkdtempSync(join(tmpdir(), "printley-word-"));
  try {
    const input = join(dir, `file.${ext}`);
    const output = join(dir, "file.pdf");
    mkdirSync(join(dir, "out"));
    writeFileSync(input, bytes);
    for (const app of ["Word.Application", "KWps.Application", "Kwps.Application"]) {
      // The exit code isn't trusted (Word can leave a failing one after a good export): a complete PDF is the answer.
      await powershell(OFFICE, { PRINTLY_APP: app, PRINTLY_IN: input, PRINTLY_OUT: output }, 120_000).catch(() => {});
      if (existsSync(output)) {
        const made = readFileSync(output);
        if (made.subarray(Math.max(0, made.length - 1024)).includes("%%EOF")) return new Uint8Array(made);
        rmSync(output, { force: true });
      }
    }
    const libre = soffice();
    if (libre) {
      try {
        await viaLibreOffice(libre, input, dir);
        const made = readdirSync(join(dir, "out")).find((f) => f.endsWith(".pdf"));
        if (made) return new Uint8Array(readFileSync(join(dir, "out", made)));
      } catch {
        /* fall through */
      }
    }
    if (ext === "docx") return await viaBrowser(input, dir);
    throw new Error("This kind of Word file needs Microsoft Word or LibreOffice on this computer. Save it as .docx or PDF first.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Pages of HTML from a Mavin Office app, drawn out of sight on the shop's own address (so its fonts load) and made into a PDF. Scripts never run in it. */
export async function htmlPages(job: { html: unknown; width: unknown; height: unknown; origin?: string }): Promise<Uint8Array> {
  const html = String(job?.html ?? "");
  if (!html || html.length > 60_000_000 || !job.origin) throw new Error("There is nothing to print.");
  const csp = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">`;
  const page = new BrowserWindow({ show: false, width: 1000, height: 1400, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: "office-print" } });
  page.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  page.webContents.session.on("will-download", (e) => e.preventDefault());
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("late")), 60_000)));
    await Promise.race([
      (async () => {
        await page.loadURL(`${job.origin}/api/health`);
        await page.webContents.executeJavaScript(`document.open();document.write(${JSON.stringify(csp + html)});document.close();document.fonts.ready.then(()=>new Promise(r=>setTimeout(r,500)))`, true);
      })(),
      late,
    ]);
    return new Uint8Array(await page.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true }));
  } catch {
    throw new Error("The pages couldn't be prepared for printing.");
  } finally {
    clearTimeout(timer);
    page.destroy();
  }
}

/** The actions the Tools window may ask for. */
export const actions: Record<string, (value: any) => unknown> = { printers, print, printerSettings, wordToPdf, htmlPages };
