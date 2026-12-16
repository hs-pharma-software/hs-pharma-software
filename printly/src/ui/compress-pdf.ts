/** Makes a PDF that is too big to send smaller in the browser: the same pages and paper sizes,
 * drawn as pictures at a lower sharpness. Gentlest step first; stops at the first that fits.
 * A PDF up to the server's big-PDF limit is sent as it is, so its print quality is not touched. */
export const MAX_PDF_UPLOAD = 120 * 1024 * 1024;
export const COMPRESS_ABOVE = MAX_PDF_UPLOAD;
/** Pictures and Word, Excel and PowerPoint files. */
export const MAX_UPLOAD = 50 * 1024 * 1024;

const STEPS: [dpi: number, quality: number][] = [[200, 0.8], [150, 0.7], [110, 0.6]];

export async function compressPdf(file: File, onPage?: (page: number, of: number) => void): Promise<File | null> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  const { PDFDocument } = await import("pdf-lib");
  const source = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  let best: Uint8Array | null = null;
  for (const [dpi, quality] of STEPS) {
    const out = await PDFDocument.create();
    for (let n = 1; n <= source.numPages; n++) {
      const page = await source.getPage(n);
      const points = page.getViewport({ scale: 1 });
      const view = page.getViewport({ scale: dpi / 72 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(view.width);
      canvas.height = Math.ceil(view.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: view, canvas } as any).promise;
      const blob = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/jpeg", quality));
      const jpg = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      out.addPage([points.width, points.height]).drawImage(jpg, { x: 0, y: 0, width: points.width, height: points.height });
      canvas.width = canvas.height = 0;
      page.cleanup();
      onPage?.(n, source.numPages);
    }
    const made = await out.save();
    if (!best || made.length < best.length) best = made;
    if (made.length <= MAX_PDF_UPLOAD * 0.9) break;
  }
  if (!best || best.length >= file.size) return null;
  return new File([best as BlobPart], file.name, { type: "application/pdf" });
}
