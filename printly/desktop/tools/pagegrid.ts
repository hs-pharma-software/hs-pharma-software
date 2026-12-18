/**
 * Pages of PDF files as thumbnails: to put in a new order (drag a page, or use the arrows), turn or remove,
 * or just to choose some of them. Thumbnails are drawn a few at a time, the ones on screen first.
 */
import type * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { button, h } from "./ui.ts";

export type Doc = Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
export interface Item { src: number; page: number; turns: number; label: string; picked: boolean }

const WIDTH = 170;
const cache = new Map<string, HTMLCanvasElement>();
const queue: (() => Promise<void>)[] = [];
let running = 0;

/** At most two thumbnails are drawn at once, so a long file never freezes the window. */
function pump() {
  while (running < 2 && queue.length) {
    const next = queue.shift()!;
    running++;
    void next().finally(() => {
      running--;
      setTimeout(pump, 0);
    });
  }
}

async function thumb(doc: Doc, key: string, page: number) {
  const hit = cache.get(key);
  if (hit) return hit;
  const p = await doc.getPage(page + 1);
  const natural = p.getViewport({ scale: 1 });
  const viewport = p.getViewport({ scale: WIDTH / natural.width });
  const canvas = h("canvas", { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
  await p.render({ canvas, viewport, background: "#fff" }).promise;
  cache.set(key, canvas);
  return canvas;
}

/** Every page of every file, in order. */
export function allPages(docs: { doc: Doc; label: string }[]): Item[] {
  return docs.flatMap((d, src) => Array.from({ length: d.doc.numPages }, (_, page) => ({ src, page, turns: 0, label: d.label, picked: false })));
}

export function pageGrid(opts: {
  docs: () => Doc[];
  items: Item[];
  /** "arrange": drag, turn, remove. "pick": click pages to choose them. */
  mode: "arrange" | "pick";
  changed?: () => void;
  /** Show which file each page came from. */
  names?: boolean;
}) {
  const { items, mode } = opts;
  const grid = h("div", { className: "pgrid" });
  const note = h("p", { className: "hint" });
  let dragging = -1;
  let last = -1;
  const watching = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      watching.unobserve(entry.target);
      const el = entry.target as HTMLElement;
      const item = items[Number(el.dataset.n)];
      if (!item) continue;
      queue.push(async () => {
        const doc = opts.docs()[item.src];
        if (!doc || !el.isConnected) return;
        const canvas = await thumb(doc, `${doc.fingerprints?.[0] ?? item.src}:${item.src}:${item.page}`, item.page);
        const copy = h("canvas", { width: canvas.width, height: canvas.height });
        copy.getContext("2d")!.drawImage(canvas, 0, 0);
        if (item.turns) copy.style.transform = `rotate(${item.turns * 90}deg)`;
        el.querySelector(".frame")?.replaceChildren(copy);
      });
      pump();
    }
  }, { rootMargin: "400px" });

  const count = () => items.filter((i) => i.picked).length;
  function say() {
    note.textContent = mode === "pick"
      ? `${count()} of ${items.length} page${items.length === 1 ? "" : "s"} chosen. Click a page to choose it; hold Shift to choose a run of pages.`
      : `${items.length} page${items.length === 1 ? "" : "s"}. Drag a page to move it, or use the arrows.`;
  }

  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= items.length) return;
    const [one] = items.splice(from, 1);
    items.splice(to, 0, one);
    draw();
    opts.changed?.();
  }

  function draw() {
    watching.disconnect();
    grid.replaceChildren(
      ...items.map((item, n) => {
        const fig = h("figure", { className: `pagecard${item.picked ? " picked" : ""}`, "data-n": String(n), draggable: mode === "arrange", title: `Page ${item.page + 1} of ${item.label}` },
          h("div", { className: "frame" }, h("span", { className: "wait" }, "…")),
          h("figcaption", {}, `${n + 1}`, opts.names ? h("small", {}, ` ${item.label}`) : null),
          mode === "arrange"
            ? h("div", { className: "row" },
                button("←", () => move(n, n - 1), "ghost"),
                button("⟳", () => ((item.turns = (item.turns + 1) % 4), draw(), opts.changed?.()), "ghost"),
                button("✕", () => (items.splice(n, 1), draw(), opts.changed?.()), "ghost danger"),
                button("→", () => move(n, n + 1), "ghost"))
            : null,
        );
        if (mode === "pick") {
          fig.tabIndex = 0;
          fig.setAttribute("role", "checkbox");
          fig.setAttribute("aria-checked", String(item.picked));
          const toggle = (shift: boolean) => {
            if (shift && last >= 0) for (let i = Math.min(last, n); i <= Math.max(last, n); i++) items[i].picked = items[last].picked;
            else item.picked = !item.picked;
            last = n;
            draw();
            opts.changed?.();
          };
          fig.addEventListener("click", (e) => toggle(e.shiftKey));
          fig.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), toggle(e.shiftKey)));
        } else {
          fig.addEventListener("dragstart", (e) => ((dragging = n), e.dataTransfer?.setData("text/plain", String(n)), fig.classList.add("lifted")));
          fig.addEventListener("dragend", () => fig.classList.remove("lifted"));
          fig.addEventListener("dragover", (e) => (e.preventDefault(), fig.classList.add("over")));
          fig.addEventListener("dragleave", () => fig.classList.remove("over"));
          fig.addEventListener("drop", (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (dragging >= 0) move(dragging, n);
            dragging = -1;
          });
        }
        watching.observe(fig);
        return fig;
      }),
    );
    say();
  }
  draw();
  const tools = mode === "pick"
    ? h("div", { className: "row" },
        button("Choose all", () => (items.forEach((i) => (i.picked = true)), draw(), opts.changed?.()), "ghost"),
        button("Choose none", () => (items.forEach((i) => (i.picked = false)), draw(), opts.changed?.()), "ghost"),
        button("Odd pages", () => (items.forEach((i, n) => (i.picked = n % 2 === 0)), draw(), opts.changed?.()), "ghost"),
        button("Even pages", () => (items.forEach((i, n) => (i.picked = n % 2 === 1)), draw(), opts.changed?.()), "ghost"))
    : null;
  return { el: h("div", {}, note, tools, grid), redraw: draw, picked: () => items.map((i, n) => (i.picked ? n : -1)).filter((n) => n >= 0) };
}
