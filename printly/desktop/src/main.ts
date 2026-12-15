/**
 * PrintLey Shop for Windows. The same print engine as the command-line agent,
 * with a window: connect to the shop, choose which printer does what, open a
 * printer's own settings, work the order queue, and use the shop tools (scanning
 * and PDF jobs). It keeps printing from the
 * tray when the window is closed, so "Paid & Print" on the owner's phone reaches
 * the printer.
 */
import { app, BrowserWindow, ipcMain, Menu, nativeImage, shell, Tray } from "electron";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { client, createAgent } from "../../agent/src/agent.ts";
import type { Client } from "../../agent/src/agent.ts";
import { protect, sumatraPath, unprotect, windowsDriver } from "../../agent/src/windows.ts";
import { actions as studio } from "./studio.ts";
import { configureFonts } from "./fonts.ts";
import { openTools, registerToolsScheme, setupTools } from "./tools.ts";

// The PDF printer that comes inside the installer, used before any copy already on the computer.
process.env.PRINTLY_SUMATRA ||= join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "vendor"), "SumatraPDF", "SumatraPDF.exe");

// On some internet connections the app's browser has every HTTP/2 page reset
// (ERR_CONNECTION_RESET) while HTTP/1.1 goes through, so HTTP/1.1 is used.
app.commandLine.appendSwitch("disable-http2");

const root = join(import.meta.dirname, "..");
const dir = process.env.PRINTLY_AGENT_DIR || join(process.env.LOCALAPPDATA || app.getPath("userData"), "PrintLeyAgent");
const configFile = join(dir, "config.json");

let window: BrowserWindow | null = null;
let orders: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let connection: { server: string; api: Client; stop: AbortController } | null = null;
const log: string[] = [];

function note(line: string) {
  log.unshift(`${new Date().toLocaleTimeString("en-GB")}  ${line}`);
  log.length = Math.min(log.length, 100);
}

function start(server: string, token: string) {
  connection?.stop.abort();
  const api = client(server, token);
  const stop = new AbortController();
  connection = { server, api, stop };
  note("Waiting for orders");
  void createAgent({ api, driver: windowsDriver, dir, log: note }).run(stop.signal);
}

async function resume() {
  try {
    const saved = JSON.parse(readFileSync(configFile, "utf8")) as { server: string; token: string };
    start(saved.server, await unprotect(saved.token));
  } catch {
    /* not connected yet */
  }
}

/** Only a printer Windows itself lists may be named to a Windows command. */
async function knownPrinter(name: unknown) {
  const printers = await windowsDriver.listPrinters();
  const found = printers.find((p) => p.systemName === name);
  if (!found) throw new Error("That printer isn't on this computer any more.");
  return found.systemName;
}

/** A shop's internet drops now and then, so one failed try isn't the answer. If
 * it still won't load, the window stays and says why, with a way to try again. */
async function loadPortal(target: BrowserWindow, url: string) {
  let code = "no connection";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await target.loadURL(url);
    } catch (e) {
      if (target.isDestroyed()) return;
      code = (e as { code?: string }).code ?? code;
      // The page moved itself on (to sign in, say) before it finished; that is not a failure.
      if (code === "ERR_ABORTED") return;
      note(`Orders page didn't load: ${code}`);
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  if (target.isDestroyed()) return;
  const page = `<!doctype html><meta charset="utf-8"><title>PrintLey orders</title><body style="font:16px system-ui;text-align:center;padding:60px"><h2>Couldn't reach PrintLey</h2><p>Check the internet connection, then try again.</p><p><a href="${url}">Try again</a></p><p style="color:#777;font-size:13px">${code.replace(/[^A-Z_0-9 a-z]/g, "")}</p>`;
  await target.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`).catch(() => {});
}

const handlers: Record<string, (value: any) => Promise<unknown>> = {
  async state() {
    const base = { connected: !!connection, server: connection?.server ?? "", log, renderer: !!sumatraPath(), startWithWindows: app.getLoginItemSettings().openAtLogin };
    if (!connection) return base;
    try {
      return { ...base, online: true, settings: await connection.api.settings() };
    } catch (e) {
      // 401: the owner disconnected this computer in the portal.
      if ((e as { status?: number }).status === 401) {
        await handlers.disconnect(null);
        return { ...base, connected: false };
      }
      return { ...base, online: false };
    }
  },
  async connect({ server, code }: { server: string; code: string }) {
    const address = String(server).trim().replace(/\/+$/, "");
    const { token } = await client(address, "").pair(String(code).trim(), hostname());
    mkdirSync(dir, { recursive: true });
    writeFileSync(configFile, JSON.stringify({ server: address, token: await protect(token) }), { mode: 0o600 });
    start(address, token);
    // Tell the server about the printers now, so the lists aren't empty on the first screen.
    await connection!.api.heartbeat(await windowsDriver.listPrinters());
  },
  async disconnect() {
    connection?.stop.abort();
    connection = null;
    orders?.close();
    rmSync(configFile, { force: true });
  },
  async save(patch) {
    await connection?.api.saveSettings(patch);
  },
  /** Windows' own dialogs: "preferences" is paper and quality, "properties" is the printer itself. */
  async dialog({ name, kind }: { name: string; kind: "preferences" | "properties" }) {
    const printer = await knownPrinter(name);
    execFile("rundll32.exe", ["printui.dll,PrintUIEntry", kind === "properties" ? "/p" : "/e", "/n", printer]);
  },
  async test(name: string) {
    await windowsDriver.testPage(await knownPrinter(name));
    note(`Test page sent to ${name}`);
  },
  async orders() {
    if (!connection) return;
    if (orders) return orders.focus();
    const opened = new BrowserWindow({ width: 1100, height: 780, title: "PrintLey orders", icon: join(root, "ui", "icon.png"), autoHideMenuBar: true, webPreferences: { partition: "persist:portal", preload: join(import.meta.dirname, "preload-portal.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    orders = opened;
    opened.on("closed", () => (orders = null));
    const home = new URL(connection.server).origin;
    // This window shows the shop's portal and nothing else.
    opened.webContents.on("will-navigate", (e, url) => new URL(url).origin !== home && e.preventDefault());
    // The one other window allowed: a customer's file, from the View button in the queue.
    opened.webContents.setWindowOpenHandler(({ url }) => {
      const to = new URL(url);
      if (to.origin !== home || !/^\/api\/shop\/jobs\/[0-9a-f-]+\/file$/.test(to.pathname)) return { action: "deny" };
      return { action: "allow", overrideBrowserWindowOptions: { width: 900, height: 900, title: "Customer file", autoHideMenuBar: true, webPreferences: { plugins: true } } };
    });
    await loadPortal(opened, `${home}/portal`);
  },
  async startWithWindows(on: boolean) {
    app.setLoginItemSettings({ openAtLogin: !!on, args: app.isPackaged ? [] : [root] });
  },
  async tools() {
    openTools();
  },
  async studio() {
    openTools("studio");
  },
  async getRenderer() {
    await shell.openExternal("https://www.sumatrapdfreader.org/download-free-pdf-viewer");
  },
};

function show() {
  if (window) return window.show();
  window = new BrowserWindow({
    width: 960,
    height: 760,
    minWidth: 720,
    minHeight: 560,
    title: "PrintLey Shop",
    icon: join(root, "ui", "icon.png"),
    autoHideMenuBar: true,
    backgroundColor: "#f8f5fc",
    webPreferences: { preload: join(import.meta.dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.on("close", (e) => {
    if (!quitting && connection) {
      e.preventDefault();
      window?.hide();
    }
  });
  window.on("closed", () => (window = null));
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void window.loadFile(join(root, "ui", "index.html"));
}

registerToolsScheme();
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.on("before-quit", () => (quitting = true));
  app.on("window-all-closed", () => !connection && app.quit());
  void app.whenReady().then(async () => {
    for (const [name, handler] of Object.entries(handlers)) {
      ipcMain.handle(name, async (event, value) => {
        // Only our own page may ask.
        if (event.sender !== window?.webContents) throw new Error("Not allowed");
        return handler(value);
      });
    }
    configureFonts(dir, () => connection?.server, async (name) => (connection ? connection.api.findFont(name) : { found: false }));
    setupTools(dir, async () => ((await connection?.api.settings()) as { toolsOff?: string[] } | undefined)?.toolsOff);
    // A tool tile clicked in the orders window. Only the shop's own portal may ask.
    ipcMain.handle("portal:openTool", (event, id) => {
      if (!connection || event.sender !== orders?.webContents || new URL(event.senderFrame?.url ?? "about:blank").origin !== new URL(connection.server).origin) throw new Error("Not allowed");
      openTools(String(id));
    });
    // "Print a file" in the portal: this computer's printers, printing, and Word to PDF.
    ipcMain.handle("portal:studio", (event, name, value) => {
      if (!connection || event.sender !== orders?.webContents || new URL(event.senderFrame?.url ?? "about:blank").origin !== new URL(connection.server).origin) throw new Error("Not allowed");
      if (typeof name !== "string" || !Object.hasOwn(studio, name)) throw new Error("Not allowed");
      return studio[name](value);
    });
    tray = new Tray(nativeImage.createFromPath(join(root, "ui", "icon.png")).resize({ width: 16, height: 16 }));
    tray.setToolTip("PrintLey Shop");
    tray.setContextMenu(Menu.buildFromTemplate([{ label: "Open PrintLey Shop", click: show }, { label: "Print a file", click: () => openTools("studio") }, { label: "Scan and PDF tools", click: () => openTools() }, { label: "Quit (printing stops)", click: () => app.quit() }]));
    tray.on("click", show);
    await resume();
    show();
  });
}
