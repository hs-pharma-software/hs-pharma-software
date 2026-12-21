/** Cleaning up scans and photos: crop, turn, filters. The same filters as the phone app. */
import type { Box } from "./pdf.ts";

export type Filter = "original" | "auto" | "white" | "text" | "grey" | "bw" | "lighten" | "vivid" | "warm" | "cool" | "sepia" | "receipt";

export const FILTERS: [Filter, string][] = [
  ["original", "Original"],
  ["auto", "Auto enhance"],
  ["white", "White paper"],
  ["text", "Clear text"],
  ["grey", "Grey"],
  ["bw", "Black & white"],
  ["lighten", "Lighten"],
  ["vivid", "Vivid colour"],
  ["warm", "Warm"],
  ["cool", "Cool"],
  ["sepia", "Sepia"],
  ["receipt", "Receipt"],
];

export interface Edit {
  filter: Filter;
  /** Quarter turns to the right. */
  turns: number;
  /** The part to keep, as fractions of the turned picture. */
  crop: Box | null;
  /** Both run from -1 to 1. */
  brightness: number;
  contrast: number;
  /** How strongly the filter is applied, 0 to 1 (1 when missing). */
  intensity?: number;
}

export const untouched = (): Edit => ({ filter: "original", turns: 0, crop: null, brightness: 0, contrast: 0, intensity: 1 });

type Pixels = { data: Uint8ClampedArray; width: number; height: number };
const light = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

/** The colour of the bare paper in each small square, so shadows and tints can be evened out. */
function paper({ data, width, height }: Pixels) {
  const cell = 24;
  const w = Math.max(1, Math.ceil(width / cell));
  const h = Math.max(1, Math.ceil(height / cell));
  const sum = new Float32Array(w * h * 3);
  const count = new Float32Array(w * h);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = Math.floor(y / cell) * w + Math.floor(x / cell);
      const i = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) sum[c * 3 + k] += data[i + k];
      count[c]++;
    }
  }
  for (let c = 0; c < w * h; c++) for (let k = 0; k < 3; k++) sum[c * 3 + k] /= count[c] || 1;
  const around = (from: Float32Array, pick: (v: number[]) => number) => {
    const out = new Float32Array(from.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let k = 0; k < 3; k++) {
          const near: number[] = [];
          for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) {
            for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) near.push(from[(j * w + i) * 3 + k]);
          }
          out[(y * w + x) * 3 + k] = pick(near);
        }
      }
    }
    return out;
  };
  // The lightest nearby, so writing doesn't count as shadow; then smoothed.
  const smooth = around(around(sum, (v) => Math.max(...v)), (v) => v.reduce((a, b) => a + b, 0) / v.length);
  return (x: number, y: number, k: number) => {
    const px = Math.min(w - 1, Math.max(0, (x + 0.5) / cell - 0.5));
    const py = Math.min(h - 1, Math.max(0, (y + 0.5) / cell - 0.5));
    const x0 = Math.floor(px);
    const y0 = Math.floor(py);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const fx = px - x0;
    const fy = py - y0;
    const at = (i: number, j: number) => smooth[(j * w + i) * 3 + k];
    return Math.max(40, (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy);
  };
}

/** Applies the filter (at the chosen strength) and the two sliders to the pixels, in place. */
export function filterPixels(image: Pixels, edit: Pick<Edit, "filter" | "brightness" | "contrast" | "intensity">) {
  const k = edit.intensity === undefined ? 1 : Math.min(1, Math.max(0, edit.intensity));
  if (edit.filter === "original" || k >= 1) return filterFull(image, edit);
  // A weaker filter: the filtered picture is mixed with the original (the sliders stay at full strength).
  const before = new Uint8ClampedArray(image.data);
  filterFull(image, { ...edit, brightness: 0, contrast: 0 });
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = before[i + c] + (d[i + c] - before[i + c]) * k;
  if (edit.brightness || edit.contrast) filterFull(image, { filter: "original", brightness: edit.brightness, contrast: edit.contrast });
}

function filterFull(image: Pixels, edit: Pick<Edit, "filter" | "brightness" | "contrast">) {
  const { data, width } = image;
  const { filter } = edit;
  if (filter === "lighten") for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = 255 * Math.pow(data[i + c] / 255, 0.62);
  if (filter === "vivid")
    for (let i = 0; i < data.length; i += 4) {
      const l = light(data, i);
      for (let c = 0; c < 3; c++) data[i + c] = l + (data[i + c] - l) * 1.55;
    }
  if (filter === "warm") for (let i = 0; i < data.length; i += 4) ((data[i] *= 1.1), (data[i + 1] *= 1.02), (data[i + 2] *= 0.85));
  if (filter === "cool") for (let i = 0; i < data.length; i += 4) ((data[i] *= 0.87), (data[i + 1] *= 1.0), (data[i + 2] *= 1.12));
  if (filter === "sepia")
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      data[i] = 0.393 * r + 0.769 * g + 0.189 * b;
      data[i + 1] = 0.349 * r + 0.686 * g + 0.168 * b;
      data[i + 2] = 0.272 * r + 0.534 * g + 0.131 * b;
    }
  if (filter === "white" || filter === "text" || filter === "receipt") {
    const bare = paper(image);
    for (let i = 0; i < data.length; i += 4) {
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      const r = (data[i] * 255) / bare(x, y, 0);
      const g = (data[i + 1] * 255) / bare(x, y, 1);
      const b = (data[i + 2] * 255) / bare(x, y, 2);
      if (filter === "receipt") data[i] = data[i + 1] = data[i + 2] = (0.299 * r + 0.587 * g + 0.114 * b) > 170 ? 255 : (0.299 * r + 0.587 * g + 0.114 * b) * 0.35;
      else if (filter === "text") data[i] = data[i + 1] = data[i + 2] = ((0.299 * r + 0.587 * g + 0.114 * b - 100) * 255) / 105;
      else {
        data[i] = ((r - 35) * 255) / 195;
        data[i + 1] = ((g - 35) * 255) / 195;
        data[i + 2] = ((b - 35) * 255) / 195;
      }
    }
  }
  if (filter === "grey" || filter === "bw") for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = light(data, i);

  // Stretch a dim picture to the full range, ignoring the darkest and lightest half percent.
  let low = 0;
  let high = 255;
  if (filter === "auto" || filter === "grey" || filter === "bw") {
    const counts = new Array<number>(256).fill(0);
    for (let i = 0; i < data.length; i += 4) counts[Math.round(light(data, i))]++;
    const skip = data.length / 4 / 200;
    let a = 0;
    for (let seen = 0; a < 255 && seen + counts[a] <= skip; a++) seen += counts[a];
    let z = 255;
    for (let seen = 0; z > 0 && seen + counts[z] <= skip; z--) seen += counts[z];
    if (z - a >= 60) [low, high] = [a, z];
  }
  const gain = 1 + edit.contrast * 0.5;
  const lift = edit.brightness * 70;
  const tone = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) tone[v] = (((v - low) * 255) / (high - low) - 128) * gain + 128 + lift;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = tone[data[i]];
    data[i + 1] = tone[data[i + 1]];
    data[i + 2] = tone[data[i + 2]];
    if (filter === "bw") data[i] = data[i + 1] = data[i + 2] = data[i] > 135 ? 255 : 0;
  }
}

/** The picture turned, cropped, resized to at most `most` dots on its longer side, and filtered. */
export function draw(source: ImageBitmap | HTMLCanvasElement, edit: Edit, most: number): HTMLCanvasElement {
  const sideways = edit.turns % 2 !== 0;
  const tw = sideways ? source.height : source.width;
  const th = sideways ? source.width : source.height;
  const keep = edit.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const cw = Math.max(1, keep.w * tw);
  const ch = Math.max(1, keep.h * th);
  const scale = Math.min(1, most / Math.max(cw, ch));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(cw * scale));
  canvas.height = Math.max(1, Math.round(ch * scale));
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(scale, scale);
  g.translate(-keep.x * tw, -keep.y * th);
  g.translate(tw / 2, th / 2);
  g.rotate((edit.turns * Math.PI) / 2);
  g.drawImage(source, -source.width / 2, -source.height / 2);
  if (edit.filter !== "original" || edit.brightness || edit.contrast) {
    const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
    filterPixels(pixels, edit);
    g.putImageData(pixels, 0, 0);
  }
  return canvas;
}

export type ImageType = "jpg" | "png" | "webp" | "bmp";

/** A plain 24-bit bitmap, which the browser itself can't write. */
function bmp(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
  const row = Math.ceil((width * 3) / 4) * 4;
  const out = new Uint8Array(54 + row * height);
  const v = new DataView(out.buffer);
  v.setUint16(0, 0x4d42, true);
  v.setUint32(2, out.length, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, width, true);
  v.setInt32(22, height, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  v.setUint32(34, row * height, true);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = ((height - 1 - y) * width + x) * 4;
      out.set([data[from + 2], data[from + 1], data[from]], 54 + y * row + x * 3);
    }
  }
  return out;
}

export async function encode(canvas: HTMLCanvasElement, type: ImageType, quality = 0.9): Promise<Uint8Array> {
  if (type === "bmp") return bmp(canvas);
  const mime = type === "jpg" ? "image/jpeg" : `image/${type}`;
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, mime, quality));
  if (!blob) throw new Error("The picture couldn't be saved.");
  return new Uint8Array(await blob.arrayBuffer());
}
