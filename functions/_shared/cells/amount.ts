/** How many cells a question asks for (./nl.ts; the search page reads it too, so a question sets the size of its download). */

// ── how many ────────────────────────────────────────────────────────────────
// A number is a wanted number of cells only where the sentence says so: with a unit ("100k"), at the very start
// ("20,000 macrophages from the lung", "give me 5000 T cells"), or said of cells ("5,000 cells"). Other numbers
// ("from 120 samples", "top 2,000 genes", "day 100", an accession) are left alone.
const AMOUNT_N = "(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)";
const ALONE = "(?<![\\w.,:'’+-])";
const LEAD_IN = "(?:please\\s+)?(?:(?:give|get|send|show|find|fetch|pull|sample|take|download)\\s+(?:me\\s+)?|i\\s+(?:need|want|would\\s+like)\\s+)?(?:(?:just|about|around|roughly|up\\s+to|at\\s+most)\\s+)?";
const NOT_COUNTED = "(?!\\s+(?:samples?|studies|study|donors?|patients?|genes?|umis?|reads?|hours?|days?|weeks?|months?|years?)\\b)";
const AMOUNT_RULES: RegExp[] = [
  new RegExp(`${ALONE}${AMOUNT_N}\\s*(k|thousand|million)\\b(?!['’%+-])`, "i"),
  new RegExp(`^\\s*${LEAD_IN}${AMOUNT_N}(?![\\w.,:'’%+-])${NOT_COUNTED}`, "i"),
  new RegExp(`${ALONE}${AMOUNT_N}(?=\\s+(?:random\\s+|single\\s+)?cells?\\b)`, "i"),
];

/** Take a wanted number of cells out of a question, when it says one: a hundred or more, and not a year. */
export function readAmount(q: string): { rest: string; amount: number | null } {
  // "a million PBMCs", "one thousand T cells" ("a few thousand" is not a number)
  const word = /(?<![\w'’-])(?:a|one)\s+(thousand|million)\b(?!['’%+-])/i.exec(q);
  if (word) return { rest: `${q.slice(0, word.index)} ${q.slice(word.index + word[0].length)}`, amount: word[1].toLowerCase() === "million" ? 1e6 : 1e3 };
  for (const re of AMOUNT_RULES) {
    const m = re.exec(q);
    if (!m) continue;
    const unit = (m[2] ?? "").toLowerCase();
    const n = Number(m[1].replace(/,/g, "")) * (unit === "k" || unit === "thousand" ? 1e3 : unit === "million" ? 1e6 : 1);
    const year = !unit && /^\d{4}$/.test(m[1]) && n >= 1990 && n <= 2040;
    if (!Number.isFinite(n) || n < 100 || year) continue;
    return { rest: `${q.slice(0, m.index)} ${q.slice(m.index + m[0].length)}`, amount: Math.round(n) };
  }
  return { rest: q, amount: null };
}
