"use client";

import { useEffect, useRef, useState } from "react";
import { Printer, Send } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { InvoicePrintLayout, type PrintData } from "@/components/print/InvoicePrintLayout";
import { DEFAULT_TEMPLATES, a4OnlyType, loadDefaultPaper, loadLogo, loadTemplate, type PrintTemplate } from "@/lib/printTemplates";
import { printDirect } from "@/lib/print";
import { isTauri } from "@/lib/platform";
import { loadCompanyProfile, printedBusinessName, type CompanyProfile } from "@/lib/companyProfile";
import { invoicesRepo } from "@/lib/repo/invoices";
import { loadFbrSettings } from "@/lib/fbr";
import { submitServiceInvoiceToFbr, type ServiceLine } from "@/lib/serviceFbr";
import { useCan } from "@/lib/actionPermissions";
import { useAuthStore } from "@/store/authStore";
import type { Invoice } from "@/lib/types2";
import QRCode from "react-qr-code";
import { LAB_VISIT_INVOICE_TYPE, ensureLabVisitToken, labVisitIdFor } from "@/lib/repo/lab";
import { labReportUrl, publicOrigin } from "@/lib/labReportView";
import { BranchPrintLine } from "@/components/branches/BranchSwitcher";
import { PrintFooterFrame } from "@/components/brand/PageFooterLine";
import { notify } from "@/lib/notify";
import { Skeleton } from "@/components/haseena/Skeleton";

/** A service bill (lab visit, banquet booking) printed with the business's
 * own invoice template and theme (General Settings > Print Templates), the
 * same A4 / A5 / thermal designs as the store's invoices, and sent to FBR. */
export function ServiceBillModal({ invoiceId, lines, title = "Bill", note = null, onClose, autoPrint = false }: {
  invoiceId: string;
  /** The bill's lines (tests, menu, extras...). */
  lines: ServiceLine[];
  title?: string;
  note?: string | null;
  onClose: () => void;
  autoPrint?: boolean;
}) {
  const [inv, setInv] = useState<Invoice | null>(null);
  const [template, setTemplate] = useState<PrintTemplate | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [fbrOn, setFbrOn] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const printed = useRef(false);
  const tenantName = useAuthStore((s) => s.currentTenant?.name ?? "");
  const canFbr = useCan("invoice.fbr_submit");
  // A lab visit's bill carries the QR code of its online report (undefined while loading).
  const [reportUrl, setReportUrl] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    void invoicesRepo.get(invoiceId).then((i) => {
      setInv(i);
      if (i?.invoice_type !== LAB_VISIT_INVOICE_TYPE) return setReportUrl(null);
      void labVisitIdFor({ invoiceId })
        .then((visitId) => (visitId ? ensureLabVisitToken(visitId) : null))
        .then((token) => setReportUrl(token ? labReportUrl(publicOrigin(), token) : null))
        .catch(() => setReportUrl(null));
    });
    if (!isTauri()) {
      setTemplate(structuredClone(DEFAULT_TEMPLATES.a4));
      return;
    }
    // Labs (and other diagnostic businesses) bill on A4 only.
    void (a4OnlyType(useAuthStore.getState().currentTenant?.businessType) ? loadTemplate("a4") : loadDefaultPaper().then(loadTemplate)).then(setTemplate);
    void loadLogo().then(setLogo);
    void loadFbrSettings().then((s) => setFbrOn(s.enabled)).catch(() => setFbrOn(false));
    void loadCompanyProfile().then(setCompany);
  }, [invoiceId]);

  async function print() {
    if (!template) return;
    try {
      await printDirect(template.paper, areaRef.current);
    } catch (e) {
      notify(`Could not print: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  useEffect(() => {
    if (!autoPrint || !inv || !template || reportUrl === undefined || printed.current) return;
    printed.current = true;
    requestAnimationFrame(() => void print());
  });

  async function sendToFbr() {
    setSending(true);
    setMessage(null);
    try {
      const r = await submitServiceInvoiceToFbr(invoiceId, lines);
      if (r.success && r.fbrInvoiceNo) {
        setInv((i) => (i ? { ...i, fbr_invoice_no: r.fbrInvoiceNo } : i));
        setMessage({ ok: true, text: `Sent to FBR: ${r.fbrInvoiceNo}` });
      } else {
        setMessage({ ok: false, text: r.error ?? "FBR did not accept the bill." });
      }
    } finally {
      setSending(false);
    }
  }

  const gross = lines.reduce((t, l) => t + l.qty * l.rate, 0);
  const data: PrintData | null = inv && {
    business: {
      name: company ? printedBusinessName(company, tenantName || "Business") : tenantName || "Business",
      address: company?.address || null,
      phone: company?.contact || null,
      ntn: company?.ntn || null,
      stn: company?.stn || null,
      pra: company?.pra || null,
      numbers: company?.numbers ?? [],
    },
    logo,
    title: template?.paper === "thermal" ? "RECEIPT" : title.toUpperCase(),
    number: `#${inv.invoice_no ?? "-"}`,
    returnOf: null,
    date: inv.date,
    payment: inv.balance > 0.009 ? (inv.paid > 0 ? "Part paid" : "Credit") : "Cash",
    invoiceType: null,
    salesman: null,
    customer: { name: inv.customer_name ?? "", phone: inv.customer_phone ?? null, ntn: inv.buyer_ntn_cnic ?? null, address: inv.buyer_address ?? null },
    items: lines.map((l, i) => ({
      id: String(i), name: l.name, hsCode: null, batch: null, qty: String(l.qty), bonus: null, price: l.rate, discountPct: 0, taxPct: 0, taxRs: 0, total: l.qty * l.rate,
    })),
    totals: { total: gross, discount: Number(inv.discount_rs) || 0, tax: 0, charges: Number(inv.charges) || 0, payable: inv.payable, paid: inv.paid, balance: inv.balance },
    note: [inv.description, note].filter(Boolean).join("\n") || null,
    fbrInvoiceNo: inv.fbr_invoice_no ?? null,
  };

  return (
    <Modal title={inv ? `${title} #${inv.invoice_no ?? ""}` : title} onClose={onClose} width="max-w-4xl">
      {!data || !template ? <Skeleton rows={4} className="px-4" /> : (
        <>
          <div className="max-h-[65vh] overflow-auto">
            <div ref={areaRef} className="print-area mx-auto w-fit bg-white p-3 print:p-0">
              <PrintFooterFrame thermal={template.paper === "thermal"}>
              <BranchPrintLine />
              <InvoicePrintLayout template={template} data={data} reserveBottomMm={template.paper === "thermal" ? 0 : 12} />
              {reportUrl && (
                <div className="mx-auto mt-3 flex w-fit items-center gap-3 border-t border-dashed border-neutral-400 pt-3 text-neutral-800">
                  <QRCode value={reportUrl} size={template.paper === "thermal" ? 88 : 96} style={{ width: template.paper === "thermal" ? 88 : 96, height: template.paper === "thermal" ? 88 : 96 }} viewBox="0 0 256 256" />
                  <p className="max-w-[46mm] text-[11px] leading-snug">
                    <b>Scan to get your report online.</b><br />Results appear once the pathologist has verified them.
                  </p>
                </div>
              )}
              </PrintFooterFrame>
            </div>
          </div>
          {message && <p className={`mt-2 whitespace-pre-line text-sm ${message.ok ? "text-emerald-700" : "text-rose-600"}`}>{message.text}</p>}
          <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-neutral-200 pt-3 print:hidden">
            {fbrOn && canFbr && !inv?.fbr_invoice_no && (
              <Button loading={sending} onClick={() => void sendToFbr()} disabled={sending}><Send size={14} />{sending ? "Sending…" : "Send to FBR"}</Button>
            )}
            <Button variant="primary" onClick={() => void print()}><Printer size={14} />Print</Button>
          </div>
        </>
      )}
    </Modal>
  );
}
