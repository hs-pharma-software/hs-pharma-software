import { getSetting, setSetting } from "./repo/settings";

export const STAMP_FONTS = [
  ["Classic serif", "Georgia, serif"],
  ["Formal serif", "'Times New Roman', serif"],
  ["Book serif", "'Palatino Linotype', Palatino, serif"],
  ["Copperplate", "Copperplate, Georgia, serif"],
  ["Script", "'Segoe Script', 'Brush Script MT', cursive"],
  ["Bold sans", "'Arial Black', Arial, sans-serif"],
  ["Clean sans", "Arial, sans-serif"],
  ["Humanist sans", "Verdana, sans-serif"],
  ["Compact sans", "'Arial Narrow', Arial, sans-serif"],
  ["Monospace", "'Courier New', monospace"],
] as const;

type Shape = "circle" | "oval" | "rectangle" | "rounded" | "square";
type Border = "solid" | "double" | "dashed" | "dotted";
type Design = { id: string; label: string; shape: Shape; border: Border; ink: string; nameFont: number; uppercase?: boolean };

export const STAMP_DESIGNS: readonly Design[] = [
  { id: "classic-seal", label: "Classic Seal", shape: "circle", border: "double", ink: "#183b71", nameFont: 0, uppercase: true },
  { id: "registry", label: "Registry Seal", shape: "circle", border: "solid", ink: "#23272f", nameFont: 3, uppercase: true },
  { id: "heritage", label: "Heritage Seal", shape: "circle", border: "dashed", ink: "#672938", nameFont: 2 },
  { id: "emerald", label: "Emerald Seal", shape: "circle", border: "dotted", ink: "#145c42", nameFont: 5 },
  { id: "signature", label: "Signature Seal", shape: "circle", border: "solid", ink: "#493772", nameFont: 4 },
  { id: "estate", label: "Estate Oval", shape: "oval", border: "double", ink: "#68362b", nameFont: 2 },
  { id: "merchant", label: "Merchant Oval", shape: "oval", border: "solid", ink: "#173f53", nameFont: 3, uppercase: true },
  { id: "studio", label: "Studio Oval", shape: "oval", border: "dotted", ink: "#69406e", nameFont: 4 },
  { id: "ledger", label: "Ledger Frame", shape: "rectangle", border: "double", ink: "#193e72", nameFont: 1, uppercase: true },
  { id: "office", label: "Office Frame", shape: "rectangle", border: "solid", ink: "#20242a", nameFont: 5, uppercase: true },
  { id: "dispatch", label: "Dispatch Frame", shape: "rectangle", border: "dashed", ink: "#65452d", nameFont: 9, uppercase: true },
  { id: "trade", label: "Trade Frame", shape: "rectangle", border: "dotted", ink: "#1b5c54", nameFont: 8 },
  { id: "charter", label: "Charter Frame", shape: "rectangle", border: "double", ink: "#6c263a", nameFont: 0 },
  { id: "modern", label: "Modern Frame", shape: "rounded", border: "solid", ink: "#184e69", nameFont: 6 },
  { id: "atelier", label: "Atelier Frame", shape: "rounded", border: "double", ink: "#53406c", nameFont: 4 },
  { id: "express", label: "Express Frame", shape: "rounded", border: "dashed", ink: "#24533e", nameFont: 5, uppercase: true },
  { id: "foundry", label: "Foundry Square", shape: "square", border: "double", ink: "#293b52", nameFont: 3, uppercase: true },
  { id: "workshop", label: "Workshop Square", shape: "square", border: "solid", ink: "#763c28", nameFont: 8 },
  { id: "archive", label: "Archive Square", shape: "square", border: "dotted", ink: "#2d4142", nameFont: 9 },
  { id: "press", label: "Press Square", shape: "square", border: "dashed", ink: "#4f3246", nameFont: 1, uppercase: true },
];

export const STAMP_LIMITS = {
  box: { min: 60, max: 180 },
  angle: { min: -45, max: 45 },
  font: { min: 7, max: 32 },
};

export const STAMP_TEXT_FIELDS = [
  ["company", "Company name"],
  ["address", "Address"],
  ["details", "Other details"],
] as const;

export type StampTextField = typeof STAMP_TEXT_FIELDS[number][0];

export interface StampTextStyle {
  font: number;
  size: number;
  color: string | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

export interface InvoiceStamp {
  design: string;
  company: string;
  address: string;
  details: string;
  ink: string;
  width: number;
  height: number;
  angle: number;
  fitName: boolean;
  text: Record<StampTextField, StampTextStyle>;
}

export function stampDesign(id: string) {
  return STAMP_DESIGNS.find((design) => design.id === id) ?? STAMP_DESIGNS[0];
}

export function newInvoiceStamp(company: string, address = "", details = ""): InvoiceStamp {
  const design = STAMP_DESIGNS[0];
  const detailsStyle: StampTextStyle = { font: 6, size: 11, color: null, bold: false, italic: false, underline: false };
  return {
    design: design.id, company: company.slice(0, 120), address: address.slice(0, 120), details: details.slice(0, 80),
    ink: design.ink, width: 100, height: 100, angle: 0, fitName: true,
    text: {
      company: { ...detailsStyle, font: design.nameFont, size: 16, bold: true },
      address: { ...detailsStyle },
      details: { ...detailsStyle },
    },
  };
}

const KEY = "print_invoice_stamp";
const validColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

function bounded(value: unknown, limit: { min: number; max: number }, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(limit.max, Math.max(limit.min, Math.round(value))) : fallback;
}

function readTextStyle(saved: Partial<StampTextStyle> | undefined, base: StampTextStyle): StampTextStyle {
  const font = saved?.font;
  return {
    font: typeof font === "number" && Number.isInteger(font) && STAMP_FONTS[font] ? font : base.font,
    size: bounded(saved?.size, STAMP_LIMITS.font, base.size),
    color: validColor(saved?.color) ? saved.color : base.color,
    bold: typeof saved?.bold === "boolean" ? saved.bold : base.bold,
    italic: saved?.italic === true,
    underline: saved?.underline === true,
  };
}

export async function loadInvoiceStamp(tenantId?: string): Promise<InvoiceStamp | null> {
  const raw = await getSetting(KEY, tenantId);
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as (Partial<InvoiceStamp> & { nameFont?: number; detailsFont?: number }) | null;
    if (!saved || typeof saved.company !== "string" || !saved.company.trim()) return null;
    const company = saved.company;
    const base = newInvoiceStamp(company, typeof saved.address === "string" ? saved.address : "", typeof saved.details === "string" ? saved.details : "");
    const design = stampDesign(saved.design ?? base.design);
    return {
      ...base,
      design: design.id,
      ink: validColor(saved.ink) ? saved.ink : design.ink,
      width: bounded(saved.width, STAMP_LIMITS.box, base.width),
      height: bounded(saved.height, STAMP_LIMITS.box, base.height),
      angle: bounded(saved.angle, STAMP_LIMITS.angle, base.angle),
      fitName: saved.fitName !== false,
      text: {
        company: readTextStyle(saved.text?.company ?? { font: saved.nameFont }, { ...base.text.company, font: design.nameFont }),
        address: readTextStyle(saved.text?.address ?? { font: saved.detailsFont }, base.text.address),
        details: readTextStyle(saved.text?.details ?? { font: saved.detailsFont }, base.text.details),
      },
    };
  } catch {
    return null;
  }
}

export async function saveInvoiceStamp(stamp: InvoiceStamp, tenantId?: string): Promise<void> {
  const company = stamp.company.trim();
  if (!company) throw new Error("Enter the company name for the stamp.");
  await setSetting(KEY, JSON.stringify({ ...stamp, company, address: stamp.address.trim(), details: stamp.details.trim() }), tenantId);
}
