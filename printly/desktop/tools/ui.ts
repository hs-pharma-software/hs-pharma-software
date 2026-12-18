declare global {
  interface Window {
    tools: {
      info(): Promise<{ folder: string; off?: string[]; premium?: boolean }>;
      chooseFolder(): Promise<string>;
      openFolder(): Promise<void>;
      save(file: { name: string; bytes: Uint8Array }): Promise<string>;
      scanners(): Promise<{ id: string; name: string }[]>;
      scan(options: { device: string; dpi: number; mode: number }): Promise<Uint8Array>;
      htmlToPdf(source: { url?: string; file?: string }): Promise<Uint8Array>;
      pathOf(file: File): string;
      /** Only in the Windows app: fetch a link (a PDF or a web page) and give back what it holds. */
      fetchUrl?(address: string): Promise<{ bytes: Uint8Array; type: string }>;
      /** Only in the Windows app: open a file saved by a tool (in Mavin PDF when it is open, else the computer's own viewer). */
      showFile?(path: string): Promise<void>;
      /** Only in the Windows app: this computer's printers, printing, and Word to PDF. */
      printers?(): Promise<PrinterRow[]>;
      print?(job: { pdf: Uint8Array; settings: PrintSettings }): Promise<void>;
      printerSettings?(name: string): Promise<void>;
      wordToPdf?(file: { name: string; bytes: Uint8Array }): Promise<Uint8Array>;
      /** Only in the Windows app: the shared font library (list, one file, look a font up online). */
      fontList?(): Promise<{ fonts: LibraryFont[] }>;
      fontFile?(id: string): Promise<Uint8Array>;
      fontFind?(name: string): Promise<{ found: boolean; id?: string }>;
    };
    Module: (options: object) => Promise<any>;
  }
}

// ── Small helpers ──

type Child = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el) (el as any)[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...(children.filter(Boolean) as (Node | string)[]));
  return el;
}
export const $ = (id: string) => document.getElementById(id)!;
export const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const base = (name: string) => name.replace(/\.[^.]+$/, "");
export const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer());

export function say(text: string, kind: "" | "good" | "bad" = "") {
  const box = $("message");
  box.textContent = text;
  box.className = `message ${kind}`;
  box.hidden = !text;
}

/** Runs a job once at a time, showing what it is doing and why it failed. */
let working = false;
/** Whether a job is running. */
export const busy = () => working;
export async function run(job: () => Promise<void>) {
  if (working) return;
  working = true;
  document.body.classList.add("busy");
  say("Working…");
  try {
    await job();
    if ($("message").textContent === "Working…") say("");
  } catch (e) {
    say((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), "bad");
  } finally {
    working = false;
    document.body.classList.remove("busy");
  }
}

/** The file's own name, without the folders in front of it. */
export const fileName = (path: string) => path.split(/[\\/›]/).pop()!.trim();

/** Draws a small picture of a finished file (set by the tools page, which has the PDF reader). */
let thumbnailer: ((name: string, bytes: Uint8Array) => Promise<HTMLCanvasElement | null>) | null = null;
export const setThumbnailer = (fn: typeof thumbnailer) => void (thumbnailer = fn);

export async function save(name: string, bytes: Uint8Array) {
  const path = await window.tools.save({ name, bytes });
  const shown = fileName(path);
  const picture = h("button", { type: "button", className: "saved-thumb", title: "Open", "aria-label": `Open ${shown}`, onclick: () => void openSaved(path, shown, bytes) }, h("span", {}, "…"));
  const open = button("Open", () => void openSaved(path, shown, bytes), "ghost saved-open");
  $("saved").prepend(h("li", {}, picture, h("span", { title: path }, shown), h("small", {}, size(bytes.length)), open));
  $("saved-box").hidden = false;
  say(`Saved: ${shown}`, "good");
  void thumbnailer?.(shown, bytes).then((c) => c && picture.replaceChildren(c)).catch(() => {});
}

/** Opens a finished file: in the Windows app through the shop window, in a browser in a new tab. */
async function openSaved(path: string, name: string, bytes: Uint8Array) {
  try {
    if (window.tools.showFile) return await window.tools.showFile(path);
    const type = /\.pdf$/i.test(name) ? "application/pdf" : /\.png$/i.test(name) ? "image/png" : /\.jpe?g$/i.test(name) ? "image/jpeg" : "application/octet-stream";
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (e) {
    say((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), "bad");
  }
}

export const button = (label: string, onclick: () => void, kind = "") => h("button", { type: "button", className: kind, onclick }, label);
export const field = (label: string, control: HTMLElement) => h("label", { className: "field" }, h("span", {}, label), control);
export const select = (options: [string, string][], value = options[0][0]) => {
  const el = h("select", {}, ...options.map(([v, text]) => h("option", { value: v }, text)));
  el.value = value;
  return el;
};
export const text = (props: Record<string, any> = {}) => h("input", { type: "text", ...props });
export const range = (min: number, max: number, value: number, step = 1) => h("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(value) });
export const tick = (label: string, checked = false) => {
  const input = h("input", { type: "checkbox", checked });
  return { input, row: h("label", { className: "tick" }, input, label) };
};

export interface LibraryFont {
  id: string;
  family: string;
  category: string;
  scripts: string[];
  standsFor: string[];
  files: { id: string; weight: number; style: string; subset: string }[];
}

export interface PrinterRow {
  name: string;
  ready: boolean;
  colour: boolean;
  duplex: boolean;
  paper: string[];
  photo: boolean;
}

export interface PrintSettings {
  printer: string;
  copies: number;
  colour: boolean;
  duplex: "none" | "long" | "short";
  paper: string;
  pages: string;
  actualSize: boolean;
  media: "plain" | "photo";
  quality: "normal" | "high";
  finish: "glossy" | "matte";
  photoSize?: string;
  borderless?: boolean;
}

/** Premium shops (marked by Super Admin or by reaching a campaign target) get no PrintLey logo on their prints. */
export const brand = { premium: false };
