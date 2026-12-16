/** Forgiving matching: "panadl" finds Panadol, "agmentin" finds Augmentin,
 * words in any order. */

export const normalize = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const words = (s: string): string[] => normalize(s).split(" ").filter(Boolean);

/** Changes needed to turn one word into the other (a swap of neighbours is
 * one), stopping early once it is more than `max`. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let two: number[] = [];
  let one = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, two[j - 2] + 1);
      row[j] = v;
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    two = one;
    one = row;
  }
  return one[b.length];
}

/** Spelling mistakes allowed in a word of this length (numbers must be exact). */
export const allowed = (word: string): number => (/^\d+$/.test(word) || word.length < 4 ? 0 : word.length < 7 ? 1 : 2);

/** How well one typed word matches one word of the text: 0 = not at all. */
function wordScore(typed: string, word: string): number {
  if (word === typed) return 100;
  if (word.startsWith(typed)) return 85;
  if (typed.length >= 3 && word.includes(typed)) return 60;
  const max = allowed(typed);
  if (!max) return 0;
  // Against the whole word, and against its beginning (still being typed).
  const d = Math.min(distance(typed, word, max), distance(typed, word.slice(0, typed.length), max));
  return d <= max ? 55 - d * 12 : 0;
}

/** Score of a record's text for what was typed; every typed word must match
 * something. Earlier words and the start of the name count for more. */
export function score(query: string, text: string): number {
  const q = words(query);
  if (!q.length) return 0;
  const t = words(text);
  const joined = t.join("");
  let total = 0;
  for (const typed of q) {
    let best = 0;
    for (let i = 0; i < t.length; i++) {
      const s = wordScore(typed, t[i]);
      if (s) best = Math.max(best, s - Math.min(i, 5));
    }
    // "paracetamol500" or a code typed without its spaces.
    if (!best && typed.length >= 4 && joined.includes(typed)) best = 45;
    if (!best) return 0;
    total += best;
  }
  const full = normalize(text);
  return total / q.length + (full.startsWith(q.join(" ")) ? 20 : 0);
}

/** Short pieces of a misspelt word, for the database to look for. */
export function fragments(word: string): string[] {
  const w = normalize(word).replace(/ /g, "");
  if (w.length < 4) return w ? [w] : [];
  const out = new Set<string>();
  for (let i = 0; i + 3 <= w.length; i += 2) out.add(w.slice(i, i + 3));
  out.add(w.slice(-3));
  return [...out].slice(0, 5);
}
