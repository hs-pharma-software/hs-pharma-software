/**
 * "Print a file": open a PDF, pictures or a Word file from this computer, change
 * the pages (turn, crop, filters, move, copy, remove, change the words) and print.
 * Everything happens on this computer; nothing is uploaded.
 */
import { DEFAULT_LAYOUT, ZOOM } from "../../src/layout.ts";
import * as bridge from "./bridge.ts";
import { encode, FILTERS } from "./picture.ts";
import type { Filter } from "./picture.ts";
import type { Box } from "./pdf.ts";
import { loadLibrary, prepareUrdu } from "./fonts.ts";
import { take } from "./handoff.ts";
import { baseCanvas, blankPage, buildPdf, compose, defaultFamily, isPhotoPaper, isRtl, lookAt, openPdf, PAPERS, pagesOf, sheetOf, textItems } from "./studio-model.ts";
import type { Mark, PageState, PdfDoc, Project, TextEdit, TextItem } from "./studio-model.ts";
import { base, button, bytesOf, field, h, range, run, save, say, select, tick } from "./ui.ts";
import type { PrinterRow, PrintSettings } from "./ui.ts";

const WORD = /\.(docx?|rtf|odt)$/i;
const A4_PT: [number, number] = [595.28, 841.89];

/** Where a point on the picture on screen is on the page as it was stored, and back. Places are shares of width and height. */
const toStored = (p: PageState, u: number, v: number): [number, number] => {
  const c = p.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const a = c.x + u * c.w, b = c.y + v * c.h;
  return p.turns === 0 ? [a, b] : p.turns === 1 ? [b, 1 - a] : p.turns === 2 ? [1 - a, 1 - b] : [1 - b, a];
};
const toScreen = (p: PageState, x: number, y: number): [number, number] => {
  const c = p.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const [a, b] = p.turns === 0 ? [x, y] : p.turns === 1 ? [1 - y, x] : p.turns === 2 ? [1 - x, 1 - y] : [y, 1 - x];
  return [(a - c.x) / c.w, (b - c.y) / c.h];
};

/** The key presses of the Print a file screen that was open before this one. */
let stopKeys: (() => void) | null = null;

type Mode = "none" | "erase" | "brush" | "text" | "title" | "sign" | "watermark";
const INKS = ["#000000", "#d32f2f", "#1565c0", "#2e7d32", "#f9a825", "#ffffff"];
const MODES: [Mode, string][] = [["erase", "Smart eraser"], ["sign", "Sign"], ["watermark", "Watermark"], ["brush", "Brush"], ["text", "Add text"], ["title", "Page title"]];

export function studio(root: HTMLElement) {
  void loadLibrary().then(prepareUrdu);
  const project: Project = { sources: [], pages: [], paper: "same" };
  let at = 0;
  let view: "page" | "paper" = "page";
  let cropping = false;
  let textPoints = 12;
  let mode: Mode = "none";
  const pen = { ink: INKS[0], width: 0.006, eraser: 0.03, text: "", size: 0.04, bold: false, title: "", wmText: "", wmOpacity: 0.25, wmSize: 0.09, wmRepeat: false };
  let placeAt: [number, number] | null = null;
  let signature: { strokes: [number, number][][]; aspect: number } | null = null;
  let abilities = { printers: false, word: false };
  let printers: PrinterRow[] | null = null;
  const history: string[] = [];
  const baseName = () => base(project.sources[0]?.name ?? "File");

  // ── Parts of the screen ──

  const intro = h("div", {});
  const editor = h("div", { className: "studio", hidden: true });
  const thumbs = h("div", { className: "pages" });
  const sheet = h("div", { className: "sheet" });
  const stage = h("div", { className: "stage" }, sheet);
  const tools = h("div", { className: "tools" });
  const printBox = h("div", { className: "printbox" });
  const undoButton = button("Undo", () => undo(), "ghost");
  const pageLabel = h("span", { className: "muted-label" });

  // ── Choosing files ──

  const input = h("input", { type: "file", accept: "application/pdf,.pdf,image/*,.doc,.docx,.rtf,.odt", multiple: true, hidden: true });
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    input.value = "";
    if (files.length) void run(() => addFiles(files));
  });
  const area = h("button", { type: "button", className: "drop", onclick: () => input.click() }, h("strong", {}, "Choose files"), h("span", {}, "or drag them here: PDF, pictures (JPG, PNG) and Word files"));
  for (const el of [area, root]) {
    el.addEventListener("dragover", (e) => (e.preventDefault(), area.classList.add("over")));
    el.addEventListener("dragleave", () => area.classList.remove("over"));
  }
  root.addEventListener("drop", (e) => {
    e.preventDefault();
    area.classList.remove("over");
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) void run(() => addFiles(files));
  });
  intro.append(
    area,
    input,
    h("p", { className: "hint" }, "Open a file from this computer, change its pages, then print it. You can add more files afterwards."),
    h("div", { className: "row" }, button("Photo prints", () => (location.hash = "photos"), "main"), h("span", { className: "hint" }, "Passport and ID photos, collages and photo sheets, from a small print up to A4.")),
  );

  async function addFiles(files: File[]) {
    const first = project.pages.length;
    for (const file of files) {
      let bytes: Uint8Array = await bytesOf(file);
      let name = file.name;
      if (WORD.test(name)) {
        if (!abilities.word) throw new Error("Word files can be opened in the PrintLey Shop Windows app. Or save the file as a PDF in Word and open that.");
        say(`Turning ${name} into a PDF…`);
        bytes = await bridge.wordToPdf(name, bytes);
        name = `${base(name)}.pdf`;
      }
      const id = project.sources.length;
      if (/\.pdf$/i.test(name) || file.type === "application/pdf" || (bytes[0] === 0x25 && bytes[1] === 0x50)) {
        const doc: PdfDoc = await openPdf(bytes);
        project.sources.push({ kind: "pdf", name, doc, bytes });
      } else if (file.type.startsWith("image/")) {
        project.sources.push({ kind: "image", name, bitmap: await createImageBitmap(file, { imageOrientation: "from-image" }) });
      } else {
        throw new Error(`${name}: that kind of file can't be opened here.`);
      }
      remember();
      project.pages.push(...(await pagesOf(project.sources[id], id)));
    }
    at = Math.min(first, project.pages.length - 1);
    say("");
    show(true);
  }

  // A file the portal hands over (from the WhatsApp inbox): it is opened as if it had been chosen here.
  if (window.parent !== window) {
    window.addEventListener("message", (e) => {
      const m = e.data;
      if (e.source !== window.parent || e.origin !== location.origin || !m || m.printley !== "load" || typeof m.name !== "string" || !(m.bytes instanceof Uint8Array || m.bytes instanceof ArrayBuffer)) return;
      void run(() => addFiles([new File([m.bytes], m.name, { type: String(m.type ?? "") })]));
    });
    window.parent.postMessage({ printley: "studio", id: 0, op: "ready" }, location.origin);
  }

  // ── Changing things, with a way back ──

  const snapshot = () => JSON.stringify({ pages: project.pages, paper: project.paper, at });
  function remember() {
    history.push(snapshot());
    if (history.length > 60) history.shift();
  }
  /** Every change goes through here, so Undo can take it back. */
  function change(edit: (page: PageState) => void, all = false) {
    remember();
    for (const p of all ? project.pages : [project.pages[at]]) edit(p);
    show();
  }
  function undo() {
    const last = history.pop();
    if (!last) return;
    const old = JSON.parse(last);
    project.pages = old.pages;
    project.paper = old.paper;
    at = Math.min(old.at, project.pages.length - 1);
    show(true);
  }
  stopKeys?.();
  const keys = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !(e.target as HTMLElement).matches?.("input, textarea, select")) {
      e.preventDefault();
      undo();
    }
  };
  document.addEventListener("keydown", keys);
  stopKeys = () => document.removeEventListener("keydown", keys);

  // ── Showing ──

  let shown = 0;
  let stageReady = true;
  function show(list = false) {
    intro.hidden = project.pages.length > 0;
    editor.hidden = !project.pages.length;
    undoButton.disabled = !history.length;
    if (!project.pages.length) return;
    if (list) drawList();
    else markList();
    drawTools();
    void drawStage();
    pageLabel.textContent = `Page ${at + 1} of ${project.pages.length}`;
  }

  const cropOf = (p: PageState): Box => p.crop ?? { x: 0, y: 0, w: 1, h: 1 };

  async function drawStage() {
    const mine = ++shown;
    stageReady = false;
    const p = project.pages[at];
    if (!p) { stageReady = true; return; }
    const layer = h("div", { className: "layer" });
    let canvas: HTMLCanvasElement;
    if (view === "page") {
      const c = cropOf(p);
      const width = Math.min(3200, 1100 / Math.max(0.25, Math.max(c.w, c.h)));
      canvas = await compose(project, p, width, 1600);
      if (mine !== shown) return;
      layer.classList.toggle("cropping", cropping);
      pageLayer(layer, p);
    } else {
      canvas = await paperPicture(p);
      if (mine !== shown) return;
      paperLayer(layer, p, canvas);
    }
    sheet.replaceChildren(canvas, layer);
    stageReady = true;
  }

  // The page on the paper chosen for printing.
  let content: { key: string; canvas: HTMLCanvasElement } | null = null;
  async function paperPicture(p: PageState, into?: HTMLCanvasElement) {
    const key = JSON.stringify([p.src, p.index, p.turns, p.crop, p.filter, p.brightness, p.contrast, p.intensity, p.texts, p.marks]);
    if (content?.key !== key) content = { key, canvas: await compose(project, p, 1100, 1400) };
    const s = sheetOf(project.paper, p) ?? sheetOf("A4", p)!;
    const scale = 620 / s.width;
    const canvas = into ?? h("canvas", { width: 620, height: Math.round(s.height * scale) });
    const g = canvas.getContext("2d")!;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    const r = s.rect;
    g.save();
    g.beginPath();
    g.rect(0, 0, canvas.width, canvas.height);
    g.clip();
    if (!s.turn) g.drawImage(content.canvas, r.left * scale, r.top * scale, r.width * scale, r.height * scale);
    else {
      g.translate((r.left + r.width / 2) * scale, (r.top + r.height / 2) * scale);
      g.rotate(Math.PI / 2);
      g.drawImage(content.canvas, (-r.height * scale) / 2, (-r.width * scale) / 2, r.height * scale, r.width * scale);
    }
    g.restore();
    return canvas;
  }

  function paperLayer(layer: HTMLElement, p: PageState, canvas: HTMLCanvasElement) {
    let from: { x: number; y: number; ox: number; oy: number; moved: boolean } | null = null;
    layer.style.cursor = "grab";
    layer.addEventListener("pointerdown", (e) => {
      from = { x: e.clientX, y: e.clientY, ox: p.layout.x, oy: p.layout.y, moved: false };
      layer.setPointerCapture(e.pointerId);
      layer.style.cursor = "grabbing";
    });
    layer.addEventListener("pointermove", (e) => {
      if (!from) return;
      if (!from.moved) {
        // The way back is taken from before the first move.
        const [x, y] = [p.layout.x, p.layout.y];
        [p.layout.x, p.layout.y] = [from.ox, from.oy];
        remember();
        [p.layout.x, p.layout.y] = [x, y];
        from.moved = true;
      }
      const r = layer.getBoundingClientRect();
      p.layout.x = Math.max(-1, Math.min(1, from.ox + (e.clientX - from.x) / r.width));
      p.layout.y = Math.max(-1, Math.min(1, from.oy + (e.clientY - from.y) / r.height));
      void paperPicture(p, canvas);
    });
    layer.addEventListener("pointerup", () => ((from = null), (layer.style.cursor = "grab"), drawTools()));
    layer.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        remember();
        p.layout.zoom = Math.max(ZOOM.min, Math.min(ZOOM.max, p.layout.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)));
        void paperPicture(p, canvas);
      },
      { passive: false },
    );
  }

  // ── The page on screen: cropping and changing words ──

  function pageLayer(layer: HTMLElement, p: PageState) {
    const mark = h("div", { className: "found hover", hidden: true });
    const outline = h("div", { className: "marquee", hidden: true });
    layer.append(mark, outline);
    const point = (e: MouseEvent): [number, number] => {
      const r = layer.getBoundingClientRect();
      return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
    };
    const place = (el: HTMLElement, x: number, top: number, w: number, hh: number) => {
      const corners = [toScreen(p, x, top), toScreen(p, x + w, top + hh)];
      const [x0, x1] = [Math.min(corners[0][0], corners[1][0]), Math.max(corners[0][0], corners[1][0])];
      const [y0, y1] = [Math.min(corners[0][1], corners[1][1]), Math.max(corners[0][1], corners[1][1])];
      Object.assign(el.style, { left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` });
    };

    // Brush and smart eraser: a line is drawn with the mouse, and is kept when the button is let go.
    const preview = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    preview.setAttribute("class", "draw");
    preview.setAttribute("viewBox", "0 0 1 1");
    preview.setAttribute("preserveAspectRatio", "none");
    const trace = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    preview.append(trace);
    layer.append(preview);
    let ink: [number, number][] | null = null;
    layer.addEventListener("pointerdown", (e) => {
      if (cropping || (mode !== "erase" && mode !== "brush")) return;
      ink = [point(e)];
      layer.setPointerCapture(e.pointerId);
      const r = layer.getBoundingClientRect();
      const c = cropOf(p);
      const across = p.turns % 2 ? r.height / c.h : r.width / c.w;
      const px = Math.max(1, (mode === "erase" ? pen.eraser : pen.width) * across);
      trace.setAttribute("style", `fill:none;vector-effect:non-scaling-stroke;stroke:${mode === "erase" ? "rgba(21,101,192,.35)" : pen.ink};stroke-linecap:round;stroke-linejoin:round;stroke-width:${px}px`);
      trace.setAttribute("points", "");
    });
    layer.addEventListener("pointermove", (e) => {
      if (!ink) return;
      ink.push(point(e));
      trace.setAttribute("points", ink.map(([a, b]) => `${a},${b}`).join(" "));
    });
    layer.addEventListener("pointerup", () => {
      if (!ink) return;
      const line = ink;
      ink = null;
      trace.setAttribute("points", "");
      const pts = line.map(([a, b]) => toStored(p, a, b));
      if (mode === "erase") change((page) => page.marks.push({ k: "erase", pts, w: pen.eraser }));
      else change((page) => page.marks.push({ k: "stroke", pts, colour: pen.ink, w: pen.width }));
    });
    // Words and signature: a click chooses where they go.
    const spot = h("div", { className: "found spot", hidden: true });
    layer.append(spot);
    const showSpot = () => {
      spot.hidden = !placeAt || (mode !== "text" && mode !== "sign");
      if (!placeAt || spot.hidden) return;
      const [a, b] = toScreen(p, placeAt[0], placeAt[1]);
      Object.assign(spot.style, { left: `${a * 100}%`, top: `${b * 100}%`, width: "18px", height: "18px", marginLeft: "-9px", marginTop: "-9px", borderRadius: "50%" });
    };
    showSpot();
    layer.addEventListener("click", (e) => {
      if (cropping || (mode !== "text" && mode !== "sign")) return;
      const [a, b] = point(e);
      placeAt = toStored(p, a, b);
      showSpot();
    });

    // A rectangle dragged over the page crops it.
    let from: [number, number] | null = null;
    layer.addEventListener("pointerdown", (e) => {
      if (!cropping) return;
      from = point(e);
      layer.setPointerCapture(e.pointerId);
    });
    const dragged = (to: [number, number]) => ({ x: Math.min(from![0], to[0]), y: Math.min(from![1], to[1]), w: Math.abs(to[0] - from![0]), h: Math.abs(to[1] - from![1]) });
    layer.addEventListener("pointermove", (e) => {
      if (cropping && from) {
        const b = dragged(point(e));
        outline.hidden = false;
        Object.assign(outline.style, { left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });
        return;
      }
      if (cropping || mode !== "none") return;
      const [u, v] = point(e);
      void hit(p, u, v).then((found) => {
        mark.hidden = !found;
        layer.style.cursor = found ? "text" : "";
        if (found) place(mark, found.x, found.top, found.w, found.h);
      });
    });
    layer.addEventListener("pointerup", (e) => {
      if (!cropping || !from) return;
      const b = dragged(point(e));
      from = null;
      outline.hidden = true;
      if (b.w < 0.02 || b.h < 0.02) return;
      cropping = false;
      change((page) => {
        const old = cropOf(page);
        page.crop = { x: old.x + b.x * old.w, y: old.y + b.y * old.h, w: b.w * old.w, h: b.h * old.h };
      });
    });
    layer.addEventListener("dblclick", (e) => {
      if (cropping || mode !== "none") return;
      const [u, v] = point(e);
      void hit(p, u, v).then((found) => edit(layer, p, found, u, v));
    });
  }

  /** The text under a point: words already changed first, then the page's own lines. */
  async function hit(p: PageState, u: number, v: number): Promise<(TextItem & { edit?: TextEdit }) | null> {
    const [x, y] = toStored(p, u, v);
    const inside = (t: { x: number; top: number; w: number; h: number }) => x >= t.x && x <= t.x + Math.max(t.w, 0.01) && y >= t.top && y <= t.top + t.h;
    const mine = p.texts.find(inside);
    if (mine) return { ...mine, edit: mine };
    const found = (await textItems(project, p)).find(inside);
    if (!found) return null;
    // Lines that were replaced are covered by the new words.
    return p.texts.some((t) => t.orig !== undefined && Math.abs(t.base - found.base) < 0.002 && t.x <= found.x + found.w && t.x + t.w >= found.x) ? null : found;
  }

  async function edit(layer: HTMLElement, p: PageState, found: (TextItem & { edit?: TextEdit }) | null, u: number, v: number) {
    const at0 = at;
    const size = found ? found.size : textPoints / p.h;
    const [sx, sy] = toStored(p, u, v);
    const spot = found ?? { x: sx, top: sy - size * 0.6, w: 0.3, h: size * 1.25, base: sy + size * 0.3, size, text: "", family: defaultFamily(), bold: false, italic: false };
    const [a, b] = toScreen(p, spot.x, spot.top);
    const [a2, b2] = toScreen(p, spot.x + spot.w, spot.top + spot.h);
    const box = layer.getBoundingClientRect();
    const high = Math.abs(b2 - b) * box.height;
    const box2 = h("input", { type: "text", className: "inline-edit", value: found?.text ?? "" });
    Object.assign(box2.style, { left: `${Math.min(a, a2) * 100}%`, top: `${Math.min(b, b2) * 100}%`, minWidth: `${Math.max(Math.abs(a2 - a) * 100, 8)}%`, height: `${Math.max(high, 20)}px`, font: `${spot.bold ? "bold " : ""}${Math.max(11, high * 0.8)}px ${spot.family}` });
    box2.dir = isRtl(box2.value) ? "rtl" : "auto";
    layer.append(box2);
    box2.focus();
    box2.select();
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      box2.remove();
      const text = box2.value;
      if (!keep || at0 !== at) return;
      const existing = found?.edit;
      if (existing) {
        if (text === existing.text) return;
        change((page) => {
          const t = page.texts.find((x) => x.x === existing.x && x.base === existing.base)!;
          if (t.orig !== undefined && text === t.orig) page.texts = page.texts.filter((x) => x !== t);
          else if (t.orig === undefined && !text) page.texts = page.texts.filter((x) => x !== t);
          else t.text = text;
        });
      } else if (found) {
        if (text === found.text) return;
        void baseCanvas(project, p, 1100).then((picture) => {
          if (at0 !== at) return;
          const look = lookAt(picture, found);
          change((page) => page.texts.push({ x: found.x, top: found.top, w: found.w, h: found.h, base: found.base, size: found.size, text, orig: found.text, family: found.family, bold: found.bold, italic: found.italic, ...look }));
        });
      } else if (text.trim()) {
        const probe = document.createElement("canvas").getContext("2d")!;
        probe.font = `${spot.size * p.h}px ${defaultFamily()}`;
        const wide = probe.measureText(text).width / p.w;
        change((page) => page.texts.push({ x: isRtl(text) ? Math.max(0, spot.x - wide) : spot.x, top: spot.top, w: wide, h: spot.h, base: spot.base, size: spot.size, text, family: defaultFamily(), bold: false, italic: false, colour: "#000", cover: "#fff" }));
      }
    };
    box2.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    box2.addEventListener("blur", () => finish(true));
  }

  // ── The list of pages ──

  // Thumbnails are drawn one at a time, the page on screen first, so the editor stays responsive on big files.
  const thumbQueue: HTMLElement[] = [];
  let thumbBusy = false;
  const idle = () => new Promise<void>((r) => setTimeout(r, 16));
  async function thumbNext() {
    if (thumbBusy) return;
    thumbBusy = true;
    try {
      let waited = 0;
      while (thumbQueue.length) {
        // Wait (at most about 3 s) for the open page to be drawn first.
        if (!stageReady && waited++ < 180) { await idle(); continue; }
        waited = 0;
        // The one nearest the open page goes first.
        thumbQueue.sort((a, b) => Math.abs(Number(a.dataset.n) - at) - Math.abs(Number(b.dataset.n) - at));
        const el = thumbQueue.shift()!;
        const p = project.pages[Number(el.dataset.n)];
        if (!p || !el.isConnected) continue;
        const frame = el.querySelector(".frame");
        if (!frame) continue;
        try { frame.replaceChildren(await compose(project, p, 260, 260)); } catch { /* the page stays as a dot until it is drawn again */ }
        await idle();
      }
    } finally { thumbBusy = false; }
  }
  const watching = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const el = entry.target as HTMLElement;
      if (entry.isIntersecting) {
        watching.unobserve(el);
        thumbQueue.push(el);
      }
    }
    void thumbNext();
  }, { rootMargin: "200px" });

  function drawList() {
    watching.disconnect();
    thumbQueue.length = 0;
    let dragging = -1;
    thumbs.replaceChildren(
      ...project.pages.map((p, n) => {
        const fig = h("figure", { className: n === at ? "page current" : "page", draggable: true, "data-n": String(n), title: `Page ${n + 1}`, onclick: () => ((at = n), (cropping = false), show()) },
          h("div", { className: "frame" }, h("span", { className: "wait" }, "…")),
          h("figcaption", {}, String(n + 1)),
          h("div", { className: "row" },
            tiny("⟳", "Turn", () => ((at = n), change((q) => (q.turns = (q.turns + 1) % 4)))),
            tiny("⧉", "Make a copy", () => (remember(), project.pages.splice(n + 1, 0, structuredClone(p)), (at = n + 1), show(true))),
            tiny("✕", "Remove", () => (remember(), project.pages.splice(n, 1), (at = Math.max(0, Math.min(at, project.pages.length - 1))), show(true)), "danger"),
          ),
        );
        fig.addEventListener("dblclick", () => ((at = n), void viewFull()));
        fig.addEventListener("dragstart", (e) => ((dragging = n), e.dataTransfer?.setData("text/plain", String(n))));
        fig.addEventListener("dragover", (e) => (e.preventDefault(), fig.classList.add("over")));
        fig.addEventListener("dragleave", () => fig.classList.remove("over"));
        fig.addEventListener("drop", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (dragging < 0 || dragging === n) return;
          remember();
          const [moved] = project.pages.splice(dragging, 1);
          project.pages.splice(n, 0, moved);
          at = n;
          dragging = -1;
          show(true);
        });
        watching.observe(fig);
        return fig;
      }),
    );
    if (!project.pages.length) thumbs.replaceChildren();
  }
  /** After a change to one page: only its picture is drawn again. */
  function markList() {
    [...thumbs.children].forEach((el, n) => el.classList.toggle("current", n === at));
    const el = thumbs.children[at] as HTMLElement | undefined;
    const p = project.pages[at];
    if (el && p) void compose(project, p, 260, 260).then((c) => el.querySelector(".frame")?.replaceChildren(c));
    el?.scrollIntoView({ block: "nearest" });
  }
  const tiny = (label: string, title: string, go: () => void, kind = "") =>
    h("button", { type: "button", className: `ghost ${kind}`, title, "aria-label": title, onclick: (e: Event) => (e.stopPropagation(), go()) }, label);

  // ── The tools beside the page ──

  function drawTools() {
    const p = project.pages[at];
    if (!p) return;
    const bright = range(-1, 1, p.brightness, 0.05);
    const contrast = range(-1, 1, p.contrast, 0.05);
    const strength = range(0, 1, p.intensity, 0.05);
    strength.disabled = p.filter === "original";
    strength.addEventListener("change", () => change((q) => (q.intensity = Number(strength.value))));
    bright.addEventListener("change", () => change((q) => (q.brightness = Number(bright.value))));
    contrast.addEventListener("change", () => change((q) => (q.contrast = Number(contrast.value))));
    const paper = select(PAPERS, project.paper);
    paper.addEventListener("change", () => {
      remember();
      project.paper = paper.value;
      if (project.paper === "same") view = "page";
      else view = "paper";
      show();
      drawPrint();
    });
    const zoom = range(ZOOM.min, ZOOM.max, p.layout.zoom, 0.05);
    let sliding = false;
    zoom.addEventListener("input", () => {
      if (!sliding) (sliding = true), remember();
      p.layout.zoom = Number(zoom.value);
      void drawStage();
    });
    zoom.addEventListener("change", () => (sliding = false));
    const tabs = h("div", { className: "chips" },
      button("Edit the page", () => ((view = "page"), show()), view === "page" ? "chip on" : "chip"),
      ...(project.paper === "same" ? [] : [button("On the paper", () => ((view = "paper"), (cropping = false), show()), view === "paper" ? "chip on" : "chip")]),
    );
    const size = h("input", { type: "number", min: "4", max: "200", value: String(textPoints) });
    size.addEventListener("change", () => (textPoints = Math.min(200, Math.max(4, Number(size.value) || 12))));

    tools.replaceChildren(
      tabs,
      h("h3", {}, "Turn and crop"),
      h("div", { className: "row wrap" },
        button("⟲ Left", () => change((q) => ((q.turns = (q.turns + 3) % 4), (q.crop = null))), "ghost"),
        button("⟳ Right", () => change((q) => ((q.turns = (q.turns + 1) % 4), (q.crop = null))), "ghost"),
        button(cropping ? "Drag on the page…" : "Crop", () => ((view = "page"), (cropping = !cropping), show()), cropping ? "ghost chip on" : "ghost"),
        button("Undo crop", () => change((q) => (q.crop = null)), "ghost"),
      ),
      h("h3", {}, "Filter"),
      h("div", { className: "chips" }, ...FILTERS.map(([id, label]) => button(label, () => change((q) => ((q.filter = id as Filter), id !== "original" && q.intensity === 0 && (q.intensity = 1))), p.filter === id ? "chip on" : "chip"))),
      field("Intensity", strength),
      field("Brightness", bright),
      field("Contrast", contrast),
      ...(project.pages.length > 1 ? [button("Apply to all", () => change((q) => ((q.filter = p.filter), (q.intensity = p.intensity), (q.brightness = p.brightness), (q.contrast = p.contrast)), true), "ghost")] : []),
      h("h3", {}, "Words"),
      h("p", { className: "hint" }, "Double-click words on the page to change them, or an empty place to add new words. Changed words are printed as a picture of the words."),
      field("Size for new words (points)", size),
      ...(p.texts.length ? [button(`Undo ${p.texts.length} change${p.texts.length === 1 ? "" : "s"} to words`, () => change((q) => (q.texts = [])), "ghost")] : []),
      ...markTools(p),
      h("h3", {}, "Reorder pages"),
      h("div", { className: "row wrap" },
        button("◀ Earlier", () => movePage(-1), "ghost"),
        button("Later ▶", () => movePage(1), "ghost"),
        button("Reverse all", () => (remember(), project.pages.reverse(), (at = project.pages.length - 1 - at), show(true)), "ghost"),
      ),
      h("p", { className: "hint" }, "You can also drag the small pages on the left into a new order."),
      h("h3", {}, "Paper"),
      field("Print on", paper),
      ...(project.paper === "same"
        ? []
        : [
            h("div", { className: "row wrap" },
              button("Fit whole page", () => change((q) => ((q.layout = { ...DEFAULT_LAYOUT }), (view = "paper"))), p.layout.mode === "fit" ? "chip on" : "chip"),
              button("Fill the paper", () => change((q) => ((q.layout = { ...DEFAULT_LAYOUT, mode: "fill" }), (view = "paper"))), p.layout.mode === "fill" ? "chip on" : "chip"),
              button("Centre", () => change((q) => ((q.layout.x = 0), (q.layout.y = 0), (view = "paper"))), "ghost"),
            ),
            field("Size on the paper", zoom),
            h("p", { className: "hint" }, "On the paper: drag the page to move it, and turn the mouse wheel to make it bigger or smaller."),
            button("Use this on every page", () => change((q) => (q.layout = { ...p.layout }), true), "ghost"),
          ]),
      h("div", { className: "row" }, button("Start this page again", () => change((q) => Object.assign(q, { turns: 0, crop: null, filter: "original", brightness: 0, contrast: 0, intensity: 1, marks: [], texts: [], layout: { ...DEFAULT_LAYOUT } })), "ghost danger")),
    );
  }

  // ── Drawing and marking ──

  function movePage(by: number) {
    const to = at + by;
    if (to < 0 || to >= project.pages.length) return;
    remember();
    const [moved] = project.pages.splice(at, 1);
    project.pages.splice(to, 0, moved);
    at = to;
    show(true);
  }

  /** Puts a mark on this page, or on every page. */
  const addMark = (m: Mark, all: boolean) => change((q) => q.marks.push(structuredClone(m)), all);
  const inkChips = (current: string, pick: (c: string) => void) =>
    h("div", { className: "row wrap" }, ...INKS.map((c) => h("button", { type: "button", className: c === current ? "ink on" : "ink", style: `background:${c}`, title: c, "aria-label": `Colour ${c}`, onclick: () => pick(c) })));
  const both = (m: () => Mark | null | undefined) =>
    h("div", { className: "row wrap" },
      button("Add to this page", () => { const x = m(); if (x) addMark(x, false); }, "main"),
      ...(project.pages.length > 1 ? [button("Add to all pages", () => { const x = m(); if (x) addMark(x, true); }, "ghost")] : []),
    );

  function signPad() {
    const canvas = h("canvas", { width: 300, height: 120, className: "signpad" });
    const g = canvas.getContext("2d")!;
    const strokes: [number, number][][] = [];
    const redraw = () => {
      g.clearRect(0, 0, 300, 120);
      g.strokeStyle = "#111";
      g.lineWidth = 2.2;
      g.lineCap = g.lineJoin = "round";
      for (const st of strokes) {
        g.beginPath();
        st.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        if (st.length === 1) g.lineTo(st[0][0] + 0.1, st[0][1]);
        g.stroke();
      }
    };
    let cur: [number, number][] | null = null;
    const at2 = (e: PointerEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * 300, ((e.clientY - r.top) / r.height) * 120];
    };
    canvas.addEventListener("pointerdown", (e) => ((cur = [at2(e)]), strokes.push(cur), canvas.setPointerCapture(e.pointerId), redraw()));
    canvas.addEventListener("pointermove", (e) => cur && (cur.push(at2(e)), redraw()));
    canvas.addEventListener("pointerup", () => (cur = null));
    const use = () => {
      const all = strokes.flat();
      if (!all.length) return say("Draw your signature in the box first.", "bad");
      const x0 = Math.min(...all.map((q) => q[0])), x1 = Math.max(...all.map((q) => q[0]));
      const y0 = Math.min(...all.map((q) => q[1])), y1 = Math.max(...all.map((q) => q[1]));
      const w = Math.max(1, x1 - x0), hh = Math.max(1, y1 - y0);
      signature = { strokes: strokes.map((st) => st.map(([x, y]) => [(x - x0) / w, (y - y0) / hh] as [number, number])), aspect: w / hh };
      say("Signature ready. Click on the page where it should go, then add it.", "good");
      drawTools();
    };
    return h("div", {}, canvas, h("div", { className: "row wrap" }, button("Use this signature", use, "ghost"), button("Clear", () => (strokes.length = 0, redraw(), (signature = null), drawTools()), "ghost")));
  }

  function markTools(p: PageState): HTMLElement[] {
    const out: HTMLElement[] = [
      h("h3", {}, "Draw and mark"),
      h("div", { className: "chips" }, ...MODES.map(([id, label]) => button(label, () => ((mode = mode === id ? "none" : id), (cropping = false), (view = "page"), show()), mode === id ? "chip on" : "chip"))),
    ];
    if (mode === "none") return out;
    if (mode === "erase") {
      const w = range(0.01, 0.1, pen.eraser, 0.005);
      w.addEventListener("change", () => (pen.eraser = Number(w.value)));
      out.push(h("p", { className: "hint" }, "Drag over what to remove. It is painted over with the paper's own colour."), field("Eraser size", w));
    }
    if (mode === "brush") {
      const w = range(0.002, 0.03, pen.width, 0.001);
      w.addEventListener("change", () => (pen.width = Number(w.value)));
      out.push(h("p", { className: "hint" }, "Drag on the page to draw."), inkChips(pen.ink, (c) => ((pen.ink = c), drawTools())), field("Brush size", w));
    }
    if (mode === "erase" || mode === "brush") out.push(button("Undo last stroke", () => p.marks.some((m) => m.k === "erase" || m.k === "stroke") && change((q) => { for (let i = q.marks.length - 1; i >= 0; i--) if (q.marks[i].k === "erase" || q.marks[i].k === "stroke") return void q.marks.splice(i, 1); }), "ghost"));
    if (mode === "text" || mode === "title") {
      const title = mode === "title";
      const input = h("input", { type: "text", placeholder: title ? "Title of the page" : "Type your text", value: title ? pen.title : pen.text });
      input.addEventListener("input", () => (title ? (pen.title = input.value) : (pen.text = input.value)));
      const size = range(0.015, 0.12, title ? Math.max(pen.size, 0.06) : pen.size, 0.005);
      size.addEventListener("change", () => (pen.size = Number(size.value)));
      out.push(
        h("p", { className: "hint" }, title ? "A bold heading at the top of the page." : "Click on the page where it goes, then add it."),
        field(title ? "Title" : "Text", input),
        inkChips(pen.ink, (c) => ((pen.ink = c), drawTools())),
        field("Text size", size),
        both(() => {
          const text = (title ? pen.title : pen.text).trim();
          if (!text) return void say("Type the words first.", "bad");
          return title
            ? { k: "text", text, x: 0.5, y: 0.07, size: Math.max(pen.size, 0.06), colour: pen.ink, bold: true }
            : { k: "text", text, x: placeAt?.[0] ?? 0.5, y: placeAt?.[1] ?? 0.5, size: pen.size, colour: pen.ink, bold: false };
        }),
      );
    }
    if (mode === "sign") {
      const w = range(0.1, 0.6, 0.3, 0.01);
      out.push(h("p", { className: "hint" }, "Draw your signature, then click on the page where it goes."), signPad());
      if (signature) {
        out.push(field("Signature size", w), both(() => (signature ? { k: "sign", strokes: signature.strokes, aspect: signature.aspect, x: placeAt?.[0] ?? 0.75, y: placeAt?.[1] ?? 0.88, w: Number(w.value), colour: "#0a2a8a" } : null)));
      }
    }
    if (mode === "watermark") {
      const text = h("input", { type: "text", placeholder: "Words across the page", value: pen.wmText });
      text.addEventListener("input", () => (pen.wmText = text.value));
      const faint = range(0.05, 0.6, pen.wmOpacity, 0.05);
      faint.addEventListener("change", () => (pen.wmOpacity = Number(faint.value)));
      const big = range(0.04, 0.2, pen.wmSize, 0.01);
      big.addEventListener("change", () => (pen.wmSize = Number(big.value)));
      const rep = tick("Repeat across the page", pen.wmRepeat);
      rep.input.addEventListener("change", () => (pen.wmRepeat = rep.input.checked));
      out.push(field("Words", text), field("Faintness", faint), field("Size", big), rep.row,
        both(() => {
          const t = pen.wmText.trim();
          if (!t) return void say("Type the watermark words first.", "bad");
          return { k: "mark", text: t, opacity: pen.wmOpacity, size: pen.wmSize, repeat: pen.wmRepeat };
        }),
      );
    }
    if (p.marks.length) out.push(button(`Remove all ${p.marks.length} mark${p.marks.length === 1 ? "" : "s"} from this page`, () => change((q) => (q.marks = [])), "ghost danger"));
    return out;
  }

  // ── The page full size ──

  async function viewFull() {
    const p = project.pages[at];
    if (!p) return;
    const overlay = h("div", { className: "viewer", role: "dialog", "aria-label": "Page full size" });
    const holder = h("div", { className: "viewer-page" });
    overlay.append(holder);
    let n = at;
    const picture = async () => (await compose(project, project.pages[n], 2200, 2200)) as HTMLCanvasElement;
    const draw = async () => {
      holder.replaceChildren(await picture());
      label.textContent = `Page ${n + 1} of ${project.pages.length}`;
    };
    const label = h("span", { className: "muted-label" });
    const close = () => ((at = n), overlay.remove(), document.removeEventListener("keydown", keyed), show());
    const keyed = (e: KeyboardEvent) => { if (e.key === "Escape") close(); else if (e.key === "ArrowRight" && n < project.pages.length - 1) (n++, void draw()); else if (e.key === "ArrowLeft" && n > 0) (n--, void draw()); };
    document.addEventListener("keydown", keyed);
    const bar2 = h("div", { className: "row wrap viewer-bar" },
      button("Edit", close, "main"),
      button("Save picture", () => void run(async () => save(`${baseName()} page ${n + 1}.png`, await encode(await picture(), "png"))), "ghost"),
      button("Copy picture", () => void run(async () => {
        const blob = await new Promise<Blob | null>((done) => void picture().then((c) => c.toBlob(done, "image/png")));
        if (!blob) throw new Error("The picture couldn't be copied.");
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        say("The page picture is copied. Paste it into a message or a document.", "good");
      }), "ghost"),
      h("span", { className: "spacer" }),
      label,
      button("‹", () => n > 0 && (n--, void draw()), "ghost"),
      button("›", () => n < project.pages.length - 1 && (n++, void draw()), "ghost"),
      button("Close", close, "ghost"),
    );
    overlay.append(bar2);
    document.body.append(overlay);
    await draw();
  }

  // ── Printing and saving ──

  const printValues = { printer: "", copies: "1", colour: "colour", sides: "none", media: "plain", quality: "normal", pages: "", actual: false, paper: "A4" };
  function drawPrint() {
    const standard = project.paper !== "same" && !isPhotoPaper(project.paper) ? project.paper : "";
    const photo = isPhotoPaper(project.paper);
    const chosen = printers?.find((x) => x.name === printValues.printer);
    const listed = (printers ?? []).map((x) => [x.name, x.ready ? x.name : `${x.name} (not ready)`] as [string, string]);
    const printer = select(listed.length ? listed : [["", "No printer"]], printValues.printer || listed[0]?.[0] || "");
    printer.addEventListener("change", () => ((printValues.printer = printer.value), drawPrint()));
    const copies = h("input", { type: "number", min: "1", max: "999", value: printValues.copies });
    copies.addEventListener("change", () => (printValues.copies = copies.value));
    const colour = select([["colour", "Colour"], ["bw", "Black & white"]], printValues.colour);
    colour.addEventListener("change", () => (printValues.colour = colour.value));
    const sides = select([["none", "One side"], ["long", "Both sides (long edge)"], ["short", "Both sides (short edge)"]], printValues.sides);
    sides.addEventListener("change", () => (printValues.sides = sides.value));
    const media = select([["plain", "Plain paper"], ["photo-glossy", "Photo paper, glossy"], ["photo-matte", "Photo paper, matte"]], photo && printValues.media === "plain" ? "photo-glossy" : printValues.media);
    media.addEventListener("change", () => (printValues.media = media.value));
    const quality = select([["normal", "Normal"], ["high", "High quality"]], printValues.quality);
    quality.addEventListener("change", () => (printValues.quality = quality.value));
    const pages = h("input", { type: "text", placeholder: "All pages, or like 1-3,5", value: printValues.pages });
    pages.addEventListener("change", () => (printValues.pages = pages.value));
    const paper = select(["A4", "A3", "A5", "Letter", "Legal"].map((x) => [x, x] as [string, string]), standard || printValues.paper);
    paper.disabled = !!standard || photo;
    paper.addEventListener("change", () => (printValues.paper = paper.value));
    const actual = tick("Print at actual size (don't shrink to fit)", printValues.actual);
    actual.input.addEventListener("change", () => (printValues.actual = actual.input.checked));

    const settings = (): PrintSettings => ({
      printer: printer.value,
      copies: Math.min(999, Math.max(1, Math.floor(Number(copies.value) || 1))),
      colour: colour.value !== "bw",
      duplex: sides.value as PrintSettings["duplex"],
      paper: standard || paper.value,
      pages: /^\s*\d{1,5}(-\d{1,5})?(\s*,\s*\d{1,5}(-\d{1,5})?)*\s*$/.test(pages.value) ? pages.value.replace(/\s+/g, "") : "all",
      actualSize: actual.input.checked,
      media: media.value === "plain" ? "plain" : "photo",
      quality: quality.value as PrintSettings["quality"],
      finish: media.value === "photo-matte" ? "matte" : "glossy",
      ...(photo ? { photoSize: project.paper } : {}),
    });
    const withBar = async (job: (pdf: Uint8Array) => Promise<void>) => {
      const bytes = await buildPdf(project, (n, total) => say(`Getting the pages ready… ${Math.min(n + 1, total)} of ${total}`));
      await job(bytes);
    };

    printBox.replaceChildren(
      h("h3", {}, abilities.printers ? "Print" : "Print or save"),
      ...(abilities.printers
        ? [
            printers === null ? h("p", { className: "hint" }, "Looking for this computer's printers…") : printers.length ? field("Printer", printer) : h("p", { className: "hint" }, "No printers were found on this computer."),
            h("div", { className: "row wrap" }, field("Copies", copies), field("Colour", colour)),
            ...(chosen?.duplex === false ? [] : [field("Sides", sides)]),
            field("Paper type", media),
            field("Quality", quality),
            ...(photo ? [] : [field("Paper in the printer", paper)]),
            field("Pages to print", pages),
            actual.row,
          ]
        : [h("p", { className: "hint" }, "Print opens this computer's print window. To choose paper type and quality here, use the PrintLey Shop Windows app.")]),
      h("div", { className: "row" },
        button(abilities.printers ? "Print" : "Print…", () =>
          void run(async () => {
            await withBar(async (pdf) => {
              if (!abilities.printers) {
                bridge.printInBrowser(pdf);
                say("The print window is opening. If it doesn't, press Save PDF and print the file.", "good");
                return;
              }
              if (!printer.value) throw new Error("Choose a printer first.");
              await bridge.printPdf(pdf, settings());
              say(`Sent to ${printer.value}.`, "good");
            });
          }),
          "main",
        ),
        button("Save PDF", () => void run(async () => withBar(async (pdf) => save(`${baseName()} edited.pdf`, pdf))), "ghost"),
      ),
    );
  }

  // ── Putting it together ──

  const bar = h("div", { className: "row wrap studio-bar" },
    button("Add files", () => input.click(), "ghost"),
    button("Add a blank page", () => (remember(), project.pages.splice(at + 1, 0, blankPage(...(project.pages[at] ? ([project.pages[at].w, project.pages[at].h] as [number, number]) : A4_PT))), (at += 1), show(true)), "ghost"),
    undoButton,
    button("View full size", () => void viewFull(), "ghost"),
    h("span", { className: "spacer" }),
    pageLabel,
    button("‹", () => ((at = Math.max(0, at - 1)), (cropping = false), show()), "ghost"),
    button("›", () => ((at = Math.min(project.pages.length - 1, at + 1)), (cropping = false), show()), "ghost"),
  );
  editor.append(bar, h("div", { className: "studio-body" }, thumbs, stage, h("div", { className: "side" }, tools, printBox)));
  root.append(intro, editor);
  undoButton.disabled = true;
  drawPrint();
  // A file handed over by another tool (a link, or a merged file) opens straight away.
  const given = take("studio");
  if (given) void run(() => addFiles([new File([given.bytes as BlobPart], given.name, { type: "application/pdf" })]));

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
  // The printer chosen last time is chosen again next time.
  printBox.addEventListener("change", () => {
    const chosen = printBox.querySelector("select");
    if (abilities.printers && chosen && printers?.some((x) => x.name === (chosen as HTMLSelectElement).value)) localStorage.setItem("printley-studio-printer", (chosen as HTMLSelectElement).value);
  });
}
