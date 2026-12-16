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

export interface InvoiceStamp {
  design: string;
  company: string;
  address: string;
  details: string;
  nameFont: number;
  detailsFont: number;
  ink: string;
}

export function stampDesign(id: string) {
  return STAMP_DESIGNS.find((design) => design.id === id) ?? STAMP_DESIGNS[0];
}

export function newInvoiceStamp(company: string, address = "", details = ""): InvoiceStamp {
  const design = STAMP_DESIGNS[0];
  return { design: design.id, company: company.slice(0, 80), address: address.slice(0, 120), details: details.slice(0, 80), nameFont: design.nameFont, detailsFont: 6, ink: design.ink };
}

const KEY = "print_invoice_stamp";

export async function loadInvoiceStamp(tenantId?: string): Promise<InvoiceStamp | null> {
  const raw = await getSetting(KEY, tenantId);
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as InvoiceStamp | null;
    if (!saved || typeof saved.company !== "string" || !saved.company.trim()) return null;
    const company = saved.company;
    const base = newInvoiceStamp(company, typeof saved.address === "string" ? saved.address : "", typeof saved.details === "string" ? saved.details : "");
    const design = stampDesign(saved.design);
    return {
      ...base,
      design: design.id,
      nameFont: STAMP_FONTS[saved.nameFont] ? saved.nameFont : design.nameFont,
      detailsFont: STAMP_FONTS[saved.detailsFont] ? saved.detailsFont : base.detailsFont,
      ink: /^#[0-9a-f]{6}$/i.test(saved.ink) ? saved.ink : design.ink,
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
