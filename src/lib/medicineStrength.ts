/** The strength written in a medicine's generic name / description, for Super
 * Admin > Duplicate Products: telling apart products that share a name
 * ("Ekma Capsule" 20mg and 40mg), naming them, and never merging two
 * strengths. Plain text rules, no imports. */

export interface Strength {
  /** Equal for the same strength however written ("1g" = "1000mg", "125mg/5ml" = "each 5ml contains 125mg"). */
  key: string;
  /** For a product name: "20mg", "20mg+120mg", "15mg+90mg/5ml". */
  label: string;
  /** How many amounts the description lists. */
  parts: number;
}

const UNIT = "mcg|mg|kg|g|miu|iu|units?|%|mmol|meq";
const PER = "ml|g|l|dose|actuation|puff|spray";
const AMOUNT = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNIT})(?:(?<=%)|(?![a-z]))(?:\\s*(?:w\\s*\\/\\s*[wv]|v\\s*\\/\\s*v))?(?:\\s*(?:\\/|\\bper\\b)\\s*(\\d+(?:\\.\\d+)?)?\\s*(${PER}|tablet|capsule|sachet|vial|ampoule)(?![a-z]))?`, "g");

/** One spelling for the text the rules read. */
function clean(text: string): string {
  return text.toLowerCase()
    // Words run together: "62.5mgCloxacillin". "0.5 ?g" is a lost micro sign.
    .replace(/(\d)\s*(mcg|mg|gm)(?=[a-z]{3,})/g, "$1$2 ").replace(/(\d)\s*\?g(?![a-z])/g, "$1mcg")
    .replace(/[µμ]/g, "mc").replace(/\bug\b|\bmcgs\b/g, "mcg")
    .replace(/(\d)\s*(?:ug)(?![a-z])/g, "$1mcg")
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/\bm\s*\.\s*i\s*\.\s*u\b\.?/g, "miu").replace(/\bi\s*\.\s*u\b\.?/g, "iu")
    .replace(/(\d)\s*(?:gms?|grams?)(?![a-z])/g, "$1g").replace(/(\d)\s*mgs(?![a-z])/g, "$1mg")
    .replace(/\bmillion\s+(?:iu|units?)\b/g, "miu")
    // Leader dots and underscores between a drug and its amount: "Gabapentin ..... 100mg".
    .replace(/…+|\.{2,}|_+/g, " ")
    .replace(/\s+/g, " ");
}

/** "Each 5ml contains …": the volume every amount is in. */
function basisOf(text: string): { rest: string; per: { qty: number; unit: string } | null } {
  let per: { qty: number; unit: string } | null = null;
  const rest = text.replace(/\b(?:each|per)\b([^:;]{0,40}?)\bcontains?\b/g, (_m, inside: string) => {
    const v = /(?:(\d+(?:\.\d+)?)\s*)?(ml)(?![a-z])/.exec(inside);
    if (v) per = { qty: Number(v[1] ?? 1), unit: v[2] };
    return " ";
  });
  return { rest, per };
}

interface Amount { value: number; unit: string; per: { qty: number; unit: string } | null; at: number; end: number }

function amounts(text: string): Amount[] {
  const found: Amount[] = [];
  for (const m of text.matchAll(AMOUNT)) {
    const perUnit = m[4] && /^(ml|g|l|dose|actuation|puff|spray)$/.test(m[4]) ? m[4] : null;
    found.push({
      value: Number(m[1]), unit: m[2] === "units" ? "unit" : m[2],
      per: perUnit ? { qty: Number(m[3] ?? 1), unit: perUnit } : null, at: m.index, end: m.index + m[0].length,
    });
  }
  return found;
}

const BASE: Record<string, [string, number]> = {
  mcg: ["mg", 0.001], mg: ["mg", 1], g: ["mg", 1000], kg: ["mg", 1_000_000], miu: ["iu", 1_000_000], iu: ["iu", 1], unit: ["iu", 1], "%": ["%", 1], mmol: ["mmol", 1], meq: ["meq", 1],
};
const SHOWN: Record<string, string> = { miu: "MIU", iu: "IU", unit: "IU", meq: "mEq" };
const round = (n: number) => Number(n.toPrecision(10));

/** The strength in a description, or null when it states none. */
export function strengthOf(description: string | null | undefined): Strength | null {
  if (!description) return null;
  let text = clean(description)
    // Not a strength: a preservative's share.
    .replace(/\bwith\s+\d+(?:\.\d+)?\s*%\s*[a-z]+\s+as\s+(?:a\s+)?preservative/g, " ");
  const basis = basisOf(text);
  text = basis.rest;
  let list = amounts(text);
  // "Amoxicillin trihydrate 574mg eq. to Amoxicillin 500mg": the pair is one strength, the smaller (base) amount.
  const drop = new Set<number>();
  for (let i = 0; i + 1 < list.length; i++) {
    const between = text.slice(list[i].end, list[i + 1].at);
    if (between.length <= 90 && /\b(?:eq\b|eqv\b|equ\b|equivalent)/.test(between)) {
      const a = list[i], b = list[i + 1];
      const size = (x: Amount) => x.value * (BASE[x.unit]?.[1] ?? 1);
      if (BASE[a.unit]?.[0] === BASE[b.unit]?.[0]) drop.add(size(a) >= size(b) ? i : i + 1);
    }
  }
  list = list.filter((_, i) => !drop.has(i));
  if (!list.length) return null;
  const parts = list.map((a) => {
    const [unit, times] = BASE[a.unit] ?? [a.unit, 1];
    // A share (%) is already per volume.
    const per = a.unit === "%" ? null : a.per ?? basis.per;
    return { ...a, per, key: per ? `${round((a.value * times) / per.qty)}${unit}/${per.unit}` : `${round(a.value * times)}${unit}` };
  });
  const perText = (p: Amount["per"]) => (p ? `/${p.qty === 1 ? "" : p.qty}${p.unit}` : "");
  const shared = parts.every((p) => perText(p.per) === perText(parts[0].per)) ? perText(parts[0].per) : null;
  const label = parts.map((p) => `${p.value}${SHOWN[p.unit] ?? p.unit}${shared === null ? perText(p.per) : ""}`).join("+") + (shared ?? "");
  return { key: parts.map((p) => p.key).sort().join("+"), label, parts: parts.length };
}

const BOILERPLATE = new Set(("each contains contain containing tablet tablets capsule capsules film coated enteric eq equivalent equ eqv as of the and with per ml mg mcg iu miu unit units " +
  "specs spec specification specifications innovator innovators usp bp ph eur pellets pellet powder solution suspension syrup injection vial ampoule sachet drops cream ointment gel " +
  "oral sterile dry water soluble liquid dose hard gelatin sugar coat uncoated form base salt monohydrate dihydrate trihydrate anhydrous hemihydrate micronized micronised").split(" "));

/** The drug words of a description (salt names kept: sodium and potassium are different products). */
export function ingredientsOf(description: string | null | undefined): Set<string> {
  const words = clean(String(description ?? "")).replace(/\bhcl\b/g, "hydrochloride").split(/[^a-z]+/);
  return new Set(words.filter((w) => w.length >= 3 && !BOILERPLATE.has(w)));
}
/** Whether two descriptions can be of the same drug: one's words all appear in the other's. */
export function sameIngredients(a: Set<string>, b: Set<string>): boolean {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const w of small) if (!large.has(w)) return false;
  return true;
}

/** Words for a slow-release or special kind: another product, though the strength is the same. */
const KINDS: [RegExp, string][] = [
  [/\b(?:sustained|extended|modified|controlled|prolonged)\b|\b(?:sr|xr|er|mr|cr|xl)\b/, "slow"], [/\bdelayed\b/, "delayed"],
  [/\bdispersible\b/, "dispersible"], [/\bchewable\b/, "chewable"], [/\beffervescent\b/, "effervescent"],
];
export function releaseKind(name: string, description: string | null | undefined): string {
  const text = `${name} ${description ?? ""}`.toLowerCase();
  return KINDS.filter(([re]) => re.test(text)).map(([, k]) => k).join("+");
}

/** Dosage forms as written in names, categories and units, and the short word used in a new name. */
const FORMS: [string, string][] = [
  ["tablets?|tabs?|caplets?", "Tab"], ["capsules?|caps?", "Cap"], ["syrups?|syp|syr", "Syp"], ["injections?|injs?", "Inj"],
  ["suspensions?|susp", "Susp"], ["drops?", "Drops"], ["ointments?|oint", "Oint"], ["creams?", "Cream"], ["sachets?", "Sachet"],
  ["gels?", "Gel"], ["lotions?", "Lotion"], ["sprays?", "Spray"], ["powders?|powdre", "Powder"], ["inhalers?", "Inhaler"],
  ["solutions?|soln?", "Sol"], ["infusions?", "Infusion"], ["suppositor(?:y|ies)|supp", "Supp"], ["liquids?", "Liquid"],
];
/** The form a product is: from its name, else its sub category or unit. "" when none says. */
export function formOf(name: string, ...others: (string | null | undefined)[]): string {
  for (const text of [name, ...others]) {
    if (!text) continue;
    let best = "", at = -1;
    for (const [words, short] of FORMS) {
      for (const m of String(text).matchAll(new RegExp(`\\b(?:${words})\\b`, "gi"))) if (m.index > at) { at = m.index; best = short; }
    }
    if (best) return best;
  }
  return "";
}

/** Whether a name already states every amount of the strength ("Acenac 150mg Injection", "Brufen 400"). */
export function nameStatesStrength(name: string, s: Strength): boolean {
  const have = new Set((name.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  return (s.label.split("/")[0].match(/\d+(?:\.\d+)?/g) ?? []).every((n) => have.has(Number(n)));
}

/** Whether a name states an amount the description does not have ("500mg" in a name described as 325mg). */
export function nameDisagrees(name: string, s: Strength): boolean {
  const have = new Set(s.key.split("+"));
  return amounts(clean(name)).some((a) => {
    const [unit, times] = BASE[a.unit] ?? [a.unit, 1];
    const plain = `${round(a.value * times)}${unit}`;
    return ![...have].some((k) => k === plain || k.startsWith(`${plain}/`) || (a.per && k === `${round((a.value * times) / a.per.qty)}${unit}/${a.per.unit}`));
  });
}

/** Names longer than this many amounts would not be readable. */
export const MAX_PARTS_IN_NAME = 3;

/** "Ekma Capsule" + 20mg → "Ekma 20mg Cap": the strength before the form, which
 * ends the name. Unchanged when the name states the strength already; null when
 * the strength has too many amounts for a name. */
export function nameWithStrength(name: string, s: Strength, form: string): string | null {
  const plain = name.replace(/\s+/g, " ").trim();
  if (nameStatesStrength(plain, s)) return plain;
  // A name with its own amount is left as it is ("1g" for 1000mg), or for a person when they disagree.
  if (amounts(clean(plain)).length) return nameDisagrees(plain, s) ? null : plain;
  if (s.parts > MAX_PARTS_IN_NAME) return null;
  const ending = new RegExp(`[\\s\\-]+(?:${FORMS.map(([w]) => w).join("|")})\\b[\\s.]*$`, "i");
  let hit = ending.exec(plain);
  // "Granules for suspension" stays whole.
  if (hit && /(?:^|\s)(?:for|of|and|&)$/i.test(plain.slice(0, hit.index).trim())) hit = null;
  const stem = hit ? plain.slice(0, hit.index).trim() : plain.replace(/[\s.\-]+$/, "");
  const tail = hit ? formOf(hit[0]) : formOf(stem) ? "" : form;
  const out = [stem, s.label, tail].filter(Boolean).join(" ");
  return plain === plain.toUpperCase() && /[A-Z]/.test(plain) ? out.toUpperCase() : out;
}
