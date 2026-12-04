/**
 * Interim plot renderer for the workspace: a plot spec and its table become a scene of primitives (points, lines, rects, text),
 * drawn as SVG on the page and as vector PDF in documents. It reads the same declarative specs the plot system's renderer reads;
 * src/lib/workspace/plot-adapter.ts picks that renderer once its package is available and falls back to this one.
 */
import type { Artifact, PlotSpec } from "./types";

export type Ink = "fg" | "muted" | "grid" | "up" | "down" | "dim" | `cat${number}`;

export type Item =
  | { k: "dot"; x: number; y: number; r: number; ink: Ink; alpha?: number }
  | { k: "line"; x1: number; y1: number; x2: number; y2: number; ink: Ink; w?: number; dash?: boolean }
  | { k: "rect"; x: number; y: number; w: number; h: number; ink: Ink }
  | { k: "text"; x: number; y: number; s: string; size: number; ink: Ink; anchor?: "start" | "middle" | "end"; rotate?: boolean; bold?: boolean };

export interface Scene {
  width: number;
  height: number;
  items: Item[];
  title: string;
}

export interface Palette {
  fg: string;
  muted: string;
  grid: string;
  up: string;
  down: string;
  dim: string;
  cats: string[];
}

export const PRINT_PALETTE: Palette = {
  fg: "#1a1f24",
  muted: "#5b6670",
  grid: "#d9dee3",
  up: "#0E8C7E",
  down: "#B4532A",
  dim: "#b8c0c7",
  cats: ["#0E8C7E", "#3B6FB6", "#B4532A", "#7A5AA6", "#C49A1E", "#2E8B57", "#C2457A", "#4F7C8A", "#8C6D46", "#6B8E23", "#9A4C4C", "#5A6FA0"],
};

const fmt = (v: number) => (Math.abs(v) >= 100 || Number.isInteger(v) ? String(Math.round(v)) : v.toFixed(Math.abs(v) < 1 ? 2 : 1));

function ticks(lo: number, hi: number, n = 5): number[] {
  const span = hi - lo || 1;
  const step0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => span / s <= n + 1) ?? mag * 10;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

function axes(items: Item[], box: { x: number; y: number; w: number; h: number }, sx: (v: number) => number, sy: (v: number) => number, xr: [number, number], yr: [number, number], xt: string, yt: string) {
  for (const v of ticks(xr[0], xr[1])) {
    items.push({ k: "line", x1: sx(v), y1: box.y, x2: sx(v), y2: box.y + box.h, ink: "grid", w: 0.5 });
    items.push({ k: "text", x: sx(v), y: box.y + box.h + 14, s: fmt(v), size: 10, ink: "muted", anchor: "middle" });
  }
  for (const v of ticks(yr[0], yr[1])) {
    items.push({ k: "line", x1: box.x, y1: sy(v), x2: box.x + box.w, y2: sy(v), ink: "grid", w: 0.5 });
    items.push({ k: "text", x: box.x - 6, y: sy(v) + 3.5, s: fmt(v), size: 10, ink: "muted", anchor: "end" });
  }
  items.push({ k: "line", x1: box.x, y1: box.y + box.h, x2: box.x + box.w, y2: box.y + box.h, ink: "muted", w: 0.8 });
  items.push({ k: "line", x1: box.x, y1: box.y, x2: box.x, y2: box.y + box.h, ink: "muted", w: 0.8 });
  items.push({ k: "text", x: box.x + box.w / 2, y: box.y + box.h + 32, s: xt, size: 11, ink: "fg", anchor: "middle" });
  items.push({ k: "text", x: box.x - 38, y: box.y + box.h / 2, s: yt, size: 11, ink: "fg", anchor: "middle", rotate: true });
}

export function volcanoScene(spec: PlotSpec, table: Artifact, width = 640, height = 440): Scene {
  const padjMax = Number(spec.params.padj_max ?? 0.05);
  const lfcMin = Number(spec.params.lfc_min ?? 1);
  const labelTop = Number(spec.params.label_top ?? 12);
  const xf = spec.encoding.x?.field ?? "log2fc";
  const yf = spec.encoding.y?.field ?? "padj";
  const pts = table.rows.map((r) => ({ x: Number(r[xf]), p: Math.max(Number(r[yf]), 1e-300), gene: String(r.gene ?? "") })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.p));
  const ys = pts.map((p) => -Math.log10(p.p));
  const xmax = Math.max(1, ...pts.map((p) => Math.abs(p.x))) * 1.05;
  const ymax = Math.max(1, ...ys) * 1.08;
  const box = { x: 62, y: 30, w: width - 82, h: height - 82 };
  const sx = (v: number) => box.x + ((v + xmax) / (2 * xmax)) * box.w;
  const sy = (v: number) => box.y + box.h - (v / ymax) * box.h;
  const items: Item[] = [];
  axes(items, box, sx, sy, [-xmax, xmax], [0, ymax], spec.encoding.x?.title ?? "log2 fold change", spec.encoding.y?.title ?? "−log10 adjusted p");
  const yCut = -Math.log10(padjMax);
  if (yCut < ymax) items.push({ k: "line", x1: box.x, y1: sy(yCut), x2: box.x + box.w, y2: sy(yCut), ink: "muted", w: 0.7, dash: true });
  for (const v of [-lfcMin, lfcMin]) if (Math.abs(v) < xmax) items.push({ k: "line", x1: sx(v), y1: box.y, x2: sx(v), y2: box.y + box.h, ink: "muted", w: 0.7, dash: true });
  // dim points first so the called genes sit on top
  const order = pts.map((_, i) => i).sort((a, b) => ys[a] - ys[b]);
  const called = (i: number) => pts[i].p < padjMax && Math.abs(pts[i].x) > lfcMin;
  for (const i of order) if (!called(i)) items.push({ k: "dot", x: sx(pts[i].x), y: sy(ys[i]), r: 1.6, ink: "dim", alpha: 0.6 });
  for (const i of order) if (called(i)) items.push({ k: "dot", x: sx(pts[i].x), y: sy(ys[i]), r: 2.2, ink: pts[i].x > 0 ? "up" : "down", alpha: 0.9 });
  const lab = pts.map((_, i) => i).filter(called).sort((a, b) => pts[a].p - pts[b].p).slice(0, labelTop);
  const placed: { x: number; y: number }[] = [];
  for (const i of lab) {
    const x = sx(pts[i].x);
    let y = sy(ys[i]) - 5;
    while (placed.some((q) => Math.abs(q.x - x) < 40 && Math.abs(q.y - y) < 10)) y -= 10;
    placed.push({ x, y });
    items.push({ k: "text", x: x + (pts[i].x > 0 ? 3 : -3), y, s: pts[i].gene, size: 9.5, ink: "fg", anchor: pts[i].x > 0 ? "start" : "end" });
  }
  const a = spec.labels?.a ?? "A";
  const b = spec.labels?.b ?? "B";
  items.push({ k: "text", x: box.x + box.w, y: box.y - 10, s: `higher in ${a} →`, size: 10, ink: "up", anchor: "end" });
  items.push({ k: "text", x: box.x, y: box.y - 10, s: `← higher in ${b}`, size: 10, ink: "down", anchor: "start" });
  return { width, height, items, title: spec.title };
}

export function stackedBarScene(spec: PlotSpec, table: Artifact, width = 640): Scene {
  const groups = [...new Set(table.rows.map((r) => String(r.group)))];
  const values = [...new Set(table.rows.map((r) => String(r.value)))];
  const legendRows = Math.ceil(values.length / 3);
  const barH = 26;
  const box = { x: 130, y: 16, w: width - 150, h: groups.length * (barH + 12) };
  const height = box.y + box.h + 40 + legendRows * 16 + 10;
  const items: Item[] = [];
  const sx = (v: number) => box.x + v * box.w;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    items.push({ k: "line", x1: sx(v), y1: box.y, x2: sx(v), y2: box.y + box.h, ink: "grid", w: 0.5 });
    items.push({ k: "text", x: sx(v), y: box.y + box.h + 13, s: `${Math.round(v * 100)}%`, size: 10, ink: "muted", anchor: "middle" });
  }
  groups.forEach((g, gi) => {
    const y = box.y + gi * (barH + 12);
    items.push({ k: "text", x: box.x - 8, y: y + barH / 2 + 4, s: g.length > 20 ? `${g.slice(0, 19)}…` : g, size: 11, ink: "fg", anchor: "end" });
    let acc = 0;
    values.forEach((v, vi) => {
      const r = table.rows.find((x) => String(x.group) === g && String(x.value) === v);
      const s = r ? Number(r.share) : 0;
      if (s > 0) items.push({ k: "rect", x: sx(acc), y, w: s * box.w, h: barH, ink: `cat${vi % 12}` });
      acc += s;
    });
  });
  values.forEach((v, vi) => {
    const col = vi % 3;
    const row = Math.floor(vi / 3);
    const x = box.x + col * (box.w / 3);
    const y = box.y + box.h + 32 + row * 16;
    items.push({ k: "rect", x, y: y - 8, w: 9, h: 9, ink: `cat${vi % 12}` });
    items.push({ k: "text", x: x + 13, y, s: v.length > 28 ? `${v.slice(0, 27)}…` : v, size: 9.5, ink: "fg" });
  });
  return { width, height, items, title: spec.title };
}

export function dotScene(spec: PlotSpec, table: Artifact, width = 640): Scene {
  const rows = table.rows.slice(0, 30);
  const xf = spec.encoding.x?.field ?? "frac_expressing";
  const sf = spec.encoding.size?.field ?? "mean";
  const box = { x: 110, y: 16, w: width - 140, h: rows.length * 16 };
  const height = box.y + box.h + 50;
  const items: Item[] = [];
  const smax = Math.max(1e-9, ...rows.map((r) => Number(r[sf]) || 0));
  const sx = (v: number) => box.x + v * box.w;
  axes(items, box, sx, () => 0, [0, 1], [0, 0], spec.encoding.x?.title ?? xf, "");
  items.splice(0, items.length, ...items.filter((it) => !(it.k === "text" && it.rotate)));
  rows.forEach((r, i) => {
    const y = box.y + i * 16 + 8;
    items.push({ k: "text", x: box.x - 8, y: y + 3.5, s: String(r.gene), size: 10, ink: "fg", anchor: "end" });
    items.push({ k: "dot", x: sx(Number(r[xf]) || 0), y, r: 2 + 5 * Math.sqrt((Number(r[sf]) || 0) / smax), ink: "up", alpha: 0.85 });
  });
  return { width, height, items, title: spec.title };
}

export function layoutPlot(spec: PlotSpec, artifacts: Artifact[], width?: number): Scene {
  const table = artifacts.find((a) => a.name === spec.data) ?? artifacts[0];
  if (!table) return { width: width ?? 640, height: 80, items: [{ k: "text", x: 10, y: 40, s: "No table to plot.", size: 12, ink: "muted" }], title: spec.title };
  if (spec.template === "volcano") return volcanoScene(spec, table, width);
  if (spec.template === "stacked_bar") return stackedBarScene(spec, table, width);
  return dotScene(spec, table, width);
}

// ── SVG ─────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function inkColor(ink: Ink, p: Palette): string {
  if (ink.startsWith("cat")) return p.cats[Number(ink.slice(3)) % p.cats.length];
  return p[ink as Exclude<Ink, `cat${number}`>];
}

export function sceneToSvg(scene: Scene, p: Palette, fontFamily = "IBM Plex Sans, Helvetica, Arial, sans-serif"): string {
  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${scene.width} ${scene.height}" width="${scene.width}" height="${scene.height}" font-family="${esc(fontFamily)}" role="img" aria-label="${esc(scene.title)}">`];
  for (const it of scene.items) {
    if (it.k === "dot") parts.push(`<circle cx="${it.x.toFixed(1)}" cy="${it.y.toFixed(1)}" r="${it.r}" fill="${inkColor(it.ink, p)}"${it.alpha !== undefined ? ` fill-opacity="${it.alpha}"` : ""}/>`);
    else if (it.k === "line") parts.push(`<line x1="${it.x1.toFixed(1)}" y1="${it.y1.toFixed(1)}" x2="${it.x2.toFixed(1)}" y2="${it.y2.toFixed(1)}" stroke="${inkColor(it.ink, p)}" stroke-width="${it.w ?? 1}"${it.dash ? ' stroke-dasharray="4 3"' : ""}/>`);
    else if (it.k === "rect") parts.push(`<rect x="${it.x.toFixed(1)}" y="${it.y.toFixed(1)}" width="${Math.max(0, it.w).toFixed(1)}" height="${it.h.toFixed(1)}" fill="${inkColor(it.ink, p)}"/>`);
    else
      parts.push(
        `<text x="${it.x.toFixed(1)}" y="${it.y.toFixed(1)}" font-size="${it.size}" fill="${inkColor(it.ink, p)}" text-anchor="${it.anchor ?? "start"}"${it.bold ? ' font-weight="600"' : ""}${it.rotate ? ` transform="rotate(-90 ${it.x.toFixed(1)} ${it.y.toFixed(1)})"` : ""}>${esc(it.s)}</text>`
      );
  }
  parts.push("</svg>");
  return parts.join("");
}
