/**
 * Windows printing. PDFs go to SumatraPDF (silent, no window); printers and the
 * queue are read through PowerShell. Nothing from the server is ever placed in
 * a command line: scripts are fixed text and values travel as environment
 * variables or as separate arguments, with no shell.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { NotSent } from "./agent.ts";
import type { Driver, PrinterInfo, PrintOptions } from "./agent.ts";

function powershell(script: string, env: Record<string, string> = {}, timeout = 60_000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`],
      { env: { ...process.env, ...env }, timeout, windowsHide: true, maxBuffer: 4_000_000 },
      (e, out, err) => (e ? reject(new Error(err.trim().split("\n")[0] || e.message)) : resolve(out.trim())),
    ),
  );
}

const STATUS = `ConvertTo-Json -InputObject @(Get-Printer | ForEach-Object { [pscustomobject]@{ name = $_.Name; status = [string]$_.PrinterStatus; offline = [bool]$_.WorkOffline } }) -Compress`;

// Asking a driver what it can do takes seconds each: new printers are asked
// together in one go, and each answer is remembered. Names travel as JSON in an
// environment variable.
const CAPABILITIES = `
Add-Type -AssemblyName System.Drawing
$out = foreach ($name in (ConvertFrom-Json $env:PRINTLY_PRINTERS)) {
  try {
    $s = New-Object System.Drawing.Printing.PrinterSettings
    $s.PrinterName = $name
    [pscustomobject]@{ name = $name; colour = [bool]$s.SupportsColor; duplex = [bool]$s.CanDuplex; paper = @($s.PaperSizes | ForEach-Object { [string]$_.Kind }) }
  } catch {}
}
ConvertTo-Json -InputObject @($out) -Depth 3 -Compress`;

const known = new Map<string, PrinterInfo["capabilities"]>();
/** A driver that can't answer offers nothing, so no job is sent to it. Asked again next time. */
const NOTHING: PrinterInfo["capabilities"] = { colour: false, duplex: false, paper: [] };

async function learnCapabilities(names: string[]) {
  const fresh = names.filter((n) => !known.has(n));
  if (!fresh.length) return;
  try {
    const rows = JSON.parse(await powershell(CAPABILITIES, { PRINTLY_PRINTERS: JSON.stringify(fresh) }, 180_000)) as { name: string; colour: boolean; duplex: boolean; paper: string[] }[];
    for (const c of rows) known.set(c.name, { colour: c.colour, duplex: c.duplex, paper: Object.keys(PAPER_KINDS).filter((k) => c.paper.includes(PAPER_KINDS[k])) });
  } catch {
    /* try again at the next heartbeat */
  }
}

const PAPER_KINDS: Record<string, string> = { A4: "A4", A3: "A3", A5: "A5", Letter: "Letter", Legal: "Legal" };

export function healthOf(status: string, offline: boolean): PrinterInfo["health"] {
  const s = status.toLowerCase();
  if (offline || s.includes("offline")) return "offline";
  if (s.includes("paperout") || s.includes("paper out")) return "paper_out";
  if (s.includes("jam")) return "jam";
  if (s.includes("error") || s.includes("pendingdeletion") || s.includes("userintervention") || s.includes("dooropen") || s.includes("notoner")) return "error";
  if (s.includes("normal") || s.includes("idle") || s.includes("printing")) return "ready";
  return "unknown";
}

/** SumatraPDF's -print-settings string, built only from values we have checked. */
export function printSettings(o: PrintOptions): string {
  if (o.pages !== "all" && !/^\d{1,5}(-\d{1,5})?(,\d{1,5}(-\d{1,5})?)*$/.test(o.pages)) throw new NotSent("Bad page range");
  if (!Number.isInteger(o.copies) || o.copies < 1 || o.copies > 999) throw new NotSent("Bad number of copies");
  if (!PAPER_KINDS[o.paper]) throw new NotSent("Unknown paper size");
  const parts = [
    ...(o.pages === "all" ? [] : [o.pages]),
    `${o.copies}x`,
    o.duplex === "long" ? "duplexlong" : o.duplex === "short" ? "duplexshort" : "simplex",
    o.colour ? "color" : "monochrome",
    `paper=${o.paper.toLowerCase()}`,
    o.scaling === "actual" ? "noscale" : "fit",
    ...(o.orientation === "auto" ? [] : [o.orientation]),
  ];
  return parts.join(",");
}

export function sumatraPath(): string | null {
  const here = import.meta.dirname;
  const candidates = [
    process.env.PRINTLY_SUMATRA,
    join(here, "..", "vendor", "SumatraPDF.exe"),
    "C:\\Program Files\\SumatraPDF\\SumatraPDF.exe",
    join(process.env.LOCALAPPDATA ?? "", "SumatraPDF", "SumatraPDF.exe"),
  ];
  return candidates.find((p) => p && existsSync(p)) ?? null;
}

function send(file: string, printer: string, settings: string): Promise<void> {
  const exe = sumatraPath();
  if (!exe) return Promise.reject(new NotSent("SumatraPDF isn't installed on this computer"));
  return new Promise((resolve, reject) =>
    execFile(exe, ["-print-to", printer, "-print-settings", settings, "-silent", "-exit-when-done", file], { timeout: 120_000, windowsHide: true }, (e) => {
      if (!e) return resolve();
      // ENOENT/EACCES: the program never ran. Anything else: it may have sent something.
      const code = (e as NodeJS.ErrnoException).code;
      reject(code === "ENOENT" || code === "EACCES" ? new NotSent(e.message) : new Error("The print program reported a problem"));
    }),
  );
}

export const windowsDriver: Driver = {
  async listPrinters() {
    const rows = JSON.parse((await powershell(STATUS)) || "[]") as { name: string; status: string; offline: boolean }[];
    await learnCapabilities(rows.map((r) => r.name));
    return rows.map((r) => ({ systemName: r.name, health: healthOf(r.status, r.offline), capabilities: known.get(r.name) ?? NOTHING }));
  },

  async print(file, printer, options) {
    await send(file, printer, printSettings(options));
  },

  async watch(file, printer) {
    const env = { PRINTLY_PRINTER: printer, PRINTLY_DOC: basename(file) };
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      let state: string;
      try {
        state = await powershell(
          "$j = @(Get-PrintJob -PrinterName $env:PRINTLY_PRINTER | Where-Object { $_.DocumentName -like ('*' + $env:PRINTLY_DOC + '*') }); if ($j.Count -eq 0) { 'gone' } else { [string]$j[0].JobStatus }",
          env,
        );
      } catch {
        return "unknown";
      }
      if (state === "gone") return "done";
      if (/error|offline|paperout|blocked|userintervention|deleting/i.test(state)) return "unknown";
      await new Promise((r) => setTimeout(r, 2000));
    }
    return "unknown";
  },

  async testPage(printer) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595.28, 841.89]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText("PrintLey test page", { x: 60, y: 760, size: 24, font });
    page.drawText(new Date().toLocaleString("en-GB"), { x: 60, y: 730, size: 12, font });
    // A 100 mm line: measure it to check "actual size" printing.
    const mm = 72 / 25.4;
    page.drawLine({ start: { x: 60, y: 690 }, end: { x: 60 + 100 * mm, y: 690 }, thickness: 1 });
    page.drawText("This line is exactly 100 mm long when printed at actual size.", { x: 60, y: 672, size: 10, font });
    const dir = mkdtempSync(join(tmpdir(), "printly-test-"));
    try {
      const file = join(dir, "printly-test.pdf");
      writeFileSync(file, await doc.save());
      await send(file, printer, "1x,simplex,monochrome,paper=a4,noscale");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
};

// The device token is encrypted for this Windows user (DPAPI) before it is saved.
const DPAPI = (op: "Protect" | "Unprotect") => `Add-Type -AssemblyName System.Security
$in = [Convert]::FromBase64String($env:PRINTLY_SECRET)
[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${op}($in, $null, 'CurrentUser'))`;

export const protect = (secret: string) => powershell(DPAPI("Protect"), { PRINTLY_SECRET: Buffer.from(secret).toString("base64") });
export const unprotect = async (sealed: string) => Buffer.from(await powershell(DPAPI("Unprotect"), { PRINTLY_SECRET: sealed }), "base64").toString();
