/**
 * What the home page's two figures after the cell-type wheel draw, made ahead of time and committed (scripts/home-snapshot.ts, run by hand).
 *
 * The studies (src/components/home/StudyFlow.tsx): a small table of the atlas the search page loads, one row for each study and
 * each combination of sample source, organ, called sex, called ancestry and disease its cells have. The figure counts its
 * columns from the table as the visitor selects, so any selection (several values in a field, fields together) is counted the
 * way the search page counts it.
 *
 * The comparisons (src/components/home/ContrastPairs.tsx): the curated contrasts that more than one study makes, a condition
 * against its control, from /api/cells/contrast?recurring=1.
 */
import type { AtlasWire } from "./atlas-decode";

// ── the studies' flow ───────────────────────────────────────────────────────

/** One value of a field: what it is called, and the names the search page's address knows it by ("-" is "not stated"). */
export interface FlowOption {
  label: string;
  tokens: string[];
}
/** One step of the studies' flow: a field of the search page, what the step is called, and its values. */
export interface FlowLevel {
  field: "sample_source" | "tissue_general" | "sex" | "ancestry" | "disease";
  title: string;
  /** what the values too small to draw are called together */
  other: string;
  /** place 0 is the value "not stated" (or "not called") */
  options: FlowOption[];
}
/** The studies' table. */
export interface StudyFlow {
  built_at: string;
  index_version: string;
  studies: number;
  cells: number;
  levels: FlowLevel[];
  /** each combination of values that occurs: a place in each level's options */
  tuples: number[][];
  /** one list for each study: a combination (a place in `tuples`) and its cells, in turn */
  groups: number[][];
}
/** The band of a column that stands for its small values together. */
export const FLOW_OTHER = -1;
/** A value with less than this share of its column's studies is drawn with the other small ones, and at most this many are named. */
const FLOW_SHARE = 0.025;
const FLOW_NAMED = 7;

/** The table laid flat for counting: a row's study, its value at each level, and its cells. Rows of a study are together. */
export interface FlowTable {
  n: number;
  study: Int32Array;
  code: Int32Array[];
  cells: Float64Array;
}
export function flowTable(flow: StudyFlow): FlowTable {
  const n = flow.groups.reduce((p, g) => p + g.length / 2, 0);
  const t: FlowTable = { n, study: new Int32Array(n), code: flow.levels.map(() => new Int32Array(n)), cells: new Float64Array(n) };
  let r = 0;
  flow.groups.forEach((g, s) => {
    for (let i = 0; i < g.length; i += 2, r++) {
      t.study[r] = s;
      t.cells[r] = g[i + 1];
      flow.tuples[g[i]].forEach((c, d) => (t.code[d][r] = c));
    }
  });
  return t;
}

/** One band of a column: a value (FLOW_OTHER: the small ones together; 0: not stated), and the studies and cells it has under the selection before it. */
export interface FlowBand {
  key: number;
  label: string;
  studies: number;
  cells: number;
}
export interface FlowColumn {
  d: number;
  bands: FlowBand[];
  /** the values with a band of their own */
  named: Set<number>;
}
/** The studies two bands of neighboring columns share: `from` in the column before, `to` in this one. */
export interface FlowLink {
  from: number;
  to: number;
  studies: number;
}
export interface FlowView {
  /** the selection as it holds: a band that is no longer drawn is dropped, and so is everything after a level left empty */
  picks: number[][];
  /** the first column, then one for each level after a selected one */
  columns: FlowColumn[];
  /** links[d]: from the selected bands of column d-1 to the bands of column d (links[0] is empty) */
  links: FlowLink[][];
  /** what a search for the whole selection finds */
  studies: number;
  cells: number;
}

/** The band of a column a value belongs to. */
const bandOf = (col: FlowColumn, code: number) => (code === 0 ? 0 : col.named.has(code) ? code : FLOW_OTHER);

/**
 * The flow for a selection: for each level, the bands selected (any of them), levels together (all of them). Each column is counted
 * from the rows the levels before it keep. Counts are of studies with any such cells, as the search page counts.
 */
export function flowView(t: FlowTable, flow: StudyFlow, picks: number[][]): FlowView {
  const keep = new Uint8Array(t.n).fill(1);
  const view: FlowView = { picks: [], columns: [], links: [], studies: 0, cells: 0 };
  let before: { col: FlowColumn; place: Map<number, number> } | null = null;
  for (let d = 0; d < flow.levels.length; d++) {
    const code = t.code[d];
    // every value's studies and cells among the rows kept
    const width = flow.levels[d].options.length;
    const studies = new Int32Array(width);
    const cells = new Float64Array(width);
    const last = new Int32Array(width).fill(-1);
    for (let r = 0; r < t.n; r++) {
      if (!keep[r]) continue;
      const c = code[r];
      cells[c] += t.cells[r];
      if (last[c] !== t.study[r]) {
        last[c] = t.study[r];
        studies[c]++;
      }
    }
    const found: number[] = [];
    for (let c = 1; c < width; c++) if (studies[c] > 0) found.push(c);
    found.sort((a, b) => studies[b] - studies[a] || cells[b] - cells[a] || a - b);
    const total = found.reduce((p, c) => p + studies[c], studies[0]);
    let named = found.filter((c, i) => i < FLOW_NAMED && studies[c] >= FLOW_SHARE * total);
    // one small value alone keeps its name
    if (found.length - named.length === 1) named = found;
    const col: FlowColumn = { d, bands: [], named: new Set(named) };
    for (const c of named) col.bands.push({ key: c, label: flow.levels[d].options[c].label, studies: studies[c], cells: cells[c] });
    if (found.length > named.length) {
      // the small values together: a study with two of them is one study
      const rest: FlowBand = { key: FLOW_OTHER, label: flow.levels[d].other, studies: 0, cells: 0 };
      let seen = -1;
      for (let r = 0; r < t.n; r++) {
        if (!keep[r] || code[r] === 0 || col.named.has(code[r])) continue;
        rest.cells += t.cells[r];
        if (seen !== t.study[r]) {
          seen = t.study[r];
          rest.studies++;
        }
      }
      col.bands.push(rest);
    }
    if (studies[0] > 0) col.bands.push({ key: 0, label: flow.levels[d].options[0].label, studies: studies[0], cells: cells[0] });
    const place = new Map(col.bands.map((b, i) => [b.key, i]));
    // the studies each selected band of the column before shares with each band of this one
    const links: FlowLink[] = [];
    if (before) {
      const wide = col.bands.length;
      const shared = new Int32Array(before.col.bands.length * wide);
      const mark = new Int32Array(shared.length).fill(-1);
      const prior = t.code[d - 1];
      for (let r = 0; r < t.n; r++) {
        if (!keep[r]) continue;
        const at = before.place.get(bandOf(before.col, prior[r]))! * wide + place.get(bandOf(col, code[r]))!;
        if (mark[at] !== t.study[r]) {
          mark[at] = t.study[r];
          shared[at]++;
        }
      }
      shared.forEach((n, at) => n > 0 && links.push({ from: Math.floor(at / wide), to: at % wide, studies: n }));
    }
    view.columns.push(col);
    view.links.push(links);
    const pick = (picks[d] ?? []).filter((k) => place.has(k));
    if (!pick.length) break;
    view.picks.push(pick);
    const chosen = new Set(pick);
    for (let r = 0; r < t.n; r++) if (keep[r] && !chosen.has(bandOf(col, code[r]))) keep[r] = 0;
    before = { col, place };
  }
  let seen = -1;
  for (let r = 0; r < t.n; r++) {
    if (!keep[r]) continue;
    view.cells += t.cells[r];
    if (seen !== t.study[r]) {
      seen = t.study[r];
      view.studies++;
    }
  }
  return view;
}

/**
 * The address that asks the search page for a selection, as `view` holds it: each level's values by name. A level whose small
 * values are selected is written as everything but the bands left unselected.
 */
export function flowHref(flow: StudyFlow, view: Pick<FlowView, "columns" | "picks">): string {
  const p = new URLSearchParams({ f: "1" });
  view.picks.forEach((pick, d) => {
    const level = flow.levels[d];
    const tokens = (keys: number[]) => [...new Set(keys.flatMap((k) => level.options[k].tokens))].join("*");
    const chosen = new Set(pick);
    if (!chosen.has(FLOW_OTHER)) return p.set(level.field, tokens(pick));
    // the small values have no names here: ask for all but the named values (and "not stated") that were left out
    const left = [...view.columns[d].named].filter((k) => !chosen.has(k));
    if (!chosen.has(0)) left.push(0);
    if (left.length) p.set(`not.${level.field}`, tokens(left));
  });
  return `/search?${p}`;
}

type Wire = {
  rows: { s: ArrayLike<number>; sex: ArrayLike<number>; anc: ArrayLike<number>; n: ArrayLike<number> };
  samples: { study: number[]; tissue_general: number[][]; sample_source: number[][]; disease: number[][] };
  ancestries: { id: string | null; label: string }[];
  terms: Record<string, [string, string][]>;
  sexes: string[];
  built_at: string;
  index_version: string;
};
/** The disease term for no disease. */
const HEALTHY = "PATO:0000461";
const token = (id: string) => id.replace(/^([A-Za-z]+):(\w+)$/, "$1_$2");

/** The studies' table: the atlas's rows with cells, gathered by study, sample source, organ, called sex, called ancestry and disease. */
export function makeStudyFlow(atlas: AtlasWire): StudyFlow {
  const w = atlas as unknown as Wire;
  const female = w.sexes.indexOf("female");
  const male = w.sexes.indexOf("male");
  const term = (field: "sample_source" | "tissue_general" | "disease") => (k: number): FlowOption => {
    const [id, label] = w.terms[field][k];
    return { label: id === HEALTHY ? "healthy" : label, tokens: [token(id)] };
  };
  // (a sample states one value of each of these fields; were it two, the first is drawn, and the tests against the search page's counts would say so)
  const ofSample = (field: "sample_source" | "tissue_general" | "disease") => (r: number) => w.samples[field][w.rows.s[r]]?.[0] ?? -1;
  // each level: its value for a row (-1: "not stated"), and what a value is called
  const defs: { level: FlowLevel; val: (r: number) => number; name: (k: number) => FlowOption }[] = [
    { level: { field: "sample_source", title: "origin", other: "other origins", options: [{ label: "origin not stated", tokens: ["-"] }] }, val: ofSample("sample_source"), name: term("sample_source") },
    { level: { field: "tissue_general", title: "organ", other: "other organs", options: [{ label: "organ not stated", tokens: ["-"] }] }, val: ofSample("tissue_general"), name: term("tissue_general") },
    {
      level: { field: "sex", title: "sex", other: "", options: [{ label: "sex not called", tokens: w.sexes.filter((x) => x !== "female" && x !== "male") }] },
      val: (r) => (w.rows.sex[r] === female || w.rows.sex[r] === male ? w.rows.sex[r] : -1),
      name: (k) => ({ label: w.sexes[k], tokens: [w.sexes[k]] }),
    },
    {
      level: { field: "ancestry", title: "ancestry", other: "other ancestries", options: [{ label: "ancestry not called", tokens: ["-"] }] },
      val: (r) => (w.rows.anc[r] > 0 ? w.rows.anc[r] : -1),
      name: (k) => ({ label: w.ancestries[k].label.replace(/ ancestry$/, ""), tokens: [token(w.ancestries[k].id ?? "-")] }),
    },
    { level: { field: "disease", title: "disease", other: "other diseases", options: [{ label: "disease not stated", tokens: ["-"] }] }, val: ofSample("disease"), name: term("disease") },
  ];
  const place = defs.map(() => new Map<number, number>([[-1, 0]]));
  const option = (d: number, k: number) => {
    let at = place[d].get(k);
    if (at === undefined) {
      at = defs[d].level.options.length;
      defs[d].level.options.push(defs[d].name(k));
      place[d].set(k, at);
    }
    return at;
  };
  const tuples: number[][] = [];
  const tupleAt = new Map<string, number>();
  const perStudy = new Map<number, Map<number, number>>();
  let cells = 0;
  for (let r = 0; r < w.rows.s.length; r++) {
    const n = w.rows.n[r];
    if (!(n > 0)) continue;
    cells += n;
    const codes = defs.map((x, d) => option(d, x.val(r)));
    const key = codes.join(",");
    let t = tupleAt.get(key);
    if (t === undefined) {
      t = tuples.length;
      tuples.push(codes);
      tupleAt.set(key, t);
    }
    const st = w.samples.study[w.rows.s[r]];
    let mine = perStudy.get(st);
    if (!mine) perStudy.set(st, (mine = new Map()));
    mine.set(t, (mine.get(t) ?? 0) + n);
  }
  const groups = [...perStudy.keys()].sort((a, b) => a - b).map((st) => [...perStudy.get(st)!].sort((a, b) => a[0] - b[0]).flatMap(([t, n]) => [t, Math.round(n)]));
  return { built_at: w.built_at, index_version: w.index_version, studies: groups.length, cells: Math.round(cells), levels: defs.map((x) => x.level), tuples, groups };
}

// ── the comparisons ─────────────────────────────────────────────────────────

/** One comparison that more than one study makes: a condition against its control, and what each side has across those studies. */
export interface ContrastRow {
  /** the name /search?contrast= knows it by */
  key: string;
  test: string;
  reference: string;
  studies: number;
  /** [the condition's, the control's] */
  cells: [number, number];
  samples: [number, number];
}
export interface HomeContrasts {
  built_at: string;
  /** every curated contrast, the studies that have one, and the comparisons that recur in two or more studies */
  total: number;
  studies: number;
  recurring: number;
  /** what the comparisons hold fixed, as the address says it */
  hold: string;
  /** the comparisons of a condition with its control made by the most studies */
  rows: ContrastRow[];
}
/** How many comparisons the figure keeps. */
export const CONTRAST_ROWS = 24;

type RecurringAnswer = {
  hold?: string[];
  totals?: { curated_contrasts?: number; studies_with_contrast?: number; recurring_contrasts?: number };
  basis?: { facts_built_at?: string };
  groups?: { key: string; kind: string; test: string; reference: string; studies: number; cells?: { test?: number; reference?: number }; samples?: { test?: number; reference?: number }; where?: unknown }[];
};

/**
 * The comparisons the home page draws, from the answer of /api/cells/contrast?recurring=1: those between a condition and its
 * control ("biology"; not a value against the rest, nor a batch against another) that the search page can open and that have
 * cells on both sides, the ones made by the most studies first.
 */
export function makeHomeContrasts(answer: unknown): HomeContrasts {
  const a = answer as RecurringAnswer;
  const rows = (a.groups ?? [])
    .filter((g) => g.kind === "biology" && !!g.where && g.studies >= 2 && (g.cells?.test ?? 0) > 0 && (g.cells?.reference ?? 0) > 0)
    .map((g): ContrastRow => ({ key: g.key, test: g.test, reference: g.reference, studies: g.studies, cells: [g.cells!.test!, g.cells!.reference!], samples: [g.samples?.test ?? 0, g.samples?.reference ?? 0] }))
    .sort((x, y) => y.studies - x.studies || y.cells[0] + y.cells[1] - (x.cells[0] + x.cells[1]) || (x.key < y.key ? -1 : 1))
    .slice(0, CONTRAST_ROWS);
  return {
    built_at: a.basis?.facts_built_at ?? "",
    total: a.totals?.curated_contrasts ?? 0,
    studies: a.totals?.studies_with_contrast ?? 0,
    recurring: a.totals?.recurring_contrasts ?? 0,
    hold: (a.hold ?? ["organism"]).join(","),
    rows,
  };
}

/** The address that opens a comparison on the search page, both sides at once (the same one /contrasts links to). */
export const contrastHref = (c: Pick<HomeContrasts, "hold">, row: Pick<ContrastRow, "key">) => `/search?${new URLSearchParams({ contrast: row.key, hold: c.hold })}`;
