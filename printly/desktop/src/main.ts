/**
 * PrintLey Shop for Windows. The same print engine as the command-line agent,
 * with a window: connect to the shop, choose which printer does what, open a
 * printer's own settings, work the order queue, and use the shop tools (scanning
 * and PDF jobs). It keeps printing from the
 * tray when the window is closed, so "Paid & Print" on the owner's phone reaches
 * the printer.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from "electron";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, extname, join } from "node:path";
import { client, createAgent } from "../../agent/src/agent.ts";
import type { Client } from "../../agent/src/agent.ts";
import { protect, sumatraPath, unprotect, windowsDriver } from "../../agent/src/windows.ts";
import qrcode from "qrcode-generator";
import { lanAddresses, lanReceiver, LAN_PORT } from "./lan.ts";
import { syncOfflineJobs } from "./offline-sync.ts";
import { actions as studio } from "./studio.ts";
import { configureFonts } from "./fonts.ts";
import { openTools, registerToolsScheme, setToolsOpener, setupTools } from "./tools.ts";
import { whatsappPanel } from "./whatsapp.ts";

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
const whatsapp = whatsappPanel({ dir, note: (line) => note(line), preloadHead: join(import.meta.dirname, "preload-wa.cjs") });
let tray: Tray | null = null;
let quitting = false;
let connection: { server: string; api: Client; stop: AbortController } | null = null;
const log: string[] = [];

// Offline LAN printing: phones on the shop's Wi-Fi send PDFs straight to this computer.
const lan = lanReceiver({ dir, driver: windowsDriver, stationName: hostname(), seal: protect, unseal: unprotect, log: (line) => note(line) });
const FIREWALL_RULE = "PrintLey LAN Printing";
const keepRunning = () => !!connection || lan.config().enabled;

function powershell(script: string, env: Record<string, string> = {}) {
  return new Promise<string>((resolve, reject) => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, ...env }, windowsHide: true, timeout: 120_000 }, (e, out, err) => (e ? reject(new Error(err.trim().split("\n")[0] || e.message)) : resolve(out.trim()))));
}
async function firewallOpen() {
  try {
    return /Enabled:\s+Yes/i.test(await powershell(`netsh advfirewall firewall show rule name='${FIREWALL_RULE}'`));
  } catch {
    return false;
  }
}

function note(line: string) {
  log.unshift(`${new Date().toLocaleTimeString("en-GB")}  ${line}`);
  log.length = Math.min(log.length, 100);
}

/** Offline prints are told to the shop's online records whenever the internet is there. */
setInterval(() => {
  if (connection) void syncOfflineJobs(lan, connection.api).catch(() => {});
}, 30_000);

function start(server: string, token: string) {
  connection?.stop.abort();
  const api = client(server, token);
  const stop = new AbortController();
  connection = { server, api, stop };
  note("Waiting for orders");
  void syncOfflineJobs(lan, api).catch(() => {});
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
    whatsapp.attach(opened);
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
  // ── Offline LAN printing ──
  async lanState() {
    const c = lan.config();
    const printers = await windowsDriver.listPrinters().catch(() => []);
    return {
      enabled: c.enabled, running: lan.running(), printer: c.printer, mode: c.mode, station: c.stationName, port: LAN_PORT, addresses: lanAddresses(), firewall: await firewallOpen(),
      printers: printers.map((p) => ({ name: p.systemName, health: p.health })), devices: lan.devices(), uploads: lan.uploads(), fingerprint: c.fingerprint?.slice(0, 16) ?? "",
      jobs: lan.jobs().slice(0, 60).map((j) => ({ id: j.id, state: j.state, detail: j.detail, name: j.fileName, from: j.deviceName, copies: j.options.copies, colour: j.options.colour, duplex: j.options.duplex, pay: j.pay, cash: j.cash, at: j.at })),
    };
  },
  async lanSet(patch: { enabled?: boolean; printer?: string; mode?: "approval" | "auto" }) {
    const next: { enabled?: boolean; printer?: string; mode?: "approval" | "auto" } = {};
    if (patch.printer !== undefined) next.printer = patch.printer ? await knownPrinter(patch.printer) : "";
    if (patch.mode !== undefined) next.mode = patch.mode === "auto" ? "auto" : "approval";
    if (patch.enabled !== undefined) {
      next.enabled = !!patch.enabled;
    }
    await lan.set(next);
  },
  async lanPair() {
    if (!lan.running()) throw new Error("Turn Offline LAN Printing on first.");
    if (!lanAddresses().length) throw new Error("This computer isn't on a Wi-Fi or cable network. Connect it to the shop's router first.");
    const { link, expires } = lan.newPairing();
    const q = qrcode(0, "M");
    q.addData(link);
    q.make();
    return { svg: q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }), expires };
  },
  async lanRevoke(id: string) { lan.revoke(String(id)); },
  async lanRelease({ id, cash }: { id: string; cash?: number }) { await lan.release(String(id), cash === undefined || Number.isNaN(Number(cash)) ? undefined : Number(cash)); },
  async lanPaidCash({ id, cash }: { id: string; cash: number }) { await lan.paidCash(String(id), Number(cash)); },
  async lanReject(id: string) { await lan.reject(String(id)); },
  async lanMarkPrinted(id: string) { await lan.markPrinted(String(id)); },
  /** Windows asks once for permission (a prompt that needs an administrator) to let the shop's own network reach the receiver. */
  async lanFirewall() {
    const exe = process.execPath;
    if (/["'`$;&|]/.test(exe)) throw new Error("This program's folder has a character that can't be used here.");
    const args = `advfirewall firewall add rule name="${FIREWALL_RULE}" dir=in action=allow protocol=TCP localport=${LAN_PORT} profile=private remoteip=localsubnet program="${exe}"`;
    await powershell(`Start-Process -FilePath netsh -ArgumentList $env:PRINTLY_ARGS -Verb RunAs -Wait -WindowStyle Hidden`, { PRINTLY_ARGS: args });
    if (!(await firewallOpen())) throw new Error("Windows didn't add the rule. Press Allow when Windows asks, or ask the person who looks after this computer.");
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

/** The floating "Receive from Mobile" window: a small always-on-top window beside whatever the shopkeeper is doing. */
let receiveWin: BrowserWindow | null = null;
function openReceive() {
  if (receiveWin && !receiveWin.isDestroyed()) {
    receiveWin.show();
    return receiveWin.focus();
  }
  receiveWin = new BrowserWindow({
    width: 470,
    height: 720,
    minWidth: 380,
    minHeight: 480,
    title: "Receive from Mobile",
    icon: join(root, "ui", "icon.png"),
    autoHideMenuBar: true,
    alwaysOnTop: true,
    backgroundColor: "#f8f5fc",
    webPreferences: { preload: join(import.meta.dirname, "preload-receive.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  receiveWin.on("closed", () => (receiveWin = null));
  receiveWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  receiveWin.webContents.on("will-navigate", (e) => e.preventDefault());
  void receiveWin.loadFile(join(root, "ui", "receive.html"));
}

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
    if (!quitting && keepRunning()) {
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
  app.on("window-all-closed", () => !keepRunning() && app.quit());
  void app.whenReady().then(async () => {
    for (const [name, handler] of Object.entries(handlers)) {
      ipcMain.handle(name, async (event, value) => {
        // Only our own page may ask.
        if (event.sender !== window?.webContents) throw new Error("Not allowed");
        return handler(value);
      });
    }
    configureFonts(dir, () => connection?.server, async (name) => (connection ? connection.api.findFont(name) : { found: false }));
    setupTools(dir, async () => {
      const s = (await connection?.api.settings()) as { toolsOff?: string[]; premium?: boolean } | undefined;
      return s && { off: s.toolsOff, premium: s.premium };
    });
    // The floating Receive from Mobile window. Only that window may ask.
    const receiving: Record<string, (value: any) => unknown> = {
      state: () => handlers.lanState(undefined),
      enable: (on) => handlers.lanSet({ enabled: !!on }),
      pair: () => handlers.lanPair(undefined),
      release: ({ id }) => handlers.lanRelease({ id: String(id) }),
      reject: (id) => handlers.lanReject(String(id)),
      revoke: (id) => handlers.lanRevoke(String(id)),
      close: () => receiveWin?.close(),
    };
    for (const [name, fn] of Object.entries(receiving)) {
      ipcMain.handle(`recv:${name}`, (event, value) => {
        if (!receiveWin || event.sender !== receiveWin.webContents) throw new Error("Not allowed");
        return fn(value);
      });
    }
    // A file finished in the Tools window opens in the orders window (Mavin PDF) when that window is open.
    setToolsOpener((file) => {
      if (!orders || orders.isDestroyed()) return false;
      orders.show();
      orders.webContents.send("portal:open", file);
      return true;
    });
    // A tool tile clicked in the orders window. Only the shop's own portal may ask.
    ipcMain.handle("portal:openTool", (event, id) => {
      if (!connection || event.sender !== orders?.webContents || new URL(event.senderFrame?.url ?? "about:blank").origin !== new URL(connection.server).origin) throw new Error("Not allowed");
      openTools(String(id));
    });
    // "Print a file" in the portal: this computer's printers, printing, and Word to PDF.
    ipcMain.handle("portal:studio", (event, name, value) => {
      if (!connection || event.sender !== orders?.webContents || new URL(event.senderFrame?.url ?? "about:blank").origin !== new URL(connection.server).origin) throw new Error("Not allowed");
      if (typeof name !== "string" || !Object.hasOwn(studio, name)) throw new Error("Not allowed");
      // The pages are drawn on the shop's own address, which only this app knows.
      return studio[name](name === "htmlPages" ? { ...value, origin: new URL(connection.server).origin } : value);
    });
    // The orders window's WhatsApp panel: saved chat files and the panel's own open/close. Only the shop's own portal may ask.
    ipcMain.handle("portal:whatsapp", (event, name, value) => {
      if (!connection || event.sender !== orders?.webContents || new URL(event.senderFrame?.url ?? "about:blank").origin !== new URL(connection.server).origin) throw new Error("Not allowed");
      switch (name) {
        case "state": return whatsapp.state();
        case "toggle": return whatsapp.toggle(typeof value === "boolean" ? value : undefined);
        case "files": return whatsapp.files();
        case "read": return whatsapp.read(String(value));
        case "printed": return whatsapp.printed(String(value?.id), !!value?.again);
        case "remove": return whatsapp.remove(String(value));
        default: throw new Error("Not allowed");
      }
    });
    // The workspace's queue and top bar: phones sending over the shop's Wi-Fi. Only the shop's own portal may ask.
    ipcMain.handle("portal:lan", async (event, name, value) => {
      if (!connection || event.sender !== orders?.webContents || new URL(event.senderFrame?.url ?? "about:blank").origin !== new URL(connection.server).origin) throw new Error("Not allowed");
      switch (name) {
        case "state": {
          const c = lan.config();
          return {
            enabled: c.enabled, running: lan.running(), printer: c.printer, mode: c.mode, station: c.stationName, devices: lan.devices().length,
            uploads: lan.uploads(),
            jobs: lan.jobs().slice(0, 60).map((j) => ({ id: j.id, state: j.state, detail: j.detail, name: j.fileName, from: j.deviceName, bytes: j.bytes, copies: j.options.copies, colour: j.options.colour, duplex: j.options.duplex, pay: j.pay, cash: j.cash, printer: j.printer ?? c.printer, at: j.at })),
          };
        }
        case "release": return handlers.lanRelease({ id: String(value?.id), cash: value?.cash });
        case "paidCash": return handlers.lanPaidCash({ id: String(value?.id), cash: Number(value?.cash) });
        case "reject": return handlers.lanReject(String(value));
        case "markPrinted": return handlers.lanMarkPrinted(String(value));
        // "Receive from Mobile" needs the pairing screen, which lives in the app's own window.
        case "pairing": return openReceive();
        default: throw new Error("Not allowed");
      }
    });
    ipcMain.handle("wa:head", (event, name) => {
      if (!whatsapp.isHead(event.sender)) throw new Error("Not allowed");
      if (name === "close") whatsapp.toggle(false);
      else if (name === "reload") whatsapp.reload();
      else if (name === "wide") whatsapp.wide();
    });
    // Open and save for Mavin Office (the browser pickers show nothing in this window). Only files the person picked in a Windows dialog can be written again.
    const chosen = new Set<string>();
    // Files the person picked in earlier visits, kept so the Recent list can open them again after a restart. Nothing else can be read.
    const knownFile = join(dir, "office-files.json");
    const known = new Set<string>((() => { try { return (JSON.parse(readFileSync(knownFile, "utf8")) as unknown[]).map(String).slice(0, 50); } catch { return []; } })());
    const remember = (path: string) => {
      chosen.add(path);
      known.delete(path);
      known.add(path);
      try { writeFileSync(knownFile, JSON.stringify([...known].slice(-50))); } catch { /* the list is a convenience */ }
    };
    const SAFE = new Set(["docx", "xlsx", "pptx", "pdf", "csv", "txt", "png", "jpg", "jpeg", "webp", "html", "htm", "json"]);
    const exts = (v: unknown) => (Array.isArray(v) ? v : []).map((e) => String(e).toLowerCase().replace(/[^a-z0-9]/g, "")).filter((e) => SAFE.has(e));
    const bytesIn = (v: unknown) => {
      if (!(v instanceof Uint8Array) || v.length > 200 * 1024 * 1024) throw new Error("That file is missing or too large.");
      return Buffer.from(v.buffer, v.byteOffset, v.length);
    };
    ipcMain.handle("portal:file", async (event, name, job) => {
      if (!connection || event.sender !== orders?.webContents || new URL(event.senderFrame?.url ?? "about:blank").origin !== new URL(connection.server).origin) throw new Error("Not allowed");
      const extensions = exts(job?.extensions);
      if (name === "open") {
        const r = await dialog.showOpenDialog(orders!, { properties: ["openFile"], filters: [{ name: "Files", extensions }] });
        const path = r.filePaths[0];
        if (r.canceled || !path) return null;
        if (!SAFE.has(extname(path).slice(1).toLowerCase()) || statSync(path).size > 200 * 1024 * 1024) throw new Error("That kind of file can't be opened here.");
        remember(path);
        return { name: basename(path), path, bytes: new Uint8Array(readFileSync(path)) };
      }
      if (name === "save") {
        const data = bytesIn(job?.bytes);
        const suggested = basename(String(job?.name ?? "file")).replace(/[\\/:*?"<>|]/g, "_") || "file";
        const r = await dialog.showSaveDialog(orders!, { defaultPath: join(app.getPath("documents"), suggested), filters: [{ name: "Files", extensions }] });
        if (r.canceled || !r.filePath) return null;
        if (!SAFE.has(extname(r.filePath).slice(1).toLowerCase())) throw new Error("Save it as a document, sheet, presentation, PDF, picture or text file.");
        writeFileSync(r.filePath, data);
        remember(r.filePath);
        return { name: basename(r.filePath), path: r.filePath };
      }
      if (name === "read") {
        // A file from the Recent list: only one the person picked in a Windows dialog before.
        const path = String(job?.path ?? "");
        if (!known.has(path) || !SAFE.has(extname(path).slice(1).toLowerCase())) throw new Error("Choose the file again to open it.");
        let size = 0;
        try { size = statSync(path).size; } catch { throw new Error("That file has been moved or deleted."); }
        if (size > 200 * 1024 * 1024) throw new Error("That file is too large.");
        chosen.add(path);
        return { name: basename(path), path, bytes: new Uint8Array(readFileSync(path)) };
      }
      if (name === "write") {
        const path = String(job?.path ?? "");
        if (!chosen.has(path)) throw new Error("Choose where to save it first.");
        writeFileSync(path, bytesIn(job?.bytes));
        return;
      }
      throw new Error("Not allowed");
    });
    tray = new Tray(nativeImage.createFromPath(join(root, "ui", "icon.png")).resize({ width: 16, height: 16 }));
    tray.setToolTip("PrintLey Shop");
    tray.setContextMenu(Menu.buildFromTemplate([{ label: "Open PrintLey Shop", click: show }, { label: "Print a file", click: () => openTools("studio") }, { label: "Scan and PDF tools", click: () => openTools() }, { label: "Quit (printing stops)", click: () => app.quit() }]));
    tray.on("click", show);
    if (lan.config().enabled) await lan.set({}).catch((e) => note(`Offline LAN Printing didn't start: ${e instanceof Error ? e.message : e}`));
    await resume();
    show();
  });
}
