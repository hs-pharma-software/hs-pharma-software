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
import { PHOTO_SIZES } from "../../src/layout.ts";
import { NotSent } from "./agent.ts";
import type { Driver, PrinterInfo, PrintOptions } from "./agent.ts";
import { hasPhotoPaper, needsSetUp, photoSizes, pickSettings } from "./settings.ts";
import type { Features } from "./settings.ts";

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

// The print schema's view of a driver: every setting it has and the choices for
// each. Printers on another computer are reached through that computer.
const QUEUE = `
Add-Type -AssemblyName System.Printing, ReachFramework
function Get-Queue($name) {
  $parts = $name.Split([char[]]@([char]92), [StringSplitOptions]::RemoveEmptyEntries)
  if ($name.StartsWith([string][char]92) -and $parts.Count -eq 2) {
    return (New-Object System.Printing.PrintServer(([string][char]92 * 2) + $parts[0])).GetPrintQueue($parts[1])
  }
  return (New-Object System.Printing.LocalPrintServer).GetPrintQueue($name)
}
function Get-Schema($queue) { $x = New-Object Xml; $x.Load($queue.GetPrintCapabilitiesAsXml()); $x.DocumentElement }
function Get-Children($node, $kind) { @($node.ChildNodes | Where-Object { $_.LocalName -eq $kind }) }
function Get-Number($option, $names) {
  $p = Get-Children $option 'ScoredProperty' | Where-Object { ($_.GetAttribute('name') -split ':')[-1] -eq $names } | Select-Object -First 1
  if ($p) { [long]('0' + $p.InnerText.Trim()) }
}
function Get-Features($queue) {
  $found = @{}
  foreach ($f in Get-Children (Get-Schema $queue) 'Feature') {
    $short = ($f.GetAttribute('name') -split ':')[-1]
    if ($short -notin 'PageMediaType','PageMediaSize','PageOutputQuality','PagePhotoPrintingIntent','PageResolution','PageBorderless') { continue }
    $options = @(Get-Children $f 'Option' | Where-Object { $_.GetAttribute('name') } | ForEach-Object {
      $label = Get-Children $_ 'Property' | Where-Object { $_.GetAttribute('name') -like '*:DisplayName' } | Select-Object -First 1
      $w = Get-Number $_ 'MediaSizeWidth'; if ($null -eq $w) { $w = Get-Number $_ 'ResolutionX' }
      $h = Get-Number $_ 'MediaSizeHeight'; if ($null -eq $h) { $h = Get-Number $_ 'ResolutionY' }
      @{ name = $_.GetAttribute('name'); label = if ($label) { $label.InnerText.Trim() } else { '' }; width = $w; height = $h }
    })
    $found[$short] = @{ name = $f.GetAttribute('name'); options = $options }
  }
  $found
}`;

const FEATURES = `${QUEUE}
ConvertTo-Json -InputObject (Get-Features (Get-Queue $env:PRINTLY_PRINTER)) -Depth 6 -Compress`;

// The person's own printing preferences for that printer are changed (no
// administrator rights needed), after being written down so they can be put back.
const SET_UP = `${QUEUE}
$queue = Get-Queue $env:PRINTLY_PRINTER
$schema = Get-Schema $queue
$picks = ConvertFrom-Json $env:PRINTLY_PICKS
$doc = New-Object Xml
$psf = 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework'
$ticket = $doc.CreateElement('psf', 'PrintTicket', $psf)
[void]$doc.AppendChild($ticket)
$ticket.SetAttribute('version', '1')
foreach ($a in @($schema.Attributes)) { if ($a.Name -like 'xmlns:*' -and $a.Name -ne 'xmlns:psf') { [void]$ticket.SetAttributeNode($doc.ImportNode($a, $true)) } }
foreach ($pick in $picks) {
  $f = Get-Children $schema 'Feature' | Where-Object { $_.GetAttribute('name') -eq $pick.feature } | Select-Object -First 1
  $o = Get-Children $f 'Option' | Where-Object { $_.GetAttribute('name') -eq $pick.option } | Select-Object -First 1
  $copy = $doc.ImportNode($o, $true)
  foreach ($p in Get-Children $copy 'Property') { [void]$copy.RemoveChild($p) }
  $copy.RemoveAttribute('constrained')
  $feature = $doc.CreateElement('psf', 'Feature', $psf)
  $feature.SetAttribute('name', $pick.feature)
  [void]$feature.AppendChild($copy)
  [void]$ticket.AppendChild($feature)
}
$delta = New-Object IO.MemoryStream
$doc.Save($delta); $delta.Position = 0
$before = $queue.UserPrintTicket
if (-not $before) { $before = $queue.DefaultPrintTicket }
$saved = New-Object IO.MemoryStream
$before.SaveTo($saved)
ConvertTo-Json -InputObject @{ printer = $env:PRINTLY_PRINTER; ticket = [Convert]::ToBase64String($saved.ToArray()) } -Compress | Set-Content -LiteralPath $env:PRINTLY_BACKUP -Encoding UTF8
$queue.UserPrintTicket = $queue.MergeAndValidatePrintTicket($before, (New-Object System.Printing.PrintTicket($delta))).ValidatedPrintTicket
$queue.Commit()`;

const PUT_BACK = `${QUEUE}
$was = Get-Content -LiteralPath $env:PRINTLY_BACKUP -Raw | ConvertFrom-Json
$queue = Get-Queue $was.printer
$queue.UserPrintTicket = New-Object System.Printing.PrintTicket((New-Object IO.MemoryStream(,[Convert]::FromBase64String($was.ticket))))
$queue.Commit()
Remove-Item -LiteralPath $env:PRINTLY_BACKUP`;

const backupFile = () => join(tmpdir(), "printly-printer-before.json");

export const printerFeatures = async (printer: string) => JSON.parse(await powershell(FEATURES, { PRINTLY_PRINTER: printer }, 120_000)) as Features;

/** Puts a printer's own settings back, also after a restart in the middle of a job. */
export async function restorePrinter() {
  if (!existsSync(backupFile())) return;
  try {
    await powershell(PUT_BACK, { PRINTLY_BACKUP: backupFile() });
  } catch {
    /* the printer is away; tried again before the next job */
  }
}

/** Sets the printer up for this job's paper type, quality and size. */
export async function setUpPrinter(printer: string, options: PrintOptions) {
  await restorePrinter();
  const picks = pickSettings(await printerFeatures(printer), options);
  if (options.photoSize && !picks.some((p) => /PageMediaSize$/.test(p.feature))) throw new Error("This printer has no paper setting for that photo size");
  if (picks.length) await powershell(SET_UP, { PRINTLY_PRINTER: printer, PRINTLY_PICKS: JSON.stringify(picks), PRINTLY_BACKUP: backupFile() });
}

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
    for (const c of rows) {
      const basic = { colour: c.colour, duplex: c.duplex, paper: Object.keys(PAPER_KINDS).filter((k) => c.paper.includes(PAPER_KINDS[k])) };
      // A driver that can't be asked about paper types still prints in the everyday way.
      const more = await printerFeatures(c.name).then((f) => ({ auto: true, photo: hasPhotoPaper(f), sizes: photoSizes(f) as string[] }), () => ({}));
      known.set(c.name, { ...basic, ...more });
    }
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
  if (o.photoSize && !PHOTO_SIZES.some((s) => s.id === o.photoSize)) throw new NotSent("Unknown photo size");
  const parts = [
    ...(o.pages === "all" ? [] : [o.pages]),
    `${o.copies}x`,
    o.duplex === "long" ? "duplexlong" : o.duplex === "short" ? "duplexshort" : "simplex",
    o.colour ? "color" : "monochrome",
    // A photo size is set on the printer itself; naming a paper here would undo it.
    ...(o.photoSize ? [] : [`paper=${o.paper.toLowerCase()}`]),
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
    const settings = printSettings(options);
    if (!needsSetUp(options)) {
      await restorePrinter();
      return send(file, printer, settings);
    }
    try {
      try {
        await setUpPrinter(printer, options);
      } catch (e) {
        // Nothing has been printed: better to stop than to use the wrong paper.
        throw new NotSent(`The printer couldn't be set up: ${e instanceof Error ? e.message : e}`);
      }
      await send(file, printer, settings);
    } finally {
      await restorePrinter();
    }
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
