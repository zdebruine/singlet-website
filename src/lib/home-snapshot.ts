/**
 * What the home page's two figures after the cell-type wheel draw, counted and laid out ahead of time (scripts/home-snapshot.ts, at
 * build) from the atlas the search page loads. The studies: one dot each, gathered by the organ most of the study's cells came
 * from (src/components/home/StudyField.tsx). The samples: counted by the ancestry and the sex called from their reads, then by
 * organ (src/components/home/SampleMap.tsx). Every group carries the name the search page's address knows it by, and the studies and
 * cells a search for it finds, so what a figure says is what the search page shows.
 */
import type { AtlasWire } from "./atlas-decode";

/** One gathering of dots: the studies whose cells mostly came from one organ, or from one kind of lab-grown sample. */
export interface FieldGroup {
  /** the search page's field and the value's name in its address ("-" is "not stated") */
  field: "tissue_general" | "sample_source";
  token: string;
  label: string;
  kind: "organ" | "model" | "none";
  /** the dots drawn in it: the studies it is the main group of */
  n: number;
  /** what a search for it finds: the studies with any such sample, those samples, and their cells */
  studies: number;
  samples: number;
  cells: number;
  /** its middle and its radius, in the figure's units (FIELD_W by FIELD_H) */
  x: number;
  y: number;
  r: number;
}
/** A sample source, as the figure's color key: its name in the address, and what a search for it finds. */
export interface FieldSource {
  token: string;
  label: string;
  studies: number;
  samples: number;
  cells: number;
}
/** Every study as a dot, in the order of the groups (the first groups[0].n dots are group 0's, and so on), largest first in each. */
export interface StudyField {
  w: number;
  h: number;
  /** the distance the dots keep, in the figure's units */
  pitch: number;
  groups: FieldGroup[];
  sources: FieldSource[];
  n: number;
  x: number[];
  y: number[];
  /** each dot's radius, in tenths of a unit: wider with the study's cells */
  r: number[];
  /** the source most of the study's cells have (a place in `sources`) */
  src: number[];
  /** every source the study has a sample of, one bit per place in `sources` */
  srcs: number[];
  /** the other groups each study has samples of, as characters (code less FIELD_BASE is the group's place), studies parted by a space */
  also: string;
}
export const FIELD_BASE = 35;
export const FIELD_W = 1500;
export const FIELD_H = 760;

/** What a dot says when it is pointed at, in the dots' order; kept in its own file so the figure draws before the titles arrive. */
export interface StudyNames {
  gse: string[];
  title: string[];
  year: (number | null)[];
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
  field: StudyField;
  donors: DonorTree;
}

type Wire = {
  rows: { s: ArrayLike<number>; sex: ArrayLike<number>; anc: ArrayLike<number>; n: ArrayLike<number> };
  samples: { study: number[]; tissue_general: number[][]; sample_source: number[][]; sex?: number[][]; ancestry?: number[][] };
  studies: { gse: string; title: string | null; year: number | null }[];
  ancestries: { id: string | null; label: string }[];
  terms: Record<string, [string, string][]>;
  sexes: string[];
  built_at: string;
  index_version: string;
};

/** An organ with fewer samples than this under one ancestry and sex is drawn with the other small ones, as one tile. */
const MIN_TILE = 8;
/** Groups with at least this many dots keep room under them for a name. */
export const NAMED_DOTS = 17;
/** The lab-grown sources in plain plurals, as a gathering of studies is called. */
const MODEL_LABEL: Record<string, string> = { organoid: "organoids", "stem cell line": "stem cell lines", "cell line": "cell lines", xenograft: "xenografts", "primary cell culture": "primary cell cultures" };
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const token = (id: string) => id.replace(/^([A-Za-z]+):(\w+)$/, "$1_$2");

/**
 * Where each group sits: the largest in the middle and each next one at the free place nearest it, measured so the whole grows
 * `aspect` times as wide as tall. A group with `aside` is placed last, at the side. Radii in, middles out.
 */
export function packGroups(radii: number[], aspect: number, aside = -1): [number, number][] {
  const pos: [number, number][] = radii.map(() => [0, 0]);
  const order = radii.map((_, i) => i).filter((i) => i !== aside).sort((a, b) => radii[b] - radii[a]);
  if (aside >= 0) order.push(aside);
  const placed: number[] = [];
  const free = (i: number, x: number, y: number) => placed.every((j) => Math.hypot(x - pos[j][0], y - pos[j][1]) >= radii[i] + radii[j] - 1e-6);
  for (const i of order) {
    if (!placed.length) {
      placed.push(i);
      continue;
    }
    let best: [number, number] | null = null;
    let bestScore = Infinity;
    for (const j of placed)
      for (let a = 0; a < 120; a++) {
        const t = (a / 120) * 2 * Math.PI;
        const x = pos[j][0] + (radii[i] + radii[j]) * Math.cos(t);
        const y = pos[j][1] + (radii[i] + radii[j]) * Math.sin(t);
        // the group set aside goes to the right of the rest, level with the middle
        const score = i === aside ? (x > 0 ? x + 6 * Math.abs(y) : Infinity) : (x / aspect) ** 2 + y ** 2;
        if (score < bestScore && free(i, x, y)) {
          bestScore = score;
          best = [x, y];
        }
      }
    pos[i] = best ?? [0, 0];
    placed.push(i);
  }
  return pos;
}

export function makeHomeSnapshot(atlas: AtlasWire): { snap: HomeSnapshot; names: StudyNames } {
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

  // ── the studies, by what they sampled ──
  const organs = w.terms.tissue_general ?? [];
  const srcTerms = w.terms.sample_source ?? [];
  const NO_SRC = srcTerms.length;
  type Tally = { studies: Set<number>; samples: number; cells: number };
  const tally = (): Tally => ({ studies: new Set(), samples: 0, cells: 0 });
  const count = (t: Tally, s: number) => {
    t.studies.add(w.samples.study[s]);
    t.samples++;
    t.cells += cellsOf[s];
  };
  const byOrgan = organs.map(tally);
  const noOrgan = tally();
  const bySource = [...srcTerms.map(tally), tally()];
  type Study = { i: number; cells: number; organ: Map<number, number>; source: Map<number, number>; bare: boolean };
  const studies = new Map<number, Study>();
  for (const s of live) {
    const st = w.samples.study[s];
    let a = studies.get(st);
    if (!a) studies.set(st, (a = { i: st, cells: 0, organ: new Map(), source: new Map(), bare: false }));
    a.cells += cellsOf[s];
    const og = w.samples.tissue_general[s] ?? [];
    const so = w.samples.sample_source[s] ?? [];
    for (const t of og) {
      a.organ.set(t, (a.organ.get(t) ?? 0) + cellsOf[s]);
      count(byOrgan[t], s);
    }
    if (!og.length) {
      a.bare = true;
      count(noOrgan, s);
    }
    for (const t of so) {
      a.source.set(t, (a.source.get(t) ?? 0) + cellsOf[s]);
      count(bySource[t], s);
    }
    if (!so.length) {
      a.source.set(NO_SRC, (a.source.get(NO_SRC) ?? 0) + cellsOf[s]);
      count(bySource[NO_SRC], s);
    }
  }
  const most = (m: Map<number, number>) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
  // a study's group: its main organ; without one, its main source when that is grown in a lab; else "organ not stated"
  const NONE_KEY = "none";
  const TISSUE = srcTerms.findIndex(([id]) => id === "tissue");
  const keyOf = (a: Study): string => {
    if (a.organ.size) return `o${most(a.organ)}`;
    const so = most(new Map([...a.source].filter(([t]) => t !== NO_SRC && t !== TISSUE)));
    return so === undefined ? NONE_KEY : `s${so}`;
  };
  const members = new Map<string, Study[]>();
  for (const a of studies.values()) {
    const k = keyOf(a);
    members.set(k, [...(members.get(k) ?? []), a]);
  }
  const keys = [...members.keys()].sort((a, b) => members.get(b)!.length - members.get(a)!.length || (a < b ? -1 : 1));
  const meta = (k: string): Pick<FieldGroup, "field" | "token" | "label" | "kind"> & { t: Tally } => {
    if (k === NONE_KEY) return { field: "tissue_general", token: "-", label: "organ not stated", kind: "none", t: noOrgan };
    const i = Number(k.slice(1));
    if (k[0] === "o") return { field: "tissue_general", token: token(organs[i][0]), label: organs[i][1], kind: "organ", t: byOrgan[i] };
    return { field: "sample_source", token: srcTerms[i][0], label: MODEL_LABEL[srcTerms[i][1]] ?? srcTerms[i][1], kind: "model", t: bySource[i] };
  };

  // the dots of a group wind out from its middle one step apart, so a group of n dots is sqrt(n) steps in radius
  const radius = keys.map((k) => Math.sqrt(members.get(k)!.length) + 0.9);
  const room = keys.map((k, g) => radius[g] + (members.get(k)!.length >= NAMED_DOTS ? 2.3 : 1.1));
  // try the packing at several shapes and keep the one that fills the frame best
  let mid: [number, number][] = [];
  let pitch = 0;
  let x0 = 0;
  let y0 = 0;
  let x1 = 0;
  let y1 = 0;
  for (let shape = 0.9; shape < 2.21; shape += 0.1) {
    const m = packGroups(room, shape, keys.indexOf(NONE_KEY));
    const a0 = Math.min(...m.map((p, g) => p[0] - room[g]));
    const a1 = Math.max(...m.map((p, g) => p[0] + room[g]));
    const b0 = Math.min(...m.map((p, g) => p[1] - room[g]));
    const b1 = Math.max(...m.map((p, g) => p[1] + room[g]));
    const fit = Math.min(FIELD_W / (a1 - a0), FIELD_H / (b1 - b0));
    if (fit > pitch) [mid, pitch, x0, y0, x1, y1] = [m, fit, a0, b0, a1, b1];
  }
  const ox = (FIELD_W - pitch * (x1 - x0)) / 2 - pitch * x0;
  const oy = (FIELD_H - pitch * (y1 - y0)) / 2 - pitch * y0;
  const maxCells = Math.max(1, ...[...studies.values()].map((a) => a.cells));
  const place = new Map(keys.map((k, g) => [k, g]));
  const field: StudyField = { w: FIELD_W, h: FIELD_H, pitch: +pitch.toFixed(2), groups: [], sources: [], n: studies.size, x: [], y: [], r: [], src: [], srcs: [], also: "" };
  const names: StudyNames = { gse: [], title: [], year: [] };
  const also: string[] = [];
  keys.forEach((k, g) => {
    const m = meta(k);
    const dots = members.get(k)!.sort((a, b) => b.cells - a.cells || a.i - b.i);
    const cx = ox + pitch * mid[g][0];
    const cy = oy + pitch * mid[g][1];
    field.groups.push({ field: m.field, token: m.token, label: m.label, kind: m.kind, n: dots.length, studies: m.t.studies.size, samples: m.t.samples, cells: Math.round(m.t.cells), x: Math.round(cx), y: Math.round(cy), r: Math.round(pitch * radius[g]) });
    dots.forEach((a, j) => {
      const d = pitch * Math.sqrt(j + 0.5);
      field.x.push(Math.round(cx + d * Math.cos(j * GOLDEN)));
      field.y.push(Math.round(cy + d * Math.sin(j * GOLDEN)));
      field.r.push(Math.round(10 * pitch * (0.27 + 0.6 * (a.cells / maxCells) ** 0.4)));
      field.src.push(most(a.source) ?? NO_SRC);
      field.srcs.push([...a.source.keys()].reduce((bits, t) => bits | (1 << t), 0));
      const others = new Set<number>();
      for (const t of a.organ.keys()) others.add(place.get(`o${t}`) ?? -1);
      for (const t of a.source.keys()) if (t !== NO_SRC) others.add(place.get(`s${t}`) ?? -1);
      if (a.bare) others.add(place.get(NONE_KEY) ?? -1);
      others.delete(g);
      others.delete(-1);
      also.push([...others].sort((p, q) => p - q).map((p) => String.fromCharCode(FIELD_BASE + p)).join(""));
      const st = w.studies[a.i];
      const title = (st.title ?? "").replace(/\s+/g, " ").trim();
      names.gse.push(st.gse);
      names.title.push(title.length > 84 ? `${title.slice(0, 83).trimEnd()}…` : title);
      names.year.push(st.year ?? null);
    });
  });
  field.also = also.join(" ");
  field.sources = bySource.map((t, i) => ({ token: i === NO_SRC ? "-" : srcTerms[i][0], label: i === NO_SRC ? "not stated" : srcTerms[i][1], studies: t.studies.size, samples: t.samples, cells: Math.round(t.cells) }));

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

  return { snap: { built_at: w.built_at, index_version: w.index_version, field, donors }, names };
}
