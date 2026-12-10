"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Award, Printer } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { invoiceLabel } from "@/lib/invoiceLabel";
import { localDate } from "@/lib/localDate";
import { printDirect } from "@/lib/print";
import { resizeLogo } from "@/lib/printTemplates";
import { listItemsForInvoice, type InvoiceListRow } from "@/lib/repo/invoices";
import { serverJson } from "@/lib/serverMode";
import { WARRANTY_UNITS, warrantyEnd, warrantyPeriod, type ProductWarranty, type WarrantySummary, type WarrantyUnit } from "@/lib/productWarranty";

const api = "/api/invoices/warranty/";
const emptyForm = () => ({ productId: "", dealer: "", statement: "", model: "", serialNo: "", start: localDate(), period: "", unit: "months" as WarrantyUnit });

function WarrantyStamp({ period }: { period: string }) {
  return (
    <div aria-hidden="true" className="flex size-32 shrink-0 items-center justify-center rounded-full border-4 border-double border-blue-900 p-1 text-center text-blue-900">
      <div className="flex size-full flex-col items-center justify-center rounded-full border-2 border-current font-black uppercase">
        <span className="text-[10px] tracking-widest">Warranty</span>
        <span className="my-1 w-full border-y-2 border-current px-1 py-0.5 text-sm leading-tight">{period}</span>
        <span className="text-[10px] tracking-widest">Warranty</span>
      </div>
    </div>
  );
}

export function ProductWarrantyModal({ invoice, onClose }: { invoice: InvoiceListRow; onClose: () => void }) {
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [warranties, setWarranties] = useState<WarrantySummary[]>([]);
  const [warranty, setWarranty] = useState<ProductWarranty | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(emptyForm);
  const [logo, setLogo] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const printArea = useRef<HTMLDivElement>(null);
  const end = warrantyEnd(draft.start, Number(draft.period), draft.unit);

  useEffect(() => {
    let active = true;
    void Promise.all([
      listItemsForInvoice(invoice.id),
      serverJson<{ result: WarrantySummary[] }>(api, { action: "list", invoiceId: invoice.id }),
    ]).then(([items, saved]) => {
      if (!active) return;
      const unique = new Map(items.filter((item) => item.qty > 0 && item.product_name)
        .map((item) => [item.product_id, { id: item.product_id, name: item.product_name }]));
      setProducts([...unique.values()]);
      setWarranties(saved.result);
      if (unique.size === 1) setDraft((prev) => ({ ...prev, productId: unique.keys().next().value ?? "" }));
      setEditing(saved.result.length === 0 && unique.size > 0);
    }).catch((e: unknown) => {
      if (active) setError(e instanceof Error ? e.message : String(e));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [invoice.id]);

  function change<K extends keyof ReturnType<typeof emptyForm>>(key: K, value: ReturnType<typeof emptyForm>[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function startNew() {
    setDraft({ ...emptyForm(), productId: products.length === 1 ? products[0].id : "" });
    setLogo(null);
    setError("");
    setWarranty(null);
    setEditing(true);
  }

  async function show(id: string) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const { result } = await serverJson<{ result: ProductWarranty }>(api, { action: "get", invoiceId: invoice.id, id });
      setWarranty(result);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !end) return;
    if (!logo || !["image/png", "image/jpeg", "image/webp"].includes(logo.type)) {
      setError("Upload a PNG, JPEG or WebP logo.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const companyLogo = await resizeLogo(logo);
      const { result } = await serverJson<{ result: ProductWarranty }>(api, {
        ...draft, action: "issue", invoiceId: invoice.id, period: Number(draft.period), companyLogo,
      });
      setWarranties((all) => [result, ...all.filter((item) => item.id !== result.id)]);
      setWarranty(result);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function print() {
    if (busy || !printArea.current) return;
    setError("");
    setBusy(true);
    try {
      await printDirect("a4", printArea.current);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const period = warranty && warrantyPeriod(warranty.period, warranty.unit);

  function close() {
    if (!busy) onClose();
  }

  return (
    <Modal title={`Product Warranty · ${invoiceLabel(invoice)}`} onClose={close} width="max-w-3xl">
      {error && <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-2 text-sm text-rose-700">{error}</p>}
      {loading && <p role="status" className="py-6 text-center text-sm text-neutral-500">Loading warranties…</p>}
      {editing && (
        <form onSubmit={(e) => void issue(e)} className="space-y-3">
          <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <Field label="Product" required>
              <Select required value={draft.productId} onChange={(e) => change("productId", e.target.value)}>
                <option value="">Select a product</option>
                {products.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
            <Field label="Dealer purchased from" required><Input required maxLength={200} value={draft.dealer} onChange={(e) => change("dealer", e.target.value)} /></Field>
            <Field label="Model No." required><Input required maxLength={120} value={draft.model} onChange={(e) => change("model", e.target.value)} /></Field>
            <Field label="Serial No." required><Input required maxLength={120} value={draft.serialNo} onChange={(e) => change("serialNo", e.target.value)} /></Field>
            <div className="sm:col-span-2">
              <Field label="Product company logo" required hint="PNG, JPEG or WebP.">
                <Input required type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setLogo(e.target.files?.[0] ?? null)} />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Warranty statement" required><Textarea required rows={3} maxLength={1500} value={draft.statement} onChange={(e) => change("statement", e.target.value)} /></Field>
            </div>
            <Field label="Warranty period" required><Input required type="number" min="1" max="99999" step="1" value={draft.period} onChange={(e) => change("period", e.target.value)} /></Field>
            <Field label="Period unit">
              <Select value={draft.unit} onChange={(e) => change("unit", e.target.value as WarrantyUnit)}>
                {WARRANTY_UNITS.map((unit) => <option key={unit} value={unit}>{unit[0].toUpperCase() + unit.slice(1)}</option>)}
              </Select>
            </Field>
            <Field label="Warranty starts on" required><Input required type="date" value={draft.start} onChange={(e) => change("start", e.target.value)} /></Field>
            <Field label="Warranty ends on"><Input type="date" readOnly value={end ?? ""} /></Field>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={busy} disabled={!end}><Award size={16} /> Issue Warranty</Button>
            {warranties.length > 0 && <Button type="button" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>Back to Warranties</Button>}
          </div>
        </form>
      )}
      {warranty && period && (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Button type="button" variant="primary" loading={busy} onClick={() => void print()}><Printer size={16} /> Print Warranty</Button>
            <Button type="button" disabled={busy} onClick={() => { setWarranty(null); setError(""); }}>Back to Warranties</Button>
          </div>
          <div ref={printArea} className="print-area rounded-lg border border-neutral-200 bg-white p-6 text-sm text-neutral-900 print:rounded-none print:border-0" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
            <style>{`@media print { @page { size: A4; margin: 12mm; } }`}</style>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-neutral-200 pb-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={warranty.companyLogo} alt="Product company logo" className="h-16 max-w-40 object-contain object-left" />
              <div>
                <h2 className="text-xl font-bold">Product Warranty</h2>
                <p>Purchase No. <strong>{warranty.purchaseNo}</strong></p>
                <p>{invoiceLabel(invoice)}</p>
              </div>
            </div>
            <dl className="my-4 grid grid-cols-2 gap-x-4 gap-y-2 break-words">
              {[
                ["Customer", invoice.customer_name], ["Dealer purchased from", warranty.dealer],
                ["Product", warranty.productName], ["Model No.", warranty.model], ["Serial No.", warranty.serialNo],
              ].map(([label, value]) => <div key={label}><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}
            </dl>
            <p className="border-y border-neutral-200 py-2"><strong>Warranty period</strong> {period} · <strong>From</strong> {warranty.start} · <strong>To</strong> {warranty.end}</p>
            <p className="mt-4 whitespace-pre-wrap break-words">{warranty.statement}</p>
            <div className="mt-5 flex justify-end [break-inside:avoid]"><WarrantyStamp period={period} /></div>
          </div>
        </>
      )}
      {!loading && !editing && !warranty && (
        <>
          {products.length > 0 && <Button type="button" variant="primary" disabled={busy} onClick={startNew}><Award size={16} /> New Warranty</Button>}
          {warranties.length > 0 && (
            <ul className="mt-3 divide-y divide-neutral-100 rounded-lg border border-neutral-200">
              {warranties.map((item) => (
                <li key={item.id}>
                  <button type="button" disabled={busy} onClick={() => void show(item.id)} className="flex w-full flex-wrap justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-neutral-50">
                    <span>{item.productName} · {item.serialNo}</span><span className="font-semibold">{item.purchaseNo}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!error && products.length === 0 && warranties.length === 0 && <p className="py-3 text-sm text-neutral-500">This invoice has no products available for warranty.</p>}
        </>
      )}
    </Modal>
  );
}
