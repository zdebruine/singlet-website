/**
 * embedding / trajectory: cells on a 2D embedding. Color by a category (session-fixed colors, centroid labels as the secondary
 * encoding), a number or gene (one-hue ramp, high values on top), or a score (diverging around zero). Trajectory adds an ordering
 * field and draws its path (mean position per ordering bin) with an arrow at the end.
 */
import { num } from "../table";
import { TYPE, SPACE } from "../theme";
import { extent, linear } from "../scales";
import { placeLabels } from "../text";
import { type Frame, header, layout, categoricalLegend, legendWidth, rampLegend, RAMP_LEGEND_H } from "../scene";
import { LIMITS } from "../limits";
import { type Ctx, enc, req, opt, rowMask, emphasis, rowColors, pointsLayer, rowTip, foldNote, newScene, title } from "./common";

export function embedding(ctx: Ctx): Frame {
  const { table: t, theme: th, width, height, spec } = ctx;
  const xr = req(ctx, "x", "umap_1"), yr = req(ctx, "y", "umap_2");
  const cr = enc(ctx, "color");
  const pathRef = enc(ctx, "path") ?? (spec.template === "trajectory" ? enc(ctx, "order", "pseudotime") : undefined);
  const x = num(t, xr.field), y = num(t, yr.field);
  const mask = rowMask(ctx);
  const emph = emphasis(ctx);
  const colors = rowColors(ctx, cr ?? (spec.template === "trajectory" && pathRef ? { ...pathRef, palette: "sequential" } : undefined), mask, opt(ctx, "colorKey", undefined as string | undefined));
  const sb = newScene(ctx);
  const top = header(sb, width, spec.title, spec.subtitle);
  const legendW = colors.legend ? legendWidth(colors.legend.title, colors.legend.items.map((i) => i.level)) : colors.ramp ? 140 : 0;
  const legendH = colors.legend ? Math.ceil(Math.min(colors.legend.items.length, LIMITS.legendRows) / 3) * SPACE.legendRow + 18 : RAMP_LEGEND_H;
  const L = layout({ width, height, top, yTickW: 0, xTickH: 0, xTitle: false, legendW: legendW || undefined, legendH, rightPad: 0 });
  const plot = L.plot;

  // Domain: the zoom window, else the extent of visible points padded 3%, with equal units on both axes.
  let xd: [number, number], yd: [number, number];
  if (ctx.view.zoom) { xd = ctx.view.zoom.x; yd = ctx.view.zoom.y; }
  else {
    const ex = extent(x, mask), ey = extent(y, mask);
    const px = (ex[1] - ex[0]) * 0.03 || 1, py = (ey[1] - ey[0]) * 0.03 || 1;
    xd = [ex[0] - px, ex[1] + px]; yd = [ey[0] - py, ey[1] + py];
    const ux = (xd[1] - xd[0]) / plot.w, uy = (yd[1] - yd[0]) / plot.h, u = Math.max(ux, uy);
    const cx = (xd[0] + xd[1]) / 2, cy = (yd[0] + yd[1]) / 2;
    xd = [cx - (u * plot.w) / 2, cx + (u * plot.w) / 2]; yd = [cy - (u * plot.h) / 2, cy + (u * plot.h) / 2];
  }
  const xs = linear(xd, [plot.x, plot.x + plot.w]), ys = linear(yd, [plot.y + plot.h, plot.y]);
  const points = pointsLayer(ctx, x, y, colors, mask, emph, opt<number | undefined>(ctx, "pointSize", undefined));

  // Axis key: short arrows in the corner instead of meaningless embedding ticks.
  const ax = plot.x + 2, ay = plot.y + plot.h - 2, al = 26;
  sb.add({ t: "path", d: `M${ax} ${ay - al}L${ax} ${ay}L${ax + al} ${ay}`, stroke: th.axis, sw: 1.2 });
  sb.add({ t: "path", d: `M${ax + al - 3} ${ay - 3}L${ax + al} ${ay}L${ax + al - 3} ${ay + 3}M${ax - 3} ${ay - al + 3}L${ax} ${ay - al}L${ax + 3} ${ay - al + 3}`, stroke: th.axis, sw: 1.2 });
  sb.text(ax + al + 4, ay + 3, title(ctx, xr).replace(/_/g, " "), { size: TYPE.small });
  sb.text(ax - 3, ay - al - 4, title(ctx, yr).replace(/_/g, " "), { size: TYPE.small });

  const frame: Frame = { width, height, theme: th, prims: [], hits: [], plot, points, xScale: xs, yScale: ys, zoomable: true, alt: "", notes: [] };
  frame.prims = sb.prims; // placeholder; overlay prims (path, labels, legend) are appended below and drawn above the points layer
  const under = sb.prims.length;

  // Trajectory path: mean position in 24 ordering bins, smoothed.
  if (pathRef && t.columns[pathRef.field]) {
    const o = num(t, pathRef.field); const [o0, o1] = extent(o, mask); const nb = 24;
    const sx = new Float64Array(nb), sy = new Float64Array(nb), sn = new Float64Array(nb);
    for (let i = 0; i < t.n; i++) { if (!mask[i]) continue; const b = Math.min(nb - 1, Math.floor(((o[i] - o0) / (o1 - o0 || 1)) * nb)); sx[b] += x[i]; sy[b] += y[i]; sn[b]++; }
    let pts: [number, number][] = []; for (let b = 0; b < nb; b++) if (sn[b] >= 3) pts.push([xs(sx[b] / sn[b]), ys(sy[b] / sn[b])]);
    for (let it = 0; it < 2; it++) pts = pts.map((p, i) => (i === 0 || i === pts.length - 1 ? p : [(pts[i - 1][0] + 2 * p[0] + pts[i + 1][0]) / 4, (pts[i - 1][1] + 2 * p[1] + pts[i + 1][1]) / 4]));
    if (pts.length >= 2) {
      const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("");
      sb.add({ t: "path", d, stroke: th.bg, sw: 5, op: 0.9 });
      sb.add({ t: "path", d, stroke: th.ink, sw: 2 });
      const [p1, p2] = [pts[pts.length - 2], pts[pts.length - 1]]; const ang = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
      const a1 = [p2[0] - 9 * Math.cos(ang - 0.45), p2[1] - 9 * Math.sin(ang - 0.45)], a2 = [p2[0] - 9 * Math.cos(ang + 0.45), p2[1] - 9 * Math.sin(ang + 0.45)];
      sb.add({ t: "path", d: `M${a1[0]} ${a1[1]}L${p2[0]} ${p2[1]}L${a2[0]} ${a2[1]}Z`, fill: th.ink });
      sb.text(pts[0][0], pts[0][1] - 7, "start", { size: TYPE.small, fill: th.ink2, anchor: "middle", halo: th.bg });
    }
  }

  // Centroid labels for colored levels (the secondary encoding the categorical palette needs on scatter plots).
  if (colors.kind === "categorical" && colors.catCol && opt<string>(ctx, "labels", "centroid") !== "none") {
    const cc = colors.catCol; const L2 = cc.levels.length;
    const sx = new Float64Array(L2), sy = new Float64Array(L2), sn = new Float64Array(L2);
    for (let i = 0; i < t.n; i++) { if (!mask[i]) continue; const c = cc.codes[i]; sx[c] += x[i]; sy[c] += y[i]; sn[c]++; }
    const items = (colors.legend?.items ?? []).filter((it) => !it.folded && !it.hidden);
    const total = items.reduce((s, i) => s + (i.count ?? 0), 0);
    const anchors = items.filter((it) => (it.count ?? 0) >= total * 0.01).map((it) => { const c = cc.levels.indexOf(it.level); return { x: xs(sx[c] / sn[c]), y: ys(sy[c] / sn[c]), text: it.level, r: 0, key: it.level }; })
      .filter((a) => a.x >= plot.x && a.x <= plot.x + plot.w && a.y >= plot.y && a.y <= plot.y + plot.h);
    for (const p of placeLabels(anchors, TYPE.annot, plot, [{ x: ax - 4, y: ay - al - 14, w: al + 60, h: al + 18 }], LIMITS.labels)) {
      if (p.leader) sb.add({ t: "line", x1: p.leader[0], y1: p.leader[1], x2: p.leader[2], y2: p.leader[3], stroke: th.ink2, sw: 0.8 });
      sb.text(p.x, p.y, p.text, { size: TYPE.annot, fill: th.ink, anchor: p.anchor, weight: 600, halo: th.bg });
    }
  }

  if (L.legend && colors.legend) { categoricalLegend(sb, L.legend, colors.legend.title, colors.legend.items, L.legendSide); frame.legend = { field: colors.legend.field, items: colors.legend.items, box: L.legend }; }
  if (L.legend && colors.ramp) rampLegend(sb, L.legend, colors.ramp.title, colors.ramp.stops, colors.ramp.domain, (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(Math.abs(v) >= 10 ? 1 : 2)), colors.ramp.mid);

  frame.prims = sb.prims;
  frame.hits = sb.hits;
  frame.underCount = under;
  frame.pointTip = (row) => rowTip(ctx, row, ["color", "path", "x", "y"]);
  frame.searchable = colors.catCol ? colors.catCol.levels : undefined;
  const nVis = points.n;
  frame.alt = `${spec.title ?? "Embedding"}: ${nVis.toLocaleString()} cells on ${title(ctx, xr)} and ${title(ctx, yr)}${cr ? `, colored by ${title(ctx, cr)}` : ""}.`;
  frame.notes = [...foldNote(colors.legend?.items), ...(nVis > LIMITS.overplot ? [`${nVis.toLocaleString()} points: markers shrink and fade so density stays visible.`] : [])];
  return frame;
}
