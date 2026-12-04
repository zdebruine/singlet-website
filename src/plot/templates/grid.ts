/**
 * dotplot and heatmap: a genes x groups grid. Dot plot: dot area = fraction of cells expressing, color = mean expression (scaled per
 * gene by default). Heatmap: cells colored by row z-score (diverging) or raw value (sequential), rows and columns optionally ordered
 * by average-linkage clustering on correlation distance, with dendrograms. Past LIMITS.svgMarks cells the grid becomes one raster.
 */
import { cat, num, type CatColumn } from "../table";
import { TYPE } from "../theme";
import { band } from "../scales";
import { type Frame, header, layout, bandAxisBottom, bandAxisBottomHeight, bandAxisLeft, rampLegend, RAMP_LEGEND_H, fmt, tickLabelWidth } from "../scene";
import { rampLUT, lutHex } from "../colors";
import { LIMITS } from "../limits";
import { type Ctx, enc, req, opt, rowMask, newScene, title } from "./common";

interface Grid { rows: string[]; cols: string[]; value: Float64Array; size?: Float64Array; rowIdx: Map<string, number>; colIdx: Map<string, number> }

function buildGrid(ctx: Ctx, rowField: string, colField: string, valField: string, sizeField?: string): Grid {
  const t = ctx.table, mask = rowMask(ctx);
  const rc = cat(t, rowField), cc = cat(t, colField);
  const order = (c: CatColumn, ref: { sort?: unknown } | undefined) => {
    const seen: string[] = []; const s = new Set<string>();
    for (let i = 0; i < t.n; i++) if (mask[i]) { const l = c.levels[c.codes[i]]; if (!s.has(l)) { s.add(l); seen.push(l); } }
    return Array.isArray(ref?.sort) ? (ref!.sort as string[]).filter((l) => s.has(l)) : ref?.sort === "alpha" ? seen.sort() : seen; // first appearance = the producer's order
  };
  const rows = order(rc, enc(ctx, "y")).slice(0, opt(ctx, "maxRows", ctx.spec.template === "heatmap" ? LIMITS.heatmapRows : LIMITS.axisGenes));
  const cols = order(cc, enc(ctx, "x")).slice(0, LIMITS.axisGroups * 2);
  const rowIdx = new Map(rows.map((r, i) => [r, i])), colIdx = new Map(cols.map((c, i) => [c, i]));
  const value = new Float64Array(rows.length * cols.length).fill(NaN), size = sizeField ? new Float64Array(rows.length * cols.length).fill(NaN) : undefined;
  const v = num(t, valField), sz = sizeField ? num(t, sizeField) : null;
  for (let i = 0; i < t.n; i++) {
    if (!mask[i]) continue;
    const r = rowIdx.get(rc.levels[rc.codes[i]]), c = colIdx.get(cc.levels[cc.codes[i]]);
    if (r === undefined || c === undefined) continue;
    value[r * cols.length + c] = v[i]; if (size && sz) size[r * cols.length + c] = sz[i];
  }
  return { rows, cols, value, size, rowIdx, colIdx };
}

/** Average-linkage hierarchical clustering on 1 - Pearson correlation. Returns leaf order and merge tree for the dendrogram. */
export function cluster(vectors: Float64Array[]): { order: number[]; merges: { a: number; b: number; h: number }[] } {
  const n = vectors.length;
  if (n <= 2) return { order: [...Array(n).keys()], merges: n === 2 ? [{ a: 0, b: 1, h: 0 }] : [] };
  const z = vectors.map((v) => { const m = v.reduce((s, x) => s + (isFinite(x) ? x : 0), 0) / v.length; const d = v.map((x) => (isFinite(x) ? x - m : 0)); const nr = Math.hypot(...d) || 1; return d.map((x) => x / nr); });
  const D = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { let s = 0; for (let k = 0; k < z[i].length; k++) s += z[i][k] * z[j][k]; D[i * n + j] = D[j * n + i] = 1 - s; }
  const active = new Map<number, { members: number[]; leaves: number[] }>(); for (let i = 0; i < n; i++) active.set(i, { members: [i], leaves: [i] });
  const dist = new Map<string, number>(); const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) dist.set(key(i, j), D[i * n + j]);
  const merges: { a: number; b: number; h: number }[] = []; let next = n;
  while (active.size > 1) {
    let best = Infinity, ba = -1, bb = -1; const ids = [...active.keys()];
    for (let x = 0; x < ids.length; x++) for (let y = x + 1; y < ids.length; y++) { const d = dist.get(key(ids[x], ids[y]))!; if (d < best) { best = d; ba = ids[x]; bb = ids[y]; } }
    const A = active.get(ba)!, B = active.get(bb)!;
    const merged = { members: [...A.members, ...B.members], leaves: [...A.leaves, ...B.leaves] };
    active.delete(ba); active.delete(bb);
    for (const [id, C] of active) { // average linkage over original members
      let s = 0; for (const p of merged.members) for (const q of C.members) s += D[p * n + q];
      dist.set(key(next, id), s / (merged.members.length * C.members.length));
    }
    active.set(next, merged); merges.push({ a: ba, b: bb, h: best }); next++;
  }
  return { order: [...active.values()][0].leaves, merges };
}

function dendrogram(merges: { a: number; b: number; h: number }[], n: number, pos: (leaf: number) => number, depthPx: number, horizontal: boolean, x0: number, y0: number): string {
  const maxH = Math.max(...merges.map((m) => m.h), 1e-9);
  const p = new Map<number, number>(), hh = new Map<number, number>();
  for (let i = 0; i < n; i++) { p.set(i, pos(i)); hh.set(i, 0); }
  let d = ""; let id = n;
  for (const m of merges) {
    const pa = p.get(m.a)!, pb = p.get(m.b)!, ha = hh.get(m.a)!, hb = hh.get(m.b)!;
    const h = (m.h / maxH) * depthPx;
    if (horizontal) { const X = (v: number) => x0 + depthPx - v; d += `M${X(ha)} ${pa}L${X(h)} ${pa}L${X(h)} ${pb}L${X(hb)} ${pb}`; }
    else { const Y = (v: number) => y0 + depthPx - v; d += `M${pa} ${Y(ha)}L${pa} ${Y(h)}L${pb} ${Y(h)}L${pb} ${Y(hb)}`; }
    p.set(id, (pa + pb) / 2); hh.set(id, h); id++;
  }
  return d;
}

export function dotplot(ctx: Ctx): Frame {
  const { theme: th, width, height, spec } = ctx;
  const xr = req(ctx, "x", "gene"), yr = req(ctx, "y", "group"), cr = req(ctx, "color", "mean_expr"), sr = req(ctx, "size", "frac_expr");
  const g = buildGrid(ctx, yr.field, xr.field, cr.field, sr.field);
  const R = g.rows.length, C = g.cols.length;
  const scaleGene = opt(ctx, "scale", "gene") === "gene";
  const val = new Float64Array(g.value);
  if (scaleGene) for (let c = 0; c < C; c++) { let lo = Infinity, hi = -Infinity; for (let r = 0; r < R; r++) { const v = val[r * C + c]; if (isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } } for (let r = 0; r < R; r++) val[r * C + c] = (val[r * C + c] - lo) / (hi - lo || 1); }
  let vlo = Infinity, vhi = -Infinity; for (const v of val) if (isFinite(v)) { vlo = Math.min(vlo, v); vhi = Math.max(vhi, v); }
  const sb = newScene(ctx);
  const top = header(sb, width, spec.title, spec.subtitle);
  const yW = Math.min(150, tickLabelWidth(g.rows));
  const legendW = 120;
  const approxStep = (width - yW - legendW - 60) / Math.max(C, 1);
  const L = layout({ width, height, top, yTickW: yW, xTickH: bandAxisBottomHeight(g.cols, approxStep, 80), legendW, legendH: 60 });
  const plot = L.plot;
  // columns stay square-ish; rows may grow taller (up to 28 px) so a narrow panel with many genes still fills its height
  const cell = Math.min(plot.w / C, plot.h / R, 26), cellH = Math.min(plot.h / R, 28, Math.max(cell, 22));
  const pw = cell * C, ph = cellH * R;
  const plot2 = { x: plot.x, y: plot.y, w: pw, h: ph };
  const xb = band(g.cols, [plot2.x, plot2.x + pw], 0, 0), yb = band(g.rows, [plot2.y, plot2.y + ph], 0, 0);
  const lut = rampLUT(th.seq.slice(0, 5));
  const maxR = cell * 0.46;
  const hl = new Set([...(ctx.view.labels ?? []), ...(ctx.view.search ? [ctx.view.search] : [])].map((s) => s.toUpperCase()));
  const hlCols = new Set(g.cols.filter((c) => hl.has(c.toUpperCase()))), hlRows = new Set(g.rows.filter((r) => hl.has(r.toUpperCase())));
  const anyHl = hlCols.size + hlRows.size > 0;
  for (let r = 0; r < R; r++) if (r % 2 === 0) sb.add({ t: "rect", x: plot2.x, y: yb(g.rows[r]), w: pw, h: cellH, fill: th.grid, op: 0.45 });
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const v = val[r * C + c], s = g.size![r * C + c]; if (!isFinite(v) || !isFinite(s) || s <= 0) continue;
    const rr = Math.max(0.6, Math.sqrt(Math.min(1, s)) * maxR);
    const dim = anyHl && !hlCols.has(g.cols[c]) && !hlRows.has(g.rows[r]);
    const h = sb.hit({ title: `${g.cols[c]} in ${g.rows[r]}`, rows: [[title(ctx, cr), fmt(g.value[r * C + c])], [title(ctx, sr), `${(s * 100).toFixed(1)}%`]], key: `${g.cols[c]}|${g.rows[r]}` });
    sb.add({ t: "circle", cx: xb.center(g.cols[c]), cy: yb.center(g.rows[r]), r: rr, fill: lutHex(lut, (v - vlo) / (vhi - vlo || 1)), stroke: th.bg, sw: 0.6, op: dim ? 0.25 : 1, hit: h });
  }
  bandAxisLeft(sb, yb, plot2, g.rows, 150);
  bandAxisBottom(sb, xb, plot2, g.cols, undefined, 80);
  for (const c of hlCols) sb.add({ t: "rect", x: xb(c), y: plot2.y, w: cell, h: ph, fill: "none", stroke: th.accent, sw: 1.2 });
  for (const r of hlRows) sb.add({ t: "rect", x: plot2.x, y: yb(r), w: pw, h: cellH, fill: "none", stroke: th.accent, sw: 1.2 });
  if (L.legend) {
    const lb = L.legend;
    rampLegend(sb, { ...lb, w: Math.min(lb.w, 110) }, scaleGene ? `${title(ctx, cr)} (scaled per gene)` : title(ctx, cr), th.seq.slice(0, 5), [vlo, vhi], (v) => (scaleGene ? v.toFixed(1) : fmt(v)));
    const y0 = lb.y + RAMP_LEGEND_H + 10;
    sb.text(lb.x, y0, title(ctx, sr), { size: TYPE.small, fill: th.muted, weight: 600 });
    [0.25, 0.5, 0.75, 1].forEach((f, i) => { const cx = lb.x + 8 + i * 24, cy = y0 + 10 + maxR; sb.add({ t: "circle", cx, cy, r: Math.sqrt(f) * maxR, fill: th.muted }); sb.text(cx, cy + maxR + TYPE.small + 2, `${f * 100}%`, { size: TYPE.small, anchor: "middle" }); });
  }
  return { width, height, theme: th, prims: sb.prims, hits: sb.hits, plot: plot2, alt: `${spec.title ?? "Dot plot"}: ${C} genes across ${R} groups.`, notes: [], searchable: [...g.cols, ...g.rows] };
}

export function heatmap(ctx: Ctx): Frame {
  const { theme: th, width, height, spec } = ctx;
  const yr = req(ctx, "y", "gene"), xr = req(ctx, "x", "group"), vr = enc(ctx, "color") ?? req(ctx, "value", "mean_expr");
  const g = buildGrid(ctx, yr.field, xr.field, vr.field);
  let R = g.rows.length; const C = g.cols.length;
  const zRows = opt(ctx, "scaleRows", "z") === "z";
  const clu = opt(ctx, "cluster", "both") as string;
  const val = new Float64Array(g.value);
  if (zRows) for (let r = 0; r < R; r++) { let s = 0, q = 0, n = 0; for (let c = 0; c < C; c++) { const v = val[r * C + c]; if (isFinite(v)) { s += v; q += v * v; n++; } } const m = s / n, sd = Math.sqrt(Math.max(q / n - m * m, 0)) || 1; for (let c = 0; c < C; c++) val[r * C + c] = (val[r * C + c] - m) / sd; }
  const rowVec = (r: number) => val.subarray(r * C, r * C + C);
  const colVec = (c: number) => Float64Array.from({ length: R }, (_, r) => val[r * C + c]);
  const rc = clu === "rows" || clu === "both" ? cluster(Array.from({ length: R }, (_, r) => Float64Array.from(rowVec(r)))) : null;
  const cc = clu === "cols" || clu === "both" ? cluster(Array.from({ length: C }, (_, c) => colVec(c))) : null;
  const rows = rc ? rc.order.map((i) => g.rows[i]) : g.rows, cols = cc ? cc.order.map((i) => g.cols[i]) : g.cols;
  R = rows.length;
  const sb = newScene(ctx);
  const top = header(sb, width, spec.title, spec.subtitle);
  const dendW = rc ? 36 : 0, dendH = cc ? 30 : 0;
  const labW = Math.min(110, tickLabelWidth(rows));
  const L = layout({ width, height, top: top + dendH, yTickW: 0, xTickH: bandAxisBottomHeight(cols, (width - 200) / C, 90), legendW: 130, legendH: RAMP_LEGEND_H, rightPad: labW + 6 });
  const plot = { ...L.plot, x: L.plot.x + dendW, w: L.plot.w - dendW };
  const xb = band(cols, [plot.x, plot.x + plot.w], 0.04, 0), yb = band(rows, [plot.y, plot.y + plot.h], R > 60 ? 0 : 0.06, 0);
  let lo = Infinity, hi = -Infinity; for (const v of val) if (isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const stops = zRows ? [th.div[0], th.div[1], th.div[2]] : th.seq;
  if (zRows) { const m = Math.min(3, Math.max(Math.abs(lo), Math.abs(hi))); lo = -m; hi = m; }
  const lut = rampLUT(stops);
  const at = (r: string, c: string) => val[g.rowIdx.get(r)! * C + g.colIdx.get(c)!];
  if (R * C <= LIMITS.svgMarks) {
    for (const r of rows) for (const c of cols) {
      const v = at(r, c); if (!isFinite(v)) continue;
      const h = sb.hit({ title: `${r} in ${c}`, rows: [[title(ctx, vr), fmt(g.value[g.rowIdx.get(r)! * C + g.colIdx.get(c)!])], ...(zRows ? [["row z-score", v.toFixed(2)] as [string, string]] : [])], key: `${r}|${c}` });
      sb.add({ t: "rect", x: xb(c), y: yb(r), w: xb.bandwidth, h: yb.bandwidth, fill: lutHex(lut, (v - lo) / (hi - lo || 1)), hit: h });
    }
  } else {
    const data = new Uint8ClampedArray(C * R * 4);
    rows.forEach((r, ri) => cols.forEach((c, ci) => { const v = at(r, c); const k = Math.round(Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1))) * 255) * 3; const o = (ri * C + ci) * 4; data[o] = lut[k]; data[o + 1] = lut[k + 1]; data[o + 2] = lut[k + 2]; data[o + 3] = isFinite(v) ? 255 : 0; }));
    sb.add({ t: "image", x: plot.x, y: plot.y, w: plot.w, h: plot.h, pixels: { w: C, h: R, data } });
  }
  if (rc) sb.add({ t: "path", d: dendrogram(rc.merges, g.rows.length, (leaf) => yb.center(g.rows[leaf]), dendW - 4, true, plot.x - dendW, 0), stroke: th.muted, sw: 0.9 });
  if (cc) sb.add({ t: "path", d: dendrogram(cc.merges, g.cols.length, (leaf) => xb.center(g.cols[leaf]), dendH - 4, false, 0, plot.y - dendH), stroke: th.muted, sw: 0.9 });
  // row labels on the right (genes), thinned when rows are short
  const stride = Math.max(1, Math.ceil((TYPE.small * 1.1) / yb.step));
  const hl = new Set([...(ctx.view.labels ?? []), ...(ctx.view.search ? [ctx.view.search] : [])].map((s) => s.toUpperCase()));
  rows.forEach((r, i) => { const force = hl.has(r.toUpperCase()); if (i % stride && !force) return; sb.text(plot.x + plot.w + 4, yb.center(r) + TYPE.small * 0.35, r, { size: TYPE.small, fill: force ? th.accent : th.ink2, weight: force ? 600 : 400 }); });
  bandAxisBottom(sb, xb, plot, cols, undefined, 90);
  if (L.legend) rampLegend(sb, L.legend, zRows ? `${title(ctx, vr)} (row z-score)` : title(ctx, vr), stops, [lo, hi], (v) => v.toFixed(1), zRows ? 0 : undefined);
  return { width, height, theme: th, prims: sb.prims, hits: sb.hits, plot, alt: `${spec.title ?? "Heatmap"}: ${R} rows by ${C} columns${rc || cc ? ", clustered" : ""}.`, notes: R * C > LIMITS.svgMarks ? [`${(R * C).toLocaleString()} cells drawn as one image.`] : [], searchable: rows };
}
