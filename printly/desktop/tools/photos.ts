/**
 * "Photo prints": pictures onto a sheet of photo paper, from a small print up to A4.
 * Boxes of equal size (1 to 25 to a sheet), passport and ID sizes, collages, or a template you made.
 * Choose how many times each picture is wanted, or let one picture fill every box; click a box to swap its picture.
 * Everything happens on this computer; nothing is uploaded.
 */
import { PDFDocument, rgb } from "@cantoo/pdf-lib";
import * as bridge from "./bridge.ts";
import logoUrl from "./wordmark.png";
import { assign, cleanOwn, COLLAGES, COUNTS, crop, equalBoxes, gridBoxes, ownBoxes, PHOTO_SIZES, SHEETS, shareBoxes, sizedBoxes } from "./photos-model.ts";
import type { Cell, OwnTemplate } from "./photos-model.ts";
import { base, brand, button, field, h, run, save, say, select, size, tick } from "./ui.ts";
import type { PrinterRow, PrintSettings } from "./ui.ts";

const KEY = "printley-photo-templates";
/** Sheets the printer settings know by name: photo papers, and the plain papers. */
const PHOTO_PAPERS = new Set(["3.5x5", "4x6", "5x7", "6x8", "8x10"]);
const PLAIN_PAPERS = new Set(["A4", "A5"]);
const mmPt = (mm: number) => (mm * 72) / 25.4;

interface Picture { name: string; bitmap: ImageBitmap; times: number }

export function photos(root: HTMLElement) {
  const pictures: Picture[] = [];
  let sheetId = "4x6";
  let custom = { w: 100, h: 150 };
  let landscape = false;
  let template = "s:passport";
  let boxSize = { w: 35, h: 45 };
  let grid = { cols: 2, rows: 3 };
  let margin = 4, gap = 2;
  let mode: "fill" | "fit" = "fill";
  let repeat = true;
  /** A sideways picture in an upright box (or the other way round) is turned to fill it, so the box shows as much of it as possible. */
  let turnToFit = true;
  let guides = true;
  let current = 0;
  /** Boxes the person changed by hand: "sheet:box" → picture, or null for empty. */
  let manual = new Map<string, number | null>();
  let own: OwnTemplate[] = [];
  try { own = cleanOwn(JSON.parse(localStorage.getItem(KEY) ?? "[]")); } catch { /* none kept yet */ }
  let abilities = { printers: false, word: false };
  let printers: PrinterRow[] | null = null;
  const printValues = { printer: "", copies: "1", colour: "colour", media: "photo-glossy", quality: "high", layout: "auto" };

  // ── The sheet and its boxes ──

  const sheet = () => {
    const s = SHEETS.find((x) => x.id === sheetId)!;
    const [w, h] = sheetId === "custom" ? [custom.w, custom.h] : [s.w, s.h];
    return landscape ? { w: h, h: w, id: sheetId } : { w, h, id: sheetId };
  };
  function boxes(): Cell[] {
    const { w, h } = sheet();
    const [kind, value] = [template.split(":")[0], template.slice(template.indexOf(":") + 1)];
    if (kind === "n") return equalBoxes(w, h, Number(value), margin, gap);
    if (kind === "s") { const p = PHOTO_SIZES.find((x) => x.id === value)!; return sizedBoxes(w, h, p.w, p.h, margin, gap); }
    if (kind === "c") return shareBoxes(w, h, COLLAGES.find((x) => x.id === value)!.shares, margin, gap);
    if (kind === "size") return sizedBoxes(w, h, boxSize.w, boxSize.h, margin, gap);
    if (kind === "grid") return gridBoxes(w, h, grid.cols, grid.rows, grid.cols * grid.rows, margin, gap);
    if (kind === "own") { const t = own.find((x) => x.name === value); return t ? ownBoxes(t, w, h) : []; }
    return [];
  }
  const plan = () => {
    const cells = boxes();
    const sheets = assign(cells.length, pictures.map((p) => p.times), repeat);
    for (const [key, value] of manual) {
      const [s, b] = key.split(":").map(Number);
      if (sheets[s] && b < cells.length) sheets[s][b] = value !== null && value < pictures.length ? value : null;
    }
    return { cells, sheets };
  };

  // ── Screen ──

  const list = h("div", { className: "photo-list" });
  const controls = h("div", { className: "photo-controls" });
  const canvas = h("canvas", { className: "photo-sheet" });
  const pager = h("div", { className: "row wrap" });
  const info = h("p", { className: "hint" });
  const printBox = h("div", { className: "printbox" });

  const input = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    input.value = "";
    if (files.length) void run(() => addPictures(files));
  });
  const drop = h("button", { type: "button", className: "drop", onclick: () => input.click() }, h("strong", {}, "Choose pictures"), h("span", {}, "or drag them here: JPG, PNG, HEIC from the camera. Add as many as you like."));
  for (const el of [drop, root]) {
    el.addEventListener("dragover", (e) => (e.preventDefault(), drop.classList.add("over")));
    el.addEventListener("dragleave", () => drop.classList.remove("over"));
  }
  root.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) void run(() => addPictures(files));
  });

  async function addPictures(files: File[]) {
    for (const file of files) {
      if (!file.type.startsWith("image/")) throw new Error(`${file.name}: only pictures can go on a photo sheet.`);
      try {
        pictures.push({ name: file.name, bitmap: await createImageBitmap(file, { imageOrientation: "from-image" }), times: 1 });
      } catch {
        throw new Error(`${file.name}: that picture can't be opened.`);
      }
    }
    say("");
    draw();
  }

  function drawList() {
    list.replaceChildren(
      ...pictures.map((p, i) => {
        const thumb = h("canvas", { width: 56, height: 56 });
        const ctx = thumb.getContext("2d")!;
        const c = crop(p.bitmap.width, p.bitmap.height, { x: 0, y: 0, w: 56, h: 56 }, "fill");
        ctx.drawImage(p.bitmap, c.sx, c.sy, c.sw, c.sh, 0, 0, 56, 56);
        const times = h("input", { type: "number", min: "0", max: "99", value: String(p.times), title: "How many times this picture is printed" });
        times.addEventListener("change", () => ((p.times = Math.min(99, Math.max(0, Math.floor(Number(times.value) || 0)))), (current = 0), draw()));
        return h("div", { className: "photo-row" }, thumb, h("span", { className: "photo-name", title: p.name }, p.name), h("label", {}, "times ", times),
          button("Fill every box", () => ((p.times = Math.max(1, boxes().length)), pictures.forEach((q) => q !== p && (q.times = 0)), draw()), "ghost"),
          button("Remove", () => ((manual = new Map()), pictures.splice(i, 1), draw()), "ghost"));
      }),
    );
  }

  function drawControls() {
    const sheetSel = select(SHEETS.map((s) => [s.id, s.label] as [string, string]), sheetId);
    sheetSel.addEventListener("change", () => ((sheetId = sheetSel.value), (current = 0), (manual = new Map()), draw()));
    const w = h("input", { type: "number", min: "20", max: "297", value: String(custom.w) }), hh = h("input", { type: "number", min: "20", max: "420", value: String(custom.h) });
    for (const el of [w, hh]) el.addEventListener("change", () => ((custom = { w: Math.min(297, Math.max(20, Number(w.value) || 100)), h: Math.min(420, Math.max(20, Number(hh.value) || 150)) }), draw()));
    const turn = tick("Sheet lies sideways", landscape);
    turn.input.addEventListener("change", () => ((landscape = turn.input.checked), (manual = new Map()), draw()));

    const groups: [string, [string, string][]][] = [
      ["Equal boxes", COUNTS.map((n) => [`n:${n}`, n === 1 ? "1 picture on the sheet" : `${n} pictures on the sheet`] as [string, string])],
      ["Photo sizes", [...PHOTO_SIZES.map((p) => [`s:${p.id}`, p.label] as [string, string]), ["size", "Another size…"]]],
      ["Collages", COLLAGES.map((c) => [`c:${c.id}`, c.label] as [string, string])],
      ["Rows and columns", [["grid", "Rows and columns…"]]],
      ...(own.length ? [["My templates", own.map((t) => [`own:${t.name}`, t.name] as [string, string])] as [string, [string, string][]]] : []),
    ];
    const tpl = h("select", {}, ...groups.map(([label, items]) => h("optgroup", { label }, ...items.map(([v, text]) => h("option", { value: v }, text)))));
    tpl.value = template;
    tpl.addEventListener("change", () => ((template = tpl.value), (current = 0), (manual = new Map()), draw()));

    const num = (value: number, min: number, max: number, step: number, on: (n: number) => void) => {
      const el = h("input", { type: "number", min: String(min), max: String(max), step: String(step), value: String(value) });
      el.addEventListener("change", () => (on(Math.min(max, Math.max(min, Number(el.value) || min))), draw()));
      return el;
    };
    const extra: HTMLElement[] = [];
    if (template === "size") extra.push(h("div", { className: "row wrap" }, field("Width (mm)", num(boxSize.w, 10, 300, 0.5, (n) => (boxSize.w = n))), field("Height (mm)", num(boxSize.h, 10, 400, 0.5, (n) => (boxSize.h = n)))));
    if (template === "grid") extra.push(h("div", { className: "row wrap" }, field("Columns", num(grid.cols, 1, 12, 1, (n) => (grid.cols = Math.floor(n)))), field("Rows", num(grid.rows, 1, 12, 1, (n) => (grid.rows = Math.floor(n))))));

    const fit = select([["fill", "Fill the box (trim the edges)"], ["fit", "Show the whole picture"]], mode);
    fit.addEventListener("change", () => ((mode = fit.value as "fill" | "fit"), draw()));
    const rep = tick("Fill empty boxes by repeating the pictures", repeat);
    rep.input.addEventListener("change", () => ((repeat = rep.input.checked), draw()));
    const turnTick = tick("Turn pictures to fit the box", turnToFit);
    turnTick.input.addEventListener("change", () => ((turnToFit = turnTick.input.checked), draw()));
    const cut = tick("Thin cutting lines", guides);
    cut.input.addEventListener("change", () => ((guides = cut.input.checked), draw()));

    // Keeping what was just set up, to use again.
    const name = h("input", { type: "text", maxLength: 40, placeholder: "Name, e.g. Studio 6 on A5" });
    const mine = template.startsWith("own:") ? own.find((t) => t.name === template.slice(4)) : undefined;
    const keep = button("Save as my template", () => {
      const label = name.value.trim();
      if (!label) return say("Give the template a name first.", "bad");
      const cells = boxes();
      let made: OwnTemplate | null = null;
      if (template.startsWith("n:") || template === "grid") {
        const cols = new Set(cells.map((c) => c.x.toFixed(2))).size, rows = new Set(cells.map((c) => c.y.toFixed(2))).size;
        made = { name: label, kind: "grid", cols, rows, margin, gap };
      } else if (template.startsWith("s:") || template === "size") {
        const p = template === "size" ? boxSize : PHOTO_SIZES.find((x) => x.id === template.slice(2))!;
        made = { name: label, kind: "sized", w: p.w, h: p.h, margin, gap };
      }
      if (!made) return say("Collages can't be kept yet. Choose equal boxes, a photo size, or rows and columns.", "bad");
      own = [...own.filter((t) => t.name !== label), made];
      localStorage.setItem(KEY, JSON.stringify(own));
      template = `own:${label}`;
      say(`Kept as “${label}”. It is in the list under My templates.`, "good");
      draw();
    }, "ghost");
    const forget = mine ? button("Delete this template", () => ((own = own.filter((t) => t !== mine)), localStorage.setItem(KEY, JSON.stringify(own)), (template = "n:4"), draw()), "ghost") : null;

    controls.replaceChildren(
      h("h3", {}, "1. Pictures"), list, drop, input,
      h("h3", {}, "2. Paper"), field("Paper size", sheetSel),
      ...(sheetId === "custom" ? [h("div", { className: "row wrap" }, field("Width (mm)", w), field("Height (mm)", hh))] : []),
      turn.row,
      h("h3", {}, "3. Boxes"), field("Template", tpl), ...extra,
      h("div", { className: "row wrap" }, field("Edge space (mm)", num(margin, 0, 30, 0.5, (n) => (margin = n))), field("Space between (mm)", num(gap, 0, 30, 0.5, (n) => (gap = n)))),
      field("Picture in the box", fit), turnTick.row, rep.row, cut.row,
      h("div", { className: "row wrap" }, field("Keep this layout", name), keep, ...(forget ? [forget] : [])),
    );
  }

  /** The picture cut to a box, as a canvas at 300 dots per inch (the largest side held to 2400 dots). */
  const cache = new Map<string, HTMLCanvasElement>();
  function render(p: Picture, box: Cell, dpi: number): HTMLCanvasElement {
    const key = `${pictures.indexOf(p)}|${box.w.toFixed(2)}|${box.h.toFixed(2)}|${mode}|${turnToFit}|${dpi}`;
    const found = cache.get(key);
    if (found) return found;
    const scale = Math.min(dpi / 25.4, 2400 / Math.max(box.w, box.h));
    const c = h("canvas", { width: Math.max(1, Math.round(box.w * scale)), height: Math.max(1, Math.round(box.h * scale)) });
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    const wide = (w: number, hh: number) => Math.abs(w / hh - 1) > 0.05 && w > hh;
    const square = (w: number, hh: number) => Math.abs(w / hh - 1) <= 0.05;
    if (turnToFit && !square(p.bitmap.width, p.bitmap.height) && !square(box.w, box.h) && wide(p.bitmap.width, p.bitmap.height) !== wide(box.w, box.h)) {
      // Turned a quarter: the box, seen from the picture's side, is the other way round.
      const turned = { ...box, w: box.h, h: box.w };
      const k = crop(p.bitmap.width, p.bitmap.height, turned, mode);
      ctx.save();
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(p.bitmap, k.sx, k.sy, k.sw, k.sh, (k.dx - turned.w / 2) * scale, (k.dy - turned.h / 2) * scale, k.dw * scale, k.dh * scale);
      ctx.restore();
    } else {
      const k = crop(p.bitmap.width, p.bitmap.height, box, mode);
      ctx.drawImage(p.bitmap, k.sx, k.sy, k.sw, k.sh, k.dx * scale, k.dy * scale, k.dw * scale, k.dh * scale);
    }
    if (cache.size > 300) cache.clear();
    cache.set(key, c);
    return c;
  }

  function drawSheet() {
    const { w, h: hh } = sheet();
    const { cells, sheets } = plan();
    const scale = Math.min(460 / w, 560 / hh);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(hh * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    current = Math.min(current, Math.max(0, sheets.length - 1));
    cells.forEach((box, i) => {
      const which = sheets[current]?.[i] ?? null;
      const x = box.x * scale, y = box.y * scale, bw = box.w * scale, bh = box.h * scale;
      if (which !== null && pictures[which]) ctx.drawImage(render(pictures[which], box, 90), x, y, bw, bh);
      else {
        ctx.fillStyle = "#f4eefa";
        ctx.fillRect(x, y, bw, bh);
        ctx.fillStyle = "#9a7ab5";
        ctx.font = "13px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("empty", x + bw / 2, y + bh / 2);
      }
      ctx.strokeStyle = "#c9a8e0";
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, bw, bh);
    });
    const copies = Math.max(1, Math.floor(Number(printValues.copies) || 1));
    info.textContent = !cells.length
      ? "These boxes don't fit on this paper. Choose a smaller size or a bigger sheet."
      : !pictures.length
        ? "Add pictures to fill the boxes. Click a box to change its picture."
        : `${cells.length} boxes on a sheet · ${sheets.length} sheet${sheets.length === 1 ? "" : "s"} for these pictures${copies > 1 ? `, ${copies} copies of each` : ""}. Click a box to put a different picture in it.`;
    pager.replaceChildren(
      ...(sheets.length > 1
        ? [button("‹", () => ((current = Math.max(0, current - 1)), drawSheet()), "ghost"), h("span", { className: "muted-label" }, `Sheet ${current + 1} of ${sheets.length}`), button("›", () => ((current = Math.min(sheets.length - 1, current + 1)), drawSheet()), "ghost")]
        : []),
    );
  }
  canvas.addEventListener("click", (e) => {
    if (!pictures.length) return;
    const r = canvas.getBoundingClientRect();
    const { w } = sheet();
    const mm = ((e.clientX - r.left) / r.width) * w, mmY = ((e.clientY - r.top) / r.height) * sheet().h;
    const { cells, sheets } = plan();
    const at = cells.findIndex((c) => mm >= c.x && mm <= c.x + c.w && mmY >= c.y && mmY <= c.y + c.h);
    if (at < 0 || !sheets[current]) return;
    const now = sheets[current][at];
    // Round the pictures, then empty, then round again.
    const next = now === null ? 0 : now + 1 >= pictures.length ? null : now + 1;
    manual.set(`${current}:${at}`, next);
    drawSheet();
  });

  async function buildPdf(copies: number): Promise<Uint8Array> {
    const { cells, sheets } = plan();
    if (!cells.length || !sheets.length) throw new Error("There is nothing to print yet. Add pictures and choose boxes that fit the paper.");
    const { w, h: hh } = sheet();
    const doc = await PDFDocument.create();
    // The PrintLey logo at the foot of every sheet, as long as it would not cover a picture.
    const logo = await doc.embedPng(logoUrl.slice(logoUrl.indexOf(",") + 1));
    const lh = 5, lw = (lh * logo.width) / logo.height, lx = (w - lw) / 2, ly = hh - lh - 1.5;
    const free = !brand.premium && !cells.some((c) => c.x < lx + lw + 1 && c.x + c.w > lx - 1 && c.y < ly + lh + 1 && c.y + c.h > ly - 1);
    for (let s = 0; s < sheets.length; s++) {
      const page = doc.addPage([mmPt(w), mmPt(hh)]);
      for (let i = 0; i < cells.length; i++) {
        const which = sheets[s][i];
        const box = cells[i];
        if (which !== null && pictures[which]) {
          const blob = await new Promise<Blob>((ok, no) => render(pictures[which], box, 300).toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/jpeg", 0.93));
          const jpg = await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
          page.drawImage(jpg, { x: mmPt(box.x), y: mmPt(hh - box.y - box.h), width: mmPt(box.w), height: mmPt(box.h) });
        }
        if (guides) page.drawRectangle({ x: mmPt(box.x), y: mmPt(hh - box.y - box.h), width: mmPt(box.w), height: mmPt(box.h), borderColor: rgb(0.7, 0.7, 0.7), borderWidth: 0.25 });
      }
      if (free) {
        page.drawRectangle({ x: mmPt(lx - 1.5), y: mmPt(1.5 - 0.5), width: mmPt(lw + 3), height: mmPt(lh + 1), color: rgb(1, 1, 1), opacity: 0.85 });
        page.drawImage(logo, { x: mmPt(lx), y: mmPt(1.5), width: mmPt(lw), height: mmPt(lh) });
      }
      say(`Getting the sheets ready… ${s + 1} of ${sheets.length}`);
    }
    // Copies are the same sheets again, in order.
    if (copies > 1) {
      const once = await doc.save();
      const all = await PDFDocument.create();
      const source = await PDFDocument.load(once);
      for (let c = 0; c < copies; c++) for (const p of await all.copyPages(source, source.getPageIndices())) all.addPage(p);
      return all.save();
    }
    return doc.save();
  }

  function settings(printer: string, copiesValue: number): PrintSettings {
    const s = sheet();
    const photo = PHOTO_PAPERS.has(s.id) && !landscape ? s.id : "";
    const paper = PLAIN_PAPERS.has(s.id) && !landscape ? s.id : "A4";
    return {
      printer,
      copies: 1,
      colour: printValues.colour !== "bw",
      duplex: "none",
      paper,
      pages: "all",
      actualSize: true,
      media: printValues.media === "plain" ? "plain" : "photo",
      quality: printValues.quality as PrintSettings["quality"],
      finish: printValues.media === "photo-matte" ? "matte" : "glossy",
      ...(photo ? { photoSize: photo } : {}),
      ...(printValues.layout === "border" ? { borderless: false } : printValues.layout === "edge" ? { borderless: true } : {}),
    };
    void copiesValue;
  }

  function drawPrint() {
    const s = sheet();
    const known = (PHOTO_PAPERS.has(s.id) || PLAIN_PAPERS.has(s.id)) && !landscape;
    const listed = (printers ?? []).map((x) => [x.name, x.ready ? x.name : `${x.name} (not ready)`] as [string, string]);
    const printer = select(listed.length ? listed : [["", "No printer"]], printValues.printer || listed[0]?.[0] || "");
    printer.addEventListener("change", () => ((printValues.printer = printer.value), drawPrint()));
    const copies = h("input", { type: "number", min: "1", max: "99", value: printValues.copies });
    copies.addEventListener("change", () => ((printValues.copies = copies.value), drawSheet()));
    const colour = select([["colour", "Colour"], ["bw", "Black & white"]], printValues.colour);
    colour.addEventListener("change", () => (printValues.colour = colour.value));
    const media = select([["photo-glossy", "Photo paper, glossy"], ["photo-matte", "Photo paper, matte"], ["plain", "Plain paper"]], printValues.media);
    media.addEventListener("change", () => (printValues.media = media.value));
    const quality = select([["high", "High quality"], ["normal", "Normal"]], printValues.quality);
    quality.addEventListener("change", () => (printValues.quality = quality.value));
    const layout = select([["auto", "Printer's usual"], ["border", "With a white border"], ["edge", "Edge to edge (borderless)"]], printValues.layout);
    layout.addEventListener("change", () => (printValues.layout = layout.value));
    const withPdf = async (job: (pdf: Uint8Array) => Promise<void>) => job(await buildPdf(Math.min(99, Math.max(1, Math.floor(Number(copies.value) || 1)))));
    printBox.replaceChildren(
      h("h3", {}, "4. Print"),
      ...(abilities.printers
        ? [
            printers === null ? h("p", { className: "hint" }, "Looking for this computer's printers…") : printers.length ? field("Printer", printer) : h("p", { className: "hint" }, "No printers were found on this computer."),
            h("div", { className: "row wrap" }, field("Copies of the sheets", copies), field("Colour", colour)),
            h("div", { className: "row wrap" }, field("Paper type", media), field("Quality", quality), field("Layout", layout)),
            ...(printer.value ? [h("div", { className: "row" }, button("Printer settings…", () => void run(async () => { await bridge.printerSettings(printer.value); }), "ghost"), h("span", { className: "hint" }, "Opens the printer's own window: paper source, borderless, colour and the rest of what it offers."))] : []),
            ...(known ? [] : [h("p", { className: "hint" }, `Load ${s.w} × ${s.h} mm paper if the printer has it. Otherwise the sheet prints at its true size in the middle of A4, and you can cut it out.`)]),
          ]
        : [h("p", { className: "hint" }, "Print opens this computer's print window. To choose paper type and quality here, use the PrintLey Shop Windows app.")]),
      h("div", { className: "row" },
        button(abilities.printers ? "Print" : "Print…", () => void run(() => withPdf(async (pdf) => {
          if (!abilities.printers) {
            bridge.printInBrowser(pdf);
            say("The print window is opening. If it doesn't, press Save PDF and print the file.", "good");
            return;
          }
          if (!printer.value) throw new Error("Choose a printer first.");
          await bridge.printPdf(pdf, settings(printer.value, 1));
          say(`Sent to ${printer.value}.`, "good");
        })), "main"),
        button("Save PDF", () => void run(() => withPdf(async (pdf) => save(`${base(pictures[0]?.name ?? "Photos")} photo sheet.pdf`, pdf))), "ghost"),
      ),
      h("p", { className: "hint" }, pictures.length ? `Sheet file will be about ${size(pictures.length * 400_000 * Math.max(1, plan().sheets.length))}.` : ""),
    );
  }

  let drawn = "";
  function draw() {
    cache.clear();
    drawList();
    drawControls();
    drawSheet();
    drawPrint();
    drawn = template;
    void drawn;
  }

  // The way out: back to Print a file, or (inside the shop window) to the Tools page.
  const embedded = document.body.classList.contains("embed");
  root.append(
    h("div", { className: "row photo-nav" },
      button("← Print a file", () => (location.hash = "studio"), "ghost"),
      embedded ? button("All tools", () => window.parent.postMessage({ printley: "studio", id: 0, op: "goto", tab: "tools" }, location.origin), "ghost") : null,
    ),
    h("div", { className: "photo-wrap" }, controls, h("div", { className: "photo-side" }, canvas, pager, info, printBox)),
  );
  draw();

  void bridge.abilities().then(async (found) => {
    abilities = found;
    drawPrint();
    if (!found.printers) return;
    try {
      printers = await bridge.printers();
      const saved = localStorage.getItem("printley-studio-printer");
      printValues.printer = printers.find((x) => x.name === saved)?.name ?? printers.find((x) => x.ready)?.name ?? printers[0]?.name ?? "";
    } catch (e) {
      printers = [];
      say((e as Error).message, "bad");
    }
    drawPrint();
  });
}
