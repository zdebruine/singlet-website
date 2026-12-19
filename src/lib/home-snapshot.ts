/**
 * What the home page's showcases draw besides the cell-type wheel, counted ahead of time (scripts/home-snapshot.ts, at build) from
 * the atlas the search page loads: the conditions that share studies, and the donors' ages by the sex called from each cell.
 */
import type { AtlasWire } from "./atlas-decode";

export interface NetNode {
  /** the value as the API names it: an ontology id, or a perturbation type's name */
  id: string;
  label: string;
  kind: "healthy" | "disease" | "perturbation";
  cells: number;
  samples: number;
  studies: number;
  /** where it is drawn, 0 to 1 across the figure's frame inside its margins (NET_W by NET_H) */
  x: number;
  y: number;
}
export interface HomeSnapshot {
  built_at: string;
  index_version: string;
  net: { nodes: NetNode[]; /** [node, node, studies that hold both] */ edges: [number, number, number][]; studies: number };
  tab: SampleTable;
}

/** One choice of a control: what it is called, and the names the search page's address knows it by ("-" is "not recorded"). */
export interface TabOption {
  label: string;
  tokens: string[];
}
/**
 * Every sample with cells, one character per sample in each column (its code less TAB_BASE is the option's place in the list beside
 * it), in the order of their studies. A sample's sex and ancestry are the ones called for most of its cells.
 */
export interface SampleTable {
  n: number;
  /** samples in each study, in order: the first `runs[0]` samples are study 0's, and so on */
  runs: number[];
  /** age: place 0 is "not stated", then one place per bin */
  age: string;
  sex: string;
  anc: string;
  src: string;
  susp: string;
  /** each sample's conditions (places in net.nodes), samples parted by a space */
  cond: string;
  ages: { label: string; lo: number; hi: number }[];
  sexes: TabOption[];
  ancs: TabOption[];
  srcs: TabOption[];
  susps: TabOption[];
}
export const TAB_BASE = 35;

type Wire = {
  rows: { s: ArrayLike<number>; sex: ArrayLike<number>; anc: ArrayLike<number>; n: ArrayLike<number> };
  samples: { study: number[]; disease: number[][]; perturbation_type: number[][]; age: (number | null)[]; sample_source: number[][]; suspension_type: number[][] };
  ancestries: { id: string | null; label: string }[];
  terms: Record<string, [string, string][]>;
  sexes: string[];
  built_at: string;
  index_version: string;
};

const HEALTHY = "PATO:0000461";
/** Conditions in fewer studies than this are left out of the figure, and pairs in fewer than MIN_SHARED studies are not joined. */
const MIN_STUDIES = 2;
const MIN_SHARED = 1;
/** One character names a node in the sample table, so there are at most this many. */
const MAX_NODES = 88;
const DECADES = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90];

/** A small seeded generator, so the same atlas always draws the same figure. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The figure's own units: its frame, the room left around it, and a circle's radius from its cells. */
export const NET_W = 1600;
export const NET_H = 1000;
export const NET_PAD = 70;
export const netRadius = (cells: number, maxCells: number) => 9 + 38 * Math.sqrt(cells / (maxCells || 1));
/** The least room between two circles, so a name fits under each. */
const NET_GAP = 30;

/** Where each node sits: joined nodes pull together, all nodes push apart, the healthy donors stay in the middle, and no two touch. */
function layout(n: number, edges: [number, number, number][], r: number[], hub: number): [number, number][] {
  const rand = rng(20261218);
  const [cx, cy] = [NET_W / 2, NET_H / 2];
  const pos = Array.from({ length: n }, (_, i) => {
    const a = rand() * 2 * Math.PI;
    const d = i === hub ? 0 : 0.15 + 0.3 * rand();
    return [cx + d * NET_W * Math.cos(a), cy + d * NET_H * Math.sin(a)] as [number, number];
  });
  const k = 0.82 * Math.sqrt((NET_W * NET_H) / n);
  const squash = NET_W / NET_H;
  const STEPS = 900;
  for (let step = 0; step < STEPS; step++) {
    const temp = 60 * (1 - step / STEPS) + 1;
    const f = pos.map(() => [0, 0]);
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const dx = pos[i][0] - pos[j][0];
        const dy = pos[i][1] - pos[j][1];
        const d = Math.max(0.01, Math.hypot(dx, dy));
        const gap = Math.max(4, d - r[i] - r[j]);
        const push = (k * k) / gap;
        f[i][0] += (dx / d) * push;
        f[i][1] += (dy / d) * push;
        f[j][0] -= (dx / d) * push;
        f[j][1] -= (dy / d) * push;
      }
    for (const [i, j, w] of edges) {
      const dx = pos[i][0] - pos[j][0];
      const dy = pos[i][1] - pos[j][1];
      const d = Math.max(0.01, Math.hypot(dx, dy));
      const gap = Math.max(0, d - r[i] - r[j]);
      // the hub is joined to nearly everything, so its pull is weak or it would gather the whole figure
      const pull = ((gap * gap) / k) * (i === hub || j === hub ? 0.1 : 0.22 + 0.06 * Math.log2(w));
      f[i][0] -= (dx / d) * pull;
      f[i][1] -= (dy / d) * pull;
      f[j][0] += (dx / d) * pull;
      f[j][1] += (dy / d) * pull;
    }
    for (let i = 0; i < n; i++) {
      if (i === hub) continue;
      // a pull to the middle, stronger up and down so the figure fills a wide frame
      f[i][0] -= (pos[i][0] - cx) * 0.55;
      f[i][1] -= (pos[i][1] - cy) * 0.55 * squash * squash;
      const m = Math.hypot(f[i][0], f[i][1]) || 1;
      const go = Math.min(m, temp);
      pos[i][0] += (f[i][0] / m) * go;
      pos[i][1] += (f[i][1] / m) * go;
    }
  }
  // fit the frame
  const fit = () => {
    const x0 = Math.min(...pos.map((p, i) => p[0] - r[i]));
    const x1 = Math.max(...pos.map((p, i) => p[0] + r[i]));
    const y0 = Math.min(...pos.map((p, i) => p[1] - r[i]));
    const y1 = Math.max(...pos.map((p, i) => p[1] + r[i] + NET_GAP));
    const sx = (NET_W - 2 * NET_PAD) / (x1 - x0);
    const sy = (NET_H - 2 * NET_PAD) / (y1 - y0);
    for (const p of pos) {
      p[0] = NET_PAD + (p[0] - x0) * sx;
      p[1] = NET_PAD + (p[1] - y0) * sy;
    }
  };
  fit();
  // then part any two circles that are closer than a name is tall
  for (let pass = 0; pass < 300; pass++) {
    let moved = false;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const dx = pos[i][0] - pos[j][0];
        const dy = pos[i][1] - pos[j][1];
        const d = Math.max(0.01, Math.hypot(dx, dy));
        const need = r[i] + r[j] + NET_GAP;
        if (d >= need) continue;
        const half = (need - d) / 2;
        const [ux, uy] = [dx / d, dy / d];
        const [wi, wj] = i === hub ? [0, 2] : j === hub ? [2, 0] : [1, 1];
        pos[i][0] += ux * half * wi;
        pos[i][1] += uy * half * wi;
        pos[j][0] -= ux * half * wj;
        pos[j][1] -= uy * half * wj;
        moved = true;
      }
    if (!moved) break;
  }
  fit();
  return pos.map((p) => [(p[0] - NET_PAD) / (NET_W - 2 * NET_PAD), (p[1] - NET_PAD) / (NET_H - 2 * NET_PAD)]);
}

export function makeHomeSnapshot(atlas: AtlasWire): HomeSnapshot {
  const w = atlas as unknown as Wire;
  const nSamples = w.samples.study.length;
  const cellsOf = new Float64Array(nSamples);
  const nAnc = w.ancestries.length;
  const sexCells = new Float64Array(nSamples * 4);
  const ancCells = new Float64Array(nSamples * nAnc);
  for (let i = 0; i < w.rows.s.length; i++) {
    const s = w.rows.s[i];
    cellsOf[s] += w.rows.n[i];
    sexCells[s * 4 + w.rows.sex[i]] += w.rows.n[i];
    ancCells[s * nAnc + w.rows.anc[i]] += w.rows.n[i];
  }

  // ── conditions that share studies ──
  type Acc = { id: string; label: string; kind: NetNode["kind"]; cells: number; samples: number; studies: Set<number> };
  const acc = new Map<string, Acc>();
  const inStudy = new Map<number, Set<string>>();
  const add = (key: string, id: string, label: string, kind: NetNode["kind"], s: number) => {
    let a = acc.get(key);
    if (!a) acc.set(key, (a = { id, label, kind, cells: 0, samples: 0, studies: new Set() }));
    a.cells += cellsOf[s];
    a.samples += 1;
    a.studies.add(w.samples.study[s]);
    const st = w.samples.study[s];
    if (!inStudy.has(st)) inStudy.set(st, new Set());
    inStudy.get(st)!.add(key);
  };
  for (let s = 0; s < nSamples; s++) {
    if (!(cellsOf[s] > 0)) continue;
    for (const t of w.samples.disease[s] ?? []) {
      const [id, label] = w.terms.disease[t];
      add(`d:${id}`, id, id === HEALTHY ? "healthy" : label, id === HEALTHY ? "healthy" : "disease", s);
    }
    for (const t of w.samples.perturbation_type[s] ?? []) {
      const [id, label] = w.terms.perturbation_type[t];
      if (id !== "other") add(`p:${id}`, id, label, "perturbation", s);
    }
  }
  const keep = [...acc.entries()].filter(([, a]) => a.studies.size >= MIN_STUDIES).sort((a, b) => b[1].studies.size - a[1].studies.size || b[1].cells - a[1].cells).slice(0, MAX_NODES);
  const at = new Map(keep.map(([k], i) => [k, i]));
  const shared = new Map<string, number>();
  for (const set of inStudy.values()) {
    const ks = [...set].filter((k) => at.has(k)).map((k) => at.get(k)!).sort((a, b) => a - b);
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) shared.set(`${ks[i]}|${ks[j]}`, (shared.get(`${ks[i]}|${ks[j]}`) ?? 0) + 1);
  }
  const edges = [...shared.entries()].filter(([, n]) => n >= MIN_SHARED).map(([k, n]) => [...k.split("|").map(Number), n] as [number, number, number]);
  // a condition joined to nothing has no comparison to show
  const joined = new Set(edges.flatMap(([i, j]) => [i, j]));
  const order = keep.map((_, i) => i).filter((i) => joined.has(i));
  const renum = new Map(order.map((i, k) => [i, k]));
  const nodes = order.map((i) => keep[i][1]);
  const es = edges.map(([i, j, n]) => [renum.get(i)!, renum.get(j)!, n] as [number, number, number]).sort((a, b) => b[2] - a[2]);
  const maxCells = Math.max(1, ...nodes.map((a) => a.cells));
  const radius = nodes.map((a) => netRadius(a.cells, maxCells));
  const hub = nodes.findIndex((a) => a.kind === "healthy");
  const pos = layout(nodes.length, es, radius, hub);

  // ── every sample, for the controls ──
  const keyOf = new Map(nodes.map((a, i) => [`${a.kind === "perturbation" ? "p" : "d"}:${a.id}`, i]));
  const ages = [{ label: "before birth", lo: -1, hi: 0 }, ...DECADES.map((lo, k) => ({ label: k === DECADES.length - 1 ? `${lo}+` : `${lo}–${lo + 9}`, lo, hi: k === DECADES.length - 1 ? 200 : lo + 10 }))];
  const female = w.sexes.indexOf("female");
  const male = w.sexes.indexOf("male");
  const sexes: TabOption[] = [
    { label: "female", tokens: ["female"] },
    { label: "male", tokens: ["male"] },
    { label: "not called", tokens: w.sexes.filter((x) => x !== "female" && x !== "male") },
  ];
  const ancs: TabOption[] = [...w.ancestries.slice(1).map((a) => ({ label: a.label.replace(/ ancestry$/, ""), tokens: [(a.id ?? "-").replace(":", "_")] })), { label: "not called", tokens: ["-"] }];
  const named = (terms: [string, string][], rest: string): TabOption[] => [...terms.map(([id, label]) => ({ label, tokens: [id] })), { label: rest, tokens: ["-"] }];
  const srcs = named(w.terms.sample_source ?? [], "not stated");
  const susps = named(w.terms.suspension_type ?? [], "not stated");
  const order2 = Array.from({ length: nSamples }, (_, i) => i)
    .filter((i) => cellsOf[i] > 0)
    .sort((a, b) => w.samples.study[a] - w.samples.study[b] || a - b);
  const ch = (v: number) => String.fromCharCode(TAB_BASE + v);
  const top = (cells: Float64Array, s: number, width: number) => {
    let best = 0;
    for (let k = 1; k < width; k++) if (cells[s * width + k] > cells[s * width + best]) best = k;
    return best;
  };
  const col = { age: "", sex: "", anc: "", src: "", susp: "" };
  const cond: string[] = [];
  const runs: number[] = [];
  let last = -1;
  for (const s of order2) {
    if (w.samples.study[s] !== last) runs.push(0);
    last = w.samples.study[s];
    runs[runs.length - 1]++;
    const a = w.samples.age[s];
    col.age += ch(a === null || a === undefined || Number.isNaN(a) ? 0 : a < 0 ? 1 : 2 + Math.min(DECADES.length - 1, Math.floor(a / 10)));
    const sx = top(sexCells, s, 4);
    col.sex += ch(sx === female ? 0 : sx === male ? 1 : 2);
    const an = top(ancCells, s, nAnc);
    col.anc += ch(an === 0 ? ancs.length - 1 : an - 1);
    const so = w.samples.sample_source[s]?.[0];
    col.src += ch(so === undefined ? srcs.length - 1 : so);
    const su = w.samples.suspension_type[s]?.[0];
    col.susp += ch(su === undefined ? susps.length - 1 : su);
    const ks: number[] = [];
    for (const t of w.samples.disease[s] ?? []) {
      const k = keyOf.get(`d:${w.terms.disease[t][0]}`);
      if (k !== undefined) ks.push(k);
    }
    for (const t of w.samples.perturbation_type[s] ?? []) {
      const k = keyOf.get(`p:${w.terms.perturbation_type[t][0]}`);
      if (k !== undefined) ks.push(k);
    }
    cond.push(ks.map(ch).join(""));
  }

  return {
    built_at: w.built_at,
    index_version: w.index_version,
    net: {
      nodes: nodes.map((a, i) => ({ id: a.id, label: a.label, kind: a.kind, cells: Math.round(a.cells), samples: a.samples, studies: a.studies.size, x: +pos[i][0].toFixed(4), y: +pos[i][1].toFixed(4) })),
      edges: es,
      studies: runs.length,
    },
    tab: { n: order2.length, runs, ...col, cond: cond.join(" "), ages, sexes, ancs, srcs, susps },
  };
}
