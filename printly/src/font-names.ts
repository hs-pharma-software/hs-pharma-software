/** Reading the font names inside PDFs and Office files, so the same font can be found in the library. */

/** "ABCDEF+Calibri-BoldItalic" → "Calibri"; "OpenSans-Regular" → "Open Sans". */
export function baseName(raw: string): string {
  let name = String(raw ?? "").replace(/^[A-Z]{6}\+/, "");
  name = name.split(/[-,_]/)[0];
  name = name.replace(/(PS)?MT$|PS$/, "");
  name = name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2");
  return name.replace(/\s+/g, " ").trim();
}

export const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The styles a name says it has. */
export function styleOf(raw: string) {
  const s = String(raw ?? "");
  return { bold: /bold|black|heavy|semibold|demi/i.test(s), italic: /italic|oblique/i.test(s) };
}
