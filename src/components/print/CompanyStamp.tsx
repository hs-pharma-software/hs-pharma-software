import { STAMP_FONTS, stampDesign, type InvoiceStamp, type StampTextField } from "@/lib/invoiceStamp";

export function CompanyStamp({ stamp, sample = false }: { stamp: InvoiceStamp; sample?: boolean }) {
  const design = stampDesign(stamp.design);
  const compact = design.shape === "circle" || design.shape === "square";
  const radius = design.shape === "circle" || design.shape === "oval" ? "50%" : design.shape === "rounded" ? "13px" : 0;
  const scale = sample ? 8 / 11 : 1;
  const width = (compact ? 137.5 : 187) * stamp.width / 100 * scale;
  const height = (compact ? 137.5 : 70.4) * stamp.height / 100 * scale;
  const rotation = Math.abs(Math.sin(stamp.angle * Math.PI / 180));
  const horizontalRoom = Math.ceil(height * rotation / 2);
  const verticalRoom = Math.ceil(width * rotation / 2);

  function renderText(field: StampTextField) {
    const style = stamp.text[field];
    const size = style.size * scale;
    const fit = field === "company" && stamp.fitName;
    const fontSize = fit ? `clamp(${Math.min(8 * scale, size)}px, ${460 / Math.max(stamp.company.length, 1)}cqi, ${size}px)` : size;
    return (
      <div style={{
        fontFamily: STAMP_FONTS[style.font][1], fontSize,
        fontWeight: style.bold ? 700 : 400,
        fontStyle: style.italic ? "italic" : "normal",
        textDecoration: style.underline ? "underline" : undefined,
        color: style.color ?? stamp.ink,
        textTransform: field === "company" && design.uppercase ? "uppercase" : undefined,
        whiteSpace: "pre-line", maxWidth: "100%",
      }}>{stamp[field]}</div>
    );
  }

  return (
    <div style={{
      boxSizing: "border-box", width: width + horizontalRoom * 2, maxWidth: "100%", fontSize: 11 * scale,
      paddingBlock: verticalRoom, paddingInline: horizontalRoom, breakInside: "avoid",
    }}>
      <div style={{
        boxSizing: "border-box", width: "100%", containerType: "inline-size",
        aspectRatio: compact ? `${stamp.width} / ${stamp.height}` : undefined,
        minHeight: compact ? undefined : height,
        border: `${design.border === "double" ? 4 : 2}px ${design.border} currentColor`,
        borderRadius: radius, color: stamp.ink, padding: compact || design.shape === "oval" ? "1.35em 1.65em" : "0.9em",
        display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center",
        textAlign: "center", lineHeight: 1.16, overflowWrap: "anywhere",
        transform: stamp.angle ? `rotate(${stamp.angle}deg)` : undefined,
      }}>
        {renderText("company")}
        {(stamp.address || stamp.details) && (
          <div style={{ borderTop: "1px solid currentColor", marginTop: "0.4em", paddingTop: "0.4em", maxWidth: "100%" }}>
            {stamp.address && renderText("address")}
            {stamp.details && renderText("details")}
          </div>
        )}
      </div>
    </div>
  );
}
