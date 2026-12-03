/**
 * A plain-English cell question -> a cell-search filter (./query.ts), shown back as the filters it read.
 *
 * Vocabulary first, as the catalog search does (../interpret.ts): the longest phrase that is a label or synonym of a term the atlas uses
 * (CL cell types of the cell index, UBERON tissues, MONDO diseases, HsapDv/MmusDv stages, HANCESTRO ancestries; ontology_label synonyms;
 * a few common abbreviations), plus sex words, organisms and the sample properties. "not", "non-", "without", "excluding" negate the next
 * phrase; several values of one field are OR-ed ("lung or liver", "T cells and B cells"); different fields are AND-ed. An age in words
 * ("over the age of 70", "under 18", "aged 20 to 40") becomes a range of age_years. Words the vocabulary cannot place are returned as
 * `unparsed`; the endpoint may hand them to the catalog's interpreter (the model) for groups.
 */
import { organismToScientific } from "../vocab";
import type { CellIndex } from "./atlas-index";
import { fieldDef } from "./fields";
import { ANCESTRY_ALIASES, CELL_TYPE_ALIASES, STAGE_ALIASES, normalizeOboId, type Expr, type Leaf } from "./query";
import { normLabel, type SampleFacts } from "./sample-facts";
import { HANCESTRO_LABELS } from "../hancestro";

export interface Reading {
  text: string;
  field: string;
  level: string;
  values: string[];
  labels: string[];
  negated: boolean;
  /** A number range instead of values (age_years); `labels` says it in words. */
  min?: number | null;
  max?: number | null;
}

export interface NlParse {
  where: Expr | null;
  readings: Reading[];
  unparsed: string[];
  /** How many cells the question asks for ("20,000 macrophages", "100k T cells"), when it says. Not a filter. */
  amount?: number;
}

interface Entry {
  field: string;
  values: string[];
}

/** Field preference when a phrase names terms in several ontologies. */
const FIELD_ORDER = ["sex", "ancestry", "cell_type", "development_stage", "disease", "tissue", "organism", "donor_status", "tissue_type", "tumor_sample_type", "sample_kind", "perturbation", "assay"];

const STOP = new Set(
  "a an the of from in on at to for with and by as that which are is were was be all any show me find get give list cells cell samples sample studies study donors donor patients patient people individuals subjects tissue tissues derived origin ancestry descent".split(
    " "
  )
);
const NEGATE = new Set(["not", "no", "non", "without", "excluding", "except", "exclude", "but"]);

const SEX_WORDS: Record<string, string> = { female: "female", females: "female", woman: "female", women: "female", girl: "female", girls: "female", male: "male", males: "male", man: "male", men: "male", boy: "male", boys: "male" };
const PROPERTY_WORDS: Record<string, Entry> = {
  healthy: { field: "donor_status", values: ["healthy"] },
  "healthy donor": { field: "donor_status", values: ["healthy"] },
  diseased: { field: "donor_status", values: ["diseased"] },
  organoid: { field: "tissue_type", values: ["organoid"] },
  organoids: { field: "tissue_type", values: ["organoid"] },
  "cell line": { field: "tissue_type", values: ["cell line"] },
  "cell lines": { field: "tissue_type", values: ["cell line"] },
  "primary cell culture": { field: "tissue_type", values: ["primary cell culture"] },
  "primary culture": { field: "tissue_type", values: ["primary cell culture"] },
  "adjacent normal": { field: "tumor_sample_type", values: ["adjacent normal"] },
  metastatic: { field: "tumor_sample_type", values: ["metastatic"] },
  metastasis: { field: "tumor_sample_type", values: ["metastatic"] },
  xenograft: { field: "sample_kind", values: ["xenograft"] },
  "stem cell derived": { field: "sample_kind", values: ["stem_cell"] },
  "ipsc derived": { field: "sample_kind", values: ["stem_cell"] },
  primary: { field: "sample_kind", values: ["primary"] },
  treated: { field: "perturbation", values: ["treated"] },
  knockout: { field: "perturbation", values: ["genetic"] },
  "genetically perturbed": { field: "perturbation", values: ["genetic"] },
  untreated: { field: "perturbation", values: ["control"] },
  // PBMCs are asked for as a source, not as a cell type: the blood they were taken from
  pbmc: { field: "tissue", values: ["UBERON:0000178"] },
};
/** British spellings the ontologies write the American way. */
const SPELLING: [RegExp, string][] = [
  [/tumour/g, "tumor"],
  [/foetal/g, "fetal"],
  [/oesophag/g, "esophag"],
  [/haem/g, "hem"],
  [/anaem/g, "anem"],
  [/oedema/g, "edema"],
  [/leukaem/g, "leukem"],
  [/paediatric/g, "pediatric"],
];

// ── ages in words ────────────────────────────────────────────────────────────
// GEO records an age in whole years, so "over 70" keeps donors recorded as 70 or older and "under 18" those recorded below 18.
const AGE_N = "(\\d{1,3})";
const AGE_UNIT = "(?:\\s*-?\\s*(?:years?|yrs?|y\\.?o\\.?)(?:\\s*-?\\s*olds?)?(?:\\s+of\\s+age)?)";
/** A bare number after "over" or "under" is an age unless it counts something else. */
const NOT_A_COUNT = "(?![,.]?\\d)(?!\\s*(?:%|percent\\b|k\\b|(?:cells?|genes?|umis?|reads?|samples?|studies|study|donors?|patients?|counts?)\\b))";
const BELOW = 0.0001;
type AgeRange = [number | null, number | null];
const AGE_RULES: { re: RegExp; range: (a: number, b: number) => AgeRange; say: (a: number, b: number) => string }[] = [
  { re: new RegExp(`\\b(?:between|from|aged?|ages)\\s+(?:the\\s+ages?\\s+of\\s+)?${AGE_N}\\s*(?:and|to|-|–)\\s*${AGE_N}${AGE_UNIT}?${NOT_A_COUNT}`), range: (a, b) => [a, b], say: (a, b) => `${a} to ${b}` },
  { re: new RegExp(`\\b${AGE_N}\\s*(?:to|-|–)\\s*${AGE_N}${AGE_UNIT}`), range: (a, b) => [a, b], say: (a, b) => `${a} to ${b}` },
  { re: new RegExp(`\\b(?:aged?\\s+)?${AGE_N}${AGE_UNIT}?\\s*(?:\\+|(?:and|or)\\s+(?:over|older|above|up)\\b)`), range: (a) => [a, null], say: (a) => `${a} and over` },
  { re: new RegExp(`\\bat\\s+least\\s+${AGE_N}${AGE_UNIT}`), range: (a) => [a, null], say: (a) => `${a} and over` },
  { re: new RegExp(`\\b(?:over|above|older\\s+than|more\\s+than)\\s+(?:the\\s+age\\s+of|age)\\s+${AGE_N}${AGE_UNIT}?`), range: (a) => [a, null], say: (a) => `${a} and over` },
  { re: new RegExp(`\\b(?:over|above|older\\s+than)\\s+${AGE_N}${AGE_UNIT}?${NOT_A_COUNT}`), range: (a) => [a, null], say: (a) => `${a} and over` },
  { re: new RegExp(`\\bmore\\s+than\\s+${AGE_N}${AGE_UNIT}`), range: (a) => [a, null], say: (a) => `${a} and over` },
  { re: new RegExp(`\\b(?:aged?\\s+)?${AGE_N}${AGE_UNIT}?\\s*(?:and|or)\\s+(?:under|younger|below)\\b`), range: (a) => [null, a + 1 - BELOW], say: (a) => `${a} and under` },
  { re: new RegExp(`\\b(?:under|below|younger\\s+than|less\\s+than)\\s+(?:the\\s+age\\s+of|age)\\s+${AGE_N}${AGE_UNIT}?`), range: (a) => [null, a - BELOW], say: (a) => `under ${a}` },
  { re: new RegExp(`\\b(?:under|below|younger\\s+than)\\s+${AGE_N}${AGE_UNIT}?${NOT_A_COUNT}`), range: (a) => [null, a - BELOW], say: (a) => `under ${a}` },
  { re: new RegExp(`\\bless\\s+than\\s+${AGE_N}${AGE_UNIT}`), range: (a) => [null, a - BELOW], say: (a) => `under ${a}` },
  { re: new RegExp(`\\b(?:aged?)\\s+${AGE_N}${AGE_UNIT}?${NOT_A_COUNT}`), range: (a) => [a, a + 1 - BELOW], say: (a) => `${a}` },
  { re: new RegExp(`\\b${AGE_N}\\s*-?\\s*years?\\s*-?\\s*olds?\\b`), range: (a) => [a, a + 1 - BELOW], say: (a) => `${a}` },
];

/** Take the ages out of a question: the text without them, and one age_years reading (several phrases narrow one range). */
export function readAges(q: string): { rest: string; reading: Reading | null } {
  let rest = q;
  let min: number | null = null;
  let max: number | null = null;
  const texts: string[] = [];
  const said: string[] = [];
  for (const rule of AGE_RULES) {
    for (;;) {
      const m = rule.re.exec(rest.toLowerCase());
      if (!m) break;
      const a = Number(m[1]);
      const b = m[2] !== undefined ? Number(m[2]) : a;
      // not an age: leave the words for the vocabulary
      if (a > 120 || b > 120 || b < a) break;
      let [lo, hi] = rule.range(a, b);
      let words = rule.say(a, b);
      // "not over 70" is under 70 and "not under 18" is 18 and over; a negated span ("not aged 20 to 40") is left to the vocabulary
      const before = /(?:^|\s)(not|no|non|without|excluding|except|exclude)\s+$/i.exec(rest.slice(0, m.index));
      let start = m.index;
      if (before) {
        if (lo !== null && hi !== null) break;
        if (lo !== null) [lo, hi, words] = [null, lo - BELOW, `under ${a}`];
        else [lo, hi, words] = [Math.ceil(hi as number), null, `${Math.ceil(hi as number)} and over`];
        start = m.index - before[0].length + (before[0].length - before[0].trimStart().length);
      }
      if (lo !== null) min = min === null ? lo : Math.max(min, lo);
      if (hi !== null) max = max === null ? hi : Math.min(max, hi);
      texts.push(rest.slice(start, m.index + m[0].length).trim());
      said.push(words);
      rest = `${rest.slice(0, start)} ${rest.slice(m.index + m[0].length)}`;
    }
  }
  if (!texts.length) return { rest: q, reading: null };
  const def = fieldDef("age_years")!;
  return { rest, reading: { text: texts.join(" / "), field: def.name, level: def.level, values: [], labels: [said.join(", ")], negated: false, min, max } };
}

// ── how many ────────────────────────────────────────────────────────────────
const AMOUNT_RE = /(?<![\w.'’-])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|thousand|million)?(?![\w'’%])/i;

/** Take a wanted number of cells out of a question: the first number of a hundred or more that is not a year. */
export function readAmount(q: string): { rest: string; amount: number | null } {
  const m = AMOUNT_RE.exec(q);
  if (!m) return { rest: q, amount: null };
  const unit = (m[2] ?? "").toLowerCase();
  const n = Number(m[1].replace(/,/g, "")) * (unit === "k" || unit === "thousand" ? 1e3 : unit === "m" || unit === "million" ? 1e6 : 1);
  const year = !unit && /^\d{4}$/.test(m[1]) && n >= 1990 && n <= 2040;
  if (!Number.isFinite(n) || n < 100 || year) return { rest: q, amount: null };
  return { rest: `${q.slice(0, m.index)} ${q.slice(m.index + m[0].length)}`, amount: Math.round(n) };
}

let dictMemo: { key: string; dict: Map<string, Entry[]>; maxLen: number } | null = null;

function dictionary(idx: CellIndex, facts: SampleFacts): { dict: Map<string, Entry[]>; maxLen: number } {
  const key = `${idx.version}|${facts.built_at}`;
  if (dictMemo?.key === key) return dictMemo;
  const dict = new Map<string, Entry[]>();
  const add = (phrase: string, field: string, id: string) => {
    const p = normLabel(phrase);
    if (!p || p.length < 2 || STOP.has(p)) return;
    const list = dict.get(p) ?? [];
    const e = list.find((x) => x.field === field);
    if (e) {
      if (!e.values.includes(id)) e.values.push(id);
    } else list.push({ field, values: [id] });
    dict.set(p, list);
  };
  // cell types the index can match (a term or an ancestor of a call)
  const cl = new Set<string>();
  for (const e of idx.cellTypes) if (e.id) [e.id, ...(e.anc ?? []), ...(facts.ancestors[e.id] ?? [])].forEach((x) => cl.add(x));
  for (const id of cl) if (idx.terms[id] ?? facts.labels[id]) add(idx.terms[id] ?? facts.labels[id], "cell_type", id);
  for (const e of idx.cellTypes) if (e.id) add(e.label, "cell_type", e.id);
  for (const [p, ids] of Object.entries(CELL_TYPE_ALIASES)) ids.forEach((id) => add(p, "cell_type", id));
  // sample ontology terms in use (and their ancestors)
  const attrField: Record<string, string> = { tissue: "tissue", disease: "disease", development_stage: "development_stage" };
  const ontField = (id: string): string | null =>
    id.startsWith("UBERON:") ? "tissue" : id.startsWith("MONDO:") ? "disease" : /^(HsapDv|MmusDv):/.test(id) ? "development_stage" : null;
  const usable = new Set<string>();
  for (const [attr, m] of facts.termSamples) if (attrField[attr]) for (const t of m.keys()) [t, ...(facts.ancestors[t] ?? [])].forEach((a) => usable.add(a));
  for (const [id, label] of Object.entries(facts.labels)) {
    const f = ontField(id);
    if (f && usable.has(id)) add(label, f, id);
  }
  for (const [syn, ids] of Object.entries(facts.synonyms))
    for (const id of ids) {
      const f = ontField(id);
      if (f && usable.has(id)) add(syn, f, id);
      if (id.startsWith("CL:") && cl.has(id)) add(syn, "cell_type", id);
    }
  for (const [p, ids] of Object.entries(STAGE_ALIASES)) ids.forEach((id) => add(p, "development_stage", id));
  for (const [p, ids] of Object.entries(ANCESTRY_ALIASES)) ids.forEach((id) => add(p, "ancestry", id));
  for (const [id, l] of Object.entries(HANCESTRO_LABELS)) add(l, "ancestry", id);
  for (const [w, s] of Object.entries(SEX_WORDS)) add(w, "sex", s);
  for (const [p, e] of Object.entries(PROPERTY_WORDS)) e.values.forEach((v) => add(p, e.field, v));
  for (const org of facts.vocab.organism) add(org, "organism", org);
  for (const a of facts.vocab.assay) if (!/unknown|version unconfirmed|not single/i.test(a)) add(a, "assay", a);
  let maxLen = 1;
  for (const p of dict.keys()) maxLen = Math.max(maxLen, p.split(" ").length);
  dictMemo = { key, dict, maxLen: Math.min(maxLen, 8) };
  return dictMemo;
}

function variants(p: string): string[] {
  const out = new Set<string>([p]);
  let am = p;
  for (const [re, to] of SPELLING) am = am.replace(re, to);
  out.add(am);
  for (const x of [...out]) {
    const words = x.split(" ");
    const last = words[words.length - 1];
    const sing = last.endsWith("ies") ? last.slice(0, -3) + "y" : last.endsWith("ses") ? last.slice(0, -2) : last.endsWith("s") && !last.endsWith("ss") ? last.slice(0, -1) : last;
    out.add([...words.slice(0, -1), sing].join(" "));
    // "t cells from" -> "t cell": a plural inner word ("cells") before a qualifier is rare; leave it
  }
  return [...out];
}

function tokenize(q: string): string[] {
  return normLabel(q)
    .replace(/[“”"(),;:!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Read a question with the vocabulary alone (pure). */
export function parseCellQuestion(q: string, idx: CellIndex, facts: SampleFacts): NlParse {
  const { dict, maxLen } = dictionary(idx, facts);
  const readings: Reading[] = [];
  const unparsed: string[] = [];
  // ontology ids written into the question ("CL:0000084", "cl:84", "CL_0000084") name their term; the term's descendants follow from the filter itself
  const idRe = /(?<![\w:])(?:(?:cl|uberon|mondo)[:_]\d+|hancestro[:_]\d{4})(?![\w:])/gi;
  const ages = readAges(q);
  const wanted = readAmount(ages.rest);
  const rest = wanted.rest.replace(idRe, (m) => {
    const id = /^hancestro/i.test(m) ? `HANCESTRO:${m.slice(10)}` : normalizeOboId(m);
    const field = id.startsWith("CL:") ? "cell_type" : id.startsWith("HANCESTRO:") ? "ancestry" : id.startsWith("UBERON:") ? "tissue" : "disease";
    const known = field === "cell_type" ? !!(idx.terms[id] ?? facts.labels[id]) : field === "ancestry" ? !!HANCESTRO_LABELS[id] : !!facts.labels[id];
    if (known) {
      const def = fieldDef(field)!;
      readings.push({ text: m, field: def.name, level: def.level, values: [id], labels: [idx.terms[id] ?? facts.labels[id] ?? HANCESTRO_LABELS[id] ?? id], negated: false });
    } else unparsed.push(m);
    return " ";
  });
  const toks = tokenize(rest);
  let neg = false;
  let orNext = false;
  const label = (field: string, v: string) => idx.terms[v] ?? facts.labels[v] ?? HANCESTRO_LABELS[v] ?? v;
  for (let i = 0; i < toks.length; ) {
    const t = toks[i];
    if (NEGATE.has(t)) {
      neg = true;
      i++;
      continue;
    }
    if (t === "or") {
      orNext = true;
      i++;
      continue;
    }
    let hit: { len: number; entry: Entry; text: string } | null = null;
    for (let L = Math.min(maxLen, toks.length - i); L >= 1 && !hit; L--) {
      const phrase = toks.slice(i, i + L).join(" ");
      for (const v of variants(phrase)) {
        const list = dict.get(v);
        if (!list) continue;
        const entry = [...list].sort((a, b) => FIELD_ORDER.indexOf(a.field) - FIELD_ORDER.indexOf(b.field))[0];
        hit = { len: L, entry, text: phrase };
        break;
      }
      // organisms by common name ("human", "mouse"), when the atlas has them
      if (!hit && L <= 2) {
        const sci = organismToScientific(phrase);
        if (sci && facts.vocab.organism.includes(sci)) hit = { len: L, entry: { field: "organism", values: [sci] }, text: phrase };
      }
    }
    if (!hit && /^non-./.test(t)) {
      // "non-small cell lung carcinoma" is a term; "non-T cells" negates what follows
      neg = true;
      toks[i] = t.slice(4);
      continue;
    }
    if (!hit) {
      if (!STOP.has(t) && t !== "and") unparsed.push(t);
      i++;
      continue;
    }
    const sameField = readings.find((r) => r.field === hit!.entry.field && r.negated === neg);
    if (sameField && (orNext || !neg)) {
      for (const v of hit.entry.values) if (!sameField.values.includes(v)) sameField.values.push(v);
      sameField.labels = sameField.values.map((v) => label(sameField.field, v));
      sameField.text += ` / ${hit.text}`;
    } else {
      const def = fieldDef(hit.entry.field)!;
      readings.push({ text: hit.text, field: def.name, level: def.level, values: [...hit.entry.values], labels: hit.entry.values.map((v) => label(def.name, v)), negated: neg });
    }
    neg = false;
    orNext = false;
    i += hit.len;
  }
  if (ages.reading) readings.push(ages.reading);
  return { where: toWhere(readings), readings, unparsed, ...(wanted.amount ? { amount: wanted.amount } : {}) };
}

export function toWhere(readings: Reading[]): Expr | null {
  const parts: Expr[] = readings.map((r) => {
    const ranged = r.min !== undefined || r.max !== undefined;
    const leaf: Leaf = ranged ? { field: r.field, ...(r.min != null ? { min: r.min } : {}), ...(r.max != null ? { max: r.max } : {}) } : { field: r.field, any: [...r.values].sort() };
    return r.negated ? { not: leaf } : leaf;
  });
  return parts.length === 0 ? null : parts.length === 1 ? parts[0] : { and: parts };
}
