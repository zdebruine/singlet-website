/**
 * What the analysis pages compute from a study's expression summary (pb1.ts): which samples count as one unit, which cell types can be
 * tested, the sums a test reads, and one gene by cell type and unit. A unit is a donor where the record names donors, else a sample;
 * cells are never replicates. Pure: the worker and the pages call it, the tests check it.
 */
import type { GsmRow } from "@/integrations/api/types";
import type { ContrastRowView } from "@/lib/study-contrasts";
import type { GeneGroups, PbHeader, SlabSample } from "./pb1";
import type { DeInput, DeResult } from "./de";

/** A cell type counts for a unit that has at least this many of its cells. */
export const MIN_CELLS = 10;
/** A test needs this many units on each side. */
export const MIN_UNITS = 3;

export interface Unit {
  id: string;
  gsms: string[];
  /** 1 the side under study, 0 the reference */
  side: 0 | 1;
  /** for paired designs: the donor seen on both sides */
  pair: string | null;
}
export interface Units {
  units: Unit[];
  kind: "donor" | "sample";
  paired: boolean;
  /** why no test is offered, whatever the cell counts */
  blocked: string | null;
}

const DONOR = /^(donor|patient|subject|individual|participant)( ?(id|number|no\.?))?$/i;
export const donorOf = (s: GsmRow): string | null => s.donor_id ?? Object.entries(s.characteristics ?? {}).find(([k, v]) => DONOR.test(k.trim()) && v?.trim())?.[1]?.trim() ?? null;

/** The units of a comparison. Donors are used when every sample names one; donors on both sides make pairs. */
export function unitsOf(c: ContrastRowView, samples: GsmRow[]): Units {
  const at = new Map(samples.map((s) => [s.gsm_id, s]));
  const sides: [string[], string[]] = [c.reference.gsms.filter((g) => at.has(g)), c.test.gsms.filter((g) => at.has(g))];
  const donors = sides.map((gs) => gs.map((g) => donorOf(at.get(g)!)));
  const single = (): Unit[] => sides.flatMap((gs, i) => gs.map((g) => ({ id: g, gsms: [g], side: i as 0 | 1, pair: null })));
  if (donors.flat().length && donors.flat().every(Boolean)) {
    const by = new Map<string, Unit>();
    sides.forEach((gs, i) => gs.forEach((g, k) => {
      const d = donors[i][k]!;
      const key = `${i}|${d}`;
      if (!by.has(key)) by.set(key, { id: d, gsms: [], side: i as 0 | 1, pair: d });
      by.get(key)!.gsms.push(g);
    }));
    const units = [...by.values()];
    const both = units.filter((u) => u.side === 1 && by.has(`0|${u.id}`)).length;
    if (!both) return { units: units.map((u) => ({ ...u, pair: null })), kind: "donor", paired: false, blocked: null };
    if (both >= MIN_UNITS) return { units: units.filter((u) => by.has(`${1 - u.side}|${u.id}`)), kind: "donor", paired: true, blocked: null };
    return { units, kind: "donor", paired: false, blocked: "Some donors are on both sides, and too few of them to test as pairs." };
  }
  const units = single();
  const [r, t] = [c.reference, c.test];
  if (r.donors != null && t.donors != null) {
    if (r.donors >= r.nStudy && t.donors >= t.nStudy) return { units, kind: "donor", paired: false, blocked: null };
    return { units, kind: "sample", paired: false, blocked: `The record counts ${t.donors} and ${r.donors} donors for ${t.nStudy} and ${r.nStudy} samples and does not say which sample is whose.` };
  }
  return { units, kind: "sample", paired: false, blocked: null };
}

/** The header with lookups: groups under each node, samples by accession. */
export class Groups {
  readonly sampleAt: Map<string, number>;
  /** group indexes under each node, finer calls included */
  readonly under: number[][];
  constructor(readonly h: PbHeader) {
    this.sampleAt = new Map(h.samples.map((g, i) => [g, i]));
    this.under = h.nodes.map(() => []);
    h.groups.n.forEach((n, g) => h.nodes[n].path.forEach((k) => this.under[k].push(g)));
  }
  node(id: string): number {
    return this.h.nodes.findIndex((n) => n.id === id);
  }
  /** nodes at a depth of the labeller's path (1 lineage, 2 type under it), most cells first, over the samples given */
  at(depth: number, samples: Iterable<string>): { node: number; cells: number }[] {
    const on = new Set([...samples].map((g) => this.sampleAt.get(g)));
    return this.h.nodes
      .map((n, node) => ({ node, keep: n.path.length === depth + 1 }))
      .filter((x) => x.keep)
      .map(({ node }) => ({ node, cells: this.under[node].reduce((a, g) => a + (on.has(this.h.groups.s[g]) ? this.h.groups.cells[g] : 0), 0) }))
      .filter((x) => x.cells > 0)
      .sort((a, b) => b.cells - a.cells);
  }
  /** cells of a node in each set of samples */
  cells(node: number, sets: string[][]): number[] {
    const by = new Map<number, number>();
    for (const g of this.under[node]) by.set(this.h.groups.s[g], (by.get(this.h.groups.s[g]) ?? 0) + this.h.groups.cells[g]);
    return sets.map((gs) => gs.reduce((a, x) => a + (by.get(this.sampleAt.get(x) ?? -1) ?? 0), 0));
  }
}

export interface Plan {
  status: "tested" | "effects" | "few";
  units: Unit[];
  /** units on the test and the reference side with enough cells */
  n: [number, number];
}
/** Whether a cell type can be tested, and on which units. */
export function planTest(g: Groups, node: number, u: Units): Plan {
  const cells = g.cells(node, u.units.map((x) => x.gsms));
  let units = u.units.filter((_, i) => cells[i] >= MIN_CELLS);
  if (u.paired) units = units.filter((x) => units.some((y) => y.side !== x.side && y.pair === x.pair));
  const t = units.filter((x) => x.side === 1).length;
  const r = units.length - t;
  const least = Math.min(t, r);
  return { status: least >= MIN_UNITS && !u.blocked ? "tested" : least >= 2 ? "effects" : "few", units, n: [t, r] };
}

/** The test's input: sums per unit, and the design (pairs, then side). */
export function testInput(h: PbHeader, slab: SlabSample[], plan: Plan, paired: boolean): DeInput & { test: boolean[] } {
  const S = plan.units.length;
  const counts = new Float64Array(h.genes * S);
  const at = new Map(h.samples.map((g, i) => [g, i]));
  const by = new Map(slab.map((x) => [x.s, x]));
  plan.units.forEach((u, s) => {
    for (const g of u.gsms) {
      const x = by.get(at.get(g) ?? -1);
      if (x) for (let i = 0; i < x.gene.length; i++) counts[x.gene[i] * S + s] += x.sum[i];
    }
  });
  const { X, p, k } = design(plan.units, paired);
  return { counts, G: h.genes, S, X, p, k, minGroup: Math.min(...plan.n), test: plan.units.map((u) => u.side === 1) };
}

export function design(units: Unit[], paired: boolean): { X: Float64Array; p: number; k: number } {
  const pairs = paired ? [...new Set(units.map((u) => u.pair))] : [null];
  const p = pairs.length + 1;
  const X = new Float64Array(units.length * p);
  units.forEach((u, s) => {
    X[s * p] = 1;
    if (paired) {
      const d = pairs.indexOf(u.pair);
      if (d > 0) X[s * p + d] = 1;
    }
    X[s * p + p - 1] = u.side;
  });
  return { X, p, k: p - 1 };
}

export const FDR = 0.05;
export interface Effects extends DeResult {
  status: "tested" | "effects";
  n: [number, number];
  hits: number;
  up: number;
}
export function effectsOf(r: DeResult, plan: Plan): Effects {
  let [hits, up] = [0, 0];
  for (let i = 0; i < r.q.length; i++) if (r.q[i] < FDR) (hits++, (up += r.lfc[i] > 0 ? 1 : 0));
  return { ...r, status: plan.status as "tested" | "effects", n: plan.n, hits, up };
}
/** The strongest rows in each direction: by evidence when tested, by size when not. Positions in the result, strongest first. */
export function strongest(e: Effects, n: number): { up: number[]; down: number[] } {
  const score = e.status === "tested" ? (i: number) => Math.abs(e.t[i]) : (i: number) => Math.abs(e.lfc[i]);
  const order = Array.from(e.keep.keys()).sort((a, b) => score(b) - score(a));
  return { up: order.filter((i) => e.lfc[i] > 0).slice(0, n), down: order.filter((i) => e.lfc[i] < 0).slice(0, n) };
}

export interface Value {
  cells: number;
  /** counts per million of the unit's counts in that cell type; null with fewer than MIN_CELLS cells */
  cpm: number | null;
  /** share of cells with at least one count */
  share: number | null;
}
/** One gene in one cell type, for sets of samples. `node` null: every called cell. */
export function geneValues(g: Groups, x: GeneGroups, node: number | null, sets: string[][]): Value[] {
  const { s, cells, counts } = g.h.groups;
  const set = new Map<number, number[]>();
  sets.forEach((gs, i) => gs.forEach((a) => {
    const k = g.sampleAt.get(a);
    if (k !== undefined) set.set(k, [...(set.get(k) ?? []), i]);
  }));
  const at = new Map<number, number>();
  x.group.forEach((k, i) => at.set(k, i));
  const out = sets.map(() => ({ cells: 0, counts: 0, sum: 0, expr: 0 }));
  for (const k of node === null ? s.keys() : g.under[node]) {
    const i = at.get(k);
    for (const o of set.get(s[k]) ?? []) {
      out[o].cells += cells[k];
      out[o].counts += counts[k];
      if (i !== undefined) {
        out[o].sum += x.sum[i];
        out[o].expr += x.expr[i];
      }
    }
  }
  return out.map((o) => (o.cells >= MIN_CELLS && o.counts > 0 ? { cells: o.cells, cpm: (o.sum / o.counts) * 1e6, share: o.expr / o.cells } : { cells: o.cells, cpm: null, share: null }));
}

export const median = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN;
};
export const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Genes that mark the main lineages, offered when a study has no comparison to take genes from. */
const MARKERS: [RegExp, string[]][] = [
  [/lymphocyte/i, ["CD3E", "MS4A1", "NKG7"]],
  [/myeloid/i, ["LYZ", "CD68", "CSF3R"]],
  [/epitheli|keratinocyte|hepatocyte/i, ["EPCAM", "KRT8", "KRT18"]],
  [/endotheli/i, ["PECAM1", "VWF"]],
  [/fibroblast|stromal/i, ["COL1A1", "DCN"]],
  [/mural|muscle|pericyte/i, ["ACTA2", "RGS5"]],
  [/neuron/i, ["SNAP25", "SYT1"]],
  [/glia|astrocyte|oligodendro/i, ["GFAP", "PLP1"]],
  [/erythro/i, ["HBB", "GYPA"]],
  [/megakaryocyte|platelet/i, ["PPBP", "PF4"]],
  [/progenitor|precursor|stem/i, ["CD34", "MKI67"]],
];
export function markersFor(labels: string[], find: (g: string) => number): string[] {
  const out: string[] = [];
  for (const l of labels) for (const g of MARKERS.find(([re]) => re.test(l))?.[1] ?? []) if (find(g) >= 0 && !out.includes(g)) out.push(g);
  return out.slice(0, 14);
}
