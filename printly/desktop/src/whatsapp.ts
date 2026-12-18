/**
 * WhatsApp Web beside the shop's orders window. The shopkeeper scans the QR code
 * with their own phone, like on any computer, and the login stays on this
 * computer. PrintLey does not read their chats, send messages or touch WhatsApp's
 * page. It only does two things: catches the files the shopkeeper saves from a
 * chat (into a private folder, not Downloads) and lets the portal open them in
 * Mavin PDF, Docs, Sheets, Passport photos or Print a file.
 */
import { BrowserWindow, session, shell, WebContentsView } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PARTITION = "persist:whatsapp";
const HOME = "https://web.whatsapp.com/";
const HEADER = 52;
const MAX_FILE = 100 * 1024 * 1024;
const KEEP_MS = 2 * 24 * 3600 * 1000;

export type WaFile = { id: string; name: string; size: number; at: number; printedAt: number | null };

const hostOk = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)(whatsapp\.com|whatsapp\.net)$/.test(u.hostname);
  } catch {
    return false;
  }
};

/** The page of the thin bar above WhatsApp. It has two buttons and talks to the app through its own tiny preload. */
const headerPage = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;font:600 15px system-ui,"Segoe UI",sans-serif;background:#075e54;color:#fff;overflow:hidden}
body{display:flex;align-items:center;gap:8px;padding:0 10px}
span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
small{font-weight:400;opacity:.85;margin-inline-start:6px}
button{font:inherit;font-size:14px;color:#fff;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.4);border-radius:10px;height:36px;padding:0 12px;cursor:pointer}
button:hover{background:rgba(255,255,255,.28)}
</style><body><span>WhatsApp<small>your own login</small></span><button id="w" title="Make the panel wider or narrower">Wider</button><button id="r" title="Reload WhatsApp">Reload</button><button id="c" title="Close the panel">Close</button>
<script>r.onclick=()=>window.waHead.reload();w.onclick=()=>window.waHead.wide();window.waHead.onWide((on)=>{w.textContent=on?'Narrower':'Wider'});c.onclick=()=>window.waHead.close();</script>`;

export function whatsappPanel(opts: { dir: string; note: (line: string) => void; preloadHead: string }) {
  const folder = join(opts.dir, "whatsapp-files");
  const indexFile = join(folder, "index.json");
  let files: WaFile[] = [];
  let host: BrowserWindow | null = null;
  let head: WebContentsView | null = null;
  let web: WebContentsView | null = null;
  let open = false;
  let wide = false;
  let hooked = false;

  const save = () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(indexFile, JSON.stringify(files));
  };
  const load = () => {
    try {
      files = (JSON.parse(readFileSync(indexFile, "utf8")) as WaFile[]).filter((f) => /^[0-9a-f-]{36}$/.test(f.id));
    } catch {
      files = [];
    }
  };
  /** Saved chat files are kept for two days, then removed, and nothing unlisted is left behind. */
  const tidy = () => {
    load();
    const now = Date.now();
    for (const f of files.filter((f) => now - f.at > KEEP_MS || !existsSync(join(folder, `${f.id}.bin`)))) rmSync(join(folder, `${f.id}.bin`), { force: true });
    files = files.filter((f) => now - f.at <= KEEP_MS && existsSync(join(folder, `${f.id}.bin`)));
    if (existsSync(folder)) for (const n of readdirSync(folder)) if (n !== "index.json" && !files.some((f) => `${f.id}.bin` === n)) rmSync(join(folder, n), { force: true });
    save();
  };

  // WhatsApp's own page needs about 800 pixels to show the chat list and the open chat together.
  // In the narrow panel the page is zoomed out to give it that room; "Wider" opens it at full size.
  const NEEDS = 820;
  const width = () => {
    const w = host?.getContentBounds().width ?? 0;
    if (w < 900) return w;
    return wide ? Math.min(960, Math.round(w * 0.72)) : Math.min(640, Math.max(500, Math.round(w * 0.42)));
  };
  const zoom = (panel: number) => Math.max(0.5, Math.min(1, panel / NEEDS));
  // On a narrow window the panel covers the page, so the page keeps nothing back for it.
  const state = () => ({ open, width: open && host && host.getContentBounds().width >= 900 ? width() : 0, files: files.length });
  const push = () => host && !host.isDestroyed() && host.webContents.send("whatsapp:state", state());
  const layout = () => {
    if (!host || host.isDestroyed() || !head || !web) return;
    const b = host.getContentBounds();
    const w = open ? width() : 0;
    const x = b.width - w;
    if (!w) {
      head.setVisible(false);
      web.setVisible(false);
    } else {
      head.setVisible(true);
      web.setVisible(true);
      head.setBounds({ x, y: 0, width: w, height: HEADER });
      web.setBounds({ x, y: HEADER, width: w, height: b.height - HEADER });
      web.webContents.setZoomFactor(zoom(w));
      head.webContents.send("wa:wide", wide);
    }
    push();
  };

  /** Files the shopkeeper saves from WhatsApp land here and nowhere else. */
  const hookDownloads = () => {
    if (hooked) return;
    hooked = true;
    const ses = session.fromPartition(PARTITION);
    // WhatsApp refuses browsers it doesn't know, so it is told the truth: this is Chrome, at the version built into the app.
    // The app's own name and "Electron" are left out; either one makes WhatsApp say the browser is too old.
    ses.setUserAgent(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split(".")[0]}.0.0.0 Safari/537.36`);
    ses.setPermissionRequestHandler((wc, permission, done, details) => {
      const fromWhatsapp = hostOk(details.requestingUrl || wc.getURL());
      done(fromWhatsapp && ["notifications", "media", "clipboard-sanitized-write", "fullscreen"].includes(permission));
    });
    ses.setPermissionCheckHandler((_wc, permission, origin) => hostOk(origin) && ["notifications", "media", "clipboard-sanitized-write", "fullscreen"].includes(permission));
    ses.on("will-download", (_e, item, wc) => {
      if (!web || wc !== web.webContents) return item.cancel();
      const id = randomUUID();
      const name = (item.getFilename() || "WhatsApp file").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120);
      if (item.getTotalBytes() > MAX_FILE) {
        item.cancel();
        opts.note(`WhatsApp file ${name} is over 100 MB and was not saved`);
        return;
      }
      mkdirSync(folder, { recursive: true });
      item.setSavePath(join(folder, `${id}.bin`));
      item.once("done", (_ev, result) => {
        if (result !== "completed") return rmSync(join(folder, `${id}.bin`), { force: true });
        files.unshift({ id, name, size: statSync(join(folder, `${id}.bin`)).size, at: Date.now(), printedAt: null });
        save();
        opts.note(`Saved ${name} from WhatsApp`);
        if (host && !host.isDestroyed()) host.webContents.send("whatsapp:file", files[0]);
        push();
      });
    });
  };

  const build = () => {
    if (web || !host) return;
    hookDownloads();
    head = new WebContentsView({ webPreferences: { preload: opts.preloadHead, contextIsolation: true, sandbox: true, nodeIntegration: false } });
    web = new WebContentsView({ webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true } });
    host.contentView.addChildView(head);
    host.contentView.addChildView(web);
    void head.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(headerPage)}`);
    const wc = web.webContents;
    wc.setUserAgent(session.fromPartition(PARTITION).getUserAgent());
    // WhatsApp's own pages only. Any other link opens in the computer's browser.
    wc.on("will-navigate", (e, url) => {
      if (hostOk(url)) return;
      e.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    void wc.loadURL(HOME);
  };

  const sameWindow = (w: BrowserWindow | null | undefined) => !!host && !!w && w === host;

  return {
    /** The orders window is the host: the panel sits on its right edge. */
    attach(win: BrowserWindow) {
      tidy();
      host = win;
      open = false;
      win.on("resize", layout);
      win.on("closed", () => {
        head?.webContents.close();
        web?.webContents.close();
        head = web = null;
        host = null;
        open = false;
      });
    },
    state,
    files: () => files,
    toggle(want?: boolean) {
      if (!host) return state();
      open = want ?? !open;
      if (open) build();
      layout();
      return state();
    },
    reload: () => void web?.webContents.loadURL(HOME),
    wide(want?: boolean) {
      wide = want ?? !wide;
      layout();
    },
    read(id: string) {
      const f = files.find((x) => x.id === id);
      if (!f) throw new Error("That file is gone. Save it from WhatsApp again.");
      return { name: f.name, bytes: readFileSync(join(folder, `${f.id}.bin`)), printedAt: f.printedAt };
    },
    printed(id: string, again: boolean) {
      const f = files.find((x) => x.id === id);
      if (!f) throw new Error("That file is gone.");
      if (f.printedAt && !again) return { already: true, at: f.printedAt };
      f.printedAt = Date.now();
      save();
      return { already: false, at: f.printedAt };
    },
    remove(id: string) {
      files = files.filter((x) => x.id !== id);
      rmSync(join(folder, `${/^[0-9a-f-]{36}$/.test(id) ? id : "none"}.bin`), { force: true });
      save();
      push();
    },
    isHead: (wc: Electron.WebContents) => !!head && wc === head.webContents,
    isHost: sameWindow,
  };
}

export type Panel = ReturnType<typeof whatsappPanel>;
