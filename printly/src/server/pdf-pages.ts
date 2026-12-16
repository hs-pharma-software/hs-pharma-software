/**
 * Counts the pages of one big PDF in a process of its own, so a huge file can
 * never take the web server down with it. pdf.js reads only the page tree, so
 * it needs far less memory than loading every object the way pdf-lib does.
 *
 * Run: node pdf-pages.ts <file>   Prints {"pages":N} or {"error":"encrypted"|"damaged"}.
 */
import { readFile } from "node:fs/promises";

async function main(path: string) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  try {
    const task = pdfjs.getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0 });
    const doc = await task.promise;
    return { pages: doc.numPages };
  } catch (e) {
    return { error: (e as { name?: string }).name === "PasswordException" ? "encrypted" : "damaged" };
  }
}

process.stdout.write(JSON.stringify(await main(process.argv[2] ?? "")));
process.exit(0);
