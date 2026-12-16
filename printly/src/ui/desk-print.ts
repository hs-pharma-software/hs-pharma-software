/** Printing inside the PrintLey Shop window. A browser prints through its own print window; the Windows app has none, so it asks which printer, draws the pages into a PDF, and prints that on the chosen printer. */
type Printer = { name: string; ready: boolean; colour: boolean; duplex: boolean };
type Bridge = { printers: () => Promise<Printer[]>; print: (job: unknown) => Promise<void>; htmlPages: (job: unknown) => Promise<Uint8Array> };

/** The Windows app's bridge, from this page or the portal page that holds it. Undefined in a browser. */
function bridge(): Bridge | null {
  for (const w of [window, window.parent]) {
    try {
      const b = (w as unknown as { printleyShop?: Partial<Bridge> }).printleyShop;
      if (b?.print && b.printers && b.htmlPages) return b as Bridge;
    } catch { /* another site's frame: no bridge */ }
  }
  return null;
}
export const inShopApp = () => !!bridge();

type Choice = { printer: string; copies: number; colour: boolean; duplex: "none" | "long" | "short"; paper: string };

/** A small window asking where to print. Resolves null if the person cancels. */
function ask(printers: Printer[], title: string): Promise<Choice | null> {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "dp-back";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "Print");
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
    wrap.innerHTML = `<form class="dp-box"><h2>Print</h2><p class="dp-sub">${esc(title)}</p>
      <label>Printer<select name="printer">${printers.map((p) => `<option value="${esc(p.name)}">${esc(p.name)}${p.ready ? "" : " (not ready)"}</option>`).join("")}</select></label>
      <label>Copies<input name="copies" type="number" min="1" max="99" value="1"></label>
      <label>Colour<select name="colour"><option value="1">Colour</option><option value="0">Black and white</option></select></label>
      <label>Sides<select name="duplex"><option value="none">One side</option><option value="long">Both sides, long edge</option><option value="short">Both sides, short edge</option></select></label>
      <label>Paper<select name="paper"><option>A4</option><option>A3</option><option>Letter</option><option>Legal</option></select></label>
      <div class="dp-row"><button type="button" class="dp-cancel">Cancel</button><button type="submit" class="dp-go">Print</button></div></form>`;
    document.body.append(wrap);
    const form = wrap.querySelector("form")!;
    const done = (v: Choice | null) => { wrap.remove(); window.removeEventListener("keydown", onKey, true); resolve(v); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(null); } };
    window.addEventListener("keydown", onKey, true);
    wrap.querySelector(".dp-cancel")!.addEventListener("click", () => done(null));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = new FormData(form);
      done({ printer: String(f.get("printer")), copies: Math.min(99, Math.max(1, Math.floor(Number(f.get("copies")) || 1))), colour: f.get("colour") === "1", duplex: f.get("duplex") as Choice["duplex"], paper: String(f.get("paper")) });
    });
    (form.querySelector("select") as HTMLElement).focus();
  });
}

/** Prints a PDF from the Windows app. Returns false when this isn't the Windows app, so the caller uses the browser's print window. */
export async function deskPrintPdf(pdf: Uint8Array | (() => Promise<Uint8Array>), title: string): Promise<boolean> {
  const b = bridge();
  if (!b) return false;
  try {
    const printers = await b.printers();
    if (!printers.length) throw new Error("This computer has no printer. Add one in Windows settings, then try again.");
    const choice = await ask(printers, title);
    if (!choice) return true;
    const data = typeof pdf === "function" ? await pdf() : pdf;
    await b.print({ pdf: data, settings: { printer: choice.printer, copies: choice.copies, colour: choice.colour, duplex: choice.duplex, paper: choice.paper, pages: "all", media: "plain", quality: "normal" } });
    alert("Sent to the printer.");
  } catch (e) {
    alert(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
  }
  return true;
}

/** Prints pages of HTML (a page size in screen pixels) from the Windows app. */
export async function deskPrintHtml(html: string, width: number, height: number, title: string): Promise<boolean> {
  const b = bridge();
  if (!b) return false;
  return deskPrintPdf(() => b.htmlPages({ html, width, height }), title);
}
