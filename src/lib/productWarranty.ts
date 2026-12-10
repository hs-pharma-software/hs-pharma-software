export const WARRANTY_ACTION = "invoice.product_warranty";
export const WARRANTY_UNITS = ["days", "months", "years"] as const;
export type WarrantyUnit = (typeof WARRANTY_UNITS)[number];
export const WARRANTY_LOGO_LIMIT = 1024 * 1024;

export interface WarrantyDetails {
  productName: string;
  dealer: string;
  statement: string;
  companyLogo: string;
  model: string;
  serialNo: string;
  period: number;
  unit: WarrantyUnit;
  start: string;
  end: string;
}

export interface WarrantySummary {
  id: string;
  purchaseNo: string;
  productName: string;
  serialNo: string;
}

export interface ProductWarranty extends WarrantyDetails, WarrantySummary {}

export function warrantyEnd(start: string, period: number, unit: WarrantyUnit): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || start < "0001-01-01" ||
      !Number.isInteger(period) || period < 1 || period > 99_999) return null;
  const date = new Date(start + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== start) return null;
  if (unit === "days") {
    date.setUTCDate(date.getUTCDate() + period);
  } else {
    const day = date.getUTCDate();
    const months = unit === "years" ? period * 12 : period;
    date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  }
  return Number.isFinite(date.getTime()) && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : null;
}

export function warrantyPeriod(period: number, unit: WarrantyUnit): string {
  return `${period} ${period === 1 ? unit.slice(0, -1) : unit}`;
}
