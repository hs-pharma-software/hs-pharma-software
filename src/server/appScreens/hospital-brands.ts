/** Pharmacy brands as the Android app's own screen: the brand of the linked
 * pharmacy chosen for each generic. Doctors see the generic; the print and the
 * pharmacy order show the brand. The website's own functions
 * (lib/repo/brandSelections.ts) do every check; only the administrator chooses. */
import { genericLabelFor, listSelectedBrands, removeSelectedBrand, selectBrand, type PharmacyBrand, type PharmacyGeneric, type PharmacyHospitalInvoice } from "../../lib/repo/brandSelections.ts";
import { pharmacyCatalogue } from "../pharmacyBrands.ts";
import { hospitalPatientsRepo } from "../../lib/repo/hospital.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, num, rs, shown, str, strOrNull, type Page, type Row } from "./types";

const brands: Page<S> = {
  menu: "/hospital/pharmacy/brands",
  async view(s, params) {
    if (params.add) {
      const generic = params.generic;
      if (generic) {
        const list = (await pharmacyCatalogue(s.env.sql, s.env.caller, { action: "brands", generic })) as PharmacyBrand[];
        return {
          title: `Brands of ${generic}`,
          sections: [{
            note: "Choose the brand the prescription prints. Doctors will see the generic name.", empty: "No brand in stock.",
            rows: list.map((b): Row => ({
              title: b.name, detail: join(b.company, `${num(b.stock)} in stock`), amount: b.price != null ? rs(b.price) : undefined,
              actions: [{ label: "Select brand", icon: "check", op: "select", args: { generic: b.generic, id: b.id, name: b.name, company: b.company ?? "" }, fields: [{ key: "label", label: "Doctors will see", type: "text", value: genericLabelFor(b.generic, b.name), required: true }] }],
            })),
          }],
        };
      }
      const term = (params.q ?? "").trim();
      const list = term ? ((await pharmacyCatalogue(s.env.sql, s.env.caller, { action: "generics", term })) as PharmacyGeneric[]) : [];
      return {
        title: "Add products", search: "Generic, for example Omeprazole",
        sections: [{ empty: term ? "The pharmacy has no stock of this generic." : "Type a generic name.", rows: list.map((g): Row => ({ title: g.generic, detail: `${g.brands} brand${g.brands === 1 ? "" : "s"}`, open: { page: "/hospital/pharmacy/brands", params: { add: "1", generic: g.generic } } })) }],
      };
    }
    const list = await listSelectedBrands(params.q ?? "");
    return {
      title: "Selected Brands", search: "Generic, brand or company",
      actions: [{ label: "Add products", icon: "add", open: { page: "/hospital/pharmacy/brands", params: { add: "1" } } }],
      sections: [{
        note: more(list), empty: "No brands chosen yet. Press Add products, find a generic and choose its brand.",
        rows: shown(list).map((r): Row => ({
          title: r.generic_label, detail: join(`Prints: ${r.product_name}`, r.company_name, r.selected_by_name && `Chosen by ${r.selected_by_name}`, dmy(r.updated_at.slice(0, 10))),
          actions: [{ label: "Remove", icon: "delete", danger: true, op: "remove", args: { id: r.id }, confirm: `Remove ${r.generic_label}? Doctors will no longer find it.` }],
        })),
      }],
    };
  },
  ops: {
    select: { once: ONCE_AUDIT, async run(_s, a, v) { const x = await selectBrand({ genericLabel: str(v.label), genericName: strOrNull(a.generic), product: { id: str(a.id), name: str(a.name), company: strOrNull(a.company) } }); return { message: `${x.generic_label} → ${x.product_name}` }; } },
    remove: { async run(_s, a) { await removeSelectedBrand(str(a.id)); return { message: "Removed." }; } },
  },
};

/** The hospital pharmacy's bills of this hospital's patients, paid or unpaid. */
const payments: Page<S> = {
  menu: "/hospital/finance/pharmacy-payments",
  async view(s, params) {
    const status = params.status ?? "", q = (params.q ?? "").toLowerCase();
    const [all, patients] = await Promise.all([pharmacyCatalogue(s.env.sql, s.env.caller, { action: "invoices" }) as Promise<PharmacyHospitalInvoice[]>, hospitalPatientsRepo.list()]);
    const mr = new Map(patients.map((p) => [p.id, p.mr_no]));
    const list = all.filter((r) => (!status || r.status === status) && (!q || `${r.patientName} ${r.invoiceNo ?? ""} ${mr.get(r.patientId ?? "") ?? ""}`.toLowerCase().includes(q)));
    const unpaid = all.filter((r) => r.status === "unpaid").reduce((a, r) => a + r.balance, 0);
    return {
      title: "Pharmacy Payments", search: "Patient, MR or invoice no",
      filters: [{ key: "status", label: "Status", type: "choice", value: status, options: [{ value: "", label: "All" }, { value: "unpaid", label: "Unpaid" }, { value: "paid", label: "Paid" }] }],
      sections: [
        { figures: [{ label: "Bills", value: String(all.length) }, { label: "Unpaid", value: rs(unpaid), strong: unpaid > 0 }] },
        { note: more(list), empty: "No pharmacy bills.", rows: shown(list).map((r): Row => ({ title: `#${r.invoiceNo ?? "—"} · ${r.patientName}`, detail: join(mr.get(r.patientId ?? ""), dmy(r.date), `Amount ${rs(r.amount)}`), amount: rs(r.balance), pill: r.status === "paid" ? { text: "Paid", tone: "good" } : { text: "Unpaid", tone: "bad" } })) },
      ],
    };
  },
  ops: {},
};

export const hospitalBrandPages = { "/hospital/pharmacy/brands": brands, "/hospital/finance/pharmacy-payments": payments };
