"use client";

import type { CSSProperties, ReactNode } from "react";
import QRCode from "react-qr-code";
import {
  PAPERS,
  blockText,
  type BlockConfig,
  type BlockId,
  type PrintStyle,
  type PrintTemplate,
} from "@/lib/printTemplates";
import type { RegNumber } from "@/lib/companyProfile";
import type { InvoiceAuthority } from "@/lib/praClient";
import type { InvoiceStamp } from "@/lib/invoiceStamp";
import { CompanyStamp } from "./CompanyStamp";

export interface PrintItem {
  id: string;
  name: string;
  hsCode: string | null;
  batch: string | null;
  qty: string;
  bonus: string | null;
  price: number;
  discountPct: number;
  taxPct: number;
  taxRs: number;
  total: number;
}

export interface PrintData {
  /** name "" = the business chose to leave its name off. */
  business: { name: string; address: string | null; phone: string | null; ntn: string | null; stn: string | null; pra: string | null; numbers?: RegNumber[] };
  logo: string | null;
  deliveryChallan?: boolean;
  printWithoutDate?: boolean;
  stamp?: InvoiceStamp | null;
  hideFbrBanner?: boolean;
  /** "INVOICE", "RECEIPT", "RETURN"... */
  title: string;
  number: string;
  returnOf: string | null;
  date: string;
  payment: string;
  invoiceType: string | null;
  salesman: string | null;
  customer: { name: string; phone: string | null; ntn: string | null; address: string | null; /** Narcotics: the prescribing doctor. */ doctor?: string | null };
  items: PrintItem[];
  /** total = gross before discount and tax; discount = line + bill discount. */
  totals: { total: number; discount: number; tax: number; charges: number; payable: number; paid: number; balance: number };
  note: string | null;
  /** Medicine invoices: the drug-sale warranty, printed in the note section. */
  warranty?: string | null;
  fbrInvoiceNo: string | null;
  /** PRA eIMS (Punjab services): only once PRA accepted the invoice. qrUrl: the verification link (Tech. Spec. v1.2 FAQ 4). */
  pra?: { fiscalNo: string; qrUrl: string; pntn?: string | null } | null;
  /** Contractors: the tax authority this invoice is for, shown as a band above the title. */
  authority?: InvoiceAuthority | null;
}

/** FBR green, PRA blue; on a thermal receipt the band is black and the wording tells them apart. */
function AuthorityBand({ a, thermal }: { a: InvoiceAuthority; thermal: boolean }) {
  const color = thermal ? "#000000" : a.kind === "fbr" ? "#006633" : "#1d4ed8";
  const exact: CSSProperties = { WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" };
  return (
    <div style={{ ...exact, display: "flex", alignItems: "center", gap: 10, marginBottom: 8, padding: "6px 10px", border: `1.5px solid ${color}`, borderLeft: `7px solid ${color}`, borderRadius: 6, background: thermal ? "#fff" : tint(color, 0.06) }}>
      <div style={{ flex: "none", width: 44, height: 44, borderRadius: "50%", border: `2px solid ${color}`, outline: `1px solid ${color}`, outlineOffset: 2, color, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", transform: "rotate(-10deg)", lineHeight: 1, fontWeight: 800 }}>
        <span style={{ fontSize: 13, letterSpacing: 0.5 }}>{a.kind === "fbr" ? "FBR" : "PRA"}</span>
        <span style={{ fontSize: 10, marginTop: 2 }}>{a.confirmed ? "✓" : "…"}</span>
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ color, fontWeight: 800, fontSize: "1.1em", textTransform: "uppercase", letterSpacing: 0.6 }}>{a.title}</div>
        <div style={{ fontSize: "0.86em", color: "#444" }}>{a.tax}</div>
      </div>
      <div style={{ ...exact, flex: "none", maxWidth: "42%", textAlign: "center", padding: "3px 8px", borderRadius: 999, fontSize: "0.8em", fontWeight: 700, color: a.confirmed ? "#fff" : color, background: a.confirmed ? color : "transparent", border: `1px solid ${color}` }}>{a.status}</div>
    </div>
  );
}

export interface EditorHooks {
  selected: BlockId | null;
  onSelect: (id: BlockId) => void;
  onDragStart: (id: BlockId) => void;
  onDropOn: (id: BlockId) => void;
}

const BASE_PX: Record<PrintTemplate["paper"], number> = { a4: 13, a5: 11, thermal: 11 };
const SIZE_SCALE = { sm: 0.85, md: 1, lg: 1.35 };
const money = (n: number) => n.toFixed(2);
/** Bundled in public/ so it prints offline. */
const FBR_LOGO_SRC = "/fbr-digital-invoicing.png";

/** How each design draws the page. Colours come from the template theme. */
interface Skin {
  top: "none" | "stripe" | "line" | "wave" | "diagonal";
  bottom: "none" | "wave" | "diagonal";
  frame: "none" | "sidebar" | "double";
  head: "banner" | "gradient" | "tint" | "text" | "underline" | "dark" | "boxed" | "medical" | "plain";
  title: "pill" | "underline" | "ribbon" | "tintPill" | "caps" | "plain";
  info: "rule" | "box" | "tint" | "plain";
  thead: "fill" | "gradient" | "underline" | "double" | "tint" | "accentFill" | "plain";
  zebra: boolean;
  grand: "bar" | "gradient" | "tint" | "line" | "double" | "dark" | "plain";
  boxed: boolean;
}

const SKINS: Record<PrintStyle, Skin> = {
  banner: { top: "stripe", bottom: "none", frame: "none", head: "banner", title: "pill", info: "rule", thead: "fill", zebra: true, grand: "bar", boxed: false },
  gradient: { top: "none", bottom: "none", frame: "none", head: "gradient", title: "pill", info: "rule", thead: "gradient", zebra: true, grand: "gradient", boxed: false },
  wave: { top: "wave", bottom: "wave", frame: "none", head: "text", title: "underline", info: "tint", thead: "fill", zebra: true, grand: "bar", boxed: false },
  medical: { top: "stripe", bottom: "none", frame: "none", head: "medical", title: "pill", info: "rule", thead: "fill", zebra: true, grand: "bar", boxed: false },
  sidebar: { top: "none", bottom: "none", frame: "sidebar", head: "text", title: "caps", info: "rule", thead: "fill", zebra: true, grand: "bar", boxed: false },
  boxed: { top: "none", bottom: "none", frame: "none", head: "boxed", title: "pill", info: "box", thead: "tint", zebra: false, grand: "bar", boxed: true },
  ribbon: { top: "none", bottom: "none", frame: "none", head: "text", title: "ribbon", info: "rule", thead: "fill", zebra: true, grand: "bar", boxed: false },
  dark: { top: "none", bottom: "none", frame: "none", head: "dark", title: "pill", info: "rule", thead: "accentFill", zebra: true, grand: "dark", boxed: false },
  pastel: { top: "none", bottom: "none", frame: "none", head: "tint", title: "tintPill", info: "tint", thead: "tint", zebra: true, grand: "tint", boxed: false },
  diagonal: { top: "diagonal", bottom: "diagonal", frame: "none", head: "text", title: "pill", info: "rule", thead: "fill", zebra: true, grand: "bar", boxed: false },
  frame: { top: "none", bottom: "none", frame: "double", head: "underline", title: "underline", info: "plain", thead: "double", zebra: false, grand: "double", boxed: false },
  lines: { top: "line", bottom: "none", frame: "none", head: "underline", title: "underline", info: "rule", thead: "underline", zebra: false, grand: "line", boxed: false },
  minimal: { top: "line", bottom: "none", frame: "none", head: "plain", title: "caps", info: "plain", thead: "underline", zebra: false, grand: "line", boxed: false },
  plain: { top: "none", bottom: "none", frame: "none", head: "plain", title: "plain", info: "plain", thead: "plain", zebra: false, grand: "plain", boxed: false },
};

/** #rrggbb + alpha -> rgba(), for tinted rows and boxes. */
function tint(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return `rgba(0,0,0,${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** Black or white, whichever reads better on this background. */
function on(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#111" : "#fff";
}

/** Renders an invoice from a print template. Used for both the template
 * editor preview (with `editor` hooks) and real printing. A4 / A5 use the
 * template's design and colours; thermal always prints black and shows tax
 * only in the totals. */
export function InvoicePrintLayout({
  template,
  data,
  editor,
  reserveBottomMm = 0,
}: {
  template: PrintTemplate;
  data: PrintData;
  editor?: EditorHooks;
  /** Room kept free under the page (the MAVIN.pk line at the foot of A4 / A5 pages). */
  reserveBottomMm?: number;
}) {
  const paper = PAPERS.find((p) => p.id === template.paper)!;
  // A thermal roll prints about 3 mm less than its 80 mm, so its content is 68 mm; the page rules stay at 3 mm.
  const contentMm = template.paper === "thermal" ? 68 : paper.widthMm - paper.marginMm * 2;
  const base = BASE_PX[template.paper];
  const thermal = template.paper === "thermal";
  const skin = SKINS[thermal ? "plain" : template.theme?.style ?? "plain"] ?? SKINS.banner;
  const colored = !thermal && template.theme?.style !== "plain";
  const P = colored ? template.theme.primary : "#111111";
  const A = colored ? template.theme.accent : "#999999";
  const gradient = `linear-gradient(90deg, ${P}, ${A})`;
  const showHs = !data.deliveryChallan && !thermal && template.columns.hsCode;
  const showTax = !data.deliveryChallan && !thermal && template.columns.tax;

  const font = (blk: BlockConfig) => ({ fontSize: `${(base * SIZE_SCALE[blk.size]).toFixed(1)}px` });
  const justify = (a: BlockConfig["align"]) => (a === "center" ? "center" : a === "right" ? "flex-end" : "flex-start");
  const label: CSSProperties = colored ? { color: P, fontWeight: 700 } : { fontWeight: 700 };
  const tx = blockText;
  const textStyle = (blk: BlockConfig): CSSProperties => ({
    ...(blk.bold ? { fontWeight: 700 } : {}),
    ...(blk.italic ? { fontStyle: "italic" } : {}),
    ...(blk.underline ? { textDecoration: "underline" } : {}),
    ...(blk.uppercase ? { textTransform: "uppercase" } : {}),
    ...(blk.color ? { color: blk.color } : {}),
  });

  const infoBox = (blk: BlockConfig): CSSProperties => {
    const side = blk.align === "right" ? "borderRight" : "borderLeft";
    switch (skin.info) {
      case "rule":
        return { [side]: `3px solid ${A}`, padding: blk.align === "right" ? "2px 8px 2px 0" : "2px 0 2px 8px" };
      case "box":
        return { border: `1px solid ${tint(P, 0.35)}`, borderRadius: 6, padding: "4px 8px" };
      case "tint":
        return { background: tint(P, 0.07), borderRadius: 6, padding: "4px 8px" };
      default:
        return {};
    }
  };

  function decor(kind: Skin["top"] | Skin["bottom"], flip = false): ReactNode {
    if (!colored || kind === "none") return null;
    if (kind === "stripe")
      return (
        <div style={{ marginBottom: 8 }}>
          <div style={{ height: 6, background: P, borderRadius: 2 }} />
          <div style={{ height: 2, marginTop: 2, width: "40%", background: A, borderRadius: 2 }} />
        </div>
      );
    if (kind === "line") return <div style={{ height: 3, background: P, borderRadius: 2, marginBottom: 8 }} />;
    if (kind === "diagonal")
      return (
        <div
          style={{
            height: 10,
            margin: flip ? "8px 0 0" : "0 0 8px",
            borderRadius: 2,
            background: `repeating-linear-gradient(135deg, ${P} 0 10px, ${A} 10px 20px)`,
          }}
        />
      );
    // wave
    return (
      <svg
        viewBox="0 0 600 40"
        preserveAspectRatio="none"
        style={{ display: "block", width: "100%", height: 26, margin: flip ? "8px 0 0" : "0 0 8px", transform: flip ? "scaleY(-1)" : undefined }}
      >
        <path d="M0 0 H600 V18 C450 40 330 4 200 22 C120 34 50 30 0 20 Z" fill={P} />
        <path d="M0 20 C50 30 120 34 200 22 C330 4 450 40 600 18 V26 C450 46 330 12 200 30 C120 40 50 36 0 28 Z" fill={A} />
      </svg>
    );
  }

  function renderBusiness(blk: BlockConfig) {
    const sub: CSSProperties = { fontSize: blk.size === "lg" ? "0.72em" : "0.9em", opacity: 0.92 };
    const filled = (bg: string, extra?: CSSProperties): CSSProperties => ({
      background: bg,
      color: on(skin.head === "gradient" ? P : bg),
      padding: "10px 14px",
      borderRadius: 6,
      ...extra,
    });
    let box: CSSProperties = {};
    let nameColor: string | undefined;
    switch (skin.head) {
      case "banner":
        box = filled(P, { borderBottom: `4px solid ${A}` });
        break;
      case "medical":
        box = filled(P, { borderBottom: `4px solid ${A}`, position: "relative", paddingRight: 56 });
        break;
      case "gradient":
        box = filled(gradient);
        break;
      case "dark":
        box = filled(P, { borderLeft: `6px solid ${A}` });
        nameColor = A;
        break;
      case "tint":
        box = { background: tint(P, 0.1), padding: "10px 14px", borderRadius: 10 };
        nameColor = P;
        break;
      case "boxed":
        box = { border: `2px solid ${P}`, padding: "8px 12px", borderRadius: 6, borderTop: `8px solid ${P}` };
        nameColor = P;
        break;
      case "text":
        nameColor = P;
        break;
      case "underline":
        box = { borderBottom: `2px solid ${A}`, paddingBottom: 4 };
        nameColor = P;
        break;
    }
    if (!colored) {
      box = {};
      nameColor = undefined;
    }
    return (
      <div style={{ textAlign: blk.align, ...font(blk), ...box }}>
        {colored && skin.head === "medical" && (
          <div
            style={{
              position: "absolute",
              right: 12,
              top: "50%",
              transform: "translateY(-50%)",
              width: 36,
              height: 36,
              borderRadius: 18,
              background: "#fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg viewBox="0 0 24 24" width={22} height={22}>
              <path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z" fill={A} />
            </svg>
          </div>
        )}
        {data.business.name && <div style={{ fontWeight: 700, fontSize: "1.25em", color: nameColor }}>{data.business.name}</div>}
        {/* Contact lines stay smaller than the name, even at Large size. */}
        {data.business.address && <div style={sub}>{data.business.address}</div>}
        {(() => {
          // Phone and every registration / licence number on one line.
          const parts = [
            data.business.phone && `${tx(blk, "phone")} ${data.business.phone}`,
            data.business.ntn && `${tx(blk, "ntn")} ${data.business.ntn}`,
            data.business.stn && `${tx(blk, "stn")} ${data.business.stn}`,
            data.business.pra && `${tx(blk, "pra")} ${data.business.pra}`,
            ...(data.business.numbers ?? []).map((n) => `${/:\s*$/.test(n.label) ? n.label : `${n.label}:`} ${n.value}`),
          ].filter(Boolean);
          return parts.length > 0 && <div style={sub}>{parts.join("  |  ")}</div>;
        })()}
      </div>
    );
  }

  function renderTitle(blk: BlockConfig) {
    const title = data.deliveryChallan ? data.title : tx(blk, "title") || data.title;
    const number = <span style={colored ? { color: P, fontWeight: 600 } : undefined}>{data.number}</span>;
    const returnOf = data.returnOf && <div style={{ fontSize: "0.85em" }}>Return of Bill {data.returnOf}</div>;
    if (colored && skin.title === "ribbon") {
      return (
        <div style={{ ...font(blk), background: P, color: on(P), padding: "5px 12px", borderLeft: `8px solid ${A}`, textAlign: blk.align }}>
          <span style={{ fontWeight: 700, letterSpacing: "0.12em" }}>{title}</span> <span style={{ fontWeight: 600 }}>{data.number}</span>
          {returnOf}
        </div>
      );
    }
    const titleStyle: CSSProperties = { fontWeight: 700, letterSpacing: "0.06em" };
    if (colored) {
      if (skin.title === "pill") Object.assign(titleStyle, { background: A, color: on(A), padding: "2px 10px", borderRadius: 4 });
      if (skin.title === "tintPill") Object.assign(titleStyle, { background: tint(P, 0.15), color: P, padding: "2px 10px", borderRadius: 12 });
      if (skin.title === "underline") Object.assign(titleStyle, { color: P, borderBottom: `2px solid ${A}` });
      if (skin.title === "caps") Object.assign(titleStyle, { color: A, letterSpacing: "0.2em", fontSize: "1.1em" });
    }
    return (
      <div style={{ textAlign: blk.align, ...font(blk) }}>
        <span style={titleStyle}>{title}</span> {number}
        {returnOf}
      </div>
    );
  }

  function renderItems(blk: BlockConfig) {
    const billing = !data.deliveryChallan;
    const batch = billing && template.columns.batch;
    const bonus = billing && template.columns.bonus;
    const discount = billing && template.columns.discount;
    if (thermal && billing) {
      return (
        <div style={{ ...font(blk), borderTop: "1px solid #999" }}>
          {data.items.map((it) => (
            <div key={it.id} style={{ borderBottom: "1px dashed #ccc", padding: "2px 0" }}>
              <div style={{ fontWeight: 600 }}>{it.name}</div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>
                  {it.qty}
                  {template.columns.bonus && it.bonus ? ` +${it.bonus} free` : ""}
                  {template.columns.batch && it.batch ? ` (${it.batch})` : ""}
                </span>
                <span>
                  {money(it.price)} = <b>{money(it.total)}</b>
                </span>
              </div>
              {template.columns.discount && it.discountPct > 0 && <div>Disc: {it.discountPct}%</div>}
            </div>
          ))}
        </div>
      );
    }
    const headCell = (align: "left" | "right" = "left"): CSSProperties => {
      const s: CSSProperties = { padding: "4px 5px", textAlign: align, whiteSpace: "nowrap" };
      if (!colored) return s;
      switch (skin.thead) {
        case "fill":
          return { ...s, background: P, color: on(P) };
        case "gradient":
          return { ...s, background: P, color: on(P) };
        case "accentFill":
          return { ...s, background: A, color: on(A) };
        case "tint":
          return { ...s, background: tint(P, 0.14), color: P };
        default:
          return { ...s, color: P };
      }
    };
    const headRow: CSSProperties = colored
      ? skin.thead === "gradient"
        ? { background: gradient }
        : skin.thead === "double"
          ? { borderTop: `3px double ${P}`, borderBottom: `3px double ${P}` }
          : skin.thead === "underline"
            ? { borderBottom: `2px solid ${P}` }
            : { borderBottom: `2px solid ${A}` }
      : { borderBottom: "1px solid #999" };
    const cell = (align: "left" | "right" = "left"): CSSProperties => ({
      padding: "3px 5px",
      textAlign: align,
      ...(skin.boxed && colored ? { border: `1px solid ${tint(P, 0.2)}` } : {}),
    });
    return (
      <table style={{ width: "100%", borderCollapse: "collapse", ...font(blk) }}>
        <thead>
          <tr style={headRow}>
            {data.deliveryChallan && <th style={headCell()}>Sr No</th>}
            <th style={{ ...headCell(), ...(skin.thead === "gradient" ? { background: "transparent" } : {}) }}>{billing ? tx(blk, "product") : "Product Name"}</th>
            {showHs && <th style={{ ...headCell(), ...(skin.thead === "gradient" ? { background: "transparent" } : {}) }}>{data.authority?.kind === "pra" ? "PCT Code" : tx(blk, "hsCode")}</th>}
            {batch && <th style={{ ...headCell(), ...(skin.thead === "gradient" ? { background: "transparent" } : {}) }}>{tx(blk, "batch")}</th>}
            {[
              ["qty", true],
              ["bonus", bonus],
              ["price", billing],
              ["disc", discount],
              ["taxPct", showTax],
              ["taxRs", showTax],
              ["total", billing],
            ]
              .filter(([, show]) => show)
              .map(([h]) => (
                <th key={h as string} style={{ ...headCell("right"), ...(skin.thead === "gradient" ? { background: "transparent" } : {}) }}>
                  {billing ? tx(blk, h as string) : "Qty"}
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {data.items.map((it, i) => (
            <tr
              key={it.id}
              style={{
                borderBottom: `1px solid ${colored ? tint(P, 0.15) : "#eee"}`,
                background: colored && skin.zebra && i % 2 === 1 ? tint(P, skin.thead === "tint" ? 0.05 : 0.06) : undefined,
              }}
            >
              {data.deliveryChallan && <td style={cell()}>{i + 1}</td>}
              <td style={cell()}>{it.name}</td>
              {showHs && <td style={{ ...cell(), whiteSpace: "nowrap" }}>{it.hsCode ?? "-"}</td>}
              {batch && <td style={cell()}>{it.batch ?? "-"}</td>}
              <td style={cell("right")}>{it.qty}</td>
              {bonus && <td style={cell("right")}>{it.bonus ?? "-"}</td>}
              {billing && <td style={cell("right")}>{money(it.price)}</td>}
              {discount && <td style={cell("right")}>{it.discountPct ? `${it.discountPct}%` : "-"}</td>}
              {showTax && <td style={cell("right")}>{it.taxPct ? `${it.taxPct}%` : "-"}</td>}
              {showTax && <td style={cell("right")}>{it.taxRs ? money(it.taxRs) : "-"}</td>}
              {billing && <td style={{ ...cell("right"), fontWeight: colored ? 600 : undefined }}>{money(it.total)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  function renderTotals(blk: BlockConfig) {
    const t = data.totals;
    const row = (text: string, value: string, strong = false, extra?: CSSProperties) => (
      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: strong ? 700 : undefined, ...extra }}>
        <span>{text}</span>
        <span>{value}</span>
      </div>
    );
    const bar = (bg: string, fg: string, extra?: CSSProperties): CSSProperties => ({
      background: bg,
      color: fg,
      margin: "4px -8px",
      padding: "4px 8px",
      ...extra,
    });
    let grand: CSSProperties | undefined;
    if (colored) {
      switch (skin.grand) {
        case "bar":
          grand = bar(P, on(P), { borderLeft: `4px solid ${A}` });
          break;
        case "gradient":
          grand = bar(gradient, on(P));
          break;
        case "dark":
          grand = bar(P, A);
          break;
        case "tint":
          grand = bar(tint(P, 0.15), P, { borderRadius: 4 });
          break;
        case "double":
          grand = { borderTop: `3px double ${P}`, borderBottom: `3px double ${P}`, color: P, padding: "3px 0", margin: "3px 0" };
          break;
        case "line":
          grand = { borderTop: `1.5px solid ${P}`, color: P, paddingTop: 2, marginTop: 2 };
          break;
      }
    } else {
      grand = { borderTop: "1px solid #999", marginTop: 2, paddingTop: 2 };
    }
    const framed = colored && skin.grand !== "line" && skin.grand !== "double";
    return (
      <div style={{ display: "flex", justifyContent: justify(blk.align) }}>
        <div
          style={{
            width: thermal ? "100%" : "55%",
            ...font(blk),
            ...(framed ? { border: `1px solid ${tint(P, 0.25)}`, borderRadius: 6, padding: "6px 8px", overflow: "hidden" } : {}),
          }}
        >
          {row(tx(blk, "total"), money(t.total))}
          {t.discount > 0 && row(tx(blk, "discount"), `-${money(t.discount)}`)}
          {/* Tax always shows before the grand total (thermal included). */}
          {t.tax > 0 && row(data.authority ? (data.authority.kind === "pra" ? "PST" : "GST") : tx(blk, "tax"), money(t.tax))}
          {t.charges > 0 && row(tx(blk, "charges"), money(t.charges))}
          {row(tx(blk, "grand"), money(t.payable), true, grand)}
          {row(tx(blk, "paid"), money(t.paid))}
          {row(tx(blk, "balance"), money(t.balance), true, colored ? { color: P } : undefined)}
        </div>
      </div>
    );
  }

  function renderBlock(blk: BlockConfig) {
    switch (blk.id) {
      case "logo":
        return data.logo ? (
          <div style={{ display: "flex", justifyContent: justify(blk.align) }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={data.logo} alt="" style={{ height: template.logoHeight, maxWidth: "100%", objectFit: "contain" }} />
          </div>
        ) : editor ? (
          <div style={{ textAlign: blk.align }} className="text-[11px] text-neutral-400">[ Logo - upload one above ]</div>
        ) : null;
      case "business":
        return renderBusiness(blk);
      case "title":
        return (
          <>
            {data.authority && !(data.hideFbrBanner && data.authority.kind === "fbr" && !data.authority.confirmed) && <AuthorityBand a={data.authority} thermal={thermal} />}
            {renderTitle(blk)}
          </>
        );
      case "meta":
        return (
          <div style={{ textAlign: blk.align, ...font(blk), ...(colored ? infoBox(blk) : {}) }}>
            <div>
              <span style={label}>{tx(blk, "date") || (data.printWithoutDate ? "Date:" : "")}</span>{" "}
              {data.printWithoutDate ? <span style={{ display: "inline-block", width: "7em", borderBottom: "1px solid currentColor" }} /> : data.date}
            </div>
            {!data.deliveryChallan && <div>
              {data.payment}
              {data.invoiceType ? ` · ${data.invoiceType}` : ""}
            </div>}
            {data.salesman && (
              <div>
                <span style={label}>{tx(blk, "salesman")}</span> {data.salesman}
              </div>
            )}
          </div>
        );
      case "customer":
        return (
          <div style={{ textAlign: blk.align, ...font(blk), ...(colored ? infoBox(blk) : {}) }}>
            <div><span style={label}>{tx(blk, "customer")}</span> {data.customer.name}</div>
            {data.customer.phone && <div><span style={label}>{tx(blk, "mobile")}</span> {data.customer.phone}</div>}
            {data.customer.ntn && <div><span style={label}>{tx(blk, "ntn")}</span> {data.customer.ntn}</div>}
            {data.customer.address && <div><span style={label}>{tx(blk, "address")}</span> {data.customer.address}</div>}
            {data.customer.doctor && <div><span style={label}>Prescribed by:</span> {data.customer.doctor}</div>}
          </div>
        );
      case "items":
        return renderItems(blk);
      case "totals":
        return renderTotals(blk);
      case "note": {
        const box: CSSProperties = { textAlign: blk.align, ...font(blk), ...(colored ? { background: tint(A, 0.12), padding: "4px 8px", borderRadius: 4 } : {}) };
        if (data.warranty) {
          return (
            <div style={box}>
              <div><span style={label}>{tx(blk, "warranty")}</span>{data.note ? ` ${data.note}` : ""}</div>
              <div style={{ marginTop: 2, textAlign: "justify", fontSize: "0.92em", lineHeight: 1.4, whiteSpace: "pre-line" }}>{data.warranty}</div>
            </div>
          );
        }
        return data.note ? (
          <div style={box}>
            <span style={label}>{tx(blk, "note")}</span> {data.note}
          </div>
        ) : null;
      }
      case "fbr": {
        const size = thermal ? 64 : template.paper === "a5" ? 72 : 84;
        // PRA eIMS fiscal number and verification QR (shown only when PRA accepted the invoice).
        const praPanel = data.pra ? (
          <div style={{ ...font(blk), display: "flex", gap: 10, alignItems: "center", justifyContent: thermal || blk.align === "center" ? "center" : "flex-start", marginTop: data.fbrInvoiceNo ? 6 : 0, flexDirection: thermal ? "column" : "row" }}>
            <div style={{ background: "#fff", padding: 3, borderRadius: 4, lineHeight: 0 }}>
              <QRCode value={data.pra.qrUrl} size={size - 6} style={{ width: size - 6, height: size - 6 }} viewBox="0 0 256 256" />
            </div>
            <div style={{ textAlign: thermal || blk.align === "center" ? "center" : "left", minWidth: 0 }}>
              <div style={{ fontWeight: 700 }}>PRA Fiscal Invoice No</div>
              <div style={{ marginTop: 2, wordBreak: "break-all" }}><b>{data.pra.fiscalNo}</b></div>
              {data.pra.pntn && <div style={{ fontSize: "0.85em" }}>PRA PNTN: {data.pra.pntn}</div>}
              <div style={{ fontSize: "0.8em", color: "#666" }}>Verify at PRA or the FBR Asaan app</div>
            </div>
          </div>
        ) : null;
        if (!data.fbrInvoiceNo) return praPanel;
        // FBR Digital Invoicing logo and the invoice QR, same size, side by side.
        const logo = (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={FBR_LOGO_SRC} alt="FBR Digital Invoicing" width={size} height={size} style={{ display: "block", borderRadius: 6 }} />
        );
        const qr = (
          <div style={{ background: "#fff", padding: 3, borderRadius: 4, lineHeight: 0 }}>
            <QRCode value={data.fbrInvoiceNo} size={size - 6} style={{ width: size - 6, height: size - 6 }} viewBox="0 0 256 256" />
          </div>
        );
        const text = (
          <div style={{ textAlign: thermal || blk.align === "center" ? "center" : "left", minWidth: 0 }}>
            <div style={{ fontWeight: 700, color: colored ? P : "#006633" }}>{tx(blk, "heading")}</div>
            <div style={{ marginTop: 2, wordBreak: "break-all" }}>
              {tx(blk, "number")} <b>{data.fbrInvoiceNo}</b>
            </div>
            <div style={{ fontSize: "0.8em", color: "#666" }}>{tx(blk, "hint")}</div>
          </div>
        );
        const panel: CSSProperties = colored ? { border: `1px solid ${tint(P, 0.25)}`, borderRadius: 8, padding: 8 } : {};
        if (thermal || blk.align === "center") {
          return (
            <>
            <div style={{ ...font(blk), ...panel, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                {logo}
                {qr}
              </div>
              {text}
            </div>
            {praPanel}
            </>
          );
        }
        return (
          <>
          <div
            style={{
              ...font(blk),
              ...panel,
              display: "flex",
              alignItems: "center",
              gap: 12,
              flexDirection: blk.align === "right" ? "row-reverse" : "row",
            }}
          >
            {logo}
            <div style={{ flex: 1 }}>{text}</div>
            {qr}
          </div>
          {praPanel}
          </>
        );
      }
      case "thanks":
        return template.thanksText ? (
          <div
            style={{
              textAlign: blk.align,
              ...font(blk),
              borderTop: thermal ? "1px dashed #999" : colored ? `1px solid ${tint(A, 0.6)}` : undefined,
              paddingTop: 3,
              ...(colored ? { color: P, fontStyle: "italic", fontWeight: 600 } : {}),
            }}
          >
            {template.thanksText}
          </div>
        ) : null;
    }
  }

  const frame: CSSProperties = !colored
    ? {}
    : skin.frame === "sidebar"
      ? { borderLeft: `10px solid ${P}`, boxShadow: `inset 3px 0 0 ${A}`, paddingLeft: 14 }
      : skin.frame === "double"
        ? { border: `4px double ${P}`, padding: 10 }
        : {};

  // A4 / A5 print: what comes after the items and totals (note / warranty,
  // FBR, thank-you, credit line) sits at the foot of the page.
  const visible = data.deliveryChallan
    ? [
        ...template.blocks.filter((blk) => blk.visible && ["logo", "business"].includes(blk.id)),
        ...["title", "meta", "customer", "items"].flatMap((id) => template.blocks.filter((blk) => blk.id === id)),
      ]
    : template.blocks.filter((blk) => blk.visible || (data.printWithoutDate && blk.id === "meta"));
  const pinFooter = !editor && !thermal;
  const lastBody = Math.max(visible.findIndex((b) => b.id === "items"), visible.map((b) => b.id).lastIndexOf("totals"));
  const splitAt = pinFooter && lastBody >= 0 ? lastBody + 1 : visible.length;
  const pageHeightMm = template.paper === "a5" ? 210 : 297;

  function blockView(blk: BlockConfig) {
    const content = renderBlock(blk);
    if (!editor) return content ? <div key={blk.id} style={{ marginBottom: 6, ...textStyle(blk) }}>{content}</div> : null;
    const isSel = editor.selected === blk.id;
    return (
      <div
        key={blk.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          editor.onDragStart(blk.id);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          editor.onDropOn(blk.id);
        }}
        onClick={() => editor.onSelect(blk.id)}
        title="Drag to move, click to edit"
        style={{ marginBottom: 6, cursor: "grab", ...textStyle(blk) }}
        className={`rounded outline-dashed outline-1 outline-offset-2 ${isSel ? "outline-[#006633] bg-[#006633]/[0.04]" : "outline-transparent hover:outline-neutral-300"}`}
      >
        {content ?? <div className="text-[11px] text-neutral-300">[ {blk.id} - nothing to show in this sample ]</div>}
      </div>
    );
  }

  return (
    <div
      style={{
        width: `${contentMm}mm`,
        boxSizing: "border-box",
        // One full page high (a little under, so it never spills onto a blank second page).
        ...(pinFooter ? { minHeight: `${pageHeightMm - paper.marginMm * 2 - 3 - reserveBottomMm}mm`, display: "flex", flexDirection: "column" } : {}),
        color: "#111",
        fontFamily: "Arial, Helvetica, sans-serif",
        lineHeight: 1.35,
        // Keep backgrounds and colours when printing.
        printColorAdjust: "exact",
        WebkitPrintColorAdjust: "exact",
        ...frame,
      }}
    >
      <style>{`@media print { @page { size: ${paper.css}; margin: ${paper.marginMm}mm; } }`}</style>
      {decor(skin.top)}
      {visible.slice(0, splitAt).map(blockView)}
      {data.stamp && !data.deliveryChallan && (
        <div style={{ display: "flex", justifyContent: thermal ? "center" : "flex-end", marginTop: 12, breakInside: "avoid" }}>
          <CompanyStamp stamp={data.stamp} />
        </div>
      )}
      {data.deliveryChallan && (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginTop: 30, breakInside: "avoid", fontSize: "0.85em" }}>
          {["Sender Signature", "Receiver Signature"].map((label) => (
            <div key={label} style={{ width: "42%", borderTop: "1px solid #555", paddingTop: 4, textAlign: "center" }}>{label}</div>
          ))}
        </div>
      )}
      <div style={pinFooter ? { marginTop: "auto", paddingTop: 8 } : undefined}>
      {visible.slice(splitAt).map(blockView)}
      {decor(skin.bottom, true)}
      </div>
    </div>
  );
}
