/** A web page or an HTML file drawn out of sight and printed to PDF. */
import { BrowserWindow } from "electron";
import { existsSync, statSync } from "node:fs";

export async function htmlToPdf({ url, file }: { url?: string; file?: string }) {
  let address = "";
  if (url) {
    address = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
    if (!/^https?:\/\/[^/]+\.[^/]+/i.test(address)) throw new Error("Type a web address, like https://example.com");
  } else if (!file || !/\.html?$/i.test(file) || !existsSync(file) || !statSync(file).isFile()) throw new Error("Choose an HTML file.");

  // A file from the computer runs no scripts. A web page may, boxed in on its own.
  const page = new BrowserWindow({ show: false, width: 1000, height: 1400, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: !!url, partition: "html-to-pdf" } });
  page.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  page.webContents.session.on("will-download", (e) => e.preventDefault());
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("late")), 45_000)));
    await Promise.race([url ? page.loadURL(address) : page.loadFile(file!), late]);
    await new Promise((r) => setTimeout(r, 1200));
    return new Uint8Array(await page.webContents.printToPDF({ printBackground: true, pageSize: "A4" }));
  } catch {
    throw new Error(url ? "That page couldn't be opened. Check the address and the internet connection." : "That file couldn't be opened.");
  } finally {
    clearTimeout(timer);
    page.destroy();
  }
}
