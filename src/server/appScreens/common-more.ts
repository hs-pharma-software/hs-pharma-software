/** More pages every business type has, as the Android app's own screens: Salary
 * Details, Delete History, Financial Closing and its history, Flat Discounts and
 * Assign To Supplier. The website's own data functions do every read and save. */
import { dbSelect } from "../../lib/db.ts";
import { salariesRepo } from "../../lib/repo/salaries.ts";
import { staffRepo } from "../../lib/repo/staff.ts";
import { financialClosingsRepo } from "../../lib/repo/financialClosings.ts";
import { flatDiscountCompanies, listFlatDiscountProducts, setFlatDiscount } from "../../lib/repo/flatDiscounts.ts";
import { assignProductToSupplier, listAssignedProducts, unassignProduct } from "../../lib/repo/productSuppliers.ts";
import { suppliersRepo } from "../../lib/repo/suppliers.ts";
import { searchProductsByNameOrBarcode } from "../../lib/repo/products.ts";
import { requireCurrentTenantId } from "../../lib/repo/base.ts";
import { can, NO_PERMISSION_MESSAGE } from "../../lib/actionPermissions.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, mark, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, num, pick, rs, shown, str, strOrNull, type Page, type Row, type Screen } from "./types";

const has = (q: string | undefined, ...texts: (string | null | undefined)[]) => {
  const t = (q ?? "").trim().toLowerCase();
  return !t || texts.some((x) => x?.toLowerCase().includes(t));
};

// ── Salary details ──

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const salary: Page<S> = {
  menu: "/expenses/salary",
  async view(s, params): Promise<Screen> {
    const [all, staff] = await Promise.all([salariesRepo.list({ orderBy: "date DESC" }), staffRepo.list()]);
    const names = new Map(staff.map((p) => [p.id, p.name]));
    const list = all.filter((r) => has(params.q, names.get(r.staff_id), `${r.salary_month} ${r.salary_year}`));
    return {
      title: "Salary Details", search: "Employee or month",
      actions: staff.length ? [{
        label: "Add salary", icon: "add", op: "add", fields: [
          { key: "staff", label: "Employee", type: "choice", required: true, options: staff.map((p) => ({ value: p.id, label: p.name, detail: Number(p.basic_pay) ? `Basic ${rs(p.basic_pay)}` : undefined })) },
          { key: "month", label: "Salary month", type: "choice", value: MONTHS[Number(s.today.slice(5, 7)) - 1], options: MONTHS.map((m) => ({ value: m, label: m })) },
          { key: "year", label: "Salary year", type: "number", value: Number(s.today.slice(0, 4)), required: true },
          { key: "basic", label: "Basic pay", type: "number", help: "Leave empty to use the employee's basic pay." },
          { key: "incentive", label: "Incentive", type: "number" }, { key: "deduction", label: "Deduction", type: "number" }, { key: "tax", label: "Tax (Rs)", type: "number" },
          { key: "paid", label: "Paid salary", type: "number" },
          { key: "method", label: "Paid by", type: "choice", value: "Cash", options: pick({ Cash: "Cash", Bank: "Bank" }) },
        ],
      }] : [],
      sections: [{
        note: more(list), empty: staff.length ? "No salaries saved yet." : "No employees. Add them in Staff Details.",
        rows: shown(list).map((r): Row => ({
          title: names.get(r.staff_id) ?? "—",
          detail: join(`${r.salary_month} ${r.salary_year}`, `Payable ${rs(r.payable_salary)}`, `Paid ${rs(r.paid_salary)}`),
          amount: rs(r.balance_salary), pill: Number(r.balance_salary) > 0 ? { text: "Balance", tone: "warn" } : { text: "Paid", tone: "good" },
        })),
      }],
    };
  },
  ops: {
    add: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const person = await staffRepo.get(str(v.staff));
        if (!person) throw new Error("Choose the employee.");
        const year = num(v.year);
        if (!MONTHS.includes(str(v.month)) || !(year >= 2000 && year <= 2100)) throw new Error("Choose the salary month and year.");
        const basic = str(v.basic).trim() ? num(v.basic) : Number(person.basic_pay) || 0;
        const incentive = num(v.incentive), deduction = num(v.deduction), tax = num(v.tax), paid = num(v.paid);
        if ([basic, incentive, deduction, tax, paid].some((n) => n < 0)) throw new Error("Amounts cannot be below zero.");
        const payable = basic + incentive - deduction - tax;
        await salariesRepo.create({
          date: localDate(), salary_month: str(v.month), salary_year: year, staff_id: person.id, basic_pay: basic, payment_method: str(v.method) === "Bank" ? "Bank" : "Cash",
          incentive, deduction, tax_rs: tax, payable_salary: payable, paid_salary: paid, balance_salary: payable - paid,
        });
        return { message: "Salary saved." };
      },
    },
  },
};

// ── Delete history ──

const deleted: Page<S> = {
  menu: "/utilities/delete-history",
  async view(_s, params): Promise<Screen> {
    const all = await dbSelect<{ id: string; date: string; delete_from: string; delete_by: string | null; reason: string | null }>(
      `SELECT * FROM delete_history WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 200`, [requireCurrentTenantId()],
    );
    const list = all.filter((r) => has(params.q, r.delete_from, r.delete_by, r.reason));
    return {
      title: "Delete History", search: "Where, who or why",
      sections: [{ note: more(list), empty: "Nothing deleted.", rows: shown(list).map((r): Row => ({ title: r.delete_from, detail: join(mark(r.date), r.delete_by && `By ${r.delete_by}`, r.reason) })) }],
    };
  },
};

// ── Financial closing ──

const BATCHES: Record<string, string> = { keep: "Keep all batches", archive: "Archive expired batches" };

const closing: Page<S> = {
  menu: "/utilities/financial-closing",
  async view(s): Promise<Screen> {
    const allowed = can("finance.close");
    return {
      title: "Financial Closing",
      actions: allowed ? [{
        label: "Close financial year", icon: "check", op: "close", danger: true, confirm: "Close the financial year? This cannot be undone.", fields: [
          { key: "word", label: "Type CLOSE to confirm", type: "text", required: true },
          { key: "batches", label: "What should we do about batches?", type: "choice", value: "keep", options: pick(BATCHES) },
          { key: "description", label: "Description", type: "multiline" },
        ],
      }] : [],
      sections: [{
        note: allowed ? "You are going to close the financial year. This cannot be undone." : NO_PERMISSION_MESSAGE,
        rows: s.has("/utilities/financial-closing/history") ? [{ title: "Earlier closings", open: { page: "/utilities/financial-closing/history", params: {} } }] : [],
      }],
    };
  },
  ops: {
    close: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        if (!can("finance.close")) throw new Error(NO_PERMISSION_MESSAGE);
        if (str(v.word).trim().toUpperCase() !== "CLOSE") throw new Error("Type CLOSE to confirm.");
        const ts = new Date().toISOString();
        await financialClosingsRepo.create({ date: localDate(), closed_at: ts, batch_action: str(v.batches) === "archive" ? "archive" : "keep", description: strOrNull(v.description) });
        return { message: "Financial year closed." };
      },
    },
  },
};

const closings: Page<S> = {
  menu: "/utilities/financial-closing/history",
  async view(): Promise<Screen> {
    const list = await financialClosingsRepo.list({ orderBy: "closed_at DESC" });
    return {
      title: "Financial Closings",
      sections: [{
        empty: "No financial year has been closed yet.",
        rows: shown(list).map((r): Row => ({
          title: dmy(r.date), detail: join(BATCHES[r.batch_action] ?? r.batch_action, r.description),
          actions: [{ label: "Delete", icon: "delete", danger: true, op: "remove", args: { id: r.id }, confirm: `Delete the closing of ${dmy(r.date)}?`, fields: [{ key: "reason", label: "Reason", type: "text", required: true }] }],
        })),
      }],
    };
  },
  ops: {
    remove: {
      async run(_s, a, v) {
        if (!str(v.reason).trim()) throw new Error("Write the reason.");
        if (!(await financialClosingsRepo.get(str(a.id)))) throw new Error("Closing not found.");
        await financialClosingsRepo.remove(str(a.id), str(v.reason).trim(), "Financial Closing");
        return { message: "Deleted." };
      },
    },
  },
};

// ── Flat discounts ──

const percent = (v: unknown) => {
  const text = str(v).trim();
  if (!text) throw new Error("Enter a discount between 0 and 100%.");
  return num(v);
};

const discounts: Page<S> = {
  menu: "/products/flat-discounts",
  async view(_s, params): Promise<Screen> {
    const filter = { search: params.q ?? "", company: params.company ?? "", onlyDiscounted: params.only === "1" };
    const [list, companies] = await Promise.all([listFlatDiscountProducts(filter), flatDiscountCompanies().catch(() => [])]);
    const showing = shown(list);
    return {
      title: "Flat Discounts", search: "Product, barcode or generic",
      filters: [
        { key: "company", label: "Company", type: "choice", value: filter.company, options: [{ value: "", label: "All companies" }, ...companies.map((c) => ({ value: c, label: c }))] },
        { key: "only", label: "Show", type: "choice", value: params.only ?? "", options: pick({ "": "All products", "1": "With a flat discount" }) },
      ],
      actions: list.length ? [{
        label: "Same % for all found", icon: "edit", op: "bulk", args: filter,
        confirm: `Set this flat discount on all ${list.length} products found? 0 removes their discount.`,
        fields: [{ key: "pct", label: "Discount %", type: "number", required: true }],
      }] : [],
      sections: [{
        note: join("A product's flat discount is filled in on every invoice line of that product.", more(list)), empty: "No products match.",
        rows: showing.map((r): Row => ({
          title: r.name, detail: join(r.generic_name, r.company_name, r.category_discount_pct ? `Category ${r.category_discount_pct}%` : null),
          amount: r.flat_discount_pct ? `${r.flat_discount_pct}%` : undefined,
          actions: [{ label: "Set discount", icon: "edit", op: "set", args: { id: r.id }, fields: [{ key: "pct", label: `Flat discount % for ${r.name}`, type: "number", value: r.flat_discount_pct || "", help: "0 removes it." }] }],
        })),
      }],
    };
  },
  ops: {
    set: { async run(_s, a, v) { await setFlatDiscount([str(a.id)], percent(v.pct)); return { message: "Saved." }; } },
    bulk: {
      async run(_s, a, v) {
        const list = await listFlatDiscountProducts({ search: str(a.search), company: str(a.company), onlyDiscounted: a.onlyDiscounted === true });
        const n = await setFlatDiscount(list.map((r) => r.id), percent(v.pct));
        return { message: `${n} product${n === 1 ? "" : "s"} updated.` };
      },
    },
  },
};

// ── Assign to supplier ──

const PAGE = "/products/assign-supplier";

async function supplierOf(id: string) {
  const x = await suppliersRepo.get(id);
  if (!x) throw new Error("Supplier not found.");
  return x;
}

const assign: Page<S> = {
  menu: PAGE,
  async view(_s, params): Promise<Screen> {
    if (params.supplier) {
      const supplier = await supplierOf(params.supplier);
      const assigned = await listAssignedProducts(supplier.id);
      if (params.add) {
        const term = (params.q ?? "").trim();
        const found = term ? await searchProductsByNameOrBarcode(term) : [];
        const already = new Set(assigned.map((a) => a.product_id));
        return {
          title: `Assign to ${supplier.name}`, search: "Product name or barcode",
          sections: [{
            empty: term ? "No product found." : "Type a product name or scan its barcode.",
            rows: found.map((p): Row => ({
              title: p.name, detail: join(p.barcode, p.company_name),
              pill: already.has(p.id) ? { text: "Assigned", tone: "good" } : undefined,
              actions: already.has(p.id) ? [] : [{ label: "Assign", icon: "add", op: "assign", args: { supplier: supplier.id, product: p.id } }],
            })),
          }],
        };
      }
      const list = assigned.filter((a) => has(params.q, a.product_name, a.barcode, a.company_name));
      return {
        title: supplier.name, search: "Search assigned products",
        actions: [{ label: "Assign product", icon: "add", open: { page: PAGE, params: { supplier: supplier.id, add: "1" } } }],
        sections: [{
          figures: [{ label: "Assigned products", value: String(assigned.length) }], note: more(list), empty: "No products assigned yet.",
          rows: shown(list).map((a): Row => ({
            title: a.product_name, detail: join(a.barcode, a.company_name),
            actions: [{ label: "Remove", icon: "delete", danger: true, op: "remove", args: { supplier: supplier.id, id: a.id }, confirm: `Remove ${a.product_name} from ${supplier.name}?` }],
          })),
        }],
      };
    }
    const list = (await suppliersRepo.list()).filter((x) => has(params.q, x.name, x.phone)).sort((a, b) => a.name.localeCompare(b.name));
    return {
      title: "Assign To Supplier", search: "Search supplier",
      sections: [{ note: more(list), empty: "No suppliers yet.", rows: shown(list).map((x): Row => ({ title: x.name, detail: x.phone ?? undefined, open: { page: PAGE, params: { supplier: x.id } } })) }],
    };
  },
  ops: {
    assign: { async run(_s, a) { await assignProductToSupplier(str(a.product), str(a.supplier)); return { message: "Assigned." }; } },
    remove: {
      async run(_s, a) {
        const supplier = await supplierOf(str(a.supplier));
        if ((await listAssignedProducts(supplier.id)).some((x) => x.id === str(a.id))) await unassignProduct(str(a.id));
        return { message: "Removed." };
      },
    },
  },
};

export const moreCommonPages: Record<string, Page<S>> = {
  "/expenses/salary": salary,
  "/utilities/delete-history": deleted,
  "/utilities/financial-closing": closing,
  "/utilities/financial-closing/history": closings,
  "/products/flat-discounts": discounts,
  "/products/assign-supplier": assign,
};
