/**
 * volcano and ma: differential expression results, one row per gene. Significant genes take the diverging poles (up / down),
 * the rest the neutral color; threshold rules are dashed; labels go to the top hits by combined effect and significance plus any
 * genes the view names, placed without collisions. Above LIMITS.svgPoints rows the points go to the points layer.
 */
import { num, cat, value } from "../table";
import { TYPE } from "../theme";
import { extent, linear, niceDomain } from "../scales";
import { placeLabels } from "../text";
import { type Frame, header, layout, axisBottom, axisLeft, gridX, gridY, categoricalLegend, legendWidth, fmt } from "../scene";
import { hexToRgb } from "../colors";
import { LIMITS } from "../limits";
import { type Ctx, enc, req, opt, rowMask, emphasis, pointsLayer, newScene, title, type RowColors } from "./common";

function deFrame(ctx: Ctx, kind: "volcano" | "ma"): Frame {
  const { table: t, theme: th, width, height, spec } = ctx;
  const xr = req(ctx, "x", kind === "volcano" ? "log2fc" : "base_mean");
  const yr = req(ctx, "y", kind === "volcano" ? "neg_log10_padj" : "log2fc");
  const lr = enc(ctx, "label", "gene");
  const fcRef = kind === "volcano" ? xr.field : yr.field;
  const sigRef = enc(ctx, "value", kind === "volcano" ? yr.field : "neg_log10_padj");
  const x = num(t, xr.field), y = num(t, yr.field), fc = num(t, fcRef);
  const sig = sigRef && t.columns[sigRef.field] ? num(t, sigRef.field) : null;
  const fcT = opt(ctx, "fcThreshold", 1), pT = opt(ctx, "sigThreshold", -Math.log10(0.05));
  const mask = rowMask(ctx), emph = emphasis(ctx);
  const labels = lr ? cat(t, lr.field) : null;
  const forced = new Set(ctx.view.labels ?? []);
  const search = ctx.view.search?.trim().toUpperCase();

  // class per row: 2 up, 1 down, 0 not significant
  const cls = new Uint8Array(t.n);
  let nUp = 0, nDown = 0;
  for (let i = 0; i < t.n; i++) { const s = sig ? sig[i] >= pT : true; if (s && fc[i] >= fcT) { cls[i] = 2; nUp++; } else if (s && fc[i] <= -fcT) { cls[i] = 1; nDown++; } }
  const cA = opt(ctx, "groupA", "A"), cB = opt(ctx, "groupB", "B");
  const legendItems = [
    { field: "_class", level: `Up in ${cA}`, color: th.up, count: nUp },
    { field: "_class", level: `Up in ${cB}`, color: th.down, count: nDown },
    { field: "_class", level: "Not significant", color: th.other, count: t.n - nUp - nDown },
  ];
  const hidden = new Set(ctx.view.hidden?._class ?? []);
  legendItems.forEach((it) => ((it as { hidden?: boolean }).hidden = hidden.has(it.level)));
  const clsName = [legendItems[2].level, legendItems[1].level, legendItems[0].level];
  for (let i = 0; i < t.n; i++) if (hidden.has(clsName[cls[i]])) mask[i] = 0;
  const rgbC = [hexToRgb(th.other), hexToRgb(th.down), hexToRgb(th.up)];
  const rgb = new Uint8Array(t.n * 3), order = new Float32Array(t.n);
  for (let i = 0; i < t.n; i++) { const c = rgbC[cls[i]]; rgb[i * 3] = c[0]; rgb[i * 3 + 1] = c[1]; rgb[i * 3 + 2] = c[2]; order[i] = cls[i] ? 1 + Math.min(1, (sig ? sig[i] : 0) / 300) : 0; }
  const colors: RowColors = { kind: "categorical", rgb, order };

  const sb = newScene(ctx);
  const top = header(sb, width, spec.title, spec.subtitle);
  const ex = extent(x, mask), ey = extent(y, mask);
  let xd: [number, number] = kind === "volcano" ? (() => { const m = Math.max(Math.abs(ex[0]), Math.abs(ex[1])) * 1.05; return niceDomain(-m, m); })() : niceDomain(ex[0], ex[1]);
  let yd: [number, number] = kind === "volcano" ? niceDomain(0, ey[1] * 1.04) : (() => { const m = Math.max(Math.abs(ey[0]), Math.abs(ey[1])) * 1.05; return niceDomain(-m, m); })();
  if (ctx.view.zoom) { xd = ctx.view.zoom.x; yd = ctx.view.zoom.y; }
  const yTicksProbe = linear(yd, [0, 1]).ticks(5).map((v) => linear(yd, [0, 1]).format(v));
  const lw = legendWidth("Genes", legendItems.map((i) => i.level));
  const L = layout({ width, height, top, yTickW: Math.max(...yTicksProbe.map((s) => s.length * 6)), yTitle: true, xTitle: true, legendW: lw, legendH: 34 });
  const plot = L.plot;
  const xs = linear(xd, [plot.x, plot.x + plot.w]), ys = linear(yd, [plot.y + plot.h, plot.y]);
  gridX(sb, xs, plot); gridY(sb, ys, plot);
  // threshold rules
  const rule = (x1: number, y1: number, x2: number, y2: number) => sb.add({ t: "line", x1, y1, x2, y2, stroke: th.axis, sw: 1, dash: [4, 3] });
  if (kind === "volcano") {
    for (const v of [fcT, -fcT]) if (v > xd[0] && v < xd[1]) rule(xs(v), plot.y, xs(v), plot.y + plot.h);
    if (pT > yd[0] && pT < yd[1]) rule(plot.x, ys(pT), plot.x + plot.w, ys(pT));
  } else {
    if (0 > yd[0] && 0 < yd[1]) sb.add({ t: "line", x1: plot.x, y1: ys(0), x2: plot.x + plot.w, y2: ys(0), stroke: th.axis, sw: 1 });
    for (const v of [fcT, -fcT]) if (v > yd[0] && v < yd[1]) rule(plot.x, ys(v), plot.x + plot.w, ys(v));
  }
  axisBottom(sb, xs, plot, title(ctx, xr)); axisLeft(sb, ys, plot, title(ctx, yr));
  const under = sb.prims.length;

  const frame: Frame = { width, height, theme: th, prims: [], hits: [], plot, xScale: xs, yScale: ys, zoomable: true, alt: "", notes: [] };
  const pts = pointsLayer(ctx, x, y, colors, mask, emph, t.n > 5000 ? 1.8 : 2.6);
  frame.points = pts;

  // labels: forced + search match + top hits by |fc| x significance
  if (labels) {
    const inView = (i: number) => x[i] >= xd[0] && x[i] <= xd[1] && y[i] >= yd[0] && y[i] <= yd[1];
    const score = (i: number) => Math.abs(fc[i]) * (sig ? Math.min(sig[i], 300) : 1);
    const cand: number[] = [];
    for (let i = 0; i < t.n; i++) if (mask[i] && inView(i) && cls[i]) cand.push(i);
    cand.sort((a, b) => score(b) - score(a));
    const first: number[] = [];
    for (let i = 0; i < t.n; i++) { if (!mask[i] || !inView(i)) continue; const g = labels.levels[labels.codes[i]]; if (forced.has(g) || (search && g.toUpperCase() === search)) first.push(i); }
    const order2 = [...first, ...cand.filter((i) => !first.includes(i))];
    const anchors = order2.slice(0, 80).map((i) => ({ x: xs(x[i]), y: ys(y[i]), text: labels.levels[labels.codes[i]], r: 3, key: String(i) }));
    const placed = placeLabels(anchors, TYPE.annot, plot, [], Math.max(LIMITS.labels, first.length));
    for (const p of placed) {
      const i = Number(p.key); const isF = first.includes(i);
      sb.add({ t: "circle", cx: xs(x[i]), cy: ys(y[i]), r: 3.2, fill: "none", stroke: th.ink, sw: isF ? 1.4 : 0.9 });
      if (p.leader) sb.add({ t: "line", x1: p.leader[0], y1: p.leader[1], x2: p.leader[2], y2: p.leader[3], stroke: th.muted, sw: 0.8 });
      sb.text(p.x, p.y, p.text, { size: TYPE.annot, fill: th.ink, anchor: p.anchor, weight: isF ? 600 : 400, halo: th.bg, mono: false });
    }
  }
  if (L.legend) { categoricalLegend(sb, L.legend, "Genes", legendItems, L.legendSide); frame.legend = { field: "_class", items: legendItems, box: L.legend }; }
  frame.prims = sb.prims; frame.hits = sb.hits; frame.underCount = under;
  frame.pointTip = (row) => ({
    title: labels ? labels.levels[labels.codes[row]] : `row ${row + 1}`,
    rows: Object.keys(t.columns).filter((k) => k !== lr?.field).slice(0, 7).map((k) => [k.replace(/_/g, " "), fmt(value(t, k, row))] as [string, string]),
    id: t.ids?.[row] ?? (labels ? labels.levels[labels.codes[row]] : undefined), row,
  });
  frame.searchable = labels?.levels;
  frame.alt = `${spec.title ?? kind}: ${t.n.toLocaleString()} genes; ${nUp} up in ${cA}, ${nDown} up in ${cB} at the thresholds shown.`;
  return frame;
}

export const volcano = (ctx: Ctx) => deFrame(ctx, "volcano");
export const ma = (ctx: Ctx) => deFrame(ctx, "ma");
