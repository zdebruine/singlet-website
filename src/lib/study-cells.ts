/**
 * Which cells each sample of a study holds, for the study page's share bars: cell counts per sample by lineage, from the cells tables'
 * answer for one study. A lineage is the second step of the labeller's path (lymphocyte, fibroblast); finer calls count under it. Pure.
 */
import { Cube, type CubeWire } from "./cube";

export interface CellGroup {
  key: string;
  label: string;
  cells: number;
  /** cells per sample, in the order of `Composition.samples` */
  by: number[];
  kind: "type" | "rest" | "none";
}
export interface Composition {
  samples: string[];
  /** cells per sample */
  totals: number[];
  cells: number;
  /** largest first, then the smaller types together, then the cells without a call */
  groups: CellGroup[];
}

const SHOWN = 7;

export function composition(wire: CubeWire, order: string[], shown = SHOWN): Composition {
  const cube = new Cube(wire);
  const at = new Map(order.map((g, i) => [g, i]));
  const col = (wire.samples.gsm as string[]).map((g) => at.get(g) ?? -1);
  const lineage = (k: number) => {
    let [node, up] = [k, cube.ctParent[k]];
    while (up >= 0 && cube.ctParent[up] >= 0) [node, up] = [up, cube.ctParent[up]];
    return node;
  };
  const noCall = (k: number) => k < 0 || k >= wire.cell_types.length || cube.label("cell_type", k).toLowerCase() === "unknown";
  const by = new Map<string, CellGroup>();
  const totals = order.map(() => 0);
  for (let r = 0; r < cube.n; r++) {
    const i = col[cube.s[r]];
    if (i < 0) continue;
    const k = cube.ct[r];
    const none = noCall(k);
    const l = none ? -1 : lineage(k);
    const key = none ? "none" : String(l);
    let g = by.get(key);
    if (!g) by.set(key, (g = { key, label: none ? "no call" : l === k && cube.ctParent[k] < 0 && cube.ctKids.get(k)?.length ? `${cube.label("cell_type", l)}, no finer call` : cube.label("cell_type", l), cells: 0, by: order.map(() => 0), kind: none ? "none" : "type" }));
    g.by[i] += cube.cells[r];
    g.cells += cube.cells[r];
    totals[i] += cube.cells[r];
  }
  const types = [...by.values()].filter((g) => g.kind === "type").sort((a, b) => b.cells - a.cells || a.label.localeCompare(b.label));
  const cells = totals.reduce((a, b) => a + b, 0);
  const groups = types.length > shown + 1 ? types.slice(0, shown) : types;
  const tail = types.slice(groups.length);
  if (tail.length) groups.push({ key: "rest", label: `${tail.length} smaller types`, cells: tail.reduce((a, g) => a + g.cells, 0), by: order.map((_, i) => tail.reduce((a, g) => a + g.by[i], 0)), kind: "rest" });
  const none = by.get("none");
  if (none) groups.push(none);
  return { samples: order, totals, cells, groups };
}

/** The figure's title: how the largest group holds across the samples. */
export function compositionTitle(c: Composition): string {
  const types = c.groups.filter((g) => g.kind === "type");
  const with_ = c.samples.map((_, i) => i).filter((i) => c.totals[i] > 0);
  if (!types.length || !with_.length) return "No cell type was called";
  const top = with_.map((i) => types.reduce((a, g) => (g.by[i] > a.by[i] ? g : a)));
  const n = top.filter((g) => g === types[0]).length;
  const name = types[0].label;
  if (with_.length === 1) return `The largest group is ${name}`;
  if (n === with_.length) return `The largest group is ${name} in every sample`;
  if (n > with_.length / 2) return `The largest group is ${name} in most samples`;
  return "The largest group changes from sample to sample";
}

/** The counts behind the bars, one row per sample. */
export function compositionCsv(c: Composition, groupOf: (gsm: string) => string | null): string {
  const q = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [["sample", "group", "cells", ...c.groups.map((g) => g.label)], ...c.samples.map((s, i) => [s, groupOf(s) ?? "", c.totals[i], ...c.groups.map((g) => g.by[i])])].map((r) => r.map(q).join(",")).join("\n") + "\n";
}
