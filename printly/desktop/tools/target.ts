/** Getting a file under a size limit (upload forms ask for "at most 50 KB"). */

/**
 * The best JPEG of a picture that is no bigger than `limit`: the highest quality
 * that fits, and if even a fair quality doesn't, a smaller picture.
 * `encodeAt` makes the picture at a fraction of its size and a JPEG quality.
 * Returns the smallest it could make when nothing fits.
 */
export async function fitPicture(encodeAt: (scale: number, quality: number) => Promise<Uint8Array>, limit: number) {
  let smallest: Uint8Array | null = null;
  for (let scale = 1; scale > 0.02; scale *= 0.8) {
    // Below this, a smaller picture looks better than a rougher one.
    const floor = await encodeAt(scale, 0.4);
    if (!smallest || floor.length < smallest.length) smallest = floor;
    if (floor.length > limit) continue;
    let best = floor;
    let low = 0.4;
    let high = 0.95;
    for (let i = 0; i < 6; i++) {
      const quality = (low + high) / 2;
      const out = await encodeAt(scale, quality);
      if (out.length <= limit) {
        best = out;
        low = quality;
      } else high = quality;
    }
    return { bytes: best, fits: true };
  }
  return { bytes: smallest!, fits: false };
}

/** Page sharpness and JPEG quality to try for a PDF, sharpest first. */
export const PDF_STEPS: [dpi: number, quality: number][] = [[150, 0.75], [130, 0.65], [110, 0.6], [100, 0.5], [85, 0.45], [72, 0.4], [60, 0.35], [50, 0.3], [40, 0.25]];
