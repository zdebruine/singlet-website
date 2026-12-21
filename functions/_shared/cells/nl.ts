/**
 * A plain-English cell question -> a cell-search filter (./query.ts), shown back as the filters it read.
 *
 * Vocabulary first, as the catalog search does (../interpret.ts): the longest phrase that is a label or synonym of a term the atlas uses
 * (CL cell types of the cell index, UBERON tissues, MONDO diseases, HsapDv/MmusDv stages, HANCESTRO ancestries; ontology_label synonyms),
 * the shared reading rules (../cell-reading-rules.ts: abbreviations, eponyms, plain names of tissues and cells, sample properties), the
 * perturbation agents the atlas holds (drugs, cytokines, target genes), sex words and explicit species words. "not", "non-", "without",
 * "excluding" negate the next phrase and the list that follows it; several values of one field are OR-ed ("lung or liver", "T cells and
 * B cells"); "or" between two fields ORs them ("from lung or from IPF patients"); different fields are AND-ed. An age in words ("over the
 * age of 70", "under 18", "aged 20 to 40") becomes a range of age_years.
 *
 * Every word is either used or shown: words that only say what the question wants (a comparison, matched controls, an amount, balance)
 * are returned as `used`, and words the vocabulary cannot place as `unparsed`, which the endpoint may hand to a model (./nl-model.ts) that
 * can only pick among terms the atlas holds. A word misspelt by a letter or two ("alzhiemer", "kidny") is read as the term it is closest
 * to and the reading says so (`corrected`). An abbreviation that names several terms is read as the one the rules name and the others are
 * listed (`alternatives`).
 *
 * A comparison ("X versus Y", "compare X and Y", "X and matched controls", a disease and healthy donors in one question) is read into two
 * named groups, each a filter (./nl-compare.ts); `where` is then the cells of either group.
 */
import type { CellIndex } from "./atlas-index";
import { fieldDef } from "./fields";
import { ANCESTRY_ALIASES, CELL_TYPE_ALIASES, STAGE_ALIASES, normalizeOboId, type Expr, type Leaf } from "./query";
import { normLabel, type SampleFacts } from "./sample-facts";
import { HANCESTRO_LABELS } from "../hancestro";
import { readAmount } from "./amount";
import { AGENT_MODIFIERS, AGENT_SYNONYMS, ASSAY_PHRASES, CELL_PHRASES, DISEASE_ABBREVIATIONS, DISEASE_ADJECTIVES, EPONYM_DISEASE, EXPRESSION_WORDS, PROPERTY_PHRASES, SPECIES_WORDS, TISSUE_PHRASES, agentName } from "../cell-reading-rules";
import { readComparison } from "./nl-compare";

export { readAmount };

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
  /** Readings that share an `or` are alternatives: one of them must hold ("from lung or from IPF patients"). */
  or?: number;
  /** The words were read as a near spelling of this phrase ("alzhiemer" as "alzheimer"). */
  corrected?: string;
  /** Other terms the same words name (an abbreviation of several diseases); the reading took `values`. */
  alternatives?: { id: string; label: string }[];
  /** The side of a comparison the reading belongs to; absent when it holds for both groups. */
  side?: "a" | "b";
}

/** One side of a comparison: a name to show and the filter of its cells. */
export interface Group {
  name: string;
  where: Expr | null;
  /** how the side was made: read from the question, or the natural control of group a (contrast.ts suggestControls) */
  source: "question" | "control";
  /** set by the endpoint (http.ts groupsCounted): the group's own cells, samples, donors and studies */
  counts?: { cells: number; samples: number; studies: number; donors: number };
  /** set by the endpoint: the terms each of the group's filters covers (as /api/cells `filters`) */
  filters?: unknown[];
}

export interface NlParse {
  where: Expr | null;
  readings: Reading[];
  /** words the reading could not place: shown as not used */
  unparsed: string[];
  /** words that say what the question wants rather than a filter (comparison, matching, balance, amount): used */
  used: string[];
  /** How many cells the question asks for ("20,000 macrophages", "100k T cells"), when it says. Not a filter. */
  amount?: number;
  /** A comparison: two named groups, each a filter. `where` is then the cells of either. */
  groups?: { a: Group; b: Group };
  /** Every comparison, when the question makes more than one ("lung cancer and COPD vs healthy"): `groups` is then the first. */
  contrasts?: { a: Group; b: Group }[];
  /** what to even out between or within the groups: fields (sex, age_band, donor, study) or true for equal shares */
  balance?: string[] | true;
  /** the question asks for matched controls (the controls ranked by how well they match: contrast.ts) */
  match?: boolean;
  /** things the reader should know about the reading (a species the atlas does not hold, gene expression asked for) */
  notes: string[];
}

interface Entry {
  field: string;
  values: string[];
  /** the values a reading rule names first (an abbreviation): the rest become alternatives */
  prio?: string[];
}

/** Field preference when a phrase names terms in several fields. */
const FIELD_ORDER = [
  "sex", "ancestry", "cell_type", "development_stage", "disease", "tissue", "organism", "perturbation_agent", "suspension_type", "sample_source",
  "tumor_sample_type", "perturbation_role", "perturbation_type", "donor_status", "perturbation", "assay",
];

export const STOP = new Set(
  "a an the of from in on at to for with and by as that which are is were was be all any show me find get give list please send fetch pull take download i need want would like just cells cell samples sample studies study donors donor patients patient people individuals subjects tissue tissues derived origin ancestry descent who whose have has had their its those these there some set".split(
    " "
  )
);
/** Words that set two sides against each other: understood when a comparison was read, shown as not used otherwise. */
export const COMPARE = new Set(["versus", "vs", "vs.", "compared", "against", "compare", "comparison", "relative"]);
const HEALTHY = "PATO:0000461";
const NEGATE = new Set(["not", "no", "non", "without", "excluding", "except", "exclude", "but", "nor"]);

const SEX_WORDS: Record<string, string> = { female: "female", females: "female", woman: "female", women: "female", girl: "female", girls: "female", male: "male", males: "male", man: "male", men: "male", boy: "male", boys: "male" };
const PROPERTY_WORDS: Record<string, Entry> = {
  healthy: { field: "donor_status", values: ["healthy"] },
  "healthy donor": { field: "donor_status", values: ["healthy"] },
  "healthy control": { field: "donor_status", values: ["healthy"] },
  "healthy volunteer": { field: "donor_status", values: ["healthy"] },
  "healthy individual": { field: "donor_status", values: ["healthy"] },
  "healthy subject": { field: "donor_status", values: ["healthy"] },
  diseased: { field: "donor_status", values: ["diseased"] },
  treated: { field: "perturbation", values: ["treated"] },
  knockout: { field: "perturbation", values: ["genetic"] },
  "genetically perturbed": { field: "perturbation", values: ["genetic"] },
  // PBMCs are asked for as a source, not as a cell type: the blood they were taken from
  pbmc: { field: "tissue", values: ["UBERON:0000178"] },
  ...Object.fromEntries(Object.entries(PROPERTY_PHRASES).map(([k, v]) => [k, { field: v.field, values: v.values }])),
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
  [/oestr/g, "estr"],
];

// ── ages in words ────────────────────────────────────────────────────────────
// GEO records an age in whole years, so "over 70" keeps donors recorded as 70 or older and "under 18" those recorded
// below 18. The rules are strict on purpose: a number is an age only when the words around it say so. Anything else
// ("over 100 macrophages", "Ki-67+", "under 6 months") is left alone, and an age that cannot be one range ("under 30
// or over 50", "not aged 20 to 40") is taken out and reported as not used rather than guessed at.

/** A number that stands on its own: not the tail of a name ("Ki-67", "COVID-19", "CD8") or of a larger number. */
const AGE_N = "(?<![\\w.,:'’+-])(\\d{1,3})";
/** The far end of a span ("20 to 40"). */
const AGE_N2 = "(\\d{1,3})";
const YEARS = "\\s*-?\\s*(?:years?|yrs?|y\\.?o\\.?)(?![\\w])(?:\\s*-?\\s*olds?\\b)?(?:\\s+of\\s+age\\b)?";
/** After a bare number, the phrase must end: another noun ("over 50 B cells", "under 6 months") means it is not an age. */
const PHRASE_ENDS = "(?![,.]?\\d)(?=\\s*(?:$|[,.;:)!?]|(?:and|or|but|from|in|with|who|that|which|only|vs|versus)\\b))";
const IN_YEARS = `(?:${YEARS}|${PHRASE_ENDS})`;
/** After "the age of N": anything but another unit or more digits. */
const NOT_ANOTHER_UNIT = "(?![,.]?\\d)(?!\\s*(?:months?|mos?|weeks?|wks?|days?|hours?|hrs?)\\b)";
const BELOW = 0.0001;
type AgeRange = [number | null, number | null];
const AGE_RULES: { re: RegExp; range: (a: number, b: number) => AgeRange; say: (a: number, b: number) => string }[] = [
  [`\\b(?:between|from|aged?|ages)\\s+(?:the\\s+ages?\\s+of\\s+)?${AGE_N}\\s*(?:and|to|-|–)\\s*${AGE_N2}${IN_YEARS}`, (a: number, b: number): AgeRange => [a, b], (a: number, b: number) => `${a} to ${b}`],
  [`${AGE_N}\\s*(?:to|-|–)\\s*${AGE_N2}${YEARS}`, (a: number, b: number): AgeRange => [a, b], (a: number, b: number) => `${a} to ${b}`],
  [`(?:\\baged?\\s+)?${AGE_N}(?:${YEARS})?(?:\\s*\\+${PHRASE_ENDS}|\\s+(?:and|or)\\s+(?:over|older|above|up)\\b(?!\\s+\\d))`, (a: number): AgeRange => [a, null], (a: number) => `${a} and over`],
  [`\\bat\\s+least\\s+${AGE_N}${YEARS}`, (a: number): AgeRange => [a, null], (a: number) => `${a} and over`],
  [`\\b(?:over|above|older\\s+than|more\\s+than)\\s+(?:the\\s+age\\s+of|age)\\s+${AGE_N}(?:${YEARS}|${NOT_ANOTHER_UNIT})`, (a: number): AgeRange => [a, null], (a: number) => `${a} and over`],
  [`\\b(?:over|above|older\\s+than)\\s+${AGE_N}${IN_YEARS}`, (a: number): AgeRange => [a, null], (a: number) => `${a} and over`],
  [`\\bmore\\s+than\\s+${AGE_N}${YEARS}`, (a: number): AgeRange => [a, null], (a: number) => `${a} and over`],
  [`(?:\\baged?\\s+)?${AGE_N}(?:${YEARS})?\\s+(?:and|or)\\s+(?:under|younger|below)\\b(?!\\s+\\d)`, (a: number): AgeRange => [null, a + 1 - BELOW], (a: number) => `${a} and under`],
  [`\\b(?:under|below|younger\\s+than|less\\s+than)\\s+(?:the\\s+age\\s+of|age)\\s+${AGE_N}(?:${YEARS}|${NOT_ANOTHER_UNIT})`, (a: number): AgeRange => [null, a - BELOW], (a: number) => `under ${a}`],
  [`\\b(?:under|below|younger\\s+than)\\s+${AGE_N}${IN_YEARS}`, (a: number): AgeRange => [null, a - BELOW], (a: number) => `under ${a}`],
  [`\\bless\\s+than\\s+${AGE_N}${YEARS}`, (a: number): AgeRange => [null, a - BELOW], (a: number) => `under ${a}`],
  [`\\baged?\\s+${AGE_N}${IN_YEARS}`, (a: number): AgeRange => [a, a + 1 - BELOW], (a: number) => `${a}`],
  [`${AGE_N}\\s*-?\\s*years?\\s*-?\\s*olds?\\b`, (a: number): AgeRange => [a, a + 1 - BELOW], (a: number) => `${a}`],
].map(([re, range, say]) => ({ re: new RegExp(re as string, "g"), range: range as (a: number, b: number) => AgeRange, say: say as (a: number, b: number) => string }));
/** "aged 200", "age 150": said as an age, but no donor is that old. */
const NOT_AN_AGE = /\b(?:aged?|ages)\s+(\d{3,})\b(?:\s*(?:years?|yrs?)(?:\s*-?\s*olds?)?)?/gi;

const NEGATION_BEFORE = /(?:^|\s)(?:not|no|non|without|excluding|except|exclude)\s+$/i;

/**
 * Take the ages out of a question: the text without them, one age_years reading (several phrases narrow one range), and
 * the age phrases that were understood as ages but cannot be said as one range, which the caller reports as not used.
 */
export function readAges(q: string): { rest: string; reading: Reading | null; unused: string[] } {
  let rest = q;
  let min: number | null = null;
  let max: number | null = null;
  const texts: string[] = [];
  const said: string[] = [];
  const unused: string[] = [];
  rest = rest.replace(NOT_AN_AGE, (m) => {
    unused.push(m.trim());
    return " ";
  });
  for (const rule of AGE_RULES) {
    let from = 0;
    for (;;) {
      rule.re.lastIndex = from;
      const m = rule.re.exec(rest.toLowerCase());
      if (!m) break;
      const a = Number(m[1]);
      const b = m[2] !== undefined ? Number(m[2]) : a;
      // not an age: leave the words where they are and look further along
      if (a > 120 || b > 120 || b < a) {
        from = m.index + 1;
        continue;
      }
      let [lo, hi] = rule.range(a, b);
      let words = rule.say(a, b);
      const before = NEGATION_BEFORE.exec(rest.slice(0, m.index));
      const start = before ? m.index - before[0].trimStart().length : m.index;
      const text = rest.slice(start, m.index + m[0].length).trim();
      rest = `${rest.slice(0, start)} ${rest.slice(m.index + m[0].length)}`;
      from = start;
      if (before && lo !== null && hi !== null) {
        // "not aged 20 to 40" is two ranges
        unused.push(text);
        continue;
      }
      // "not over 70" is under 70, and "not under 18" is 18 and over
      if (before && lo !== null) [lo, hi, words] = [null, lo - BELOW, `under ${a}`];
      else if (before) [lo, hi, words] = [Math.ceil(hi as number), null, `${Math.ceil(hi as number)} and over`];
      if (lo !== null) min = min === null ? lo : Math.max(min, lo);
      if (hi !== null) max = max === null ? hi : Math.min(max, hi);
      texts.push(text);
      said.push(words);
    }
  }
  // "under 30 or over 50" leaves nothing between its bounds: two ranges, which one filter cannot hold
  if (min !== null && max !== null && min > max) return { rest, reading: null, unused: [...unused, ...texts] };
  if (!texts.length) return { rest, reading: null, unused };
  const def = fieldDef("age_years")!;
  return { rest, reading: { text: texts.join(" / "), field: def.name, level: def.level, values: [], labels: [said.join(", ")], negated: false, min, max }, unused };
}

// ── the dictionary ──────────────────────────────────────────────────────────

export interface Dictionary {
  dict: Map<string, Entry[]>;
  maxLen: number;
  /** phrases by length, for near spellings */
  byLength: Map<number, string[]>;
  /** agent names, so a gene symbol or drug the atlas does not hold can be told from other words */
  agentNames: Set<string>;
}

let dictMemo: { key: string; d: Dictionary } | null = null;

/** Agent names that are words of the question rather than agents ("mutant", "control"): never read as an agent. */
const NOT_AGENTS = new Set([...AGENT_MODIFIERS, "control", "controls", "vehicle", "untreated", "mock", "wild type", "wild-type", "other", "none", "baseline", "placebo", "normal", "healthy", "disease", "positive", "negative", "high", "low", "on", "off"]);

export function dictionary(idx: CellIndex, facts: SampleFacts): Dictionary {
  const key = `${idx.version}|${facts.built_at}`;
  if (dictMemo?.key === key) return dictMemo.d;
  const dict = new Map<string, Entry[]>();
  const add = (phrase: string, field: string, id: string, prio = false) => {
    const p = normLabel(phrase);
    if (!p || p.length < 2 || STOP.has(p)) return;
    const list = dict.get(p) ?? [];
    let e = list.find((x) => x.field === field);
    if (!e) list.push((e = { field, values: [] }));
    if (!e.values.includes(id)) e.values.push(id);
    if (prio) (e.prio ??= []).includes(id) || e.prio.push(id);
    dict.set(p, list);
  };
  // cell types the index can match (a term or an ancestor of a call)
  const cl = new Set<string>();
  for (const e of idx.cellTypes) if (e.id) [e.id, ...(e.anc ?? []), ...(facts.ancestors[e.id] ?? [])].forEach((x) => cl.add(x));
  for (const id of cl) if (idx.terms[id] ?? facts.labels[id]) add(idx.terms[id] ?? facts.labels[id], "cell_type", id);
  for (const e of idx.cellTypes) if (e.id && /^CL:/.test(e.id)) add(e.label, "cell_type", e.id);
  for (const [p, ids] of Object.entries(CELL_TYPE_ALIASES)) ids.forEach((id) => add(p, "cell_type", id));
  // sample ontology terms in use (and their ancestors)
  const attrField: Record<string, string> = { tissue: "tissue", disease: "disease", development_stage: "development_stage", assay: "assay" };
  const ontField = (id: string): string | null =>
    id.startsWith("UBERON:") ? "tissue" : id.startsWith("MONDO:") ? "disease" : /^(HsapDv|MmusDv):/.test(id) ? "development_stage" : id.startsWith("EFO:") ? "assay" : null;
  const usable = new Set<string>();
  for (const [attr, m] of facts.termSamples) if (attrField[attr]) for (const t of m.keys()) [t, ...(facts.ancestors[t] ?? [])].forEach((a) => usable.add(a));
  // labels of the terms in use, so a rule can name a term by its label
  const byLabel = new Map<string, string[]>();
  const label = (id: string, l: string) => {
    const k = normLabel(l);
    const list = byLabel.get(k) ?? [];
    if (!list.includes(id)) list.push(id);
    byLabel.set(k, list);
  };
  for (const [id, l] of Object.entries(facts.labels)) {
    const f = ontField(id);
    if (f && usable.has(id)) {
      add(l, f, id);
      label(id, l);
      // "Alzheimer's", "Crohn's": the eponym of "<Name> disease"
      const ep = f === "disease" ? EPONYM_DISEASE.exec(l) : null;
      if (ep) add(ep[1], "disease", id);
    }
  }
  for (const id of cl) if (idx.terms[id] ?? facts.labels[id]) label(id, idx.terms[id] ?? facts.labels[id]);
  for (const [syn, ids] of Object.entries(facts.synonyms))
    for (const id of ids) {
      const f = ontField(id);
      // ontology abbreviations of three letters or fewer are read only where a rule names them (below)
      if (f && usable.has(id) && !(f === "disease" && syn.replace(/[^a-z0-9]/g, "").length <= 3)) add(syn, f, id);
      if (id.startsWith("CL:") && cl.has(id)) add(syn, "cell_type", id);
    }
  for (const [syn, ids] of Object.entries(facts.synonyms)) for (const id of ids) if (id.startsWith("MONDO:") && usable.has(id) && syn.replace(/[^a-z0-9]/g, "").length <= 3) add(syn, "disease", id);
  const ruleIds = (l: string, prefix: RegExp) => (byLabel.get(normLabel(l)) ?? []).filter((id) => prefix.test(id));
  for (const [abbr, labels] of Object.entries(DISEASE_ABBREVIATIONS)) for (const l of labels) for (const id of ruleIds(l, /^MONDO:/)) add(abbr, "disease", id, true);
  for (const [adj, l] of Object.entries(DISEASE_ADJECTIVES)) for (const id of ruleIds(l, /^MONDO:/)) add(adj, "disease", id);
  for (const [p, l] of Object.entries(TISSUE_PHRASES)) for (const id of ruleIds(l, /^UBERON:/)) add(p, "tissue", id);
  for (const [p, l] of Object.entries(CELL_PHRASES)) for (const id of ruleIds(l, /^CL:/)) add(p, "cell_type", id);
  for (const [p, ids] of Object.entries(STAGE_ALIASES)) ids.forEach((id) => add(p, "development_stage", id));
  for (const [p, ids] of Object.entries(ANCESTRY_ALIASES)) ids.forEach((id) => add(p, "ancestry", id));
  for (const [id, l] of Object.entries(HANCESTRO_LABELS)) add(l, "ancestry", id);
  for (const [w, s] of Object.entries(SEX_WORDS)) add(w, "sex", s);
  for (const [p, e] of Object.entries(PROPERTY_WORDS)) e.values.forEach((v) => add(p, e.field, v));
  for (const [w, sci] of Object.entries(SPECIES_WORDS)) if (facts.vocab.organism.includes(sci)) add(w, "organism", sci);
  for (const [p, l] of Object.entries(ASSAY_PHRASES)) for (const id of ruleIds(l, /^EFO:/)) add(p, "assay", id);
  // perturbation agents the atlas holds, by the name a reader would write (cell-reading-rules.ts agentName)
  const agentNames = new Set<string>();
  const agents = facts.sets?.perturbation_agent ?? {};
  // ontology ids first: a name the atlas also stores as free text ("before venetoclax") reads as the term
  const isId = (k: string) => /^[A-Za-z]+[:_]\w|^ENS[A-Z]*G\d/.test(k);
  for (const k of Object.keys(agents).sort((x, y) => Number(isId(y)) - Number(isId(x)))) {
    for (const l of new Set([facts.set_labels?.[k] ?? k, ...(isId(k) ? [] : [k])])) {
      const name = agentName(l);
      // a name already read as another kind of term ("hiv" the disease) stays that term; one name may stand for several agent ids
      // free text ("before dexamethasone", "tacrolimus, mycophenolate, steroids") joins a name only when no ontology id has it
      if (!name || NOT_AGENTS.has(name) || name.length < 3 || dict.get(normLabel(name))?.some((e) => e.field !== "perturbation_agent" || !isId(k))) continue;
      add(name, "perturbation_agent", k);
      agentNames.add(normLabel(name));
    }
  }
  for (const [syn, name] of Object.entries(AGENT_SYNONYMS)) {
    const e = dict.get(normLabel(name))?.find((x) => x.field === "perturbation_agent");
    if (e && !dict.has(normLabel(syn))) e.values.forEach((v) => add(syn, "perturbation_agent", v));
  }
  let maxLen = 1;
  const byLength = new Map<number, string[]>();
  for (const p of dict.keys()) {
    maxLen = Math.max(maxLen, p.split(" ").length);
    if (p.length >= 4) (byLength.get(p.length) ?? byLength.set(p.length, []).get(p.length)!).push(p);
  }
  const d: Dictionary = { dict, maxLen: Math.min(maxLen, 8), byLength, agentNames };
  dictMemo = { key, d };
  return d;
}

function variants(p: string): string[] {
  const out = new Set<string>([p]);
  // "Alzheimer's disease" is "Alzheimer disease" in MONDO; "infants'" is "infants"
  if (/['’]s\b/.test(p)) out.add(p.replace(/['’]s\b/g, ""));
  if (/['’](?=\s|$)/.test(p)) out.add(p.replace(/['’](?=\s|$)/g, ""));
  let am = p;
  for (const [re, to] of SPELLING) am = am.replace(re, to);
  out.add(am);
  for (const x of [...out]) {
    const words = x.split(" ");
    const last = words[words.length - 1];
    const sing = last.endsWith("ies") ? last.slice(0, -3) + "y" : last.endsWith("ses") ? last.slice(0, -2) : last.endsWith("s") && !last.endsWith("ss") ? last.slice(0, -1) : last;
    out.add([...words.slice(0, -1), sing].join(" "));
  }
  return [...out];
}

function tokenize(q: string): string[] {
  return normLabel(q)
    .replace(/[“”"(),;:!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((t) => t.replace(/^['’]+|(?<!s)['’]+$/g, "").replace(/\.$/, ""))
    .filter(Boolean);
}

// ── near spellings ──────────────────────────────────────────────────────────

/** Damerau-Levenshtein distance (adjacent transpositions count once), stopping early past `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const m = a.length;
  const n = b.length;
  let prev2 = new Array<number>(n + 1).fill(0);
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = new Array<number>(n + 1).fill(0);
    cur[0] = i;
    let best = cur[0];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[n];
}

/** Words never taken for a misspelling: they mean something of their own in a question. */
const NOT_TYPOS = new Set([...COMPARE, "controls", "control", "matched", "balanced", "cases", "normal", "people", "humans", "mouse", "mice", "plant", "plants", "smokers", "smoker", "screens", "lesional", "infected", "carriers", "copies", "studies", "published", "thousand", "million", "before", "after", "during", "between", "within", "across", "around", "about"]);

/** The phrase a misspelt span is closest to: one edit for up to 8 letters, two beyond; the first letter must agree; one best only. */
function nearPhrase(span: string, d: Dictionary): string | null {
  if (span.length < 5 || NOT_TYPOS.has(span) || /\d/.test(span)) return null;
  const max = span.length >= 9 ? 2 : 1;
  let best: string | null = null;
  let bestD = max + 1;
  let ties = 0;
  for (let len = span.length - max; len <= span.length + max; len++) {
    for (const p of d.byLength.get(len) ?? []) {
      if (p[0] !== span[0]) continue;
      const e = editDistance(span, p, max);
      if (e < bestD) [best, bestD, ties] = [p, e, 0];
      // "beta cell" and "beta cells" are one term: a tie only between phrases that name different things
      else if (e === bestD && p !== best && JSON.stringify(d.dict.get(p)) !== JSON.stringify(d.dict.get(best!))) ties++;
    }
  }
  return best && bestD <= max && ties === 0 ? best : null;
}

// ── reading a span of words ─────────────────────────────────────────────────

export interface SpanReading {
  readings: Reading[];
  unparsed: string[];
  used: string[];
  notes: string[];
  /** the span says "cells" with no cell type ("nuclei vs cells"): a comparison may read it as whole cells */
  bareCells: boolean;
}

export interface SpanOptions {
  /** fields to prefer: a cell type named after a word read alone as one of these is split ("liver macrophages" beside "lung") */
  prefer?: Set<string>;
}

let orIds = 0;

/**
 * Diseases in use whose label holds every word of a phrase no term spells out ("pulmonary fibrosis": idiopathic pulmonary fibrosis,
 * interstitial ...), or none when the words are too common to name a few.
 */
function diseasesNamed(words: string[], facts: SampleFacts): string[] {
  const hit: string[] = [];
  for (const id of facts.termSamples.get("disease")?.keys() ?? []) {
    const label = new Set((facts.labels[id] ?? "").toLowerCase().split(/[^a-z0-9]+/));
    if (words.every((w) => label.has(w))) hit.push(id);
  }
  return hit.length <= 8 ? hit : [];
}

/** Words that name cancer in general: beside a named cancer ("PDAC tumours", "NSCLC malignant cells") they add nothing to it. */
const GENERIC_CANCER = /^(?:tumou?rs?|cancers?|neoplasms?|malignant(?: cells?)?|malignanc(?:y|ies)|carcinomas?|tumou?r cells?|cancer cells?)$/;

/** Read a span of a question with the vocabulary alone (pure): ontology ids, ages, then phrases word by word. */
export function readSpan(text: string, idx: CellIndex, facts: SampleFacts, opts: SpanOptions = {}): SpanReading {
  const d = dictionary(idx, facts);
  const { dict, maxLen } = d;
  const readings: Reading[] = [];
  const unparsed: string[] = [];
  const used: string[] = [];
  const notes: string[] = [];
  let bareCells = false;
  // ontology ids written into the question ("CL:0000084", "cl:84", "CL_0000084") name their term; the term's descendants follow from the filter itself
  const idRe = /(?<![\w:])(?:(?:cl|uberon|mondo)[:_]\d+|hancestro[:_]\d{4})(?![\w:])/gi;
  const withoutIds = text.replace(idRe, (m) => {
    const id = /^hancestro/i.test(m) ? `HANCESTRO:${m.slice(10)}` : normalizeOboId(m);
    const field = id.startsWith("CL:") ? "cell_type" : id.startsWith("HANCESTRO:") ? "ancestry" : id.startsWith("UBERON:") ? "tissue" : "disease";
    const known = field === "cell_type" ? !!(idx.terms[id] ?? facts.labels[id]) : field === "ancestry" ? !!HANCESTRO_LABELS[id] : !!facts.labels[id];
    if (known) {
      const def = fieldDef(field)!;
      readings.push({ text: m, field: def.name, level: def.level, values: [id], labels: [idx.terms[id] ?? facts.labels[id] ?? HANCESTRO_LABELS[id] ?? id], negated: false });
    } else unparsed.push(m);
    return " ";
  });
  const ages = readAges(withoutIds);
  unparsed.push(...ages.unused);
  const toks = tokenize(ages.rest);
  let neg = false;
  let orNext = false;
  /** the reading a negation or an "or" carries on to ("not from lung or liver") */
  let last: Reading | null = null;
  const label = (v: string) => idx.terms[v] ?? facts.labels[v] ?? HANCESTRO_LABELS[v] ?? facts.set_labels?.[v] ?? v;
  const lookup = (phrase: string): { entry: Entry; list: Entry[] } | null => {
    for (const v of variants(phrase)) {
      const list = dict.get(v);
      if (list) return { entry: [...list].sort((a, b) => FIELD_ORDER.indexOf(a.field) - FIELD_ORDER.indexOf(b.field))[0], list };
    }
    return null;
  };
  for (let i = 0; i < toks.length; ) {
    const t = toks[i];
    if (NEGATE.has(t)) {
      neg = true;
      i++;
      continue;
    }
    if (t === "or" || t === "and/or") {
      orNext = true;
      i++;
      continue;
    }
    let hit: { len: number; entry: Entry; text: string; corrected?: string } | null = null;
    for (let L = Math.min(maxLen, toks.length - i); L >= 1 && !hit; L--) {
      const phrase = toks.slice(i, i + L).join(" ");
      const found = lookup(phrase);
      if (!found) continue;
      // a longer phrase starting with a word the other side of a comparison reads as one of its fields is split ("liver macrophages")
      // (a cell named after its organ; a disease named after one, "lung cancer", stays whole)
      if (L > 1 && opts.prefer?.size && found.entry.field === "cell_type") {
        const head = lookup(toks[i]);
        if (head && opts.prefer.has(head.entry.field) && head.entry.field !== found.entry.field) continue;
      }
      hit = { len: L, entry: found.entry, text: phrase };
    }
    if (!hit && /^non-./.test(t)) {
      // "non-small cell lung carcinoma" is a term; "non-T cells" negates what follows
      neg = true;
      toks[i] = t.slice(4);
      continue;
    }
    if (!hit && /^un\w{4,}/.test(t) && lookup(t.slice(2))) {
      // "untreated" is a word of its own (above); "uninfected", "unaffected" in a comparison are handled by nl-compare
      neg = true;
      toks[i] = t.slice(2);
      continue;
    }
    if (!hit && /-/.test(t) && t.length > 2) {
      // "dexamethasone-treated", "HIV-infected", "LPS-stimulated": the parts
      toks.splice(i, 1, ...t.split("-").filter(Boolean));
      continue;
    }
    if (!hit) {
      // a misspelling: the longest span of up to three words that is one or two letters from a phrase
      for (let L = Math.min(3, toks.length - i); L >= 1 && !hit; L--) {
        const span = toks.slice(i, i + L).join(" ");
        if (L === 1 && (STOP.has(span) || COMPARE.has(span))) break;
        const near = nearPhrase(span, d);
        const found = near ? lookup(near) : null;
        if (found) hit = { len: L, entry: found.entry, text: span, corrected: near! };
      }
    }
    if (!hit) {
      // a run of two or more words that are part of a disease's name
      let end = i;
      while (end < toks.length && end < i + 4 && /^[a-z]{4,}$/.test(toks[end]) && !STOP.has(toks[end]) && !COMPARE.has(toks[end]) && !NEGATE.has(toks[end]) && !lookup(toks[end])) end++;
      for (; end - i >= 2 && !hit; end--) {
        const ids = diseasesNamed(toks.slice(i, end), facts);
        if (ids.length) hit = { len: end - i, entry: { field: "disease", values: ids }, text: toks.slice(i, end).join(" ") };
      }
    }
    if (!hit) {
      let skip = 1;
      if (t === "cells" || t === "cell") bareCells = true;
      if (AGENT_MODIFIERS.has(t) && last?.field === "perturbation_agent") last.text += ` ${t}`;
      else {
        // a species the atlas does not hold: drop it and say so. The two-word name first and whole, or its second
        // word is left to be read as something else -- "mus musculus" became muscle structure, and no cell is in
        // both that and the rest of the question, so the question answered with nothing.
        const pair = toks[i + 1] ? SPECIES_WORDS[`${t} ${toks[i + 1]}`] : undefined;
        const sci = pair ?? SPECIES_WORDS[t];
        if (sci) {
          const phrase = pair ? `${t} ${toks[i + 1]}` : t;
          if (pair) skip = 2;
          unparsed.push(phrase);
          notes.push(`The atlas holds ${facts.vocab.organism.join(" and ") || "human"} cells only, so "${phrase}" (${sci}) was not used.`);
        } else if (!STOP.has(t.replace(/['’]+$/, "")) && t !== "and" && t !== "&") unparsed.push(t);
      }
      i += skip;
      continue;
    }
    let entry = hit.entry;
    let len = hit.len;
    let phraseText = hit.text;
    // "kidney cells", "blood cells": the cells of an organ are the cells sampled from it, not the Cell Ontology's "kidney cell"
    if (entry.field === "cell_type" && len >= 2 && /^cells?$/.test(toks[i + len - 1])) {
      const organ = lookup(toks.slice(i, i + len - 1).join(" "));
      const tissue = organ?.list.find((e) => e.field === "tissue");
      if (tissue) entry = tissue;
    }
    // an abbreviation the rules name: their term first, the others as alternatives
    let values = entry.prio?.length ? [...entry.prio] : [...entry.values];
    const others = entry.prio?.length ? entry.values.filter((v) => !entry.prio!.includes(v)) : [];
    // terms of one phrase where one is under another ("lupus": lupus erythematosus and SLE) are the broader one
    if (values.length > 1 && /^(disease|tissue|cell_type|development_stage)$/.test(entry.field)) {
      const set = new Set(values);
      const anc = (v: string) => [...(facts.ancestors[v] ?? []), ...(idx.cellTypes.find((e) => e.id === v)?.anc ?? [])];
      const kept = values.filter((v) => !anc(v).some((a) => a !== v && set.has(a)));
      if (kept.length) values = kept;
    }
    // what an agent is next to says how it was applied: read with it ("TP53 knockout", "treated with tamoxifen")
    if (entry.field === "perturbation_agent") {
      while (i + len < toks.length && AGENT_MODIFIERS.has(toks[i + len])) phraseText += ` ${toks[i + len++]}`;
      if (i > 0 && AGENT_MODIFIERS.has(toks[i - 1]) && unparsed[unparsed.length - 1] === toks[i - 1]) phraseText = `${unparsed.pop()} ${phraseText}`;
      if (i > 1 && /^(?:with|to)$/.test(toks[i - 1]) && AGENT_MODIFIERS.has(toks[i - 2]) && unparsed[unparsed.length - 1] === toks[i - 2]) phraseText = `${unparsed.pop()} ${toks[i - 1]} ${phraseText}`;
      // the deprecated "treated" read before the agent is the agent's
      const before = readings[readings.length - 1];
      if (before?.field === "perturbation" && before.values.join() === "treated" && !before.negated) {
        readings.pop();
        phraseText = `${before.text} ${phraseText}`;
      }
    }
    const def = fieldDef(entry.field)!;
    const negNow: boolean = neg || (!!last && last.negated && orNext && last.field === entry.field);
    const sameField: Reading | undefined = readings.find((r) => r.field === entry.field && r.negated === negNow && r.or === undefined);
    const reading: Reading = {
      text: phraseText,
      field: def.name,
      level: def.level,
      values,
      labels: values.map(label),
      negated: negNow,
      ...(hit.corrected ? { corrected: hit.corrected } : {}),
      ...(others.length ? { alternatives: others.map((id) => ({ id, label: label(id) })) } : {}),
    };
    if (entry.field === "perturbation" && values.join() === "treated" && readings.some((r) => r.field === "perturbation_agent")) {
      // "ibrutinib treated": already the agent's
      const agent = readings.filter((r) => r.field === "perturbation_agent").pop()!;
      agent.text += ` ${phraseText}`;
    } else if (orNext && last && last.field !== entry.field && !neg) {
      // "from lung or from IPF patients": either field
      const id = last.or ?? ++orIds;
      last.or = id;
      reading.or = id;
      readings.push(reading);
      last = reading;
    } else if (sameField && (orNext || !negNow || sameField === last)) {
      for (const v of values) if (!sameField.values.includes(v)) sameField.values.push(v);
      sameField.labels = sameField.values.map(label);
      sameField.text += ` / ${phraseText}`;
      if (hit.corrected) sameField.corrected = [sameField.corrected, hit.corrected].filter(Boolean).join(" / ");
      if (others.length) sameField.alternatives = [...(sameField.alternatives ?? []), ...reading.alternatives!];
      last = sameField;
    } else {
      readings.push(reading);
      last = reading;
    }
    neg = false;
    orNext = false;
    i += len;
  }
  // a named cancer absorbs the generic words beside it
  for (const r of readings) {
    if (r.field !== "disease" || r.negated || r.values.length < 2) continue;
    const parts = r.text.split(" / ");
    const generic = parts.map((t) => GENERIC_CANCER.test(t));
    if (!generic.some(Boolean) || generic.every(Boolean)) continue;
    const drop = new Set(parts.flatMap((t, k) => (generic[k] ? lookup(t)?.entry.values ?? [] : [])));
    const specific = new Set(parts.flatMap((t, k) => (generic[k] ? [] : lookup(t)?.entry.values ?? [])));
    const kept = r.values.filter((v) => !drop.has(v) || specific.has(v));
    if (kept.length) {
      r.values = kept;
      r.labels = kept.map(label);
    }
  }
  if (ages.reading) readings.push(ages.reading);
  // a gene symbol asked for by its expression: not a filter here
  if (unparsed.some((w) => EXPRESSION_WORDS.has(w)) && unparsed.some((w) => /^[a-z][a-z0-9-]*\d[a-z0-9-]*$|^[a-z]{2,}\d+$/.test(w) || /^cd\d+[a-z]?$/.test(w)))
    notes.push("Gene expression is not a filter of cell search; export_cells with `genes` gives each gene's expression per cell type for the cells found.");
  return { readings, unparsed, used, notes, bareCells };
}

/** Read a question with the vocabulary alone (pure). */
export function parseCellQuestion(q: string, idx: CellIndex, facts: SampleFacts): NlParse {
  return readComparison(q, idx, facts);
}

export function toWhere(readings: Reading[]): Expr | null {
  const leafOf = (r: Reading): Expr => {
    const ranged = r.min !== undefined || r.max !== undefined;
    const leaf: Leaf = ranged ? { field: r.field, ...(r.min != null ? { min: r.min } : {}), ...(r.max != null ? { max: r.max } : {}) } : { field: r.field, any: [...r.values].sort() };
    return r.negated ? { not: leaf } : leaf;
  };
  const parts: Expr[] = [];
  const groups = new Map<number, Expr[]>();
  for (const r of readings) {
    if (r.or === undefined) parts.push(leafOf(r));
    else {
      const g = groups.get(r.or);
      if (g) g.push(leafOf(r));
      else {
        const list = [leafOf(r)];
        groups.set(r.or, list);
        parts.push({ or: list });
      }
    }
  }
  return parts.length === 0 ? null : parts.length === 1 ? parts[0] : { and: parts };
}

export { HEALTHY };
