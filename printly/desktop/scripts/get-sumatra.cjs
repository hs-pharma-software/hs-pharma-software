// Fetches the SumatraPDF that goes inside the installer. The program itself is
// not kept in the repository; its checksum is, so a changed file is refused.
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const URL = "https://www.sumatrapdfreader.org/dl/rel/3.6.1/SumatraPDF-3.6.1-64.zip";
const SHA256 = "719f689b34f47be8ca105ce8484948474dafde0e106bab599e4a89326070c3d0";
const target = path.join(__dirname, "..", "vendor", "SumatraPDF", "SumatraPDF.exe");
const hash = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

(async () => {
  if (fs.existsSync(target) && hash(target) === SHA256) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sumatra-"));
  const zip = path.join(dir, "sumatra.zip");
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  // Windows' own tar reads zip files.
  execFileSync(path.join(process.env.SystemRoot, "System32", "tar.exe"), ["-xf", zip, "-C", dir]);
  const exe = path.join(dir, "SumatraPDF-3.6.1-64.exe");
  if (hash(exe) !== SHA256) throw new Error("The downloaded SumatraPDF is not the expected file.");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(exe, target);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("SumatraPDF is ready.");
})();
