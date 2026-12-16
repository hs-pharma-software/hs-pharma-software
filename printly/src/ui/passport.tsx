"use client";

/**
 * Passport Photos for a picture a customer sent: place the face inside a frame of the
 * chosen size, choose how many copies and which sheet, see the sheet as it will print, then
 * print it or save it as a PDF. The photos keep their real size on the paper.
 */
import { PDFDocument, rgb } from "pdf-lib";
import { useEffect, useMemo, useRef, useState } from "react";
import { mmPt, plan, PRESETS, SHEETS } from "./passport-model.ts";

interface Printer { name: string; ready: boolean; photo: boolean }

export function Passport({ file, onClose, onPrinted }: { file: File; onClose: () => void; onPrinted: () => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState("");
  const [preset, setPreset] = useState("pk");
  const [custom, setCustom] = useState({ w: 35, h: 45 });
  const [sheetId, setSheetId] = useState("A4");
  const [copies, setCopies] = useState(8);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0.5, y: 0.4 }); // the centre of the frame on the picture, as shares of its width and height
  const [busy, setBusy] = useState("");
  const [printers, setPrinters] = useState<Printer[]>([]);
  const [printer, setPrinter] = useState("");
  const [bw, setBw] = useState(false);
  const frame = useRef<HTMLCanvasElement>(null);
  const sheetView = useRef<HTMLCanvasElement>(null);
  const app = typeof window !== "undefined" ? (window as any).printleyShop : null;

  const size = preset === "custom" ? custom : PRESETS.find((p) => p.id === preset)!;
  const sheet = SHEETS.find((s) => s.id === sheetId)!;
  const valid = size.w >= 15 && size.w <= 120 && size.h >= 15 && size.h <= 160;
  const layout = useMemo(() => (valid ? plan(sheet.w, sheet.h, size.w, size.h, copies) : null), [sheet, size.w, size.h, copies, valid]);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => setImg(i);
    i.onerror = () => setError("That picture can't be opened.");
    i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    app?.printers?.().then((list: Printer[]) => { setPrinters(list); setPrinter((p) => p || list.find((x) => x.photo)?.name || list[0]?.name || ""); }).catch(() => {});
  }, [app]);

  /** The part of the picture inside the frame: where it starts and how big it is, in picture pixels. */
  const crop = () => {
    if (!img) return null;
    const ratio = size.w / size.h;
    let cw = Math.min(img.naturalWidth, img.naturalHeight * ratio) / zoom;
    const ch = cw / ratio;
    cw = Math.min(cw, img.naturalWidth);
    const x = Math.min(img.naturalWidth - cw, Math.max(0, pos.x * img.naturalWidth - cw / 2));
    const y = Math.min(img.naturalHeight - ch, Math.max(0, pos.y * img.naturalHeight - ch / 2));
    return { x, y, w: cw, h: ch };
  };

  useEffect(() => {
    const c = frame.current, region = crop();
    if (!c || !img || !region || !valid) return;
    const W = 260, H = Math.round((W * size.h) / size.w);
    c.width = W; c.height = H;
    const g = c.getContext("2d")!;
    g.filter = bw ? "grayscale(1)" : "none";
    g.drawImage(img, region.x, region.y, region.w, region.h, 0, 0, W, H);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, zoom, pos, size.w, size.h, bw, valid]);

  useEffect(() => {
    const c = sheetView.current, region = crop();
    if (!c || !img || !region || !layout) return;
    const scale = 320 / sheet.w;
    c.width = Math.round(sheet.w * scale); c.height = Math.round(sheet.h * scale);
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.filter = bw ? "grayscale(1)" : "none";
    layout.slots.slice(0, copies).forEach((s) => g.drawImage(img, region.x, region.y, region.w, region.h, s.x * scale, s.y * scale, size.w * scale, size.h * scale));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, zoom, pos, layout, copies, bw]);

  const drag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const region = crop();
    if (!img || !region) return;
    const start = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
    const box = e.currentTarget.getBoundingClientRect();
    const move = (m: PointerEvent) => {
      // Dragging the picture moves it under the frame, so the frame's centre goes the other way.
      const dx = ((m.clientX - start.x) / box.width) * region.w, dy = ((m.clientY - start.y) / box.height) * region.h;
      setPos({ x: Math.min(1, Math.max(0, start.px - dx / img.naturalWidth)), y: Math.min(1, Math.max(0, start.py - dy / img.naturalHeight)) });
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  /** The PDF: every sheet at its real size, each photo cut from the picture at 300 dots per inch. */
  const makePdf = async () => {
    const region = crop();
    if (!img || !region || !layout || !layout.perSheet) throw new Error("The photos don't fit on that sheet. Choose a smaller size or a bigger sheet.");
    const px = (mm: number) => Math.round((mm / 25.4) * 300);
    const tile = document.createElement("canvas");
    tile.width = px(size.w); tile.height = px(size.h);
    const g = tile.getContext("2d")!;
    g.filter = bw ? "grayscale(1)" : "none";
    g.imageSmoothingQuality = "high";
    g.drawImage(img, region.x, region.y, region.w, region.h, 0, 0, tile.width, tile.height);
    const jpeg = await new Promise<Blob>((ok, no) => tile.toBlob((b) => (b ? ok(b) : no(new Error("The picture couldn't be prepared."))), "image/jpeg", 0.95));
    const doc = await PDFDocument.create();
    const embedded = await doc.embedJpg(new Uint8Array(await jpeg.arrayBuffer()));
    let left = copies;
    for (let n = 0; n < layout.sheets; n++) {
      const page = doc.addPage([mmPt(sheet.w), mmPt(sheet.h)]);
      for (const slot of layout.slots) {
        if (left-- <= 0) break;
        const x = mmPt(slot.x), y = mmPt(sheet.h - slot.y - size.h);
        page.drawImage(embedded, { x, y, width: mmPt(size.w), height: mmPt(size.h) });
        page.drawRectangle({ x, y, width: mmPt(size.w), height: mmPt(size.h), borderColor: rgb(0.8, 0.8, 0.8), borderWidth: 0.25 });
      }
    }
    return new Uint8Array(await doc.save());
  };

  const act = async (what: "print" | "save" | "browser") => {
    setError(""); setBusy("Preparing…");
    try {
      const pdf = await makePdf();
      if (what === "save") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([pdf as BlobPart], { type: "application/pdf" }));
        a.download = "passport-photos.pdf"; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
        return;
      }
      if (what === "print" && app?.print && printer) {
        await app.print({ pdf, settings: { printer, copies: 1, colour: !bw, duplex: "none", paper: "A4", pages: "all", actualSize: true, media: sheet.photoSize ? "photo" : "plain", quality: "high", finish: "glossy", ...(sheet.photoSize ? { photoSize: sheet.photoSize } : {}) } });
        onPrinted();
        return;
      }
      // No computer printer to talk to: the browser's own print window, which keeps the real size.
      const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: "application/pdf" }));
      const f = document.createElement("iframe");
      f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
      f.src = url;
      f.onload = () => { f.contentWindow?.focus(); f.contentWindow?.print(); onPrinted(); };
      document.body.append(f);
      setTimeout(() => (f.remove(), URL.revokeObjectURL(url)), 10 * 60_000);
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      setBusy("");
    }
  };

  return (
    <section className="card passport" aria-label="Passport photos">
      <div className="row between"><h2>Passport photos</h2><button className="ghost" onClick={onClose}>Close</button></div>
      {error && <div className="note bad" role="alert">{error}</div>}
      {!img && !error && <p className="muted">Opening the picture…</p>}
      {img && (
        <div className="passport-grid">
          <div>
            <p className="muted">Drag the picture to put the face in the frame. Use the slider to come closer.</p>
            <canvas ref={frame} className="passport-frame" onPointerDown={drag} aria-label="The photo, as it will be cut" style={{ touchAction: "none", cursor: "grab" }} />
            <label>Closer <input type="range" min={1} max={4} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} /></label>
            <div className="row">
              <button className="ghost" onClick={() => setPos({ x: pos.x, y: Math.max(0, pos.y - 0.02) })}>Up</button>
              <button className="ghost" onClick={() => setPos({ x: pos.x, y: Math.min(1, pos.y + 0.02) })}>Down</button>
              <button className="ghost" onClick={() => setPos({ x: Math.max(0, pos.x - 0.02), y: pos.y })}>Left</button>
              <button className="ghost" onClick={() => setPos({ x: Math.min(1, pos.x + 0.02), y: pos.y })}>Right</button>
            </div>
          </div>
          <div>
            <label>Photo size
              <select value={preset} onChange={(e) => setPreset(e.target.value)}>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            </label>
            {preset === "custom" && (
              <div className="row">
                <label>Width (mm)<input type="number" min={15} max={120} value={custom.w} onChange={(e) => setCustom({ ...custom, w: Number(e.target.value) })} /></label>
                <label>Height (mm)<input type="number" min={15} max={160} value={custom.h} onChange={(e) => setCustom({ ...custom, h: Number(e.target.value) })} /></label>
              </div>
            )}
            <label>Sheet
              <select value={sheetId} onChange={(e) => setSheetId(e.target.value)}>{SHEETS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
            </label>
            <label>Copies
              <input type="number" min={1} max={200} value={copies} onChange={(e) => setCopies(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} />
            </label>
            <label className="check"><input type="checkbox" checked={bw} onChange={(e) => setBw(e.target.checked)} /> Black and white</label>
            {!valid && <div className="note warn">Choose a width of 15 to 120 mm and a height of 15 to 160 mm.</div>}
            {layout && !layout.perSheet && valid && <div className="note warn">That size doesn't fit on this sheet.</div>}
            {layout && layout.perSheet > 0 && <p className="muted">{layout.perSheet} photos fit on one sheet. {copies} {copies === 1 ? "copy needs" : "copies need"} {layout.sheets} sheet{layout.sheets === 1 ? "" : "s"}. Printed at real size ({size.w} × {size.h} mm): print at 100%, not "fit to page".</p>}
            {app?.printers && (
              <label>Printer
                <select value={printer} onChange={(e) => setPrinter(e.target.value)}>{printers.map((p) => <option key={p.name} value={p.name}>{p.name}{p.photo ? " (photo)" : ""}{p.ready ? "" : " — not ready"}</option>)}</select>
              </label>
            )}
            <div className="row">
              <button disabled={!!busy || !layout?.perSheet} onClick={() => act("print")}>{busy || "Print"}</button>
              <button className="ghost" disabled={!!busy || !layout?.perSheet} onClick={() => act("save")}>Save as PDF</button>
            </div>
          </div>
          <div>
            <p className="muted">The sheet, as it will print</p>
            <canvas ref={sheetView} className="passport-sheet" aria-label="The sheet preview" />
          </div>
        </div>
      )}
    </section>
  );
}
