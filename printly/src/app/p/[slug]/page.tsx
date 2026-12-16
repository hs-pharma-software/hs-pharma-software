"use client";

import { Banknote, IdCard, CheckCircle2, Download, Eye, FileImage, FileText, Landmark, LoaderCircle, MapPin, Minus, Plus, Trash2, TriangleAlert, UploadCloud } from "lucide-react";
import { use, useEffect, useRef, useState } from "react";
import { api, Powered, Problem, rupees, useAction, useLoad } from "../../../ui/client.tsx";
import { ANDROID } from "../../../ui/downloads.ts";
import { CnicCopy } from "../../../ui/cnic.tsx";
import { Preview } from "../../../ui/preview.tsx";
import { COMPRESS_ABOVE, MAX_PDF_UPLOAD, MAX_UPLOAD, compressPdf } from "../../../ui/compress-pdf.ts";
import { WORDS } from "../../../ui/words.ts";
import type { Lang } from "../../../ui/words.ts";

interface Doc {
  id: string;
  fileName: string;
  kind: string;
  status: string;
  pages: number | null;
  error: string | null;
  shopPrints: boolean;
}
const isOffice = (kind: string) => ["docx", "xlsx", "pptx"].includes(kind);
interface Options {
  paper: string;
  media: "plain" | "photo";
  quality: "normal" | "high";
  colour: boolean;
  duplex: "none" | "long" | "short";
  copies: number;
  pages: string;
  scaling: "fit" | "actual";
  orientation: "auto";
}
const DEFAULTS: Options = { paper: "A4", media: "plain", quality: "normal", colour: false, duplex: "none", copies: 1, pages: "all", scaling: "fit", orientation: "auto" };

function Choice<T>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <>
      <span className="field-label">{label}</span>
      <div className="choices" role="group" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={text} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>
        ))}
      </div>
    </>
  );
}

export default function Kiosk({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const shop = useLoad<any>(`/public/shops/${encodeURIComponent(slug)}`);
  const [lang, setLang] = useState<Lang>("en");
  const t = WORDS[lang];
  const [token, setToken] = useState("");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [options, setOptions] = useState<Record<string, Options>>({});
  const [quote, setQuote] = useState<{ totalPaisa: number; lines: any[] } | null>(null);
  const [quoteProblem, setQuoteProblem] = useState("");
  const [picked, setMethod] = useState("");
  const [viewing, setViewing] = useState<Doc | null>(null);
  // An iPhone can't install an Android app.
  const [apple, setApple] = useState(false);
  useEffect(() => setApple(/iPhone|iPad|iPod/.test(navigator.userAgent)), []);
  // Converted files the customer has looked at and accepted.
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const upload = useAction();
  const [note, setNote] = useState("");
  const order = useAction();
  const session = useRef<Promise<string> | null>(null);

  useEffect(() => setLang((localStorage.getItem("printly-lang") as Lang) === "ur" ? "ur" : "en"), []);
  const toggleLang = () => {
    const next = lang === "en" ? "ur" : "en";
    setLang(next);
    localStorage.setItem("printly-lang", next);
  };

  const headers = () => ({ "x-upload-token": token });

  /** One upload session per visit, made when the first file is chosen. */
  const getToken = () => {
    session.current ??= api<{ token: string }>(`/public/shops/${encodeURIComponent(slug)}/sessions`, { method: "POST" })
      .then((s) => (setToken(s.token), s.token))
      .catch((e) => {
        session.current = null;
        throw e;
      });
    return session.current;
  };

  /** One file into this visit's upload session. A tag tells the server it is a CNIC sheet. */
  const sendFile = async (file: File, tag = "", bothSides = false) => {
    // A big PDF is made smaller first (same pages, same paper size), so it fits and travels fast.
    if (file.name.toLowerCase().endsWith(".pdf") && file.size >= COMPRESS_ABOVE) {
      try {
        const smaller = await compressPdf(file, (n, of) => setNote(`${t.shrinking} ${n}/${of}`));
        if (smaller) file = smaller;
      } catch {
        // Keep the original; the size check below says so if it is still too big.
      } finally {
        setNote("");
      }
    }
    // The server takes a PDF up to 120 MB and anything else up to 50 MB; a bigger file would only be cut off and look like a lost connection.
    const most = file.name.toLowerCase().endsWith(".pdf") ? MAX_PDF_UPLOAD : MAX_UPLOAD;
    if (file.size > most) throw new Error(`${file.name} is ${Math.round(file.size / 1048576)} MB, and PrintLey takes up to ${most / 1048576} MB. Send fewer pages or ask the shop to print it from their computer.`);
    const tk = await getToken();
    const doc = await api<Doc>("/public/documents", { raw: file, headers: { "x-upload-token": tk, "x-file-name": encodeURIComponent(file.name), ...(tag ? { "x-product": tag } : {}) } });
    setDocs((d) => [...d, doc]);
    setOptions((o) => ({ ...o, [doc.id]: { ...DEFAULTS, paper: shop.data?.services.paper[0] ?? "A4", ...(bothSides && (doc.pages ?? 0) > 1 ? { duplex: "long" as const } : {}) } }));
  };

  const addFiles = (files: FileList | null) =>
    upload.run(async () => {
      for (const file of Array.from(files ?? [])) await sendFile(file);
    });

  const [cnic, setCnic] = useState(false);

  // Word files are converted by the server; wait for them.
  const converting = docs.some((d) => d.status === "converting");
  useEffect(() => {
    if (!converting) return;
    const timer = setInterval(async () => setDocs(await api<Doc[]>("/public/documents", { headers: { "x-upload-token": token } })), 3000);
    return () => clearInterval(timer);
  }, [converting, token]);

  const items = docs.filter((d) => d.status === "ready").map((d) => ({ documentId: d.id, options: options[d.id] ?? DEFAULTS }));
  const itemsKey = JSON.stringify(items);
  useEffect(() => {
    setQuote(null);
    setQuoteProblem("");
    if (!token || !JSON.parse(itemsKey).length) return;
    let stale = false;
    const timer = setTimeout(() => {
      api("/public/quote", { body: { items: JSON.parse(itemsKey) }, headers: { "x-upload-token": token } })
        .then((q) => !stale && setQuote(q))
        .catch((e) => !stale && setQuoteProblem(e.message));
    }, 350);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [itemsKey, token]);

  /** Settings the chosen paper can't do are put back, so the price always has an answer. */
  const change = (id: string, patch: Partial<Options>) =>
    setOptions((o) => {
      const next = { ...(o[id] ?? DEFAULTS), ...patch };
      const services = shop.data?.services;
      if (next.media === "photo" && services?.photoPaper) {
        if (!services.photoPaper.colour) next.colour = false;
        if (!services.photoPaper.duplex) next.duplex = "none";
        if (!services.photoPaper.paper.includes(next.paper)) next.paper = services.photoPaper.paper[0] ?? "A4";
      }
      if (!services?.highQuality[next.media]) next.quality = "normal";
      return { ...o, [id]: next };
    });

  const previewBytes = async (id: string) => {
    const res = await fetch(`/api/public/documents/${id}/preview`, { headers: headers() });
    if (!res.ok) throw new Error(t.openFailed);
    return res.arrayBuffer();
  };

  /** The customer's answer to the preview: print it like this, or let the shop print the original. */
  const decide = (doc: Doc, shopPrints: boolean) =>
    upload.run(async () => {
      if (doc.shopPrints !== shopPrints) {
        const updated = await api<Doc>(`/public/documents/${doc.id}/shop-print`, { body: { on: shopPrints }, headers: headers() });
        setDocs((d) => d.map((x) => (x.id === doc.id ? updated : x)));
      }
      setChecked((c) => ({ ...c, [doc.id]: true }));
      setViewing(null);
    });

  const remove = (id: string) =>
    upload.run(async () => {
      await api(`/public/documents/${id}`, { method: "DELETE", headers: headers() });
      setDocs((d) => d.filter((x) => x.id !== id));
    });

  const place = () =>
    order.run(async () => {
      try {
        const out = await api("/public/orders", { body: { items, payMethod: method, expectedTotalPaisa: quote!.totalPaisa }, headers: headers() });
        location.href = `/t/${out.trackingToken}`;
      } catch (e: any) {
        if (e.code === "price_changed") setQuote(await api("/public/quote", { body: { items }, headers: headers() }));
        throw e;
      }
    });

  if (shop.error) return <main className="wrap narrow"><Problem text={shop.error.message} /></main>;
  if (!shop.data) return <main className="wrap narrow" aria-busy="true"><div className="skeleton" /><div className="skeleton" /></main>;
  const s = shop.data;
  const methods = [
    ...(s.payments.cash ? [{ id: "cash", label: t.cash, hint: t.cashHint, Icon: Banknote }] : []),
    ...(s.payments.transfer ? [{ id: "transfer", label: t.transfer, hint: t.transferHint, Icon: Landmark }] : []),
  ];
  // With only one way to pay there is nothing to choose.
  const method = picked || (methods.length === 1 ? methods[0].id : "");
  const unchecked = docs.some((d) => d.status === "ready" && isOffice(d.kind) && !checked[d.id]);
  const step = !docs.length ? 1 : quote && method && !unchecked ? 3 : 2;

  return (
    <main className="wrap narrow" dir={lang === "ur" ? "rtl" : "ltr"} lang={lang}>
      <header className="shop-hero">
        <div className="row between">
          <span className="badge"><img src="/brand/mark.png" alt="PrintLey" /></span>
          <button className="lang" type="button" onClick={toggleLang} lang={lang === "en" ? "ur" : "en"}>{t.switch}</button>
        </div>
        <h1>{s.name}</h1>
        <p><MapPin size={14} aria-hidden style={{ verticalAlign: "-2px" }} /> <span dir="ltr">{s.address}, {s.city}</span></p>
        <p><strong>{t.scanPay}</strong></p>
      </header>

      {!s.open ? (
        <div className="note warn" role="status"><TriangleAlert size={20} aria-hidden /><span>{s.reason}</span></div>
      ) : (
        <>
          <ol className="steps-bar">
            {[t.stepFiles, t.stepSettings, t.stepPay].map((label, i) => (
              <li key={label} className={step >= i + 1 ? "on" : ""} aria-current={step === i + 1 ? "step" : undefined}>{label}</li>
            ))}
          </ol>

          <label className={docs.length ? "drop compact" : "drop"}>
            {upload.busy ? <LoaderCircle className="spin" size={docs.length ? 20 : 34} aria-hidden /> : docs.length ? <Plus size={20} aria-hidden /> : <span className="icon-chip solid"><UploadCloud size={24} aria-hidden /></span>}
            <strong>{upload.busy ? (note || t.uploading) : docs.length ? t.addMore : t.add}</strong>
            {!docs.length && <div className="muted">{t.types}</div>}
            <input type="file" multiple accept=".pdf,.docx,.xlsx,.pptx,.jpg,.jpeg,.png" disabled={upload.busy} onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <div style={{ marginTop: ".9rem" }}><Problem text={upload.error} /></div>
          {!cnic && <button type="button" className="ghost" style={{ marginTop: ".6rem" }} onClick={() => setCnic(true)}><IdCard size={18} aria-hidden />{lang === "ur" ? "شناختی کارڈ کاپی" : "CNIC copy"}</button>}
          {cnic && <CnicCopy lang={lang} onClose={() => setCnic(false)} onDone={async (file, tag, both) => { await sendFile(file, tag, both); setCnic(false); }} />}

          {docs.map((d) => {
            const o = options[d.id] ?? DEFAULTS;
            // What the shop can do on the paper this file will print on.
            const can = o.media === "photo" && s.services.photoPaper ? s.services.photoPaper : s.services;
            const line = quote?.lines.find((l) => l.documentId === d.id);
            const Icon = d.kind === "jpg" || d.kind === "png" ? FileImage : FileText;
            return (
              <section className="card file-card" key={d.id}>
                <div className="file-head">
                  <span className="icon-chip"><Icon size={22} aria-hidden /></span>
                  <div>
                    <strong dir="ltr" title={d.fileName}>{d.fileName}</strong>
                    <span className="muted">{d.status === "ready" ? `${d.pages} ${d.pages === 1 ? t.page : t.pages}` : d.status === "converting" ? t.preparing : ""}</span>
                  </div>
                  {line && <span className="price" dir="ltr">{rupees(line.pricePaisa)}</span>}
                </div>
                {d.status === "converting" && <div className="skeleton" role="status" aria-label={t.preparing} />}
                {d.status === "failed" && <Problem text={d.error ?? ""} />}
                {d.status === "ready" && (
                  <>
                    {isOffice(d.kind) && !checked[d.id] && (
                      <div className="note warn" style={{ flexDirection: "column", alignItems: "stretch" }}>
                        <span>{t.wordNote}</span>
                        <button type="button" onClick={() => setViewing(d)}><Eye size={18} aria-hidden />{t.checkPreview}</button>
                      </div>
                    )}
                    {isOffice(d.kind) && checked[d.id] && (
                      <div className="note" role="status"><CheckCircle2 size={20} aria-hidden /><span>{d.shopPrints ? `${t.shopPrints} ${t.letShopNote}` : t.checked}</span></div>
                    )}
                    {s.services.photoPaper && <Choice<Options["media"]> label={t.paperType} value={o.media} onChange={(media) => change(d.id, media === "photo" && s.services.photoPaper.colour ? { media, colour: true } : { media })} options={[["plain", t.plainPaper], ["photo", t.photoPaper]]} />}
                    {can.colour && <Choice label={t.colourChoice} value={o.colour} onChange={(colour) => change(d.id, { colour })} options={[[false, t.bw], [true, t.colour]]} />}
                    {can.duplex && d.pages! > 1 && (
                      <Choice<Options["duplex"]> label={t.sides} value={o.duplex} onChange={(duplex) => change(d.id, { duplex })} options={[["none", t.oneSide], ["long", t.bothLong], ["short", t.bothShort]]} />
                    )}
                    {s.services.highQuality[o.media] && <Choice<Options["quality"]> label={t.quality} value={o.quality} onChange={(quality) => change(d.id, { quality })} options={[["normal", t.normal], ["high", t.high]]} />}
                    <div className="row between" style={{ marginBottom: ".85rem" }}>
                      <span className="field-label">{t.copies}</span>
                      <span className="stepper">
                        <button type="button" aria-label={`${t.copies} -1`} disabled={o.copies <= 1} onClick={() => change(d.id, { copies: o.copies - 1 })}><Minus size={18} aria-hidden /></button>
                        <output aria-live="polite">{o.copies}</output>
                        <button type="button" aria-label={`${t.copies} +1`} disabled={o.copies >= 50} onClick={() => change(d.id, { copies: o.copies + 1 })}><Plus size={18} aria-hidden /></button>
                      </span>
                    </div>
                    <div className="two">
                      {d.pages! > 1 && (
                        <label>{t.which}
                          <input dir="ltr" inputMode="text" placeholder={`1-${d.pages}`} value={o.pages === "all" ? "" : o.pages} onChange={(e) => change(d.id, { pages: e.target.value || "all" })} />
                        </label>
                      )}
                      {can.paper.length > 1 && (
                        <label>{t.paper}
                          <select value={o.paper} onChange={(e) => change(d.id, { paper: e.target.value })}>
                            {can.paper.map((p: string) => <option key={p}>{p}</option>)}
                          </select>
                        </label>
                      )}
                      <label>{t.size}
                        <select value={o.scaling} onChange={(e) => change(d.id, { scaling: e.target.value as "fit" | "actual" })}>
                          <option value="fit">{t.fit}</option>
                          <option value="actual">{t.actual}</option>
                        </select>
                      </label>
                    </div>
                  </>
                )}
                <div className="row">
                  {d.status === "ready" && <button type="button" className="ghost" onClick={() => setViewing(d)}><Eye size={18} aria-hidden />{t.preview}</button>}
                  <button type="button" className="danger" onClick={() => remove(d.id)}><Trash2 size={18} aria-hidden />{t.remove}</button>
                </div>
              </section>
            );
          })}

          {items.length > 0 && (
            <>
              <h2>{t.howPay}</h2>
              <div className="tiles" role="group" aria-label={t.howPay}>
                {methods.map(({ id, label, hint, Icon }) => (
                  <button key={id} type="button" aria-pressed={method === id} onClick={() => setMethod(id)}>
                    <span className="icon-chip"><Icon size={22} aria-hidden /></span>
                    <span>{label}<br /><span className="muted">{hint}</span></span>
                    {method === id && <CheckCircle2 className="tick" size={22} aria-hidden />}
                  </button>
                ))}
              </div>
              <p className="muted">{t.shopCanView}</p>
              <Problem text={quoteProblem || order.error} />
              {unchecked && <div className="note warn" role="status"><TriangleAlert size={20} aria-hidden /><span>{t.mustCheck}</span></div>}
              <div className="row between total">
                <div>
                  <div className="muted">{t.total}</div>
                  <div className="big" aria-live="polite" dir="ltr">{quote ? rupees(quote.totalPaisa) : "…"}</div>
                </div>
                <button type="button" disabled={!quote || !method || order.busy || converting || unchecked} onClick={place}>
                  {order.busy && <LoaderCircle className="spin" size={18} aria-hidden />}
                  {t.place}
                </button>
              </div>
            </>
          )}
        </>
      )}
      {!apple && (
        <aside className="card get-app">
          <img src="/brand/mark.png" alt="" />
          <div>
            <strong>{t.appTitle}</strong>
            <span className="muted">{t.appAbout}</span>
          </div>
          <a className="button ghost" href={ANDROID.file} download><Download size={18} aria-hidden />{t.appGet}</a>
          <span className="muted" dir="ltr">{ANDROID.size} · {ANDROID.needs}</span>
        </aside>
      )}
      <Powered />
      {viewing && (
        <Preview key={viewing.id} title={viewing.fileName} closeLabel={t.close} loading={t.opening} failed={t.openFailed} more={t.morePages} load={() => previewBytes(viewing.id)} onClose={() => setViewing(null)}>
          {isOffice(viewing.kind) && (
            <>
              <button type="button" disabled={upload.busy} onClick={() => decide(viewing, false)}><CheckCircle2 size={18} aria-hidden />{t.looksGood}</button>
              <button type="button" className="ghost" disabled={upload.busy} onClick={() => decide(viewing, true)}>{t.letShop}</button>
              <p>{t.letShopNote}</p>
            </>
          )}
        </Preview>
      )}
    </main>
  );
}
