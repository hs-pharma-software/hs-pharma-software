/** Print settings and prices. The server's answer is the only price that counts. */
import { limits } from "./config.ts";
import { bad, whole } from "./util.ts";

export interface PrintOptions {
  paper: string;
  colour: boolean;
  duplex: "none" | "long" | "short";
  copies: number;
  /** "all" or ranges such as "1-3,5". */
  pages: string;
  orientation: "auto" | "portrait" | "landscape";
  scaling: "fit" | "actual";
}

export interface Rate {
  paper: string;
  colour: boolean;
  duplex: boolean;
  per_page_paisa: number;
}

export interface Capabilities {
  colour: boolean;
  duplex: boolean;
  paper: string[];
}

export const PAPER_SIZES = ["A4", "A3", "A5", "Letter", "Legal"];

export function selectedPages(spec: string, total: number): number[] {
  const clean = spec.replace(/\s+/g, "").toLowerCase();
  if (!clean || clean === "all") return Array.from({ length: total }, (_, i) => i + 1);
  const picked = new Set<number>();
  for (const part of clean.split(",")) {
    const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(part);
    if (!m) throw bad("Write pages like 1-3,5.", "bad_pages");
    const from = Number(m[1]), to = Number(m[2] ?? m[1]);
    if (from < 1 || to < from || to > total) throw bad(`This file has ${total} page${total === 1 ? "" : "s"}.`, "bad_pages");
    for (let p = from; p <= to; p++) picked.add(p);
  }
  return [...picked].sort((a, b) => a - b);
}

export function readOptions(raw: any, totalPages: number): PrintOptions {
  const paper = String(raw?.paper ?? "A4");
  if (!PAPER_SIZES.includes(paper)) throw bad("That paper size isn't available.");
  const duplex = raw?.duplex === "long" || raw?.duplex === "short" ? raw.duplex : "none";
  const orientation = raw?.orientation === "portrait" || raw?.orientation === "landscape" ? raw.orientation : "auto";
  const pages = String(raw?.pages ?? "all").replace(/\s+/g, "") || "all";
  if (pages.length > 200) throw bad("That page range is too long.", "bad_pages");
  selectedPages(pages, totalPages);
  return {
    paper,
    colour: raw?.colour === true,
    duplex,
    copies: whole(raw?.copies ?? 1, "Copies", 1, limits.maxCopies),
    pages,
    orientation,
    scaling: raw?.scaling === "actual" ? "actual" : "fit",
  };
}

export const supports = (c: Capabilities, o: PrintOptions) => c.paper.includes(o.paper) && (!o.colour || c.colour) && (o.duplex === "none" || c.duplex);

export function priceOf(options: PrintOptions, totalPages: number, rates: Rate[]) {
  const pages = selectedPages(options.pages, totalPages).length;
  // One page can't be double-sided: it is charged and printed single-sided.
  const duplex = options.duplex !== "none" && pages > 1;
  const rate = rates.find((r) => r.paper === options.paper && r.colour === options.colour && r.duplex === duplex);
  if (!rate) throw bad(`This shop has no price for ${options.colour ? "colour" : "black and white"} ${duplex ? "double-sided " : ""}${options.paper}.`, "no_rate");
  return {
    printedPages: pages * options.copies,
    sheets: (duplex ? Math.ceil(pages / 2) : pages) * options.copies,
    pricePaisa: pages * options.copies * rate.per_page_paisa,
  };
}
