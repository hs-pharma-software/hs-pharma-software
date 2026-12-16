/** Mavin Slides: what a deck is made of, and the small helpers around it. */
export type ShapeKind = "rect" | "round" | "ellipse" | "triangle" | "diamond" | "arrow" | "star" | "line";
export interface El {
  id: string;
  type: "text" | "shape" | "image" | "table";
  x: number; y: number; w: number; h: number;
  html?: string; ph?: string;
  font?: string; size?: number; bold?: boolean; italic?: boolean; underline?: boolean;
  color?: string; // "auto" follows the theme
  align?: "left" | "center" | "right" | "justify";
  valign?: "top" | "middle" | "bottom";
  fill?: string | null; line?: string | null; lineW?: number;
  shape?: ShapeKind; src?: string; rows?: string[][]; bullets?: boolean; anim?: string;
}
export interface Slide { id: string; bg?: string | null; els: El[]; notes: string; transition: string; hidden?: boolean; advance?: number }
export interface Deck { w: number; h: number; theme: { name: string; bg: string; fg: string }; slides: Slide[]; footer?: { text: string; num: boolean; date: boolean } }

let counter = 0;
export const uid = () => `e${Date.now().toString(36)}${(counter++).toString(36)}`;

export const THEMES: { name: string; bg: string; fg: string }[] = [
  { name: "Office", bg: "#ffffff", fg: "#222222" },
  { name: "Light grey", bg: "#f2f2f2", fg: "#222222" },
  { name: "Dark", bg: "#1f1f2e", fg: "#ffffff" },
  { name: "Ocean", bg: "#0b3d63", fg: "#ffffff" },
  { name: "Forest", bg: "#e8f3ea", fg: "#1b4d2b" },
  { name: "Warm", bg: "#fff4e5", fg: "#5b2c06" },
  { name: "Purple", bg: "#f3effb", fg: "#3b1d7a" },
];

export const SHAPES: [ShapeKind, string][] = [["rect", "Rectangle"], ["round", "Rounded rectangle"], ["ellipse", "Oval"], ["triangle", "Triangle"], ["diamond", "Diamond"], ["arrow", "Arrow"], ["star", "Star"], ["line", "Line"]];

export const LAYOUTS = ["Title Slide", "Title and Content", "Two Content", "Title Only", "Blank"] as const;

const text = (x: number, y: number, w: number, h: number, ph: string, size: number, extra: Partial<El> = {}): El => ({ id: uid(), type: "text", x, y, w, h, html: "", ph, size, font: "Calibri", color: "auto", align: "left", valign: "top", ...extra });

export function newSlide(layout: (typeof LAYOUTS)[number], deck: { w: number; h: number }): Slide {
  const { w, h } = deck;
  const els: El[] = [];
  if (layout === "Title Slide") {
    els.push(text(w * 0.1, h * 0.3, w * 0.8, h * 0.2, "Click to add title", 44, { align: "center", valign: "middle", bold: true }));
    els.push(text(w * 0.1, h * 0.52, w * 0.8, h * 0.14, "Click to add subtitle", 24, { align: "center", valign: "top" }));
  } else if (layout === "Title and Content") {
    els.push(text(w * 0.06, h * 0.06, w * 0.88, h * 0.16, "Click to add title", 36, { valign: "middle", bold: true }));
    els.push(text(w * 0.06, h * 0.26, w * 0.88, h * 0.64, "Click to add text", 24, { bullets: true }));
  } else if (layout === "Two Content") {
    els.push(text(w * 0.06, h * 0.06, w * 0.88, h * 0.16, "Click to add title", 36, { valign: "middle", bold: true }));
    els.push(text(w * 0.06, h * 0.26, w * 0.43, h * 0.64, "Click to add text", 22, { bullets: true }));
    els.push(text(w * 0.51, h * 0.26, w * 0.43, h * 0.64, "Click to add text", 22, { bullets: true }));
  } else if (layout === "Title Only") {
    els.push(text(w * 0.06, h * 0.06, w * 0.88, h * 0.16, "Click to add title", 36, { valign: "middle", bold: true }));
  }
  return { id: uid(), els, notes: "", transition: "none" };
}

export const newDeck = (): Deck => {
  const d = { w: 960, h: 540, theme: THEMES[0], slides: [] as Slide[] };
  d.slides.push(newSlide("Title Slide", d));
  return d;
};

/** The colour a piece of text is drawn in. */
export const textColour = (el: El, deck: Deck) => (!el.color || el.color === "auto" ? deck.theme.fg : el.color);
export const slideBg = (s: Slide, deck: Deck) => s.bg ?? deck.theme.bg;
export const isEmptyText = (html?: string) => !html || !html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
