"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { loadInvoiceStamp, saveInvoiceStamp, STAMP_DESIGNS, STAMP_FONTS, type InvoiceStamp } from "@/lib/invoiceStamp";
import { CompanyStamp } from "./CompanyStamp";

export function StampSettingsModal({ defaults, tenantId, onClose }: { defaults: InvoiceStamp; tenantId?: string; onClose: () => void }) {
  const [stamp, setStamp] = useState<InvoiceStamp | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void loadInvoiceStamp(tenantId).then((saved) => {
      if (current) setStamp(saved ?? defaults);
    }).catch((e) => {
      if (current) setError(e instanceof Error ? e.message : String(e));
    });
    return () => { current = false; };
  }, [defaults, tenantId]);

  async function save() {
    if (!stamp || saving) return;
    setSaving(true);
    setError(null);
    try {
      await saveInvoiceStamp(stamp, tenantId);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Company Stamp" onClose={onClose} width="max-w-5xl">
      {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
      {stamp ? (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="grid gap-5 md:grid-cols-[minmax(230px,1fr)_2fr]">
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <div className="flex min-h-40 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-50 p-4">
              <CompanyStamp stamp={stamp} />
            </div>
            <Field label="Company name" required>
              <Input required value={stamp.company} maxLength={80} onChange={(e) => setStamp({ ...stamp, company: e.target.value })} />
            </Field>
            <Field label="Address">
              <Textarea rows={2} value={stamp.address} maxLength={120} onChange={(e) => setStamp({ ...stamp, address: e.target.value })} />
            </Field>
            <Field label="Other details" hint="For example, phone or registration number.">
              <Textarea rows={2} value={stamp.details} maxLength={80} onChange={(e) => setStamp({ ...stamp, details: e.target.value })} />
            </Field>
            <Field label="Company name font">
              <Select value={stamp.nameFont} onChange={(e) => setStamp({ ...stamp, nameFont: Number(e.target.value) })}>
                {STAMP_FONTS.map(([label], index) => <option key={label} value={index}>{label}</option>)}
              </Select>
            </Field>
            <Field label="Address and details font">
              <Select value={stamp.detailsFont} onChange={(e) => setStamp({ ...stamp, detailsFont: Number(e.target.value) })}>
                {STAMP_FONTS.map(([label], index) => <option key={label} value={index}>{label}</option>)}
              </Select>
            </Field>
            <Field label="Ink colour">
              <Input type="color" className="h-9 w-20" value={stamp.ink} onChange={(e) => setStamp({ ...stamp, ink: e.target.value })} />
            </Field>
            <Button type="submit" variant="primary" loading={saving} disabled={saving || !stamp.company.trim()}>Save Stamp</Button>
          </fieldset>
          <fieldset disabled={saving} className="min-w-0">
            <legend className="mb-2 text-sm font-semibold text-neutral-800">Stamp designs</legend>
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
              {STAMP_DESIGNS.map((design) => {
                const example = { ...stamp, design: design.id, ink: design.ink, nameFont: design.nameFont };
                return (
                  <button key={design.id} type="button" aria-pressed={stamp.design === design.id}
                    className="flex min-w-0 flex-col items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-white p-2 text-xs font-medium hover:border-neutral-400 focus-visible:outline-2 aria-pressed:border-emerald-600 aria-pressed:bg-emerald-50"
                    onClick={() => setStamp(example)}>
                    <span aria-hidden="true" className="flex min-h-28 w-full items-center justify-center">
                      <CompanyStamp stamp={{ ...example, company: "Your Company", address: "Business Address", details: "" }} sample />
                    </span>
                    {design.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </form>
      ) : !error && <p role="status" className="text-sm text-neutral-500">Loading stamp settings…</p>}
    </Modal>
  );
}
