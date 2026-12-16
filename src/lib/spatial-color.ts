import type { SlideData } from "./spatial-data";

export type ColorBy = "cell_type" | "umis";
export interface SlidePoint {
  x: number;
  y: number;
  color: string;
}
/** Categorical colors that read on light and dark pages (Okabe-Ito and neighbors). */
export const TYPE_COLORS = ["#0E8C7E", "#E69F00", "#56B4E9", "#D55E00", "#CC79A7", "#F0E442", "#0072B2", "#999999", "#8DD3C7", "#B15928", "#6A3D9A", "#FB9A99"];

/** Teal ramp for UMIs on a log scale (brand teal at the top). */
export function umiColor(t: number): string {
  const a = [214, 238, 234];
  const b = [14, 140, 126];
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** Colors one point per spot, plus the legend that explains them. */
export function colorSpots(slide: SlideData, colorBy: ColorBy, allSpots: boolean) {
  const spots = slide.spots.filter((s) => allSpots || s.inTissue);
  if (colorBy === "cell_type" && slide.hasCellTypes) {
    const counts = new Map<string, number>();
    for (const s of spots) counts.set(s.cellType ?? "not called", (counts.get(s.cellType ?? "not called") ?? 0) + 1);
    const order = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const color = (k: string) => (k === "not called" ? "#8a8a8a" : TYPE_COLORS[Math.min(order.filter((o) => o !== "not called").indexOf(k), TYPE_COLORS.length - 1)]);
    const points: SlidePoint[] = spots.map((s) => ({ x: s.x, y: s.y, color: color(s.cellType ?? "not called") }));
    return { points, legend: order.slice(0, 12).map((k) => ({ label: k, color: color(k), n: counts.get(k)! })), range: null as null | [number, number] };
  }
  const max = Math.max(1, ...spots.map((s) => s.umis));
  const lo = Math.log10(1 + Math.min(...spots.map((s) => s.umis), max));
  const hi = Math.log10(1 + max);
  const points = spots.map((s) => ({ x: s.x, y: s.y, color: umiColor(hi > lo ? (Math.log10(1 + s.umis) - lo) / (hi - lo) : 1) }));
  return { points, legend: [], range: [Math.min(...spots.map((s) => s.umis)), max] as [number, number] };
}

