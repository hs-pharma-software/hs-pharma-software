"use client";

/** Shows the pages exactly as they will print. Phones can't show a PDF inside a page, so each page is drawn. */
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const MOST = 30;

export function Preview({ load, title, closeLabel, loading, failed, more, onClose, children }: {
  load: () => Promise<ArrayBuffer>;
  title: string;
  closeLabel: string;
  loading: string;
  failed: string;
  more: string;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const pages = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [hidden, setHidden] = useState(0);

  useEffect(() => {
    let stopped = false;
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await load()) }).promise;
        setHidden(Math.max(0, doc.numPages - MOST));
        for (let n = 1; n <= Math.min(doc.numPages, MOST) && !stopped; n++) {
          const page = await doc.getPage(n);
          const viewport = page.getViewport({ scale: 900 / page.getViewport({ scale: 1 }).width });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `${n} / ${doc.numPages}`);
          await page.render({ canvas, viewport }).promise;
          if (stopped) return;
          pages.current?.appendChild(canvas);
          setState("ready");
        }
      } catch {
        if (!stopped) setState("failed");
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
    // The file doesn't change while the preview is open.
  }, []);

  return (
    <div className="preview" role="dialog" aria-modal="true" aria-label={title}>
      <header>
        <strong>{title}</strong>
        <button type="button" className="ghost" onClick={onClose} autoFocus><X size={18} aria-hidden />{closeLabel}</button>
      </header>
      <div className="sheets">
        {state === "loading" && <p role="status">{loading}</p>}
        {state === "failed" && <p role="alert">{failed}</p>}
        <div ref={pages} />
        {hidden > 0 && <p>+{hidden} {more}</p>}
      </div>
      {children && <footer>{children}</footer>}
    </div>
  );
}
