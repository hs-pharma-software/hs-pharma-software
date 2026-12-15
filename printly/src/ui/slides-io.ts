/** Opening and saving PowerPoint (.pptx) files, and the page used for printing. */
import type { Deck, El, Slide } from "./slides-model.ts";
import { slideBg, textColour, uid, THEMES } from "./slides-model.ts";

const PX_PER_INCH = 72; // the deck is drawn 960 wide for a 13.33 inch slide
const inch = (px: number) => px / PX_PER_INCH;
const hex = (c: string) => c.replace("#", "").toUpperCase();

interface Run { text: string; options: Record<string, any> }

/** The words in a text box, as the runs and paragraphs PowerPoint wants. */
function runsOf(el: El, deck: Deck): Run[] {
  const doc = new DOMParser().parseFromString(`<body>${el.html ?? ""}</body>`, "text/html");
  const out: Run[] = [];
  const base = { fontFace: el.font ?? "Calibri", fontSize: el.size ?? 18, color: hex(textColour(el, deck)), bold: !!el.bold, italic: !!el.italic, underline: el.underline ? { style: "sng" } : undefined };
  const walk = (node: Node, o: Record<string, any>) => {
    if (node.nodeType === 3) { if (node.textContent) out.push({ text: node.textContent, options: { ...o } }); return; }
    const e = node as HTMLElement;
    const tag = e.tagName?.toLowerCase();
    if (tag === "br") { if (out.length) out[out.length - 1].options.breakLine = true; return; }
    const next = { ...o };
    if (tag === "b" || tag === "strong" || /bold|[6-9]00/.test(e.style?.fontWeight ?? "")) next.bold = true;
    if (tag === "i" || tag === "em" || e.style?.fontStyle === "italic") next.italic = true;
    if (tag === "u" || /underline/.test(e.style?.textDecoration ?? "")) next.underline = { style: "sng" };
    if (tag === "font" && e.getAttribute("color")) next.color = hex(e.getAttribute("color")!);
    if (e.style?.color) { const m = /#([0-9a-f]{6})/i.exec(e.style.color) ?? null; if (m) next.color = m[1].toUpperCase(); else { const rgb = /(\d+),\s*(\d+),\s*(\d+)/.exec(e.style.color); if (rgb) next.color = [rgb[1], rgb[2], rgb[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase(); } }
    if (e.style?.fontSize) { const px = parseFloat(e.style.fontSize); if (px) next.fontSize = Math.round(px); }
    if (e.style?.fontFamily) next.fontFace = e.style.fontFamily.replace(/["']/g, "").split(",")[0].trim();
    const block = tag === "div" || tag === "p" || tag === "li";
    const start = out.length;
    e.childNodes.forEach((n) => walk(n, next));
    if (block && out.length > start) out[out.length - 1].options.breakLine = true;
    else if (block && out.length) out[out.length - 1].options.breakLine = true;
  };
  doc.body.childNodes.forEach((n) => walk(n, base));
  if (el.bullets) out.forEach((r, i) => { if (i === 0 || out[i - 1].options.breakLine) r.options.bullet = true; });
  if (out.length) out[out.length - 1].options.breakLine = false;
  return out;
}

const SHAPE_TYPE: Record<string, string> = { rect: "rect", round: "roundRect", ellipse: "ellipse", triangle: "triangle", diamond: "diamond", arrow: "rightArrow", star: "star5", line: "line" };

export async function exportPptx(deck: Deck): Promise<Blob> {
  const mod: any = await import("./vendor/pptxgen.bundle.js");
  const PptxGenJS = mod.default ?? mod;
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: "MAVIN", width: inch(deck.w), height: inch(deck.h) });
  pptx.layout = "MAVIN";
  for (const slide of deck.slides) {
    const s = pptx.addSlide();
    s.background = { color: hex(slideBg(slide, deck)) };
    for (const el of slide.els) {
      const pos = { x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h) };
      const fill = el.fill ? { color: hex(el.fill) } : undefined;
      const line = el.line ? { color: hex(el.line), width: el.lineW ?? 1 } : undefined;
      if (el.type === "image" && el.src) s.addImage({ data: el.src, ...pos });
      else if (el.type === "table" && el.rows) s.addTable(el.rows.map((r) => r.map((t) => ({ text: t, options: { fontFace: el.font ?? "Calibri", fontSize: el.size ?? 16, color: hex(textColour(el, deck)), border: { type: "solid", color: "888888", pt: 1 } } }))), { ...pos });
      else if (el.type === "shape" && el.shape) {
        const runs = runsOf(el, deck);
        if (runs.length) s.addText(runs, { ...pos, shape: SHAPE_TYPE[el.shape], fill, line: line ?? { color: "FFFFFF", transparency: 100 }, align: el.align ?? "center", valign: el.valign ?? "middle" });
        else s.addShape(SHAPE_TYPE[el.shape], { ...pos, fill, line: line ?? (el.shape === "line" ? { color: hex(textColour(el, deck)), width: 2 } : undefined) });
      } else if (el.type === "text") {
        const runs = runsOf(el, deck);
        if (runs.length || fill || line) s.addText(runs.length ? runs : [{ text: "", options: {} }], { ...pos, align: el.align ?? "left", valign: el.valign ?? "top", fill, line, margin: 4 });
      }
    }
    if (slide.notes) s.addNotes(slide.notes);
  }
  return (await pptx.write({ outputType: "blob" })) as Blob;
}

// ── Reading a .pptx ──

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp", bmp: "image/bmp" };
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export async function importPptx(file: File): Promise<Deck> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const read = async (p: string) => { const f = zip.file(p.replace(/^\//, "")); return f ? f.async("string") : null; };
  const xml = (s: string | null) => (s ? new DOMParser().parseFromString(s, "application/xml") : null);
  const rels = async (path: string) => {
    const dir = path.replace(/[^/]+$/, "");
    const doc = xml(await read(`${dir}_rels/${path.split("/").pop()}.rels`));
    const map: Record<string, { target: string; type: string }> = {};
    doc?.querySelectorAll("Relationship").forEach((r) => {
      let t = r.getAttribute("Target") ?? "";
      t = t.startsWith("/") ? t.slice(1) : new URL(t, `http://x/${dir}`).pathname.slice(1);
      map[r.getAttribute("Id")!] = { target: t, type: r.getAttribute("Type") ?? "" };
    });
    return map;
  };
  const pres = xml(await read("ppt/presentation.xml"));
  if (!pres) throw new Error("not a presentation");
  const sz = pres.getElementsByTagName("p:sldSz")[0];
  const cx = Number(sz?.getAttribute("cx") ?? 12192000), cy = Number(sz?.getAttribute("cy") ?? 6858000);
  const W = 960, H = Math.round((960 * cy) / cx), k = W / cx;
  const presRels = await rels("ppt/presentation.xml");
  const ids = [...pres.getElementsByTagName("p:sldId")].map((n) => n.getAttribute("r:id")!);
  const deck: Deck = { w: W, h: H, theme: THEMES[0], slides: [] };

  const num = (e: Element | null | undefined, a: string) => Number(e?.getAttribute(a) ?? 0);
  const frame = (el: Element) => {
    const x = el.getElementsByTagName("a:xfrm")[0];
    if (!x) return null;
    const off = x.getElementsByTagName("a:off")[0], ext = x.getElementsByTagName("a:ext")[0];
    return { x: num(off, "x") * k, y: num(off, "y") * k, w: num(ext, "cx") * k, h: num(ext, "cy") * k };
  };
  const colour = (parent: Element | null | undefined) => { const c = parent?.getElementsByTagName("a:srgbClr")[0]; return c ? `#${c.getAttribute("val")}` : null; };
  const kindOf = (prst: string | null): El["shape"] | null => ({ rect: "rect", roundRect: "round", ellipse: "ellipse", triangle: "triangle", diamond: "diamond", rightArrow: "arrow", star5: "star", line: "line", straightConnector1: "line" } as any)[prst ?? ""] ?? null;

  /** The frame a placeholder takes from its slide layout or master when the slide itself has none. */
  const inherited = async (layoutPath: string | undefined, ph: Element) => {
    const type = ph.getAttribute("type"), idx = ph.getAttribute("idx");
    let path = layoutPath;
    for (let depth = 0; depth < 2 && path; depth++) {
      const doc = xml(await read(path));
      for (const sp of doc ? [...doc.getElementsByTagName("p:sp")] : []) {
        const p = sp.getElementsByTagName("p:ph")[0];
        if (p && ((idx && p.getAttribute("idx") === idx) || (type && p.getAttribute("type") === type))) { const f = frame(sp); if (f) return f; }
      }
      const r = await rels(path);
      path = Object.values(r).find((v) => /slideMaster$/.test(v.type))?.target;
    }
    return null;
  };

  for (const rid of ids) {
    const path = presRels[rid]?.target;
    const doc = xml(path ? await read(path) : null);
    if (!path || !doc) continue;
    const r = await rels(path);
    const layoutPath = Object.values(r).find((v) => /slideLayout$/.test(v.type))?.target;
    const slide: Slide = { id: uid(), els: [], notes: "", transition: "none" };
    const bg = doc.getElementsByTagName("p:bg")[0];
    if (bg) slide.bg = colour(bg);
    const tree = doc.getElementsByTagName("p:spTree")[0];
    for (const node of tree ? [...tree.children] : []) {
      const tag = node.tagName;
      if (tag === "p:sp" || tag === "p:cxnSp") {
        let f = frame(node);
        const ph = node.getElementsByTagName("p:ph")[0];
        if (!f && ph) f = await inherited(layoutPath, ph);
        if (!f) continue;
        const spPr = node.getElementsByTagName("p:spPr")[0];
        const geom = spPr?.getElementsByTagName("a:prstGeom")[0]?.getAttribute("prst") ?? (tag === "p:cxnSp" ? "line" : null);
        const shape = kindOf(geom);
        const solid = [...(spPr?.children ?? [])].find((c) => c.tagName === "a:solidFill");
        const ln = spPr?.getElementsByTagName("a:ln")[0];
        const paras = [...node.getElementsByTagName("a:p")];
        let size: number | undefined, font: string | undefined, bold = false, align: El["align"] | undefined;
        const html = paras.map((p) => {
          const pPr = p.getElementsByTagName("a:pPr")[0];
          const al = pPr?.getAttribute("algn");
          if (al && !align) align = al === "ctr" ? "center" : al === "r" ? "right" : al === "just" ? "justify" : "left";
          const runs = [...p.children].map((c) => {
            if (c.tagName === "a:br") return "<br>";
            if (c.tagName !== "a:r") return "";
            const rp = c.getElementsByTagName("a:rPr")[0];
            const t = esc(c.getElementsByTagName("a:t")[0]?.textContent ?? "");
            const sz = rp?.getAttribute("sz"); if (sz && !size) size = Number(sz) / 100 * (W / 960);
            const face = rp?.getElementsByTagName("a:latin")[0]?.getAttribute("typeface"); if (face && !font && !face.startsWith("+")) font = face;
            const col = colour(rp); let s = t;
            if (rp?.getAttribute("b") === "1") { s = `<b>${s}</b>`; bold = true; }
            if (rp?.getAttribute("i") === "1") s = `<i>${s}</i>`;
            if (rp?.getAttribute("u") && rp.getAttribute("u") !== "none") s = `<u>${s}</u>`;
            return col ? `<span style="color:${col}">${s}</span>` : s;
          }).join("");
          return `<div>${runs || "<br>"}</div>`;
        }).join("");
        const has = paras.some((p) => p.getElementsByTagName("a:t").length);
        const bodyPr = node.getElementsByTagName("a:bodyPr")[0];
        const anchor = bodyPr?.getAttribute("anchor");
        const el: El = { id: uid(), type: shape && shape !== "rect" || (shape === "rect" && (solid || ln)) ? "shape" : "text", ...f, html: has ? html : "", size: size ?? 18, font: font ?? "Calibri", bold: bold && paras.length === 1, color: "auto", align: align ?? "left", valign: anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top", bullets: !!node.getElementsByTagName("a:buChar")[0] };
        if (el.type === "shape") { el.shape = shape ?? "rect"; el.fill = colour(solid as Element) ?? null; el.line = ln && !ln.getElementsByTagName("a:noFill")[0] ? colour(ln) ?? "#444444" : null; el.lineW = ln ? Math.max(1, num(ln, "w") / 12700) : 1; }
        if (el.type === "text" && !has) continue;
        slide.els.push(el);
      } else if (tag === "p:pic") {
        const f = frame(node);
        const embed = node.getElementsByTagName("a:blip")[0]?.getAttribute("r:embed");
        const target = embed ? r[embed]?.target : null;
        if (f && target) {
          const ext = target.split(".").pop()!.toLowerCase();
          const data = await zip.file(target)?.async("base64");
          if (data && MIME[ext]) slide.els.push({ id: uid(), type: "image", ...f, src: `data:${MIME[ext]};base64,${data}` });
        }
      } else if (tag === "p:graphicFrame") {
        const x = node.getElementsByTagName("p:xfrm")[0];
        const off = x?.getElementsByTagName("a:off")[0], ext = x?.getElementsByTagName("a:ext")[0];
        const tbl = node.getElementsByTagName("a:tbl")[0];
        if (x && tbl) slide.els.push({ id: uid(), type: "table", x: num(off, "x") * k, y: num(off, "y") * k, w: num(ext, "cx") * k, h: num(ext, "cy") * k, size: 16, font: "Calibri", color: "auto", rows: [...tbl.getElementsByTagName("a:tr")].map((tr) => [...tr.getElementsByTagName("a:tc")].map((tc) => [...tc.getElementsByTagName("a:t")].map((t) => t.textContent).join(""))) });
      }
    }
    const notes = Object.values(r).find((v) => /notesSlide$/.test(v.type))?.target;
    if (notes) {
      const nd = xml(await read(notes));
      const body = nd ? [...nd.getElementsByTagName("p:sp")].find((sp) => sp.getElementsByTagName("p:ph")[0]?.getAttribute("type") === "body") : null;
      if (body) slide.notes = [...body.getElementsByTagName("a:p")].map((p) => [...p.getElementsByTagName("a:t")].map((t) => t.textContent).join("")).join("\n").trim();
    }
    deck.slides.push(slide);
  }
  if (!deck.slides.length) throw new Error("empty");
  return deck;
}

// ── Printing ──

const svgOf = (el: El, deck: Deck) => {
  const stroke = el.line ?? (el.shape === "line" ? textColour(el, deck) : "none");
  const sw = el.lineW ?? (el.shape === "line" ? 3 : 1);
  const fill = el.fill ?? (el.shape === "line" ? "none" : "none");
  const { w, h } = el;
  const common = `fill="${fill}" stroke="${stroke}" stroke-width="${sw}"`;
  const body = {
    rect: `<rect x="0" y="0" width="${w}" height="${h}" ${common}/>`,
    round: `<rect x="0" y="0" width="${w}" height="${h}" rx="${Math.min(w, h) * 0.15}" ${common}/>`,
    ellipse: `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" ${common}/>`,
    triangle: `<polygon points="${w / 2},0 ${w},${h} 0,${h}" ${common}/>`,
    diamond: `<polygon points="${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}" ${common}/>`,
    arrow: `<polygon points="0,${h * 0.3} ${w * 0.6},${h * 0.3} ${w * 0.6},0 ${w},${h / 2} ${w * 0.6},${h} ${w * 0.6},${h * 0.7} 0,${h * 0.7}" ${common}/>`,
    star: `<polygon points="${Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.42 : 1; return `${w / 2 + (w / 2) * r * Math.cos(a)},${h / 2 + (h / 2) * r * Math.sin(a)}`; }).join(" ")}" ${common}/>`,
    line: `<line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" ${common}/>`,
  }[el.shape ?? "rect"];
  return `<svg width="${w}" height="${h}" style="position:absolute;left:0;top:0;overflow:visible">${body}</svg>`;
};

/** The deck as plain HTML, one 16:9 page per slide, for the print window. */
export function deckHtml(deck: Deck): string {
  return deck.slides.map((s) => {
    const els = s.els.filter((el) => el.type !== "text" || !isEmpty(el.html)).map((el) => {
      const pos = `position:absolute;left:${el.x}px;top:${el.y}px;width:${el.w}px;height:${el.h}px;`;
      if (el.type === "image") return `<img src="${el.src}" style="${pos}object-fit:fill">`;
      if (el.type === "table") return `<table style="${pos}border-collapse:collapse;font:${el.size ?? 16}px ${el.font ?? "Calibri"};color:${textColour(el, deck)}">${(el.rows ?? []).map((r) => `<tr>${r.map((c) => `<td style="border:1px solid #888;padding:4px" dir="auto">${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`;
      const justify = { top: "flex-start", middle: "center", bottom: "flex-end" }[el.valign ?? (el.type === "shape" ? "middle" : "top")];
      const inner = `<div dir="auto" style="position:relative;display:flex;flex-direction:column;justify-content:${justify};width:100%;height:100%;box-sizing:border-box;padding:6px;font:${el.italic ? "italic " : ""}${el.bold ? "bold " : ""}${el.size ?? 18}px ${el.font ?? "Calibri"},'Noto Nastaliq Urdu',sans-serif;color:${textColour(el, deck)};text-align:${el.align ?? (el.type === "shape" ? "center" : "left")};${el.underline ? "text-decoration:underline;" : ""}${el.bullets ? "" : ""}"><div class="${el.bullets ? "bul" : ""}">${el.html ?? ""}</div></div>`;
      return `<div style="${pos}">${el.type === "shape" ? svgOf(el, deck) : ""}${inner}</div>`;
    }).join("");
    return `<section style="position:relative;width:${deck.w}px;height:${deck.h}px;overflow:hidden;background:${slideBg(s, deck)};page-break-after:always;break-after:page">${els}</section>`;
  }).join("");
}
const isEmpty = (html?: string) => !html || !html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
