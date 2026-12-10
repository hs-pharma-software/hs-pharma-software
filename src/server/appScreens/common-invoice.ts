/** What the Android app's invoice screen does to a saved invoice: mark it
 * paid, delete it, and date its delivery challan. The website's own functions
 * run, so stock, balances and delete history come out as on the website. */
import { invoicesRepo, deleteInvoiceWithStockRestore } from "../../lib/repo/invoices.ts";
import { markInvoicePaid } from "../../lib/repo/invoicePayments.ts";
import { can } from "../../lib/actionPermissions.ts";
import { businessType } from "../../config/businessTypes";
import type { PaymentMethod } from "../../lib/types-hospital.ts";
import { HttpError } from "../db";
import { isServiceBill } from "../appInvoiceCan";
import { ONCE_AUDIT, type S } from "./website-module";
import { rs, str, type Page, type Screen } from "./types";

const METHODS = ["cash", "card", "online", "bank"];

async function saved(id: string) {
  const inv = await invoicesRepo.get(id);
  if (!inv || inv.deleted_at || inv.is_quotation) throw new HttpError(404, "This invoice was not found. It may have been deleted.");
  return inv;
}

async function productSale(id: string) {
  const inv = await saved(id);
  if (inv.is_return || inv.is_memorized || isServiceBill(inv.invoice_type ?? "")) throw new HttpError(400, "This is done from the screen the bill came from.");
  return inv;
}

function permitted(action: "invoice.edit" | "invoice.delete") {
  if (!can(action)) throw new HttpError(403, "Your login does not have permission for this.");
}

export const invoicePages: Record<string, Page<S>> = {
  "/invoices/actions": {
    menu: "/invoices",
    // The app draws the invoice itself; this page only carries the actions.
    async view(): Promise<Screen> {
      return { title: "Invoice", sections: [{ note: "Open an invoice from Invoices to act on it." }] };
    },
    ops: {
      markPaid: {
        once: ONCE_AUDIT,
        async run(_s, a, v) {
          permitted("invoice.edit");
          const inv = await saved(str(a.id));
          const method = str(v.method) || "cash";
          if (!METHODS.includes(method)) throw new HttpError(400, "Choose how the money was received.");
          const balance = Number(inv.balance);
          await markInvoicePaid(inv.id, method as PaymentMethod);
          return { message: `Marked paid. ${rs(balance)} recorded as received.` };
        },
      },
      delete: {
        once: ONCE_AUDIT,
        async run(_s, a, v) {
          permitted("invoice.delete");
          const inv = await productSale(str(a.id));
          await deleteInvoiceWithStockRestore(inv.id, str(v.reason).slice(0, 300) || undefined);
          return { message: "Invoice deleted. Its stock is back.", back: true };
        },
      },
      challan: {
        async run(s, a, v) {
          permitted("invoice.edit");
          if (businessType(s.env.caller.businessType).id !== "contractor") throw new HttpError(403, "Delivery challans are available to contractor businesses.");
          const inv = await productSale(str(a.id));
          const date = str(v.date);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "Choose the challan date.");
          await invoicesRepo.update(inv.id, { delivery_challan_date: date });
          return { message: inv.delivery_challan_date ? "Challan date changed." : "Delivery challan issued." };
        },
      },
    },
  },
};
