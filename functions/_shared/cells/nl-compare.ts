/**
 * A cell question that sets two groups against each other, read into two named groups, each a filter (./nl.ts parseCellQuestion).
 *
 * What a question asks for besides its filters comes out first: an amount ("50k ... and 50k ..." is two amounts, so a balanced total),
 * balance ("balanced by sex", "age- and sex-matched", "matched on age and sex"), and matched controls ("matched", "case-control",
 * "from the same studies", "controls"). Those words are used, not filters.
 *
 * Then the question is split into two sides:
 *  - at "versus", "vs", "compared with", "against", "relative to";
 *  - "compare X and Y";
 *  - "X with (healthy | their | wild-type) controls", "X cases and controls", "controls for X", "case-control: X" (the second side is the controls);
 *  - with no such word, a disease read beside healthy donors ("50k COVID-19 and 50k healthy PBMCs"), or "each of" / "balanced" with a
 *    field that names two values ("10000 cells from each of lung and liver").
 * Each side is read with the vocabulary. A kind of filter (disease, sex, tissue, ...) read on both sides tells the groups apart; a kind
 * read on one side only holds for both ("male vs female T cells": T cells on both sides). A side that says only "controls" or "normal" is
 * the natural control of the other side (./contrast.ts suggestControls: healthy donors for a disease, vehicle, untreated and mock cells for
 * a treatment, wild-type and non-targeting cells for a genetic change, adjacent normal for a tumour). "Uninfected", "unaffected" are not
 * the other side's disease; "cells" against "nuclei" are whole cells; a tumour against adjacent normal is a tumour sample.
 *
 * A side may leave out the noun the other side ends on ("CD4 vs CD8 T cells"): it is read with it. A question may make several
 * comparisons: "A vs B vs healthy" and "A and B vs healthy" are A and B each against healthy; with no control named, each is set
 * against the last ("CD4 vs CD8 vs NK cells"). "COPD vs healthy and lupus vs healthy" is two comparisons, each read by itself; what only
 * the end of the question names ("... in blood") holds for all of them. `contrasts` then lists them all and `groups` is the first.
 */
import { fieldDef } from "./fields";
import type { CellIndex } from "./atlas-index";
import type { Expr, Leaf } from "./query";
import type { SampleFacts } from "./sample-facts";
import { suggestControls } from "./contrast";
import { readAmount, readSpan, toWhere, COMPARE, HEALTHY, type Group, type NlParse, type Reading, type SpanReading } from "./nl";
import { UNAFFECTED } from "../cell-reading-rules";

// ── what the question asks for besides filters ──────────────────────────────

const BALANCE_FIELD: [RegExp, string][] = [
  [/^(?:sex(?:es)?|gender)$/, "sex"],
  [/^age(?:\s+bands?|\s+groups?)?$/, "age_band"],
  [/^donors?$/, "donor"],
  [/^(?:stud(?:y|ies)|batch(?:es)?)$/, "study"],
];
const FIELD_WORD = "(?:sex(?:es)?|gender|age(?:\\s+bands?|\\s+groups?)?|donors?|stud(?:y|ies)|batch(?:es)?)";
const FIELD_LIST = `((?:the\\s+)?${FIELD_WORD}(?:\\s*(?:,|and|&|or)\\s*(?:the\\s+)?${FIELD_WORD})*)`;
const balanceFields = (list: string): string[] =>
  list
    .toLowerCase()
    .replace(/\bthe\s+/g, "")
    .split(/\s*(?:,|\band\b|&|\bor\b)\s*/)
    .map((w) => BALANCE_FIELD.find(([re]) => re.test(w.trim()))?.[1])
    .filter((f): f is string => !!f);

interface Meta {
  rest: string;
  used: string[];
  amount?: number;
  balance?: string[] | true;
  match: boolean;
  each: boolean;
}

/** Take amounts, balance and matching out of a question (pure). */
export function readMeta(q: string): Meta {
  let rest = ` ${q} `;
  const used: string[] = [];
  const fields: string[] = [];
  let even = false;
  let match = false;
  const take = (re: RegExp, on: (m: RegExpExecArray) => void) => {
    rest = rest.replace(re, (...args) => {
      const m = args.slice(0, -2) as unknown as RegExpExecArray;
      on(m);
      used.push(String(args[0]).trim());
      return " ";
    });
  };
  // "age- and sex-matched", "sex-matched", "age matched"
  take(new RegExp(`\\b(${FIELD_WORD})(?:-?\\s*(?:and|&|,)\\s*(${FIELD_WORD}))?[-\\s]matched\\b`, "gi"), (m) => {
    fields.push(...balanceFields([m[1], m[2]].filter(Boolean).join(" and ")));
    match = true;
  });
  // "matched on age and sex", "matched for sex"
  take(new RegExp(`\\bmatched\\s+(?:on|for|by)\\s+${FIELD_LIST}`, "gi"), (m) => {
    fields.push(...balanceFields(m[1]));
    match = true;
  });
  // "balanced by sex", "balanced across studies", "evenly across donors"
  take(new RegExp(`\\b(?:balanced?|evenly|equally|even)\\s+(?:by|across|for|on|over|between|among)\\s+${FIELD_LIST}`, "gi"), (m) => fields.push(...balanceFields(m[1])));
  take(/\b(?:balanced?|evenly|equally)\b/gi, () => (even = true));
  take(/\b(?:from|in)\s+the\s+same\s+(?:stud(?:y|ies)|batch(?:es)?)\b/gi, () => (match = true));
  take(/\bcase[-\s]controls?\b:?/gi, () => (match = true));
  take(/\bmatched\b/gi, () => (match = true));
  take(/\bcases\b/gi, () => {});
  let each = false;
  take(/\beach(?:\s+of)?\b/gi, () => (each = true));
  // amounts: two ("50k COVID-19 and 50k healthy PBMCs") are a total, split evenly when they agree
  const amounts: number[] = [];
  for (let k = 0; k < 2; k++) {
    const a = readAmount(rest.trim());
    if (a.amount === null) break;
    const before = rest.trim().split(/\s+/);
    const after = a.rest.trim().split(/\s+/);
    const left = new Map<string, number>();
    after.forEach((w) => left.set(w, (left.get(w) ?? 0) + 1));
    for (const w of before) {
      if (left.get(w)) left.set(w, left.get(w)! - 1);
      else used.push(w);
    }
    amounts.push(a.amount);
    rest = ` ${a.rest} `;
  }
  if (amounts.length === 2 && amounts[0] === amounts[1]) even = true;
  const balance = fields.length ? [...new Set(fields)] : even ? true : undefined;
  return { rest: rest.replace(/\s+/g, " ").trim(), used, amount: amounts.length ? amounts.reduce((s, x) => s + x, 0) : undefined, balance, match, each };
}

// ── splitting into two sides ────────────────────────────────────────────────

const MARKER = /\s+(?:versus|vs\.?|compared\s+(?:with|to)|as\s+opposed\s+to|against|relative\s+to)\s+/i;
const COMPARE_X_AND_Y = /^\s*(?:compare|comparing|contrast)\s+(.+?)\s+(?:and|with|to|against)\s+(.+)$/i;
const CONTROL_HEAD = "(?:(?:their|the|its|matched|appropriate|healthy|normal|non-?diseased|wild[- ]type|wt|untreated|vehicle|mock|non-targeting|unaffected|uninfected)\\s+)*";
const CONTROL_NOUN = "(?:controls?|donors?|volunteers?|subjects?|individuals?|people|counterparts?)";
/** "X with healthy controls", "X and their controls", "X and wild-type controls": the second side is the controls */
const WITH_CONTROLS = new RegExp(`\\b(?:with|and|plus|to)\\s+(${CONTROL_HEAD}${CONTROL_NOUN})\\b`, "i");
/** "healthy controls for X" */
const CONTROLS_FOR = new RegExp(`^\\s*(${CONTROL_HEAD}controls?)\\s+(?:for|of)\\s+(.+)$`, "i");
/** words on a side that say it is the control of the other side */
const CONTROL_WORDS = /\b(?:(?:their|its|appropriate)\s+)?(?<!adjacent\s+)(?:controls?|normal)\b/gi;
const CONTROLISH = /\b(?:controls?|normal|donors?|volunteers?|subjects?|individuals?|counterparts?)\b/i;

interface Split {
  a: string;
  b: string;
  used: string[];
  /** the b side is the controls of a */
  controls: boolean;
}

function splitSides(text: string): Split | null {
  const m = MARKER.exec(text);
  if (m) {
    const a = text.slice(0, m.index).replace(/^\s*(?:compare|comparing)\s+/i, "");
    const b = text.slice(m.index + m[0].length);
    return { a, b, used: [m[0].trim(), ...(/^\s*(?:compare|comparing)\b/i.test(text) ? [text.trim().split(/\s+/)[0]] : [])], controls: CONTROLISH.test(b) && !/\S/.test(b.replace(CONTROLISH, "").replace(new RegExp(CONTROL_HEAD, "i"), "")) };
  }
  const c = COMPARE_X_AND_Y.exec(text);
  if (c) return { a: c[1], b: c[2], used: [text.trim().split(/\s+/)[0]], controls: false };
  const f = CONTROLS_FOR.exec(text);
  if (f) return { a: f[2], b: f[1], used: [], controls: true };
  const w = WITH_CONTROLS.exec(text);
  if (w) {
    const connector = w[0].trim().split(/\s+/)[0];
    return { a: `${text.slice(0, w.index)} ${text.slice(w.index + w[0].length)}`, b: w[1], used: [connector], controls: true };
  }
  return null;
}

// ── kinds of filter ─────────────────────────────────────────────────────────

/** Fields that say the same kind of thing: a disease and "healthy" tell groups apart the same way. */
const family = (field: string): string =>
  /^(disease|disease_group|donor_status|tumor_sample_type)$/.test(field) ? "disease" : /^perturbation/.test(field) ? "perturbation" : /^(tissue|tissue_general|tissue_group)$/.test(field) ? "tissue" : field;

const TUMOUR_VALUES = () => (fieldDef("tumor_sample_type")?.values ?? []).filter((v) => v !== "adjacent normal");
const GENERIC_TUMOUR = /^(?:tumou?rs?|cancers?|neoplasms?|malignanc(?:y|ies)|carcinomas?)$/i;

function reading(field: string, values: string[], labels: string[], text: string, negated = false): Reading {
  const def = fieldDef(field)!;
  return { text, field: def.name, level: def.level, values, labels, negated };
}

/** The readings of the control of a side: what makes it a case, turned into its control (contrast.ts). */
function controlReadings(of: Reading[], facts: SampleFacts, text: string): Reading[] {
  const where = toWhere(of);
  const best = suggestControls(where, facts).find((c) => c.tier >= 3);
  if (!best) return [];
  const top = (e: Expr): Leaf[] => ("and" in e ? e.and.flatMap(top) : "field" in e ? [e] : []);
  const before = new Set(top(where ?? { and: [] }).map((l) => JSON.stringify(l)));
  return top(best.where)
    .filter((l) => !before.has(JSON.stringify(l)) && l.any?.length)
    .map((l) => reading(l.field, l.any!, l.any!.map((v) => (v === "healthy" ? "healthy" : v)), text));
}

function sideName(rs: Reading[]): string {
  const said = rs.map((r) => {
    const l = r.field === "donor_status" || r.values.join() === HEALTHY ? "healthy" : r.min !== undefined || r.max !== undefined ? `age ${r.labels.join(", ")}` : r.labels.join(" or ");
    return r.negated ? `not ${l}` : l;
  });
  return said.join(", ") || "all cells";
}

/** The cells of either group: one leaf with both values when the groups differ in one value of one field, else an or. */
export function unionOf(a: Expr | null, b: Expr | null): Expr | null {
  if (!a || !b) return null;
  // healthy donors are the disease "normal" (fields.ts), so a disease and healthy donors make one disease leaf
  const asDisease = (e: Expr): Expr => ("field" in e && e.field === "donor_status" && e.any?.join() === "healthy" ? { field: "disease", any: [HEALTHY] } : e);
  const leaves = (e: Expr): Expr[] => ("and" in e ? e.and : [e]).map(asDisease);
  const ka = leaves(a).map((x) => JSON.stringify(x));
  const kb = leaves(b).map((x) => JSON.stringify(x));
  const onlyA = leaves(a).filter((_, i) => !kb.includes(ka[i]));
  const onlyB = leaves(b).filter((_, i) => !ka.includes(kb[i]));
  if (onlyA.length === 1 && onlyB.length === 1) {
    const [x, y] = [onlyA[0], onlyB[0]];
    if ("field" in x && "field" in y && x.field === y.field && x.any && y.any) {
      const merged: Leaf = { field: x.field, any: [...new Set([...x.any, ...y.any])].sort() };
      const common = leaves(a).filter((_, i) => kb.includes(ka[i]));
      const all = [...common, merged];
      return all.length === 1 ? all[0] : { and: all };
    }
  }
  // what both groups share, once, and either group's own filters
  const common = leaves(a).filter((_, i) => kb.includes(ka[i]));
  const side = (xs: Expr[]): Expr | null => (xs.length === 0 ? null : xs.length === 1 ? xs[0] : { and: xs });
  const sa = side(onlyA);
  const sb = side(onlyB);
  if (!sa || !sb) return side(common);
  return common.length ? { and: [...common, { or: [sa, sb] }] } : { or: [sa, sb] };
}

// ── several comparisons in one question ─────────────────────────────────────

/** More than these are not read from one question. */
const MAX_CONTRASTS = 10;
const isControl = (rs: Reading[]): boolean =>
  rs.some((r) => !r.negated && ((r.field === "donor_status" && r.values.join() === "healthy") || (r.field === "disease" && r.values.join() === HEALTHY) || (r.field === "tumor_sample_type" && r.values.join() === "adjacent normal") || (r.field === "perturbation" && r.values.join() === "untreated") || (r.field === "perturbation_role" && /control|vehicle/.test(r.values.join()))));

/**
 * A side that stops short of its noun ("CD4 vs CD8 T cells", "type 1 vs type 2 diabetes"), read with the words the other side ends on:
 * taken when that places words that were not placed, as the same kind of thing.
 */
function borrowNoun(text: string, own: SpanReading, other: SpanReading, idx: CellIndex, facts: SampleFacts): SpanReading {
  // a lone word that also names an agent ("naive") gives way to the term it makes with the noun
  const weak = own.readings.length === 1 && own.readings[0].field === "perturbation_agent" && !/\s/.test(own.readings[0].text) ? own.readings[0].text : null;
  if (!own.unparsed.length && !weak) return own;
  for (const r of other.readings) {
    if (own.readings.some((x) => x.field === r.field)) continue;
    for (const said of r.text.split(" / ")) {
      const ws = said.split(/\s+/);
      for (let k = 1; k < ws.length; k++) {
        const tail = ws.slice(k).join(" ");
        const at = own.unparsed[own.unparsed.length - 1] ?? weak!;
        const i = text.toLowerCase().lastIndexOf(at);
        const full = i < 0 ? `${text} ${tail}` : `${text.slice(0, i + at.length)} ${tail}${text.slice(i + at.length)}`;
        const got = readSpan(full, idx, facts);
        const hit = got.readings.find((x) => x.field === r.field);
        const placed = own.unparsed.length ? got.unparsed.length < own.unparsed.length && got.readings.length === own.readings.length + 1 : !got.unparsed.length && got.readings.length === 1;
        if (hit && placed && hit.values.join() !== r.values.join()) {
          hit.text = hit.text.replace(new RegExp(`\\s+${tail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "");
          return got;
        }
      }
    }
  }
  return own;
}

/** Comparisons read one by one, as one answer: the first is `groups`, and the words of all are used. */
function several(parts: NlParse[], note?: string): NlParse {
  const pairs = parts.flatMap((p) => (p.groups ? [p.groups] : [])).slice(0, MAX_CONTRASTS);
  const uniq = <T,>(xs: T[]): T[] => [...new Map(xs.map((x) => [JSON.stringify(x), x])).values()];
  return { ...parts[0], unparsed: uniq(parts.flatMap((p) => p.unparsed)), used: uniq(parts.flatMap((p) => p.used)), readings: uniq(parts.flatMap((p) => p.readings)), notes: uniq([...parts.flatMap((p) => p.notes), ...(note ? [note] : [])]), contrasts: pairs };
}

/** "A vs B vs C": each against the control when one is named, else against the last. Null when the pieces are not the same kind of thing. */
function chain(text: string, idx: CellIndex, facts: SampleFacts, used: string[], base: Partial<NlParse>): NlParse | null {
  const said = text.match(new RegExp(MARKER.source, "gi"))?.map((m) => m.trim()) ?? [];
  const compare = /^\s*(?:compare|comparing|contrast)\s+/i.exec(text)?.[0] ?? "";
  const body = text.slice(compare.length);
  // "compare lung, liver and kidney macrophages"
  const pieces = said.length >= 2 ? body.split(MARKER) : compare && !said.length && /,/.test(body) ? body.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i) : [];
  if (pieces.length < 3 || pieces.length > MAX_CONTRASTS + 1 || pieces.some((p) => !p.trim())) return null;
  const last = pieces.length - 1;
  const word = (p: string) => p.replace(/\b(?:controls?|normal)\b/gi, "healthy");
  const first = pieces.map((p) => readSpan(word(p), idx, facts));
  const prefer = new Set(first.flatMap((r) => r.readings.map((x) => x.field)));
  const read = pieces.map((p) => readSpan(word(p), idx, facts, { prefer }));
  for (let i = 0; i < last; i++) read[i] = borrowNoun(pieces[i], read[i], read[last], idx, facts);
  // what most pieces name tells them apart; a kind one piece names alone holds for all
  const count = new Map<string, number>();
  for (const r of read) for (const f of new Set(r.readings.map((x) => family(x.field)))) count.set(f, (count.get(f) ?? 0) + 1);
  const kind = [...count].find(([, n]) => n === pieces.length)?.[0];
  if (!kind) return null;
  const shared = read.flatMap((r) => r.readings.filter((x) => count.get(family(x.field)) === 1));
  const own = read.map((r) => r.readings.filter((x) => count.get(family(x.field)) !== 1));
  const ctrl = own.findIndex(isControl);
  const ref = ctrl >= 0 ? ctrl : last;
  const whole: SpanReading = { readings: [], unparsed: read.flatMap((r) => r.unparsed), used: read.flatMap((r) => r.used), notes: [...new Set(read.flatMap((r) => r.notes))], bareCells: false };
  const words = [...used, ...said, ...(compare ? [compare.trim()] : []), ...pieces.flatMap((p) => p.match(/\b(?:controls?|normal)\b/gi) ?? [])];
  const parts = own.flatMap((o, i) => (i === ref ? [] : [finish([...shared, ...o], [...own[ref]], [], whole, words, base, idx, facts, false)]));
  return several(parts, ctrl >= 0 ? undefined : `Each group is compared with the last one named (${sideName(own[ref])}).`);
}

/** "COPD vs healthy and lupus vs healthy": the pieces that each hold one comparison, or null when the question is not such a list. */
export function listedComparisons(text: string): string[] | null {
  const marks = (s: string) => s.match(new RegExp(MARKER.source, "gi"))?.length ?? 0;
  if (marks(text) < 2) return null;
  const out: string[] = [];
  let before = "";
  for (const piece of text.replace(/^\s*(?:compare|comparing|contrast)\s+/i, "").split(/(\s*[;,]\s*(?:and\s+|also\s+)?|\s+(?:and|plus|&)\s+(?:also\s+)?)/i)) {
    const n = marks(before + piece);
    if (marks(piece) > 1) return null;
    // words before a comparison belong to the next one ("lung cancer and COPD vs healthy")
    before += piece;
    if (n) {
      out.push(before.trim());
      before = "";
    }
  }
  if (out.length < 2 || out.length > MAX_CONTRASTS) return null;
  // and words after the last one belong to it ("male vs female, in lung and liver")
  out[out.length - 1] = `${out[out.length - 1]}${before}`.trim();
  return out.map((s) => s.replace(/^(?:[;,&]|and\b|also\b|plus\b)+\s*/i, "").replace(/\s*[;,]$/, ""));
}

function listed(text: string, idx: CellIndex, facts: SampleFacts, used: string[], base: Partial<NlParse>): NlParse | null {
  const pieces = listedComparisons(text);
  if (!pieces) return null;
  const parts = pieces.map((p) => readComparison(p, idx, facts));
  const read = parts.filter((p) => p.groups);
  if (!read.length) return null;
  // what holds for both sides of one comparison holds for all when it opens or ends the question and no other comparison names that kind
  const own = (p: NlParse) => new Set(p.readings.map((r) => family(r.field)));
  const common = parts.flatMap((p, i) => {
    const opening = pieces[i].split(MARKER)[0].toLowerCase();
    const others = parts.filter((_, k) => k !== i).map(own);
    return p.readings.filter((r) => !r.side && !others.some((o) => o.has(family(r.field))) && (i === parts.length - 1 || (i === 0 && opening.includes(r.text.toLowerCase())))).map((r) => ({ r, i }));
  });
  for (const p of read) {
    const add = common.filter((c) => parts[c.i] !== p).map((c) => c.r);
    if (!add.length) continue;
    p.readings = [...add, ...p.readings];
    const side = (s: "a" | "b") => toWhere(p.readings.filter((r) => !r.side || r.side === s));
    for (const g of [p.groups!, ...(p.contrasts ?? []).filter((x) => x !== p.groups)]) {
      if (p.contrasts && p.contrasts.length > 1) {
        // several comparisons of their own ("A and B vs healthy"): the shared filters go on each
        g.a = { ...g.a, where: withAll(g.a.where, add) };
        g.b = { ...g.b, where: withAll(g.b.where, add) };
      } else {
        g.a = { ...g.a, where: side("a") };
        g.b = { ...g.b, where: side("b") };
      }
    }
    p.where = unionOf(p.groups!.a.where, p.groups!.b.where);
  }
  const said = text.match(new RegExp(MARKER.source, "gi"))?.map((m) => m.trim()) ?? [];
  const all = several([...read, ...parts.filter((p) => !p.groups)]);
  return { ...all, ...base, used: [...new Set([...used, ...said, ...all.used])], contrasts: read.flatMap((p) => p.contrasts ?? [p.groups!]).slice(0, MAX_CONTRASTS) };
}

const withAll = (where: Expr | null, add: Reading[]): Expr | null => {
  const more = toWhere(add);
  if (!where || !more) return where ?? more;
  return { and: [...("and" in more ? more.and : [more]), ...("and" in where ? where.and : [where])] };
};

/** The same kind of thing named twice and set against one control ("lung cancer and COPD vs healthy"): a comparison for each. */
function apart(A: Reading[], B: Reading[]): Reading[][] | null {
  if (!isControl(B)) return null;
  const many = A.filter((r) => !r.negated && r.or === undefined && /^(disease|perturbation_agent)$/.test(r.field) && r.values.length > 1 && r.values.length === r.text.split(" / ").length && r.values.length <= MAX_CONTRASTS);
  if (many.length !== 1) return null;
  const [m] = many;
  return m.values.map((v, k) => A.map((r) => (r === m ? { ...m, values: [v], labels: [m.labels[k]], text: m.text.split(" / ")[k] } : r)));
}

// ── the reading ─────────────────────────────────────────────────────────────

const words = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);

export function readComparison(q: string, idx: CellIndex, facts: SampleFacts): NlParse {
  const meta = readMeta(q);
  const used = [...meta.used];
  const base: Partial<NlParse> = {
    ...(meta.amount !== undefined ? { amount: meta.amount } : {}),
    ...(meta.balance !== undefined ? { balance: meta.balance } : {}),
    ...(meta.match ? { match: true } : {}),
  };
  const list = listed(meta.rest, idx, facts, used, base);
  if (list) return list;
  const many = chain(meta.rest, idx, facts, used, base);
  if (many) return many;
  const split = splitSides(meta.rest);
  if (!split) {
    const whole = readSpan(meta.rest, idx, facts);
    const implicit = implicitSides(whole, meta);
    if (implicit) return finish(implicit.a, implicit.b, [], whole, used, base, idx, facts, false);
    if (meta.match) {
      // "case-control: ulcerative colitis colon": the controls of what was read
      return finish(whole.readings, null, [], whole, used, base, idx, facts, true);
    }
    return { where: toWhere(whole.readings), readings: whole.readings, unparsed: unparsedOf(whole.unparsed), used: [...used, ...whole.used], notes: whole.notes, ...base };
  }
  used.push(...split.used);
  // words that make a side the controls of the other
  const strip = (s: string): { text: string; control: boolean; unaffected: boolean } => {
    let control = false;
    let unaffected = false;
    let text = s.replace(CONTROL_WORDS, (m) => {
      control = true;
      used.push(m.trim());
      return " ";
    });
    text = text.replace(/\S+/g, (w) => {
      if (!UNAFFECTED.has(w.toLowerCase())) return w;
      unaffected = true;
      used.push(w);
      return " ";
    });
    return { text, control, unaffected };
  };
  const sa = strip(split.a);
  const sb = strip(split.b);
  // read once, then again preferring what the other side reads ("compare lung and liver macrophages": liver beside lung)
  const fieldsOf = (r: SpanReading) => new Set(r.readings.map((x) => x.field));
  let ra = readSpan(sa.text, idx, facts);
  let rb = readSpan(sb.text, idx, facts);
  ra = readSpan(sa.text, idx, facts, { prefer: fieldsOf(rb) });
  rb = readSpan(sb.text, idx, facts, { prefer: fieldsOf(ra) });
  ra = borrowNoun(sa.text, ra, rb, idx, facts);
  const A = [...ra.readings];
  const B = [...rb.readings];
  // "HIV-infected vs uninfected": not the other side's disease
  const disease = (rs: Reading[]) => rs.find((r) => r.field === "disease" && !r.negated && !r.values.includes(HEALTHY));
  if (sb.unaffected && disease(A)) B.push({ ...disease(A)!, side: undefined, negated: true, text: "uninfected" });
  if (sa.unaffected && disease(B)) A.push({ ...disease(B)!, side: undefined, negated: true, text: "uninfected" });
  // "nuclei vs cells"
  const susp = (rs: Reading[]) => rs.some((r) => r.field === "suspension_type");
  if (susp(A) && !susp(B) && rb.bareCells) B.push(reading("suspension_type", ["cell"], ["cell"], "cells"));
  if (susp(B) && !susp(A) && ra.bareCells) A.push(reading("suspension_type", ["cell"], ["cell"], "cells"));
  // a side of controls asks for controls that match
  if (split.controls || sa.control || sb.control) base.match = true;
  const whole: SpanReading = { readings: [], unparsed: [...ra.unparsed, ...rb.unparsed], used: [...ra.used, ...rb.used], notes: [...new Set([...ra.notes, ...rb.notes])], bareCells: false };
  const pair = (a: Reading[]) => finish(a, B, [], whole, used, base, idx, facts, split.controls || sb.control || (!B.length && meta.match), sa.control && !sb.control);
  const one = pair(A);
  // "lung cancer and COPD vs healthy" is two comparisons; "lung cancer or COPD vs healthy" is one
  const each = one.groups && !/\bor\b|\//i.test(sa.text) ? apart(A, one.readings.filter((r) => r.side === "b")) : null;
  return each ? several(each.map(pair)) : one;
}

/** Without a word that splits the question: a disease beside healthy donors, or "each of" / "balanced" with two values of one field. */
function implicitSides(whole: SpanReading, meta: Meta): { a: Reading[]; b: Reading[] } | null {
  const rs = whole.readings;
  const sick = rs.find((r) => r.field === "disease" && !r.negated && r.or === undefined && !r.values.includes(HEALTHY));
  const well = rs.find((r) => !r.negated && r.or === undefined && ((r.field === "donor_status" && r.values.join() === "healthy") || (r.field === "disease" && r.values.join() === HEALTHY)));
  if (sick && well) {
    const rest = rs.filter((r) => r !== sick && r !== well);
    return { a: [...rest, sick], b: [...rest, well] };
  }
  if (meta.each || meta.balance === true) {
    const two = rs.find((r) => !r.negated && r.or === undefined && r.values.length === 2 && r.min === undefined && r.max === undefined);
    if (two) {
      const rest = rs.filter((r) => r !== two);
      const one = (k: number): Reading => ({ ...two, values: [two.values[k]], labels: [two.labels[k]], text: two.text.split(" / ")[k] ?? two.text });
      return { a: [...rest, one(0)], b: [...rest, one(1)] };
    }
  }
  return null;
}

const unparsedOf = (u: string[]) => u.filter((w) => !COMPARE.has(w));

/**
 * Two sides to two named groups. A kind of filter on both sides tells them apart; a kind on one side only holds for both. A side marked
 * as controls gets the control of what the other side has and it lacks. With no b, b is the controls of a.
 */
function finish(A: Reading[], Bin: Reading[] | null, _x: unknown[], whole: SpanReading, used: string[], base: Partial<NlParse>, idx: CellIndex, facts: SampleFacts, bControl: boolean, aControl = false): NlParse {
  void idx;
  let B = Bin ? [...Bin] : [];
  let Aa = [...A];
  const notes = [...whole.notes];
  // tumour against adjacent normal: the tumour side is a tumour sample (the generic "tumour" word names no disease of its own)
  const adjacent = (rs: Reading[]) => rs.some((r) => r.field === "tumor_sample_type" && r.values.includes("adjacent normal"));
  const toTumour = (rs: Reading[]): Reading[] => {
    if (rs.some((r) => r.field === "tumor_sample_type")) return rs;
    const generic = (r: Reading) => r.field === "disease" && !r.negated && r.text.split(" / ").every((t) => GENERIC_TUMOUR.test(t.trim()));
    const said = rs.filter(generic).map((r) => r.text);
    return [...rs.filter((r) => !generic(r)), reading("tumor_sample_type", TUMOUR_VALUES(), TUMOUR_VALUES(), said.join(" / ") || "tumour")];
  };
  if (adjacent(B)) Aa = toTumour(Aa);
  if (adjacent(Aa)) B = toTumour(B);
  // the controls: what the case side has and the control side lacks, turned into its control
  const fill = (ctrl: Reading[], cases: Reading[]): Reading[] => {
    const have = new Set(ctrl.map((r) => family(r.field)));
    const caseOnly = cases.filter((r) => !have.has(family(r.field)) && (family(r.field) === "disease" || family(r.field) === "perturbation"));
    if (!caseOnly.length) return ctrl;
    const made = controlReadings(caseOnly, facts, "controls");
    if (!made.length) notes.push("Nothing in the question has a natural control (a disease, a treatment, a genetic change or a tumour); say what the controls are.");
    return [...ctrl, ...made];
  };
  if (bControl) B = fill(B, Aa);
  if (aControl) Aa = fill(Aa, B);
  if (!B.length) {
    // nothing for the second group: one filter
    const readings = Aa;
    return { where: toWhere(readings), readings, unparsed: unparsedOf(whole.unparsed), used: [...used, ...whole.used], notes: [...new Set(notes)], ...base };
  }
  // shared kinds: on one side only
  const famA = new Set(Aa.map((r) => family(r.field)));
  const famB = new Set(B.map((r) => family(r.field)));
  const both = [...famA].some((f) => famB.has(f));
  const shared: Reading[] = [];
  const onlyA: Reading[] = [];
  const onlyB: Reading[] = [];
  if (both) {
    for (const r of Aa) (famB.has(family(r.field)) ? onlyA : shared).push(r);
    for (const r of B) (famA.has(family(r.field)) ? onlyB : shared).push(r);
  } else {
    // nothing of one kind on both sides ("lung cancer vs liver"): each side is what it says
    onlyA.push(...Aa);
    onlyB.push(...B);
  }
  // adjacent normal keeps no disease or organ of the tumour side: those samples rarely carry either label, so a filter would empty it
  for (const [normal, tumour] of [[onlyB, onlyA], [onlyA, onlyB]] as const) {
    if (!adjacent(normal)) continue;
    const lost = tumour.filter((r) => !r.negated && (r.field === "disease" || r.field === "disease_group"));
    const kept = shared.filter((r) => !r.negated && family(r.field) === "tissue");
    if (lost.length)
      notes.push(`Adjacent normal is not limited to ${lost.flatMap((r) => r.labels).join(", ")}: adjacent-normal samples rarely carry a disease label. Compare inside the studies that hold both groups (the contrast's within-study filters).`);
    if (kept.length)
      notes.push(`Adjacent normal is limited to ${kept.flatMap((r) => r.labels).join(", ")}, a tissue that adjacent-normal samples rarely record, so it may find few cells. Without the tissue, compare inside the studies that hold both groups.`);
  }
  const aR = [...shared, ...onlyA];
  const bR = [...shared, ...onlyB];
  const a: Group = { name: sideName(onlyA), where: toWhere(aR), source: "question" };
  const b: Group = { name: sideName(onlyB), where: toWhere(bR), source: bControl && !Bin?.some((r) => famA.has(family(r.field))) ? "control" : "question" };
  if (a.name === b.name) b.name = `${b.name} (2)`;
  const readings: Reading[] = [...shared, ...onlyA.map((r) => ({ ...r, side: "a" as const })), ...onlyB.map((r) => ({ ...r, side: "b" as const }))];
  return {
    where: unionOf(a.where, b.where),
    readings,
    unparsed: unparsedOf(whole.unparsed),
    used: [...used, ...whole.used, ...words("")],
    notes: [...new Set(notes)],
    groups: { a, b },
    ...base,
  };
}

/** Add readings that hold for both groups (the model's reading of left-over words) to a reading, groups and all. */
export function withShared(nl: NlParse, extra: Reading[], placed: string[]): NlParse {
  if (!extra.length) return nl;
  const done = new Set(placed);
  const unparsed = nl.unparsed.filter((w) => !done.has(w));
  const readings = [...nl.readings, ...extra];
  if (!nl.groups) return { ...nl, readings, unparsed, where: toWhere(readings) };
  const add = (w: Expr | null): Expr | null => {
    const e = toWhere(extra);
    return w && e ? { and: [...("and" in w ? w.and : [w]), ...("and" in e ? e.and : [e])] } : (w ?? e);
  };
  const a = { ...nl.groups.a, where: add(nl.groups.a.where) };
  const b = { ...nl.groups.b, where: add(nl.groups.b.where) };
  const contrasts = nl.contrasts?.map((c) => ({ a: { ...c.a, where: add(c.a.where) }, b: { ...c.b, where: add(c.b.where) } }));
  return { ...nl, readings, unparsed, groups: { a, b }, ...(contrasts ? { contrasts } : {}), where: unionOf(a.where, b.where) };
}
