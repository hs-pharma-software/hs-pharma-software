"use client";

import { useEffect, useState } from "react";
import { Bold, Italic, Underline } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import {
  loadInvoiceStamp, newInvoiceStamp, saveInvoiceStamp,
  STAMP_DESIGNS, STAMP_FONTS, STAMP_LIMITS, STAMP_TEXT_FIELDS,
  type InvoiceStamp, type StampTextField, type StampTextStyle,
} from "@/lib/invoiceStamp";
import { CompanyStamp } from "./CompanyStamp";

export function StampSettingsModal({ defaults, tenantId, onClose }: { defaults: InvoiceStamp; tenantId?: string; onClose: () => void }) {
  const [stamp, setStamp] = useState<InvoiceStamp | null>(null);
  const [textField, setTextField] = useState<StampTextField>("company");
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

  function updateText(patch: Partial<StampTextStyle>) {
    setStamp((current) => current && ({
      ...current,
      text: { ...current.text, [textField]: { ...current.text[textField], ...patch } },
    }));
  }

  const style = stamp?.text[textField];

  return (
    <Modal title="Company Stamp" onClose={onClose} width="max-w-5xl">
      {error && <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p>}
      {stamp && style ? (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="grid gap-5 md:grid-cols-[minmax(230px,1fr)_2fr]">
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <div className="flex min-h-40 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-50 p-4">
              <CompanyStamp stamp={stamp} />
            </div>
            <Field label="Company name" required>
              <Input required value={stamp.company} maxLength={120} onChange={(e) => setStamp({ ...stamp, company: e.target.value })} />
            </Field>
            <Field label="Address">
              <Textarea rows={2} value={stamp.address} maxLength={120} onChange={(e) => setStamp({ ...stamp, address: e.target.value })} />
            </Field>
            <Field label="Other details" hint="For example, phone or registration number.">
              <Textarea rows={2} value={stamp.details} maxLength={80} onChange={(e) => setStamp({ ...stamp, details: e.target.value })} />
            </Field>
            <fieldset className="space-y-2 rounded-lg border border-neutral-200 p-3">
              <legend className="px-1 text-sm font-semibold">Stamp box</legend>
              <Field label={`Width (${stamp.width}%)`}>
                <input type="range" {...STAMP_LIMITS.box} value={stamp.width} className="w-full" onChange={(e) => setStamp({ ...stamp, width: Number(e.target.value) })} />
              </Field>
              <Field label={`Height (${stamp.height}%)`}>
                <input type="range" {...STAMP_LIMITS.box} value={stamp.height} className="w-full" onChange={(e) => setStamp({ ...stamp, height: Number(e.target.value) })} />
              </Field>
              <Field label={`Angle (${stamp.angle}°)`}>
                <input type="range" {...STAMP_LIMITS.angle} value={stamp.angle} className="w-full" onChange={(e) => setStamp({ ...stamp, angle: Number(e.target.value) })} />
              </Field>
              <Field label="Border and default text colour">
                <Input type="color" className="h-9 max-w-20" value={stamp.ink} onChange={(e) => setStamp({ ...stamp, ink: e.target.value })} />
              </Field>
            </fieldset>
            <fieldset className="space-y-2 rounded-lg border border-neutral-200 p-3">
              <legend className="px-1 text-sm font-semibold">Text style</legend>
              <Field label="Text to style">
                <Select value={textField} onChange={(e) => setTextField(e.target.value as StampTextField)}>
                  {STAMP_TEXT_FIELDS.map(([field, label]) => <option key={field} value={field}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Font">
                <Select value={style.font} onChange={(e) => updateText({ font: Number(e.target.value) })}>
                  {STAMP_FONTS.map(([label], index) => <option key={label} value={index}>{label}</option>)}
                </Select>
              </Field>
              <Field label={`Font size (${style.size} px)`}>
                <input type="range" {...STAMP_LIMITS.font} value={style.size} className="w-full" onChange={(e) => updateText({ size: Number(e.target.value) })} />
              </Field>
              {textField === "company" && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={stamp.fitName} onChange={(e) => setStamp({ ...stamp, fitName: e.target.checked })} />
                  Auto-fit long company names
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                {([["bold", "Bold", Bold], ["italic", "Italic", Italic], ["underline", "Underline", Underline]] as const).map(([key, label, Icon]) => (
                  <Button key={key} type="button" className="px-2.5 aria-pressed:ring-emerald-600" aria-label={label} title={label} aria-pressed={style[key]} onClick={() => updateText({ [key]: !style[key] })}>
                    <Icon size={15} aria-hidden="true" />
                  </Button>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Text colour">
                  <Input type="color" className="h-9 max-w-20" value={style.color ?? stamp.ink} onChange={(e) => updateText({ color: e.target.value })} />
                </Field>
                {style.color && <Button type="button" onClick={() => updateText({ color: null })}>Use Default Colour</Button>}
              </div>
            </fieldset>
            <Button type="submit" variant="primary" loading={saving} disabled={saving || !stamp.company.trim()}>Save Stamp</Button>
          </fieldset>
          <fieldset disabled={saving} className="min-w-0">
            <legend className="mb-2 text-sm font-semibold text-neutral-800">Stamp designs</legend>
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
              {STAMP_DESIGNS.map((design) => {
                const sample = newInvoiceStamp("Your Company", "Business Address");
                const example = {
                  ...sample, design: design.id, ink: design.ink,
                  text: { ...sample.text, company: { ...sample.text.company, font: design.nameFont } },
                };
                return (
                  <button key={design.id} type="button" aria-pressed={stamp.design === design.id}
                    className="flex min-w-0 flex-col items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-white p-2 text-xs font-medium hover:border-neutral-400 focus-visible:outline-2 aria-pressed:border-emerald-600 aria-pressed:bg-emerald-50"
                    onClick={() => setStamp({
                      ...stamp, design: design.id, ink: design.ink,
                      text: { ...stamp.text, company: { ...stamp.text.company, font: design.nameFont } },
                    })}>
                    <span aria-hidden="true" className="flex min-h-28 w-full items-center justify-center">
                      <CompanyStamp stamp={example} sample />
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
