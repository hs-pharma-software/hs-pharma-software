/**
 * The Tools window: scanning and PDF jobs done on this computer. Its page is
 * served from the app itself, and may only ask for the few things listed here.
 */
import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from "electron";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { listScanners, scanPage } from "./scanner.ts";

const root = join(import.meta.dirname, "..");
const pages = join(root, "ui", "tools");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };

let window: BrowserWindow | null = null;
let settingsFile = "";
let askShop: () => Promise<string[] | undefined> = async () => undefined;

function settings(): { folder?: unknown; off?: unknown } {
  try {
    return JSON.parse(readFileSync(settingsFile, "utf8"));
  } catch {
    return {};
  }
}
const remember = (patch: object) => writeFileSync(settingsFile, JSON.stringify({ ...settings(), ...patch }));

/** The tools PrintLey has switched off for this shop. Without the internet, the last answer stands. */
async function switchedOff(): Promise<string[]> {
  try {
    const off = await Promise.race([askShop(), new Promise<undefined>((r) => setTimeout(r, 4000))]);
    if (Array.isArray(off)) remember({ off });
  } catch {
    /* offline */
  }
  const saved = settings().off;
  return Array.isArray(saved) ? saved.map(String) : [];
}

/** Must run before the app is ready. */
export function registerToolsScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: "pltools", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
}

function folder(): string {
  const saved = settings().folder;
  if (typeof saved === "string" && existsSync(saved)) return saved;
  const standard = join(app.getPath("documents"), "PrintLey");
  mkdirSync(standard, { recursive: true });
  return standard;
}

/** Writes into the chosen folder, never over a file that is already there. */
function save({ name, bytes }: { name: string; bytes: Uint8Array }) {
  const clean = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+/, "").trim().slice(-120) || "file";
  const ext = extname(clean);
  if (![".pdf", ".jpg", ".png", ".webp", ".bmp", ".txt", ".docx"].includes(ext.toLowerCase())) throw new Error("That kind of file can't be saved.");
  const stem = clean.slice(0, -ext.length);
  const to = folder();
  for (let n = 1; ; n++) {
    const path = join(to, n === 1 ? clean : `${stem} (${n})${ext}`);
    try {
      writeFileSync(path, bytes, { flag: "wx" });
      return path;
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST" || n > 999) throw new Error("The file couldn't be saved. Choose another folder.");
    }
  }
}

/** A web page or an HTML file drawn out of sight and printed to PDF. */
async function htmlToPdf({ url, file }: { url?: string; file?: string }) {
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

const handlers: Record<string, (value: any) => unknown> = {
  info: async () => ({ folder: folder(), off: await switchedOff() }),
  async chooseFolder() {
    const picked = await dialog.showOpenDialog(window!, { title: "Where should files be saved?", defaultPath: folder(), properties: ["openDirectory", "createDirectory"] });
    if (!picked.canceled && picked.filePaths[0]) remember({ folder: picked.filePaths[0] });
    return folder();
  },
  openFolder: async () => void (await shell.openPath(normalize(folder() + sep))),
  save,
  scanners: () => listScanners(),
  scan: ({ device, dpi, mode }) => scanPage(String(device), Number(dpi), Number(mode)),
  htmlToPdf,
};

/** Call once when the app is ready; `dataDir` keeps the chosen folder, and
 * `shop` asks the server which tools are switched off. */
export function setupTools(dataDir: string, shop: typeof askShop) {
  askShop = shop;
  mkdirSync(dataDir, { recursive: true });
  settingsFile = join(dataDir, "tools.json");
  protocol.handle("pltools", (request) => {
    const path = normalize(join(pages, decodeURIComponent(new URL(request.url).pathname)));
    try {
      if (!path.startsWith(pages + sep)) throw new Error("outside");
      return new Response(new Uint8Array(readFileSync(path)), { headers: { "content-type": TYPES[extname(path)] ?? "application/octet-stream" } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(`tools:${name}`, (event, value) => {
      if (event.sender !== window?.webContents || !event.senderFrame?.url.startsWith("pltools://app/")) throw new Error("Not allowed");
      return handler(value);
    });
  }
}

export function openTools(id = "") {
  const tool = /^[a-z-]{1,20}$/.test(id) ? id : "";
  if (window) {
    if (tool) void window.webContents.executeJavaScript(`location.hash = ${JSON.stringify(tool)}`);
    return window.show();
  }
  window = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: "PrintLey Tools",
    icon: join(root, "ui", "icon.png"),
    autoHideMenuBar: true,
    backgroundColor: "#f8f5fc",
    webPreferences: { preload: join(import.meta.dirname, "preload-tools.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.on("closed", () => (window = null));
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (e) => e.preventDefault());
  void window.loadURL(`pltools://app/index.html#${tool}`);
}
