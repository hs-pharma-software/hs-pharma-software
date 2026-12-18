/**
 * The Tools window: scanning and PDF jobs done on this computer. Its page is
 * served from the app itself, and may only ask for the few things listed here.
 */
import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from "electron";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { htmlToPdf } from "./html.ts";
import { listScanners, scanPage } from "./scanner.ts";
import { actions as fonts } from "./fonts.ts";
import { actions as studio } from "./studio.ts";

const root = join(import.meta.dirname, "..");
const pages = join(root, "ui", "tools");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };

let window: BrowserWindow | null = null;
let settingsFile = "";
/** Hands a finished file to the shop window (Mavin PDF); false when that window isn't open. */
let opener: (file: { name: string; bytes: Uint8Array }) => boolean = () => false;
export const setToolsOpener = (fn: typeof opener) => void (opener = fn);
let askShop: () => Promise<{ off?: string[]; premium?: boolean } | undefined> = async () => undefined;

function settings(): { folder?: unknown; off?: unknown; premium?: unknown } {
  try {
    return JSON.parse(readFileSync(settingsFile, "utf8"));
  } catch {
    return {};
  }
}
const remember = (patch: object) => writeFileSync(settingsFile, JSON.stringify({ ...settings(), ...patch }));

/** The tools PrintLey has switched off for this shop. Without the internet, the last answer stands. */
async function shopStanding(): Promise<{ off: string[]; premium: boolean }> {
  try {
    const answer = await Promise.race([askShop(), new Promise<undefined>((r) => setTimeout(r, 4000))]);
    if (answer && Array.isArray(answer.off)) remember({ off: answer.off, premium: answer.premium === true });
  } catch {
    /* offline */
  }
  const saved = settings();
  return { off: Array.isArray(saved.off) ? saved.off.map(String) : [], premium: saved.premium === true };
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

const handlers: Record<string, (value: any) => unknown> = {
  info: async () => ({ folder: folder(), ...(await shopStanding()) }),
  async chooseFolder() {
    const picked = await dialog.showOpenDialog(window!, { title: "Where should files be saved?", defaultPath: folder(), properties: ["openDirectory", "createDirectory"] });
    if (!picked.canceled && picked.filePaths[0]) remember({ folder: picked.filePaths[0] });
    return folder();
  },
  /** Only a file inside the save folder can be opened. */
  async showFile(path: string) {
    const full = normalize(String(path));
    if (!full.startsWith(normalize(folder() + sep)) || !existsSync(full) || statSync(full).size > 120 * 1024 * 1024) throw new Error("That file isn't in the PrintLey folder any more.");
    const name = full.slice(full.lastIndexOf(sep) + 1);
    if (!opener({ name, bytes: new Uint8Array(readFileSync(full)) })) await shell.openPath(full);
  },
  /** A link's file or page, fetched here because the Tools page itself may not reach other sites. */
  async fetchUrl(address: string) {
    const link = /^[a-z][a-z0-9+.-]*:/i.test(String(address)) ? String(address) : `https://${address}`;
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      throw new Error("That doesn't look like a link.");
    }
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) throw new Error("Paste a web link, like https://example.com/file.pdf");
    let res: Response;
    try {
      res = await net.fetch(url.href, { redirect: "follow", signal: AbortSignal.timeout(45_000) });
    } catch {
      throw new Error("That link couldn't be opened. Check the link and the internet connection.");
    }
    if (!res.ok) throw new Error(`That link answered with an error (${res.status}). It may need a login.`);
    const MAX = 120 * 1024 * 1024;
    if (Number(res.headers.get("content-length") ?? 0) > MAX) throw new Error("That file is bigger than 120 MB.");
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX) throw new Error("That file is bigger than 120 MB.");
    return { bytes, type: res.headers.get("content-type") ?? "" };
  },
  openFolder: async () => void (await shell.openPath(normalize(folder() + sep))),
  save,
  scanners: () => listScanners(),
  scan: ({ device, dpi, mode }) => scanPage(String(device), Number(dpi), Number(mode)),
  htmlToPdf,
  ...studio,
  ...fonts,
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
