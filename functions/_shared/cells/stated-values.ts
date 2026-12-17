/**
 * Values the authors wrote that are stored as text or as a number and a unit, put into one form each so they can be counted and filtered:
 * doses, treatment times, time points and genotypes. Pure.
 */

const DOSE_UNIT: Record<string, string> = {
  picomolar: "pM",
  nanomolar: "nM",
  micromolar: "µM",
  millimolar: "mM",
  "picogram per milliliter": "pg/mL",
  "nanogram per milliliter": "ng/mL",
  "microgram per milliliter": "µg/mL",
  "milligram per milliliter": "mg/mL",
  "milligram per liter": "mg/L",
  "milligram per kilogram": "mg/kg",
  "microgram per kilogram": "µg/kg",
  percent: "%",
  gray: "Gy",
};
/** Units that are a thousand of the one before, so 1000 nM and 1 µM are one dose. */
const STEPS = [["pM", "nM", "µM", "mM"], ["pg/mL", "ng/mL", "µg/mL", "mg/mL"]];
const num = (x: number) => String(+x.toPrecision(4));

/** "100 nM", from a value and its unit's name; null without a unit. */
export function doseText(value: number | null, unit: string | null | undefined): string | null {
  if (value === null || !Number.isFinite(value) || value <= 0 || !unit) return null;
  let u = DOSE_UNIT[unit.trim().toLowerCase()] ?? unit.trim();
  let v = value;
  // mg/L is µg/mL
  if (u === "mg/L") u = "µg/mL";
  const steps = STEPS.find((s) => s.includes(u));
  if (steps) {
    let i = steps.indexOf(u);
    while (v >= 1000 && i < steps.length - 1) [v, i] = [v / 1000, i + 1];
    while (v < 1 && i > 0) [v, i] = [v * 1000, i - 1];
    u = steps[i];
  }
  return u === "%" ? `${num(v)}%` : `${num(v)} ${u}`;
}

const HOURS: [RegExp, string, number][] = [
  [/^min/, "minute", 1 / 60],
  [/^h/, "hour", 1],
  [/^d/, "day", 24],
  [/^w/, "week", 168],
  [/^mo/, "month", 730.5],
  [/^y/, "year", 8766],
];

/** "3 days", from a value and its unit; whole days for hours that make them (72 hours). Null without a unit, except for zero. */
export function timeText(value: number | null, unit: string | null | undefined): string | null {
  if (value === null || !Number.isFinite(value) || value < 0) return null;
  if (value === 0) return "0 (start)";
  const u = HOURS.find(([re]) => re.test((unit ?? "").trim().toLowerCase()));
  if (!u) return null;
  const [v, name] = u[1] === "hour" && value >= 24 && value % 24 === 0 ? [value / 24, "day"] : [value, u[1]];
  return `${num(v)} ${name}${v === 1 ? "" : "s"}`;
}

/** Hours in a time as `timeText` writes it, to put times in order; Infinity when it is not one. */
export function timeHours(text: string): number {
  if (text.startsWith("0 (start)")) return 0;
  const m = /^([\d.]+)\s+([a-z]+)/i.exec(text);
  const u = m && HOURS.find(([re]) => re.test(m[2].toLowerCase()));
  return m && u ? Number(m[1]) * u[2] : Infinity;
}

/** What a genotype is written with: an allele pair, a variant, or a word for a change to the genome or for none. */
const GENOTYPE = [
  /\bwild[- ]?type\b|\bwt\b|_wt\b|\bwt[- _]/i,
  /\bk\.?[oid]\b|[-_]ko\b|\bknock(?:ed)?[- ]?(?:out|in|down)\b|\bnull\b|\b(?:haplo)?insufficien/i,
  /\bmut(?:ant|ated|ation)?s?\b|[-_]mut\b|\bvariant\b|\bdelet(?:ion|ed)\b|\bdup(?:lication)?\b|\btriplication\b|\bamplif|\brearranged?\b|\bfusion\b|\bdeficien/i,
  /\b(?:homo|hetero|hemi)zyg|\bhetdel\b|\bisogenic\b|\bgene[- ](?:corrected|edited)\b|\bcrispr\b/i,
  /\b(?:trisomy|monosomy|euploid|aneuploid|karyotype)\b|\b4[5-7],\s?X/i,
  /[A-Z\d](?:ko|mut)\b|_(?:mutant|KD)\b|[A-Z\d][+-]\/[A-Z]\w*[+-]$/,
  /[+-]\/[+-]|\/\/|\bins\w*|\bdel\w*\(|\bt\(\d+;\d+\)|::/,
  /\b(?:APOE\s?)?[E]?[234]\/[E]?[234]\b|\bAPOE\s?[234]\b/i,
  /\b[ACDEFGHIKLMNPQRSTVWY]\d{2,4}(?:[ACDEFGHIKLMNPQRSTVWXY]\b|fs|\*)|\b[cgpm]\.\S*\d|\brs\d{4,}\b|\bITD\b/,
];
/** Sentences, sexes and ancestries are not genotypes, whatever else they hold. */
const NOT_GENOTYPE = /\b(?:caucasian|african am|european|transduced|infection|exposure|lesional)\b|\?$/i;

/** A stated genotype in one spelling, or null when the text is something else ("Temporal lobe", "RNA", "Donor 1"). */
export function genotypeText(text: string | null | undefined): string | null {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 80 || NOT_GENOTYPE.test(t) || !GENOTYPE.some((re) => re.test(t))) return null;
  if (/^(?:wt|wild[- ]?type)(?: (?:control|cell line|cells?))?$/i.test(t)) return "wild type";
  const apoe = /^APOE\s*[Ee]?([234])\/[Ee]?([234])$/.exec(t) ?? /^E([234])\/E([234])$/.exec(t);
  if (apoe) return `APOE ${[apoe[1], apoe[2]].sort().join("/")}`;
  return t
    .replace(/\s+-\s+/g, " ")
    .replace(/(?<!\/)(?:[-_ ]KO\b|\bKO\b|\bknock(?:ed)?[- ]?out\b)(?!\/)/i, " knockout")
    .replace(/\bwild[- ]?type\b|[-_ ]WT$|(?<!\/)\bwt$/i, (m) => (/^[-_ ]/.test(m) ? " wild type" : "wild type"))
    .replace(/\s+/g, " ")
    .trim();
}

/** Cells called in a sample, in bands. */
export const SAMPLE_SIZES = ["under 500 cells", "500 to 2,000 cells", "2,000 to 5,000 cells", "5,000 to 10,000 cells", "10,000 cells and over"] as const;
export const sampleSize = (cells: number | null): string | null => (cells === null || !(cells > 0) ? null : SAMPLE_SIZES[cells < 500 ? 0 : cells < 2000 ? 1 : cells < 5000 ? 2 : cells < 10000 ? 3 : 4]);
