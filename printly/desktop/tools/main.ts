/** The Tools window. Everything happens on this computer; files are never uploaded. */
import "./mobile.ts";
import "./web.ts";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { createWorker } from "tesseract.js";
import * as pdf from "./pdf.ts";
import type { Box, Field, Word } from "./pdf.ts";
import { draw, encode, FILTERS, untouched } from "./picture.ts";
import { fitPicture, PDF_STEPS } from "./target.ts";
import type { Edit, Filter, ImageType } from "./picture.ts";
import { $, base, brand, busy, button, setThumbnailer, bytesOf, field, h, range, run, save, say, select, size, text, tick } from "./ui.ts";
import { studio } from "./studio.ts";
import { photos } from "./photos.ts";
import { give, take } from "./handoff.ts";
import { allPages, pageGrid } from "./pagegrid.ts";
import type { Item } from "./pagegrid.ts";


pdfjs.GlobalWorkerOptions.workerSrc = "pdf.worker.min.mjs";

/** A place to drop files, or click to choose them. */
function drop(accept: string, many: boolean, take: (files: File[]) => void) {
  const input = h("input", { type: "file", accept, multiple: many, hidden: true });
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    input.value = "";
    if (files.length) take(files);
  });
  const area = h("button", { type: "button", className: "drop", onclick: () => input.click() }, h("strong", {}, many ? "Choose files" : "Choose a file"), h("span", {}, "or drag them here"));
  area.addEventListener("dragover", (e) => (e.preventDefault(), area.classList.add("over")));
  area.addEventListener("dragleave", () => area.classList.remove("over"));
  area.addEventListener("drop", (e) => {
    e.preventDefault();
    area.classList.remove("over");
    const wanted = accept.split(",");
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => wanted.some((w) => (w.startsWith(".") ? f.name.toLowerCase().endsWith(w) : f.type.startsWith(w.replace("*", "")))));
    if (files.length) take(many ? files : files.slice(0, 1));
    else say("That kind of file doesn't work here.", "bad");
  });
  return h("div", {}, area, input);
}

// ── PDF pages on screen ──

type Doc = Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;

async function openPdf(bytes: Uint8Array): Promise<Doc> {
  try {
    return await pdfjs.getDocument({ data: bytes.slice(), cMapUrl: "cmaps/", cMapPacked: true, standardFontDataUrl: "standard_fonts/", wasmUrl: "wasm/" }).promise;
  } catch (e) {
    if ((e as Error).name === "PasswordException") throw new Error("This PDF has a password. Use Unlock PDF first.");
    throw new Error("That file isn't a PDF this tool can read.");
  }
}

/** A page drawn at this many dots per inch, or to fit this width. */
async function pageCanvas(doc: Doc, index: number, how: { dpi: number } | { width: number }) {
  const page = await doc.getPage(index + 1);
  const natural = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: "dpi" in how ? how.dpi / 72 : how.width / natural.width });
  const canvas = h("canvas", { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
  await page.render({ canvas, viewport, background: "#fff" }).promise;
  return { canvas, points: [natural.width, natural.height] as [number, number] };
}

async function pageLines(doc: Doc, index: number) {
  const content = await (await doc.getPage(index + 1)).getTextContent();
  const lines: string[] = [];
  let line = "";
  for (const item of content.items as { str: string; hasEOL?: boolean }[]) {
    line += item.str;
    if (item.hasEOL) lines.push(line), (line = "");
  }
  if (line) lines.push(line);
  return lines;
}

// A finished file gets a small picture of itself in the list of saved files.
setThumbnailer(async (name, bytes) => {
  if (/\.pdf$/i.test(name)) return (await pageCanvas(await openPdf(bytes), 0, { width: 120 })).canvas;
  if (!/\.(jpe?g|png|webp|bmp)$/i.test(name)) return null;
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
  const scale = 120 / bitmap.width;
  const canvas = h("canvas", { width: 120, height: Math.max(1, Math.round(bitmap.height * scale)) });
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
});

/** Drag a rectangle over something on screen; given back as fractions of it. */
function dragBox(host: HTMLElement, done: (box: Box) => void) {
  const outline = h("div", { className: "marquee", hidden: true });
  host.append(outline);
  let from: [number, number] | null = null;
  const at = (e: PointerEvent): [number, number] => {
    const r = host.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const box = (to: [number, number]) => ({ x: Math.min(from![0], to[0]), y: Math.min(from![1], to[1]), w: Math.abs(to[0] - from![0]), h: Math.abs(to[1] - from![1]) });
  host.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).classList.contains("found")) return;
    from = at(e);
    host.setPointerCapture(e.pointerId);
  });
  host.addEventListener("pointermove", (e) => {
    if (!from) return;
    outline.hidden = false;
    setBox(outline, box(at(e)));
  });
  host.addEventListener("pointerup", (e) => {
    if (!from) return;
    const b = box(at(e));
    from = null;
    outline.hidden = true;
    if (b.w > 0.01 && b.h > 0.008) done(b);
  });
}
function setBox(el: HTMLElement, b: Box) {
  Object.assign(el.style, { left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });
}

/** One page at a time with arrows, and a layer for rectangles on top. */
function pageViewer(doc: Doc, onDraw: (box: Box, page: number) => void, decorate: (layer: HTMLElement, page: number) => void) {
  let page = 0;
  const label = h("span", {});
  const sheet = h("div", { className: "sheet" });
  const layer = h("div", { className: "layer" });
  const prev = button("‹ Previous", () => show(page - 1), "ghost");
  const next = button("Next ›", () => show(page + 1), "ghost");
  dragBox(layer, (b) => onDraw(b, page));
  async function show(n: number) {
    page = Math.min(doc.numPages - 1, Math.max(0, n));
    const { canvas } = await pageCanvas(doc, page, { width: 900 });
    sheet.replaceChildren(canvas, layer);
    label.textContent = `Page ${page + 1} of ${doc.numPages}`;
    prev.disabled = page === 0;
    next.disabled = page === doc.numPages - 1;
    refresh();
  }
  function refresh() {
    for (const old of layer.querySelectorAll(".found")) old.remove();
    decorate(layer, page);
  }
  void show(0);
  return { el: h("div", {}, h("div", { className: "row" }, prev, label, next), sheet), refresh, page: () => page };
}

// ── OCR ──

/** Reads the words in pictures of pages; gives a searchable PDF and the plain text. */
async function readPages(pages: HTMLCanvasElement[], language: string, dpi: number) {
  const here = (path: string) => new URL(path, location.href).href;
  const worker = await createWorker(language, 1, { workerPath: here("worker.min.js"), corePath: here("core"), langPath: here("lang"), workerBlobURL: false });
  try {
    await worker.setParameters({ user_defined_dpi: String(dpi) });
    const pdfs: Uint8Array[] = [];
    const texts: string[] = [];
    for (const [i, canvas] of pages.entries()) {
      say(`Reading page ${i + 1} of ${pages.length}…`);
      const { data } = await worker.recognize(canvas, {}, { pdf: true, text: true });
      pdfs.push(new Uint8Array(data.pdf as number[]));
      texts.push(data.text);
    }
    return { pdf: await pdf.merge(pdfs), text: texts.join("\n\n") };
  } finally {
    await worker.terminate();
  }
}
const languages = () => select([["eng", "English"], ["urd", "Urdu"], ["eng+urd", "English and Urdu"]]);

// ── qpdf (passwords and tidy compression) ──

async function qpdf(input: Uint8Array, args: string[]) {
  let complaint = "";
  // This build of qpdf ignores printErr and keeps hold of console.error as it
  // starts, so what it says is caught there.
  const real = console.error;
  console.error = (...line: unknown[]) => void (complaint += `${line.join(" ")}\n`);
  let q: any;
  try {
    q = await window.Module({ locateFile: () => "qpdf.wasm", noInitialRun: true });
  } finally {
    console.error = real;
  }
  q.FS.writeFile("/in.pdf", input);
  let code: number;
  try {
    code = q.callMain([...args, "/in.pdf", "/out.pdf"]);
  } catch (e) {
    code = (e as { status?: number }).status ?? 2;
  }
  // 3 is "done, with warnings".
  if (code !== 0 && code !== 3) throw new Error(/password/i.test(complaint) ? "That password is not right." : "This PDF couldn't be processed. It may be damaged.");
  return q.FS.readFile("/out.pdf") as Uint8Array;
}

// ── Pictures and scanning ──

interface Shot {
  image: ImageBitmap;
  edit: Edit;
}

function pictureTool(scanner: boolean) {
  return (root: HTMLElement) => {
    const shots: Shot[] = [];
    let at = 0;
    let marked: Box | null = null;

    const strip = h("div", { className: "strip" });
    const preview = h("div", { className: "sheet" });
    const work = h("div", { className: "editor", hidden: true });
    const filters = h("div", { className: "chips" });
    const brightness = range(-1, 1, 0, 0.05);
    const contrast = range(-1, 1, 0, 0.05);
    const format = select([["pdf", "PDF (one file)"], ["jpg", "JPG pictures"], ["png", "PNG pictures"], ["webp", "WEBP pictures"]]);
    const quality = select([["high", "Best quality"], ["normal", "Normal"], ["small", "Small file"]], "normal");
    const searchable = tick("Searchable PDF (read the words with OCR)");
    const language = languages();
    const name = text({ value: scanner ? "Scan" : "Pictures" });

    function redraw() {
      work.hidden = !shots.length;
      strip.replaceChildren(
        ...shots.map((s, i) => h("button", { type: "button", className: i === at ? "thumb current" : "thumb", title: `Page ${i + 1}`, onclick: () => ((at = i), redraw()) }, draw(s.image, s.edit, 120), h("small", {}, String(i + 1)))),
      );
      const shot = shots[at];
      if (!shot) return;
      marked = null;
      const layer = h("div", { className: "layer" });
      const chosen = h("div", { className: "found chosen", hidden: true });
      layer.append(chosen);
      dragBox(layer, (b) => {
        marked = b;
        chosen.hidden = false;
        setBox(chosen, b);
      });
      preview.replaceChildren(draw(shot.image, shot.edit, 900), layer);
      brightness.value = String(shot.edit.brightness);
      contrast.value = String(shot.edit.contrast);
      filters.replaceChildren(
        ...FILTERS.map(([id, label]) => button(label, () => change((e) => (e.filter = id as Filter)), shot.edit.filter === id ? "chip on" : "chip")),
      );
    }
    function change(edit: (e: Edit) => void) {
      edit(shots[at].edit);
      redraw();
    }
    brightness.addEventListener("change", () => change((e) => (e.brightness = Number(brightness.value))));
    contrast.addEventListener("change", () => change((e) => (e.contrast = Number(contrast.value))));

    async function add(blobs: Blob[]) {
      for (const blob of blobs) shots.push({ image: await createImageBitmap(blob, { imageOrientation: "from-image" }), edit: untouched() });
      at = shots.length - 1;
      redraw();
    }

    function turn(by: number) {
      // A crop belongs to one way up, so turning clears it.
      change((e) => ((e.turns = (e.turns + by + 4) % 4), (e.crop = null)));
    }
    function cropNow() {
      if (!marked) return say("Drag a box over the picture first, then press Crop.", "bad");
      const b = marked;
      change((e) => {
        const old = e.crop ?? { x: 0, y: 0, w: 1, h: 1 };
        e.crop = { x: old.x + b.x * old.w, y: old.y + b.y * old.h, w: b.w * old.w, h: b.h * old.h };
      });
      say("");
    }

    const store = () =>
      run(async () => {
        if (!shots.length) throw new Error("Add a picture first.");
        const [most, q] = quality.value === "high" ? [3500, 0.92] : quality.value === "normal" ? [2300, 0.82] : [1500, 0.65];
        const pages = shots.map((s) => draw(s.image, s.edit, most));
        const title = name.value.trim() || "Scan";
        if (format.value !== "pdf") {
          for (const [i, page] of pages.entries()) await save(`${title}${pages.length > 1 ? ` ${i + 1}` : ""}.${format.value}`, await encode(page, format.value as ImageType, q));
          return;
        }
        if (searchable.input.checked) return save(`${title}.pdf`, (await readPages(pages, language.value, 200)).pdf);
        const pictures = [];
        for (const page of pages) pictures.push({ bytes: await encode(page, "jpg", q) });
        await save(`${title}.pdf`, await pdf.fromPictures(pictures));
      });

    if (scanner) {
      const device = select([["", "Looking for scanners…"]]);
      const dpi = select([["150", "150 dpi (small)"], ["200", "200 dpi"], ["300", "300 dpi (best for printing)"], ["600", "600 dpi (photos)"]], "300");
      const mode = select([["1", "Colour"], ["2", "Grey"], ["4", "Black & white"]]);
      const scanNow = button("Scan a page", () =>
        run(async () => {
          say("Scanning… keep the page still.");
          const bytes = await window.tools.scan({ device: device.value, dpi: Number(dpi.value), mode: Number(mode.value) });
          await add([new Blob([bytes as BlobPart])]);
        }),
      );
      const help = h("p", { className: "hint", hidden: true }, "No scanner found. Switch it on, connect it, and make sure its driver is installed (for an Epson L3250, Epson's scanner driver from epson.com). Then press Look again. You can also add pictures that were already scanned.");
      const look = () =>
        run(async () => {
          const list = await window.tools.scanners();
          device.replaceChildren(...(list.length ? list.map((s) => h("option", { value: s.id }, s.name)) : [h("option", { value: "" }, "No scanner found")]));
          scanNow.disabled = !list.length;
          help.hidden = !!list.length;
        });
      scanNow.disabled = true;
      root.append(h("div", { className: "row wrap" }, field("Scanner", device), field("Sharpness", dpi), field("Colour", mode), scanNow, button("Look again", () => void look(), "ghost")), help);
      void look();
    }

    work.append(
      strip,
      h("div", { className: "split" },
        preview,
        h("div", { className: "side" },
          h("h3", {}, "Filter"), filters,
          button("Use on every page", () => (shots.forEach((s) => Object.assign(s.edit, { filter: shots[at].edit.filter, brightness: shots[at].edit.brightness, contrast: shots[at].edit.contrast })), redraw()), "ghost"),
          field("Brightness", brightness), field("Contrast", contrast),
          h("h3", {}, "Crop and rotate"),
          h("div", { className: "row wrap" }, button("⟲ Left", () => turn(-1), "ghost"), button("⟳ Right", () => turn(1), "ghost"), button("Crop", cropNow, "ghost"), button("Undo crop", () => change((e) => (e.crop = null)), "ghost")),
          h("div", { className: "row wrap" },
            button("Move earlier", () => at > 0 && (([shots[at - 1], shots[at]] = [shots[at], shots[at - 1]]), at--, redraw()), "ghost"),
            button("Remove page", () => (shots.splice(at, 1), (at = Math.max(0, Math.min(at, shots.length - 1))), redraw()), "ghost danger"),
          ),
          h("h3", {}, "Save"),
          field("Name", name), field("Format", format), field("Size (compress)", quality), searchable.row, field("Words are in", language),
          button("Save", () => void store(), "main"),
        ),
      ),
    );
    root.append(drop("image/*", true, (files) => run(() => add(files))), work);
  };
}

// ── The other tools ──

/** A tool that takes one PDF, shows its own controls, and saves. */
function onePdf(controls: (file: { name: string; bytes: Uint8Array; doc: Doc }, body: HTMLElement) => void | Promise<void>, tool = "") {
  return (root: HTMLElement) => {
    const body = h("div", {});
    const load = async (name: string, bytes: Uint8Array) => {
      const doc = await openPdf(bytes);
      body.replaceChildren(h("p", { className: "hint" }, `${name} · ${doc.numPages} page${doc.numPages === 1 ? "" : "s"} · ${size(bytes.length)}`));
      await controls({ name, bytes, doc }, body);
    };
    root.append(
      drop(".pdf", false, ([file]) => void run(async () => load(file.name, await bytesOf(file)))),
      body,
    );
    // A file handed over from another tool (for example the result of Merge) opens straight away.
    const given = tool ? take(tool) : null;
    if (given) void run(() => load(given.name, given.bytes));
  };
}

/** A tool that takes several files in an order the person can change. */
function manyFiles(accept: string, root: HTMLElement, controls: HTMLElement[], go: (files: File[]) => Promise<void>, action: string) {
  const files: File[] = [];
  const list = h("ol", { className: "files" });
  const body = h("div", { hidden: true }, list, ...controls, button(action, () => void run(() => go(files)), "main"));
  const redraw = () => {
    body.hidden = !files.length;
    list.replaceChildren(
      ...files.map((f, i) =>
        h("li", {}, h("span", {}, f.name), h("small", {}, size(f.size)),
          button("↑", () => i > 0 && (([files[i - 1], files[i]] = [files[i], files[i - 1]]), redraw()), "ghost"),
          button("↓", () => i < files.length - 1 && (([files[i + 1], files[i]] = [files[i], files[i + 1]]), redraw()), "ghost"),
          button("✕", () => (files.splice(i, 1), redraw()), "ghost"),
        ),
      ),
    );
  };
  root.append(drop(accept, true, (more) => (files.push(...more), redraw())), body);
}

const compressPdf = onePdf(({ name, bytes, doc }, body) => {
  const level = select(
    [["kb200", "At most 200 KB"], ["kb500", "At most 500 KB"], ["tidy", "Low: text stays exactly as it is"], ["150", "Medium: pages become pictures"], ["100", "High: smallest file, pages become pictures"]],
    "150",
  );
  const tidy = () => qpdf(bytes, ["--object-streams=generate", "--compress-streams=y", "--recompress-flate", "--compression-level=9"]);
  /** Every page as a picture; null as soon as the pictures alone pass the limit. */
  const asPictures = async (dpi: number, quality: number, limit = Infinity) => {
    const pictures = [];
    let total = 0;
    for (let i = 0; i < doc.numPages; i++) {
      say(`Page ${i + 1} of ${doc.numPages}…`);
      const { canvas, points } = await pageCanvas(doc, i, { dpi });
      const picture = await encode(canvas, "jpg", quality);
      if ((total += picture.length) > limit) return null;
      pictures.push({ bytes: picture, size: points });
    }
    return pdf.fromPictures(pictures);
  };
  const finish = async (out: Uint8Array, note = "") => {
    await save(`${base(name)} compressed.pdf`, out);
    say(`${size(bytes.length)} → ${size(out.length)}. Saved.${note}`, note ? "bad" : "good");
  };
  body.append(field("How much", level), button("Compress", () =>
    void run(async () => {
      if (level.value.startsWith("kb")) {
        const kb = Number(level.value.slice(2));
        const limit = kb * 1024;
        if (bytes.length <= limit) return say(`This file is already under ${kb} KB (it is ${size(bytes.length)}).`, "good");
        // Text stays as text when that is enough.
        const light = await tidy();
        if (light.length <= limit) return finish(light);
        for (const [dpi, quality] of PDF_STEPS) {
          const out = await asPictures(dpi, quality, limit);
          if (out && out.length <= limit) return finish(out);
        }
        const [dpi, quality] = PDF_STEPS[PDF_STEPS.length - 1];
        const out = (await asPictures(dpi, quality))!;
        const note = ` It couldn't be brought under ${kb} KB; try splitting it into fewer pages.`;
        if (out.length >= bytes.length) return say(`This file couldn't be brought under ${kb} KB. Try splitting it into fewer pages.`, "bad");
        return finish(out, note);
      }
      const out = level.value === "tidy" ? await tidy() : (await asPictures(Number(level.value), level.value === "150" ? 0.7 : 0.55))!;
      if (out.length >= bytes.length) return say(`This file can't be made smaller this way (it is ${size(bytes.length)}). Try another level.`, "bad");
      await finish(out);
    }), "main"));
});

function compressPictures(root: HTMLElement) {
  const target = select([["20", "At most 20 KB"], ["50", "At most 50 KB"], ["500", "At most 500 KB"], ["800", "At most 800 KB"], ["0", "Choose the quality myself"]], "500");
  const quality = range(20, 95, 65, 5);
  const byQuality = field("Quality", quality);
  byQuality.hidden = true;
  target.onchange = () => (byQuality.hidden = target.value !== "0");
  const longest = select([["0", "Keep the same size"], ["2000", "At most 2000 dots wide or tall"], ["1200", "At most 1200 dots"], ["800", "At most 800 dots"]]);
  manyFiles("image/*", root, [field("File size", target), byQuality, field("Dimensions", longest)], async (files) => {
    const limit = Number(target.value) * 1024;
    let before = 0;
    let after = 0;
    let over = 0;
    for (const [i, file] of files.entries()) {
      say(`Picture ${i + 1} of ${files.length}…`);
      const image = await createImageBitmap(file, { imageOrientation: "from-image" });
      const side = Math.min(Number(longest.value) || Infinity, Math.max(image.width, image.height));
      const at = (scale: number, q: number) => encode(draw(image, untouched(), Math.max(1, Math.round(side * scale))), "jpg", q);
      let out: Uint8Array;
      // A JPG that is already small enough, at the size asked for, is left as it is.
      if (limit && file.type === "image/jpeg" && file.size <= limit && side >= Math.max(image.width, image.height)) out = await bytesOf(file);
      else if (limit) {
        const made = await fitPicture(at, limit);
        out = made.bytes;
        if (!made.fits) over++;
      } else out = await at(1, Number(quality.value) / 100);
      before += file.size;
      after += out.length;
      await save(`${base(file.name)} small.jpg`, out);
    }
    say(`${size(before)} → ${size(after)}. Saved ${files.length} picture${files.length === 1 ? "" : "s"}.${over ? ` ${over} couldn't be brought under ${target.value} KB.` : ""}`, over ? "bad" : "good");
  }, "Compress");
}

function convertPictures(root: HTMLElement) {
  const to = select([["pdf", "One PDF"], ["png", "PNG"], ["jpg", "JPG"], ["webp", "WEBP"], ["bmp", "BMP"]]);
  manyFiles("image/*", root, [field("Change into", to)], async (files) => {
    const pictures = [];
    for (const file of files) {
      const image = await createImageBitmap(file, { imageOrientation: "from-image" });
      const canvas = draw(image, untouched(), Math.max(image.width, image.height));
      if (to.value === "pdf") pictures.push({ bytes: await encode(canvas, "jpg", 0.92) });
      else await save(`${base(file.name)}.${to.value}`, await encode(canvas, to.value as ImageType, 0.92));
    }
    if (to.value === "pdf") await save(`${base(files[0].name)}.pdf`, await pdf.fromPictures(pictures));
  }, "Convert");
}

const convertPdf = onePdf(({ name, doc }, body) => {
  const to = select([["jpg", "JPG pictures"], ["png", "PNG pictures"], ["docx", "Word (the words only)"], ["txt", "Plain text"]]);
  body.append(field("Change into", to), button("Convert", () =>
    void run(async () => {
      if (to.value === "jpg" || to.value === "png") {
        for (let i = 0; i < doc.numPages; i++) {
          const { canvas } = await pageCanvas(doc, i, { dpi: 200 });
          await save(`${base(name)} page ${i + 1}.${to.value}`, await encode(canvas, to.value as ImageType, 0.9));
        }
        return;
      }
      const pages = [];
      for (let i = 0; i < doc.numPages; i++) pages.push(await pageLines(doc, i));
      if (!pages.flat().join("").trim()) throw new Error("This PDF is a picture, with no words inside. Use OCR PDF first, then convert its result.");
      if (to.value === "docx") await save(`${base(name)}.docx`, pdf.toWord(pages));
      else await save(`${base(name)}.txt`, new TextEncoder().encode(pages.map((p) => p.join("\r\n")).join("\r\n\r\n")));
    }), "main"));
});

function ocr(root: HTMLElement) {
  const language = languages();
  const body = h("div", {});
  root.append(field("Words are in", language), drop(".pdf,image/*", false, ([file]) =>
    run(async () => {
      const pages: HTMLCanvasElement[] = [];
      if (file.name.toLowerCase().endsWith(".pdf")) {
        const doc = await openPdf(await bytesOf(file));
        for (let i = 0; i < doc.numPages; i++) pages.push((await pageCanvas(doc, i, { dpi: 200 })).canvas);
      } else {
        const image = await createImageBitmap(file, { imageOrientation: "from-image" });
        pages.push(draw(image, untouched(), 3000));
      }
      const result = await readPages(pages, language.value, 200);
      await save(`${base(file.name)} searchable.pdf`, result.pdf);
      await save(`${base(file.name)}.txt`, new TextEncoder().encode(result.text));
      body.replaceChildren(h("textarea", { readOnly: true, value: result.text, rows: 14, dir: "auto" }));
    }),
  ), body);
}

/** Merge: add the files, see every page, put the pages in the order wanted, then join them. */
function mergeTool(root: HTMLElement) {
  const sources: { name: string; bytes: Uint8Array; doc: Doc }[] = [];
  const items: Item[] = [];
  const body = h("div", { hidden: true });
  const list = h("ol", { className: "files" });
  let grid: ReturnType<typeof pageGrid> | null = null;
  const names = () => sources.map((f) => f.name);
  const rebuild = () => {
    body.hidden = !sources.length;
    list.replaceChildren(...sources.map((f, i) => h("li", {}, h("span", {}, f.name), h("small", {}, `${f.doc.numPages} page${f.doc.numPages === 1 ? "" : "s"}`), button("✕", () => remove(i), "ghost"))));
    grid = pageGrid({ docs: () => sources.map((f) => f.doc), items, mode: "arrange", names: names().length > 1 });
    gridHost.replaceChildren(grid.el);
  };
  const remove = (i: number) => {
    sources.splice(i, 1);
    // Pages of later files move up one place in the numbering.
    for (let n = items.length - 1; n >= 0; n--) {
      if (items[n].src === i) items.splice(n, 1);
      else if (items[n].src > i) items[n].src--;
    }
    rebuild();
  };
  const gridHost = h("div", {});
  const after = h("div", { hidden: true });
  body.append(h("p", { className: "hint" }, "Files to join. Drag a page to put it where you want it, even between files."), list, gridHost,
    button("Merge into one PDF", () => void run(async () => {
      if (sources.length < 2) throw new Error("Choose at least two PDFs.");
      const out = await pdf.assemble(sources.map((f) => f.bytes), items);
      const title = `${base(sources[0].name)} merged.pdf`;
      await save(title, out);
      after.replaceChildren(h("p", { className: "hint" }, "Merged. Want to change the order or remove pages in the result?"), button("Organize the merged file", () => give("organize", title, out), "ghost"));
      after.hidden = false;
    }), "main"), after);
  root.append(drop(".pdf", true, (files) => void run(async () => {
    for (const file of files) {
      const bytes = await bytesOf(file);
      const doc = await openPdf(bytes);
      sources.push({ name: file.name, bytes, doc });
      items.push(...allPages([{ doc, label: file.name }]).map((p) => ({ ...p, src: sources.length - 1 })));
    }
    after.hidden = true;
    rebuild();
  })), body);
}

/** Split: see the pages, click the ones wanted, and say how to cut them. */
const splitTool = onePdf(({ name, bytes, doc }, body) => {
  const items = allPages([{ doc, label: name }]);
  const how = select([
    ["one", "The pages I chose, in one new file"],
    ["each", "Each page I chose, as its own file"],
    ["every", "Every page as its own file"],
    ["ranges", "Page numbers I type (like 1-2,3)"],
  ]);
  const spec = text({ placeholder: `1-2,3 (of ${doc.numPages})` });
  const typed = field("Pages (each part becomes a file)", spec);
  typed.hidden = true;
  how.addEventListener("change", () => (typed.hidden = how.value !== "ranges"));
  const grid = pageGrid({ docs: () => [doc], items, mode: "pick" });
  body.append(grid.el, field("Split", how), typed, button("Split", () =>
    void run(async () => {
      const chosen = grid.picked();
      let groups: number[][];
      if (how.value === "every") groups = Array.from({ length: doc.numPages }, (_, i) => [i]);
      else if (how.value === "ranges") groups = pdf.ranges(spec.value, doc.numPages);
      else {
        if (!chosen.length) throw new Error("Click the pages you want first.");
        groups = how.value === "each" ? chosen.map((i) => [i]) : [chosen];
      }
      for (const [i, out] of (await pdf.split(bytes, groups)).entries()) await save(`${base(name)} ${groups.length === 1 ? "pages" : `part ${i + 1}`}.pdf`, out);
    }), "main"));
});

/** Organize: every page as a thumbnail; drag to move, turn or remove, then save. */
const organizeTool = onePdf(({ name, bytes, doc }, body) => {
  const items = allPages([{ doc, label: name }]);
  const grid = pageGrid({ docs: () => [doc], items, mode: "arrange" });
  body.append(grid.el, button("Save PDF", () => void run(async () => save(`${base(name)} organized.pdf`, await pdf.organize(bytes, items))), "main"));
}, "organize");

/** A pad to sign on with the mouse, or a photo of a signature with its white removed. */
function signaturePad() {
  const pad = h("canvas", { width: 600, height: 200, className: "pad" });
  const g = pad.getContext("2d", { willReadFrequently: true })!;
  let drawing = false;
  let used = false;
  const point = (e: PointerEvent): [number, number] => {
    const r = pad.getBoundingClientRect();
    return [((e.clientX - r.left) * pad.width) / r.width, ((e.clientY - r.top) * pad.height) / r.height];
  };
  pad.addEventListener("pointerdown", (e) => {
    drawing = used = true;
    pad.setPointerCapture(e.pointerId);
    Object.assign(g, { lineWidth: 4, lineCap: "round", lineJoin: "round", strokeStyle: "#10206b" });
    g.beginPath();
    g.moveTo(...point(e));
  });
  pad.addEventListener("pointermove", (e) => drawing && (g.lineTo(...point(e)), g.stroke()));
  pad.addEventListener("pointerup", () => (drawing = false));
  const clear = () => (g.clearRect(0, 0, pad.width, pad.height), (used = false));
  async function load(file: File) {
    const image = await createImageBitmap(file);
    clear();
    const scale = Math.min(pad.width / image.width, pad.height / image.height);
    g.drawImage(image, 0, 0, image.width * scale, image.height * scale);
    const pixels = g.getImageData(0, 0, pad.width, pad.height);
    for (let i = 0; i < pixels.data.length; i += 4) if (pixels.data[i] * 0.3 + pixels.data[i + 1] * 0.59 + pixels.data[i + 2] * 0.11 > 165) pixels.data[i + 3] = 0;
    g.putImageData(pixels, 0, 0);
    used = true;
  }
  /** Only the inked part, so the signature fills the box it is given. */
  async function png() {
    if (!used) throw new Error("Sign in the white box first, or add a photo of the signature.");
    const { data } = g.getImageData(0, 0, pad.width, pad.height);
    let [left, top, right, bottom] = [pad.width, pad.height, 0, 0];
    for (let y = 0; y < pad.height; y++) for (let x = 0; x < pad.width; x++) if (data[(y * pad.width + x) * 4 + 3] > 20) (left = Math.min(left, x)), (right = Math.max(right, x)), (top = Math.min(top, y)), (bottom = Math.max(bottom, y));
    if (right <= left) throw new Error("The signature is empty.");
    const cut = h("canvas", { width: right - left + 1, height: bottom - top + 1 });
    cut.getContext("2d")!.drawImage(pad, left, top, cut.width, cut.height, 0, 0, cut.width, cut.height);
    return encode(cut, "png");
  }
  return { el: h("div", {}, pad, h("div", { className: "row wrap" }, button("Clear", clear, "ghost"), field("Or use a photo of the signature", h("input", { type: "file", accept: "image/*", onchange: (e: Event) => void run(() => load((e.target as HTMLInputElement).files![0])) })))), png };
}

const signTool = onePdf(({ name, bytes, doc }, body) => {
  const pad = signaturePad();
  let spot: { box: Box; page: number } | null = null;
  const every = tick("Sign every page in the same place");
  const viewer = pageViewer(doc, (box, page) => ((spot = { box, page }), viewer.refresh()), (layer, page) => {
    if (!spot || (spot.page !== page && !every.input.checked)) return;
    const mark = h("div", { className: "found chosen" }, "Signature here");
    setBox(mark, spot.box);
    layer.append(mark);
  });
  every.input.addEventListener("change", viewer.refresh);
  body.append(h("h3", {}, "1. Your signature"), pad.el, h("h3", {}, "2. Drag a box where it should go"), viewer.el, every.row, button("Sign and save", () =>
    void run(async () => {
      if (!spot) throw new Error("Drag a box on the page where the signature should go.");
      const pages = every.input.checked ? Array.from({ length: doc.numPages }, (_, i) => i) : [spot.page];
      await save(`${base(name)} signed.pdf`, await pdf.sign(bytes, await pad.png(), spot.box, pages));
    }), "main"));
});

const watermarkTool = onePdf(({ name, bytes }, body) => {
  const words = text({ value: "COPY", maxLength: 60 });
  const opacity = range(5, 80, 25, 5);
  const big = range(20, 120, 60, 5);
  const diagonal = tick("Slanted across the page", true);
  body.append(field("Words (English)", words), field("How dark", opacity), field("Size", big), diagonal.row, button("Add watermark", () =>
    void run(async () => save(`${base(name)} watermarked.pdf`, await pdf.watermark(bytes, { text: words.value, opacity: Number(opacity.value) / 100, size: Number(big.value), diagonal: diagonal.input.checked }))), "main"));
});

const numbersTool = onePdf(({ name, bytes }, body) => {
  const where = select([["bottom-centre", "Bottom middle"], ["bottom-right", "Bottom right"], ["bottom-left", "Bottom left"], ["top-centre", "Top middle"], ["top-right", "Top right"], ["top-left", "Top left"]]);
  const style = select([["n", "1, 2, 3"], ["page-n", "Page 1"], ["n-of-total", "1 of 10"]]);
  const start = h("input", { type: "number", value: "1", min: "0" });
  body.append(field("Where", where), field("Looks like", style), field("Start at", start), button("Number the pages", () =>
    void run(async () => save(`${base(name)} numbered.pdf`, await pdf.numberPages(bytes, { place: where.value as pdf.NumberPlace, style: style.value as "n", start: Number(start.value) || 0 }))), "main"));
});

const cropTool = onePdf(({ name, bytes, doc }, body) => {
  let area: { box: Box; page: number } | null = null;
  const every = tick("Crop every page the same way", true);
  const viewer = pageViewer(doc, (box, page) => ((area = { box, page }), viewer.refresh()), (layer, page) => {
    if (!area || (area.page !== page && !every.input.checked)) return;
    const mark = h("div", { className: "found chosen" });
    setBox(mark, area.box);
    layer.append(mark);
  });
  every.input.addEventListener("change", viewer.refresh);
  body.append(h("p", {}, "Drag a box around the part to keep."), viewer.el, every.row, button("Crop and save", () =>
    void run(async () => {
      if (!area) throw new Error("Drag a box around the part to keep.");
      await save(`${base(name)} cropped.pdf`, await pdf.crop(bytes, area.box, every.input.checked ? undefined : area.page));
    }), "main"));
});

/** Finds the blanks on a PDF's pages. */
async function findBlanks(doc: Doc) {
  const all: Field[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const words: Word[] = (content.items as { str: string; width: number; transform: number[] }[]).map((item) => {
      const t = pdfjs.Util.transform(viewport.transform, item.transform);
      const tall = Math.hypot(t[2], t[3]) / viewport.height;
      return { text: item.str, x: t[4] / viewport.width, y: t[5] / viewport.height - tall, w: item.width / viewport.width, h: tall };
    });
    const { canvas } = await pageCanvas(doc, i, { width: 1000 });
    const drawn = pdf.blanksInPicture(canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height), i);
    all.push(...pdf.mergeFields(pdf.blanksInText(words, i), drawn));
  }
  return all;
}

const formsTool = onePdf(async ({ name, bytes, doc }, body) => {
  const entries = await pdf.readForm(bytes);

  if (entries.length) {
    const answers: Record<string, () => string> = {};
    const lock = tick("Lock the answers (nobody can change them after)");
    const rows = entries.map((e) => {
      if (e.type === "check") {
        const box = tick(e.name, !!e.value);
        answers[e.name] = () => (box.input.checked ? "yes" : "");
        return box.row;
      }
      const input = e.type === "choice" ? select([["", "—"], ...e.options!.map((o) => [o, o] as [string, string])], e.value) : text({ value: e.value });
      answers[e.name] = () => input.value;
      return field(e.name, input);
    });
    body.append(h("p", {}, `This PDF already has ${entries.length} boxes. Fill them in here (English letters).`), h("div", { className: "answers" }, ...rows), lock.row, button("Save filled form", () =>
      void run(async () => save(`${base(name)} filled.pdf`, await pdf.fillForm(bytes, Object.fromEntries(Object.entries(answers).map(([k, get]) => [k, get()])), lock.input.checked))), "main"));
    return;
  }

  say("Looking for blanks…");
  const fields = await findBlanks(doc);
  say("");
  const kind = select([["text", "A box to type in"], ["check", "A tick box"]]);
  const count = h("p", {});
  const tell = () => (count.textContent = `${fields.length} box${fields.length === 1 ? "" : "es"}. Click a box to remove it. Drag on the page to add one.`);
  const viewer = pageViewer(doc, (box, page) => (fields.push({ ...box, page, type: kind.value as "text" }), tell(), viewer.refresh()), (layer, page) => {
    for (const f of fields.filter((f) => f.page === page)) {
      const mark = h("button", { type: "button", className: "found", title: "Remove this box", onclick: () => (fields.splice(fields.indexOf(f), 1), tell(), viewer.refresh()) });
      setBox(mark, f);
      layer.append(mark);
    }
  });
  tell();
  body.append(count, field("New boxes are", kind), viewer.el, button("Make fillable PDF", () => void run(async () => save(`${base(name)} fillable.pdf`, await pdf.makeFillable(bytes, fields))), "main"));
});

/** A PDF (or a web page) from a link: see the pages first, then save it or print it. */
function linkTool(root: HTMLElement) {
  const url = text({ placeholder: "https://example.com/file.pdf" });
  const out = h("div", { hidden: true });
  const nameOf = (address: string) => {
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(address) ? address : `https://${address}`);
      const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "").replace(/\.(pdf|html?)$/i, "");
      return (last || u.hostname).slice(0, 60);
    } catch {
      return "From a link";
    }
  };
  const show = () =>
    run(async () => {
      if (!window.tools.fetchUrl) throw new Error("Adding from a link works in the PrintLey Windows app.");
      const address = url.value.trim();
      if (!address) throw new Error("Paste the link first.");
      say("Fetching the link…");
      const got = await window.tools.fetchUrl(address);
      let bytes = got.bytes;
      // A PDF file is used as it is; a web page is turned into a PDF.
      const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
      if (!isPdf) {
        if (!/html|text/i.test(got.type)) throw new Error("That link isn't a PDF or a web page.");
        say("Turning the page into a PDF…");
        bytes = await window.tools.htmlToPdf({ url: address });
      }
      const doc = await openPdf(bytes);
      const name = nameOf(address);
      const items = allPages([{ doc, label: name }]);
      const grid = pageGrid({ docs: () => [doc], items, mode: "arrange" });
      const plan = () => pdf.organize(bytes, items);
      out.replaceChildren(
        h("p", { className: "hint" }, `${name} · ${doc.numPages} page${doc.numPages === 1 ? "" : "s"} · ${size(bytes.length)}. Remove any pages you don't want, then:`),
        grid.el,
        h("div", { className: "row" },
          button("Create PDF", () => void run(async () => save(`${name}.pdf`, await plan())), "main"),
          button("Print it", () => void run(async () => give("studio", `${name}.pdf`, await plan())), "ghost")),
        h("p", { className: "hint" }, "Pages that need a login or a payment can't be saved. Only what the link shows to anyone is used."),
      );
      out.hidden = false;
      say("");
    });
  root.append(field("A link to a PDF or a web page", url), button("Show a preview", () => void show(), "main"), out);
  url.addEventListener("keydown", (e) => e.key === "Enter" && void show());
}

function htmlTool(root: HTMLElement) {
  const url = text({ placeholder: "https://example.com/page" });
  const store = async (source: { url?: string; file?: string }, title: string) => save(`${title}.pdf`, await window.tools.htmlToPdf(source));
  root.append(
    field("A web address", url),
    button("Save the page as PDF", () => void run(() => store({ url: url.value.trim() }, url.value.replace(/^https?:\/\//, "").split(/[/?#]/)[0] || "Web page")), "main"),
    h("p", { className: "hint" }, "Or turn an HTML file into a PDF:"),
    drop(".html,.htm", false, ([file]) => run(() => store({ file: window.tools.pathOf(file) }, base(file.name)))),
  );
}

/** Protect and unlock both need one file and a password; a locked file can't be previewed. */
function passwordTool(lock: boolean) {
  return (root: HTMLElement) => {
    let chosen: File | null = null;
    const label = h("p", { className: "hint" });
    const password = h("input", { type: "password", autocomplete: "new-password" });
    const again = h("input", { type: "password", autocomplete: "new-password" });
    const body = h("div", { hidden: true }, label, field(lock ? "New password" : "The PDF's password (leave empty if it opens without one)", password), lock ? field("Type it again", again) : null,
      button(lock ? "Protect with password" : "Remove the password", () =>
        void run(async () => {
          const bytes = await bytesOf(chosen!);
          if (lock) {
            if (password.value.length < 4) throw new Error("Use at least 4 characters.");
            if (password.value !== again.value) throw new Error("The two passwords are different.");
            await save(`${base(chosen!.name)} protected.pdf`, await qpdf(bytes, ["--encrypt", password.value, password.value, "256", "--"]));
          } else await save(`${base(chosen!.name)} unlocked.pdf`, await qpdf(bytes, [`--password=${password.value}`, "--decrypt"]));
          password.value = again.value = "";
        }), "main"),
    );
    root.append(drop(".pdf", false, ([file]) => ((chosen = file), (label.textContent = file.name), (body.hidden = false), say(""))), body);
  };
}

// ── The menu ──

const TOOLS: { group: string; id: string; title: string; about: string; build: (root: HTMLElement) => void }[] = [
  { group: "Scan & pictures", id: "scan", title: "Scan from scanner", about: "Scan with the scanner connected to this computer, then filter, crop, rotate and save as PDF or pictures.", build: pictureTool(true) },
  { group: "Scan & pictures", id: "pictures", title: "Enhance pictures", about: "Make any photo clearer to print, crop and rotate it, and save as PDF or pictures.", build: pictureTool(false) },
  { group: "Scan & pictures", id: "compress-jpg", title: "Compress JPG", about: "Make pictures smaller to send or upload.", build: compressPictures },
  { group: "Scan & pictures", id: "convert-jpg", title: "Convert pictures", about: "Change JPG pictures into PDF, PNG, WEBP or BMP.", build: convertPictures },
  { group: "Print & edit", id: "studio", title: "Print a file", about: "Open a PDF, picture or Word file, change it, and print it.", build: studio },
  { group: "Print & edit", id: "photos", title: "Photo prints", about: "Passport and ID photos, collages and photo sheets from a small print up to A4. Choose pictures, a template and the paper, then print.", build: photos },
  { group: "PDF", id: "merge", title: "Merge PDF", about: "Join several PDFs into one, in the order you choose.", build: mergeTool },
  { group: "PDF", id: "split", title: "Split PDF", about: "Cut a PDF into several files.", build: splitTool },
  { group: "PDF", id: "organize", title: "Organize pages", about: "Move, turn or remove pages.", build: organizeTool },
  { group: "PDF", id: "compress", title: "Compress PDF", about: "Make a PDF smaller.", build: compressPdf },
  { group: "PDF", id: "convert", title: "Convert PDF", about: "Change a PDF into pictures, Word or text.", build: convertPdf },
  { group: "PDF", id: "ocr", title: "OCR PDF", about: "Read the words in a scanned PDF or photo, so they can be searched and copied.", build: ocr },
  { group: "PDF", id: "crop", title: "Crop PDF", about: "Cut away the edges of pages.", build: cropTool },
  { group: "Add to a PDF", id: "sign", title: "Sign PDF", about: "Put your signature on a PDF.", build: signTool },
  { group: "Add to a PDF", id: "watermark", title: "Watermark", about: "Write words across every page.", build: watermarkTool },
  { group: "Add to a PDF", id: "numbers", title: "Page numbers", about: "Number every page.", build: numbersTool },
  { group: "Add to a PDF", id: "forms", title: "PDF forms", about: "Fill in a form, or turn the blanks of any form into boxes you can type in.", build: formsTool },
  { group: "More", id: "link", title: "PDF from a link", about: "Paste a link to a PDF or a web page, look at its pages, then save it as a PDF or print it.", build: linkTool },
  { group: "More", id: "html", title: "HTML to PDF", about: "Save a web page or HTML file as a PDF.", build: htmlTool },
  { group: "More", id: "protect", title: "Protect PDF", about: "Add a password to a PDF.", build: passwordTool(true) },
  { group: "More", id: "unlock", title: "Unlock PDF", about: "Remove the password from a PDF when you know it.", build: passwordTool(false) },
];

/** Tools PrintLey has switched off for this shop. */
let off: string[] = [];
const allowed = () => TOOLS.filter((t) => !off.includes(t.id));

/** The first page of the Tools window: every tool as a tile, in its group. */
function showTiles() {
  say("");
  for (const b of $("menu").querySelectorAll("button")) b.setAttribute("aria-current", String(b.dataset.id === "all"));
  const groups = [...new Set(allowed().map((t) => t.group))];
  $("tool").replaceChildren(
    h("h1", {}, "All tools"),
    h("p", { className: "about" }, "Choose what you want to do."),
    ...groups.map((g) =>
      h("section", { className: "tile-group" },
        h("h2", {}, g),
        h("div", { className: "tiles" },
          ...allowed().filter((t) => t.group === g).map((t) =>
            h("button", { type: "button", className: "tile", onclick: () => !busy() && (location.hash = t.id) },
              h("span", { className: "tile-icon", "aria-hidden": "true" }, t.title.slice(0, 1)),
              h("strong", {}, t.title),
              h("small", {}, t.about),
            )),
        ),
      )),
  );
}

function openTool(id: string) {
  if (id === "all" || id === "") return showTiles();
  const tool = allowed().find((t) => t.id === id) ?? allowed()[0];
  say("");
  if (!tool) return $("tool").replaceChildren(h("h1", {}, "Tools are switched off"), h("p", { className: "about" }, "PrintLey has switched these tools off for your shop. Contact PrintLey support to turn them on."));
  for (const b of $("menu").querySelectorAll("button")) b.setAttribute("aria-current", String(b.dataset.id === tool.id));
  const root = h("div", {});
  $("tool").replaceChildren(h("h1", {}, tool.title), h("p", { className: "about" }, tool.about), root);
  tool.build(root);
}

function buildMenu() {
  let group = "";
  $("menu").replaceChildren(h("button", { type: "button", "data-id": "all", onclick: () => !busy() && (location.hash = "all") }, "All tools"));
  for (const tool of allowed()) {
    if (tool.group !== group) $("menu").append(h("h2", {}, (group = tool.group)));
    $("menu").append(h("button", { type: "button", "data-id": tool.id, onclick: () => !busy() && openTool(tool.id) }, tool.title));
  }
}
const showFolder = (folder: string) => ($("folder").textContent = folder);
$("change-folder").addEventListener("click", () => void window.tools.chooseFolder().then(showFolder));
$("open-folder").addEventListener("click", () => void window.tools.openFolder());
// A file dropped beside the drop area must not replace the window.
for (const type of ["dragover", "drop"]) document.addEventListener(type, (e) => e.preventDefault());
// The phone app, the website's tiles and the Windows app name the tool in the address.
window.addEventListener("hashchange", () => !busy() && openTool(location.hash.slice(1)));
window.tools.info().then(
  (i) => {
    off = i.off ?? [];
    brand.premium = i.premium === true;
    showFolder(i.folder);
    buildMenu();
    openTool(location.hash.slice(1) || "all");
  },
  (e) => say((e as Error).message, "bad"),
);
