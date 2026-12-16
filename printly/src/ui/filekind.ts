export type Kind = "pdf" | "docx" | "xlsx" | "pptx" | "csv" | "jpg" | "png" | "webp" | "other";

/** What a file really is, from its first bytes, never from its name. A name only decides between a table and a plain text file. */
export function realKind(bytes: Uint8Array, name = ""): Kind {
  const head = (n: number) => String.fromCharCode(...bytes.subarray(0, n));
  if (head(5) === "%PDF-") return "pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes[0] === 0x89 && head(4).slice(1) === "PNG") return "png";
  if (head(4) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return "webp";
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // A zip: the parts inside say which Office file it is. Files that carry macros are never opened.
    const text = new TextDecoder("latin1").decode(bytes);
    if (text.includes("vbaProject.bin")) return "other";
    if (text.includes("word/document.xml")) return "docx";
    if (text.includes("xl/workbook.xml")) return "xlsx";
    if (text.includes("ppt/presentation.xml")) return "pptx";
    return "other";
  }
  if (/\.csv$/i.test(name) && !bytes.subarray(0, 2048).includes(0)) return "csv";
  return "other";
}

export const MIME: Record<Kind, string> = {
  pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", csv: "text/csv", jpg: "image/jpeg", png: "image/png", webp: "image/webp", other: "application/octet-stream",
};

/** Which Mavin app takes each kind of file. */
export const OPENS: Record<Kind, "pdf" | "docs" | "sheets" | "photo" | "download"> = { pdf: "pdf", docx: "docs", xlsx: "sheets", csv: "sheets", jpg: "photo", png: "photo", webp: "photo", pptx: "download", other: "download" };
