/**
 * Puts the shared font library into the page under the names Word and Excel files use:
 * Calibri is drawn with Carlito, Arial with Arimo, and so on. Nothing is downloaded until
 * a letter in that font is on screen. Urdu words use the Urdu font whichever font is chosen.
 */
export interface LibraryFont { id: string; family: string; category: string; scripts: string[]; standsFor: string[]; files: { id: string; weight: number; style: string; subset: string }[] }

const RANGES: Record<string, string> = {
  latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  arabic: "U+0600-06FF,U+0750-077F,U+0870-088E,U+0890-0891,U+0898-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC",
};

/** The common names every file uses; these also get the Urdu letters from the Urdu font. */
const COMMON = ["Times New Roman", "Arial", "Calibri", "Cambria", "Tahoma", "Verdana", "Segoe UI", "Georgia", "Courier New", "Helvetica"];
const URDU_FONT = "noto-nastaliq-urdu";

let ready: Promise<LibraryFont[]> | null = null;

export function loadFontLibrary(): Promise<LibraryFont[]> {
  ready ??= (async () => {
    let fonts: LibraryFont[] = [];
    try {
      fonts = (await (await fetch("/api/fonts")).json()).fonts ?? [];
    } catch {
      return [];
    }
    const add = (name: string, file: LibraryFont["files"][number]) => {
      try {
        document.fonts.add(new FontFace(name, `url(/api/fonts/files/${file.id}) format("woff2")`, { weight: String(file.weight), style: file.style, unicodeRange: RANGES[file.subset] }));
      } catch {
        /* a bad entry is skipped */
      }
    };
    for (const font of fonts) {
      const names = [font.family, ...font.standsFor.filter((n) => !/liberation/i.test(n))];
      for (const file of font.files) {
        if (!RANGES[file.subset] || ![400, 700].includes(file.weight)) continue;
        // The Urdu fonts keep their own name; the common names borrow the Urdu letters from the main Urdu font.
        if (font.id === URDU_FONT) for (const n of COMMON) add(n, { ...file, subset: file.subset === "arabic" ? "arabic" : "none" });
        for (const n of names) add(n, file);
      }
    }
    return fonts;
  })();
  return ready;
}

/** Names to offer in a font list: every library family plus the common names they stand in for. */
export function fontNames(fonts: LibraryFont[]): string[] {
  const names = new Set<string>(["Arial", "Times New Roman", "Calibri", "Cambria", "Courier New", "Tahoma", "Verdana", "Georgia"]);
  for (const f of fonts) {
    names.add(f.family);
    f.standsFor.filter((n) => !/liberation/i.test(n)).forEach((n) => names.add(n));
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The same fonts as @font-face rules, for a page that is printed through its own window. */
export async function fontFaceCss(): Promise<string> {
  const fonts = await loadFontLibrary();
  const rules: string[] = [];
  for (const font of fonts) {
    for (const file of font.files) {
      if (!RANGES[file.subset] || ![400, 700].includes(file.weight)) continue;
      const names = [font.family, ...font.standsFor.filter((n) => !/liberation/i.test(n))];
      const extra = font.id === URDU_FONT && file.subset === "arabic" ? COMMON : [];
      for (const n of [...names, ...extra]) rules.push(`@font-face{font-family:"${n}";font-weight:${file.weight};font-style:${file.style};unicode-range:${RANGES[file.subset]};src:url(${location.origin}/api/fonts/files/${file.id}) format("woff2")}`);
    }
  }
  return rules.join("\n");
}
