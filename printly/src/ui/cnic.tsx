"use client";

/**
 * CNIC copy for a customer using the website: a photo of each side, moved and zoomed into a
 * card-shaped frame, then one A4 sheet with the cards at real size. The sheet goes into the
 * order like any file. The same layout as the Android app (cnic-model.ts).
 */
import { Camera, ImagePlus, Minus, Plus, RotateCcw, RotateCw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CARD_H_MM, CARD_W_MM, cardSheetPdf, copyMax, productTag } from "./cnic-model.ts";
import type { CardSet } from "./cnic-model.ts";

const RATIO = CARD_W_MM / CARD_H_MM;
const SAYS = {
  en: { title: "CNIC copy", help: "Take or choose a photo of each side of the card. Drag to place it in the frame, and use the slider to come closer.", front: "Front", back: "Back", take: "Take photo", choose: "Choose photo", left: "Turn left", right: "Turn right", closer: "Closer", cardN: "CNIC", another: "Add another CNIC to this page", removeCard: "Remove this CNIC", copies: "Copies", sides: "On the paper", oneSide: "One side (front and back together)", bothSides: "Both sides (fronts on page 1, backs on page 2)", purpose: "Only for (optional)", purposeHelp: "Written across each card, so the copy can't be used for anything else. Example: Bank account", total: "Copies on this sheet", most: "at most", add: "Add to my order", working: "Preparing…", close: "Close", need: "Add a photo of the front", needBoth: "Add both sides of every CNIC", opens: "That picture can't be opened.", failed: "The sheet couldn't be made. Please try again." },
  ur: { title: "شناختی کارڈ کاپی", help: "کارڈ کے ہر رخ کی تصویر کھینچیں یا چنیں۔ فریم میں رکھنے کے لیے کھینچیں، اور قریب لانے کے لیے سلائیڈر استعمال کریں۔", front: "سامنے", back: "پیچھے", take: "تصویر کھینچیں", choose: "تصویر چنیں", left: "بائیں گھمائیں", right: "دائیں گھمائیں", closer: "قریب", cardN: "شناختی کارڈ", another: "اس صفحے پر ایک اور کارڈ شامل کریں", removeCard: "یہ کارڈ ہٹائیں", copies: "کاپیاں", sides: "کاغذ پر", oneSide: "ایک طرف (سامنے اور پیچھے ساتھ)", bothSides: "دونوں طرف (صفحہ 1 پر سامنے، صفحہ 2 پر پیچھے)", purpose: "صرف اس کے لیے (اختیاری)", purposeHelp: "ہر کارڈ پر لکھا جاتا ہے تاکہ کاپی کسی اور کام میں استعمال نہ ہو۔ مثال: بینک اکاؤنٹ", total: "اس شیٹ پر کاپیاں", most: "زیادہ سے زیادہ", add: "میرے آرڈر میں شامل کریں", working: "تیار ہو رہا ہے…", close: "بند کریں", need: "سامنے کی تصویر شامل کریں", needBoth: "ہر کارڈ کے دونوں رخ شامل کریں", opens: "یہ تصویر کھل نہیں سکی۔", failed: "شیٹ نہیں بن سکی۔ دوبارہ کوشش کریں۔" },
};

interface Side { src: HTMLCanvasElement | null; zoom: number; x: number; y: number }
interface Card { front: Side; back: Side; copies: number }
const empty = (): Side => ({ src: null, zoom: 1, x: 0.5, y: 0.5 });
const newCard = (): Card => ({ front: empty(), back: empty(), copies: 1 });

/** The picture as a canvas, the right way up, at most 2400 pixels across. */
async function load(file: File) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bitmap.width * scale);
  c.height = Math.round(bitmap.height * scale);
  c.getContext("2d")!.drawImage(bitmap, 0, 0, c.width, c.height);
  return c;
}

function turned(src: HTMLCanvasElement, quarters: 1 | -1) {
  const c = document.createElement("canvas");
  c.width = src.height;
  c.height = src.width;
  const g = c.getContext("2d")!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((quarters * Math.PI) / 2);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

/** Where the card-shaped frame sits on the picture, in picture pixels. */
function region(s: Side) {
  const src = s.src!;
  let w = Math.min(src.width, src.height * RATIO) / s.zoom;
  const h = w / RATIO;
  w = Math.min(w, src.width);
  return { w, h, x: Math.min(src.width - w, Math.max(0, s.x * src.width - w / 2)), y: Math.min(src.height - h, Math.max(0, s.y * src.height - h / 2)) };
}

function draw(c: HTMLCanvasElement, s: Side, width: number) {
  const r = region(s);
  c.width = width;
  c.height = Math.round(width / RATIO);
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(s.src!, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
}

function SideEditor({ label, side, change, say }: { label: string; side: Side; change: (s: Side) => void; say: (key: keyof typeof SAYS.en) => string }) {
  const view = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (side.src && view.current) draw(view.current, side, 280);
  }, [side]);

  const pick = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    try {
      change({ ...empty(), src: await load(file) });
    } catch {
      alert(say("opens"));
    }
  };
  const drag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = region(side);
    const box = e.currentTarget.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, px: side.x, py: side.y };
    const move = (m: PointerEvent) => {
      const dx = ((m.clientX - start.x) / box.width) * r.w, dy = ((m.clientY - start.y) / box.height) * r.h;
      change({ ...side, x: Math.min(1, Math.max(0, start.px - dx / side.src!.width)), y: Math.min(1, Math.max(0, start.py - dy / side.src!.height)) });
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="cnic-side">
      <strong>{label}</strong>
      {side.src ? (
        <>
          <canvas ref={view} className="cnic-frame" onPointerDown={drag} aria-label={label} style={{ touchAction: "none", cursor: "grab" }} />
          <label>{say("closer")}<input type="range" min={1} max={3} step={0.05} value={side.zoom} onChange={(e) => change({ ...side, zoom: Number(e.target.value) })} /></label>
          <div className="row">
            <button type="button" className="ghost" aria-label={say("left")} onClick={() => change({ ...side, src: turned(side.src!, -1), x: 0.5, y: 0.5 })}><RotateCcw size={18} aria-hidden /></button>
            <button type="button" className="ghost" aria-label={say("right")} onClick={() => change({ ...side, src: turned(side.src!, 1), x: 0.5, y: 0.5 })}><RotateCw size={18} aria-hidden /></button>
            <button type="button" className="ghost" onClick={() => change(empty())}><Trash2 size={18} aria-hidden /></button>
          </div>
        </>
      ) : (
        <div className="row">
          <label className="button ghost"><Camera size={18} aria-hidden />{say("take")}<input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} /></label>
          <label className="button ghost"><ImagePlus size={18} aria-hidden />{say("choose")}<input type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} /></label>
        </div>
      )}
    </div>
  );
}

const jpeg = (c: HTMLCanvasElement) => new Promise<Uint8Array>((ok, no) => c.toBlob(async (b) => (b ? ok(new Uint8Array(await b.arrayBuffer())) : no(new Error("no picture"))), "image/jpeg", 0.92));

export function CnicCopy({ lang, onClose, onDone }: { lang: "en" | "ur"; onClose: () => void; onDone: (file: File, tag: string, bothSides: boolean) => Promise<void> }) {
  const w = SAYS[lang];
  const say = (k: keyof typeof SAYS.en) => w[k];
  const [cards, setCards] = useState<Card[]>([newCard()]);
  const [bothSides, setBothSides] = useState(false);
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const limit = copyMax(bothSides);
  const total = cards.reduce((n, c) => n + c.copies, 0);
  const complete = cards.every((c) => c.front.src && c.back.src);
  const patch = (i: number, p: Partial<Card>) => setCards((all) => all.map((c, n) => (n === i ? { ...c, ...p } : c)));

  /** Switching to one side of the paper takes copies off the last CNIC first, as in the app. */
  const setSides = (both: boolean) => {
    setBothSides(both);
    setCards((all) => {
      let over = all.reduce((n, c) => n + c.copies, 0) - copyMax(both);
      const next = all.map((c) => ({ ...c }));
      for (let i = next.length - 1; i >= 0; i--) while (over > 0 && next[i].copies > 1) (next[i].copies--, over--);
      while (next.length > 1 && next.reduce((n, c) => n + c.copies, 0) > copyMax(both)) next.pop();
      return next;
    });
  };

  const make = async () => {
    setBusy(true);
    setError("");
    try {
      const sets: CardSet[] = [];
      for (const c of cards) {
        const f = document.createElement("canvas");
        draw(f, c.front, 1012);
        const b = document.createElement("canvas");
        draw(b, c.back, 1012);
        sets.push({ front: await jpeg(f), back: await jpeg(b), copies: c.copies });
      }
      const pdf = await cardSheetPdf(sets, { purpose, doubleSided: bothSides });
      const now = new Date();
      const two = (n: number) => String(n).padStart(2, "0");
      const name = `${bothSides ? "CNIC 2-sided" : "CNIC copy"}${total > 1 ? ` x${total}` : ""} ${two(now.getDate())}-${two(now.getMonth() + 1)} ${two(now.getHours())}${two(now.getMinutes())}.pdf`;
      await onDone(new File([pdf as BlobPart], name, { type: "application/pdf" }), productTag(total), bothSides);
    } catch (e) {
      setError((e as Error).message || w.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card cnic" aria-label={w.title} dir={lang === "ur" ? "rtl" : "ltr"}>
      <div className="row between"><h2>{w.title}</h2><button type="button" className="ghost" onClick={onClose}>{w.close}</button></div>
      <p className="muted">{w.help}</p>
      {cards.map((c, i) => (
        <div className="cnic-card" key={i}>
          {cards.length > 1 && <div className="row between"><strong>{w.cardN} {i + 1}</strong><button type="button" className="danger" onClick={() => setCards((all) => all.filter((_, n) => n !== i))}><Trash2 size={16} aria-hidden />{w.removeCard}</button></div>}
          <div className="cnic-sides">
            <SideEditor label={w.front} side={c.front} change={(s) => patch(i, { front: s })} say={say} />
            <SideEditor label={w.back} side={c.back} change={(s) => patch(i, { back: s })} say={say} />
          </div>
          <div className="row between">
            <span className="field-label">{w.copies}</span>
            <span className="stepper">
              <button type="button" aria-label={`${w.copies} -1`} disabled={c.copies <= 1} onClick={() => patch(i, { copies: c.copies - 1 })}><Minus size={18} aria-hidden /></button>
              <output aria-live="polite">{c.copies}</output>
              <button type="button" aria-label={`${w.copies} +1`} disabled={total >= limit} onClick={() => patch(i, { copies: c.copies + 1 })}><Plus size={18} aria-hidden /></button>
            </span>
          </div>
        </div>
      ))}
      {total < limit && <button type="button" className="ghost" onClick={() => setCards((all) => [...all, newCard()])}><Plus size={18} aria-hidden />{w.another}</button>}
      <span className="field-label">{w.sides}</span>
      <div className="choices" role="group" aria-label={w.sides}>
        <button type="button" aria-pressed={!bothSides} onClick={() => setSides(false)}>{w.oneSide}</button>
        <button type="button" aria-pressed={bothSides} onClick={() => setSides(true)}>{w.bothSides}</button>
      </div>
      <label>{w.purpose}<input value={purpose} maxLength={60} dir="ltr" onChange={(e) => setPurpose(e.target.value)} /></label>
      <p className="muted">{w.purposeHelp}</p>
      <p className="muted">{w.total}: {total} ({w.most} {limit})</p>
      {error && <div className="note bad" role="alert">{error}</div>}
      {!complete && <p className="muted">{cards.length > 1 ? w.needBoth : w.need}</p>}
      <button type="button" disabled={!complete || busy} onClick={make}>{busy ? w.working : w.add}</button>
    </section>
  );
}
