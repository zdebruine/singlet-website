import type { PlotSpec, ViewState, FieldRef } from "../spec";
import type { PlotTheme } from "../theme";
import { TYPE } from "../theme";
import { type Table, type Filter, cat, col, filterMask, levelsByCount, value, labelOf, type CatColumn } from "../table";
import { categoricalScale, hexToRgb, rampLUT } from "../colors";
import { quantileExtent } from "../scales";
import { fmt, type Frame, type Hit, type LegendItem, type PointsLayer, SceneBuilder } from "../scene";
import { LIMITS, pointStyle } from "../limits";

export interface Ctx {
  spec: PlotSpec;
  table: Table;
  theme: PlotTheme;
  width: number;
  height: number;
  view: ViewState;
  /** Selected table rows (linked selection); others dim. */
  selected?: Uint8Array | null;
  /** Export render: no hover-only affordances. */
  forExport?: boolean;
}

export type Template = (ctx: Ctx) => Frame;

export const enc = (ctx: Ctx, ch: string, fallback?: string): FieldRef | undefined => {
  const e = (ctx.spec.encoding as Record<string, FieldRef | undefined>)[ch];
  if (e) return e;
  return fallback && ctx.table.columns[fallback] ? { field: fallback } : undefined;
};
/** A required channel: the bound field, else the default column name (a missing column then fails with its name). */
export const req = (ctx: Ctx, ch: string, fallback: string): FieldRef => (ctx.spec.encoding as Record<string, FieldRef | undefined>)[ch] ?? { field: fallback };
export const opt = <T>(ctx: Ctx, key: string, d: T): T => ((ctx.spec.options?.[key] as T | undefined) ?? d);
export const title = (ctx: Ctx, ref: FieldRef | undefined) => (ref ? ref.title ?? labelOf(ctx.table, ref.field) : "");

/** Rows that pass the view's filters and are not switched off in the legend. */
export function rowMask(ctx: Ctx): Uint8Array {
  const m = filterMask(ctx.table, ctx.view.filter as Filter[] | undefined);
  for (const [field, levels] of Object.entries(ctx.view.hidden ?? {})) {
    const c = ctx.table.columns[field];
    if (!c || c.kind !== "cat" || !levels.length) continue;
    const off = new Set(levels); const hid = c.levels.map((l) => off.has(l));
    for (let i = 0; i < ctx.table.n; i++) if (hid[c.codes[i]]) m[i] = 0;
  }
  return m;
}

/** Emphasis per row: 1 = normal, 0 = dimmed (highlight or linked selection active and row not in it). */
export function emphasis(ctx: Ctx): Uint8Array | null {
  const t = ctx.table, h = ctx.view.highlight;
  let e: Uint8Array | null = null;
  if (h && "field" in h && t.columns[h.field]) {
    const c = t.columns[h.field]; e = new Uint8Array(t.n);
    if (c.kind === "cat") { const want = new Set(h.values.map(String)); const ok = c.levels.map((l) => want.has(l)); for (let i = 0; i < t.n; i++) e[i] = ok[c.codes[i]] ? 1 : 0; }
    else { const want = new Set(h.values.map(Number)); for (let i = 0; i < t.n; i++) e[i] = want.has(c.values[i]) ? 1 : 0; }
  } else if (h && "ids" in h && t.ids) {
    const want = new Set(h.ids); e = new Uint8Array(t.n); for (let i = 0; i < t.n; i++) e[i] = want.has(t.ids[i]) ? 1 : 0;
  }
  if (ctx.selected) { if (!e) e = ctx.selected.slice(); else for (let i = 0; i < t.n; i++) e[i] &= ctx.selected[i]; }
  if (e && !e.some((v) => v)) return null; // an emphasis that matches nothing would blank the plot
  return e;
}

export interface RowColors {
  kind: "categorical" | "continuous" | "single";
  /** per-row RGB */
  rgb: Uint8Array;
  legend?: { field: string; title: string; items: LegendItem[] };
  ramp?: { stops: string[]; domain: [number, number]; mid?: number; title: string };
  /** per-row sort key for draw order (higher draws later) */
  order?: Float32Array;
  catCol?: CatColumn;
  colorOf?: (level: string) => string;
}

/**
 * Colors for every row from the color channel: categorical levels get session-fixed slots (most frequent first, the rest folded into
 * Other), numbers get the one-hue ramp, or the diverging ramp centered on zero when the spec asks or the values straddle zero widely.
 */
export function rowColors(ctx: Ctx, ref: FieldRef | undefined, mask: Uint8Array, colorKey?: string): RowColors {
  const t = ctx.table, th = ctx.theme, n = t.n, rgb = new Uint8Array(n * 3);
  if (!ref) { const [r, g, b] = hexToRgb(th.accent); for (let i = 0, j = 0; i < n; i++, j += 3) { rgb[j] = r; rgb[j + 1] = g; rgb[j + 2] = b; } return { kind: "single", rgb }; }
  const c = col(t, ref.field);
  const asCat = c.kind === "cat" || ref.type === "nominal" || ref.type === "ordinal";
  if (asCat) {
    const cc = cat(t, ref.field);
    const lv = levelsByCount(cc, mask);
    const hiddenSet = new Set(ctx.view.hidden?.[ref.field] ?? []);
    // hidden levels keep their slot (they still need a color when switched back on)
    const allLv = levelsByCount(cc);
    const { colors, slots } = categoricalScale(th, colorKey ?? ref.field, allLv.map((l) => l.level));
    const byCode = new Array<string>(cc.levels.length).fill(th.other);
    allLv.forEach((l, i) => (byCode[l.code] = colors[i]));
    const L = cc.levels.length, R = new Uint8Array(L), G = new Uint8Array(L), B = new Uint8Array(L), colored = new Uint8Array(L);
    byCode.forEach((h, k) => { const [r, g, b] = hexToRgb(h); R[k] = r; G[k] = g; B[k] = b; });
    allLv.forEach((l, i) => (colored[l.code] = slots[i] < 0 ? 0 : 1));
    // folded levels draw first; colored levels interleave by a hash of 256-row blocks, so no level buries another while the
    // draw order still reads memory in runs (a per-row hash costs a cache miss per point)
    const order = new Float32Array(n), codes = cc.codes;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const k = codes[i]; rgb[j] = R[k]; rgb[j + 1] = G[k]; rgb[j + 2] = B[k];
      order[i] = colored[k] ? 1 + (Math.imul(i >>> 8, 0x9e3779b1) >>> 22) / 1024 : 0;
    }
    const countByLevel = new Map(lv.map((l) => [l.level, l.count]));
    const items: LegendItem[] = allLv.map((l, i) => ({ field: ref.field, level: l.level, color: colors[i], count: countByLevel.get(l.level) ?? 0, hidden: hiddenSet.has(l.level), folded: slots[i] < 0 }))
      .filter((it) => it.count! > 0 || it.hidden);
    return { kind: "categorical", rgb, order, catCol: cc, legend: { field: ref.field, title: title(ctx, ref), items }, colorOf: (lvl) => byCode[cc.levels.indexOf(lvl)] ?? th.other };
  }
  const v = c.values;
  let [lo, hi] = ref.scale?.domain ?? quantileExtent(v);
  const diverging = ref.palette === "diverging" || (ref.palette !== "sequential" && lo < 0 && hi > 0 && Math.min(-lo, hi) / Math.max(-lo, hi) > 0.25);
  let stops = th.seq, mid: number | undefined;
  if (diverging) { const m = Math.max(Math.abs(lo), Math.abs(hi)); lo = -m; hi = m; mid = 0; stops = [th.div[0], th.div[1], th.div[2]]; }
  const lut = rampLUT(stops), order = new Float32Array(n), span = hi - lo || 1;
  for (let i = 0; i < n; i++) {
    const x = v[i]; const tt = isFinite(x) ? Math.max(0, Math.min(1, (x - lo) / span)) : 0;
    const k = Math.round(tt * 255) * 3; rgb[i * 3] = lut[k]; rgb[i * 3 + 1] = lut[k + 1]; rgb[i * 3 + 2] = lut[k + 2];
    order[i] = diverging ? Math.abs(tt - 0.5) : tt; // strongest values draw on top
  }
  return { kind: "continuous", rgb, order, ramp: { stops, domain: [lo, hi], mid, title: title(ctx, ref) } };
}

/** Build a points layer: draw order by `order` (ascending), alpha from mask and emphasis. */
export function pointsLayer(ctx: Ctx, x: ArrayLike<number>, y: ArrayLike<number>, colors: RowColors, mask: Uint8Array, emph: Uint8Array | null, rOverride?: number): PointsLayer {
  const n = ctx.table.n, ord = colors.order;
  // draw order: bucket each visible row by its key (order plus emphasis), then a counting sort over the buckets keeps this
  // linear for millions of points
  let kmin = Infinity, kmax = -Infinity, visible = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue; visible++;
    const kv = (ord ? ord[i] : 0) + (emph ? emph[i] * 4 : 0); if (kv < kmin) kmin = kv; if (kv > kmax) kmax = kv;
  }
  const st = pointStyle(visible);
  const sorted = new Uint32Array(visible);
  if (visible && kmax > kmin) {
    const NB = 1024, cnt = new Uint32Array(NB + 1), bk = new Uint16Array(n), sc = (NB - 1) / (kmax - kmin);
    for (let i = 0; i < n; i++) {
      if (!mask[i]) continue;
      const b = ((((ord ? ord[i] : 0) + (emph ? emph[i] * 4 : 0)) - kmin) * sc) | 0; bk[i] = b; cnt[b + 1]++;
    }
    for (let b = 0; b < NB; b++) cnt[b + 1] += cnt[b];
    for (let i = 0; i < n; i++) if (mask[i]) sorted[cnt[bk[i]]++] = i;
  } else { let k = 0; for (let i = 0; i < n; i++) if (mask[i]) sorted[k++] = i; }
  const X = new Float32Array(visible), Y = new Float32Array(visible), rgba = new Uint8Array(visible * 4), src = colors.rgb;
  const a = Math.round(st.alpha * 255), ad = Math.round(ctx.theme.dim * 255);
  // points outside a highlight or selection go neutral grey as well as faint: translucent colored points stack back to full color
  const [gr, gg, gb] = hexToRgb(ctx.theme.other);
  for (let k = 0, o = 0; k < visible; k++, o += 4) {
    const i = sorted[k], j = i * 3; X[k] = x[i]; Y[k] = y[i];
    if (emph && !emph[i]) { rgba[o] = gr; rgba[o + 1] = gg; rgba[o + 2] = gb; } else { rgba[o] = src[j]; rgba[o + 1] = src[j + 1]; rgba[o + 2] = src[j + 2]; }
    rgba[o + 3] = emph && !emph[i] ? ad : a;
  }
  return { n: visible, x: X, y: Y, rgba, r: rOverride ?? st.r, rows: sorted, selectable: true };
}

/** Tooltip rows for a table row: id, the bound channels, then up to four other short columns. */
export function rowTip(ctx: Ctx, row: number, channels: string[]): Hit {
  const t = ctx.table; const rows: [string, string][] = [];
  const seen = new Set<string>();
  for (const ch of channels) {
    const ref = (ctx.spec.encoding as Record<string, FieldRef | undefined>)[ch]; if (!ref || seen.has(ref.field) || !t.columns[ref.field]) continue;
    seen.add(ref.field); rows.push([title(ctx, ref), fmt(value(t, ref.field, row))]);
  }
  let extra = 0;
  for (const [k, c] of Object.entries(t.columns)) {
    if (seen.has(k) || extra >= 4 || c.role === "gene") continue;
    if (c.kind === "cat" && c.levels.length > 2000) continue;
    rows.push([labelOf(t, k), fmt(value(t, k, row))]); extra++;
  }
  const id = t.ids?.[row];
  return { title: id ?? `row ${row + 1}`, rows, id, row };
}

export function foldNote(items: LegendItem[] | undefined): string[] {
  const f = items?.filter((i) => i.folded) ?? [];
  return f.length ? [`${f.length} smaller levels share the Other color (${LIMITS.categories} colored levels at most).`] : [];
}

export const newScene = (ctx: Ctx) => { const sb = new SceneBuilder(ctx.theme); sb.add({ t: "rect", x: 0, y: 0, w: ctx.width, h: ctx.height, fill: ctx.theme.bg }); return sb; };
export const LBL = TYPE.label;
