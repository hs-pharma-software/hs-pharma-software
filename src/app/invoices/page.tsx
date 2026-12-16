"use client";

import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { invoiceLabel } from "@/lib/invoiceLabel";
import { Eye, Pencil, Trash2, Printer, Send, CheckCircle2, XCircle, BadgeCheck, Copy, FileDown, MessageCircle, Truck, Award } from "lucide-react";
import { businessType } from "@/config/businessTypes";
import { useAuthStore } from "@/store/authStore";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { useFormTabs } from "@/store/formTabsStore";
import { ProductWarrantyModal } from "@/components/invoices/ProductWarrantyModal";
import { WARRANTY_ACTION } from "@/lib/productWarranty";
import { SERVER_DB, desktopViaServer } from "@/lib/serverMode";
import { InvoiceViewModal } from "@/components/invoices/InvoiceViewModal";
import {
  listInvoicesForGrid,
  invoicesRepo,
  deleteInvoiceWithStockRestore,
  type InvoiceListRow,
} from "@/lib/repo/invoices";
import { isTauri, useIsTauri } from "@/lib/platform";
import { useAppStore } from "@/store/appStore";
import { loadFbrSettings, type FbrSettings } from "@/lib/fbr";
import { submitInvoiceToFbrById } from "@/lib/fbrSubmit";
import { can, useCan, NO_PERMISSION_MESSAGE } from "@/lib/actionPermissions";
import type { Invoice } from "@/lib/types2";
import { SurgeryInvoiceModal } from "@/components/hospital/SurgeryInvoiceModal";
import { ClinicVisitInvoiceModal } from "@/components/clinic/ClinicPrints";
import { Modal } from "@/components/ui/Modal";
import { Input, Select } from "@/components/ui/Field";
import { markInvoicePaid } from "@/lib/repo/invoicePayments";
import type { PaymentMethod } from "@/lib/types-hospital";
import { useInvoiceShare, WhatsAppShareDialog } from "@/components/invoices/InvoiceShare";
import { usePraContractor } from "@/lib/praClient";
import { isPraInvoice } from "@/lib/pra/services";
import { fetchInvoicePdf, saveBlob } from "@/lib/invoiceShare";
import { recentReceiptsFor, type RecentReceiptRow } from "@/lib/repo/receptionFees";
import { ReceiptModal } from "@/app/hospital/reception/ReceiptModal";
import { notify } from "@/lib/notify";
import { holdToDeleteWithReason } from "@/lib/haseena/confirmDelete";
import { Skeleton } from "@/components/haseena/Skeleton";

const isSurgery = (r: InvoiceListRow) => r.invoice_type === "hospital_surgery";
const isClinicVisit = (r: InvoiceListRow) => r.invoice_type === "clinic_visit";
/** Billed from services (surgery, clinic visit): opened in their own view, not edited as product invoices. */
const isServiceBill = (r: InvoiceListRow) => isSurgery(r) || isClinicVisit(r);

/** Contractors with PRA: which tax authority an invoice is for. */
function AuthorityPill({ pra }: { pra: boolean }) {
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${pra ? "bg-blue-100 text-blue-800" : "bg-emerald-100 text-emerald-800"}`}>{pra ? "PRA" : "FBR"}</span>;
}

export default function InvoicesPage() {
  const praContractor = usePraContractor();
  const [rows, setRows] = useState<InvoiceListRow[]>([]);
  const openNewTab = useFormTabs((s) => s.openNew);
  const openNewFromRxTab = useFormTabs((s) => s.openNewFromRx);
  const openEditTab = useFormTabs((s) => s.openEditInvoice);
  const openCloneTab = useFormTabs((s) => s.openCloneInvoice);
  const isContractor = businessType(useAuthStore((s) => s.currentTenant?.businessType)).id === "contractor";
  const isHospital = businessType(useAuthStore((s) => s.currentTenant?.businessType)).id === "hospital";
  const savedTick = useFormTabs((s) => s.savedTick.invoice);
  const [viewing, setViewing] = useState<{ invoice: Invoice; customerName: string; salesmanName: string | null } | null>(
    null
  );
  const canWarranty = useCan(WARRANTY_ACTION);
  const [warrantyRow, setWarrantyRow] = useState<InvoiceListRow | null>(null);
  const [challanView, setChallanView] = useState<typeof viewing>(null);
  const [printing, setPrinting] = useState<typeof viewing>(null);
  const [surgeryInvoice, setSurgeryInvoice] = useState<{ id: string; print: boolean } | null>(null);
  const [clinicInvoice, setClinicInvoice] = useState<{ id: string; print: boolean } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [payingRow, setPayingRow] = useState<InvoiceListRow | null>(null);
  const [submittingIds, setSubmittingIds] = useState<Set<string>>(new Set());
  const [fbrSettings, setFbrSettings] = useState<FbrSettings | null>(null);
  // Per-row error tooltip state
  const [fbrErrors, setFbrErrors] = useState<Record<string, string>>({});

  const pendingAction = useAppStore((s) => s.pendingAction);
  const pendingRxId = useAppStore((s) => s.pendingRxId);
  const setPendingAction = useAppStore((s) => s.setPendingAction);

  async function reload() {
    if (!isTauri()) return;
    setRows(await listInvoicesForGrid());
  }

  useEffect(() => {
    void reload();
    if (isTauri()) {
      void loadFbrSettings().then((s) => { if (s.enabled) setFbrSettings(s); });
    }
  }, []);

  useEffect(() => {
    if (pendingAction === "new-invoice") {
      openNewTab("invoice");
      setPendingAction(null);
    } else if (pendingAction === "new-invoice-from-rx" && pendingRxId) {
      openNewFromRxTab(pendingRxId);
      setPendingAction(null);
    }
  }, [pendingAction, pendingRxId, setPendingAction, openNewTab, openNewFromRxTab]);

  // An invoice tab saved: refresh the list.
  useEffect(() => {
    if (savedTick > 0) void reload();
  }, [savedTick]);

  const canEdit = useCan("invoice.edit");
  const canDelete = useCan("invoice.delete");
  const canFbr = useCan("invoice.fbr_submit");

  async function openEdit(row: InvoiceListRow) {
    if (!can("invoice.edit")) return notify(NO_PERMISSION_MESSAGE);
    const full = await invoicesRepo.get(row.id);
    if (!full) return;
    openEditTab(full);
  }

  // Contractors: start a new invoice copied from this one.
  async function openClone(row: InvoiceListRow) {
    const full = await invoicesRepo.get(row.id);
    if (full) openCloneTab(full);
  }

  async function openView(row: InvoiceListRow) {
    if (isSurgery(row)) return setSurgeryInvoice({ id: row.id, print: false });
    if (isClinicVisit(row)) return setClinicInvoice({ id: row.id, print: false });
    const full = await invoicesRepo.get(row.id);
    if (!full) return;
    setViewing({ invoice: full, customerName: row.customer_name, salesmanName: row.salesman_name });
  }

  async function handleDelete(row: InvoiceListRow) {
    if (!can("invoice.delete")) return notify(NO_PERMISSION_MESSAGE);
    const reason = await holdToDeleteWithReason(`Delete invoice #${row.invoice_no ?? ""}? This restores its stock.`);
    if (reason === null) return;
    setDeletingId(row.id);
    try {
      await deleteInvoiceWithStockRestore(row.id, reason || undefined);
      void reload();
    } finally {
      setDeletingId(null);
    }
  }

  // Straight to the printer with the default template; no view dialog.
  async function printInvoice(row: InvoiceListRow) {
    if (printing) return;
    if (isSurgery(row)) return setSurgeryInvoice({ id: row.id, print: true });
    if (isClinicVisit(row)) return setClinicInvoice({ id: row.id, print: true });
    const full = await invoicesRepo.get(row.id);
    if (!full) return;
    setPrinting({ invoice: full, customerName: row.customer_name, salesmanName: row.salesman_name });
  }

  async function handleFbrSubmit(row: InvoiceListRow) {
    if (!fbrSettings || submittingIds.has(row.id)) return;
    if (!can("invoice.fbr_submit")) return notify(NO_PERMISSION_MESSAGE);

    setSubmittingIds((prev) => new Set(prev).add(row.id));
    setFbrErrors((prev) => { const n = { ...prev }; delete n[row.id]; return n; });

    const result = await submitInvoiceToFbrById(row.id, fbrSettings);

    setSubmittingIds((prev) => { const n = new Set(prev); n.delete(row.id); return n; });

    if (result.success && result.fbrInvoiceNo) {
      setRows((prev) =>
        prev.map((r) => r.id === row.id ? { ...r, fbr_invoice_no: result.fbrInvoiceNo } : r)
      );
    } else {
      setFbrErrors((prev) => ({ ...prev, [row.id]: result.error ?? "FBR submission failed" }));
    }
  }

  // Invoice PDF / WhatsApp (only when the Super Admin and owner allow it).
  const share = useInvoiceShare();
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [waFor, setWaFor] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  async function downloadPdf(r: InvoiceListRow) {
    if (pdfBusy) return;
    setPdfBusy(r.id);
    setShareError(null);
    try {
      const { blob, fileName } = await fetchInvoicePdf(r.id, "download");
      saveBlob(blob, fileName);
    } catch (e) {
      setShareError(e instanceof Error ? e.message : String(e));
    } finally {
      setPdfBusy(null);
    }
  }

  /** "7 Nov" this year, "7 Nov 2025" otherwise (phone list). */
  const shortDate = (d: string) => {
    const x = new Date(`${d.slice(0, 10)}T00:00:00`);
    if (Number.isNaN(x.getTime())) return d;
    return x.toLocaleDateString("en-PK", { day: "numeric", month: "short", ...(x.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  };

  function canOpenChallan(row: InvoiceListRow) {
    return isContractor && !isServiceBill(row);
  }

  const canOpenWarranty = (row: InvoiceListRow) => canWarranty && (SERVER_DB || desktopViaServer()) && canOpenChallan(row);

  async function openChallan(row: InvoiceListRow) {
    setShareError(null);
    try {
      const invoice = await invoicesRepo.get(row.id);
      if (!invoice) throw new Error("Invoice not found.");
      setChallanView({ invoice, customerName: row.customer_name, salesmanName: row.salesman_name });
    } catch (e) {
      setShareError(e instanceof Error ? e.message : String(e));
    }
  }

  const columns: Column<InvoiceListRow>[] = [
    { header: "Bill #", render: (r) => r.invoice_no ?? r.offline_ref ?? "—" },
    { header: "Date", render: (r) => r.date },
    ...(!isContractor ? [{ header: "Salesman", render: (r: InvoiceListRow) => r.salesman_name ?? "—" }] : []),
    { header: "Customer", className: isContractor ? "!whitespace-normal [overflow-wrap:anywhere]" : undefined, render: (r) => isServiceBill(r) ? <span>{r.customer_name} <span className="ml-1 rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-700">{isSurgery(r) ? "Surgery" : "Clinic visit"}</span></span> : r.customer_name },
    { header: "Total Bill", render: (r) => r.total.toFixed(2) },
    { header: "Paid", render: (r) => r.paid.toFixed(2) },
    { header: "Balance", render: (r) => r.balance.toFixed(2) },
    ...(praContractor.integrated ? [{ header: "Invoice For", render: (r: InvoiceListRow) => <AuthorityPill pra={isPraInvoice(r.invoice_type)} /> }] : []),
    ...(fbrSettings ? [{
      header: "FBR",
      render: (r: InvoiceListRow) => isServiceBill(r) || isPraInvoice(r.invoice_type) ? <span className="text-xs text-neutral-400">—</span> : (
        <FbrCell
          row={r}
          submitting={submittingIds.has(r.id)}
          error={fbrErrors[r.id] ?? null}
          onSubmit={() => void handleFbrSubmit(r)}
          canSubmit={canFbr}
        />
      ),
    }] : []),
    {
      header: "Actions",
      className: isContractor ? "w-24 !whitespace-normal" : undefined,
      render: (r) => (
        <div className={`flex items-center text-neutral-500 ${isContractor ? "flex-wrap gap-x-2 gap-y-1.5" : "gap-2.5"}`}>
          {canOpenWarranty(r) && (
            <button type="button" title="Product Warranty" aria-label="Product Warranty"
              className="hover:text-amber-700"
              onClick={(e) => { e.stopPropagation(); setWarrantyRow(r); }}>
              <Award size={16} />
            </button>
          )}
          {canOpenChallan(r) && (
            <button type="button" title="Delivery Challan" aria-label="Delivery Challan"
              className="hover:text-amber-700"
              onClick={(e) => { e.stopPropagation(); void openChallan(r); }}>
              <Truck size={16} />
            </button>
          )}
          <button
            type="button"
            title="View"
            onClick={(e) => { e.stopPropagation(); void openView(r); }}
            className="hover:text-amber-700"
          >
            <Eye size={16} />
          </button>
          {canEdit && !isServiceBill(r) && (
            <button
              type="button"
              title="Edit"
              onClick={(e) => { e.stopPropagation(); void openEdit(r); }}
              className="hover:text-amber-700"
            >
              <Pencil size={16} />
            </button>
          )}
          {isContractor && !isServiceBill(r) && (
            <button
              type="button"
              title="Clone (new invoice with the same customer and items)"
              onClick={(e) => { e.stopPropagation(); void openClone(r); }}
              className="hover:text-amber-700"
            >
              <Copy size={16} />
            </button>
          )}
          {canEdit && r.balance > 0.005 && (
            <button
              type="button"
              title={`Mark paid (balance Rs ${r.balance.toFixed(2)})`}
              onClick={(e) => { e.stopPropagation(); setPayingRow(r); }}
              className="hover:text-emerald-700"
            >
              <BadgeCheck size={16} />
            </button>
          )}
          {share.pdf && (
            <button
              type="button"
              title="Download PDF"
              aria-label={`Download PDF of invoice ${r.invoice_no ?? ""}`}
              disabled={pdfBusy === r.id}
              onClick={(e) => { e.stopPropagation(); void downloadPdf(r); }}
              className="hover:text-amber-700 disabled:opacity-40"
            >
              <FileDown size={16} />
            </button>
          )}
          {share.whatsapp && (
            <button
              type="button"
              title="Send on WhatsApp"
              aria-label={`Send invoice ${r.invoice_no ?? ""} on WhatsApp`}
              onClick={(e) => { e.stopPropagation(); setWaFor(r.id); }}
              className="hover:text-emerald-700"
            >
              <MessageCircle size={16} />
            </button>
          )}
          <button
            type="button"
            title="Print"
            disabled={!!printing}
            onClick={(e) => { e.stopPropagation(); void printInvoice(r); }}
            className="hover:text-amber-700 disabled:opacity-40"
          >
            <Printer size={16} />
          </button>
          {canDelete && !isServiceBill(r) && (
            <button
              type="button"
              title="Delete"
              disabled={deletingId === r.id}
              onClick={(e) => { e.stopPropagation(); void handleDelete(r); }}
              className="hover:text-rose-600 disabled:opacity-40"
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      ),
    },
  ];

  const tauriReady = useIsTauri();

  return (
    <div>
      <PageHeader
        title="Invoices Details"
        actions={
          <>
            {!isHospital && (
              <Button
                variant="primary"
                onClick={() => openNewTab("invoice")}
                title="Ctrl+N"
              >
                New Invoice
              </Button>
            )}
            <Button onClick={() => void reload()}>Refresh</Button>
          </>
        }
      />

      {!tauriReady ? (
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Run inside the desktop app to manage invoices.
        </p>
      ) : (
        <DataTable
          fit={isContractor}
          compactBelow={isContractor ? "lg" : "sm"}
          columns={columns}
          rows={rows}
          onRowClick={(r) => void openView(r)}
          mobile={(r) => ({
            title: <>{invoiceLabel(r)} <span className="font-normal text-neutral-600">· {r.customer_name}</span></>,
            meta: (
              <>
                <span>{shortDate(r.date)}</span>
                {praContractor.integrated && <AuthorityPill pra={isPraInvoice(r.invoice_type)} />}
                {isServiceBill(r) && <span className="rounded-full bg-violet-100 px-1.5 text-[10px] font-medium text-violet-700">{isSurgery(r) ? "Surgery" : "Clinic visit"}</span>}
                {r.balance > 0.005 && <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-medium text-amber-800">Due Rs {r.balance.toFixed(2)}</span>}
                {r.fbr_invoice_no && <span className="rounded-full bg-emerald-100 px-1.5 text-[10px] font-medium text-emerald-800">FBR</span>}
              </>
            ),
            value: `Rs ${r.total.toFixed(2)}`,
            actions: [
              ...(canOpenWarranty(r) ? [{ label: "Product Warranty", onClick: () => setWarrantyRow(r) }] : []),
              ...(canOpenChallan(r) ? [{ label: "Delivery Challan", onClick: () => void openChallan(r) }] : []),
              { label: "View", onClick: () => void openView(r) },
              ...(canEdit && !isServiceBill(r) ? [{ label: "Edit", onClick: () => void openEdit(r) }] : []),
              ...(isContractor && !isServiceBill(r) ? [{ label: "Clone", onClick: () => void openClone(r) }] : []),
              ...(canEdit && r.balance > 0.005 ? [{ label: `Mark paid (Rs ${r.balance.toFixed(2)})`, onClick: () => setPayingRow(r) }] : []),
              { label: "Print", onClick: () => void printInvoice(r), disabled: !!printing },
              ...(share.pdf ? [{ label: pdfBusy === r.id ? "Preparing PDF…" : "Download PDF", onClick: () => void downloadPdf(r), disabled: pdfBusy === r.id }] : []),
              ...(share.whatsapp ? [{ label: "Send on WhatsApp", onClick: () => setWaFor(r.id) }] : []),
              ...(canDelete && !isServiceBill(r) ? [{ label: "Delete", onClick: () => void handleDelete(r), danger: true, disabled: deletingId === r.id }] : []),
            ],
          })}
        />
      )}

      {tauriReady && isHospital && <HospitalReceipts />}

      {warrantyRow && <ProductWarrantyModal key={warrantyRow.id} invoice={warrantyRow} onClose={() => setWarrantyRow(null)} />}
      {challanView && <InvoiceViewModal key={challanView.invoice.id} row={challanView} deliveryChallan onClose={() => setChallanView(null)} />}
      {printing && <InvoiceViewModal key={printing.invoice.id} row={printing} autoPrint onClose={() => setPrinting(null)} />}
      {shareError && <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{shareError}</p>}
      {waFor && <WhatsAppShareDialog invoiceId={waFor} onClose={() => setWaFor(null)} />}

      {payingRow && <MarkPaidModal row={payingRow} onClose={() => setPayingRow(null)} onPaid={() => { setPayingRow(null); void reload(); }} />}
      {clinicInvoice && (
        <ClinicVisitInvoiceModal key={clinicInvoice.id + String(clinicInvoice.print)} invoiceId={clinicInvoice.id} autoPrint={clinicInvoice.print} onClose={() => setClinicInvoice(null)} />
      )}
      {surgeryInvoice && (
        <SurgeryInvoiceModal key={surgeryInvoice.id + String(surgeryInvoice.print)} invoiceId={surgeryInvoice.id} autoPrint={surgeryInvoice.print} onClose={() => setSurgeryInvoice(null)} />
      )}

      {viewing && (
        <InvoiceViewModal
          row={viewing}
          onClose={() => {
            setViewing(null);
            void reload(); // refresh in case FBR was submitted from view modal
          }}
        />
      )}
    </div>
  );
}

function HospitalReceipts() {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<RecentReceiptRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [receiptFor, setReceiptFor] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      void recentReceiptsFor(search, null).then((result) => {
        if (active) { setRows(result); setError(null); }
      }).catch((e: unknown) => {
        if (active) { setRows([]); setError(`Could not load receipts: ${e instanceof Error ? e.message : String(e)}`); }
      }).finally(() => { if (active) setLoading(false); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [search]);

  return (
    <section className="mt-6 rounded-xl bg-white p-4 shadow-sm">
      <h2 className="text-lg font-semibold">Visit receipts</h2>
      <p className="mb-3 text-sm text-neutral-500">Each receipt shows the current visit bill and all its payments, not a historical snapshot.</p>
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search patient, mobile, MR or visit number" aria-label="Search visit receipts" />
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      {loading ? <Skeleton rows={3} label="Loading receipts" /> : !error && rows.length === 0 ? <p className="mt-3 text-sm text-neutral-500">No receipts found.</p> : !error && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr><th>Visit</th><th>Patient</th><th>Last payment</th><th>Paid (Rs)</th><th /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.episodeId} className="border-t border-neutral-100">
                <td className="py-2 pr-3">{r.episodeNo}</td>
                <td className="py-2 pr-3">{r.patientName}<span className="block text-xs text-neutral-500">{r.mrNo ?? "No MR"} · {r.phone ?? "No mobile"}</span></td>
                <td className="py-2 pr-3">{r.receivedAt?.replace("T", " ").slice(0, 16) ?? r.date}</td>
                <td className="py-2 pr-3 tabular-nums">{r.paid.toFixed(2)}</td>
                <td className="py-2 text-right"><Button onClick={() => setReceiptFor(r.episodeId)}><Printer size={14} className="mr-1" />View / print</Button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {receiptFor && <ReceiptModal episodeId={receiptFor} readOnly onClose={() => setReceiptFor(null)} onChanged={() => {}} />}
    </section>
  );
}

// ── FBR status cell ────────────────────────────────────────────────────────
function FbrCell({
  row,
  submitting,
  error,
  onSubmit,
  canSubmit,
}: {
  row: InvoiceListRow;
  submitting: boolean;
  error: string | null;
  onSubmit: () => void;
  canSubmit: boolean;
}) {
  // Drawn on the page body (not inside the table) at a fixed position, so neither the table's
  // scrolling box nor a row's animation can clip it or push it off the screen.
  const [errorAt, setErrorAt] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const showError = errorAt !== null;
  const valid = !!row.fbr_invoice_no;

  // A fixed box does not move with the page: close it on any scroll or resize so it never
  // stays behind, away from its row (or off the screen).
  useEffect(() => {
    if (!errorAt) return;
    const close = (e: Event) => {
      // Scrolling a long message inside the box itself keeps it open.
      if (e.target instanceof Element && e.target.closest("[data-fbr-error]")) return;
      setErrorAt(null);
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [errorAt]);

  function toggleError(e: React.MouseEvent<HTMLButtonElement>) {
    if (!error) return;
    if (errorAt) return setErrorAt(null);
    const r = e.currentTarget.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    // Near the bottom of the screen it opens upwards.
    setErrorAt(window.innerHeight - r.bottom < 300 && r.top > window.innerHeight / 2
      ? { bottom: window.innerHeight - r.top + 6, left }
      : { top: r.bottom + 6, left });
  }

  return (
    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {/* Validation circle */}
      <div className="relative">
        <button
          type="button"
          title={valid ? `FBR: ${row.fbr_invoice_no}` : error ? "Click to see error" : "Not submitted to FBR"}
          onClick={toggleError}
          className="flex items-center"
        >
          {submitting ? (
            <svg className="h-4 w-4 animate-spin text-amber-500" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeDasharray="31.4" strokeDashoffset="10" strokeLinecap="round" />
            </svg>
          ) : valid ? (
            <CheckCircle2 size={16} className="text-emerald-500" />
          ) : error ? (
            <XCircle size={16} className="text-rose-500" />
          ) : (
            <XCircle size={16} className="text-neutral-300" />
          )}
        </button>

        {/* Error tooltip */}
        {showError && error && createPortal(
          <div
            role="alert"
            data-fbr-error
            style={errorAt}
            className="fixed z-50 w-80 max-w-[calc(100vw-16px)] whitespace-normal break-words rounded-lg bg-rose-50 p-3 text-left text-xs text-rose-700 shadow-lg ring-1 ring-rose-200"
          >
            <p className="font-semibold">FBR Error</p>
            <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-line leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={() => setErrorAt(null)}
              className="mt-1.5 text-rose-400 underline hover:text-rose-600"
            >
              Dismiss
            </button>
          </div>,
          document.body
        )}
      </div>

      {/* Submit button — only when not yet submitted */}
      {!valid && canSubmit && (
        <button
          type="button"
          title="Submit to FBR"
          disabled={submitting}
          onClick={onSubmit}
          className="flex h-6 w-6 items-center justify-center rounded-md bg-[#006633]/10 text-[#006633] transition hover:bg-[#006633]/20 disabled:opacity-40"
        >
          <Send size={12} />
        </button>
      )}
    </div>
  );
}

/** Confirms marking an invoice paid in full. A surgery invoice records a
 * payment on the admission, so it asks how the money was received. */
function MarkPaidModal({ row, onClose, onPaid }: { row: InvoiceListRow; onClose: () => void; onPaid: () => void }) {
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [busy, setBusy] = useState(false);
  async function confirm() {
    if (!can("invoice.edit")) return notify(NO_PERMISSION_MESSAGE);
    setBusy(true);
    try {
      await markInvoicePaid(row.id, method);
      onPaid();
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={`Mark invoice #${row.invoice_no ?? ""} paid`} onClose={onClose} width="max-w-md">
      <div className="flex flex-col gap-3 text-sm">
        <p>
          <b>{row.customer_name}</b> · bill Rs {row.payable.toFixed(2)}, paid Rs {row.paid.toFixed(2)}.
          The balance of <b className="tabular-nums">Rs {row.balance.toFixed(2)}</b> will be recorded as received.
        </p>
        {isSurgery(row) && (
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-neutral-600">Received by</span>
            <Select id="mark-paid-method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              <option value="cash">Cash</option><option value="card">Card</option><option value="online">Online transfer</option><option value="bank">Bank deposit</option>
            </Select>
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={busy} variant="primary" disabled={busy} onClick={() => void confirm()}>{busy ? "Saving…" : "Mark paid"}</Button>
        </div>
      </div>
    </Modal>
  );
}
