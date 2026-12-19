/**
 * What the home page's two figures after the cell-type wheel draw, counted ahead of time (scripts/home-snapshot.ts, at build) from
 * the atlas the search page loads. The studies: a tree that splits them by where their samples came from, then by organ, sex,
 * ancestry and disease (src/components/home/StudyFlow.tsx). The samples: counted by the ancestry and the sex called from their
 * reads, then by organ (src/components/home/SampleMap.tsx). Every part carries the names the search page's address knows it by, and
 * the studies and cells a search for it finds, so what a figure says is what the search page shows.
 */
import type { AtlasWire } from "./atlas-decode";

/** One step of the studies' flow: a field of the search page, what the step is called, and the values a band of it can stand for. */
export interface FlowLevel {
  field: "sample_source" | "tissue_general" | "sex" | "ancestry" | "disease";
  title: string;
  /** what the values too small to draw are called together */
  other: string;
  /** place 0 is the value "not stated" (or "not called") */
  options: DonorOption[];
}
/**
 * One band: [its value (a place in its level's options; FLOW_OTHER: the small values together), the studies a search for the
 * path to it finds, their cells there, and the bands it splits into at the next level (none: a leaf)].
 */
export type FlowNode = [number, number, number, FlowNode[]?];
export const FLOW_OTHER = -1;
/** The studies, split level after level. A study counts in every band it has cells in, as a search would find it. */
export interface StudyFlow {
  studies: number;
  cells: number;
  levels: FlowLevel[];
  kids: FlowNode[];
}

/** The bands along a path (a place among the bands at each level), from the first level down. */
export function flowPath(flow: StudyFlow, path: number[]): FlowNode[] {
  const out: FlowNode[] = [];
  let kids: FlowNode[] | undefined = flow.kids;
  for (const i of path) {
    const node: FlowNode | undefined = kids?.[i];
    if (!node) break;
    out.push(node);
    kids = node[3];
  }
  return out;
}
/** What a band is called. */
export const flowLabel = (flow: StudyFlow, depth: number, node: FlowNode) => (node[0] === FLOW_OTHER ? flow.levels[depth].other : flow.levels[depth].options[node[0]].label);

/**
 * The address that asks the search page for a path: each level's value, by name. The small values together are asked for as
 * everything but their named neighbors and "not stated".
 */
export function flowHref(flow: StudyFlow, path: number[]): string {
  const p = new URLSearchParams({ f: "1" });
  let kids = flow.kids;
  path.forEach((i, d) => {
    const level = flow.levels[d];
    const node = kids[i];
    if (node[0] !== FLOW_OTHER) p.set(level.field, level.options[node[0]].tokens.join("*"));
    else p.set(`not.${level.field}`, [...new Set([...kids.filter((k) => k[0] > 0).flatMap((k) => level.options[k[0]].tokens), ...level.options[0].tokens])].join("*"));
    kids = node[3] ?? [];
  });
  return `/search?${p}`;
}

/** One choice of sex, ancestry or organ: what it is called, and the names the search page's address knows it by ("-" is "not called"). */
export interface DonorOption {
  label: string;
  tokens: string[];
}
/**
 * The samples as a tree: the ancestry called for most of a sample's cells, then the sex called for most of them, then the organ
 * its record states. `tiles` are the leaves; `cells[a][s]` is what a search for an ancestry and a sex finds.
 */
export interface DonorTree {
  samples: number;
  /** largest first; the samples no ancestry was called for are last */
  ancs: DonorOption[];
  sexes: DonorOption[];
  /** place 0 is "organ not stated" */
  organs: DonorOption[];
  /** [ancestry, sex, organ (-1: the organs too small to draw, together), samples, the cells a search for the three finds] */
  tiles: [number, number, number, number, number][];
  cells: number[][];
  /** the samples whose GEO record states a sex, and an ancestry */
  stated: { sex: number; ancestry: number };
}

/** What can be asked for in the samples' figure: an ancestry, a sex, an organ (-1: the small ones together), or any of them together. */
export type DonorPick = { a?: number; s?: number; o?: number };

/** The address that asks the search page for a group of studies: its organ, or its sample source. */
export const fieldHref = (g: Pick<FieldGroup, "field" | "token">) => `/search?${new URLSearchParams({ f: "1", [g.field]: g.token })}`;

/** The address that asks the search page for an ancestry, a sex and an organ, or any of them. The small organs together name no organ. */
export function donorHref(d: DonorTree, { a, s, o }: DonorPick): string {
  const p = new URLSearchParams({ f: "1" });
  if (a !== undefined) p.set("ancestry", d.ancs[a].tokens.join("*"));
  if (s !== undefined) p.set("sex", d.sexes[s].tokens.join("*"));
  if (o !== undefined && o >= 0) p.set("tissue_general", d.organs[o].tokens.join("*"));
  return `/search?${p}`;
}

export interface HomeSnapshot {
  built_at: string;
  index_version: string;
  flow: StudyFlow;
  donors: DonorTree;
}

type Wire = {
  rows: { s: ArrayLike<number>; sex: ArrayLike<number>; anc: ArrayLike<number>; n: ArrayLike<number> };
  samples: { study: number[]; tissue_general: number[][]; sample_source: number[][]; disease: number[][]; sex?: number[][]; ancestry?: number[][] };
  studies: { gse: string; title: string | null; year: number | null }[];
  ancestries: { id: string | null; label: string }[];
  terms: Record<string, [string, string][]>;
  sexes: string[];
  built_at: string;
  index_version: string;
};

/** An organ with fewer samples than this under one ancestry and sex is drawn with the other small ones, as one tile. */
const MIN_TILE = 8;
/** A value with less than this share of its column's studies is drawn with the other small ones, and at most this many are named. */
const FLOW_SHARE = 0.025;
const FLOW_NAMED = 7;
/** A band of fewer studies than this is a leaf: it is searched, not split. */
const FLOW_SPLIT = 5;
/** The disease term for no disease. */
const HEALTHY = "PATO:0000461";
const token = (id: string) => id.replace(/^([A-Za-z]+):(\w+)$/, "$1_$2");

/** The studies' flow: the rows with cells, split by sample source, organ, called sex, called ancestry and disease. */
function makeFlow(w: Wire): StudyFlow {
  const female = w.sexes.indexOf("female");
  const male = w.sexes.indexOf("male");
  const term = (field: "sample_source" | "tissue_general" | "disease") => (k: number): DonorOption => {
    const [id, label] = w.terms[field][k];
    return { label: id === HEALTHY ? "healthy" : label, tokens: [token(id)] };
  };
  const ofSample = (field: "sample_source" | "tissue_general" | "disease") => (r: number) => w.samples[field][w.rows.s[r]] ?? [];
  // each level: its values for a row (none: "not stated"), and what a value is called
  const defs: { level: FlowLevel; vals: (r: number) => number[]; name: (k: number) => DonorOption }[] = [
    { level: { field: "sample_source", title: "origin", other: "other origins", options: [{ label: "origin not stated", tokens: ["-"] }] }, vals: ofSample("sample_source"), name: term("sample_source") },
    { level: { field: "tissue_general", title: "organ", other: "other organs", options: [{ label: "organ not stated", tokens: ["-"] }] }, vals: ofSample("tissue_general"), name: term("tissue_general") },
    {
      level: { field: "sex", title: "sex", other: "", options: [{ label: "sex not called", tokens: w.sexes.filter((x) => x !== "female" && x !== "male") }] },
      vals: (r) => (w.rows.sex[r] === female || w.rows.sex[r] === male ? [w.rows.sex[r]] : []),
      name: (k) => ({ label: w.sexes[k], tokens: [w.sexes[k]] }),
    },
    {
      level: { field: "ancestry", title: "ancestry", other: "other ancestries", options: [{ label: "ancestry not called", tokens: ["-"] }] },
      vals: (r) => (w.rows.anc[r] > 0 ? [w.rows.anc[r]] : []),
      name: (k) => ({ label: w.ancestries[k].label.replace(/ ancestry$/, ""), tokens: [token(w.ancestries[k].id ?? "-")] }),
    },
    { level: { field: "disease", title: "disease", other: "other diseases", options: [{ label: "disease not stated", tokens: ["-"] }] }, vals: ofSample("disease"), name: term("disease") },
  ];
  const place = defs.map(() => new Map<number, number>());
  const option = (d: number, k: number) => {
    let at = place[d].get(k);
    if (at === undefined) {
      at = defs[d].level.options.length;
      defs[d].level.options.push(defs[d].name(k));
      place[d].set(k, at);
    }
    return at;
  };
  const count = (rows: number[]) => {
    const studies = new Set<number>();
    let cells = 0;
    for (const r of rows) {
      studies.add(w.samples.study[w.rows.s[r]]);
      cells += w.rows.n[r];
    }
    return { rows, studies: studies.size, cells };
  };
  const NONE = -1;
  const split = (rows: number[], d: number): FlowNode[] => {
    const by = new Map<number, number[]>();
    for (const r of rows) {
      const vals = defs[d].vals(r);
      for (const k of vals.length ? vals : [NONE]) {
        const list = by.get(k);
        if (list) list.push(r);
        else by.set(k, [r]);
      }
    }
    const groups = [...by].map(([k, list]) => ({ k, ...count(list) })).sort((a, b) => b.studies - a.studies || b.cells - a.cells || a.k - b.k);
    const total = groups.reduce((n, g) => n + g.studies, 0);
    const named = groups.filter((g) => g.k !== NONE);
    let keep = named.filter((g, i) => i < FLOW_NAMED && g.studies >= FLOW_SHARE * total);
    // one small value alone keeps its name
    if (named.length - keep.length === 1) keep = named;
    const kept = new Set(keep.map((g) => g.k));
    // the small values together: the rows with a value, none of them one of the named
    const rest = named.length > keep.length ? count(rows.filter((r) => { const vals = defs[d].vals(r); return vals.length > 0 && !vals.some((k) => kept.has(k)); })) : null;
    const node = (o: number, g: { rows: number[]; studies: number; cells: number }): FlowNode => {
      const kids = d + 1 < defs.length && g.studies >= FLOW_SPLIT ? split(g.rows, d + 1) : undefined;
      return kids ? [o, g.studies, Math.round(g.cells), kids] : [o, g.studies, Math.round(g.cells)];
    };
    const out = keep.map((g) => node(option(d, g.k), g));
    if (rest && rest.studies > 0) out.push(node(FLOW_OTHER, rest));
    const none = groups.find((g) => g.k === NONE);
    if (none) out.push(node(0, none));
    return out;
  };
  const live: number[] = [];
  for (let r = 0; r < w.rows.s.length; r++) if (w.rows.n[r] > 0) live.push(r);
  const all = count(live);
  const kids = split(live, 0);
  return { studies: all.studies, cells: Math.round(all.cells), levels: defs.map((x) => x.level), kids };
}

export function makeHomeSnapshot(atlas: AtlasWire): HomeSnapshot {
  const w = atlas as unknown as Wire;
  const nSamples = w.samples.study.length;
  const nAnc = w.ancestries.length;
  const cellsOf = new Float64Array(nSamples);
  const sexCells = new Float64Array(nSamples * 4);
  const ancCells = new Float64Array(nSamples * nAnc);
  for (let i = 0; i < w.rows.s.length; i++) {
    const s = w.rows.s[i];
    cellsOf[s] += w.rows.n[i];
    sexCells[s * 4 + w.rows.sex[i]] += w.rows.n[i];
    ancCells[s * nAnc + w.rows.anc[i]] += w.rows.n[i];
  }
  const live: number[] = [];
  for (let s = 0; s < nSamples; s++) if (cellsOf[s] > 0) live.push(s);

  const organs = w.terms.tissue_general ?? [];

  // ── the samples, by the ancestry and the sex called from their reads, then by organ ──
  const female = w.sexes.indexOf("female");
  const male = w.sexes.indexOf("male");
  const sexes: DonorOption[] = [
    { label: "female", tokens: ["female"] },
    { label: "male", tokens: ["male"] },
    { label: "not called", tokens: w.sexes.filter((x) => x !== "female" && x !== "male") },
  ];
  const sexPlace = (code: number) => (code === female ? 0 : code === male ? 1 : 2);
  const top = (cells: Float64Array, s: number, width: number) => {
    let best = 0;
    for (let k = 1; k < width; k++) if (cells[s * width + k] > cells[s * width + best]) best = k;
    return best;
  };
  // largest first, and the samples no ancestry was called for (place 0 in the atlas) last
  const perAnc = new Array<number>(nAnc).fill(0);
  const ancOf = new Int32Array(nSamples);
  const sexOf = new Int32Array(nSamples);
  for (const s of live) {
    ancOf[s] = top(ancCells, s, nAnc);
    sexOf[s] = sexPlace(top(sexCells, s, 4));
    perAnc[ancOf[s]]++;
  }
  const order = w.ancestries.map((_, a) => a).filter((a) => a > 0).sort((a, b) => perAnc[b] - perAnc[a] || a - b);
  order.push(0);
  const ancPlace = new Map(order.map((a, k) => [a, k]));
  // a sample is drawn once, under the first organ its record states (place 0: none); a search finds it under each
  const nOrg = organs.length + 1;
  const at = (a: number, s: number, o: number) => (a * 3 + s) * nOrg + o;
  const drawn = new Float64Array(nAnc * 3 * nOrg);
  const found = new Float64Array(nAnc * 3 * nOrg);
  const pair = order.map(() => [0, 0, 0]);
  for (const s of live) drawn[at(ancPlace.get(ancOf[s])!, sexOf[s], (w.samples.tissue_general[s]?.[0] ?? -1) + 1)]++;
  for (let i = 0; i < w.rows.s.length; i++) {
    const n = w.rows.n[i];
    if (!n) continue;
    const a = ancPlace.get(w.rows.anc[i])!;
    const x = sexPlace(w.rows.sex[i]);
    pair[a][x] += n;
    const og = w.samples.tissue_general[w.rows.s[i]] ?? [];
    if (!og.length) found[at(a, x, 0)] += n;
    for (const t of og) found[at(a, x, t + 1)] += n;
  }
  const tiles: DonorTree["tiles"] = [];
  order.forEach((_, a) => {
    for (let x = 0; x < 3; x++) {
      let rest = 0;
      for (let o = 0; o < nOrg; o++) {
        const n = drawn[at(a, x, o)];
        if (!n) continue;
        if (o > 0 && n < MIN_TILE) rest += n;
        else tiles.push([a, x, o, n, Math.round(found[at(a, x, o)])]);
      }
      if (rest) tiles.push([a, x, -1, rest, 0]);
    }
  });
  const donors: DonorTree = {
    samples: live.length,
    ancs: order.map((a) => (a === 0 ? { label: "not called", tokens: ["-"] } : { label: w.ancestries[a].label.replace(/ ancestry$/, ""), tokens: [token(w.ancestries[a].id ?? "-")] })),
    sexes,
    organs: [{ label: "organ not stated", tokens: ["-"] }, ...organs.map(([id, label]) => ({ label, tokens: [token(id)] }))],
    tiles,
    cells: pair.map((row) => row.map(Math.round)),
    stated: { sex: live.filter((s) => (w.samples.sex?.[s] ?? []).length > 0).length, ancestry: live.filter((s) => (w.samples.ancestry?.[s] ?? []).length > 0).length },
  };

  return { built_at: w.built_at, index_version: w.index_version, flow: makeFlow(w), donors };
}
