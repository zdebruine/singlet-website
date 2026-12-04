/**
 * The scene: what a template returns. Plain primitives in pixel space, plus an optional points layer for large point sets.
 * One scene feeds three back ends (interactive SVG+WebGL, SVG export, PDF export), which is what keeps them identical.
 */
import type { PlotTheme } from "./theme";
import { SPACE, TYPE } from "./theme";
import type { Band, Scale } from "./scales";
import { textWidth, truncate, wrap, type Box } from "./text";
import { LIMITS } from "./limits";

export type Anchor = "start" | "middle" | "end";
export type Prim =
  | { t: "rect"; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; sw?: number; rx?: number; op?: number; hit?: number }
  | { t: "line"; x1: number; y1: number; x2: number; y2: number; stroke: string; sw?: number; dash?: number[]; op?: number }
  | { t: "path"; d: string; fill?: string; stroke?: string; sw?: number; op?: number; hit?: number; dash?: number[] }
  | { t: "circle"; cx: number; cy: number; r: number; fill?: string; stroke?: string; sw?: number; op?: number; hit?: number }
  | { t: "text"; x: number; y: number; text: string; size: number; fill: string; anchor?: Anchor; weight?: number; rotate?: number; baseline?: "middle" | "hanging" | "alphabetic"; halo?: string; mono?: boolean }
  /** Raster: either a ready URL or raw RGBA pixels the back end encodes (heatmaps past the SVG mark budget). */
  | { t: "image"; x: number; y: number; w: number; h: number; href?: string; pixels?: { w: number; h: number; data: Uint8ClampedArray<ArrayBuffer> }; hit?: number }
  | { t: "group"; clip?: Box; dx?: number; dy?: number; children: Prim[] }
  /** A points layer placed in the scene (exports draw it as vector circles or as a raster, by count). */
  | { t: "points"; layer: PointsLayer; xd: [number, number]; yd: [number, number]; plot: Box };

export interface Hit { title?: string; rows: [string, string][]; key?: string; id?: string; row?: number }

export interface PointsLayer {
  n: number;
  /** data coordinates, in draw order */
  x: Float32Array;
  y: Float32Array;
  /** RGBA per point (alpha 0 = hidden), in draw order */
  rgba: Uint8Array;
  r: number;
  /** draw position -> table row */
  rows: Uint32Array;
  selectable: boolean;
}

export interface LegendItem { field: string; level: string; color: string; count?: number; hidden?: boolean; folded?: boolean }
export interface Frame {
  width: number;
  height: number;
  theme: PlotTheme;
  prims: Prim[];
  hits: Hit[];
  plot: Box;
  points?: PointsLayer;
  /** Prims [0, underCount) draw beneath the points layer; the rest above it. Defaults to all beneath. */
  underCount?: number;
  xScale?: Scale;
  yScale?: Scale;
  zoomable?: boolean;
  legend?: { field: string; items: LegendItem[]; box: Box };
  /** Tooltip for a point by table row. */
  pointTip?: (row: number) => Hit;
  /** Entities a search box can find: name -> table rows (or a level). */
  searchable?: string[];
  alt: string;
  notes: string[]; // render decisions worth telling the user ("12 levels folded into Other", "points rasterized")
}

export class SceneBuilder {
  prims: Prim[] = [];
  hits: Hit[] = [];
  constructor(public theme: PlotTheme) {}
  add(p: Prim) { this.prims.push(p); return p; }
  hit(h: Hit): number { this.hits.push(h); return this.hits.length - 1; }
  text(x: number, y: number, text: string, o: Partial<Extract<Prim, { t: "text" }>> = {}) {
    return this.add({ t: "text", x, y, text, size: o.size ?? TYPE.tick, fill: o.fill ?? this.theme.muted, ...o });
  }
}

/** Header: title (wrapped to two lines) and subtitle. Returns the y where the panel body starts. */
export function header(sb: SceneBuilder, width: number, title?: string, subtitle?: string): number {
  let y = SPACE.pad;
  if (title) {
    for (const line of wrap(title, TYPE.title, width - SPACE.pad * 2, 2)) { y += TYPE.title * 1.25; sb.text(SPACE.pad, y - 3, line, { size: TYPE.title, fill: sb.theme.ink, weight: 600 }); }
  }
  if (subtitle) { y += TYPE.subtitle * 1.3; sb.text(SPACE.pad, y - 3, truncate(subtitle, TYPE.subtitle, width - SPACE.pad * 2), { size: TYPE.subtitle, fill: sb.theme.muted }); }
  return y + (title || subtitle ? SPACE.titleGap : 0);
}

export interface PanelLayout { plot: Box; legend?: Box; legendSide: "right" | "bottom" | "none" }

/**
 * One margin rule for every template: the left margin fits the widest y tick label plus the axis title, the bottom fits x ticks and
 * their title, and the legend sits right when the panel is wide (≥ 460 px) and below otherwise.
 */
export function layout(o: { width: number; height: number; top: number; yTickW: number; yTitle?: boolean; xTickH?: number; xTitle?: boolean; legendW?: number; legendH?: number; rightPad?: number }): PanelLayout {
  const left = SPACE.pad + (o.yTitle ? TYPE.label * 1.4 : 0) + o.yTickW + SPACE.tickLen + SPACE.tickPad;
  const bottom = SPACE.pad + (o.xTitle ? TYPE.label * 1.5 : 0) + (o.xTickH ?? TYPE.tick * 1.2) + SPACE.tickLen + SPACE.tickPad;
  let right = SPACE.pad + (o.rightPad ?? 6);
  let legend: Box | undefined, side: PanelLayout["legendSide"] = "none";
  let bot = bottom;
  if (o.legendW) {
    if (o.width >= 460) { side = "right"; right += o.legendW + SPACE.legendGap; legend = { x: o.width - SPACE.pad - o.legendW, y: o.top, w: o.legendW, h: o.height - o.top - SPACE.pad }; }
    else { side = "bottom"; const lh = o.legendH ?? 40; bot += lh + SPACE.legendGap; legend = { x: left, y: o.height - SPACE.pad - lh, w: o.width - left - SPACE.pad, h: lh }; }
  }
  const plot = { x: left, y: o.top + 2, w: Math.max(40, o.width - left - right), h: Math.max(40, o.height - o.top - 2 - bot) };
  return { plot, legend, legendSide: side };
}

export const tickLabelWidth = (labels: string[], size: number = TYPE.tick) => Math.max(0, ...labels.map((l) => textWidth(l, size)));

export function gridY(sb: SceneBuilder, s: Scale, plot: Box, ticks = s.ticks(5)) {
  for (const t of ticks) { const y = s(t); if (y < plot.y - 0.5 || y > plot.y + plot.h + 0.5) continue; sb.add({ t: "line", x1: plot.x, y1: y, x2: plot.x + plot.w, y2: y, stroke: sb.theme.grid, sw: 1 }); }
}
export function gridX(sb: SceneBuilder, s: Scale, plot: Box, ticks = s.ticks(5)) {
  for (const t of ticks) { const x = s(t); if (x < plot.x - 0.5 || x > plot.x + plot.w + 0.5) continue; sb.add({ t: "line", x1: x, y1: plot.y, x2: x, y2: plot.y + plot.h, stroke: sb.theme.grid, sw: 1 }); }
}

export function axisBottom(sb: SceneBuilder, s: Scale, plot: Box, title?: string, ticks = s.ticks(Math.max(2, Math.floor(plot.w / 80)))) {
  const th = sb.theme, y0 = plot.y + plot.h;
  sb.add({ t: "line", x1: plot.x, y1: y0, x2: plot.x + plot.w, y2: y0, stroke: th.axis, sw: 1 });
  for (const t of ticks) {
    const x = s(t); if (x < plot.x - 0.5 || x > plot.x + plot.w + 0.5) continue;
    sb.add({ t: "line", x1: x, y1: y0, x2: x, y2: y0 + SPACE.tickLen, stroke: th.axis, sw: 1 });
    sb.text(x, y0 + SPACE.tickLen + SPACE.tickPad + TYPE.tick * 0.85, s.format(t), { anchor: "middle" });
  }
  if (title) sb.text(plot.x + plot.w / 2, y0 + SPACE.tickLen + SPACE.tickPad + TYPE.tick * 1.2 + TYPE.label * 1.25, title, { size: TYPE.label, fill: th.ink2, anchor: "middle" });
}
export function axisLeft(sb: SceneBuilder, s: Scale, plot: Box, title?: string, ticks = s.ticks(Math.max(2, Math.floor(plot.h / 50)))) {
  const th = sb.theme;
  sb.add({ t: "line", x1: plot.x, y1: plot.y, x2: plot.x, y2: plot.y + plot.h, stroke: th.axis, sw: 1 });
  let maxW = 0;
  for (const t of ticks) {
    const y = s(t); if (y < plot.y - 0.5 || y > plot.y + plot.h + 0.5) continue;
    const lbl = s.format(t); maxW = Math.max(maxW, textWidth(lbl, TYPE.tick));
    sb.add({ t: "line", x1: plot.x - SPACE.tickLen, y1: y, x2: plot.x, y2: y, stroke: th.axis, sw: 1 });
    sb.text(plot.x - SPACE.tickLen - SPACE.tickPad, y + TYPE.tick * 0.35, lbl, { anchor: "end" });
  }
  if (title) sb.text(plot.x - SPACE.tickLen - SPACE.tickPad - maxW - TYPE.label * 0.6, plot.y + plot.h / 2, title, { size: TYPE.label, fill: th.ink2, anchor: "middle", rotate: -90 });
}

/** Categorical axis along the bottom: labels rotate 40° when they would collide, and thin out when even that is too tight. */
export function bandAxisBottom(sb: SceneBuilder, b: Band, plot: Box, labels: string[], title?: string, maxLabelW = 110) {
  const th = sb.theme, y0 = plot.y + plot.h;
  const widest = tickLabelWidth(labels);
  const rotate = widest + 4 > b.step;
  const stride = rotate ? Math.max(1, Math.ceil((TYPE.tick * 1.25) / b.step)) : 1;
  labels.forEach((l, i) => {
    if (i % stride) return;
    const x = b(b.domain[i]) + b.bandwidth / 2;
    if (rotate) sb.text(x + 2, y0 + SPACE.tickPad + 2, truncate(l, TYPE.tick, maxLabelW), { anchor: "end", rotate: -40, baseline: "hanging" });
    else sb.text(x, y0 + SPACE.tickPad + TYPE.tick, l, { anchor: "middle" });
  });
  if (title) sb.text(plot.x + plot.w / 2, y0 + (rotate ? Math.min(maxLabelW, widest) * 0.66 + 14 : TYPE.tick * 1.3 + 4) + TYPE.label, title, { size: TYPE.label, fill: th.ink2, anchor: "middle" });
}
export const bandAxisBottomHeight = (labels: string[], step: number, maxLabelW = 110) => { const w = tickLabelWidth(labels); return w + 4 > step ? Math.min(maxLabelW, w) * 0.66 + 8 : TYPE.tick * 1.3; };

export function bandAxisLeft(sb: SceneBuilder, b: Band, plot: Box, labels: string[], maxLabelW = 150, italic = false) {
  const stride = Math.max(1, Math.ceil((TYPE.tick * 1.15) / b.step));
  labels.forEach((l, i) => {
    if (i % stride) return;
    sb.text(plot.x - SPACE.tickPad - 2, b(b.domain[i]) + b.bandwidth / 2 + TYPE.tick * 0.35, truncate(l, TYPE.tick, maxLabelW), { anchor: "end", fill: sb.theme.ink2, mono: italic });
  });
}

/** Categorical legend; long lists end in "+N more" and Other. Rows are hit targets so the view can toggle levels. */
export function categoricalLegend(sb: SceneBuilder, box: Box, title: string, items: LegendItem[], side: "right" | "bottom" | "none") {
  const th = sb.theme;
  let shown = items.filter((i) => !i.folded);
  const folded = items.filter((i) => i.folded);
  const more = shown.length > LIMITS.legendRows ? shown.length - LIMITS.legendRows : 0;
  shown = shown.slice(0, LIMITS.legendRows);
  const rows: LegendItem[] = [...shown];
  if (folded.length) rows.push({ field: items[0]?.field ?? "", level: `Other (${folded.length})`, color: th.other, folded: true, count: folded.reduce((s, i) => s + (i.count ?? 0), 0) });
  let x = box.x, y = box.y + TYPE.small;
  sb.text(x, y, truncate(title, TYPE.small, box.w), { size: TYPE.small, fill: th.muted, weight: 600 });
  y += SPACE.legendRow * 0.9;
  const maxTextW = side === "right" ? box.w - SPACE.legendSwatch - 6 : 120;
  for (const it of rows) {
    const label = truncate(it.level, TYPE.small + 1, maxTextW);
    const w = SPACE.legendSwatch + 6 + textWidth(label, TYPE.small + 1) + 14;
    if (side === "bottom" && x + w > box.x + box.w) { x = box.x; y += SPACE.legendRow; }
    if (y > box.y + box.h) break;
    const hid = it.hidden;
    const h = sb.hit({ title: it.level, rows: it.count !== undefined ? [["rows", it.count.toLocaleString()]] : [], key: `legend:${it.field}:${it.level}` });
    sb.add({ t: "rect", x: x - 2, y: y - SPACE.legendSwatch - 2, w: side === "right" ? box.w : w, h: SPACE.legendRow - 1, fill: th.bg, op: 0, hit: h });
    sb.add({ t: "rect", x, y: y - SPACE.legendSwatch + 1, w: SPACE.legendSwatch, h: SPACE.legendSwatch, rx: 2, fill: hid ? th.bg : it.color, stroke: hid ? th.axis : undefined, sw: 1 });
    sb.text(x + SPACE.legendSwatch + 5, y, label, { size: TYPE.small + 1, fill: hid ? th.muted : th.ink2 });
    if (side === "right") y += SPACE.legendRow; else x += w;
  }
  if (more) sb.text(box.x, (side === "right" ? y : y + SPACE.legendRow) - 2, `+${more} more (search to find)`, { size: TYPE.small, fill: th.muted });
}
export const legendWidth = (title: string, levels: string[]) => Math.min(170, Math.max(textWidth(title, TYPE.small) + 4, SPACE.legendSwatch + 8 + tickLabelWidth(levels.slice(0, LIMITS.legendRows), TYPE.small + 1)));

/** Continuous legend: a ramp bar with min / max (and midpoint for diverging) labels. */
export function rampLegend(sb: SceneBuilder, box: Box, title: string, stops: string[], domain: [number, number], fmt: (v: number) => string, mid?: number) {
  const th = sb.theme;
  const w = Math.min(box.w, 140), bh = 8;
  sb.text(box.x, box.y + TYPE.small, truncate(title, TYPE.small, Math.max(box.w, 140)), { size: TYPE.small, fill: th.muted, weight: 600 });
  const y = box.y + TYPE.small + 6;
  const n = 24;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const k = Math.min(stops.length - 2, Math.floor(t * (stops.length - 1)));
    sb.add({ t: "rect", x: box.x + (i * w) / n, y, w: w / n + 0.6, h: bh, fill: mixHex(stops[k], stops[k + 1], t * (stops.length - 1) - k) });
  }
  sb.text(box.x, y + bh + TYPE.small + 2, fmt(domain[0]), { size: TYPE.small });
  sb.text(box.x + w, y + bh + TYPE.small + 2, fmt(domain[1]), { size: TYPE.small, anchor: "end" });
  if (mid !== undefined) sb.text(box.x + w / 2, y + bh + TYPE.small + 2, fmt(mid), { size: TYPE.small, anchor: "middle" });
}
export const RAMP_LEGEND_H = TYPE.small * 2 + 22;

export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => [(s >> 16) & 255, (s >> 8) & 255, s & 255];
  const ca = ch(pa), cb = ch(pb);
  return "#" + ca.map((v, i) => Math.round(v + (cb[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

export function emptyFrame(theme: PlotTheme, width: number, height: number, message: string): Frame {
  const sb = new SceneBuilder(theme);
  sb.add({ t: "rect", x: 0, y: 0, w: width, h: height, fill: theme.bg });
  sb.text(width / 2, height / 2, message, { anchor: "middle", size: TYPE.label, fill: theme.muted });
  return { width, height, theme, prims: sb.prims, hits: [], plot: { x: 0, y: 0, w: width, h: height }, alt: message, notes: [message] };
}

/** Compact number for tooltips. */
export const fmt = (v: number | string): string => typeof v === "string" ? v : !isFinite(v) ? "–" : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : Math.abs(v) >= 1 ? (+v.toFixed(2)).toString() : Math.abs(v) >= 0.001 || v === 0 ? (+v.toFixed(3)).toString() : v.toExponential(1);
