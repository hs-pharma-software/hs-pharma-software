"use client";

import { MessageCircle, ChevronDown, X, AlertTriangle, Banknote, CheckCircle2, Combine, Crop, Download, Eye, FileArchive, FilePen, FileInput, FileLock, FileOutput, Files, Globe, Briefcase, Hash, Image, ImageDown, Inbox, LayoutDashboard, ListOrdered, LogOut, Monitor, Move, Pause, Play, Printer, PrinterCheck, QrCode, ScanLine, ScanText, Scissors, Settings as Cog, Signature, SquarePen, Stamp, Tags, Unlock, WandSparkles, Users, Wallet, Wrench } from "lucide-react";
import qrcode from "qrcode-generator";
import { useEffect, useRef, useState } from "react";
import { PHOTO_SIZES } from "../../layout.ts";
import { OFFICE_APPS, OFFICE_READY } from "../../office.ts";
import { SHOP_TOOLS } from "../../shop-tools.ts";
import { Adjust } from "../../ui/adjust.tsx";
import { api, Header, Problem, rupees, useAction, useLoad } from "../../ui/client.tsx";
import { Passport } from "../../ui/passport.tsx";
import { LiveQueue, QuickActions, SideNav, TopBar, useLan } from "../../ui/portal-workspace.tsx";
import { MIME, OPENS, realKind } from "../../ui/filekind.ts";

type Tab = "overview" | "queue" | "studio" | "tools" | "printers" | "rates" | "qr" | "staff" | "settings";
const TABS: [Tab, string, string[], typeof Printer][] = [
  ["overview", "Overview", ["owner", "manager", "counter"], LayoutDashboard],
  ["queue", "Queue", ["owner", "manager", "counter"], ListOrdered],
  ["studio", "Print a File", ["owner", "manager", "counter"], FilePen],
  ["tools", "Tools", ["owner", "manager", "counter"], Wrench],
  ["printers", "Printers", ["owner", "manager"], Printer],
  ["rates", "Prices", ["owner", "manager"], Tags],
  ["qr", "QR Standee", ["owner", "manager"], QrCode],
  ["staff", "Staff", ["owner"], Users],
  ["settings", "Settings", ["owner", "manager"], Cog],
];

const TOOL_ICONS: Record<string, typeof Printer> = {
  studio: FilePen, scan: ScanLine, pictures: WandSparkles, "compress-jpg": ImageDown, "convert-jpg": Image, merge: Combine, split: Scissors,
  organize: Files, compress: FileArchive, convert: FileOutput, ocr: ScanText, crop: Crop, sign: Signature,
  watermark: Stamp, numbers: Hash, forms: SquarePen, html: Globe, protect: FileLock, unlock: Unlock,
};

/** Every secondary tool the shop has, in groups. Inside the Windows app a tile opens the app's own tools, which can reach the scanner. */
const GROUPS: [string, string[]][] = [
  ["Scan & OCR", ["scan", "ocr"]],
  ["Photo tools", ["pictures", "compress-jpg", "convert-jpg"]],
  ["PDF tools", ["merge", "split", "organize", "compress", "convert", "crop", "sign", "watermark", "numbers", "forms", "html", "protect", "unlock"]],
];

function ToolTiles({ off, offices, onPassport }: { off: string[]; offices: string[]; onPassport: () => void }) {
  const tools = SHOP_TOOLS.filter((t) => !off.includes(t.id) && t.id !== "studio");
  const open = (e: React.MouseEvent, id: string) => {
    const app = (window as any).printleyShop;
    if (!app) return;
    e.preventDefault();
    void app.openTool(id);
  };
  const tile = (t: { id: string; title: string; about: string }) => {
    const Icon = TOOL_ICONS[t.id] ?? FileInput;
    return (
      <a key={t.id} href={`/tools/index.html#${t.id}`} onClick={(e) => open(e, t.id)}>
        <span className="icon-chip"><Icon size={22} aria-hidden /></span>
        <span><strong>{t.title}</strong><span className="muted">{t.about}</span></span>
      </a>
    );
  };
  const apps = OFFICE_APPS.filter((a) => offices.includes(a.id));
  return (
    <>
      {apps.length > 0 && (
        <section aria-labelledby="tools-office">
          <h2 id="tools-office">Mavin Office</h2>
          <div className="tiles menu">
            {apps.map((a) => (OFFICE_READY.includes(a.id)
              ? <a key={a.id} href={`/office/${a.id}`}><span className="icon-chip"><Briefcase size={22} aria-hidden /></span><span><strong>{a.title}</strong><span className="muted">{a.about}. Opens and saves {a.stands} files.</span></span></a>
              : <span key={a.id} className="tag warn">{a.title}: coming soon</span>))}
          </div>
        </section>
      )}
      {GROUPS.map(([title, ids]) => {
        const list = ids.map((id) => tools.find((t) => t.id === id)).filter((t): t is { id: string; title: string; about: string } => !!t);
        if (title === "Photo tools") list.push({ id: "passport", title: "Passport photos", about: "Photo sheets at the right size" });
        if (!list.length) return null;
        return (
          <section key={title} aria-label={title}>
            <h2>{title}</h2>
            <div className="tiles menu">{list.map((t) => (t.id === "passport"
              ? <a key="passport" href="#passport" onClick={(e) => { e.preventDefault(); onPassport(); }}><span className="icon-chip"><Image size={22} aria-hidden /></span><span><strong>{t.title}</strong><span className="muted">{t.about}</span></span></a>
              : tile(t)))}</div>
          </section>
        );
      })}
    </>
  );
}

const JOB_WORDS: Record<string, string> = {
  held: "Waiting for payment", queued: "In queue", claimed: "Starting", downloading: "Downloading", submitting: "Sending", submitted: "Sent to printer",
  printing: "Printing", completed: "Printed", needs_attention: "Check the printer", failed: "Failed", cancelled: "Cancelled", expired: "Expired",
};

const productName = (j: any) => (j.product === "cnic" ? (j.product_count > 1 ? `${j.product_count} CNIC copies on a sheet` : "CNIC copy") : j.product === "photos" ? `${j.product_count} passport photos` : "");

const describe = (j: any) =>
  [
    productName(j),
    `${j.printed_pages} page${j.printed_pages === 1 ? "" : "s"}`,
    `${j.sheets} sheet${j.sheets === 1 ? "" : "s"}`,
    j.options.copies > 1 ? `${j.options.copies} copies` : "",
    j.options.photoSize ? "" : j.options.paper,
    j.options.pages !== "all" ? `pages ${j.options.pages}` : "",
  ].filter(Boolean).join(" · ");

/** The settings the shopkeeper must not miss, as separate labels. */
function JobTags({ o }: { o: any }) {
  return (
    <div className="row job-tags">
      <span className="tag">{o.duplex === "none" ? "Single side" : "Double sided"}</span>
      <span className="tag">{o.colour ? "Colour" : "B&W"}</span>
      <span className={`tag${o.media === "photo" ? " warn" : ""}`}>{o.media === "photo" ? "Photo paper" : "Plain paper"}</span>
      {o.photoSize && <span className="tag warn">{sizeName(o.photoSize)}</span>}
      {o.finish && <span className="tag">{o.finish === "matte" ? "Matte" : "Glossy"}</span>}
      {o.quality === "high" && <span className="tag warn">High quality</span>}
      {o.layout && <span className="tag">Adjusted on screen</span>}
    </div>
  );
}

const sizeName = (id: string) => PHOTO_SIZES.find((s) => s.id === id)?.label ?? id;

function JobSettings({ job, presets, printing, busy, change, resize }: { job: any; presets: any; printing: any; busy: boolean; change: (patch: object) => void; resize: (patch: object) => void }) {
  const o = job.options;
  const media = o.media ?? "plain";
  const group = (label: string, value: unknown, choices: [unknown, string, object][]) => (
    <div className="choices" role="group" aria-label={label}>
      {choices.map(([v, text, patch]) => (
        <button key={text} type="button" disabled={busy} aria-pressed={v === value} onClick={() => v !== value && change(patch)}>{text}</button>
      ))}
    </div>
  );
  const sizes: string[] = printing?.sizes ?? [];
  return (
    <div className="job-settings">
      {group("Sides", o.duplex === "none", [[true, "Single side", { duplex: "none" }], [false, "Double sided", { duplex: "long" }]])}
      {group("Colour", !!o.colour, [[false, "B&W", { colour: false }], [true, "Colour", { colour: true }]])}
      {(printing?.photo || presets?.photo_normal || media === "photo") && group("Paper type", media, [["plain", "Plain paper", { media: "plain", quality: "normal" }], ["photo", "Photo paper", { media: "photo", quality: "normal" }]])}
      {media === "photo" && printing?.photo && group("Surface", o.finish ?? "glossy", [["glossy", "Glossy", { finish: "glossy" }], ["matte", "Matte", { finish: "matte" }]])}
      {media === "photo" && sizes.length > 0 && (
        <div className="choices" role="group" aria-label="Photo paper size">
          {PHOTO_SIZES.filter((s) => sizes.includes(s.id)).map((s) => (
            <button key={s.id} type="button" disabled={busy} aria-pressed={(o.photoSize ?? o.paper) === s.id} onClick={() => resize({ photoSize: s.id })}>{s.label}</button>
          ))}
        </div>
      )}
      {media === "photo" && !sizes.length && <p className="muted">To choose a photo paper size, keep the latest PrintLey Shop running on the computer with the photo printer.</p>}
      {(printing?.auto || presets?.[`${media}_high`] || o.quality === "high") && group("Print quality", o.quality ?? "normal", [["normal", "Normal quality", { quality: "normal" }], ["high", "High quality", { quality: "high" }]])}
    </div>
  );
}

/** "Print a file": the shop's own tool for a file from this computer. It is a page of its own inside the portal, which the portal answers when it
 * needs this computer's printers (the Windows app only) or a Word file turned into a PDF. */
function Studio({ file, onPrinted }: { file?: { name: string; type: string; bytes: Uint8Array } | null; onPrinted?: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const pending = useRef(file);
  pending.current = file;
  const printed = useRef(onPrinted);
  printed.current = onPrinted;
  // The page fits the window: the frame takes what is left below the tabs, so the page itself never scrolls.
  useEffect(() => {
    const fit = () => {
      const el = frame.current;
      if (!el) return;
      const room = window.innerHeight - el.getBoundingClientRect().top - 12;
      el.style.height = `${Math.max(280, room)}px`;
      // On a window too short for that, the page scrolls as usual.
      document.documentElement.style.overflowY = room >= 280 ? "hidden" : lock;
    };
    const lock = document.documentElement.style.overflowY;
    window.scrollTo(0, 0);
    fit();
    window.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("resize", fit);
      document.documentElement.style.overflowY = lock;
    };
  }, []);
  useEffect(() => {
    const listen = async (e: MessageEvent) => {
      const m = e.data;
      if (e.source !== frame.current?.contentWindow || e.origin !== location.origin || !m || m.printley !== "studio" || typeof m.id !== "number") return;
      const app = (window as any).printleyShop;
      const reply = (value?: unknown, error?: string) => frame.current?.contentWindow?.postMessage({ printley: "reply", id: m.id, value, error }, location.origin);
      try {
        if (m.op === "goto") { window.dispatchEvent(new CustomEvent("printley:goto", { detail: String(m.tab) })); return; }
        if (m.op === "ready") {
          // The Print a file page is ready: hand it the customer's file.
          const f = pending.current;
          if (f) frame.current?.contentWindow?.postMessage({ printley: "load", name: f.name, type: f.type, bytes: f.bytes }, location.origin);
          return;
        }
        if (m.op === "abilities") reply({ printers: !!app?.printers, word: !!app?.wordToPdf });
        else if (!app) reply(undefined, "This works in the PrintLey Shop Windows app.");
        else if (m.op === "printers") reply(await app.printers());
        else if (m.op === "print") { reply(await app.print({ pdf: m.pdf, settings: m.settings })); printed.current?.(); }
        else if (m.op === "printer-settings") reply(await app.printerSettings?.(m.name));
        else if (m.op === "word") reply(await app.wordToPdf({ name: m.name, bytes: m.bytes }));
        else reply(undefined, "Not allowed");
      } catch (err) {
        reply(undefined, (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
      }
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);
  return <iframe ref={frame} className="studio-frame" title="Print a file" src="/tools/index.html?embed=1#studio" />;
}

function Queue({ branch, role, presets, printing }: { branch: string; role: string; presets: any; printing: any }) {
  const { data, error, reload } = useLoad<any[]>(`/shop/queue?branch=${branch}`, 5000);
  const action = useAction();
  const [editing, setEditing] = useState("");
  const [adjusting, setAdjusting] = useState("");
  const money = role !== "counter";
  const send = (path: string, body: unknown) => action.run(async () => { await api(path, { body }); await reload(); });
  const adjusted = (data ?? []).flatMap((o) => o.jobs).find((j: any) => j.id === adjusting);
  const held = (o: any) => o.pay_state === "paid" && o.jobs.some((j: any) => j.state === "held" && !j.by_hand);
  const byHand = (o: any) => o.pay_state === "paid" && o.jobs.some((j: any) => j.state === "held" && j.by_hand);
  const waiting = (o: any) => held(o) || byHand(o) || !!o.problem || ["awaiting_cash", "verifying", "refund_required", "refund_pending"].includes(o.pay_state) || o.jobs.some((j: any) => ["needs_attention", "failed"].includes(j.state));
  const orders = [...(data ?? [])].sort((a, b) => Number(waiting(b)) - Number(waiting(a)));
  return (
    <>
      <Problem text={error?.message ?? action.error} />
      {!data && !error && <><div className="skeleton" /><div className="skeleton" /></>}
      {data && !data.length && (
        <div className="card empty">
          <span className="icon-chip"><Inbox size={24} aria-hidden /></span>
          <p>No orders in the last two days. New ones appear here by themselves.</p>
        </div>
      )}
      {orders.map((o) => (
        <section className={`card order${o.jobs.some((j: any) => j.state === "needs_attention" || j.state === "failed") || o.pay_state.startsWith("refund_") ? " alarm" : waiting(o) ? " act" : ""}`} key={o.id}>
          <div className="row between">
            <span className="code">{o.collection_code}</span>
            <span className="price">{rupees(o.total_paisa)}</span>
          </div>
          <p className="muted">{new Date(o.created_at).toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })} · {o.pay_method === "cash" ? "Cash" : o.pay_method === "transfer" ? "Transfer" : o.pay_method === "wallet" ? "PrintLey wallet" : "Online"}</p>
          {o.jobs.map((j: any) => (
            <div key={j.id} style={{ marginBottom: ".5rem" }}>
              <div className="row between">
                <span>{describe(j)}{j.by_hand && <><br /><strong dir="auto">{j.file_name}</strong></>}</span>
                <span className={`tag ${j.state === "completed" ? "good" : j.state === "needs_attention" || j.state === "failed" ? "bad" : ""}`}>{j.state === "held" && o.pay_state === "paid" ? (j.by_hand ? "Print by hand" : "Paid, not printed yet") : JOB_WORDS[j.state]}</span>
              </div>
              <JobTags o={j.options} />
              <div className="row">
                {j.can_view && <a className="button ghost" href={`/api/shop/jobs/${j.id}/file`} target="_blank" rel="noreferrer"><Eye size={18} aria-hidden /> View</a>}
                {j.state === "held" && !j.by_hand && (o.pay_state === "awaiting_cash" || o.pay_state === "paid") && (
                  <button type="button" className="ghost" aria-expanded={editing === j.id} onClick={() => setEditing(editing === j.id ? "" : j.id)}><Cog size={18} aria-hidden /> Print settings</button>
                )}
                {j.can_view && j.state === "held" && !j.by_hand && (o.pay_state === "awaiting_cash" || o.pay_state === "paid") && (
                  <button type="button" className="ghost" onClick={() => setAdjusting(j.id)}><Move size={18} aria-hidden /> Adjust on screen</button>
                )}
              </div>
              {editing === j.id && j.state === "held" && (
                <JobSettings job={j} presets={presets} printing={printing} busy={action.busy} change={(patch) => send(`/shop/jobs/${j.id}/settings`, patch)}
                  // A new photo size: save it, then show how the page sits on it.
                  resize={(patch) => action.run(async () => { await api(`/shop/jobs/${j.id}/settings`, { body: patch }); await reload(); setAdjusting(j.id); })} />
              )}
              {j.detail && <div className="muted">{j.detail}</div>}
              {j.by_hand && j.state === "held" && o.pay_state !== "paid" && (
                <div className="note">The customer wants you to print this file yourself. Mark the order paid, then you can download it.</div>
              )}
              {j.by_hand && j.state === "held" && o.pay_state === "paid" && (
                <>
                  <div className="row">
                    <a className="button" href={`/api/shop/jobs/${j.id}/original`} download><Download size={18} aria-hidden /> Download file</a>
                    <button className="ghost" disabled={action.busy} onClick={() => confirm("Have you printed it and given the pages to the customer? The file will be deleted.") && send(`/shop/jobs/${j.id}/printed`, {})}>Printed</button>
                    {money && <button className="danger" disabled={action.busy} onClick={() => confirm(`Give ${rupees(o.total_paisa)} back?`) && send(`/shop/orders/${o.id}/refund`, { reason: "The shop could not print the file" })}>Refund</button>}
                  </div>
                  <div className="muted">Press Printed when you're done. A file not marked within 24 hours is set to be refunded.</div>
                </>
              )}
              {money && (j.state === "needs_attention" || j.state === "failed") && (
                <div className="row">
                  <button disabled={action.busy} onClick={() => send(`/shop/jobs/${j.id}/resolve`, { decision: "printed" })}>It did print</button>
                  <button className="ghost" disabled={action.busy} onClick={() => confirm("Print again at no charge? Check that no pages came out.") && send(`/shop/jobs/${j.id}/resolve`, { decision: "reprint" })}>Print again</button>
                  <button className="danger" disabled={action.busy} onClick={() => confirm("Give the money back?") && send(`/shop/jobs/${j.id}/resolve`, { decision: "refund" })}>Refund</button>
                </div>
              )}
            </div>
          ))}
          {o.pay_state === "awaiting_cash" && (
            <button className="wide" disabled={action.busy} onClick={() => confirm(`Have you received ${rupees(o.total_paisa)} cash?`) && send(`/shop/orders/${o.id}/cash`, { amountPaisa: o.total_paisa })}>
              <Banknote size={20} aria-hidden /> Paid {rupees(o.total_paisa)}{o.jobs.some((j: any) => !j.by_hand) && <> &amp; Print</>}
            </button>
          )}
          {held(o) && (
            <button className="wide" disabled={action.busy} onClick={() => send(`/shop/orders/${o.id}/print`, {})}>
              <Printer size={20} aria-hidden /> Print · already paid
            </button>
          )}
          {o.pay_state === "verifying" && (
            <div className="note warn">
              Customer says they sent a transfer. Reference: <strong>{o.transfer_reference?.split(":").slice(1).join(":")}</strong>. Check your account before approving.
              {money && (
                <div className="row">
                  <button disabled={action.busy} onClick={() => send(`/shop/orders/${o.id}/transfer`, { approve: true })}>Money received · print</button>
                  <button className="danger" disabled={action.busy} onClick={() => send(`/shop/orders/${o.id}/transfer`, { approve: false })}>Not received</button>
                </div>
              )}
            </div>
          )}
          {o.problem && (
            <div className="note warn">
              Customer reports a problem: <strong dir="auto">{o.problem}</strong>
              {money && (
                <div className="row">
                  <button disabled={action.busy} onClick={() => send(`/shop/orders/${o.id}/problem/close`, {})}>Sorted out</button>
                  <button className="danger" disabled={action.busy} onClick={() => confirm(`Give ${rupees(o.total_paisa)} back?`) && send(`/shop/orders/${o.id}/refund`, { reason: "Customer reported a problem" })}>Refund</button>
                </div>
              )}
            </div>
          )}
          {(o.pay_state === "refund_required" || o.pay_state === "refund_pending") && (
            <div className="note bad">
              Refund due: {rupees(o.total_paisa)}
              {money && o.refund_id && (
                <div className="row">
                  <button disabled={action.busy} onClick={() => { const how = prompt("How did you return the money?", "Cash at counter"); if (how) void send(`/shop/refunds/${o.refund_id}/complete`, { reference: how }); }}>Mark as returned</button>
                </div>
              )}
            </div>
          )}
          {o.pay_state === "expired" && <span className="tag warn">Expired unpaid</span>}
        </section>
      ))}
      {adjusted && (
        <Adjust key={`${adjusted.id}-${adjusted.options.photoSize ?? adjusted.options.paper}`} jobId={adjusted.id} options={adjusted.options} busy={action.busy} onClose={() => setAdjusting("")}
          onSave={(layout) => action.run(async () => { await api(`/shop/jobs/${adjusted.id}/settings`, { body: { layout } }); await reload(); setAdjusting(""); })} />
      )}
    </>
  );
}

function Printers({ shop, reload: reloadShop }: { shop: any; reload: () => void }) {
  const branch = shop.id;
  const { data, error, reload } = useLoad<any>(`/shop/devices?branch=${branch}`, 8000);
  const [code, setCode] = useState("");
  const action = useAction();
  const send = (path: string, body: unknown) => action.run(async () => { await api(path, { body }); await reload(); reloadShop(); });
  const choose = (label: string, key: "bwPrinterId" | "colourPrinterId", printers: any[]) => (
    <label>{label}
      <select value={shop[key] ?? ""} disabled={action.busy} onChange={(e) => send("/shop/printing", { branchId: branch, [key]: e.target.value || null })}>
        <option value="">Any printer that can</option>
        {printers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>
  );
  return (
    <>
      <Problem text={error?.message ?? action.error} />
      {!!data?.printers.length && (
        <section className="card">
          <h2>Which printer prints what</h2>
          <div className="grid">
            {choose("Black & white prints", "bwPrinterId", data.printers)}
            {choose("Colour prints", "colourPrinterId", data.printers.filter((p: any) => p.capabilities.colour))}
          </div>
          <label className="check"><input type="checkbox" checked={shop.autoPrint} disabled={action.busy} onChange={(e) => send("/shop/printing", { branchId: branch, autoPrint: e.target.checked })} />Auto-print wallet and online payments</label>
          <p className="muted">Cash and transfers print as soon as you press &ldquo;Paid &amp; Print&rdquo;, from this screen or the phone app.</p>
        </section>
      )}
      {!!data?.printers.length && (
        <section className="card">
          <h2>Paper settings</h2>
          <p className="muted">PrintLey Shop sets paper type, quality and photo size on the printer for each job by itself, so these can stay &ldquo;Not offered&rdquo;. Use them to offer photo paper or high quality to customers, or to keep a separate printer for it. In Windows, add your printer a second time, name it for the paper (for example &ldquo;Epson Photo Paper&rdquo;), set its paper type, quality and tray under Printing preferences, then choose it here. Customers see only the choices you set.</p>
          <div className="grid">
            {([["photo_normal", "Photo paper"], ["photo_high", "Photo paper, high quality"], ["plain_high", "Plain paper, high quality"]] as const).map(([key, label]) => (
              <label key={key}>{label}
                <select value={shop.presets?.[key] ?? ""} disabled={action.busy} onChange={(e) => send("/shop/printing", { branchId: branch, presets: { [key]: e.target.value || null } })}>
                  <option value="">Not offered</option>
                  {data.printers.map((p: any) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
            ))}
          </div>
          <p className="muted">Set a price for it under Prices as well. Plain paper at normal quality uses the printers above.</p>
        </section>
      )}
      <section className="card">
        <h2 className="row"><Monitor size={20} aria-hidden /> Shop computer</h2>
        {data?.agents.map((a: any) => (
          <div className="row between" key={a.id}>
            <span>{a.name} <span className={`tag dot ${a.online ? "good" : "bad"}`}>{a.online ? "Online" : "Offline"}</span></span>
            <button className="danger" onClick={() => confirm(`Disconnect ${a.name}?`) && send(`/shop/agents/${a.id}/revoke`, {})}>Disconnect</button>
          </div>
        ))}
        {data && !data.agents.length && <p className="muted">No computer connected yet. Install the PrintLey agent on the shop PC, then get a code.</p>}
        {code ? (
          <div className="note">Type this on the shop computer within 10 minutes: <div className="code">{code}</div></div>
        ) : (
          <button className="ghost" onClick={() => action.run(async () => setCode((await api("/shop/pairing-code", { body: { branchId: branch } })).code))}>Connect a computer</button>
        )}
      </section>
      {data?.printers.map((p: any) => (
        <section className="card" key={p.id}>
          <div className="row between">
            <span className="row"><span className={`icon-chip ${p.health === "ready" ? "good" : "warn"}`}><PrinterCheck size={22} aria-hidden /></span><strong>{p.label}</strong></span>
            <span className={`tag dot ${p.health === "ready" ? "good" : p.health === "unknown" ? "warn" : "bad"}`}>{p.health.replace("_", " ")}</span>
          </div>
          <p className="muted">{p.capabilities.colour ? "Colour" : "Black & white"}{p.capabilities.duplex ? " · both sides" : ""} · {p.capabilities.paper?.join(", ") || "no standard paper sizes reported"}</p>
          <div className="row between">
            <label className="check"><input type="checkbox" checked={p.enabled} onChange={(e) => send(`/shop/printers/${p.id}`, { enabled: e.target.checked })} />Use for customer prints</label>
            <button className="ghost" onClick={() => send(`/shop/printers/${p.id}`, { test: true })}>Print test page</button>
          </div>
        </section>
      ))}
    </>
  );
}

const combos = (papers: string[]): [string, boolean, boolean, string][] =>
  papers.flatMap((paper) => [false, true].flatMap((colour) => [false, true].map((duplex): [string, boolean, boolean, string] => [paper, colour, duplex, `${paper} · ${colour ? "Colour" : "B&W"} · ${duplex ? "double sided, per sheet (both sides)" : "single side, per page"}`])));

const PHOTO_COUNTS = [4, 8, 16, 25];

function Rates({ branch, rates, extra, reload }: { branch: string; rates: any[]; extra: any; reload: () => void }) {
  const key = (media: string, paper: string, colour: boolean, duplex: boolean) => `${media}|${paper}|${colour}|${duplex}`;
  const rs = (paisa: number | undefined) => (paisa === undefined ? "" : String(paisa / 100));
  // Every box on this page, by name; saved together.
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(rates.map((r) => [key(r.media, r.paper, r.colour, r.duplex), rs(r.per_page_paisa)])),
    "high.plain": rs(extra.high?.plain),
    "high.photo": rs(extra.high?.photo),
    ...Object.fromEntries(["bw", "bwBulk", "colour", "colourBulk"].map((k) => [`cnic.${k}`, rs(extra.cnic?.[k])])),
    ...Object.fromEntries(["plain", "photo"].flatMap((m) => PHOTO_COUNTS.map((n) => [`photos.${m}.${n}`, rs(extra.photos?.[m]?.[n])]))),
    ...Object.fromEntries(PHOTO_SIZES.map((s) => [`size.${s.id}`, rs(extra.photoSizes?.[s.id])])),
  }));
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const paisa = (name: string) => (values[name]?.trim() ? Math.round(Number(values[name]) * 100) : undefined);
  const save = () =>
    action.run(async () => {
      const list = Object.keys(values)
        .filter((k) => k.includes("|") && values[k].trim())
        .map((k) => {
          const [media, paper, colour, duplex] = k.split("|");
          return { media, paper, colour: colour === "true", duplex: duplex === "true", perPagePaisa: paisa(k) };
        });
      const sheet = (m: string) => Object.fromEntries(PHOTO_COUNTS.map((n) => [n, paisa(`photos.${m}.${n}`)]));
      await api("/shop/rates", {
        body: {
          branchId: branch,
          rates: list,
          extra: {
            high: { plain: paisa("high.plain"), photo: paisa("high.photo") },
            cnic: { bw: paisa("cnic.bw"), bwBulk: paisa("cnic.bwBulk"), colour: paisa("cnic.colour"), colourBulk: paisa("cnic.colourBulk") },
            photos: { plain: sheet("plain"), photo: sheet("photo") },
            photoSizes: Object.fromEntries(PHOTO_SIZES.map((s) => [s.id, paisa(`size.${s.id}`)])),
          },
        },
      });
      setSaved(true);
      reload();
    });
  const box = (name: string, label: string) => (
    <label key={name}>{label}
      <input type="number" min="0" step="0.5" inputMode="decimal" value={values[name] ?? ""} onChange={(e) => { setSaved(false); setValues({ ...values, [name]: e.target.value }); }} />
    </label>
  );
  return (
    <>
      <section className="card">
        <h2>Plain paper (Rs)</h2>
        <p className="muted">Single side is per page. Double sided is per sheet for both sides together: enter 10 and a sheet printed on both sides costs Rs 10. Leave a box empty if you don&apos;t offer it.</p>
        <div className="grid">{combos(["A4", "Legal", "A3"]).map(([paper, colour, duplex, label]) => box(key("plain", paper, colour, duplex), label))}</div>
      </section>
      <section className="card">
        <h2>Photo paper (Rs)</h2>
        <p className="muted">Customers are offered photo paper once a price is set here and a printer with a photo paper setting is online.</p>
        <div className="grid">{combos(["A4"]).map(([paper, colour, duplex, label]) => box(key("photo", paper, colour, duplex), label))}</div>
      </section>
      <section className="card">
        <h2>Photo paper by size, per print (Rs)</h2>
        <p className="muted">Used when you choose a photo size at the counter. Empty means the photo paper page price above.</p>
        <div className="grid">{PHOTO_SIZES.map((s) => box(`size.${s.id}`, s.label))}</div>
      </section>
      <section className="card">
        <h2>High quality, extra per page (Rs)</h2>
        <p className="muted">Added to the page price. Enter 0 to offer it at no extra cost.</p>
        <div className="grid">{box("high.plain", "Plain paper")}{box("high.photo", "Photo paper")}</div>
      </section>
      <section className="card">
        <h2>CNIC copies, per copy (Rs)</h2>
        <p className="muted">One copy is the front and back of one card. The second price applies when a customer orders more than 2 copies. Empty means the ordinary page price.</p>
        <div className="grid">
          {box("cnic.bw", "B&W · 1 or 2 copies")}
          {box("cnic.bwBulk", "B&W · more than 2, each")}
          {box("cnic.colour", "Colour · 1 or 2 copies")}
          {box("cnic.colourBulk", "Colour · more than 2, each")}
        </div>
      </section>
      <section className="card">
        <h2>Passport photos, per sheet (Rs)</h2>
        <p className="muted">The price of one whole sheet. Empty means the ordinary page price.</p>
        <div className="grid">{PHOTO_COUNTS.map((n) => box(`photos.photo.${n}`, `${n} photos · photo paper`))}{PHOTO_COUNTS.map((n) => box(`photos.plain.${n}`, `${n} photos · plain paper`))}</div>
      </section>
      <Problem text={action.error} />
      <button disabled={action.busy} onClick={save}>{saved ? "Saved" : "Save prices"}</button>
    </>
  );
}

/** Prints done over the shop's own Wi-Fi while the internet was away. Only the record is here: no file and no file name. */
function OfflinePrints({ branch, role }: { branch: string; role: string }) {
  const { data } = useLoad<{ jobs: any[]; last30: { printed: number; cashPaisa: number } }>(`/shop/offline-jobs?branch=${branch}`, 60000);
  if (!data?.jobs.length) return null;
  const NAMES: Record<string, string> = { printed: "Printed", sent: "Sent to printer", cancelled: "Cancelled", rejected: "Rejected", needs_attention: "Needs attention", awaiting_approval: "Waiting", queued: "Queued", on_hold_payment: "Waiting for payment", submitting: "Sending" };
  const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <section className="card">
      <h2>Printed without the internet</h2>
      <p className="muted">Phones that sent a file over the shop's Wi-Fi. Last 30 days: {data.last30.printed} {data.last30.printed === 1 ? "print" : "prints"}{role !== "counter" && data.last30.cashPaisa ? `, ${rupees(data.last30.cashPaisa)} cash recorded` : ""}.</p>
      {data.jobs.slice(0, 10).map((j) => (
        <div className="row" key={j.id}>
          <span className={`tag ${j.state === "printed" || j.state === "sent" ? "good" : "warn"}`}>{NAMES[j.state] ?? j.state}</span>
          <span>{j.device || "A phone"} · {j.copies} {j.copies === 1 ? "copy" : "copies"}{j.colour ? ", colour" : ""}</span>
          <span className="muted">{when(j.happened_at)}{role !== "counter" && Number(j.cash_paisa) ? ` · ${rupees(Number(j.cash_paisa))}` : ""}</span>
        </div>
      ))}
    </section>
  );
}

function Standee({ name, slug }: { name: string; slug: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => setUrl(`${location.origin}/p/${slug}`), [slug]);
  if (!url) return null;
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const png = () => {
    const modules = qr.getModuleCount(), cell = 20, margin = 4 * cell;
    const canvas = document.createElement("canvas");
    const side = modules * cell + margin * 2;
    canvas.width = side;
    // Room under the QR for the shop code.
    canvas.height = side + 120;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = "#000";
    for (let r = 0; r < modules; r++) for (let c = 0; c < modules; c++) if (qr.isDark(r, c)) g.fillRect(margin + c * cell, margin + r * cell, cell, cell);
    g.textAlign = "center";
    g.font = "32px sans-serif";
    g.fillText("Shop code", side / 2, side);
    g.font = "bold 52px monospace";
    g.fillText(slug, side / 2, side + 70, side - cell * 2);
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `printley-qr-${slug}.png`;
    a.click();
  };
  return (
    <>
      <div className="standee">
        <div className="standee-top">
          <h1>Scan, Pay, Print</h1>
          <p lang="ur" dir="rtl">اپنے فون سے پرنٹ کرنے کے لیے اسکین کریں</p>
        </div>
        <div className="standee-body">
          <h2>{name}</h2>
          <div dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 6, margin: 12, scalable: true }) }} />
          <p className="shopcode">Shop code<strong>{slug}</strong></p>
          <p className="muted" style={{ wordBreak: "break-all" }}>{url}</p>
          <div className="brandline"><img src="/brand/mark.png" alt="" /><img src="/brand/wordmark.png" alt="PrintLey" style={{ height: 18 }} /></div>
        </div>
      </div>
      <div className="row" style={{ justifyContent: "center", marginTop: "1rem" }}>
        <button onClick={() => window.print()}><Printer size={18} aria-hidden />Print or save as PDF</button>
        <button className="ghost" onClick={png}><Download size={18} aria-hidden />Download PNG</button>
      </div>
    </>
  );
}

function Staff() {
  const { data, error, reload } = useLoad<any[]>("/shop/staff");
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "counter" });
  const action = useAction();
  return (
    <>
      <Problem text={error?.message ?? action.error} />
      <section className="card">
        {data?.filter((u) => u.active).map((u) => (
          <div className="row between" key={u.id}>
            <span>{u.name} · {u.email} <span className="tag">{u.role}</span></span>
            {u.role !== "owner" && <button className="danger" onClick={() => confirm(`Remove ${u.name}?`) && action.run(async () => { await api(`/shop/staff/${u.id}/remove`, { body: {} }); await reload(); })}>Remove</button>}
          </div>
        ))}
      </section>
      <form className="card" onSubmit={(e) => { e.preventDefault(); void action.run(async () => { await api("/shop/staff", { body: form }); setForm({ name: "", email: "", password: "", role: "counter" }); await reload(); }); }}>
        <h2>Add a staff login</h2>
        <label>Name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label>Email<input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
        <label>Password<input type="password" autoComplete="new-password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
        <label>Role
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="counter">Counter (queue and cash)</option>
            <option value="manager">Manager (also refunds, prices, printers)</option>
          </select>
        </label>
        <button disabled={action.busy}>Add</button>
      </form>
    </>
  );
}

const QR_NAMES: [string, string][] = [["jazzcash", "JazzCash"], ["easypaisa", "Easypaisa"], ["bank", "Bank"]];

function QrCodes({ branch, kinds, reload }: { branch: any; kinds: string[]; reload: () => void }) {
  const action = useAction();
  const [version, setVersion] = useState(0);
  const upload = (kind: string, file: Blob) =>
    action.run(async () => {
      await api(`/shop/qr/${kind}?branch=${branch.id}`, { raw: file });
      setVersion((v) => v + 1);
      reload();
    });
  return (
    <section className="card">
      <h2>Your payment QR codes</h2>
      <p className="muted">Customers who pay by transfer see these and can save them to their phone. You still check each payment before it prints.</p>
      <Problem text={action.error} />
      <div className="grid">
        {QR_NAMES.map(([kind, name]) => (
          <div key={kind} className="qr-slot">
            <strong>{name}</strong>
            {kinds.includes(kind) ? <img src={`/api/public/shops/${branch.slug}/qr/${kind}?v=${version}`} alt={`${name} QR code`} /> : <span className="muted">No QR yet</span>}
            <label>{kinds.includes(kind) ? "Replace picture" : "Upload picture"}
              <input type="file" accept="image/png,image/jpeg" disabled={action.busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(kind, f); e.target.value = ""; }} />
            </label>
            {kinds.includes(kind) && <button className="danger" disabled={action.busy} onClick={() => confirm(`Remove the ${name} QR?`) && upload(kind, new Blob([]))}>Remove</button>}
          </div>
        ))}
      </div>
    </section>
  );
}

function Settings({ data, role, reload }: { data: any; role: string; reload: () => void }) {
  const b = data.branch;
  const [open, setOpen] = useState(b.openingHours?.open ?? "");
  const [close, setClose] = useState(b.openingHours?.close ?? "");
  const [transfer, setTransfer] = useState(b.transferDetails);
  const action = useAction();
  const save = (patch: object) => action.run(async () => { await api("/shop/branch", { body: { branchId: b.id, ...patch } }); reload(); });
  return (
    <>
      <Problem text={action.error} />
      <section className="card">
        <label className="check"><input type="checkbox" checked={b.acceptCash} onChange={(e) => save({ acceptCash: e.target.checked })} />Accept cash at the counter</label>
        <label className="check"><input type="checkbox" checked={b.listed} onChange={(e) => save({ listed: e.target.checked })} />Show my shop in the app&apos;s &ldquo;Find shops&rdquo; list</label>
      </section>
      <section className="card">
        <h2>Opening hours</h2>
        <p className="muted">Leave both empty to be open all day.</p>
        <div className="grid">
          <label>Opens<input type="time" value={open} onChange={(e) => setOpen(e.target.value)} /></label>
          <label>Closes<input type="time" value={close} onChange={(e) => setClose(e.target.value)} /></label>
        </div>
        <button onClick={() => save({ openingHours: open && close ? { open, close } : null })}>Save hours</button>
      </section>
      {role === "owner" && <QrCodes branch={b} kinds={data.qr} reload={reload} />}
      {role === "owner" && (
        <section className="card">
          <h2>Bank or wallet transfer</h2>
          <p className="muted">Customers see this exactly as written. Leave empty to turn transfers off. You check each payment yourself before it prints.</p>
          <label>Account details<textarea rows={3} value={transfer} onChange={(e) => setTransfer(e.target.value)} placeholder="Bank, account title and number" /></label>
          <button onClick={() => save({ transferDetails: transfer })}>Save</button>
        </section>
      )}
    </>
  );
}

export default function Portal() {
  const me = useLoad<any>("/auth/me");
  const [branch, setBranch] = useState("");
  const overview = useLoad<any>(me.data?.tenantId ? `/shop/overview?branch=${branch}` : null, 10_000);
  const [tab, setTab] = useState<Tab>("overview");
  const action = useAction();
  // The Windows app can show WhatsApp Web beside this page and hands over the files saved from a chat.
  type WaBridge = { state: () => Promise<WaState>; toggle: (want?: boolean) => Promise<WaState>; files: () => Promise<WaFile[]>; read: (id: string) => Promise<{ name: string; bytes: Uint8Array; printedAt: number | null }>; printed: (id: string, again?: boolean) => Promise<{ already: boolean; at: number }>; remove: (id: string) => Promise<void>; onState: (cb: (s: WaState) => void) => void; onFile: (cb: (f: WaFile) => void) => void };
  type WaState = { open: boolean; width: number; files: number };
  type WaFile = { id: string; name: string; size: number; at: number; printedAt: number | null };
  const [bridge, setBridge] = useState<WaBridge | null>(null);
  const [wa, setWa] = useState<WaState>({ open: false, width: 0, files: 0 });
  const [waFiles, setWaFiles] = useState<WaFile[]>([]);
  const [viewer, setViewer] = useState<null | { id: string; name: string; mode: "office" | "studio" | "passport" | "choose"; opens: string; file?: { name: string; type: string; bytes: Uint8Array }; note?: string; printed?: boolean; local?: boolean }>(null);
  const [waError, setWaError] = useState("");
  const lan = useLan();
  // The menu folds to icons by itself on a narrow window (a 1366 x 768 screen at 125% is about 1090 wide); the person's own choice wins.
  const [fold, setFold] = useState<"" | "open" | "folded">("");
  const [narrow, setNarrow] = useState(false);
  const pickFile = useRef<HTMLInputElement>(null);
  const pickPhoto = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try { const v = localStorage.getItem("printley-menu"); if (v === "open" || v === "folded") setFold(v); } catch { /* private window */ }
    const q = window.matchMedia("(max-width: 1100px)");
    const on = () => setNarrow(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  const folded = fold ? fold === "folded" : narrow;
  const toggleMenu = () => { const next = folded ? "open" : "folded"; setFold(next); try { localStorage.setItem("printley-menu", next); } catch { /* private window */ } };

  useEffect(() => {
    const b = (window as unknown as { printleyShop?: { whatsapp?: WaBridge } }).printleyShop?.whatsapp;
    if (!b) return;
    setBridge(b);
    void b.state().then(setWa);
    void b.files().then(setWaFiles);
    b.onState(setWa);
    b.onFile((f) => setWaFiles((list) => [f, ...list.filter((x) => x.id !== f.id)]));
  }, []);
  // The panel sits over the right edge of the window, so the page makes room for it.
  useEffect(() => {
    document.body.style.paddingInlineEnd = wa.width ? `${wa.width}px` : "";
    return () => { document.body.style.paddingInlineEnd = ""; };
  }, [wa.width]);

  /** A file from WhatsApp or from this computer: what it really is decides which Mavin app opens it. */
  const route = (id: string, name: string, bytes: Uint8Array, printed: boolean, local = false) => {
    const kind = realKind(bytes, name);
    const opens = OPENS[kind];
    const file = { name, type: MIME[kind], bytes };
    if (opens === "download") { setViewer({ id, name, mode: "choose", opens, file, note: "This kind of file can't be opened here.", printed, local }); return; }
    setViewer({ id, name, mode: opens === "photo" ? "choose" : "office", opens, file, printed, local });
  };
  const openFile = async (f: WaFile) => {
    if (!bridge) return;
    setWaError("");
    try {
      const { name, bytes } = await bridge.read(f.id);
      route(f.id, name, bytes, !!f.printedAt);
    } catch (e) {
      setWaError((e as Error).message);
    }
  };
  /** "Open File" and "Passport Photos": a file from this computer. */
  const openLocal = async (list: FileList | null, as: "route" | "passport") => {
    const f = list?.[0];
    if (!f) return;
    setWaError("");
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      setTab("overview");
      if (as === "passport") {
        const kind = realKind(bytes, f.name);
        if (OPENS[kind] !== "photo") { setWaError("Passport photos need a picture (JPG or PNG)."); return; }
        setViewer({ id: "local", name: f.name, mode: "passport", opens: "photo", file: { name: f.name, type: MIME[kind], bytes }, local: true });
      } else route("local", f.name, bytes, false, true);
    } catch (e) {
      setWaError((e as Error).message);
    }
  };
  // A page inside the shop window (Photo prints) can send the person to another tab.
  useEffect(() => {
    const go = (e: Event) => { const t = (e as CustomEvent<string>).detail; if (t === "tools" || t === "overview" || t === "studio") setTab(t); };
    window.addEventListener("printley:goto", go);
    return () => window.removeEventListener("printley:goto", go);
  }, []);
  // A file finished in the Tools window arrives here and opens in the right Mavin app.
  useEffect(() => {
    const app = (window as unknown as { printleyShop?: { onOpenFile?: (cb: (f: { name: string; bytes: Uint8Array }) => void) => void } }).printleyShop;
    app?.onOpenFile?.((f) => { setTab("overview"); route("local", f.name, new Uint8Array(f.bytes), false, true); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const markPrinted = async (id: string) => {
    if (!bridge || id === "local") return;
    try {
      let r = await bridge.printed(id);
      if (r.already && confirm(`This file was already printed at ${new Date(r.at).toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}. Mark it printed again?`)) r = await bridge.printed(id, true);
      setWaFiles(await bridge.files());
    } catch (e) {
      setWaError((e as Error).message);
    }
  };
  const removeFile = async (id: string) => {
    if (!bridge) return;
    await bridge.remove(id);
    setWaFiles((l) => l.filter((x) => x.id !== id));
    setViewer((v) => (v?.id === id ? null : v));
  };
  const saveFile = (file: { name: string; type: string; bytes: Uint8Array }) => {
    const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.type }));
    const a = document.createElement("a");
    a.href = url; a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  // A Mavin editor inside the viewer asks for its file; only the frame we opened gets it.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { printley?: string; id?: string } | null;
      if (d?.printley !== "wa-get" || !viewer?.file || d.id !== viewer.id || e.origin !== location.origin) return;
      (e.source as Window | null)?.postMessage({ printley: "wa-file", id: viewer.id, name: viewer.file.name, type: viewer.file.type, bytes: viewer.file.bytes }, location.origin);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [viewer]);

  useEffect(() => {
    if (me.error?.status === 401) location.href = "/login";
  }, [me.error]);

  const d = overview.data;
  const role = me.data?.role ?? "";
  const signOut = async () => {
    await api("/auth/logout", { body: {} });
    location.href = "/login";
  };
  const sum = (filter: (kind: string) => boolean) => (d?.money ?? []).filter((m: any) => filter(m.kind)).reduce((n: number, m: any) => n + Number(m.paisa), 0);

  const sections = TABS.filter((t) => t[2].includes(role)).map(([id, label, , Icon]) => ({ id, label, Icon, badge: id === "queue" ? (d?.jobs.waiting ?? 0) + (d?.jobs.attention ?? 0) : undefined }));
  const app = typeof window === "undefined" ? undefined : (window as any).printleyShop;
  const toggleWa = () => bridge && void bridge.toggle().then(setWa);
  const pause = () => action.run(async () => { await api("/shop/branch", { body: { branchId: d.branch.id, paused: !d.branch.paused } }); await overview.reload(); });
  const go = (t: string) => { setViewer(null); setTab(t as Tab); };

  return (
    <>
      <input ref={pickFile} type="file" hidden accept=".pdf,.docx,.xlsx,.pptx,.jpg,.jpeg,.png,application/pdf,image/*" onChange={(e) => { void openLocal(e.target.files, "route"); e.target.value = ""; }} />
      <input ref={pickPhoto} type="file" hidden accept="image/png,image/jpeg" onChange={(e) => { void openLocal(e.target.files, "passport"); e.target.value = ""; }} />
      {!d ? (
        <>
          <Header right={<><span className="muted hide-sm">{me.data?.name}</span><button className="ghost" onClick={signOut}><LogOut size={18} aria-hidden />Sign out</button></>} />
          <main className="wrap wide">
            <Problem text={overview.error?.message ?? action.error} />
            <div aria-busy="true"><div className="skeleton" /><div className="skeleton" /></div>
          </main>
        </>
      ) : (
        <div className="ws">
          <TopBar
            premium={d.crown} name={d.branch.name} open={d.kiosk.open} paused={!!d.branch.paused} canPause={role !== "counter"} printer={lan.state?.printer ?? ""} lan={lan.state}
            waBridge={!!bridge} waOpen={wa.open} waCount={waFiles.length} onWa={toggleWa}
            branches={d.branches} branchId={d.branch.id} onBranch={setBranch} onPause={pause} user={me.data?.name} onSignOut={signOut}
          />
          <div className="ws-body">
            <SideNav items={sections} active={tab} onPick={go} collapsed={folded} onToggle={toggleMenu} />
            <main className="ws-main" id="main">
            <Problem text={overview.error?.message ?? action.error} />
            <Problem text={waError} />
        {(d.campaign || d.crown) && (
          <section className={`card campaign ${d.crown ? "gold" : ""}`} aria-label="Premium campaign">
            <h2 style={{ marginTop: 0 }}>{d.crown ? "Premium shop" : d.campaign?.name}</h2>
            {d.campaign && (
              <>
                <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={d.campaign.next ?? d.campaign.done} aria-valuenow={d.campaign.done}><i style={{ width: `${d.campaign.next ? Math.min(100, (d.campaign.done / d.campaign.next) * 100) : 100}%` }} /></div>
                <p style={{ margin: ".4rem 0 0" }}>{d.campaign.line}</p>
              </>
            )}
            <p className="muted" style={{ margin: ".3rem 0 0" }}>Your shop code: <b>{d.shopCode}</b>. Give it to customers to type as the invite code when they create their PrintLey account.</p>
          </section>
        )}
            {bridge && !viewer && (waFiles.length > 0 || wa.open) && (
              <section className="card wa-files" aria-label="Files saved from WhatsApp">
                <h2><MessageCircle size={18} aria-hidden /> From WhatsApp</h2>
                {waFiles.length === 0
                  ? <p className="muted">In a chat, open a customer's file and press its download arrow. It appears here, ready to open in Mavin PDF, Docs, Sheets, Passport photos or Print a file. Files are removed after two days.</p>
                  : <ul>{waFiles.map((f) => (
                      <li key={f.id}>
                        <button className="ghost" onClick={() => void openFile(f)}><FileInput size={18} aria-hidden /> <span dir="auto">{f.name}</span></button>
                        <small className="muted">{Math.max(1, Math.round(f.size / 1024))} KB · {new Date(f.at).toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}</small>
                        {f.printedAt && <span className="tag good">Printed</span>}
                        <button className="ghost icon" onClick={() => void removeFile(f.id)} aria-label={`Remove ${f.name}`}><X size={16} aria-hidden /></button>
                      </li>))}</ul>}
              </section>
            )}
            {viewer && (
              <section className="card wa-viewer" aria-label={viewer.local ? "Your file" : "WhatsApp file"}>
                <div className="row between">
                  <div><strong dir="auto">{viewer.name}</strong> <span className="muted">{viewer.local ? "from this computer" : "from WhatsApp"}</span></div>
                  <div className="row">
                    {!viewer.local && viewer.printed && <span className="tag warn">Already printed</span>}
                    {!viewer.local && <button className="ghost" onClick={() => markPrinted(viewer.id)}>Mark as printed</button>}
                    {viewer.file && <button className="ghost" onClick={() => saveFile(viewer.file!)}><Download size={18} aria-hidden /> Save a copy</button>}
                    <button className="ghost" onClick={() => setViewer(null)}><X size={18} aria-hidden /> Close</button>
                  </div>
                </div>
                {viewer.mode === "office" && (() => {
                  const app = viewer.opens === "pdf" ? "pdf" : viewer.opens;
                  if (!(d.tenant.office_apps ?? []).includes(app)) return viewer.opens === "pdf"
                    ? <><p className="muted">Mavin PDF isn't switched on for your shop, so the file opens in Print a file.</p><Studio file={viewer.file} onPrinted={() => void markPrinted(viewer.id)} /></>
                    : <p className="note warn">Mavin {app === "docs" ? "Docs" : "Sheets"} isn't switched on for your shop. Download the file, or ask PrintLey support to switch it on.</p>;
                  return <iframe className="wa-frame" title="Customer's file" src={`/office/${app}?wa=${viewer.id}`} />;
                })()}
                {viewer.mode === "choose" && viewer.file && viewer.opens === "photo" && (
                  <div className="wa-choose">
                    <p>This is a picture. What would you like to do with it?</p>
                    <div className="row">
                      <button onClick={() => setViewer({ ...viewer, mode: "studio" })}><FilePen size={18} aria-hidden /> Print a file</button>
                      <button onClick={() => setViewer({ ...viewer, mode: "passport" })}><Image size={18} aria-hidden /> Passport photos</button>
                    </div>
                  </div>
                )}
                {viewer.mode === "choose" && viewer.opens === "download" && <p className="note warn">{viewer.note} Use "Save a copy" to keep it and open it in another program.</p>}
                {viewer.mode === "studio" && !d.tenant.tools_off.includes("studio") && <Studio file={viewer.file} onPrinted={() => void markPrinted(viewer.id)} />}
                {viewer.mode === "studio" && d.tenant.tools_off.includes("studio") && <p className="note warn">Print a file is switched off for your shop.</p>}
                {viewer.mode === "passport" && viewer.file && <Passport file={new File([viewer.file.bytes as BlobPart], viewer.file.name, { type: viewer.file.type })} onClose={() => setViewer({ ...viewer, mode: "choose" })} onPrinted={() => void markPrinted(viewer.id)} />}
              </section>
            )}
            {!viewer && <>
            {tab === "overview" && (
              <>
                {d.kiosk.checks.some((c: any) => !c.ok) && (
                  <section className="card">
                    <h2>Before customers can print</h2>
                    {d.kiosk.checks.map((c: any) => (
                      <div className="row" key={c.key}><span className={`tag ${c.ok ? "good" : "warn"}`}>{c.ok ? "Done" : "To do"}</span>{c.label}</div>
                    ))}
                    {d.tenant.approval_note && <div className="note warn">{d.tenant.approval_note}</div>}
                  </section>
                )}
                <QuickActions
                  onOpenFile={() => pickFile.current?.click()} onPassport={() => pickPhoto.current?.click()}
                  onReceive={() => void lan.bridge?.pairing()} canReceive={!!lan.bridge}
                  onScan={() => void app?.openTool("scan")} canScan={!!app?.openTool && !d.tenant.tools_off.includes("scan")}
                />
                <LiveQueue key={d.branch.id} branch={d.branch.id} role={role} lan={lan.state} bridge={lan.bridge} refreshLan={() => void lan.refresh()} onOpenQueue={() => go("queue")} />
                <OfflinePrints key={`off-${d.branch.id}`} branch={d.branch.id} role={role} />
                <div className="grid">
                  {d.money && (
                    <div className="card stat">
                      <span className="icon-chip solid"><Banknote size={22} aria-hidden /></span>
                      <div>
                        <div className="muted">Money today</div>
                        <div className="big">{rupees(sum(() => true))}</div>
                        <div className="muted">Cash {rupees(sum((k) => k === "sale_cash"))} · Transfer {rupees(sum((k) => k === "sale_transfer"))} · Online {rupees(sum((k) => k === "sale_online"))} · Wallet {rupees(sum((k) => k === "sale_wallet"))} · Refunds {rupees(sum((k) => k === "refund"))}</div>
                      </div>
                    </div>
                  )}
                  {d.walletOwedPaisa > 0 && (
                    <div className="card stat"><span className="icon-chip"><Wallet size={22} aria-hidden /></span><div><div className="muted">PrintLey owes you</div><div className="big">{rupees(d.walletOwedPaisa)}</div><div className="muted">From wallet prints</div></div></div>
                  )}
                  <div className="card stat"><span className="icon-chip good"><CheckCircle2 size={22} aria-hidden /></span><div><div className="muted">Printed today</div><div className="big">{d.jobs.printed}</div><div className="muted">{d.jobs.pages} pages</div></div></div>
                  <div className="card stat"><span className="icon-chip"><ListOrdered size={22} aria-hidden /></span><div><div className="muted">Waiting to print</div><div className="big">{d.jobs.waiting}</div></div></div>
                  <div className="card stat"><span className={`icon-chip${d.jobs.attention ? " warn" : ""}`}><AlertTriangle size={22} aria-hidden /></span><div><div className="muted">Need you</div><div className="big">{d.jobs.attention}</div></div></div>
                </div>
                {d.invoices.length > 0 && (
                  <section className="card scroll" style={{ marginTop: ".8rem" }}>
                    <h2>{d.tenant.plan} plan invoices</h2>
                    <table><tbody>
                      {d.invoices.map((i: any) => (
                        <tr key={i.number}><td>{i.number}</td><td>{rupees(i.amount_paisa)}</td><td><span className={`tag ${i.status === "paid" ? "good" : "warn"}`}>{i.status}</span></td></tr>
                      ))}
                    </tbody></table>
                  </section>
                )}
              </>
            )}
            {tab === "studio" && !d.tenant.tools_off.includes("studio") && <Studio />}
            {tab === "studio" && d.tenant.tools_off.includes("studio") && <section className="card"><h2>Print a file</h2><p className="muted">PrintLey has switched this off for your shop. Contact PrintLey support to turn it on.</p></section>}
            {tab === "tools" && <ToolTiles off={d.tenant.tools_off} offices={d.tenant.office_apps ?? []} onPassport={() => pickPhoto.current?.click()} />}
            {tab === "queue" && <Queue branch={d.branch.id} role={role} presets={d.branch.presets} printing={d.branch.printing} />}
            {tab === "printers" && <Printers key={d.branch.id} shop={d.branch} reload={overview.reload} />}
            {tab === "rates" && <Rates key={d.branch.id} branch={d.branch.id} rates={d.rates} extra={d.extraPrices ?? {}} reload={overview.reload} />}
            {tab === "qr" && <Standee name={d.branch.name} slug={d.branch.slug} />}
            {tab === "staff" && <Staff />}
            {tab === "settings" && <Settings key={d.branch.id} data={d} role={role} reload={overview.reload} />}
            </>}
            </main>
          </div>
        </div>
      )}
    </>
  );
}
