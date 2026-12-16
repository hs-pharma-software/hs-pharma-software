/** Who owes the business, for every business type. */
import { dbSelect } from "../db";
import { requireCurrentTenantId } from "../repo/base";
import { familyOf, type Family } from "./family";
import { useAuthStore } from "@/store/authStore";

export interface Due {
  /** Stable for the same person, to remember when they were reminded. */
  id: string;
  name: string;
  phone: string | null;
  balance: number;
  /** The oldest unpaid bill's date, when the balance comes from bills. */
  since: string | null;
  /** What it is for (a booking, unpaid bills). */
  about: string;
}

interface Row { id: string; name: string | null; phone: string | null; balance: number | null; since?: string | null; about?: string | null }

const round = (v: number) => Math.round(v * 100) / 100;
const tidy = (rows: Row[], about: string): Due[] => rows
  .map((r) => ({ id: String(r.id), name: r.name?.trim() || "Unnamed", phone: r.phone?.trim() || null, balance: round(Number(r.balance) || 0), since: r.since?.slice(0, 10) ?? null, about: r.about ?? about }))
  .filter((d) => d.balance >= 1)
  .sort((a, b) => b.balance - a.balance);

/** Saved customers of a shop: opening balance, plus unpaid bills, less what they paid. */
async function retailCustomers(t: string): Promise<Due[]> {
  const rows = await dbSelect<Row>(
    `SELECT c.id, c.name, c.phone,
       COALESCE(c.opening_balance, 0) + COALESCE(b.owed, 0) - COALESCE(a.paid, 0) AS balance, b.since
     FROM customers c
     LEFT JOIN (SELECT customer_id, SUM(CASE WHEN is_return = 0 THEN balance ELSE -balance END) AS owed,
                       MIN(CASE WHEN is_return = 0 AND balance > 0 THEN date END) AS since
                FROM invoices WHERE tenant_id = ? AND deleted_at IS NULL AND COALESCE(is_quotation, 0) = 0 AND customer_id IS NOT NULL GROUP BY customer_id) b ON b.customer_id = c.id
     LEFT JOIN (SELECT party_id, SUM(paid_amount) AS paid FROM ledger_adjustments WHERE tenant_id = ? AND deleted_at IS NULL AND party_type = 'customer' GROUP BY party_id) a ON a.party_id = c.id
     WHERE c.tenant_id = ? AND c.deleted_at IS NULL`,
    [t, t, t]
  );
  return tidy(rows, "account balance");
}

/** Whether bills may be matched to patients: only hospital kinds keep them, and
 * the server refuses hospital records to staff with no hospital section. */
export function maySeePatients(family: Family): boolean {
  if (family !== "hospital" && family !== "radiology") return false;
  const user = useAuthStore.getState().currentUser;
  return !(user?.role === "staff" && Array.isArray(user.permissions)) || user.permissions.some((p) => p.startsWith("hospital_"));
}

/** Unpaid bills of people without a saved account: patients, walk-in customers. */
async function unpaidBills(t: string, includeSaved: boolean, patients: boolean): Promise<Due[]> {
  const patient = (column: "name" | "phone") => (patients ? `NULLIF(TRIM(hp.${column}), ''), ` : "");
  const rows = await dbSelect<Row>(
    `SELECT 'bill:' || LOWER(TRIM(x.name)) || '|' || COALESCE(x.phone, '') AS id, MIN(x.name) AS name, x.phone,
       SUM(x.balance) AS balance, MIN(CASE WHEN x.balance > 0 THEN x.date END) AS since
     FROM (
       SELECT COALESCE(${patient("name")}NULLIF(TRIM(i.customer_name), ''), c.name) AS name,
              COALESCE(${patient("phone")}NULLIF(TRIM(i.customer_phone), ''), c.phone) AS phone,
              CASE WHEN i.is_return = 0 THEN i.balance ELSE -i.balance END AS balance, i.date
       FROM invoices i
       LEFT JOIN customers c ON c.id = i.customer_id AND c.tenant_id = i.tenant_id
       ${patients ? `LEFT JOIN hospital_episodes e ON e.id = i.hospital_episode_id AND e.tenant_id = i.tenant_id
       LEFT JOIN hospital_patients hp ON hp.id = e.patient_id AND hp.tenant_id = i.tenant_id` : ""}
       WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND COALESCE(i.is_quotation, 0) = 0 AND COALESCE(i.is_memorized, 0) = 0
         ${includeSaved ? "" : "AND i.customer_id IS NULL"}
     ) x
     WHERE x.name IS NOT NULL AND LOWER(x.name) <> 'walk-in'
     GROUP BY LOWER(TRIM(x.name)), x.phone
     HAVING SUM(x.balance) >= 1`,
    [t]
  );
  return tidy(rows, "unpaid bills");
}

async function distributorCustomers(t: string): Promise<Due[]> {
  const rows = await dbSelect<Row>(
    `SELECT c.id, c.business_name AS name, c.mobile AS phone,
       COALESCE(c.opening_balance, 0) + COALESCE(d.owed, 0) - COALESCE(x.paid, 0) AS balance, d.since
     FROM dist_customers c
     LEFT JOIN (SELECT party_id, SUM(CASE WHEN doc_type = 'sale' THEN total + wht_amount ELSE -(total + wht_amount) END) AS owed,
                       MIN(CASE WHEN doc_type = 'sale' AND balance > 0 THEN date END) AS since
                FROM dist_docs WHERE tenant_id = ? AND deleted_at IS NULL AND doc_type IN ('sale', 'sale_return') GROUP BY party_id) d ON d.party_id = c.id
     LEFT JOIN (SELECT party_id, SUM(amount) AS paid FROM dist_payments WHERE tenant_id = ? AND deleted_at IS NULL AND party_type = 'customer' GROUP BY party_id) x ON x.party_id = c.id
     WHERE c.tenant_id = ? AND c.deleted_at IS NULL`,
    [t, t, t]
  );
  return tidy(rows, "account balance");
}

async function electricCustomers(t: string): Promise<Due[]> {
  const rows = await dbSelect<Row>(
    `SELECT c.id, c.name, c.phone,
       COALESCE(c.opening_balance, 0) * (CASE WHEN c.balance_type = 'payable' THEN -1 ELSE 1 END) + COALESCE(d.owed, 0) - COALESCE(x.paid, 0) AS balance, d.since
     FROM customers c
     LEFT JOIN (SELECT party_id, SUM(CASE WHEN doc_type = 'sale' THEN total ELSE -total END) AS owed,
                       MIN(CASE WHEN doc_type = 'sale' AND balance > 0 THEN date END) AS since
                FROM es_docs WHERE tenant_id = ? AND deleted_at IS NULL AND doc_type IN ('sale', 'sale_return') GROUP BY party_id) d ON d.party_id = c.id
     LEFT JOIN (SELECT party_id, SUM(amount) AS paid FROM es_payments WHERE tenant_id = ? AND deleted_at IS NULL AND party_type = 'customer' GROUP BY party_id) x ON x.party_id = c.id
     WHERE c.tenant_id = ? AND c.deleted_at IS NULL`,
    [t, t, t]
  );
  return tidy(rows, "account balance");
}

async function restaurantDues(t: string, today: string): Promise<Due[]> {
  const rows = await dbSelect<Row>(
    `SELECT 'order:' || COALESCE(customer_phone, '') || '|' || LOWER(TRIM(COALESCE(customer_name, ''))) AS id, MIN(customer_name) AS name, customer_phone AS phone,
       SUM(total - paid) AS balance, MIN(substr(opened_at, 1, 10)) AS since
     FROM rest_orders
     WHERE tenant_id = ? AND deleted_at IS NULL AND status <> 'cancelled' AND refund_of IS NULL AND total - paid >= 1
       AND substr(opened_at, 1, 10) < ? AND TRIM(COALESCE(customer_phone, '') || COALESCE(customer_name, '')) <> ''
     GROUP BY customer_phone, LOWER(TRIM(COALESCE(customer_name, '')))`,
    [t, today]
  );
  return tidy(rows, "unpaid orders");
}

async function bookingDues(t: string): Promise<Due[]> {
  const rows = await dbSelect<Row>(
    `SELECT b.id, b.customer_name AS name, b.mobile AS phone, b.total - b.paid AS balance, b.event_date AS since,
       'booking ' || b.booking_no || ' on ' || substr(b.event_date, 1, 10) AS about
     FROM banquet_bookings b WHERE b.tenant_id = ? AND b.deleted_at IS NULL AND b.status <> 'cancelled' AND b.total - b.paid >= 1`,
    [t]
  );
  return tidy(rows, "booking balance");
}

export async function receivables(typeId: string, today: string): Promise<Due[]> {
  const t = requireCurrentTenantId();
  switch (familyOf(typeId)) {
    case "distributor": return distributorCustomers(t);
    case "electric": return electricCustomers(t);
    case "restaurant": return restaurantDues(t, today);
    case "banquet": return bookingDues(t);
    case "retail": {
      const [saved, walkIn] = await Promise.all([retailCustomers(t), unpaidBills(t, false, false)]);
      return [...saved, ...walkIn].sort((a, b) => b.balance - a.balance);
    }
    default: return unpaidBills(t, true, maySeePatients(familyOf(typeId)));
  }
}

/** Where each business type's reminder screen is (and the section that guards it). */
export const REMINDER_PAGE: Record<string, string> = {
  retail: "/customers/reminders", distributor: "/dist/reminders", electric: "/electric/reminders", restaurant: "/restaurant/reminders",
  hospital: "/hospital/finance/reminders", clinic: "/clinic/reminders", lab: "/lab/reminders", radiology: "/hospital/finance/reminders", banquet: "/banquet/reminders",
};

export const DEFAULT_MESSAGE = "Assalam o Alaikum {name}, this is a friendly reminder from {business}: Rs {amount} is due ({about}). Kindly arrange the payment. JazakAllah.";

export function reminderText(template: string, d: Due, business: string): string {
  return (template.trim() || DEFAULT_MESSAGE)
    .replaceAll("{name}", d.name)
    .replaceAll("{amount}", Math.round(d.balance).toLocaleString("en-PK"))
    .replaceAll("{about}", d.about)
    .replaceAll("{business}", business);
}
