/** Print settings and prices. The server's answer is the only price that counts. */
import { limits } from "./config.ts";
import { bad, whole } from "./util.ts";

export type Media = "plain" | "photo";
export type Quality = "normal" | "high";

export interface PrintOptions {
  paper: string;
  media: Media;
  quality: Quality;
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
  media: Media;
  per_page_paisa: number;
}

/** Prices beside the per-page rate card. A missing figure means "no special price". */
export interface ExtraPrices {
  /** Added to every printed page in high quality. */
  high?: Partial<Record<Media, number>>;
  /** One CNIC copy (a sheet can hold several); the "Bulk" price applies when more than two are ordered. */
  cnic?: { bw?: number; bwBulk?: number; colour?: number; colourBulk?: number };
  /** A whole sheet of passport photos, by how many photos are on it. */
  photos?: Partial<Record<Media, Record<string, number>>>;
}

export interface Product {
  kind: "cnic" | "photos";
  /** Photos or CNIC copies on the sheet. */
  count: number;
}

export interface Capabilities {
  colour: boolean;
  duplex: boolean;
  paper: string[];
}

export const PAPER_SIZES = ["A4", "A3", "A5", "Letter", "Legal"];
export const PHOTO_COUNTS = [4, 8, 16, 25];
/** More copies than this get the CNIC bulk price. */
export const CNIC_BULK_OVER = 2;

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
    media: raw?.media === "photo" ? "photo" : "plain",
    quality: raw?.quality === "high" ? "high" : "normal",
    colour: raw?.colour === true,
    duplex,
    copies: whole(raw?.copies ?? 1, "Copies", 1, limits.maxCopies),
    pages,
    orientation,
    scaling: raw?.scaling === "actual" ? "actual" : "fit",
  };
}

export const supports = (c: Capabilities, o: PrintOptions) => c.paper.includes(o.paper) && (!o.colour || c.colour) && (o.duplex === "none" || c.duplex);

const describe = (o: PrintOptions, duplex: boolean) => `${o.colour ? "colour" : "black and white"} ${duplex ? "double-sided " : ""}${o.paper}${o.media === "photo" ? " on photo paper" : ""}`;

export function priceOf(options: PrintOptions, totalPages: number, rates: Rate[], extra: ExtraPrices = {}, product: Product | null = null) {
  const pages = selectedPages(options.pages, totalPages).length;
  // One page can't be double-sided: it is charged and printed single-sided.
  const duplex = options.duplex !== "none" && pages > 1;
  const printedPages = pages * options.copies;
  const sheets = (duplex ? Math.ceil(pages / 2) : pages) * options.copies;

  let high = 0;
  if (options.quality === "high") {
    const perPage = extra.high?.[options.media];
    if (perPage === undefined) throw bad("This shop doesn't offer high quality on that paper.", "no_rate");
    high = perPage;
  }

  // A CNIC copy or a photo sheet has its own price, when the shop has set it.
  let perCopy: number | undefined;
  let units = options.copies;
  if (product?.kind === "cnic" && options.media === "plain") {
    const c = extra.cnic ?? {};
    const single = options.colour ? c.colour : c.bw;
    const bulk = options.colour ? c.colourBulk : c.bwBulk;
    units = options.copies * product.count;
    perCopy = units > CNIC_BULK_OVER ? (bulk ?? single) : single;
  }
  if (product?.kind === "photos") perCopy = extra.photos?.[options.media]?.[String(product.count)];
  if (perCopy !== undefined) return { printedPages, sheets, pricePaisa: perCopy * units + high * printedPages };

  const rate = rates.find((r) => r.paper === options.paper && r.colour === options.colour && r.duplex === duplex && r.media === options.media);
  if (!rate) throw bad(`This shop has no price for ${describe(options, duplex)}.`, "no_rate");
  return { printedPages, sheets, pricePaisa: printedPages * (rate.per_page_paisa + high) };
}
