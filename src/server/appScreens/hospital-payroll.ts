/** A hospital's salaries and doctors' payments as the Android app's own screens:
 * the month's pay of each employee (worked out from the staff record), saving it,
 * and recording payments. The website's own functions (lib/repo/hospitalPayroll.ts,
 * lib/hospitalPayroll.ts) do every calculation, check and save, including who may. */
import {
  doctorPayrollSummary, listPayrollPayments, listPayrollRecords, listPayrollStaff, recordPayrollPayment, savePayrollRecord,
} from "../../lib/repo/hospitalPayroll.ts";
import { calculateMonthlySalary, isPayrollDate } from "../../lib/hospitalPayroll.ts";
import { designation, staffGroup, staffRoles } from "../../config/hospitalStaff.ts";
import type { Staff } from "../../lib/types.ts";
import { localDate } from "../../lib/localDate.ts";
import { join, ONCE_AUDIT, type S } from "./website-module";
import { dmy, more, num, rs, shown, str, strOrNull, type Page, type Row, type Tone } from "./types";

const monthName = (ym: string) => new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(`${ym}-01T12:00:00Z`));
const isDoctor = (s: Staff) => staffRoles(s).some((role) => staffGroup(role) === "doctors");
const PAY: Record<string, { text: string; tone: Tone }> = { paid: { text: "Paid", tone: "good" }, partial: { text: "Part paid", tone: "warn" }, unpaid: { text: "Unpaid", tone: "bad" } };

function estimate(staff: Staff, ym: string, overtimeHours = 0, deductions = 0) {
  if (!staff.date_of_joining || !isPayrollDate(staff.date_of_joining)) throw new Error("A valid joining date is required.");
  if (staff.working_hours_per_day == null || staff.sunday_off == null || staff.overtime_multiplier == null) throw new Error("The working schedule and overtime multiplier are required.");
  const [year, month] = ym.split("-").map(Number);
  return calculateMonthlySalary({
    year, month, basicPay: staff.basic_pay, hoursPerDay: staff.working_hours_per_day, sundayOff: staff.sunday_off === 1, overtimeMultiplier: staff.overtime_multiplier,
    joinedOn: staff.date_of_joining, overtimeHours, deductions, shares: 0,
  });
}

function payrollPage(menu: string, title: string, kind: "staff" | "doctors"): Page<S> {
  return {
    menu,
    async view(_s, params) {
      const ym = isPayrollDate(`${params.month}-01`) ? params.month : localDate().slice(0, 7);
      const [year] = ym.split("-").map(Number);
      const t = (params.q ?? "").toLowerCase();
      const [staff, records] = await Promise.all([listPayrollStaff(), listPayrollRecords(monthName(ym), year)]);
      const list = staff.filter((x) => isDoctor(x) === (kind === "doctors") && `${x.name} ${x.employee_id ?? ""} ${x.department ?? ""}`.toLowerCase().includes(t));
      const payable = records.reduce((a, r) => a + (Number(r.payable_salary) || 0), 0), paid = records.reduce((a, r) => a + (Number(r.paid_salary) || 0), 0);
      return {
        title, search: "Name, employee ID or department", refresh: 120,
        filters: [{ key: "month", label: "Month", type: "month", value: ym }],
        sections: [
          { figures: [{ label: "Saved payroll", value: String(records.length) }, { label: "Payable", value: rs(payable), strong: true }, { label: "Paid", value: rs(paid) }, { label: "Left to pay", value: rs(Math.round((payable - paid) * 100) / 100), strong: payable - paid > 0.5 }] },
          {
            note: more(list) ?? "Estimates use each staff record's basic pay and schedule.", empty: "No matching staff.",
            rows: shown(list).map((x): Row => {
              const rec = records.find((r) => r.staff_id === x.id);
              let est = "";
              let problem: string | null = null;
              try { est = rs(estimate(x, ym).basic); } catch (e) { problem = e instanceof Error ? e.message : String(e); }
              const balance = rec ? Math.round((Number(rec.payable_salary) - Number(rec.paid_salary)) * 100) / 100 : 0;
              return {
                title: x.name, detail: join(designation(x.staff_category)?.label ?? x.designation, x.department, rec ? `Slip ${rec.slip_no ?? ""}` : problem ?? `Basic for the month ${est}`, rec && balance > 0.004 && `Left to pay ${rs(balance)}`),
                amount: rec ? rs(rec.payable_salary) : undefined, pill: rec ? PAY[rec.pay_status ?? "unpaid"] : undefined,
                actions: [
                  ...(problem ? [] : [{
                    label: rec ? "Update salary" : "Prepare salary", icon: "edit" as const, op: "prepare", args: { id: x.id, month: ym },
                    fields: [
                      { key: "hours", label: "Overtime hours", type: "number" as const, value: rec?.overtime_hours ?? 0 }, { key: "deductions", label: "Deductions (Rs)", type: "number" as const, value: rec?.deduction ?? 0 },
                      { key: "shares", label: "Shares / incentive (Rs)", type: "number" as const, value: rec ? (rec.shares ?? rec.incentive ?? 0) : "", help: kind === "doctors" ? "Left empty, a doctor's share of the month's earnings is used." : undefined },
                      { key: "method", label: "Pay by", type: "choice" as const, value: rec?.payment_method ?? "Cash", options: [{ value: "Cash", label: "Cash" }, { value: "Bank", label: "Bank" }] },
                    ],
                  }]),
                  ...(rec && balance > 0.004 ? [{
                    label: "Record payment", icon: "money" as const, op: "pay", args: { id: rec.id },
                    fields: [
                      { key: "amount", label: `Amount (left ${rs(balance)})`, type: "number" as const, value: balance, required: true },
                      { key: "method", label: "How", type: "choice" as const, value: rec.payment_method ?? "Cash", required: true, options: [{ value: "Cash", label: "Cash" }, { value: "Bank", label: "Bank" }] },
                      { key: "date", label: "Date", type: "date" as const, value: localDate(), required: true }, { key: "reference", label: "Reference", type: "text" as const }, { key: "notes", label: "Notes", type: "text" as const },
                    ],
                  }] : []),
                  ...(rec ? [{ label: "Payments made", icon: "check" as const, open: { page: menu, params: { month: ym, history: rec.id } } }] : []),
                ],
              };
            }),
          },
          ...(params.history ? [{
            title: "Payments made", empty: "No payments yet.",
            rows: (await listPayrollPayments(params.history)).map((p): Row => ({ title: dmy(p.paid_at), detail: join(p.method, p.reference, p.notes, p.paid_by_name), amount: rs(p.amount) })),
          }] : []),
        ],
      };
    },
    ops: {
      prepare: {
        async run(_s, a, v) {
          const ym = str(a.month);
          const staff = (await listPayrollStaff()).find((x) => x.id === str(a.id));
          if (!staff) throw new Error("Staff member not found.");
          const hours = num(v.hours), deductions = num(v.deductions);
          const e = estimate(staff, ym, hours, deductions);
          let shares = str(v.shares) === "" ? null : num(v.shares);
          if (shares === null) {
            const [year, month] = ym.split("-").map(Number);
            const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
            shares = kind === "doctors" ? (await doctorPayrollSummary(staff.id, { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, "0")}` })).total : 0;
          }
          const payable = Math.round((e.basic + e.overtime - e.deductions + shares) * 100) / 100;
          const [year] = ym.split("-").map(Number);
          const existing = (await listPayrollRecords(monthName(ym), year)).find((r) => r.staff_id === staff.id);
          const saved = await savePayrollRecord({
            staffId: staff.id, month: monthName(ym), year, basic: e.basic, overtimeHours: hours, overtimePay: e.overtime, deductions: e.deductions, shares, payable, paid: existing?.paid_salary ?? 0, paymentMethod: str(v.method) || "Cash",
          });
          return { message: `Salary ${saved.slip_no ?? ""} saved: payable ${rs(saved.payable_salary)}.` };
        },
      },
      pay: {
        once: ONCE_AUDIT,
        async run(_s, a, v) {
          await recordPayrollPayment({ salaryId: str(a.id), amount: num(v.amount), method: str(v.method), date: str(v.date), reference: strOrNull(v.reference), notes: strOrNull(v.notes) });
          return { message: "Payment recorded." };
        },
      },
    },
  };
}

export const hospitalPayrollPages = {
  "/hospital/finance/salaries": payrollPage("/hospital/finance/salaries", "Salaries", "staff"),
  "/hospital/hr/salaries": payrollPage("/hospital/hr/salaries", "Salaries", "staff"),
  "/hospital/finance/doctors-payments": payrollPage("/hospital/finance/doctors-payments", "Doctors Payments", "doctors"),
  "/hospital/hr/doctors-payments": payrollPage("/hospital/hr/doctors-payments", "Doctors Payments", "doctors"),
};
