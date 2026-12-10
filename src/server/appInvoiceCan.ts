/** Which of the website's invoice actions (src/app/invoices/page.tsx) this
 * login has on one invoice. The app only shows these; every action is checked
 * again where it runs. */
import { businessType } from "@/config/businessTypes";
import { WARRANTY_ACTION } from "@/lib/productWarranty";
import { callerCan, type Caller } from "./sqlPolicy";

export interface InvoiceCan { markPaid: boolean; edit: boolean; clone: boolean; delete: boolean; challan: boolean; issueChallan: boolean; warranty: boolean; pdf: boolean; whatsapp: boolean }

/** Billed from services (surgery, clinic visit): not edited as product invoices. */
export const isServiceBill = (type: string) => type === "hospital_surgery" || type === "clinic_visit";

export function invoiceCan(caller: Caller, inv: { type: string; balance: number; isReturn: boolean; isDraft: boolean }): InvoiceCan {
  const sale = !inv.isReturn && !inv.isDraft;
  const product = sale && !isServiceBill(inv.type);
  const contractor = businessType(caller.businessType).id === "contractor";
  const edit = callerCan(caller, "invoice.edit");
  return {
    markPaid: sale && edit && inv.balance > 0.005,
    edit: product && edit,
    clone: product && contractor,
    delete: product && callerCan(caller, "invoice.delete"),
    challan: product && contractor,
    issueChallan: product && contractor && edit,
    warranty: product && contractor && callerCan(caller, WARRANTY_ACTION),
    pdf: callerCan(caller, "invoice.pdf"),
    whatsapp: callerCan(caller, "invoice.whatsapp"),
  };
}
