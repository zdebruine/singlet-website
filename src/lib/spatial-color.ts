import type { SlideData } from "./spatial-data";

export type ColorBy = "cell_type" | "umis" | "genes" | "mito" | "gene";
export interface SlidePoint {
  x: number;
  y: number;
  color: string;
  /** what the spot shows, for the hover line */
  value: string;
}
/** Categorical colors that read on light and dark pages (Okabe-Ito and neighbors). */
export const TYPE_COLORS = ["#0E8C7E", "#E69F00", "#56B4E9", "#D55E00", "#CC79A7", "#F0E442", "#0072B2", "#999999", "#8DD3C7", "#B15928", "#6A3D9A", "#FB9A99"];
/** A spot with no value for the measure shown (not called as a spot, or the cells table did not line up). */
export const NO_VALUE = "#8a8a8a";

export const MEASURE: Record<Exclude<ColorBy, "cell_type">, { label: string; unit: string; log: boolean }> = {
  umis: { label: "Total UMIs", unit: "UMIs per spot", log: true },
  genes: { label: "Genes detected", unit: "genes per spot", log: true },
  mito: { label: "Mitochondrial reads", unit: "% mitochondrial", log: false },
  gene: { label: "One gene", unit: "counts per spot", log: true },
};

/** Teal ramp (brand teal at the top). */
export function umiColor(t: number): string {
  const a = [214, 238, 234];
  const b = [14, 140, 126];
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

const fmt = (v: number) => (Number.isInteger(v) ? v.toLocaleString() : v.toFixed(1));

/** Colors one point per spot, plus the legend or the range that explains them. `gene`: counts by matrix column, for "gene". */
export function colorSpots(slide: SlideData, colorBy: ColorBy, allSpots: boolean, gene?: { name: string; counts: Float64Array } | null) {
  const spots = slide.spots.filter((s) => allSpots || s.inTissue);
  if (colorBy === "cell_type" && slide.hasCellTypes) {
    const counts = new Map<string, number>();
    for (const s of spots) counts.set(s.cellType ?? "not called", (counts.get(s.cellType ?? "not called") ?? 0) + 1);
    const order = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const named = order.filter((o) => o !== "not called");
    const color = (k: string) => (k === "not called" ? NO_VALUE : TYPE_COLORS[Math.min(named.indexOf(k), TYPE_COLORS.length - 1)]);
    const points: SlidePoint[] = spots.map((s) => ({ x: s.x, y: s.y, color: color(s.cellType ?? "not called"), value: s.cellType ?? "not called" }));
    // past the last color every type shares it: the legend says so instead of listing them
    const legend = order.slice(0, TYPE_COLORS.length - 1).map((k) => ({ label: k, color: color(k), n: counts.get(k)! }));
    const rest = order.length - legend.length;
    if (rest > 0) legend.push({ label: `${rest} more ${rest === 1 ? "type" : "types"}`, color: TYPE_COLORS[TYPE_COLORS.length - 1], n: 0 });
    return { points, legend, range: null as null | [number, number], unit: null as string | null };
  }
  const by: Exclude<ColorBy, "cell_type"> = colorBy === "cell_type" ? "umis" : colorBy;
  const val = (s: SlideData["spots"][number]): number | null =>
    by === "umis" ? s.umis : by === "genes" ? s.genes : by === "mito" ? s.mito : gene && s.col !== null ? gene.counts[s.col] : null;
  const vals = spots.map(val);
  const have = vals.filter((v): v is number => v !== null && Number.isFinite(v));
  const lo = have.length ? Math.min(...have) : 0;
  const hi = have.length ? Math.max(...have) : 1;
  const m = MEASURE[by];
  const tf = (v: number) => (m.log ? Math.log10(1 + v) : v);
  const a = tf(lo), b = tf(hi);
  const points: SlidePoint[] = spots.map((s, i) => {
    const v = vals[i];
    if (v === null || !Number.isFinite(v)) return { x: s.x, y: s.y, color: NO_VALUE, value: "no value" };
    return { x: s.x, y: s.y, color: umiColor(b > a ? (tf(v) - a) / (b - a) : 1), value: `${fmt(v)} ${by === "gene" && gene ? `${gene.name} counts` : m.unit}` };
  });
  // high values drawn last, on top
  const order = points.map((_, i) => i).sort((i, j) => (vals[i] ?? -1) - (vals[j] ?? -1));
  return { points: order.map((i) => points[i]), legend: [], range: [lo, hi] as [number, number], unit: by === "gene" && gene ? `${gene.name} counts per spot` : m.unit };
}
