"use client";

import { useEffect, useRef, useState } from "react";
import { Stamp } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { listItemsForInvoice, invoicesRepo, type InvoiceItemWithProduct } from "@/lib/repo/invoices";
import { useAuthStore } from "@/store/authStore";
import { businessType } from "@/config/businessTypes";
import { isTauri } from "@/lib/platform";
import { tenantsRepo } from "@/lib/repo/tenants";
import { loadFbrSettings, type FbrSettings } from "@/lib/fbr";
import { submitInvoiceToFbrById } from "@/lib/fbrSubmit";
import { can, useCan, NO_PERMISSION_MESSAGE } from "@/lib/actionPermissions";
import type { Invoice, Tenant } from "@/lib/types2";
import { InvoicePrintLayout, type PrintData } from "@/components/print/InvoicePrintLayout";
import {
  DEFAULT_TEMPLATES,
  PAPERS,
  blockText,
  loadDefaultPaper,
  loadLogo,
  loadTemplate,
  type PrintTemplate,
} from "@/lib/printTemplates";
import { printDirect } from "@/lib/print";
import { measurementsRepo, measurementSummary } from "@/lib/cloth";
import { fillWarranty, loadCompanyProfile, printedBusinessName, type CompanyProfile } from "@/lib/companyProfile";
import { BranchPrintLine } from "@/components/branches/BranchSwitcher";
import { PrintFooterFrame } from "@/components/brand/PageFooterLine";
import { InvoiceShareButtons, useInvoiceShare, WhatsAppShareDialog } from "./InvoiceShare";
import { invoiceLabel } from "@/lib/invoiceLabel";
import { invoicePrintItems } from "@/lib/invoicePrintItems";
import { invoiceAuthority, praPrint, praRecord, type PraRecord } from "@/lib/praClient";
import { isPraInvoice } from "@/lib/pra/services";
import { notify } from "@/lib/notify";
import { localDate } from "@/lib/localDate";
import { Skeleton } from "@/components/haseena/Skeleton";
import { loadInvoiceStamp, newInvoiceStamp, type InvoiceStamp } from "@/lib/invoiceStamp";

interface InvoiceViewRow {
  invoice: Invoice;
  customerName: string;
  salesmanName: string | null;
}

/** Invoice detail + print, using the default print template from Settings.
 * Only `.print-area` is visible in print CSS (globals.css). With `autoPrint`
 * nothing is shown: the invoice goes straight to the printer, then closes. */
/** Contractor invoices: a Medicine invoice always prints its batch column, a
 * General one never does. A PRA Invoice bills services: its PCT code always
 * prints, and services have no batch or bonus. */
function contractorTemplate(template: PrintTemplate, invoiceType: string | null | undefined): PrintTemplate {
  if (isPraInvoice(invoiceType)) return { ...template, columns: { ...template.columns, batch: false, bonus: false, hsCode: true } };
  if (invoiceType !== "medicine" && invoiceType !== "general") return template;
  return { ...template, columns: { ...template.columns, batch: invoiceType === "medicine" } };
}

export function InvoiceViewModal({
  row,
  onClose,
  autoPrint = false,
  deliveryChallan = false,
}: {
  row: InvoiceViewRow;
  onClose: () => void;
  autoPrint?: boolean;
  deliveryChallan?: boolean;
}) {
  const [challanDate, setChallanDate] = useState(row.invoice.delivery_challan_date ?? "");
  const [dateDraft, setDateDraft] = useState(row.invoice.delivery_challan_date ?? localDate());
  const [editingDate, setEditingDate] = useState(deliveryChallan && !row.invoice.delivery_challan_date);
  const [savingDate, setSavingDate] = useState(false);
  const [dateError, setDateError] = useState<string | null>(null);
  const [waOpen, setWaOpen] = useState(false);
  const canEdit = useCan("invoice.edit");
  const share = useInvoiceShare();
  const [items, setItems] = useState<InvoiceItemWithProduct[]>([]);
  const [originalInvoiceNo, setOriginalInvoiceNo] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [tenantInfo, setTenantInfo] = useState<Tenant | null>(null);
  const [template, setTemplate] = useState<PrintTemplate | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [sellerNtn, setSellerNtn] = useState<string | null>(null);
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile | null>(null);
  const [fbrSettings, setFbrSettings] = useState<FbrSettings | null>(null);
  const [fbrInvoiceNo, setFbrInvoiceNo] = useState<string | null>(row.invoice.fbr_invoice_no ?? null);
  const [fbrSubmitting, setFbrSubmitting] = useState(false);
  // Cloth store: the customer's custom size printed on the bill.
  const [customSize, setCustomSize] = useState<string | null>(null);
  useEffect(() => {
    const id = row.invoice.measurement_id;
    if (!id) return;
    void measurementsRepo.get(id).then((m) => setCustomSize(m ? `Custom size (${m.garment}, ${m.customer_name}): ${measurementSummary(m)}` : null)).catch(() => setCustomSize(null));
  }, [row.invoice.measurement_id]);
  const [fbrError, setFbrError] = useState<string | null>(null);
  // PRA eIMS: this invoice's record with PRA (fiscal number printed only once accepted).
  const [praRec, setPraRec] = useState<PraRecord | null>(null);
  useEffect(() => {
    let live = true;
    if (deliveryChallan) return;
    void praRecord("invoice", row.invoice.id).then((r) => { if (live) setPraRec(r); });
    return () => { live = false; };
  }, [row.invoice.id, deliveryChallan]);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const [stamp, setStamp] = useState<InvoiceStamp | null>(null);
  const [hideFbrBanner, setHideFbrBanner] = useState(false);
  const [loadingStamp, setLoadingStamp] = useState(false);
  const areaRef = useRef<HTMLDivElement>(null);
  const autoPrinted = useRef(false);
  const sessionTenant = useAuthStore((s) => s.currentTenant);

  useEffect(() => {
    const tauri = isTauri();
    void Promise.all([
      listItemsForInvoice(row.invoice.id).then(setItems),
      row.invoice.original_invoice_id
        ? invoicesRepo.get(row.invoice.original_invoice_id).then((orig) => setOriginalInvoiceNo(orig?.invoice_no ?? null))
        : null,
      tauri && sessionTenant?.id ? tenantsRepo.get(sessionTenant.id).then(setTenantInfo) : null,
      tauri
        ? loadFbrSettings().then((s) => {
            if (s.enabled) setFbrSettings(s);
            setSellerNtn(s.sellerNtn || null);
          })
        : null,
      tauri ? loadDefaultPaper().then(loadTemplate).then(setTemplate) : setTemplate(structuredClone(DEFAULT_TEMPLATES.a4)),
      tauri ? loadLogo().then(setLogo) : null,
      tauri ? loadCompanyProfile().then(setCompanyProfile) : null,
    ]).catch((e) => {
      setPrintError(e instanceof Error ? e.message : String(e));
      if (deliveryChallan) setTemplate(null);
    }).finally(() => setLoading(false));
  }, [row.invoice.id, row.invoice.original_invoice_id, sessionTenant?.id, deliveryChallan]);

  async function handlePrint() {
    if (!template) return;
    setPrinting(true);
    setPrintError(null);
    try {
      await printDirect(template.paper, areaRef.current);
    } catch (e) {
      setPrintError(e instanceof Error ? e.message : String(e));
    } finally {
      setPrinting(false);
    }
  }

  // Direct print from the list: print once everything has rendered, then close.
  useEffect(() => {
    if (!autoPrint || loading || !template || autoPrinted.current) return;
    autoPrinted.current = true;
    requestAnimationFrame(() => {
      void printDirect(template.paper, areaRef.current)
        .catch((e) => notify(e instanceof Error ? e.message : String(e)))
        .finally(onClose);
    });
  }, [autoPrint, loading, template, onClose]);

  const canFbr = useCan("invoice.fbr_submit");

  async function handleFbrSubmit() {
    if (!fbrSettings || items.length === 0) return;
    if (!can("invoice.fbr_submit")) return setFbrError(NO_PERMISSION_MESSAGE);
    setFbrSubmitting(true);
    setFbrError(null);
    const result = await submitInvoiceToFbrById(inv.id, fbrSettings);
    setFbrSubmitting(false);
    if (result.success && result.fbrInvoiceNo) {
      setFbrInvoiceNo(result.fbrInvoiceNo);
    } else {
      setFbrError(result.error ?? "Unknown error");
    }
  }

  const inv = row.invoice;

  async function saveChallanDate() {
    if (!can("invoice.edit") || savingDate) return;
    const date = printWithoutDate && !challanDate ? localDate() : dateDraft;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "0001-01-01" || date > localDate()) {
      setDateError("Choose today or an earlier date.");
      return;
    }
    setSavingDate(true);
    setDateError(null);
    try {
      const updated = await invoicesRepo.update(inv.id, { delivery_challan_date: date });
      if (!updated) throw new Error("Invoice not found.");
      setChallanDate(date);
      setEditingDate(false);
    } catch (e) {
      setDateError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingDate(false);
    }
  }

  const accountName = tenantInfo?.name ?? sessionTenant?.name ?? "Business";
  const noteBlock = template?.blocks.find((b) => b.id === "note");
  // Medicine invoices (contractor) carry the drug-sale warranty.
  const warranty = inv.invoice_type === "medicine" && noteBlock
    ? fillWarranty(blockText(noteBlock, "warrantyText"), {
        owner: tenantInfo?.owner_name || "",
        business: accountName,
        address: companyProfile?.address || tenantInfo?.address || "",
      })
    : null;
  const isContractor = businessType(sessionTenant?.businessType).id === "contractor";
  const printWithoutDate = isContractor && Boolean(inv.print_without_date);
  const isPra = isPraInvoice(inv.invoice_type);
  const isContractorGeneral = isContractor && (inv.invoice_type === "general" || isPra);

  async function toggleStamp() {
    if (stamp) {
      setStamp(null);
      return;
    }
    setLoadingStamp(true);
    setPrintError(null);
    try {
      const { name, address, phone } = printData.business;
      const saved = await loadInvoiceStamp(sessionTenant?.id);
      setStamp(saved ?? newInvoiceStamp(name || tenantInfo?.name || sessionTenant?.name || "Company", address ?? "", phone ?? ""));
    } catch (e) {
      setPrintError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingStamp(false);
    }
  }

  const printData: PrintData = {
    business: {
      name: companyProfile ? printedBusinessName(companyProfile, accountName) : accountName,
      address: companyProfile?.address || tenantInfo?.address || null,
      phone: companyProfile?.contact || tenantInfo?.phone || null,
      ntn: companyProfile?.ntn || sellerNtn,
      stn: companyProfile?.stn || null,
      pra: companyProfile?.pra || null,
      numbers: companyProfile?.numbers ?? [],
    },
    logo,
    deliveryChallan,
    printWithoutDate,
    stamp,
    hideFbrBanner,
    title: deliveryChallan ? "DELIVERY CHALLAN" : inv.is_return ? "RETURN" : template?.paper === "thermal" ? "RECEIPT" : "INVOICE",
    number: inv.invoice_no == null && inv.offline_ref ? inv.offline_ref : `#${inv.invoice_no ?? "-"}`,
    returnOf: inv.is_return && originalInvoiceNo ? `#${originalInvoiceNo}` : null,
    date: deliveryChallan ? challanDate : inv.date,
    payment: deliveryChallan ? "" : inv.inv_on === "credit" ? "Credit" : "Cash",
    invoiceType: deliveryChallan ? null : inv.invoice_type === "medicine" ? "Medicine" : inv.invoice_type === "general" ? "General" : isPra ? "PRA Invoice" : inv.invoice_type ?? null,
    salesman: deliveryChallan ? null : row.salesmanName,
    customer: {
      name: inv.customer_name || row.customerName,
      phone: inv.customer_phone ?? null,
      ntn: inv.buyer_ntn_cnic ?? null,
      address: inv.buyer_address ? `${inv.buyer_address}${inv.buyer_province ? `, ${inv.buyer_province}` : ""}` : null,
      doctor: inv.doctor_name ? `${inv.doctor_name}${inv.doctor_reg_no ? ` (PMDC ${inv.doctor_reg_no})` : ""}` : null,
    },
    // Lines sold in the secondary unit are shown in that unit.
    items: invoicePrintItems(items.map((item) => ({
        id: item.id,
        productId: item.product_id,
        name: deliveryChallan ? item.product_name || "Item" : item.product_name,
        hsCode: (isPra ? item.pct_code : item.hs_code) ?? null,
        batch: inv.invoice_type === "general" || isPra ? null : item.line_batch || item.batch_no || null,
        qty: item.qty,
        bonusQty: item.bonus_qty,
        packing: item.packing,
        secondaryUnitId: item.secondary_unit_id,
        secondaryUnitName: item.secondary_unit_name,
        salePrice: item.sale_price,
        discountPct: item.discount_pct,
        extraDiscountPct: item.extra_disc_pct,
        taxPct: item.tax_pct || 0,
        taxRs: item.tax_rs || 0,
        total: item.total,
      })), !deliveryChallan && isContractorGeneral),
    // Same arithmetic as the invoice form: payable = total - line discounts
    // - bill discount + sales tax + charges.
    totals: {
      total: inv.total,
      charges: inv.charges,
      discount: items.reduce((s, i) => s + (i.discount_rs || 0), 0) + (inv.discount_rs || 0),
      tax: items.reduce((s, i) => s + (i.tax_rs || 0), 0),
      payable: inv.payable,
      paid: inv.paid,
      balance: inv.balance,
    },
    note: [inv.description, customSize].filter(Boolean).join("\n") || null,
    warranty,
    fbrInvoiceNo,
    pra: praPrint(praRec, companyProfile?.pra || null),
    authority: !deliveryChallan && isContractor ? invoiceAuthority({ isPra, fbrInvoiceNo, fbrEnabled: Boolean(fbrSettings), pra: praRec }) : null,
  };

  const printArea =
    template && !loading && (!deliveryChallan || challanDate) ? (
      <div ref={areaRef} id="invoice-print-area" className="print-area mx-auto w-fit bg-white p-3 print:p-0">
        <PrintFooterFrame thermal={template.paper === "thermal"}>
        <BranchPrintLine />
        <InvoicePrintLayout template={contractorTemplate(template, inv.invoice_type)} data={printData} reserveBottomMm={template.paper === "thermal" ? 0 : 12} />
        </PrintFooterFrame>
      </div>
    ) : null;

  if (deliveryChallan) {
    return (
      <>
        <Modal title={`Delivery Challan · ${invoiceLabel(inv)}`} onClose={onClose} width="max-w-3xl">
          <div className="mb-3 flex flex-wrap items-end gap-2">
            {editingDate && canEdit ? (
              <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void saveChallanDate(); }}>
                {(!printWithoutDate || challanDate) && <label className="flex flex-col gap-1 text-sm">
                  Challan date
                  <input type="date" className="rounded-lg border border-neutral-300 px-3 py-2" required
                    min="0001-01-01" max={localDate()} value={dateDraft} onChange={(e) => setDateDraft(e.target.value)} />
                </label>}
                <Button type="submit" variant="primary" loading={savingDate} disabled={loading || !template || savingDate}>
                  {challanDate ? "Save Date" : "Issue Delivery Challan"}
                </Button>
                {challanDate && <Button type="button" disabled={savingDate} onClick={() => { setEditingDate(false); setDateError(null); }}>Cancel</Button>}
              </form>
            ) : challanDate ? (
              <>
                {canEdit && <Button onClick={() => { setDateDraft(challanDate); setEditingDate(true); }}>Change Date</Button>}
                <Button loading={printing} disabled={!printArea || printing} onClick={() => void handlePrint()}>Print</Button>
                {share.whatsapp && <Button disabled={!printArea} onClick={() => setWaOpen(true)}>Send on WhatsApp</Button>}
              </>
            ) : <p className="text-sm text-neutral-500">Invoice edit permission is required to issue a delivery challan.</p>}
          </div>
          {(dateError || printError) && <p role="alert" className="mb-3 text-sm text-rose-700">{dateError ?? printError}</p>}
          {loading && <Skeleton rows={4} />}
          {printArea && <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-3">{printArea}</div>}
        </Modal>
        {waOpen && <WhatsAppShareDialog invoiceId={inv.id} deliveryChallan onClose={() => setWaOpen(false)} />}
      </>
    );
  }

  // Direct print: render off-screen (still visible to print CSS) instead of the modal.
  if (autoPrint) {
    return <div className="pointer-events-none fixed inset-0 -z-10 opacity-0 print:z-auto print:opacity-100">{printArea}</div>;
  }

  return (
    <Modal
      title={`${inv.is_return ? "Return" : "Invoice"} ${invoiceLabel(inv)}`}
      titleAction={
        <Button className="shrink-0" aria-pressed={Boolean(stamp)} disabled={loading || !template || printing}
          loading={loadingStamp} onClick={() => void toggleStamp()}>
          <Stamp size={15} aria-hidden="true" /> {stamp ? "Remove Stamp" : "Stamp"}
        </Button>
      }
      onClose={onClose}
      width="max-w-3xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <p className="text-xs text-neutral-500">
          {template ? `Prints on ${PAPERS.find((p) => p.id === template.paper)!.label}` : ""}
          <span className="text-neutral-400"> (change in Settings &gt; Print Templates)</span>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <InvoiceShareButtons invoiceId={inv.id} size="sm" />
          {printData.authority?.kind === "fbr" && !printData.authority.confirmed && (
            <Button onClick={() => setHideFbrBanner((hidden) => !hidden)}>
              {hideFbrBanner ? "Show FBR Banner" : "Remove FBR Banner"}
            </Button>
          )}
          {fbrSettings && !fbrInvoiceNo && !inv.is_return && !isPra && canFbr && (
            <Button loading={fbrSubmitting}
              variant="secondary"
              disabled={fbrSubmitting}
              onClick={() => void handleFbrSubmit()}
              className="border border-[#006633]/30 bg-[#006633]/5 text-[#006633] hover:bg-[#006633]/10"
            >
              {fbrSubmitting ? "Submitting…" : "Submit to FBR"}
            </Button>
          )}
          <Button loading={printing} disabled={!template || printing || loadingStamp} onClick={() => void handlePrint()}>
            {printing ? "Printing…" : "Print"}
          </Button>
          <Button variant="primary" onClick={onClose}>Close</Button>
        </div>
      </div>

      {praRec && praRec.status !== "accepted" && (
        <div className="mb-3 rounded-xl bg-amber-50 px-4 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
          <b>PRA:</b> {praRec.status === "blocked" ? "not sent" : praRec.status.replace(/_/g, " ")}
          {(praRec.blockedReason || praRec.responseText) && <span> · {praRec.blockedReason ?? praRec.responseText}</span>}
          <span className="block text-amber-800">Not a PRA fiscal invoice yet: the PRA number prints once PRA accepts it.</span>
        </div>
      )}
      {(fbrError || printError) && (
        <div className="mb-3 whitespace-pre-line break-words rounded-xl bg-rose-50 px-4 py-2.5 text-xs leading-relaxed text-rose-700 ring-1 ring-rose-200">
          <p className="font-semibold">{fbrError ? "FBR Error" : "Print Error"}</p>
          {fbrError ?? printError}
        </div>
      )}
      {!printArea ? (
        <Skeleton rows={4} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-3">{printArea}</div>
      )}
    </Modal>
  );
}
