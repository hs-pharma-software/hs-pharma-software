"use client";

import { Banknote, Check, CircleCheckBig, Clock, Download, ListOrdered, MessageCircle, PackageCheck, Phone, Plus, Printer, RotateCcw, TriangleAlert, X, XCircle } from "lucide-react";
import { use, useEffect, useState } from "react";
import { api, Powered, Problem, rupees, useAction, useLoad } from "../../../ui/client.tsx";
import { WORDS } from "../../../ui/words.ts";
import type { Lang } from "../../../ui/words.ts";

/** Icon and tone for each status; the words carry the meaning, never the colour alone. */
const LOOK: Record<string, [typeof Clock, string]> = {
  awaiting_cash_approval: [Banknote, ""],
  awaiting_payment: [Clock, ""],
  verifying_payment: [Clock, "warn"],
  queued: [ListOrdered, ""],
  downloading: [Printer, ""],
  submitted_to_printer: [Printer, ""],
  printing: [Printer, ""],
  completed: [CircleCheckBig, "good"],
  needs_attention: [TriangleAlert, "warn"],
  refund_due: [RotateCcw, "warn"],
  refunded: [RotateCcw, "good"],
  failed: [XCircle, "warn"],
  expired: [XCircle, "warn"],
  cancelled: [XCircle, "warn"],
};

/** Which of the four steps the order has reached. -1: it left the normal path. */
const REACHED: Record<string, number> = {
  awaiting_cash_approval: 0, awaiting_payment: 0, verifying_payment: 0,
  queued: 1, downloading: 2, submitted_to_printer: 2, printing: 2, needs_attention: 2,
  completed: 4,
};

/** wa.me needs the international form; only Pakistani mobile numbers have WhatsApp here. */
function whatsappNumber(phone: string) {
  const digits = phone.replace(/\D/g, "").replace(/^00/, "").replace(/^0/, "92");
  return /^923\d{9}$/.test(digits) ? digits : null;
}

export default function Tracking({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const headers = { "x-tracking-token": token };
  const { data, error, reload } = useLoad<any>("/public/order", 4000, headers);
  const [lang, setLang] = useState<Lang>("en");
  const [reference, setReference] = useState("");
  const [problem, setProblem] = useState("");
  const action = useAction();
  useEffect(() => setLang(localStorage.getItem("printly-lang") === "ur" ? "ur" : "en"), []);
  const t = WORDS[lang];

  if (error && !data) return <main className="wrap narrow"><Problem text={error.message} /></main>;
  if (!data) return <main className="wrap narrow" aria-busy="true"><div className="skeleton" /><div className="skeleton" /></main>;
  const send = (path: string, body: unknown) => action.run(async () => { await api(path, { body, headers }); await reload(); });
  const [Icon, tone] = LOOK[data.status] ?? [Clock, ""];
  const reached = REACHED[data.status] ?? -1;
  const whatsapp = whatsappNumber(data.shop.phone ?? "");
  const steps = [
    { label: t.paid, Icon: Banknote },
    { label: t.inQueue, Icon: ListOrdered },
    { label: t.printing, Icon: Printer },
    { label: t.ready, Icon: PackageCheck },
  ];

  return (
    <main className="wrap narrow" dir={lang === "ur" ? "rtl" : "ltr"} lang={lang}>
      <h1 className="center">{data.shop.name}</h1>

      {reached >= 0 && (
        <ol className="timeline">
          {steps.map((step, i) => (
            <li key={step.label} className={i < reached ? "done" : i === reached ? "now" : ""} aria-current={i === reached ? "step" : undefined}>
              <span>{i < reached ? <Check size={20} aria-hidden /> : <step.Icon size={19} aria-hidden />}</span>
              {step.label}
            </li>
          ))}
        </ol>
      )}

      <div className="status-hero" role="status" aria-live="polite">
        <span className={`icon-chip ${tone || "solid"}`}><Icon size={24} aria-hidden /></span>
        <strong>{t.status[data.status] ?? data.status}</strong>
      </div>

      <section className="ticket">
        <div className="ticket-top">
          <div className="muted">{t.code}</div>
          <div className="code" dir="ltr">{data.collectionCode}</div>
          <div className="muted">{t.showCode}</div>
        </div>
        <div className="ticket-bottom">
          <div className="big" dir="ltr">{rupees(data.totalPaisa)}</div>
          {data.jobs.map((j: any) => (
            <div className="muted" key={j.seq}>
              {j.printed_pages} {j.printed_pages === 1 ? t.page : t.pages} · <span dir="ltr">{j.options.paper}</span> · {j.options.colour ? t.colour : t.bw}
              {j.options.copies > 1 ? ` · ${t.copies}: ${j.options.copies}` : ""}
              {j.by_hand ? <><br />{t.shopPrints}</> : null}
            </div>
          ))}
          <div className="muted" dir="ltr">{new Date(data.createdAt).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" })}</div>
        </div>
      </section>

      {(data.transferDetails || data.qr?.length > 0) && (
        <section className="card">
          <h2>{t.sendTo}</h2>
          {data.transferDetails && <p style={{ whiteSpace: "pre-wrap" }} dir="auto">{data.transferDetails}</p>}
          {data.qr?.length > 0 && (
            <div className="grid">
              {data.qr.map((kind: string) => (
                <div key={kind} className="qr-slot">
                  <strong dir="ltr">{{ jazzcash: "JazzCash", easypaisa: "Easypaisa", bank: "Bank" }[kind]}</strong>
                  <img src={`/api/public/shops/${data.shop.slug}/qr/${kind}`} alt={`${kind} QR`} />
                  <a className="button ghost" href={`/api/public/shops/${data.shop.slug}/qr/${kind}?download=1`} download><Download size={18} aria-hidden />{t.saveQr}</a>
                </div>
              ))}
            </div>
          )}
          <label>{t.sentRef}
            <input dir="ltr" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} />
          </label>
          <button className="wide" type="button" disabled={!reference.trim() || action.busy} onClick={() => send("/public/order/transfer", { reference })}>{t.sent}</button>
        </section>
      )}

      {data.problem && (
        <div className="note">
          {data.problem.closed ? t.reportDone : t.reportWaiting} <strong dir="auto">{data.problem.message}</strong>
        </div>
      )}
      {data.canReport && (
        <details className="card">
          <summary>{t.report}</summary>
          <label>{t.reportWhat}
            <textarea dir="auto" rows={3} value={problem} maxLength={300} onChange={(e) => setProblem(e.target.value)} />
          </label>
          <button className="wide" type="button" disabled={!problem.trim() || action.busy} onClick={() => send("/public/order/problem", { message: problem })}>{t.reportSend}</button>
        </details>
      )}

      {data.shop.phone && (
        <div className="row" style={{ justifyContent: "center" }} aria-label={t.contact} role="group">
          {whatsapp && (
            <a className="button ghost" href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(`PrintLey order ${data.collectionCode}`)}`} target="_blank" rel="noreferrer"><MessageCircle size={18} aria-hidden />{t.whatsapp}</a>
          )}
          <a className="button ghost" href={`tel:${data.shop.phone.replace(/[^\d+]/g, "")}`}><Phone size={18} aria-hidden />{t.call}</a>
        </div>
      )}

      <Problem text={action.error} />
      <p className="muted center">{t.keep}</p>
      <div className="row" style={{ justifyContent: "center" }}>
        <a className="button ghost" href={`/p/${data.shop.slug}`}><Plus size={18} aria-hidden />{t.newOrder}</a>
        {(data.payState === "awaiting_cash" || data.payState === "unpaid") && (
          <button type="button" className="danger" disabled={action.busy} onClick={() => send("/public/order/cancel", {})}><X size={18} aria-hidden />{t.cancel}</button>
        )}
      </div>
      <Powered />
    </main>
  );
}
