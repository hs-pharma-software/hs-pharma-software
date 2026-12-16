import { STAMP_FONTS, stampDesign, type InvoiceStamp } from "@/lib/invoiceStamp";

export function CompanyStamp({ stamp, sample = false }: { stamp: InvoiceStamp; sample?: boolean }) {
  const design = stampDesign(stamp.design);
  const compact = design.shape === "circle" || design.shape === "square";
  const radius = design.shape === "circle" || design.shape === "oval" ? "50%" : design.shape === "rounded" ? "13px" : 0;

  return (
    <div style={{ fontSize: sample ? 8 : 11, maxWidth: "100%", breakInside: "avoid" }}>
      <div style={{
        boxSizing: "border-box", width: compact ? "12.5em" : "17em", maxWidth: "100%",
        aspectRatio: compact ? "1" : undefined, minHeight: compact ? undefined : "6.4em",
        border: `${design.border === "double" ? 4 : 2}px ${design.border} currentColor`,
        borderRadius: radius, color: stamp.ink, padding: compact || design.shape === "oval" ? "1.35em 1.65em" : "0.9em",
        display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center",
        textAlign: "center", lineHeight: 1.16, overflowWrap: "anywhere",
      }}>
        <div style={{
          fontFamily: STAMP_FONTS[stamp.nameFont][1], fontWeight: 700,
          fontSize: stamp.company.length > 38 ? "1.15em" : "1.45em",
          textTransform: design.uppercase ? "uppercase" : undefined,
          maxWidth: "100%",
        }}>{stamp.company}</div>
        {(stamp.address || stamp.details) && (
          <div style={{ borderTop: "1px solid currentColor", marginTop: "0.4em", paddingTop: "0.4em", maxWidth: "100%", fontFamily: STAMP_FONTS[stamp.detailsFont][1] }}>
            {stamp.address && <div style={{ whiteSpace: "pre-line" }}>{stamp.address}</div>}
            {stamp.details && <div style={{ whiteSpace: "pre-line" }}>{stamp.details}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
