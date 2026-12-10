/** Pages every business type has, as the Android app's own screens: Employee
 * Ledger, Attendance, Bank Statement and Bank Summary. The website's own data
 * functions do every read and save. */
import { staffRepo } from "../../lib/repo/staff.ts";
import { attendanceRepo } from "../../lib/repo/attendance.ts";
import { getPartyTradeBalance, ledgerRepo, listLedgerForParty } from "../../lib/repo/ledger.ts";
import { bankLedgerRepo, banksRepo, getBankSummaries } from "../../lib/repo/banks.ts";
import { localDate } from "../../lib/localDate.ts";
import { BUSINESS_TYPES } from "../../config/businessTypes.ts";
import { join, ONCE_AUDIT, websiteModule, type S } from "./website-module";
import { moreCommonPages } from "./common-more";
import { auditPages } from "./common-audit";
import { invoicePages } from "./common-invoice";
import { dmy, more, num, pick, rs, shown, str, strOrNull, type Page, type Row, type Screen } from "./types";

const matches = (q: string | undefined, ...texts: (string | null | undefined)[]) => {
  const t = (q ?? "").trim().toLowerCase();
  return !t || texts.some((x) => x?.toLowerCase().includes(t));
};
const byName = <T extends { name: string }>(list: T[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));

// ── Employee ledger ──

async function employee(id: string) {
  const person = await staffRepo.get(id);
  if (!person) throw new Error("Employee not found.");
  const [entries, trade] = await Promise.all([listLedgerForParty("staff", id), getPartyTradeBalance("staff", id)]);
  const opening = Number(person.opening_balance) || 0;
  const balance = opening + trade - entries.reduce((t, e) => t + Number(e.paid_amount), 0);
  return { person, entries, opening, balance };
}

const ledger: Page<S> = {
  menu: "/staff/ledger",
  async view(_s, params): Promise<Screen> {
    if (params.id) {
      const { person, entries, opening, balance } = await employee(params.id);
      return {
        title: person.name,
        actions: [{
          label: "Adjustment", icon: "money", op: "adjust", args: { id: person.id }, fields: [
            { key: "amount", label: "Paid amount", type: "number", required: true },
            { key: "method", label: "Paid by", type: "choice", value: "Cash", options: pick({ Cash: "Cash", Bank: "Bank" }) },
            { key: "comment", label: "Comment", type: "text" },
          ],
        }],
        sections: [
          { figures: [{ label: "Opening balance", value: rs(opening) }, { label: "Current balance", value: rs(balance), strong: true }] },
          {
            title: "Ledger", note: more(entries), empty: "No entries yet.",
            rows: shown(entries).map((e): Row => ({ title: e.comment || (e.balance_type === "adjustment" ? "Adjustment" : e.balance_type), detail: join(dmy(e.date), e.payment_method), amount: rs(e.paid_amount) })),
          },
        ],
      };
    }
    const list = byName(await staffRepo.list()).filter((p) => matches(params.q, p.name, p.phone));
    return {
      title: "Employee Ledger", search: "Search name or phone",
      sections: [{
        note: more(list), empty: "No employees. Add them in Staff Details.",
        rows: shown(list).map((p): Row => ({ title: p.name, detail: p.phone ?? undefined, open: { page: "/staff/ledger", params: { id: p.id } } })),
      }],
    };
  },
  ops: {
    adjust: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        const { person } = await employee(str(a.id));
        const amount = num(v.amount);
        if (!amount) throw new Error("Enter the amount.");
        await ledgerRepo.create({
          party_type: "staff", party_id: person.id, date: localDate(), invoice_no: null, balance_type: "adjustment",
          payment_method: str(v.method) === "Bank" ? "Bank" : "Cash", paid_amount: amount, comment: strOrNull(v.comment), sms_sent: 0,
        });
        return { message: "Adjustment saved." };
      },
    },
  },
};

// ── Attendance ──

const minutes = (t: string) => { const m = /^(\d{1,2}):(\d{2})/.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

const attendance: Page<S> = {
  menu: "/staff/attendance",
  async view(s, params): Promise<Screen> {
    const month = params.month || s.today.slice(0, 7);
    const [all, staff] = await Promise.all([
      attendanceRepo.list({ where: "date >= ? AND date <= ?", params: [`${month}-01`, `${month}-31`], orderBy: "date DESC" }),
      staffRepo.list(),
    ]);
    const names = new Map(staff.map((p) => [p.id, p.name]));
    const list = all.filter((r) => matches(params.q, names.get(r.staff_id)));
    return {
      title: "Attendance", search: "Search employee",
      filters: [{ key: "month", label: "Month", type: "month", value: month }],
      actions: staff.length ? [{
        label: "Add attendance", icon: "add", op: "add", fields: [
          { key: "staff", label: "Employee", type: "choice", required: true, options: byName(staff).map((p) => ({ value: p.id, label: p.name })) },
          { key: "date", label: "Date", type: "date", value: s.today, required: true },
          { key: "time_in", label: "Time in", type: "time", required: true },
          { key: "time_out", label: "Time out", type: "time" },
        ],
      }] : [],
      sections: [{
        figures: [{ label: "Entries", value: String(list.length) }, { label: "Total hours", value: list.reduce((t, r) => t + Number(r.hours), 0).toFixed(2), strong: true }],
        note: more(list), empty: staff.length ? "No attendance in this month." : "No employees. Add them in Staff Details.",
        rows: shown(list).map((r): Row => ({ title: names.get(r.staff_id) ?? "—", detail: join(dmy(r.date), `In ${r.time_in ?? "—"}`, `Out ${r.time_out ?? "—"}`), amount: `${Number(r.hours).toFixed(2)} h` })),
      }],
    };
  },
  ops: {
    add: {
      once: ONCE_AUDIT,
      async run(_s, _a, v) {
        const person = await staffRepo.get(str(v.staff));
        if (!person) throw new Error("Choose the employee.");
        const date = str(v.date), timeIn = str(v.time_in), timeOut = str(v.time_out);
        if (!date) throw new Error("Choose the date.");
        const from = minutes(timeIn);
        if (from == null) throw new Error("Enter the time in.");
        const to = timeOut ? minutes(timeOut) : null;
        if (to != null && to <= from) throw new Error("Time out must be after time in.");
        await attendanceRepo.create({ staff_id: person.id, date, time_in: timeIn, time_out: timeOut || null, hours: to == null ? 0 : Math.round(((to - from) / 60) * 100) / 100 });
        return { message: "Attendance saved." };
      },
    },
  },
};

// ── Banks ──

const statement: Page<S> = {
  menu: "/banks/statement",
  async view(_s, params): Promise<Screen> {
    if (params.bank) {
      const bank = await banksRepo.get(params.bank);
      if (!bank) throw new Error("Bank not found.");
      const entries = await bankLedgerRepo.list({ where: "bank_id = ?", params: [bank.id], orderBy: "date DESC" });
      const total = (kind: string) => entries.filter((e) => e.transaction_type === kind).reduce((t, e) => t + Number(e.amount), 0);
      const opening = Number(bank.opening_balance) || 0, deposit = total("deposit"), withdraw = total("withdraw");
      return {
        title: bank.name,
        actions: [{
          label: "Add entry", icon: "add", op: "add", args: { bank: bank.id }, fields: [
            { key: "kind", label: "Transaction", type: "choice", value: "deposit", options: pick({ deposit: "Deposit", withdraw: "Withdraw" }) },
            { key: "amount", label: "Amount", type: "number", required: true },
            { key: "slip_no", label: "Slip no", type: "text" },
            { key: "description", label: "Description", type: "text" },
          ],
        }],
        sections: [
          { figures: [{ label: "Opening", value: rs(opening) }, { label: "Deposit", value: rs(deposit) }, { label: "Withdraw", value: rs(withdraw) }, { label: "Closing", value: rs(opening + deposit - withdraw), strong: true }] },
          {
            title: "Statement", note: more(entries), empty: "No entries yet.",
            rows: shown(entries).map((e): Row => ({
              title: e.description || (e.transaction_type === "deposit" ? "Deposit" : "Withdraw"), detail: join(dmy(e.date), e.slip_no && `Slip ${e.slip_no}`),
              amount: `${e.transaction_type === "withdraw" ? "-" : ""}${rs(e.amount)}`,
              pill: e.transaction_type === "deposit" ? { text: "Deposit", tone: "good" } : { text: "Withdraw", tone: "bad" },
            })),
          },
        ],
      };
    }
    const banks = byName(await banksRepo.list()).filter((b) => matches(params.q, b.name, b.address));
    return {
      title: "Bank Statement", search: "Search bank",
      sections: [{ empty: "No banks added yet.", rows: banks.map((b): Row => ({ title: b.name, detail: join(b.account_no, b.address) || undefined, open: { page: "/banks/statement", params: { bank: b.id } } })) }],
    };
  },
  ops: {
    add: {
      once: ONCE_AUDIT,
      async run(_s, a, v) {
        const bank = await banksRepo.get(str(a.bank));
        if (!bank) throw new Error("Bank not found.");
        const amount = num(v.amount);
        if (!(amount > 0)) throw new Error("Enter an amount above zero.");
        await bankLedgerRepo.create({ bank_id: bank.id, date: localDate(), transaction_type: str(v.kind) === "withdraw" ? "withdraw" : "deposit", slip_no: strOrNull(v.slip_no), amount, description: strOrNull(v.description) });
        return { message: "Entry saved." };
      },
    },
  },
};

const summary: Page<S> = {
  menu: "/banks/summary",
  async view(s): Promise<Screen> {
    const rows = await getBankSummaries();
    const total = (k: "deposit" | "withdraw" | "balance") => rows.reduce((t, r) => t + Number(r[k]), 0);
    return {
      title: "Bank Summary",
      sections: [
        { figures: [{ label: "Deposit", value: rs(total("deposit")) }, { label: "Withdraw", value: rs(total("withdraw")) }, { label: "Balance", value: rs(total("balance")), strong: true }] },
        {
          empty: "No banks added yet.",
          rows: rows.map((r): Row => ({
            title: r.name, detail: `In ${rs(r.deposit)} · Out ${rs(r.withdraw)}`, amount: rs(r.balance),
            open: s.has("/banks/statement") ? { page: "/banks/statement", params: { bank: r.id } } : undefined,
          })),
        },
      ],
    };
  },
};

export const commonPages: Record<string, Page<S>> = {
  "/staff/ledger": ledger,
  "/staff/attendance": attendance,
  "/banks/statement": statement,
  "/banks/summary": summary,
  ...moreCommonPages,
  ...auditPages,
  ...invoicePages,
};

/** Business types whose menu has Products > Assign To Supplier and Flat Discounts. */
const PRODUCT_TOOLS = new Set(["retail_pharmacy", "medical_store", "hospital_pharmacy", "general_store", "contractor", "hospital", "mobile_shop", "cloth_store"]);

export const commonModules = BUSINESS_TYPES.map((t) => websiteModule(
  t.id,
  Object.fromEntries(Object.entries(commonPages).filter(([path]) =>
    (PRODUCT_TOOLS.has(t.id) || !path.startsWith("/products/")) &&
    // A distributor and a restaurant bill from their own screens.
    (!["distributor", "restaurant"].includes(t.id) || !path.startsWith("/invoices/")))),
));
