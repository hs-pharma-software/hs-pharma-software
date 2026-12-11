/**
 * Scanning through Windows Image Acquisition, which scanners such as the Epson
 * L3250 plug into once their driver is installed. The script is fixed; the only
 * outside values reach it as environment variables.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function powershell(script: string, env: Record<string, string> = {}) {
  const command = Buffer.from(`$ErrorActionPreference = 'Stop'\n$ProgressPreference = 'SilentlyContinue'\n[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`, "utf16le").toString("base64");
  return new Promise<string>((resolve, reject) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", command], { env: { ...process.env, ...env }, timeout: 180_000, windowsHide: true }, (error, stdout, stderr) =>
      error ? reject(new Error(`${stderr} ${stdout}`)) : resolve(stdout),
    );
  });
}

export async function listScanners(): Promise<{ id: string; name: string }[]> {
  const out = await powershell(`
$manager = New-Object -ComObject WIA.DeviceManager
foreach ($d in $manager.DeviceInfos) {
  if ($d.Type -eq 1) { "$($d.DeviceID)\`t$($d.Properties.Item('Name').Value)" }
}`).catch(() => "");
  return out.split(/\r?\n/).filter((l) => l.includes("\t")).map((l) => {
    const [id, name] = l.split("\t");
    return { id, name: name.trim() };
  });
}

/** Windows' scanner error codes, said plainly. */
function reason(text: string) {
  if (/80210003/i.test(text)) return "There's no paper in the scanner.";
  if (/80210006/i.test(text)) return "The scanner is busy. Wait a moment and try again.";
  if (/80210005|80210015|not connected/i.test(text)) return "The scanner isn't connected. Switch it on and check the cable or Wi-Fi.";
  if (/80210002/i.test(text)) return "Paper is stuck in the scanner.";
  if (/80210016/i.test(text)) return "The scanner's cover is open.";
  return "The scan didn't work. Check the scanner is on and no other program is using it.";
}

/** One page from the flatbed, A4, as the bytes of a picture. `mode`: 1 colour, 2 grey, 4 black and white. */
export async function scanPage(device: string, dpi: number, mode: number): Promise<Uint8Array> {
  if (!(await listScanners()).some((s) => s.id === device)) throw new Error(reason("not connected"));
  if (![150, 200, 300, 600].includes(dpi) || ![1, 2, 4].includes(mode)) throw new Error("Choose the sharpness and colour again.");
  const folder = mkdtempSync(join(tmpdir(), "printley-scan-"));
  try {
    await powershell(
      `
$manager = New-Object -ComObject WIA.DeviceManager
$info = $null
foreach ($d in $manager.DeviceInfos) { if ($d.DeviceID -eq $env:PL_DEVICE) { $info = $d } }
if (-not $info) { throw 'not connected' }
$item = $info.Connect().Items.Item(1)
# A setting the scanner doesn't have is skipped.
function Set-ScanSetting($id, $value) { foreach ($p in $item.Properties) { if ($p.PropertyID -eq $id) { try { $p.Value = $value } catch {} } } }
$dpi = [int]$env:PL_DPI
Set-ScanSetting 6146 ([int]$env:PL_MODE)
Set-ScanSetting 6147 $dpi
Set-ScanSetting 6148 $dpi
Set-ScanSetting 6149 0
Set-ScanSetting 6150 0
Set-ScanSetting 6151 ([int][Math]::Floor(8.27 * $dpi))
Set-ScanSetting 6152 ([int][Math]::Floor(11.69 * $dpi))
$image = $item.Transfer('{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}')
$image.SaveFile((Join-Path $env:PL_OUT ('page.' + $image.FileExtension)))`,
      { PL_DEVICE: device, PL_DPI: String(dpi), PL_MODE: String(mode), PL_OUT: folder },
    ).catch((e: Error) => {
      throw new Error(reason(e.message));
    });
    const [file] = readdirSync(folder);
    if (!file) throw new Error(reason(""));
    return new Uint8Array(readFileSync(join(folder, file)));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
