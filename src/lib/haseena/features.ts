/** Which new feature suits which kind of business, in one place: the menu, the
 * screens and the counter all ask here. */
import { businessType } from "@/config/businessTypes";

/** Shops whose menu has the shared Customers section. */
export const SHOP_TYPES = ["retail_pharmacy", "medical_store", "hospital_pharmacy", "general_store", "mobile_shop", "cloth_store"];

/** Reminders on the shared Customers pages: the shops, and contractors (who bill
 * customers). A restaurant has its own reminders under its own section. */
export const SHARED_REMINDER_TYPES = [...SHOP_TYPES, "contractor"];

/** Loyalty points are for selling to returning customers: not contract work, and
 * not for patients or event bookings. */
export const LOYALTY_TYPES = [...SHOP_TYPES, "electronics_solar", "distributor", "restaurant"];

export const suitsLoyalty = (typeId: string | null | undefined): boolean => LOYALTY_TYPES.includes(businessType(typeId).id);
