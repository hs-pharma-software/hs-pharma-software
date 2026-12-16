"use client";

import { useEffect, useRef, useState } from "react";
import { ScanBarcode } from "lucide-react";
import { Modal } from "@/components/ui/Modal";

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code", "data_matrix"];

interface Detector { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }
type DetectorClass = { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> };

function explain(e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  if (name === "NotAllowedError") return "The camera is blocked. Allow the camera for this site in your browser settings, then try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "Another app is using the camera. Close it and try again.";
  return `The camera could not start. ${e instanceof Error ? e.message : String(e)}`;
}

/** A short beep: the code was read. */
function beep() {
  try {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    volume.gain.value = 0.08;
    tone.frequency.value = 1250;
    tone.connect(volume).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.09);
    tone.onended = () => void audio.close();
  } catch { /* no sound */ }
}

/** Reads one barcode with the device's camera. */
export function CameraScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const found = useRef(onCode);
  useEffect(() => { found.current = onCode; }, [onCode]);

  useEffect(() => {
    let over = false;
    let stop = () => {};
    const got = (code: string) => {
      if (over || !code.trim()) return;
      over = true;
      stop();
      beep();
      navigator.vibrate?.(60);
      found.current(code.trim());
    };
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot use the camera. Open MAVIN.pk over https in Chrome or Safari.");
      const constraints: MediaStreamConstraints = { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false };
      const Native = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
      const supported = Native ? await Native.getSupportedFormats().catch(() => []) : [];
      const el = video.current;
      if (!el) return;
      if (Native && supported.includes("ean_13")) {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        let timer: ReturnType<typeof setTimeout> | undefined;
        stop = () => { clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); };
        if (over) return stop();
        el.srcObject = stream;
        await el.play();
        const detector = new Native({ formats: FORMATS.filter((f) => supported.includes(f)) });
        const look = async () => {
          if (over) return;
          const codes = await detector.detect(el).catch(() => []);
          if (codes[0]) return got(codes[0].rawValue);
          timer = setTimeout(look, 150);
        };
        void look();
        return;
      }
      // Browsers without their own reader (iPhone, Windows).
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      const controls = await new BrowserMultiFormatReader().decodeFromConstraints(constraints, el, (result) => { if (result) got(result.getText()); });
      stop = () => controls.stop();
      if (over) stop();
    };
    start().catch((e) => { if (!over) setError(explain(e)); });
    return () => { over = true; stop(); };
  }, []);

  return (
    <Modal title="Scan a barcode" onClose={onClose} width="max-w-md">
      {error ? (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-3 text-sm text-rose-700">{error}</p>
      ) : (
        <>
          <div className="relative overflow-hidden rounded-xl bg-black">
            <video ref={video} muted playsInline className="aspect-[4/3] w-full object-cover" />
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-8 top-1/2 h-24 -translate-y-1/2 rounded-lg border-2 border-white/80" />
          </div>
          <p className="mt-3 text-center text-sm text-neutral-500">Hold the barcode inside the box.</p>
        </>
      )}
    </Modal>
  );
}

/** The camera button beside a product search box. */
export function ScanButton({ onCode, className = "" }: { onCode: (code: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Scan with the camera"
        aria-label="Scan with the camera"
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-600 hover:border-[var(--accent)] hover:text-[var(--accent)] ${className}`}
      >
        <ScanBarcode size={18} aria-hidden="true" />
      </button>
      {open && <CameraScanner onClose={() => setOpen(false)} onCode={(code) => { setOpen(false); onCode(code); }} />}
    </>
  );
}
