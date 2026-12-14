"use client";

/** "Adjust on screen": the shop moves, sizes and turns the page on the paper it
 * will print on. The server draws the print file from the same figures. */
import { ChevronLeft, ChevronRight, Maximize, Minimize, RotateCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_LAYOUT, paperMm, place, turnFor, ZOOM } from "../layout.ts";
import type { Layout } from "../layout.ts";

interface Picture {
  url: string;
  width: number;
  height: number;
}

/** A page drawn once, upright as the file shows it. */
async function draw(doc: any, n: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(n);
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: 1400 / Math.max(size.width, size.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

function turned(source: HTMLCanvasElement, turn: number): Picture {
  const sideways = turn % 180 !== 0;
  const canvas = document.createElement("canvas");
  canvas.width = sideways ? source.height : source.width;
  canvas.height = sideways ? source.width : source.height;
  const g = canvas.getContext("2d")!;
  g.translate(canvas.width / 2, canvas.height / 2);
  g.rotate((turn * Math.PI) / 180);
  g.drawImage(source, -source.width / 2, -source.height / 2);
  return { url: canvas.toDataURL("image/jpeg", 0.9), width: canvas.width, height: canvas.height };
}

export function Adjust({ jobId, options, busy, onSave, onClose }: {
  jobId: string;
  options: { paper: string; photoSize?: string; colour?: boolean; layout?: Layout };
  busy: boolean;
  onSave: (layout: Layout | null) => void;
  onClose: () => void;
}) {
  const [doc, setDoc] = useState<any>(null);
  const [failed, setFailed] = useState(false);
  const [number, setNumber] = useState(1);
  const [source, setSource] = useState<HTMLCanvasElement | null>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [layout, setLayout] = useState<Layout>(options.layout ?? DEFAULT_LAYOUT);
  const paper = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const [paperWidth, paperHeight] = paperMm(options);

  useEffect(() => {
    let stopped = false;
    void (async () => {
      try {
        const res = await fetch(`/api/shop/jobs/${jobId}/source`);
        if (!res.ok) throw new Error();
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
        const loaded = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()) }).promise;
        if (!stopped) setDoc(loaded);
      } catch {
        if (!stopped) setFailed(true);
      }
    })();
    const escape = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", escape);
    document.body.style.overflow = "hidden";
    return () => {
      stopped = true;
      document.removeEventListener("keydown", escape);
      document.body.style.overflow = "";
    };
    // The file doesn't change while the window is open.
  }, []);

  useEffect(() => {
    if (!doc) return;
    let stopped = false;
    void draw(doc, number).then((c) => !stopped && setSource(c), () => !stopped && setFailed(true));
    return () => {
      stopped = true;
    };
  }, [doc, number]);

  const turn = source ? turnFor(source.width, source.height, layout) : 0;
  useEffect(() => {
    if (source) setPicture(turned(source, turn));
  }, [source, turn]);

  const within = (n: number) => Math.max(-1, Math.min(1, n));
  const move = (x: number, y: number) => setLayout((l) => ({ ...l, x: within(x), y: within(y) }));
  const nudge = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
    if (!step) return;
    e.preventDefault();
    setLayout((l) => ({ ...l, x: within(l.x + step[0]), y: within(l.y + step[1]) }));
  };
  const at = picture && place(paperWidth, paperHeight, picture.width, picture.height, layout);
  const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;

  return (
    <div className="preview adjust" role="dialog" aria-modal="true" aria-label="Adjust on screen">
      <header>
        <strong>Adjust on screen · {options.photoSize ?? options.paper} paper</strong>
        <button type="button" className="ghost" onClick={onClose} autoFocus><X size={18} aria-hidden />Close</button>
      </header>
      <div className="sheets">
        {failed && <p role="alert">The file couldn&apos;t be opened.</p>}
        {!failed && !picture && <p role="status">Opening the file…</p>}
        {picture && at && (
          <div
            ref={paper}
            className="paper"
            tabIndex={0}
            role="group"
            aria-label="The paper. Drag the page, or move it with the arrow keys."
            style={{ aspectRatio: `${paperWidth} / ${paperHeight}`, width: `min(100%, calc(58vh * ${paperWidth / paperHeight}))` }}
            onKeyDown={nudge}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { px: e.clientX, py: e.clientY, x: layout.x, y: layout.y };
            }}
            onPointerMove={(e) => {
              const from = drag.current;
              if (from && paper.current) move(from.x + (e.clientX - from.px) / paper.current.clientWidth, from.y + (e.clientY - from.py) / paper.current.clientHeight);
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            <img
              src={picture.url}
              alt=""
              draggable={false}
              style={{ left: percent(at.left, paperWidth), top: percent(at.top, paperHeight), width: percent(at.width, paperWidth), height: percent(at.height, paperHeight), filter: options.colour ? undefined : "grayscale(1)" }}
            />
          </div>
        )}
        {doc?.numPages > 1 && (
          <div className="row pager">
            <button type="button" className="ghost" aria-label="Previous page" disabled={number <= 1} onClick={() => setNumber(number - 1)}><ChevronLeft size={18} aria-hidden /></button>
            <span>Page {number} of {doc.numPages} · your changes apply to every page</span>
            <button type="button" className="ghost" aria-label="Next page" disabled={number >= doc.numPages} onClick={() => setNumber(number + 1)}><ChevronRight size={18} aria-hidden /></button>
          </div>
        )}
      </div>
      <footer>
        <label className="zoom">Size on paper: {Math.round(layout.zoom * 100)}%
          <input type="range" min={ZOOM.min} max={ZOOM.max} step="0.01" value={layout.zoom} onChange={(e) => setLayout({ ...layout, zoom: Number(e.target.value) })} />
        </label>
        <div className="row tools">
          <button type="button" className="ghost" onClick={() => setLayout({ ...layout, mode: "fit", zoom: 1, x: 0, y: 0 })}><Minimize size={18} aria-hidden />Whole page</button>
          <button type="button" className="ghost" onClick={() => setLayout({ ...layout, mode: "fill", zoom: 1, x: 0, y: 0 })}><Maximize size={18} aria-hidden />Fill paper</button>
          <button type="button" className="ghost" onClick={() => setLayout({ ...layout, rotate: ((turn + 90) % 360) as Layout["rotate"], x: 0, y: 0 })}><RotateCw size={18} aria-hidden />Turn</button>
          <button type="button" className="ghost" onClick={() => move(0, 0)}>Centre</button>
        </div>
        <div className="row tools">
          {options.layout && <button type="button" className="ghost" disabled={busy} onClick={() => onSave(null)}>Remove adjustment</button>}
          <button type="button" disabled={busy || !picture} onClick={() => onSave(layout)}>Save for printing</button>
        </div>
        <p>A printer may trim a few millimetres at the edges unless it prints borderless.</p>
      </footer>
    </div>
  );
}
