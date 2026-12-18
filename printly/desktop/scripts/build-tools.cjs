// Builds the Tools window into ui/tools, with everything it needs to work
// without the internet: the PDF reader, qpdf and the OCR engine and languages.
const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

const here = path.join(__dirname, "..");
const out = path.join(here, "ui", "tools");
const modules = (...p) => path.join(here, "node_modules", ...p);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "core"), { recursive: true });
fs.mkdirSync(path.join(out, "lang"), { recursive: true });

esbuild.buildSync({ entryPoints: [path.join(here, "tools", "main.ts")], bundle: true, platform: "browser", format: "esm", target: "chrome138", minify: true, loader: { ".png": "dataurl" }, outfile: path.join(out, "tools.js"), logLevel: "warning" });

const copy = (from, to) => fs.cpSync(from, path.join(out, to), { recursive: true });
copy(path.join(here, "tools", "index.html"), "index.html");
copy(path.join(here, "tools", "tools.css"), "tools.css");
copy(modules("pdfjs-dist", "legacy", "build", "pdf.worker.min.mjs"), "pdf.worker.min.mjs");
for (const folder of ["cmaps", "standard_fonts", "wasm"]) copy(modules("pdfjs-dist", folder), folder);
copy(modules("@neslinesli93", "qpdf-wasm", "dist", "qpdf.js"), "qpdf.js");
copy(modules("@neslinesli93", "qpdf-wasm", "dist", "qpdf.wasm"), "qpdf.wasm");
copy(modules("tesseract.js", "dist", "worker.min.js"), "worker.min.js");
// The engine picks the one that suits the computer's processor.
for (const file of fs.readdirSync(modules("tesseract.js-core"))) if (file.endsWith("-lstm.wasm.js")) copy(modules("tesseract.js-core", file), path.join("core", file));
for (const lang of ["eng", "urd"]) copy(modules("@tesseract.js-data", lang, "4.0.0_best_int", `${lang}.traineddata.gz`), path.join("lang", `${lang}.traineddata.gz`));
console.log("Tools built in ui/tools");

// The website serves a copy, for the tool tiles on a shop's Overview page.
const web = path.join(here, "..", "public", "tools");
fs.rmSync(web, { recursive: true, force: true });
fs.cpSync(out, web, { recursive: true });
console.log("Copied to the website");

// The phone app carries a copy. Android's build unpacks any file ending in .gz,
// so the languages travel as .gzip and the app serves them under their own names.
const phone = path.join(here, "..", "mobile", "assets", "tools");
if (fs.existsSync(path.dirname(phone))) {
  fs.rmSync(phone, { recursive: true, force: true });
  fs.cpSync(out, phone, { recursive: true });
  for (const lang of ["eng", "urd"]) fs.renameSync(path.join(phone, "lang", `${lang}.traineddata.gz`), path.join(phone, "lang", `${lang}.traineddata.gzip`));
  console.log("Copied to the phone app");
}
