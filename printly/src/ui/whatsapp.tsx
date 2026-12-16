"use client";

/** The WhatsApp inbox in the shop's dashboard: connect the shop's number, read chats, reply, and open what customers send. */
import { ArrowLeft, Download, FileText, MessageCircle, Paperclip, Send, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, useAction, useLoad } from "./client.tsx";

export interface WaMessage { id: string; direction: "in" | "out"; kind: string; body: string; file_name: string; mime: string; size: number; status: string; error: string; at: string; printed_at: string | null; printed_by: string }
export interface WaChat { id: string; name: string; wa_id: string }

const STATE: Record<string, [string, string]> = {
  disconnected: ["Not connected", "warn"], connecting: ["Connecting…", "warn"], connected: ["Connected", "good"], unavailable: ["Temporarily unavailable", "bad"], fixture: ["Sample data", "warn"],
};
const phone = (id: string) => (id.length > 6 ? `+${id}` : id);
const when = (iso: string) => {
  const d = new Date(iso), today = new Date();
  return d.toDateString() === today.toDateString() ? d.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("en-PK", { day: "numeric", month: "short" });
};

declare global { interface Window { FB?: any; fbAsyncInit?: () => void } }

function Connect({ status, reload }: { status: any; reload: () => void }) {
  const action = useAction();
  const [f, setF] = useState({ phoneNumberId: "", wabaId: "", accessToken: "" });
  const [manual, setManual] = useState(!status.embedded);
  // Meta's own sign-up window reports the number it created through a message, then gives a code.
  const embedded = () => action.run(async () => {
    await new Promise<void>((resolve, reject) => {
      if (window.FB) return resolve();
      window.fbAsyncInit = () => { window.FB.init({ appId: status.embedded.appId, version: "v21.0", xfbml: false }); resolve(); };
      const s = document.createElement("script");
      s.src = "https://connect.facebook.net/en_US/sdk.js"; s.async = true; s.onerror = () => reject(new Error("Couldn't load Meta's sign-up. Check the internet connection."));
      document.head.append(s);
    });
    window.FB.init({ appId: status.embedded.appId, version: "v21.0", xfbml: false });
    let info: any = null;
    const listen = (e: MessageEvent) => {
      if (!/facebook\.com$/.test(new URL(e.origin).hostname)) return;
      try { const d = JSON.parse(e.data); if (d.type === "WA_EMBEDDED_SIGNUP" && d.event === "FINISH") info = d.data; } catch { /* not ours */ }
    };
    window.addEventListener("message", listen);
    const code: string = await new Promise((resolve, reject) => window.FB.login((r: any) => (r?.authResponse?.code ? resolve(r.authResponse.code) : reject(new Error("The sign-up wasn't finished."))), { config_id: status.embedded.configId, response_type: "code", override_default_response_type: true, extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" } }));
    await new Promise((r) => setTimeout(r, 800));
    window.removeEventListener("message", listen);
    if (!info?.phone_number_id) throw new Error("WhatsApp didn't say which number was connected. Try again.");
    await api("/shop/whatsapp/embedded", { body: { code, phoneNumberId: info.phone_number_id, wabaId: info.waba_id } });
    reload();
  });
  if (!status.canManage) return <p className="muted">WhatsApp isn't connected yet. Ask the shop owner or manager to connect the shop's number.</p>;
  return (
    <div className="wa-connect">
      <p>Connect the shop's WhatsApp Business number to read and answer customers here. The WhatsApp Business app on your phone keeps working as before.</p>
      {action.error && <div className="note bad" role="alert">{action.error}</div>}
      {status.embedded && <button disabled={action.busy} onClick={embedded}><MessageCircle size={18} aria-hidden /> Connect with WhatsApp</button>}
      {status.embedded && !manual && <button className="ghost" onClick={() => setManual(true)}>Enter details instead</button>}
      {manual && (
        <form onSubmit={(e) => { e.preventDefault(); void action.run(async () => { await api("/shop/whatsapp/connect", { body: f }); setF({ ...f, accessToken: "" }); reload(); }); }}>
          <label>Phone number ID<input value={f.phoneNumberId} inputMode="numeric" required onChange={(e) => setF({ ...f, phoneNumberId: e.target.value })} /></label>
          <label>WhatsApp Business account ID<input value={f.wabaId} inputMode="numeric" onChange={(e) => setF({ ...f, wabaId: e.target.value })} /></label>
          <label>Access token<input type="password" autoComplete="off" value={f.accessToken} required onChange={(e) => setF({ ...f, accessToken: e.target.value })} /></label>
          <p className="muted">From your Meta app, WhatsApp, API setup. The token is kept encrypted on the server and never shown again.</p>
          <button disabled={action.busy}>Connect</button>
        </form>
      )}
      {!status.webhookReady && <div className="note warn">New messages can't arrive yet: PrintLey support still has to finish setting up WhatsApp on the server.</div>}
      {status.fixturesAllowed && <button className="ghost" disabled={action.busy} onClick={() => action.run(async () => { await api("/shop/whatsapp/fixture", { body: {} }); reload(); })}>Try it with sample chats</button>}
    </div>
  );
}

function Thread({ chat, onBack, onOpen, status }: { chat: WaChat; onBack: () => void; onOpen: (m: WaMessage, chat: WaChat) => void; status: any }) {
  const { data, error, reload } = useLoad<{ messages: WaMessage[] }>(`/shop/whatsapp/chats/${chat.id}`, 6000);
  const action = useAction();
  const [draft, setDraft] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const count = data?.messages.length ?? 0;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [count]);
  const send = () => { const t = draft.trim(); if (!t) return; void action.run(async () => { await api(`/shop/whatsapp/chats/${chat.id}/send`, { body: { text: t } }); setDraft(""); await reload(); }); };
  return (
    <div className="wa-thread">
      <div className="wa-bar"><button className="ghost icon" onClick={onBack} aria-label="Back to chats"><ArrowLeft size={18} aria-hidden /></button><div><strong dir="auto">{chat.name || phone(chat.wa_id)}</strong><small>{phone(chat.wa_id)}</small></div></div>
      {status.state === "fixture" && <div className="wa-fixture">Sample data: nothing here is a real customer.</div>}
      <div className="wa-msgs" role="log" aria-live="polite">
        {error && <div className="note bad">{error.message}</div>}
        {data?.messages.map((m) => (
          <div key={m.id} className={`wa-msg ${m.direction}`}>
            {m.file_name || (m.kind !== "text" && m.direction === "in") ? (
              <button className="wa-file" onClick={() => onOpen(m, chat)}>
                <FileText size={20} aria-hidden />
                <span><strong dir="auto">{m.file_name || `Photo`}</strong><small>{m.kind === "image" ? "Picture" : "Open"}{m.printed_at ? ` · printed ${when(m.printed_at)}` : ""}</small></span>
              </button>
            ) : null}
            {m.body && <p dir="auto">{m.body}</p>}
            <small>{when(m.at)}{m.direction === "out" ? ` · ${m.status === "failed" ? "not delivered" : m.status || "sent"}` : ""}</small>
            {m.error && <small className="wa-bad"><TriangleAlert size={12} aria-hidden /> {m.error}</small>}
          </div>
        ))}
        <div ref={end} />
      </div>
      {action.error && <div className="note bad" role="alert">{action.error}</div>}
      <form className="wa-reply" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a message" aria-label="Message" dir="auto" maxLength={4000} />
        <button disabled={action.busy || !draft.trim()} aria-label="Send"><Send size={18} aria-hidden /></button>
      </form>
    </div>
  );
}

export function WhatsAppInbox({ selected, onSelect, onOpen, onClose, onUnread }: { selected: string; onSelect: (id: string) => void; onOpen: (m: WaMessage, chat: WaChat) => void; onClose?: () => void; onUnread?: (n: number) => void }) {
  const status = useLoad<any>("/shop/whatsapp", 15_000);
  const live = status.data && status.data.state !== "disconnected";
  const list = useLoad<(WaChat & { last_at: string; last_preview: string; unread: number })[]>(live ? "/shop/whatsapp/chats" : null, 8000);
  const chat = list.data?.find((c) => c.id === selected);
  const state = status.data ? STATE[status.data.state] ?? ["", ""] : ["", ""];
  const action = useAction();
  const unread = unreadOf(list.data);
  useEffect(() => { onUnread?.(unread); }, [unread, onUnread]);
  return (
    <section className="wa-panel" aria-label="WhatsApp">
      <header>
        <MessageCircle size={20} aria-hidden /><strong>WhatsApp</strong>
        {status.data && <span className={`tag ${state[1]}`}>{state[0]}</span>}
        {onClose && <button className="ghost icon" onClick={onClose} aria-label="Close WhatsApp"><X size={18} aria-hidden /></button>}
      </header>
      {status.error && <div className="note bad">{status.error.message}</div>}
      {status.data?.error && <div className="note bad">{status.data.error}</div>}
      {status.data?.state === "disconnected" && <Connect status={status.data} reload={() => void status.reload()} />}
      {live && !chat && (
        <div className="wa-list">
          {list.data?.length === 0 && <p className="muted">No chats yet. New messages appear here by themselves.</p>}
          {list.data?.map((c) => (
            <button key={c.id} className="wa-chat" onClick={() => onSelect(c.id)}>
              <span className="avatar" aria-hidden>{(c.name || "#").slice(0, 1).toUpperCase()}</span>
              <span><strong dir="auto">{c.name || phone(c.wa_id)}</strong><small dir="auto">{c.last_preview}</small></span>
              <span className="meta"><small>{when(c.last_at)}</small>{c.unread > 0 && <b className="badge">{c.unread}</b>}</span>
            </button>
          ))}
          {status.data?.canManage && (
            <p className="muted"><button className="ghost" disabled={action.busy} onClick={() => confirm("Disconnect WhatsApp from this shop?") && action.run(async () => { onSelect(""); await api("/shop/whatsapp/disconnect", { body: {} }); await status.reload(); })}>Disconnect</button></p>
          )}
        </div>
      )}
      {live && chat && <Thread key={chat.id} chat={chat} status={status.data} onBack={() => onSelect("")} onOpen={onOpen} />}
    </section>
  );
}

export const unreadOf = (chats: { unread: number }[] | null) => (chats ?? []).reduce((n, c) => n + c.unread, 0);
void Download; void Paperclip;
