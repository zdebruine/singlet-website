/**
 * Choices and filters, both ways. A question is read by the API into a filter (`where`); the page turns that filter into checked and
 * unchecked values of its panels (whereToChoices), and turns the visitor's checkboxes back into a filter of metadata the API reads
 * (choicesWhere), for the download, for Python and R, and for an assistant. Both directions follow the page's counting rules
 * (src/lib/cube.ts: samplePasses), so the cells downloaded are the cells counted.
 */
import { SAMPLE_SOURCES, SOURCE_TO_SAMPLE_KIND, SOURCE_TO_TISSUE_TYPE } from "../../functions/_shared/ontology-fields";
import { wholeGroups } from "./levels";
import { ageText, broadName, FIELDS, NONE, noChoices, SET_FIELDS, TERM_FIELDS, type Choices, type Cube, type Recount } from "./cube";

type Tree = Record<string, unknown>;
type Leaf = { field: string; any?: string[]; min?: number | null; max?: number | null; exact?: boolean; is?: boolean };
type Expr = { and: Expr[] } | { or: Expr[] } | { not: Expr } | Leaf;

export interface FilterInfo {
  field: string;
  values: { value: string; ids?: string[]; labels?: (string | null)[] }[];
  exact?: boolean;
  covered?: string[];
}

/** Sample fields whose values are ontology terms, by the API's field name. */
const TERM_API: Record<string, string> = { tissue: "tissue", tissue_general: "tissue_general", disease: "disease", development_stage: "development_stage", cell_line: "cell_line", sorted: "sorted_cell_type", assay: "assay", donor_ancestry: "donor_ancestry" };
/** Multi-valued enum fields: the API names them as the page does, and their values are keys of a closed list. */
const SET_API: Record<string, string> = Object.fromEntries([...SET_FIELDS].map((f) => [f, f]));
const ENUM_API: Record<string, string> = { organism: "organism", assay_stated: "assay_stated", chemistry: "chemistry", donor_status: "donor_status", sample_kind: "sample_kind", tissue_type: "tissue_type", tumor_sample_type: "tumor_sample_type", perturbation: "perturbation", ...SET_API };
const API_TO_PAGE: Record<string, string> = Object.fromEntries([...Object.entries(TERM_API), ...Object.entries(ENUM_API)].map(([k, v]) => [v, k]));
const ORGANISMS: Record<string, string> = { human: "Homo sapiens", mouse: "Mus musculus", rat: "Rattus norvegicus", zebrafish: "Danio rerio", fly: "Drosophila melanogaster", "fruit fly": "Drosophila melanogaster", pig: "Sus scrofa", macaque: "Macaca mulatta" };

const isLeaf = (e: unknown): e is Leaf => !!e && typeof (e as Leaf).field === "string";
const norm = (s: string) => s.toLowerCase().replace(/_/g, " ").trim();

/** Values of a field the page shows: key -> id or label as the API names it. */
export function valueNames(cube: Cube, field: string): { key: number; name: string | null }[] {
  const w = cube.w;
  if (field === "cell_type") return w.cell_types.map((t, i) => ({ key: i, name: t.id }));
  if (field === "ancestry") return w.ancestries.map((a, i) => ({ key: i, name: i === 0 ? null : a.id }));
  if (field === "sex") return w.sexes.map((l, i) => ({ key: i, name: l }));
  const term = TERM_API[field];
  if (term || SET_FIELDS.has(field)) {
    const attr = TERM_FIELDS[field] ?? field;
    return [{ key: NONE, name: null }, ...(w.terms[attr] ?? []).map(([id], i) => ({ key: i, name: id }))];
  }
  return [{ key: NONE, name: null }, ...(w.vocab[field] ?? []).map((v, i) => ({ key: i, name: v }))];
}

const filterKey = (field: string, values: string[]) => `${field}|${[...values].map(norm).sort().join("|")}`;

/**
 * The page's choices for a filter the API read from a question. What a panel cannot hold (an OR across fields, a range of a sample
 * median, ...) is returned in `unplaced`, in words, so the page can say so.
 */
export function whereToChoices(where: unknown, filters: FilterInfo[], cube: Cube): { choices: Choices; unplaced: string[] } {
  const c = noChoices();
  const unplaced: string[] = [];
  const covered = new Map(filters.map((f) => [filterKey(f.field, f.values.map((v) => v.value)), f]));
  const drop = (field: string, keys: Iterable<number>) => {
    const s = (c.out[field] ??= new Set());
    for (const k of keys) s.add(k);
  };
  const keysOf = (field: string, wanted: Set<string>) => valueNames(cube, field).filter((v) => v.name !== null && wanted.has(norm(v.name))).map((v) => v.key);
  const allKeys = (field: string) => valueNames(cube, field).map((v) => v.key);
  const wantedOf = (l: Leaf, page: string): Set<string> => {
    const f = covered.get(filterKey(l.field, l.any ?? []));
    let names = f?.covered?.length ? f.covered : [...(l.any ?? []), ...(f?.values.flatMap((v) => [v.value, ...(v.ids ?? []), ...(v.labels ?? []).filter((x): x is string => !!x)]) ?? [])];
    if (page === "organism") names = names.map((v) => ORGANISMS[norm(v)] ?? v);
    return new Set(names.map(norm));
  };

  const apply = (e: Expr, neg: boolean) => {
    if (!isLeaf(e)) {
      unplaced.push(describeExpr(e));
      return;
    }
    // the older tissue_type and sample_kind are views of the sample source: place them on its panel
    if ((e.field === "tissue_type" || e.field === "sample_kind") && e.any) {
      const map: Record<string, string> = e.field === "tissue_type" ? SOURCE_TO_TISSUE_TYPE : SOURCE_TO_SAMPLE_KIND;
      const want = new Set(e.any.map(norm));
      e = { field: "sample_source", any: SAMPLE_SOURCES.filter((src) => want.has(norm(map[src]))) };
    }
    const api = e.field;
    const page = api === "cell_type" || api === "ancestry" || api === "sex" ? api : API_TO_PAGE[api];
    if (page) {
      const keys = keysOf(page, wantedOf(e, page));
      if (!keys.length && !neg) {
        // nothing in the atlas: the answer is empty
        drop(page, allKeys(page));
        return;
      }
      if (neg) drop(page, keys);
      else {
        const keep = new Set(keys);
        drop(page, allKeys(page).filter((k) => !keep.has(k)));
      }
      return;
    }
    if (api === "age_years" && !neg) {
      const lo = e.min ?? 0;
      const hi = e.max ?? 150;
      c.age = [Math.max(lo, c.age?.[0] ?? -Infinity), Math.min(hi, c.age?.[1] ?? Infinity)];
      c.noAge = true;
      return;
    }
    if (api === "year" && !neg) {
      const [a, b] = cube.yearSpan;
      c.year = [Math.max(Math.ceil(e.min ?? a), a), Math.min(Math.floor(e.max ?? b), b)];
      return;
    }
    if ((api === "n_umi" || api === "n_genes") && !neg) {
      const r: [number, number] = [e.min ?? 0, e.max ?? 1e9];
      if (api === "n_umi") c.umi = r;
      else c.genes = r;
      return;
    }
    if (api === "study") {
      const want = new Set((e.any ?? []).map((v) => v.toUpperCase()));
      cube.w.studies.forEach((s, i) => {
        if (want.has(s.gse) === neg) c.studies.add(i);
      });
      return;
    }
    if (api === "sample") {
      const want = new Set((e.any ?? []).map((v) => v.toUpperCase()));
      const keep = new Set<number>();
      cube.w.samples.gsm.forEach((g, i) => {
        if (want.has(g) !== neg && (!c.keep || c.keep.has(i))) keep.add(i);
      });
      c.keep = keep;
      return;
    }
    if (api === "qc" && !neg && (e.any ?? []).some((v) => norm(v) === "low")) {
      c.low = true;
      return;
    }
    unplaced.push(describeExpr(neg ? { not: e } : e));
  };

  const top: Expr[] = !where ? [] : isLeaf(where) ? [where as Leaf] : "and" in (where as Tree) ? (where as { and: Expr[] }).and : [where as Expr];
  for (const e of top) {
    if (!isLeaf(e) && "not" in e && isLeaf(e.not)) apply(e.not, true);
    else apply(e, false);
  }
  return { choices: c, unplaced };
}

function describeExpr(e: Expr): string {
  if (isLeaf(e)) {
    if (e.any) return `${e.field}: ${e.any.join(", ")}`;
    if (e.min != null || e.max != null) return `${e.field} ${e.min ?? ""}–${e.max ?? ""}`;
    return e.field;
  }
  if ("not" in e) return `not (${describeExpr(e.not)})`;
  const kids = "and" in e ? e.and : e.or;
  return kids.map(describeExpr).join("and" in e ? " and " : " or ");
}

// ── back to a filter ────────────────────────────────────────────────────────

/** `{field, any}` with at most 100 values a leaf (the API's limit), as OR-ed leaves when there are more. */
export function anyOf(field: string, values: string[], exact = false): Tree {
  const leaves: Tree[] = [];
  for (let i = 0; i < values.length; i += 100) leaves.push({ field, any: values.slice(i, i + 100), ...(exact ? { exact: true } : {}) });
  return leaves.length === 1 ? leaves[0] : { or: leaves };
}

/** A filter no sample passes (every box of a field unchecked): every sample's QC tier is pass or low. */
const NOTHING: Tree = { not: { field: "qc", any: ["pass", "low"] } };

/** A filter narrowed to these samples (the samples alone when there is no filter). */
export function scoped(base: unknown, gsms: string[]): Tree {
  const s = anyOf("sample", gsms);
  return base ? { and: [base, s] } : s;
}

/**
 * The visitor's choices as a filter of metadata: per field, the checked values (when "not recorded" is unchecked) or NOT the
 * unchecked ones, so it matches what the page counts. Null when nothing is unchecked.
 */
export function choicesWhere(cube: Cube, c: Choices): Tree | null {
  const parts: Tree[] = [];
  for (const f of FIELDS) {
    const out = c.out[f.key];
    if (!out?.size) continue;
    const vals = valueNames(cube, f.key);
    const present = new Set(vals.map((v) => v.key));
    if (![...out].some((k) => present.has(k))) continue;
    const api = f.key === "cell_type" || f.key === "ancestry" || f.key === "sex" ? f.key : (TERM_API[f.key] ?? ENUM_API[f.key]);
    const exact = f.key === "cell_type" || f.key === "ancestry" || !!TERM_API[f.key];
    const isNone = (v: { key: number; name: string | null }) => v.key === NONE || v.name === null;
    const noneOut = vals.some((v) => isNone(v) && out.has(v.key));
    const kept = vals.filter((v) => !out.has(v.key) && !isNone(v)).map((v) => v.name as string);
    const dropped = vals.filter((v) => out.has(v.key) && !isNone(v)).map((v) => v.name as string);
    if (f.key === "sex") {
      parts.push({ field: "sex", any: vals.filter((v) => !out.has(v.key)).map((v) => v.name as string) });
      continue;
    }
    if (noneOut) parts.push(kept.length ? anyOf(api, kept, exact) : NOTHING);
    else if (dropped.length) parts.push({ not: anyOf(api, dropped, exact) });
  }
  if (c.studies.size) {
    const kept = cube.w.studies.filter((_, i) => !c.studies.has(i)).map((s) => s.gse);
    const dropped = cube.w.studies.filter((_, i) => c.studies.has(i)).map((s) => s.gse);
    parts.push(kept.length <= dropped.length ? (kept.length ? anyOf("study", kept) : NOTHING) : { not: anyOf("study", dropped) });
  }
  if (c.keep) parts.push(anyOf("sample", cube.w.samples.gsm.filter((_, i) => c.keep!.has(i))));
  if (c.age || c.noAge) parts.push(ageWhere(cube, c));
  if (c.year) parts.push({ field: "year", min: c.year[0], max: c.year[1] });
  if (c.umi) parts.push({ field: "n_umi", min: c.umi[0], max: c.umi[1] });
  if (c.genes) parts.push({ field: "n_genes", min: c.genes[0], max: c.genes[1] });
  return parts.length === 0 ? null : parts.length === 1 ? parts[0] : { and: parts };
}

/**
 * An age choice as a filter. After birth an age is `age_years`; before birth a sample has none, and its development stage term
 * (weeks post-fertilization) places it, so a range that reaches before birth names those terms.
 */
function ageWhere(cube: Cube, c: Choices): Tree {
  const pre = [...cube.prenatal].map(([k, a]) => ({ id: cube.id("development_stage", k), a })).filter((x): x is { id: string; a: number } => !!x.id);
  const allPre = pre.map((x) => x.id);
  const or = (xs: Tree[]): Tree => (xs.length === 1 ? xs[0] : { or: xs });
  const and = (xs: Tree[]): Tree => (xs.length === 1 ? xs[0] : { and: xs });
  const hasAge = or([{ field: "age_years", min: -1 }, ...(allPre.length ? [anyOf("development_stage", allPre, true)] : [])]);
  const noAge = and([{ not: { field: "age_years", min: -1 } }, ...(allPre.length ? [{ not: anyOf("development_stage", allPre, true) }] : [])]);
  if (!c.age) return hasAge;
  const [lo, hi] = c.age;
  const inRange: Tree[] = [];
  if (hi >= 0) inRange.push({ field: "age_years", min: Math.max(0, lo), max: hi });
  const ids = pre.filter((x) => x.a >= lo && x.a <= hi).map((x) => x.id);
  if (ids.length) inRange.push(anyOf("development_stage", ids, true));
  const known = inRange.length ? or(inRange) : NOTHING;
  return c.noAge ? known : or([known, noAge]);
}

/** What each set field holds, one entry per field in the column's words: the search page's chips, and describeChoices' parts. */
export function describeFields(cube: Cube, c: Choices, max = 3, rc?: Recount): { key: string; title: string; text: string }[] {
  const out: { key: string; title: string; text: string }[] = [];
  const cellsOf = (field: string) => new Map((rc?.fields[field] ?? []).map((v) => [v.key, v.cells]));
  const list = (labels: string[], n: number) => (n > labels.length ? `${labels.join(", ")} and ${n - labels.length} more` : labels.join(", "));
  for (const f of FIELDS) {
    const o = c.out[f.key];
    if (!o?.size) continue;
    const vals = valueNames(cube, f.key);
    const kept = vals.filter((v) => !o.has(v.key));
    if (!kept.length) {
      out.push({ key: f.key, title: f.title, text: "none" });
      continue;
    }
    const cells = cellsOf(f.key);
    const groups = cube.groupsOf(f.key);
    // a value stated only as broadly as its group says so: leaving out "brain" alone keeps every part of the brain
    const own = new Set(groups.flatMap((g) => (g.id ? [g.id] : [])));
    const name = (k: number) => (own.has(cube.id(f.key, k) ?? "") ? broadName(f.key, cube.label(f.key, k)) : cube.label(f.key, k));
    const said = (keys: number[]): string[] => {
      // cell types: the highest checked call of each checked branch (macrophage, not its twelve kinds); a tree's whole groups likewise
      if (f.key === "cell_type") {
        const on = new Set(keys);
        const top = keys.filter((k) => !on.has(cube.ctParent[k]));
        return top.sort((a, b) => (cells.get(b) ?? 0) - (cells.get(a) ?? 0)).map((k) => cube.label(f.key, k));
      }
      const w = wholeGroups(groups, new Set(keys));
      return [...w.groups.map((g) => ({ label: g.label, n: g.keys.reduce((a, k) => a + (cells.get(k) ?? 0), 0) })), ...w.rest.map((k) => ({ label: name(k), n: cells.get(k) ?? 0 }))].sort((a, b) => b.n - a.n).map((x) => x.label);
    };
    const labels = said(kept.map((v) => v.key));
    const dropped = f.key === "cell_type" ? [] : said(vals.filter((v) => o.has(v.key)).map((v) => v.key));
    const text = labels.length <= max ? labels.join(", ") : dropped.length && dropped.length <= max ? `not ${dropped.join(", ")}` : list(labels.slice(0, max), labels.length);
    out.push({ key: f.key, title: f.title, text });
  }
  if (c.age) out.push({ key: "age", title: "Age", text: ageText(c.age) });
  else if (c.noAge) out.push({ key: "age", title: "Age", text: "recorded" });
  if (c.year) out.push({ key: "year", title: "Year", text: c.year[0] === c.year[1] ? String(c.year[0]) : `${c.year[0]}–${c.year[1]}` });
  if (c.studies.size) out.push({ key: "studies", title: "Studies", text: `${cube.nStudies - c.studies.size} of ${cube.nStudies}` });
  if (c.keep) out.push({ key: "keep", title: "Samples", text: `${c.keep.size} named` });
  return out;
}

/** A few words for what the choices keep, for an assistant's prompt and the page's headline. */
export function describeChoices(cube: Cube, c: Choices, max = 3, rc?: Recount): string[] {
  return describeFields(cube, c, max, rc).map((w) => {
    if (w.key === "age") return `age ${w.text}`;
    if (w.key === "year") return c.year && c.year[0] === c.year[1] ? `studies from ${c.year[0]}` : `studies from ${c.year?.[0]} to ${c.year?.[1]}`;
    if (w.key === "studies") return `${w.text} studies`;
    if (w.key === "keep") return `${c.keep?.size} named samples`;
    return `${w.title.toLowerCase()}: ${w.text}`;
  });
}
