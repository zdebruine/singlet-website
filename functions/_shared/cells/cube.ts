/**
 * The answer cube: everything the search page needs to recount an answer in the browser, so that leaving out a value, keeping only
 * one, narrowing an age range or dropping a study takes no request (`/api/cells?...&cube=1`).
 *
 * The cell index's summary holds one row per (sample, cell type, sex, ancestry) with its cell count (./atlas-index.ts). The rows that
 * match a query go out as columns, with the facts of their samples (study, tissue, disease, stage, age, assay, chemistry, ...), so any
 * combination of in/out choices over those fields is an exact sum in the browser. Per-cell ranges (UMIs, genes) are not in the summary:
 * `scan` is the cell-index filter for those samples, which the page sends to the data Worker for an exact recount by
 * (sample, cell type, sex) and for a sample of cells to draw the histograms from.
 */
import { nearestParents } from "./ct-tree";
import type { CellIndex } from "./atlas-index";
import { cellPushdown, type CellSearchResult, type Expr } from "./query";
import { DONOR_STATUS, PERTURBATIONS, SAMPLE_KINDS, TISSUE_TYPES, TUMOR_SAMPLE_TYPES, type SampleFacts } from "./sample-facts";

/** Above this many matching summary rows the answer is too broad to recount in the browser; the page then asks the API. */
export const CUBE_MAX_ROWS = 150_000;

const TERM_ATTRS = ["tissue", "disease", "development_stage", "sex", "ancestry", "cell_type", "cell_line", "tissue_general", "assay"] as const;
/** The term attrs sent under another name, where the plain name is already a column of codes (assay: the GEO-stated family). */
const WIRE_NAME: Record<string, string> = { assay: "assay_efo" };
/** Multi-valued enum fields of the snapshot (SampleFacts.sets) the page shows as panels: sent like term attrs, as [key, label]. */
export const CUBE_SETS = ["sample_source", "suspension_type", "perturbation_type", "perturbation_role", "perturbation_agent", "perturbation_dose", "perturbation_duration", "time_point", "genotype", "sampled_site_condition", "sample_size", "publication", "also_in"] as const;

let termsMemo: { key: string; bySample: Map<string, number[][]> } | null = null;

/** attr -> per sample index, the terms (as indices into `facts`' term list for that attr) it carries. Memoised per facts build. */
function sampleTerms(facts: SampleFacts): { bySample: Map<string, number[][]>; names: Map<string, string[]> } {
  const names = new Map<string, string[]>();
  for (const a of TERM_ATTRS) names.set(a, [...(facts.termSamples.get(a)?.keys() ?? [])]);
  if (termsMemo?.key !== facts.built_at) {
    const bySample = new Map<string, number[][]>();
    for (const a of TERM_ATTRS) {
      const per: number[][] = Array.from({ length: facts.n }, () => []);
      const m = facts.termSamples.get(a);
      let t = 0;
      if (m)
        for (const list of m.values()) {
          for (let k = 0; k < list.length; k++) per[list[k]].push(t);
          t++;
        }
      bySample.set(a, per);
    }
    termsMemo = { key: facts.built_at, bySample };
  }
  return { bySample: termsMemo.bySample, names };
}

let setsMemo: { key: string; m: Map<string, { per: number[][]; keys: string[] }> } | null = null;

/** field -> per sample index, the indices (into `keys`) of the set values it carries. Memoised per facts build. */
function sampleSets(facts: SampleFacts, field: string): { per: number[][]; keys: string[] } {
  if (setsMemo?.key !== facts.built_at) setsMemo = { key: facts.built_at, m: new Map() };
  let e = setsMemo.m.get(field);
  if (!e) {
    const sets = facts.sets?.[field] ?? {};
    const keys = Object.keys(sets);
    const per: number[][] = Array.from({ length: facts.n }, () => []);
    keys.forEach((k, t) => {
      for (const i of sets[k]) per[i]?.push(t);
    });
    e = { per, keys };
    setsMemo.m.set(field, e);
  }
  return e;
}

export interface CubeWire {
  v: 1;
  rows: { s: number[]; ct: number[]; sex: number[]; anc: number[]; n: number[] };
  samples: Record<string, unknown[]> & { gsm: string[]; study: number[] };
  studies: { gse: string; title: string | null; year: number | null }[];
  /** attr -> [id, label][] for the term indices used in samples[attr] */
  terms: Record<string, [string, string][]>;
  vocab: Record<string, readonly string[]>;
  cell_types: { id: string | null; label: string; parent: number; depth: number }[];
  sexes: string[];
  ancestries: { id: string | null; label: string }[];
  /** the cell-index filter of these samples, for per-cell range counts and cell samples (null when the query cannot be put in that form) */
  scan: Record<string, unknown> | null;
  index_version: string;
}

export async function buildCube(
  where: Expr | null,
  r: CellSearchResult,
  idx: CellIndex,
  facts: SampleFacts,
  titles: (gses: string[]) => Promise<Map<string, string>>,
  maxRows = CUBE_MAX_ROWS
): Promise<CubeWire | { skipped: string; rows: number }> {
  if (r.rows.length > maxRows) return { skipped: "too_many_rows", rows: r.rows.length };
  // local codes: samples, cell types, studies in order of first use
  const sLocal = new Map<number, number>();
  const ctLocal = new Map<number, number>();
  const rows = { s: [] as number[], ct: [] as number[], sex: [] as number[], anc: [] as number[], n: [] as number[] };
  for (let i = 0; i < r.rows.length; i++) {
    const row = r.rows[i];
    const si = r.rowSi[row];
    let s = sLocal.get(si);
    if (s === undefined) sLocal.set(si, (s = sLocal.size));
    const code = idx.ct[row];
    let c = ctLocal.get(code);
    if (c === undefined) ctLocal.set(code, (c = ctLocal.size));
    rows.s.push(s);
    rows.ct.push(c);
    rows.sex.push(idx.sex[row]);
    rows.anc.push(idx.anc[row]);
    rows.n.push(idx.cells[row]);
  }
  const sis = [...sLocal.keys()];
  const stLocal = new Map<string, number>();
  const studyOf = sis.map((si) => {
    let g = stLocal.get(facts.gse[si]);
    if (g === undefined) stLocal.set(facts.gse[si], (g = stLocal.size));
    return g;
  });
  const { bySample, names } = sampleTerms(facts);
  const terms: Record<string, [string, string][]> = {};
  const samples: CubeWire["samples"] = { gsm: sis.map((si) => facts.gsm[si]), study: studyOf };
  const label = (id: string) => idx.terms[id] ?? facts.labels[id] ?? id;
  for (const a of TERM_ATTRS) {
    const per = bySample.get(a)!;
    const all = names.get(a)!;
    const local = new Map<number, number>();
    const name = WIRE_NAME[a] ?? a;
    samples[name] = sis.map((si) =>
      per[si].map((t) => {
        let k = local.get(t);
        if (k === undefined) local.set(t, (k = local.size));
        return k;
      })
    );
    terms[name] = [...local.keys()].map((t) => [all[t], label(all[t])]);
  }
  for (const f of CUBE_SETS) {
    const { per, keys } = sampleSets(facts, f);
    const local = new Map<number, number>();
    samples[f] = sis.map((si) =>
      (per[si] ?? []).map((t) => {
        let k = local.get(t);
        if (k === undefined) local.set(t, (k = local.size));
        return k;
      })
    );
    terms[f] = [...local.keys()].map((t) => [keys[t], facts.set_labels?.[keys[t]] ?? keys[t].replace(/_/g, " ")]);
  }
  const col = (arr: (number | null)[] | undefined) => sis.map((si) => (arr ? (arr[si] ?? null) : null));
  for (const k of ["organism", "assay", "chemistry", "age", "year", "pub", "donor_status", "sample_kind", "tissue_type", "tumor_sample_type", "perturbation", "umi", "genes", "mito", "mapping", "called", "qc_tier"] as const)
    samples[k] = col((facts as unknown as Record<string, (number | null)[]>)[k]);
  samples.assay_stated = samples.assay;

  // cell types: each call's parent is its nearest ancestor among the other calls of this answer
  const codes = [...ctLocal.keys()];
  const entries = codes.map((code) => idx.cellTypes.find((e) => e.code === code) ?? idx.cellTypes[code]);
  const parents = nearestParents(entries);
  const depthOf = (i: number, seen = 0): number => (parents[i] < 0 || seen > 20 ? 0 : 1 + depthOf(parents[i], seen + 1));
  const cell_types = entries.map((e, i) => ({ id: e?.id ?? null, label: e?.label ?? "unknown", parent: parents[i], depth: depthOf(i) }));

  const gses = [...stLocal.keys()];
  const t = await titles(gses).catch(() => new Map<string, string>());
  const yearOf = new Map<string, number | null>();
  sis.forEach((si) => yearOf.set(facts.gse[si], facts.year[si] ?? yearOf.get(facts.gse[si]) ?? null));
  let scan: Record<string, unknown> | null = null;
  try {
    const push = cellPushdown(where, idx, facts);
    if (push && !push.ranges) scan = { samples: samples.gsm, ...push };
  } catch {
    scan = null;
  }
  return {
    v: 1,
    rows,
    samples,
    studies: gses.map((g) => ({ gse: g, title: t.get(g) ?? null, year: yearOf.get(g) ?? null })),
    terms,
    vocab: { organism: facts.vocab.organism, assay: facts.vocab.assay, assay_stated: facts.vocab.assay, chemistry: facts.vocab.chemistry, donor_status: DONOR_STATUS, sample_kind: SAMPLE_KINDS, tissue_type: TISSUE_TYPES, tumor_sample_type: TUMOR_SAMPLE_TYPES, perturbation: PERTURBATIONS },
    cell_types,
    sexes: idx.sexes.map((e) => e.label),
    ancestries: idx.ancestries.map((e) => ({ id: e.id, label: e.label })),
    scan,
    index_version: idx.version,
  };
}

/** Study titles from D1, in chunks within the bound-parameter limit. */
export async function studyTitles(db: D1Database, gses: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < gses.length; i += 90) {
    const part = gses.slice(i, i + 90);
    const r = await db
      .prepare(`SELECT gse_id, title FROM gse WHERE gse_id IN (${part.map(() => "?").join(",")})`)
      .bind(...part)
      .all<{ gse_id: string; title: string | null }>();
    for (const row of r.results ?? []) if (row.title) out.set(row.gse_id, row.title);
  }
  return out;
}
