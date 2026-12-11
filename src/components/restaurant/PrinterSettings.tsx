"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Select } from "@/components/ui/Field";
import { listPrinters, type PrinterChoice } from "@/lib/print";
import { restPrinters, saveRestPrinters, type RestPrinters } from "@/lib/restaurant/printers";
import { Note, usePrinter } from "@/components/restaurant/ui";

/** Counter and kitchen printer of this computer. Saved as soon as they change. */
export function PrinterSettings() {
  const [v, setV] = useState<RestPrinters | null>(null);
  /** null: this app can't choose a printer; undefined: still asking. */
  const [printers, setPrinters] = useState<PrinterChoice[] | null | undefined>(undefined);
  const printer = usePrinter();

  useEffect(() => {
    setV(restPrinters());
    listPrinters().then(setPrinters, () => setPrinters(null));
  }, []);

  if (!v) return null;
  const change = (patch: Partial<RestPrinters>) => {
    const next = { ...v, ...patch };
    setV(next);
    saveRestPrinters(next);
  };

  const pick = (key: "counter" | "kitchen", label: string) => (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1">
        <Field label={label}>
          <Select value={v[key]} onChange={(e) => change({ [key]: e.target.value })}>
            <option value="">Windows default printer</option>
            {(printers ?? []).map((p) => <option key={p.name} value={p.name}>{p.label}</option>)}
            {v[key] && !printers?.some((p) => p.name === v[key]) && <option value={v[key]}>{v[key]} (not found)</option>}
          </Select>
        </Field>
      </div>
      <Button onClick={() => printer.print({ kind: "test", to: key })}>Test</Button>
    </div>
  );

  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/[0.05]">
      <h2 className="mb-1 text-base font-semibold">Printers on this computer</h2>
      <p className="mb-3 text-xs text-neutral-500">
        With one printer, leave both on the same. With two, kitchen tickets go to the kitchen and receipts stay at the counter.
      </p>
      {printers === null ? (
        <Note tone="amber">A printer can be chosen only in the latest Windows app. Here, printing uses the default printer or asks you each time.</Note>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {pick("counter", "Counter printer (customer)")}
          {pick("kitchen", "Kitchen printer")}
        </div>
      )}
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={v.customerSlip} onChange={(e) => change({ customerSlip: e.target.checked })} />
        When an order is sent to the kitchen, also print a slip for the customer
      </label>
      {printer.view}
    </div>
  );
}
