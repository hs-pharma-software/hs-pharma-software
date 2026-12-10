"use client";

/** One saved invoice in the website's own form, for the Android app's Edit and
 * Clone: ?edit=<id> or ?clone=<id>. When the form is done the address gets
 * ?done=saved or ?done=closed, which the app watches for to come back. */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { InvoiceFormModal } from "@/components/invoices/InvoiceFormModal";
import { Button } from "@/components/ui/Button";
import { invoicesRepo } from "@/lib/repo/invoices";
import { can, NO_PERMISSION_MESSAGE } from "@/lib/actionPermissions";
import { isTauri, useIsTauri } from "@/lib/platform";
import type { Invoice } from "@/lib/types2";

const finish = (how: "saved" | "closed") => window.location.replace(`${window.location.pathname}?done=${how}`);

export default function OpenInvoicePage() {
  const ready = useIsTauri();
  const router = useRouter();
  const [form, setForm] = useState<{ invoice: Invoice; clone: boolean } | null>(null);
  const [message, setMessage] = useState("Opening the invoice…");

  useEffect(() => {
    if (!ready || !isTauri()) return;
    const q = new URLSearchParams(window.location.search);
    const done = q.get("done");
    if (done) return setMessage(done === "saved" ? "Saved." : "Closed.");
    const clone = q.get("clone");
    const id = clone ?? q.get("edit");
    if (!id) return setMessage("Open an invoice from Invoices.");
    if (!clone && !can("invoice.edit")) return setMessage(NO_PERMISSION_MESSAGE);
    void invoicesRepo.get(id).then(
      (invoice) => {
        if (!invoice || invoice.deleted_at) setMessage("This invoice was not found. It may have been deleted.");
        else setForm({ invoice, clone: Boolean(clone) });
      },
      (e) => setMessage(e instanceof Error ? e.message : String(e))
    );
  }, [ready]);

  if (form) {
    return (
      <InvoiceFormModal
        invoice={form.clone ? null : form.invoice}
        cloneFrom={form.clone ? form.invoice : null}
        onClose={() => finish("closed")}
        onSaved={() => finish("saved")}
      />
    );
  }
  return (
    <div className="flex flex-col items-start gap-3 p-4 text-sm text-neutral-600">
      <p role="status">{message}</p>
      <Button onClick={() => router.push("/invoices/")}>Invoices</Button>
    </div>
  );
}
