"use client";

import { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
import { desktopBridge } from "@/lib/desktopBridge";
import { isTauriShell } from "@/lib/platform";
import { notify } from "@/lib/notify";

interface Recognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

function recogniser(): (new () => Recognition) | null {
  // The Windows apps have no speech service behind the browser's microphone.
  if (typeof window === "undefined" || desktopBridge() || isTauriShell()) return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const PROBLEMS: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it for this site in your browser settings.",
  "audio-capture": "No microphone was found.",
  network: "Voice search needs an internet connection.",
  "no-speech": "Nothing was heard. Try again.",
};

/** Speak the name instead of typing it. Shown only where the browser can. */
export function VoiceButton({ onText }: { onText: (text: string) => void }) {
  const [able, setAble] = useState(false);
  const [listening, setListening] = useState(false);
  const current = useRef<Recognition | null>(null);
  useEffect(() => { setAble(Boolean(recogniser())); return () => current.current?.abort(); }, []);
  if (!able) return null;

  const toggle = () => {
    if (listening) { current.current?.abort(); return; }
    const Kind = recogniser();
    if (!Kind) return;
    const r = new Kind();
    r.lang = "en-PK";
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onresult = (e) => onText(Array.from(e.results, (x) => x[0].transcript).join(" ").replace(/[.?!]+$/, "").trim());
    r.onerror = (e) => { if (e.error !== "aborted") notify(PROBLEMS[e.error] ?? "Voice search could not start.", "error"); };
    r.onend = () => { setListening(false); current.current = null; };
    current.current = r;
    try { r.start(); setListening(true); } catch { notify("Voice search could not start.", "error"); }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={listening}
      title={listening ? "Stop listening" : "Search by voice"}
      aria-label={listening ? "Stop listening" : "Search by voice"}
      className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-full ${listening ? "bg-rose-600 text-white" : "text-neutral-500 hover:bg-neutral-100"}`}
    >
      {listening && <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-rose-500/50" />}
      <Mic size={18} className="relative" aria-hidden="true" />
    </button>
  );
}
