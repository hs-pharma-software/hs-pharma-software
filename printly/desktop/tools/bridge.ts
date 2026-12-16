/**
 * What "Print a file" can ask of the computer. In the Windows app's own Tools
 * window the app answers directly. Inside the shop's portal (a page within
 * the portal's window) the portal answers by message; in an ordinary browser
 * nothing does, and the browser's own print window is used.
 */
import type { PrinterRow, PrintSettings } from "./ui.ts";

type Abilities = { printers: boolean; word: boolean };

const waiting = new Map<number, [(value: any) => void, (error: Error) => void]>();
let next = 0;
const framed = window.parent !== window;

window.addEventListener("message", (e) => {
  const m = e.data;
  if (e.source !== window.parent || e.origin !== location.origin || !m || m.printley !== "reply") return;
  const found = waiting.get(m.id);
  waiting.delete(m.id);
  if (found) m.error ? found[1](new Error(String(m.error))) : found[0](m.value);
});

function ask<T>(op: string, data: Record<string, unknown>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => (waiting.delete(id), reject(new Error("The computer didn't answer. Try again."))), ms);
    waiting.set(id, [(v) => (clearTimeout(timer), resolve(v)), (err) => (clearTimeout(timer), reject(err))]);
    window.parent.postMessage({ printley: "studio", id, op, ...data }, location.origin);
  });
}

export async function abilities(): Promise<Abilities> {
  if (window.tools?.printers) return { printers: true, word: !!window.tools.wordToPdf };
  if (!framed) return { printers: false, word: false };
  try {
    return await ask<Abilities>("abilities", {}, 1500);
  } catch {
    return { printers: false, word: false };
  }
}

export const printers = (): Promise<PrinterRow[]> => (window.tools?.printers ? window.tools.printers() : ask("printers", {}, 120_000));

export const printPdf = (pdf: Uint8Array, settings: PrintSettings): Promise<void> => (window.tools?.print ? window.tools.print({ pdf, settings }) : ask("print", { pdf, settings }, 240_000));

export const printerSettings = (name: string): Promise<void> => (window.tools?.printerSettings ? window.tools.printerSettings(name) : ask("printer-settings", { name }, 30_000));

export const wordToPdf = (name: string, bytes: Uint8Array): Promise<Uint8Array> => (window.tools?.wordToPdf ? window.tools.wordToPdf({ name, bytes }) : ask("word", { name, bytes }, 180_000));

/** The browser's own print window, for a PDF held in memory. */
export function printInBrowser(pdf: Uint8Array) {
  const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: "application/pdf" }));
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.src = url;
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
  };
  document.body.append(frame);
  setTimeout(() => (frame.remove(), URL.revokeObjectURL(url)), 10 * 60_000);
}
