/** Choosing a driver's own paper type, quality and size for a job. Drivers name
 * these differently, so they are matched by what each one reports. */
import { PHOTO_SIZES } from "../../src/layout.ts";

/** One thing the driver can be set to. Sizes are in thousandths of a millimetre. */
export interface Option {
  name: string;
  label: string;
  width?: number;
  height?: number;
}

/** The driver's settings, keyed by the Windows print schema's name without its prefix. */
export type Features = Record<string, { name: string; options: Option[] }>;

export interface Pick {
  feature: string;
  option: string;
}

export interface JobSettings {
  media?: "plain" | "photo";
  quality?: "normal" | "high";
  finish?: "glossy" | "matte";
  photoSize?: string;
  /** true: edge to edge; false: with a white border; left out: only borderless when a photo size is chosen. */
  borderless?: boolean;
}

const words = (o: Option) => `${o.name.split(":").pop()} ${o.label}`.toLowerCase();
const isPhoto = (o: Option) => /photo|gloss|matte|luster|lustre|satin/.test(words(o)) && !/plain|label|transparen/.test(words(o));

const sizeOption = (features: Features, mm: readonly [number, number]) => {
  const close = (have: number | undefined, want: number) => have !== undefined && Math.abs(have - want * 1000) <= 2000;
  const fits = (features.PageMediaSize?.options ?? []).filter((o) => close(o.width, mm[0]) && close(o.height, mm[1]));
  return fits.find((o) => !/borderless|full.?bleed/.test(words(o))) ?? fits[0];
};

export const hasPhotoPaper = (features: Features) => !!features.PageMediaType?.options.some(isPhoto);
export const photoSizes = (features: Features) => PHOTO_SIZES.filter((s) => sizeOption(features, s.mm)).map((s) => s.id);

/** Whether a job asks for anything beyond the printer's everyday settings. */
export const needsSetUp = (job: JobSettings) => job.media === "photo" || job.quality === "high" || !!job.photoSize || job.borderless !== undefined;

export function pickSettings(features: Features, job: JobSettings): Pick[] {
  const picks: Pick[] = [];
  const take = (key: string, option: Option | undefined) => {
    if (option) picks.push({ feature: features[key].name, option: option.name });
    return !!option;
  };
  if (job.media === "photo") {
    const papers = (features.PageMediaType?.options ?? []).filter(isPhoto);
    const matte = papers.filter((o) => /matte/.test(words(o))), shiny = papers.filter((o) => !/matte/.test(words(o)));
    const glossy = shiny.find((o) => /gloss/.test(words(o))) ?? shiny[0];
    take("PageMediaType", job.finish === "matte" ? (matte[0] ?? glossy) : (glossy ?? matte[0]));
  }
  if (job.quality === "high") {
    const best = (key: string, order: RegExp[]) => {
      const options = features[key]?.options ?? [];
      return order.map((r) => options.find((o) => r.test(words(o)))).find(Boolean);
    };
    const order = job.media === "photo" ? [/photographic/, /best/, /high|fine/] : [/high|fine/, /best/, /photographic/];
    // Drivers offer quality in different places; the finest resolution is the last resort.
    if (!take("PageOutputQuality", best("PageOutputQuality", order)) && !take("PagePhotoPrintingIntent", best("PagePhotoPrintingIntent", [/best/]))) {
      const dots = (o: Option) => (o.width ?? 0) * (o.height ?? 0);
      const finest = [...(features.PageResolution?.options ?? [])].sort((a, b) => dots(b) - dots(a));
      if (finest.length > 1) take("PageResolution", finest[0]);
    }
  }
  if (job.photoSize) {
    const size = PHOTO_SIZES.find((s) => s.id === job.photoSize);
    if (size) take("PageMediaSize", sizeOption(features, size.mm));
  }
  if (job.photoSize || job.borderless !== undefined) {
    const layouts = features.PageBorderless?.options ?? [];
    const edgeToEdge = job.borderless ?? true;
    take("PageBorderless", layouts.find((o) => /borderless/.test(words(o)) === edgeToEdge));
  }
  return picks;
}
