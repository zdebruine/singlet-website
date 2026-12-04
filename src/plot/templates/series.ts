/**
 * enrichment (bar or lollipop), line (series with ribbons) and custom (a layered Vega-Lite subset).
 */
import { cat, num, value, labelOf } from "../table";
import { TYPE } from "../theme";
import { band, linear, niceDomain, extent, log10, type Scale } from "../scales";
import { truncate } from "../text";
import { type Frame, header, layout, axisBottom, axisLeft, gridX, gridY, bandAxisLeft, bandAxisBottom, bandAxisBottomHeight, categoricalLegend, legendWidth, fmt, tickLabelWidth, type LegendItem } from "../scene";
import { categoricalScale } from "../colors";
import { LIMITS } from "../limits";
import type { FieldRef } from "../spec";
import { type Ctx, enc, req, opt, rowMask, newScene, title } from "./common";

export function enrichment(ctx: Ctx): Frame {
  const { table: t, theme: th, width, height, spec } = ctx;
  const yr = req(ctx, "y", "term"), xr = req(ctx, "x", t.columns.neg_log10_q ? "neg_log10_q" : "fold_enrichment");
  const cr = enc(ctx, "color"), sr = enc(ctx, "size", t.columns.overlap ? "overlap" : undefined);
  const style = opt(ctx, "style", "lollipop") as "bar" | "lollipop";
  const topN = opt(ctx, "top", 12);
  const mask = rowMask(ctx);
  const x = num(t, xr.field), yc = cat(t, yr.field), cc = cr ? cat(t, cr.field) : null, sz = sr ? num(t, sr.field) : null;
  const idx: number[] = []; for (let i = 0; i < t.n; i++) if (mask[i] && isFinite(x[i])) idx.push(i);
  idx.sort((a, b) => x[b] - x[a]);
  const rows = idx.slice(0, Math.min(topN, 30));
  const labelsFull = rows.map((i) => yc.levels[yc.codes[i]] + (cc && opt(ctx, "splitLabel", false) ? ` (${cc.levels[cc.codes[i]]})` : ""));
  const keys = rows.map((i, k) => `${k}`);
  const colorKey = opt(ctx, "colorKey", cr?.field ?? "");
  const colorLevels = cc ? [...new Set(rows.map((i) => cc.levels[cc.codes[i]]))] : [];
  const scale = cc ? categoricalScale(th, colorKey, cc.levels) : null;
  const colorOf = (i: number) => (cc && scale ? scale.colors[cc.codes[i]] : th.accent);
  const sb = newScene(ctx);
  const top = header(sb, width, spec.title, spec.subtitle);
  const labW = Math.min(width * 0.42, 220, tickLabelWidth(labelsFull) + 4);
  const legendItems: LegendItem[] = cc && scale ? colorLevels.map((l) => ({ field: cr!.field, level: l, color: scale.colors[cc.levels.indexOf(l)] })) : [];
  const L = layout({ width, height, top, yTickW: labW, xTitle: true, legendW: legendItems.length > 1 ? legendWidth(title(ctx, cr), colorLevels) : undefined, legendH: 30 });
  const plot = L.plot;
  const yb = band(keys, [plot.y, plot.y + plot.h], 0.3, 0.1);
  const xs = linear(niceDomain(0, Math.max(...rows.map((i) => x[i]), 1) * 1.04), [plot.x, plot.x + plot.w]);
  gridX(sb, xs, plot);
  const thr = opt<number | undefined>(ctx, "threshold", xr.field.includes("log10") ? -Math.log10(0.05) : undefined);
  if (thr !== undefined && thr < xs.domain[1]) { sb.add({ t: "line", x1: xs(thr), y1: plot.y, x2: xs(thr), y2: plot.y + plot.h, stroke: th.axis, sw: 1, dash: [4, 3] }); sb.text(xs(thr) + 3, plot.y + 9, "q = 0.05", { size: TYPE.small }); }
  const szMax = sz ? Math.max(...rows.map((i) => sz[i]), 1) : 1;
  const hl = new Set([...(ctx.view.labels ?? []), ...(ctx.view.search ? [ctx.view.search] : [])].map((s) => s.toUpperCase()));
  rows.forEach((i, k) => {
    const y0 = yb(keys[k]), cy = y0 + yb.bandwidth / 2, xv = xs(x[i]);
    const tip: [string, string][] = Object.keys(t.columns).filter((c) => c !== yr.field).slice(0, 7).map((c) => [labelOf(t, c), fmt(value(t, c, i))]);
    const h = sb.hit({ title: labelsFull[k], rows: tip, key: labelsFull[k] });
    const isHl = [...hl].some((q) => labelsFull[k].toUpperCase().includes(q));
    if (style === "bar") sb.add({ t: "rect", x: plot.x, y: y0, w: Math.max(1, xv - plot.x), h: yb.bandwidth, fill: colorOf(i), rx: 2, hit: h, op: hl.size && !isHl ? 0.35 : 1 });
    else {
      sb.add({ t: "rect", x: plot.x, y: y0 - yb.step * 0.15, w: plot.w, h: yb.step, fill: th.bg, op: 0, hit: h });
      sb.add({ t: "line", x1: plot.x, y1: cy, x2: xv, y2: cy, stroke: colorOf(i), sw: 2, op: hl.size && !isHl ? 0.35 : 1 });
      const r = sz ? 3 + Math.sqrt(sz[i] / szMax) * 5 : 5;
      sb.add({ t: "circle", cx: xv, cy, r, fill: colorOf(i), stroke: th.bg, sw: 1.5, hit: h, op: hl.size && !isHl ? 0.35 : 1 });
    }
  });
  bandAxisLeft(sb, yb, plot, labelsFull, labW);
  axisBottom(sb, xs, plot, title(ctx, xr));
  if (sz && style === "lollipop") sb.text(plot.x + plot.w, plot.y + plot.h - 4, `dot size: ${title(ctx, sr)}`, { size: TYPE.small, anchor: "end" });
  const frame: Frame = { width, height, theme: th, prims: sb.prims, hits: sb.hits, plot, alt: `${spec.title ?? "Enrichment"}: top ${rows.length} terms by ${title(ctx, xr)}.`, notes: idx.length > rows.length ? [`Top ${rows.length} of ${idx.length} terms shown.`] : [], searchable: labelsFull };
  if (L.legend && legendItems.length > 1) { categoricalLegend(sb, L.legend, title(ctx, cr), legendItems, L.legendSide); frame.legend = { field: cr!.field, items: legendItems, box: L.legend }; }
  frame.prims = sb.prims; frame.hits = sb.hits;
  return frame;
}

export function line(ctx: Ctx): Frame {
  const { table: t, theme: th, width, height, spec } = ctx;
  const xr = req(ctx, "x", "pseudotime"), yr = req(ctx, "y", "mean_expr"), cr = enc(ctx, "color", t.columns.gene ? "gene" : undefined), er = enc(ctx, "error", t.columns.sem ? "sem" : undefined);
  const mask = rowMask(ctx);
  const x = num(t, xr.field), y = num(t, yr.field), e = er ? num(t, er.field) : null;
  const sc = cr ? cat(t, cr.field) : null;
  const seriesAll = sc ? [...new Set(Array.from({ length: t.n }, (_, i) => sc.levels[sc.codes[i]]))] : [""];
  const hidden = new Set(cr ? ctx.view.hidden?.[cr.field] ?? [] : []);
  const series = seriesAll.filter((s) => !hidden.has(s)).slice(0, LIMITS.categories);
  const { colors } = categoricalScale(th, opt(ctx, "colorKey", cr?.field ?? "_series"), seriesAll);
  const colorOf = new Map(seriesAll.map((s, i) => [s, cr ? colors[i] : th.accent]));
  const bySeries = new Map<string, number[]>(); for (let i = 0; i < t.n; i++) { if (!mask[i]) continue; const s = sc ? sc.levels[sc.codes[i]] : ""; if (!series.includes(s)) continue; let a = bySeries.get(s); if (!a) bySeries.set(s, (a = [])); a.push(i); }
  for (const a of bySeries.values()) a.sort((p, q) => x[p] - x[q]);
  const sb = newScene(ctx);
  const top = header(sb, width, spec.title, spec.subtitle);
  const endLabW = Math.min(90, tickLabelWidth(series, TYPE.annot)) + 10;
  const items: LegendItem[] = seriesAll.map((s) => ({ field: cr?.field ?? "_series", level: s, color: colorOf.get(s)!, hidden: hidden.has(s) }));
  const L = layout({ width, height, top, yTickW: 30, yTitle: true, xTitle: true, legendW: cr && seriesAll.length > 1 ? legendWidth(title(ctx, cr), seriesAll) : undefined, legendH: 34, rightPad: endLabW });
  const plot = L.plot;
  let ylo = Infinity, yhi = -Infinity; for (const a of bySeries.values()) for (const i of a) { ylo = Math.min(ylo, y[i] - (e ? e[i] : 0)); yhi = Math.max(yhi, y[i] + (e ? e[i] : 0)); }
  const xs = linear(ctx.view.zoom?.x ?? niceDomain(...extent(x, mask), 5), [plot.x, plot.x + plot.w]);
  const ys = linear(ctx.view.zoom?.y ?? niceDomain(Math.min(0, ylo), yhi), [plot.y + plot.h, plot.y]);
  gridY(sb, ys, plot); axisBottom(sb, xs, plot, title(ctx, xr)); axisLeft(sb, ys, plot, title(ctx, yr));
  const ends: { y: number; s: string }[] = [];
  const hl = new Set([...(ctx.view.labels ?? []), ...(ctx.view.search ? [ctx.view.search] : [])].map((q) => q.toUpperCase()));
  for (const s of series) {
    const a = bySeries.get(s); if (!a?.length) continue;
    const dim = hl.size > 0 && !hl.has(s.toUpperCase());
    if (e) { const up = a.map((i) => `${xs(x[i]).toFixed(1)} ${ys(y[i] + e[i]).toFixed(1)}`), dn = a.map((i) => `${xs(x[i]).toFixed(1)} ${ys(y[i] - e[i]).toFixed(1)}`).reverse(); sb.add({ t: "path", d: `M${up.join("L")}L${dn.join("L")}Z`, fill: colorOf.get(s)!, op: dim ? 0.05 : 0.16 }); }
    sb.add({ t: "path", d: "M" + a.map((i) => `${xs(x[i]).toFixed(1)} ${ys(y[i]).toFixed(1)}`).join("L"), stroke: colorOf.get(s)!, sw: dim ? 1.2 : 2, op: dim ? 0.35 : 1 });
    for (const i of a) { const h = sb.hit({ title: s || title(ctx, yr), rows: [[title(ctx, xr), fmt(x[i])], [title(ctx, yr), fmt(y[i])], ...(e ? [[title(ctx, er), fmt(e[i])] as [string, string]] : [])], key: `${s}|${i}` }); sb.add({ t: "circle", cx: xs(x[i]), cy: ys(y[i]), r: 6, fill: th.bg, op: 0, hit: h }); }
    const li = a[a.length - 1]; ends.push({ y: ys(y[li]), s });
  }
  // direct end labels, nudged apart vertically
  ends.sort((p, q) => p.y - q.y); const gap = TYPE.annot * 1.2;
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < gap) ends[k].y = ends[k - 1].y + gap;
  if (ends.length <= 8) for (const en of ends) if (en.s) sb.text(plot.x + plot.w + 6, en.y + TYPE.annot * 0.35, truncate(en.s, TYPE.annot, endLabW - 8), { size: TYPE.annot, fill: th.ink2, weight: 600 });
  const frame: Frame = { width, height, theme: th, prims: sb.prims, hits: sb.hits, plot, alt: `${spec.title ?? "Line chart"}: ${series.length} series of ${title(ctx, yr)} along ${title(ctx, xr)}.`, notes: [], searchable: seriesAll };
  if (L.legend && cr && seriesAll.length > 1) { categoricalLegend(sb, L.legend, title(ctx, cr), items, L.legendSide); frame.legend = { field: cr.field, items, box: L.legend }; }
  frame.prims = sb.prims; frame.hits = sb.hits;
  return frame;
}

/** custom: layers of point / line / bar / area / rule / text over shared x and y scales (quantitative or nominal). */
export function custom(ctx: Ctx): Frame {
  const { table: t, theme: th, width, height, spec } = ctx;
  const layers = spec.layers?.length ? spec.layers : [{ mark: "point" as const, encoding: spec.encoding }];
  const mask = rowMask(ctx);
  const firstX = layers.map((l) => l.encoding.x).find(Boolean) as FieldRef | undefined, firstY = layers.map((l) => l.encoding.y).find(Boolean) as FieldRef | undefined;
  if (!firstX || !firstY) throw new Error("custom spec needs x and y in at least one layer");
  const isNom = (r: FieldRef) => r.type === "nominal" || r.type === "ordinal" || t.columns[r.field]?.kind === "cat";
  const domainOf = (axis: "x" | "y") => {
    const refs = layers.map((l) => l.encoding[axis]).filter(Boolean) as FieldRef[];
    if (refs.every(isNom)) { const s: string[] = []; for (const r of refs) { const c = cat(t, r.field); for (let i = 0; i < t.n; i++) if (mask[i]) { const l = c.levels[c.codes[i]]; if (!s.includes(l)) s.push(l); } } return { nominal: true as const, levels: s.slice(0, LIMITS.axisGroups * 2) }; }
    let lo = Infinity, hi = -Infinity; for (const r of refs) { const [a, b] = extent(num(t, r.field), mask); lo = Math.min(lo, a); hi = Math.max(hi, b); }
    const hasBar = layers.some((l) => l.mark === "bar" || l.mark === "area");
    const ref = refs[0];
    if (ref.scale?.domain) return { nominal: false as const, d: ref.scale.domain, log: ref.scale.type === "log" };
    return { nominal: false as const, d: niceDomain(hasBar || ref.scale?.zero ? Math.min(0, lo) : lo, hi) as [number, number], log: ref.scale?.type === "log" };
  };
  const dx = domainOf("x"), dy = domainOf("y");
  const colorRef = layers.map((l) => l.encoding.color).find(Boolean) as FieldRef | undefined;
  const cc = colorRef && t.columns[colorRef.field]?.kind === "cat" ? cat(t, colorRef.field) : null;
  const scale = cc ? categoricalScale(th, opt(ctx, "colorKey", colorRef!.field), cc.levels) : null;
  const colorAt = (i: number) => (cc && scale ? scale.colors[cc.codes[i]] : th.accent);
  const sb = newScene(ctx);
  const top = header(sb, width, spec.title, spec.subtitle);
  const yLabels = dy.nominal ? dy.levels : [];
  const L = layout({ width, height, top, yTickW: dy.nominal ? Math.min(150, tickLabelWidth(yLabels)) : 30, yTitle: !dy.nominal, xTitle: true, xTickH: dx.nominal ? bandAxisBottomHeight(dx.levels, (width - 150) / dx.levels.length) : undefined, legendW: cc ? legendWidth(colorRef!.field, cc.levels) : undefined, legendH: 34 });
  const plot = L.plot;
  const bx = dx.nominal ? band(dx.levels, [plot.x, plot.x + plot.w]) : null, by = dy.nominal ? band(dy.levels, [plot.y, plot.y + plot.h]) : null;
  const sx: Scale | null = dx.nominal ? null : (dx.log ? log10 : linear)(dx.d, [plot.x, plot.x + plot.w]);
  const sy: Scale | null = dy.nominal ? null : (dy.log ? log10 : linear)(dy.d, [plot.y + plot.h, plot.y]);
  if (sy) gridY(sb, sy, plot); if (sx) gridX(sb, sx, plot);
  const X = (r: FieldRef, i: number) => (bx ? bx.center(String(value(t, r.field, i))) : sx!(Number(value(t, r.field, i))));
  const Y = (r: FieldRef, i: number) => (by ? by.center(String(value(t, r.field, i))) : sy!(Number(value(t, r.field, i))));
  for (const l of layers) {
    const xe = l.encoding.x as FieldRef | undefined, ye = l.encoding.y as FieldRef | undefined, se = l.encoding.size as FieldRef | undefined, te = (l.encoding.label ?? l.encoding.detail) as FieldRef | undefined;
    const idx: number[] = []; for (let i = 0; i < t.n; i++) if (mask[i]) idx.push(i);
    if ((l.mark === "line" || l.mark === "area") && xe && ye) {
      const groups = new Map<string, number[]>(); for (const i of idx) { const k = cc ? cc.levels[cc.codes[i]] : ""; let a = groups.get(k); if (!a) groups.set(k, (a = [])); a.push(i); }
      for (const [, a] of groups) { a.sort((p, q) => X(xe, p) - X(xe, q)); const d = a.map((i, k) => `${k ? "L" : "M"}${X(xe, i).toFixed(1)} ${Y(ye, i).toFixed(1)}`).join(""); if (l.mark === "area") sb.add({ t: "path", d: `${d}L${X(xe, a[a.length - 1])} ${plot.y + plot.h}L${X(xe, a[0])} ${plot.y + plot.h}Z`, fill: colorAt(a[0]), op: 0.3 }); sb.add({ t: "path", d, stroke: colorAt(a[0]), sw: 2 }); }
      continue;
    }
    for (const i of idx.slice(0, LIMITS.svgMarks)) {
      const tip: [string, string][] = Object.entries(l.encoding).filter(([, r]) => r).map(([ch, r]) => [(r as FieldRef).title ?? `${(r as FieldRef).field} (${ch})`, fmt(value(t, (r as FieldRef).field, i))]);
      const h = sb.hit({ title: t.ids?.[i] ?? `row ${i + 1}`, rows: tip, row: i });
      if (l.mark === "point" && xe && ye) sb.add({ t: "circle", cx: X(xe, i), cy: Y(ye, i), r: se ? 2 + Math.sqrt(Math.max(0, Number(value(t, se.field, i)))) : 3, fill: colorAt(i), op: 0.85, hit: h });
      else if (l.mark === "bar" && xe && ye) {
        if (bx) { const y0 = sy!(Math.max(sy!.domain[0], 0)), y1 = Y(ye, i); sb.add({ t: "rect", x: bx(String(value(t, xe.field, i))), y: Math.min(y0, y1), w: bx.bandwidth, h: Math.abs(y0 - y1), fill: colorAt(i), rx: 2, hit: h }); }
        else if (by) { const x0 = sx!(Math.max(sx!.domain[0], 0)), x1 = X(xe, i); sb.add({ t: "rect", x: Math.min(x0, x1), y: by(String(value(t, ye.field, i))), w: Math.abs(x1 - x0), h: by.bandwidth, fill: colorAt(i), rx: 2, hit: h }); }
      } else if (l.mark === "rule") { if (xe && !ye) sb.add({ t: "line", x1: X(xe, i), y1: plot.y, x2: X(xe, i), y2: plot.y + plot.h, stroke: th.axis, sw: 1, dash: [4, 3] }); else if (ye && !xe) sb.add({ t: "line", x1: plot.x, y1: Y(ye, i), x2: plot.x + plot.w, y2: Y(ye, i), stroke: th.axis, sw: 1, dash: [4, 3] }); }
      else if (l.mark === "text" && xe && ye && te) sb.text(X(xe, i), Y(ye, i) - 4, String(value(t, te.field, i)), { size: TYPE.annot, fill: th.ink2, anchor: "middle", halo: th.bg });
    }
  }
  if (sx) axisBottom(sb, sx, plot, firstX.title ?? labelOf(t, firstX.field)); else bandAxisBottom(sb, bx!, plot, dx.nominal ? dx.levels : [], firstX.title ?? labelOf(t, firstX.field));
  if (sy) axisLeft(sb, sy, plot, firstY.title ?? labelOf(t, firstY.field)); else bandAxisLeft(sb, by!, plot, yLabels);
  const frame: Frame = { width, height, theme: th, prims: sb.prims, hits: sb.hits, plot, alt: spec.title ?? "Custom chart", notes: [] };
  if (L.legend && cc && scale) { const items = cc.levels.map((l, k) => ({ field: colorRef!.field, level: l, color: scale.colors[k], folded: scale.slots[k] < 0 })); categoricalLegend(sb, L.legend, colorRef!.title ?? colorRef!.field, items, L.legendSide); frame.legend = { field: colorRef!.field, items, box: L.legend }; }
  frame.prims = sb.prims; frame.hits = sb.hits;
  return frame;
}
