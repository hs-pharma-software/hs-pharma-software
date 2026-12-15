/** Mavin Docs: the data and small helpers behind the Word-style tabs (symbols, shapes, themes, charts, mail merge). */

export const SYMBOLS = ["©", "®", "™", "°", "±", "×", "÷", "≤", "≥", "≠", "≈", "∞", "√", "∑", "∫", "π", "Ω", "µ", "α", "β", "γ", "δ", "Δ", "θ", "λ", "€", "£", "¥", "₨", "¢", "§", "¶", "†", "‡", "•", "…", "–", "—", "«", "»", "‘", "’", "“", "”", "←", "↑", "→", "↓", "↔", "⇒", "✓", "✗", "★", "☆", "♥", "☎", "✉", "۔", "؟", "،", "؛", "﷽", "ﷲ", "ﷺ", "½", "¼", "¾", "²", "³", "№"];

/** Shapes drawn as small SVG pictures that go into the page. */
export const SHAPES: [string, string][] = [["rect", "Rectangle"], ["round", "Rounded rectangle"], ["ellipse", "Oval"], ["triangle", "Triangle"], ["diamond", "Diamond"], ["arrow", "Right arrow"], ["star", "Star"], ["line", "Line"], ["heart", "Heart"], ["check", "Check mark"]];
export function shapeSvg(kind: string, fill = "#2b579a", stroke = "#1b3a6b") {
  const body: Record<string, string> = {
    rect: `<rect x="3" y="3" width="194" height="114" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`,
    round: `<rect x="3" y="3" width="194" height="114" rx="22" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`,
    ellipse: `<ellipse cx="100" cy="60" rx="96" ry="56" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`,
    triangle: `<polygon points="100,4 196,116 4,116" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`,
    diamond: `<polygon points="100,4 196,60 100,116 4,60" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`,
    arrow: `<polygon points="4,40 120,40 120,8 196,60 120,112 120,80 4,80" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`,
    star: `<polygon points="100,4 124,44 170,50 136,82 146,116 100,96 54,116 64,82 30,50 76,44" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`,
    line: `<line x1="4" y1="60" x2="196" y2="60" stroke="${stroke}" stroke-width="5"/>`,
    heart: `<path d="M100 112 C20 60 30 8 70 8 C88 8 98 20 100 30 C102 20 112 8 130 8 C170 8 180 60 100 112Z" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`,
    check: `<polyline points="16,64 76,108 184,12" fill="none" stroke="${fill}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>`,
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120">${body[kind] ?? body.rect}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** Small icons for the page: each is a path on a 24 by 24 grid. */
export const ICONS: [string, string][] = [
  ["Home", "M3 11l9-8 9 8v10h-6v-6H9v6H3z"], ["Phone", "M6 2h12a1 1 0 011 1v18a1 1 0 01-1 1H6a1 1 0 01-1-1V3a1 1 0 011-1zm6 17a1 1 0 100-2 1 1 0 000 2z"], ["Mail", "M3 5h18v14H3zM3 5l9 8 9-8"], ["Clock", "M12 2a10 10 0 100 20 10 10 0 000-20zm1 5h-2v6l5 3 1-1.7-4-2.3z"],
  ["Pin", "M12 2a7 7 0 00-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 00-7-7zm0 9.5A2.5 2.5 0 1112 6a2.5 2.5 0 010 5.500z"], ["Cart", "M3 4h2l2.7 11h10.600L21 7H7M9 20a1.500 1.500 0 100-3 1.500 1.500 0 000 3zm9 0a1.500 1.500 0 100-3 1.500 1.500 0 000 3z"],
  ["Pill", "M10.500 3.500a5 5 0 017 7l-7 7a5 5 0 01-7-7zm-2 4l7 7"], ["Heart", "M12 21C4 14 2 9 5.500 6 8 4 11 5 12 8c1-3 4-4 6.500-2C22 9 20 14 12 21z"], ["Star", "M12 2l3 7 7 .6-5.500 4.800 1.800 7.100L12 17.500 5.700 21.500l1.800-7.100L2 9.600 9 9z"],
  ["Check", "M4 12l5 5L20 6"], ["Cross", "M5 5l14 14M19 5L5 19"], ["Info", "M12 2a10 10 0 100 20 10 10 0 000-20zm-1 6h2v2h-2zm0 4h2v6h-2z"], ["Warning", "M12 2L1 21h22zM11 9h2v6h-2zm0 8h2v2h-2z"], ["User", "M12 12a5 5 0 100-10 5 5 0 000 10zM3 22a9 9 0 0118 0z"],
  ["Calendar", "M4 5h16v16H4zM4 10h16M8 3v4M16 3v4"], ["Document", "M6 2h9l5 5v15H6zM14 2v6h6"], ["Printer", "M6 9V3h12v6M6 18H4v-8h16v8h-2M7 14h10v7H7z"], ["Lock", "M6 10V8a6 6 0 0112 0v2h1v12H5V10zm3 0h6V8a3 3 0 00-6 0z"], ["Globe", "M12 2a10 10 0 100 20 10 10 0 000-20zM2 12h20M12 2c3 3 4 6 4 10s-1 7-4 10c-3-3-4-6-4-10s1-7 4-10"],
];
export function iconSvg(path: string, colour = "#2b579a") {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="${colour}" fill-opacity=".15" stroke="${colour}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** A bar, line or pie chart as a picture. `rows` is "Label: value" per line. */
export function chartSvg(kind: "bar" | "line" | "pie", title: string, rows: { label: string; value: number }[]) {
  const W = 480, H = 290, pad = 44, colours = ["#2b579a", "#d83b01", "#107c10", "#ffb900", "#8764b8", "#00b7c3", "#e3008c", "#498205"];
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  let body = "";
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (kind === "pie") {
    const total = rows.reduce((a, r) => a + Math.max(0, r.value), 0) || 1; let a0 = -Math.PI / 2; const cx = 170, cy = 160, R = 100;
    rows.forEach((r, i) => { const a1 = a0 + (Math.max(0, r.value) / total) * Math.PI * 2, large = a1 - a0 > Math.PI ? 1 : 0; body += `<path d="M${cx} ${cy}L${cx + R * Math.cos(a0)} ${cy + R * Math.sin(a0)}A${R} ${R} 0 ${large} 1 ${cx + R * Math.cos(a1)} ${cy + R * Math.sin(a1)}Z" fill="${colours[i % 8]}"/><rect x="310" y="${70 + i * 22}" width="12" height="12" fill="${colours[i % 8]}"/><text x="328" y="${81 + i * 22}" font-size="13">${esc(r.label)} (${Math.round((r.value / total) * 100)}%)</text>`; a0 = a1; });
  } else {
    const bw = (W - pad * 2) / Math.max(1, rows.length);
    body += `<line x1="${pad}" y1="${H - pad}" x2="${W - pad / 2}" y2="${H - pad}" stroke="#888"/><line x1="${pad}" y1="40" x2="${pad}" y2="${H - pad}" stroke="#888"/>`;
    const pts: string[] = [];
    rows.forEach((r, i) => { const h = (r.value / max) * (H - pad - 50), x = pad + i * bw, y = H - pad - h;
      if (kind === "bar") body += `<rect x="${x + bw * 0.15}" y="${y}" width="${bw * 0.7}" height="${h}" fill="${colours[i % 8]}"/><text x="${x + bw / 2}" y="${y - 4}" font-size="11" text-anchor="middle">${r.value}</text>`;
      else { pts.push(`${x + bw / 2},${y}`); body += `<circle cx="${x + bw / 2}" cy="${y}" r="4" fill="${colours[0]}"/><text x="${x + bw / 2}" y="${y - 8}" font-size="11" text-anchor="middle">${r.value}</text>`; }
      body += `<text x="${x + bw / 2}" y="${H - pad + 16}" font-size="12" text-anchor="middle">${esc(r.label.slice(0, 12))}</text>`; });
    if (kind === "line") body = `<polyline points="${pts.join(" ")}" fill="none" stroke="${colours[0]}" stroke-width="3"/>` + body;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Arial,sans-serif"><rect width="${W}" height="${H}" fill="#fff" stroke="#ddd"/><text x="${W / 2}" y="26" font-size="16" font-weight="bold" text-anchor="middle">${esc(title)}</text>${body}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// ── Look of the document (Design tab) ──
export interface Look {
  theme: string; headFont: string; bodyFont: string; headColour: string; spacing: string;
  pageColour: string; border: string; watermark: string; columns: number; lineNumbers: boolean; hyphens: boolean;
  header: [string, string, string]; footer: [string, string, string];
}
export const DEFAULT_LOOK: Look = { theme: "Office", headFont: "", bodyFont: "", headColour: "", spacing: "normal", pageColour: "#ffffff", border: "none", watermark: "", columns: 1, lineNumbers: false, hyphens: false, header: ["", "", ""], footer: ["", "", ""] };
export const THEMES: { name: string; headFont: string; bodyFont: string; headColour: string; spacing: string }[] = [
  { name: "Office", headFont: "", bodyFont: "", headColour: "", spacing: "normal" },
  { name: "Classic", headFont: "Times New Roman", bodyFont: "Times New Roman", headColour: "#000000", spacing: "normal" },
  { name: "Modern", headFont: "Arial", bodyFont: "Arial", headColour: "#2b579a", spacing: "relaxed" },
  { name: "Formal", headFont: "Cambria", bodyFont: "Calibri", headColour: "#1f3864", spacing: "normal" },
  { name: "Elegant", headFont: "Georgia", bodyFont: "Georgia", headColour: "#7a1f3d", spacing: "relaxed" },
  { name: "Compact", headFont: "Calibri", bodyFont: "Calibri", headColour: "#217346", spacing: "tight" },
  { name: "Plain", headFont: "Courier New", bodyFont: "Courier New", headColour: "#333333", spacing: "tight" },
];
export const COLOUR_SETS: [string, string][] = [["Blue", "#2b579a"], ["Red", "#c8102e"], ["Green", "#217346"], ["Orange", "#d83b01"], ["Purple", "#6d28d9"], ["Teal", "#00828f"], ["Black", "#000000"], ["Brown", "#7a4a1d"]];
export const SPACING: Record<string, string> = { tight: "0 0 .25em", normal: "0 0 .5em", relaxed: "0 0 .9em" };

/** The CSS that gives a page its look. `scope` is the selector that holds the document's text. */
export function lookCss(l: Look, scope: string) {
  const sp = SPACING[l.spacing] ?? SPACING.normal;
  return `${scope}{${l.bodyFont ? `font-family:"${l.bodyFont}",Calibri,Arial,"Noto Nastaliq Urdu",sans-serif;` : ""}${l.columns > 1 ? `column-count:${l.columns};column-gap:2em;` : ""}${l.hyphens ? "hyphens:auto;" : ""}}
${scope} p,${scope} li{margin:${sp}}
${scope} h1,${scope} h2,${scope} h3{${l.headFont ? `font-family:"${l.headFont}",Calibri,Arial,"Noto Nastaliq Urdu",sans-serif;` : ""}${l.headColour ? `color:${l.headColour};` : ""}}
${l.lineNumbers ? `${scope}{counter-reset:ln}${scope}>p,${scope}>h1,${scope}>h2,${scope}>h3{counter-increment:ln;position:relative}${scope}>p::before,${scope}>h1::before,${scope}>h2::before,${scope}>h3::before{content:counter(ln);position:absolute;left:-2.2em;width:1.6em;text-align:right;font:10px Arial;color:#888}` : ""}`;
}

// ── Contents, captions ──
export interface Heading { level: number; text: string }
export const headingsOf = (doc: any): Heading[] => { const out: Heading[] = []; doc.descendants((n: any) => { if (n.type.name === "heading" && n.textContent.trim()) out.push({ level: n.attrs.level, text: n.textContent.trim() }); }); return out; };
export const tocHtml = (hs: Heading[]) => `<h2>Contents</h2>${hs.map((h) => `<p style="margin-left:${(h.level - 1) * 1.4}em">${h.text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</p>`).join("")}`;

// ── Mail merge ──
export interface Recipients { fields: string[]; rows: Record<string, string>[] }
export function parseDelimited(text: string): Recipients {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { fields: [], rows: [] };
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const split = (line: string) => { const out: string[] = []; let cur = "", q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === sep) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
  const fields = split(lines[0]).map((f) => f.trim());
  return { fields, rows: lines.slice(1).map((l) => { const v = split(l); return Object.fromEntries(fields.map((f, i) => [f, (v[i] ?? "").trim()])); }) };
}
export const mergeTag = (f: string) => `«${f}»`;
export const merge = (html: string, row: Record<string, string>) => html.replace(/«([^»]+)»/g, (_, f) => (row[f] ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!));

/** The text that runs along a page's top or bottom, as CSS content for the print margin boxes. */
export const marginContent = (t: string) => {
  const parts = t.split(/(\{page\}|\{pages\}|\{date\})/).filter(Boolean).map((p) => (p === "{page}" ? "counter(page)" : p === "{pages}" ? "counter(pages)" : p === "{date}" ? `"${new Date().toLocaleDateString("en-GB")}"` : `"${p.replace(/["\\\n]/g, " ")}"`));
  return parts.length ? parts.join(" ") : '""';
};
