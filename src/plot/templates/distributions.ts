/**
 * violin (with box) and composition (stacked bars of group fractions).
 * Violin: one row of violins per facet value (e.g. gene), groups along x sharing the session colors; Silverman bandwidth, width
 * scaled within each facet; box = quartiles, whiskers = 1.5 IQR, median tick.
 * Composition: one bar per sample, segments = groups in fixed legend order with a 2 px surface gap, hover shows count and fraction.
 */
import { cat, num } from "../table";
import { TYPE } from "../theme";
import { band, linear, niceDomain } from "../scales";
import { type Frame, header, layout, axisLeft, gridY, bandAxisBottom, bandAxisBottomHeight, categoricalLegend, legendWidth, fmt, tickLabelWidth, type LegendItem } from "../scene";
import { categoricalScale } from "../colors";
import { truncate } from "../text";
import { LIMITS } from "../limits";
import { type Ctx, enc, req, opt, rowMask, newScene, title, emphasis } from "./common";

function quantile(sorted: ArrayLike<number>, q: number) { if (!sorted.length) return NaN; const p = (sorted.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo); }

export function violin(ctx: Ctx): Frame {
  const { table: t, theme: th, width, height, spec } = ctx;
  const xr = req(ctx, "x", "group"), yr = req(ctx, "y", "expr"), fr = enc(ctx, "facet", t.columns.gene ? "gene" : undefined);
  const mask = rowMask(ctx);
  const gc = cat(t, xr.field), v = num(t, yr.field), fc = fr ? cat(t, fr.field) : null;
  const groupsAll: string[] = []; { const s = new Set<string>(); for (let i = 0; i < t.n; i++) if (mask[i]) { const l = gc.levels[gc.codes[i]]; if (!s.has(l)) { s.add(l); groupsAll.push(l); } } }
  const groups = groupsAll.slice(0, LIMITS.axisGroups);
  let facets = [""];
  if (fc) {
    const seen = new Uint8Array(fc.levels.length); facets = [];
    for (let i = 0; i < t.n; i++) if (mask[i] && !seen[fc.codes[i]]) { seen[fc.codes[i]] = 1; facets.push(fc.levels[fc.codes[i]]); }
    facets = facets.slice(0, LIMITS.facets);
  }
  const colorKey = opt(ctx, "colorKey", xr.field);
  const { colors } = categoricalScale(th, colorKey, groupsAll);
  const colorOf = new Map(groupsAll.map((g, i) => [g, colors[i]]));
  // values per (facet, group)
  const vals = new Map<string, number[]>();
  {
    const nG = gc.levels.length, buckets: number[][] = [];
    for (let i = 0; i < t.n; i++) { if (!mask[i]) continue; const k = (fc ? fc.codes[i] : 0) * nG + gc.codes[i]; (buckets[k] ??= []).push(v[i]); }
    buckets.forEach((a, k) => vals.set(`${fc ? fc.levels[Math.floor(k / nG)] : ""}\u0000${gc.levels[k % nG]}`, a));
  }
  const sb = newScene(ctx);
  const top = header(sb, width, spec.title, spec.subtitle);
  const facetLabW = fc ? Math.min(90, tickLabelWidth(facets, TYPE.label)) + 8 : 0;
  const L = layout({ width, height, top, yTickW: 22 + facetLabW, yTitle: !fc, xTickH: bandAxisBottomHeight(groups, (width - 120) / groups.length, 100) });
  const plot = L.plot;
  const xb = band(groups, [plot.x, plot.x + plot.w], 0.18, 0.06);
  const fh = plot.h / facets.length;
  const emph = emphasis(ctx);
  const hlGroups = new Set<string>(); if (emph) for (let i = 0; i < t.n; i++) if (emph[i]) hlGroups.add(gc.levels[gc.codes[i]]);
  facets.forEach((f, fi) => {
    const y0 = plot.y + fi * fh, inner = { x: plot.x, y: y0 + 6, w: plot.w, h: fh - 12 };
    let lo = Infinity, hi = -Infinity; for (const g of groups) for (const x of vals.get(`${f}\u0000${g}`) ?? []) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    if (!isFinite(lo)) return;
    const yd = niceDomain(Math.min(lo, 0), hi, 3);
    const ys = linear(yd, [inner.y + inner.h, inner.y]);
    if (fi % 2 === 1) sb.add({ t: "rect", x: plot.x, y: y0, w: plot.w, h: fh, fill: th.grid, op: 0.35 });
    gridY(sb, ys, inner, ys.ticks(fh > 90 ? 3 : 2));
    axisLeft(sb, ys, inner, fc ? undefined : title(ctx, yr), ys.ticks(fh > 90 ? 3 : 2));
    if (fc) sb.text(plot.x - 28, y0 + fh / 2 + TYPE.label * 0.35, truncate(f, TYPE.label, 90), { size: TYPE.label, fill: th.ink, anchor: "end", weight: 600, mono: true });
    // densities
    const NB = 48; let maxD = 0; const dens = new Map<string, Float64Array>(); const bw0 = (hi - lo) / NB;
    for (const g of groups) {
      const a = vals.get(`${f}\u0000${g}`); if (!a || a.length < 2) continue;
      const s = Float64Array.from(a).sort(); const n = s.length;
      let sum = 0, sum2 = 0; for (let j = 0; j < n; j++) { sum += s[j]; sum2 += s[j] * s[j]; }
      const sd = Math.sqrt(Math.max(0, sum2 / n - (sum / n) ** 2)) || bw0;
      const iqr = quantile(s, 0.75) - quantile(s, 0.25);
      const bw = Math.max(0.9 * Math.min(sd, iqr / 1.34 || sd) * n ** -0.2, bw0 * 0.75);
      const d = new Float64Array(NB + 1);
      // binned KDE: histogram then Gaussian smoothing, O(NB^2) per group
      const hist = new Float64Array(NB + 1); for (const x of s) hist[Math.round(((x - lo) / (hi - lo || 1)) * NB)]++;
      for (let k = 0; k <= NB; k++) { let acc = 0; const xk = lo + (k / NB) * (hi - lo); for (let j = 0; j <= NB; j++) { if (!hist[j]) continue; const xj = lo + (j / NB) * (hi - lo); acc += hist[j] * Math.exp(-0.5 * ((xk - xj) / bw) ** 2); } d[k] = acc / n; }
      dens.set(g, d); for (const x of d) maxD = Math.max(maxD, x);
    }
    for (const g of groups) {
      const d = dens.get(g); const a = vals.get(`${f}\u0000${g}`); if (!d || !a) continue;
      const cx = xb.center(g), half = xb.bandwidth / 2;
      const pts: string[] = []; const back: string[] = [];
      for (let k = 0; k <= 48; k++) { const yv = ys(lo + (k / 48) * (hi - lo)); const w = (d[k] / maxD) * half; pts.push(`${(cx + w).toFixed(1)} ${yv.toFixed(1)}`); back.push(`${(cx - w).toFixed(1)} ${yv.toFixed(1)}`); }
      const s = [...a].sort((p, q) => p - q);
      const q1 = quantile(s, 0.25), q2 = quantile(s, 0.5), q3 = quantile(s, 0.75), iqr = q3 - q1;
      const wlo = s.find((x) => x >= q1 - 1.5 * iqr) ?? s[0], whi = [...s].reverse().find((x) => x <= q3 + 1.5 * iqr) ?? s[s.length - 1];
      const frac = s.filter((x) => x > 0).length / s.length;
      const dim = hlGroups.size > 0 && !hlGroups.has(g);
      const h = sb.hit({ title: `${fc ? f + " in " : ""}${g}`, rows: [["cells", s.length.toLocaleString()], ["median", fmt(q2)], ["quartiles", `${fmt(q1)} – ${fmt(q3)}`], ["expressing", `${(frac * 100).toFixed(1)}%`]], key: `${f}|${g}` });
      sb.add({ t: "path", d: `M${pts.join("L")}L${back.reverse().join("L")}Z`, fill: colorOf.get(g)!, op: dim ? 0.2 : 0.75, stroke: colorOf.get(g)!, sw: 0.8, hit: h });
      const bwid = Math.min(8, half * 0.35);
      sb.add({ t: "line", x1: cx, y1: ys(wlo), x2: cx, y2: ys(whi), stroke: th.ink, sw: 1, op: dim ? 0.3 : 0.9 });
      sb.add({ t: "rect", x: cx - bwid / 2, y: ys(q3), w: bwid, h: Math.max(1, ys(q1) - ys(q3)), fill: th.ink, op: dim ? 0.3 : 0.85, rx: 1 });
      sb.add({ t: "line", x1: cx - bwid / 2 - 1, y1: ys(q2), x2: cx + bwid / 2 + 1, y2: ys(q2), stroke: th.bg, sw: 1.6 });
    }
  });
  bandAxisBottom(sb, xb, plot, groups, undefined, 100);
  return { width, height, theme: th, prims: sb.prims, hits: sb.hits, plot, alt: `${spec.title ?? "Violin plot"}: ${title(ctx, yr)} across ${groups.length} groups${fc ? ` for ${facets.length} ${title(ctx, fr)} values` : ""}.`, notes: groupsAll.length > groups.length ? [`Showing the first ${groups.length} of ${groupsAll.length} groups.`] : [], searchable: [...groups, ...facets] };
}

export function composition(ctx: Ctx): Frame {
  const { table: t, theme: th, width, height, spec } = ctx;
  const xr = req(ctx, "x", "sample"), cr = req(ctx, "color", "group"), yr = req(ctx, "y", t.columns.fraction ? "fraction" : "cells");
  const mask = rowMask(ctx);
  const xc = cat(t, xr.field), gc = cat(t, cr.field), y = num(t, yr.field);
  const colorKey = opt(ctx, "colorKey", cr.field);
  // totals per group (legend order: largest overall first, so the session colors match other panels)
  const tot = new Map<string, number>(); for (let i = 0; i < t.n; i++) if (mask[i]) { const g = gc.levels[gc.codes[i]]; tot.set(g, (tot.get(g) ?? 0) + y[i]); }
  const groupsAll = [...tot.keys()].sort((a, b) => tot.get(b)! - tot.get(a)!);
  const { colors, slots } = categoricalScale(th, colorKey, groupsAll);
  const hidden = new Set(ctx.view.hidden?.[cr.field] ?? []);
  const groups = groupsAll.filter((g) => !hidden.has(g));
  const colorOf = new Map(groupsAll.map((g, i) => [g, slots[i] < 0 ? th.other : colors[i]]));
  const bars = new Map<string, Map<string, number>>();
  for (let i = 0; i < t.n; i++) { if (!mask[i]) continue; const s = xc.levels[xc.codes[i]], g = gc.levels[gc.codes[i]]; let m = bars.get(s); if (!m) bars.set(s, (m = new Map())); m.set(g, (m.get(g) ?? 0) + y[i]); }
  let samples = [...bars.keys()];
  const sortBy = opt<string | undefined>(ctx, "sortBy", undefined);
  if (sortBy) samples.sort((a, b) => (bars.get(b)!.get(sortBy) ?? 0) / sum(bars.get(b)!) - (bars.get(a)!.get(sortBy) ?? 0) / sum(bars.get(a)!));
  samples = samples.slice(0, LIMITS.axisGroups * 2);
  const normalize = opt(ctx, "normalize", true);
  const items: LegendItem[] = groupsAll.map((g, i) => ({ field: cr.field, level: g, color: colorOf.get(g)!, count: Math.round(tot.get(g)! * (normalize && yr.field === "fraction" ? 1 : 1)), hidden: hidden.has(g), folded: slots[i] < 0 }));
  const sb = newScene(ctx);
  const top = header(sb, width, spec.title, spec.subtitle);
  const lw = legendWidth(title(ctx, cr), groupsAll);
  const L = layout({ width, height, top, yTickW: 26, yTitle: true, xTickH: bandAxisBottomHeight(samples, (width - lw - 80) / samples.length, 90), legendW: lw, legendH: 60 });
  const plot = L.plot;
  const xb = band(samples, [plot.x, plot.x + plot.w], 0.22, 0.08);
  const ys = linear([0, normalize ? 1 : Math.max(...samples.map((s) => sum(bars.get(s)!)))], [plot.y + plot.h, plot.y]);
  gridY(sb, ys, plot, ys.ticks(4));
  const hl = ctx.view.highlight && "field" in ctx.view.highlight ? new Set(ctx.view.highlight.values.map(String)) : null;
  for (const s of samples) {
    const m = bars.get(s)!; const total = sum(m); let acc = 0;
    for (const g of groups) {
      const c = m.get(g) ?? 0; if (!c) continue;
      const f = normalize ? c / total : c;
      const yTop = ys(acc + f), yBot = ys(acc);
      const h = sb.hit({ title: `${g} in ${s}`, rows: [["fraction", `${((c / total) * 100).toFixed(1)}%`], ...(yr.field !== "fraction" ? [["count", Math.round(c).toLocaleString()] as [string, string]] : [])], key: `${s}|${g}` });
      sb.add({ t: "rect", x: xb(s), y: yTop, w: xb.bandwidth, h: Math.max(0, yBot - yTop - (yBot - yTop > 3 ? 1 : 0)), fill: colorOf.get(g)!, op: hl && !hl.has(g) ? 0.25 : 1, hit: h });
      acc += f;
    }
  }
  axisLeft(sb, ys, plot, normalize ? "Fraction of cells" : title(ctx, yr), ys.ticks(4));
  sb.add({ t: "line", x1: plot.x, y1: plot.y + plot.h, x2: plot.x + plot.w, y2: plot.y + plot.h, stroke: th.axis, sw: 1 });
  bandAxisBottom(sb, xb, plot, samples, undefined, 90);
  const frame: Frame = { width, height, theme: th, prims: sb.prims, hits: sb.hits, plot, alt: `${spec.title ?? "Composition"}: ${groups.length} groups across ${samples.length} ${title(ctx, xr)} bars.`, notes: [], searchable: groupsAll };
  if (L.legend) { categoricalLegend(sb, L.legend, title(ctx, cr), items, L.legendSide); frame.legend = { field: cr.field, items, box: L.legend }; }
  frame.prims = sb.prims; frame.hits = sb.hits;
  return frame;
}
const sum = (m: Map<string, number>) => { let s = 0; for (const v of m.values()) s += v; return s; };
