"use client";

import { useEffect, useState } from "react";
import { Download, MessageCircle, Share2, CheckCircle2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useCan } from "@/lib/actionPermissions";
import { SERVER_DB } from "@/lib/serverMode";
import { canShareFiles, fetchInvoicePdf, normalizePhone, saveBlob, whatsappInfo, type WhatsAppInfo } from "@/lib/invoiceShare";
import { desktopCall, useDesktopStatus } from "@/lib/desktopBridge";
import { invoicesRepo } from "@/lib/repo/invoices";
import { Skeleton } from "@/components/haseena/Skeleton";

/** Which sharing actions this login has (Super Admin switch + owner's staff setting). */
export function useInvoiceShare() {
  const pdf = useCan("invoice.pdf");
  const whatsapp = useCan("invoice.whatsapp");
  return { pdf: SERVER_DB && pdf, whatsapp: SERVER_DB && whatsapp };
}

/** "Download PDF" and "Send on WhatsApp", only when allowed. */
export function InvoiceShareButtons({ invoiceId, size = "md" }: { invoiceId: string; size?: "sm" | "md" }) {
  const { pdf, whatsapp } = useInvoiceShare();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waOpen, setWaOpen] = useState(false);
  if (!pdf && !whatsapp) return null;
  async function download() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { blob, fileName } = await fetchInvoicePdf(invoiceId, "download");
      saveBlob(blob, fileName);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const cls = size === "sm" ? "!px-3 text-xs" : "";
  return (
    <>
      {pdf && (
        <Button loading={busy} type="button" className={cls} disabled={busy} onClick={() => void download()} title="Download PDF">
          <Download size={15} /> {busy ? "Preparing…" : "PDF"}
        </Button>
      )}
      {whatsapp && (
        <Button type="button" className={`${cls} !text-[#128c4a]`} onClick={() => setWaOpen(true)} title="Send on WhatsApp">
          <MessageCircle size={15} /> WhatsApp
        </Button>
      )}
      {error && <span role="alert" className="text-xs text-rose-600">{error}</span>}
      {waOpen && <WhatsAppShareDialog invoiceId={invoiceId} onClose={() => setWaOpen(false)} />}
    </>
  );
}

/** Send on WhatsApp: the person checks the number and message, then shares the
 * PDF through the phone's share sheet (where supported) or opens WhatsApp with
 * the message (WhatsApp links cannot carry a file). Nothing is sent by the app. */
export function WhatsAppShareDialog({ invoiceId, onClose, deliveryChallan = false }: { invoiceId: string; onClose: () => void; deliveryChallan?: boolean }) {
  const { pdf } = useInvoiceShare();
  const documentName = deliveryChallan ? "delivery challan" : "invoice";
  const [info, setInfo] = useState<WhatsAppInfo | null>(null);
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "share" | "open" | "save">(null);
  const [fileShare, setFileShare] = useState(false);
  // The PDF is made when the dialog opens: the phone opens its share sheet only
  // straight from a tap, so nothing may be downloaded between the tap and the share.
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    const files = canShareFiles();
    setFileShare(files);
    whatsappInfo(invoiceId, undefined, deliveryChallan)
      .then((i) => { setInfo(i); setPhone(i.phone ?? ""); setMessage(i.message); })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    if (files) {
      fetchInvoicePdf(invoiceId, "share", deliveryChallan)
        .then(({ blob, fileName }) => setFile(new File([blob], fileName, { type: "application/pdf" })))
        .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    }
  }, [invoiceId, deliveryChallan]);

  async function sharePdf() {
    if (busy || !file) return;
    setError(null);
    setStatus(null);
    try {
      if (!navigator.canShare?.({ files: [file] })) throw new Error("This browser cannot share files. Use Save PDF and Open WhatsApp instead.");
      // Share first (still inside the tap), then log; nothing is awaited before it.
      const sharing = navigator.share({ files: [file], text: message });
      setBusy("share");
      void whatsappInfo(invoiceId, { channel: "share-sheet" }, deliveryChallan).catch(() => undefined);
      await sharing;
      setStatus("The share sheet closed. If you picked WhatsApp, check there that the message went to the right person.");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") setStatus("Sharing cancelled. Nothing was sent.");
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function openWhatsApp() {
    if (busy) return;
    const p = normalizePhone(phone);
    if (!p.ok) return setError(p.error);
    setBusy("open");
    setError(null);
    try {
      await whatsappInfo(invoiceId, { channel: "link" }, deliveryChallan);
      window.open(`https://wa.me/${p.intl}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
      setStatus(`WhatsApp opened for ${p.display} with the message. Press send there yourself${pdf || fileShare || deliveryChallan ? ` Attach the saved ${documentName} PDF to include it.` : ""}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function savePdf() {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      const { blob, fileName } = await fetchInvoicePdf(invoiceId, "share", deliveryChallan);
      saveBlob(blob, fileName);
      setStatus(`${fileName} saved to your downloads. Open WhatsApp, then attach it in the chat (📎 › Document).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const check = phone ? normalizePhone(phone) : null;
  return (
    <Modal title={`Send ${documentName} ${info?.invoiceNo != null ? `#${info.invoiceNo} ` : ""}on WhatsApp`} onClose={onClose} width="max-w-md">
      {!info && !error ? <Skeleton rows={4} /> : (
        <div className="flex flex-col gap-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-neutral-600">Customer&apos;s WhatsApp number</span>
            <input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="03xx xxxxxxx"
              className="rounded-lg border border-neutral-300 px-3 py-2" aria-describedby="wa-phone-help" />
            <span id="wa-phone-help" className={`text-xs ${check && !check.ok ? "text-rose-600" : "text-neutral-500"}`}>
              {check ? (check.ok ? `Will open ${check.display}` : check.error) : "Only for this message; the customer's saved number is not changed."}
            </span>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-neutral-600">Message</span>
            <textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} className="rounded-lg border border-neutral-300 px-3 py-2" />
          </label>
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-rose-700">{error}</p>}
          {status && <p role="status" className="flex gap-2 rounded-lg bg-sky-50 px-3 py-2 text-sky-900"><CheckCircle2 size={16} className="mt-0.5 shrink-0" />{status}</p>}
          <div className="flex flex-col gap-2">
            {fileShare && (
              <Button type="button" variant="primary" disabled={!!busy || !info || !file} onClick={() => void sharePdf()}>
                <Share2 size={15} /> {!file ? "Preparing PDF…" : busy === "share" ? "Sharing…" : `Share ${documentName} PDF…`}
              </Button>
            )}
            <Button type="button" variant={fileShare ? "secondary" : "primary"} disabled={!!busy || !info} onClick={() => void openWhatsApp()}>
              <MessageCircle size={15} /> {busy === "open" ? "Opening…" : "Open WhatsApp message"}
            </Button>
            {!fileShare && (
              <Button type="button" disabled={!!busy || !info} onClick={() => void savePdf()}>
                <Download size={15} /> {busy === "save" ? "Preparing PDF…" : "Save PDF to attach"}
              </Button>
            )}
          </div>
          <p className="text-xs text-neutral-500">
            {fileShare
              ? `Share ${documentName} PDF opens your phone's share sheet. Pick WhatsApp and the chat.`
              : "WhatsApp links carry text only. Save the PDF first, then attach it in the WhatsApp chat."}
          </p>
        </div>
      )}
    </Modal>
  );
}

/** After saving an invoice: a small notice with PDF / WhatsApp (only when allowed). */
export function InvoiceSavedNotice({ invoiceId, invoiceNo, onClose, offlineReceipt, offlineRef }: { invoiceId: string; invoiceNo: number | null; onClose: () => void; offlineReceipt?: string; offlineRef?: string }) {
  const { pdf, whatsapp } = useInvoiceShare();
  // Desktop app, offline sale: its number once MAVIN.pk has it. Checked again on every
  // status change (a sync); the sale's id is the invoice's id on the server too.
  const desktop = useDesktopStatus();
  const [sentNo, setSentNo] = useState<number | null>(null);
  useEffect(() => {
    if (!offlineReceipt || sentNo != null) return;
    let live = true;
    invoicesRepo.get(invoiceId).then((inv) => { if (live && inv?.invoice_no != null) setSentNo(inv.invoice_no); }, () => undefined);
    return () => { live = false; };
  }, [offlineReceipt, invoiceId, sentNo, desktop?.lastSyncOk, desktop?.pending]);
  // Desktop app, offline: saved on this computer, not yet on MAVIN.pk (no invoice number, no FBR, no sharing yet).
  if (offlineReceipt) {
    return (
      <div role="status" className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-md flex-wrap items-center gap-2 rounded-2xl bg-white p-3 shadow-xl ring-1 ring-black/10 md:bottom-6 print:hidden">
        <CheckCircle2 size={18} className={sentNo != null ? "text-emerald-600" : "text-amber-600"} />
        {sentNo != null ? (
          <span className="mr-auto text-sm font-medium text-neutral-900">
            {offlineRef} sent · Invoice #{sentNo}
            <span className="block text-xs font-normal text-neutral-500">MAVIN.pk has received this sale.</span>
          </span>
        ) : (
          <span className="mr-auto text-sm font-medium text-neutral-900">
            {offlineRef} saved on this device · Pending sync
            <span className="block text-xs font-normal text-neutral-500">Invoice number and FBR status come when MAVIN.pk receives it.</span>
          </span>
        )}
        <button type="button" onClick={() => void desktopCall((b) => b.printText(offlineReceipt)).catch(() => undefined)} className="rounded-full bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white">Print receipt</button>
        <button type="button" aria-label="Close" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100"><X size={16} /></button>
      </div>
    );
  }
  if (!pdf && !whatsapp) return null;
  return (
    <div role="status" className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-md flex-wrap items-center gap-2 rounded-2xl bg-white p-3 shadow-xl ring-1 ring-black/10 md:bottom-6 print:hidden">
      <CheckCircle2 size={18} className="text-emerald-600" />
      <span className="mr-auto text-sm font-medium text-neutral-900">Invoice {invoiceNo != null ? `#${invoiceNo} ` : ""}saved</span>
      <InvoiceShareButtons invoiceId={invoiceId} size="sm" />
      <button type="button" aria-label="Close" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100"><X size={16} /></button>
    </div>
  );
}
