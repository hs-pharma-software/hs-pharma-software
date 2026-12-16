/** Code 128 barcodes (sample labels): letters, digits and punctuation, with
 * runs of digits packed two to a symbol so the bars stay wide enough to scan
 * on a small label. No imports. */

/** Bar and space widths of every symbol: 0–102 data, 103–105 starts, 106 stop. */
const PATTERNS = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 " +
  "221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 " +
  "231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 " +
  "114131 311141 411131 211412 211214 211232 2331112"
).split(" ");
const START_B = 104, START_C = 105, CODE_C = 99, CODE_B = 100, STOP = 106;

/** The symbols of a text, with start, checksum and stop. */
export function code128Symbols(text: string): number[] {
  if (!text || !/^[\x20-\x7e]+$/.test(text)) throw new Error("A barcode holds plain letters, digits and punctuation only.");
  const digits = (at: number) => /^\d*/.exec(text.slice(at))![0].length;
  const out: number[] = [];
  let c = false;
  for (let i = 0; i < text.length;) {
    const run = digits(i);
    // Pairs of digits are worth it from four on (an odd one is left to set B).
    if (!c && run >= 4 && run % 2 === 0) { out.push(out.length ? CODE_C : START_C); c = true; continue; }
    if (c && run >= 2) { out.push(Number(text.slice(i, i + 2))); i += 2; continue; }
    if (c) { out.push(CODE_B); c = false; continue; }
    if (!out.length) out.push(START_B);
    out.push(text.charCodeAt(i) - 32);
    i++;
  }
  const check = out.reduce((sum, v, i) => sum + v * (i || 1), 0) % 103;
  return [...out, check, STOP];
}

/** The black bars as [start, width] in modules, and the whole width. */
export function code128Bars(text: string): { bars: [number, number][]; width: number } {
  const bars: [number, number][] = [];
  let x = 0;
  for (const s of code128Symbols(text)) {
    [...PATTERNS[s]].forEach((w, i) => {
      if (i % 2 === 0) bars.push([x, Number(w)]);
      x += Number(w);
    });
  }
  return { bars, width: x };
}
