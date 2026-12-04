/** Interaction helpers that do not depend on React: point picking, lasso and box selection, linked state across panels. */
import type { PointsLayer } from "./scene";

/** Uniform grid over data space for nearest-point hover; built once per layer (1M points in ~30 ms). */
export class PointIndex {
  private cellStart: Uint32Array;
  private items: Uint32Array;
  private gx: number; private gy: number; private x0: number; private y0: number; private cw: number; private ch: number;
  constructor(private layer: PointsLayer) {
    const { x, y, n } = layer;
    let xl = Infinity, xh = -Infinity, yl = Infinity, yh = -Infinity;
    for (let k = 0; k < n; k++) { if (x[k] < xl) xl = x[k]; if (x[k] > xh) xh = x[k]; if (y[k] < yl) yl = y[k]; if (y[k] > yh) yh = y[k]; }
    const side = Math.max(1, Math.round(Math.sqrt(n / 4)));
    this.gx = side; this.gy = side; this.x0 = xl; this.y0 = yl;
    this.cw = (xh - xl || 1) / side; this.ch = (yh - yl || 1) / side;
    const cnt = new Uint32Array(side * side + 1); const cell = new Uint32Array(n);
    for (let k = 0; k < n; k++) { const c = this.cellOf(x[k], y[k]); cell[k] = c; cnt[c + 1]++; }
    for (let i = 0; i < side * side; i++) cnt[i + 1] += cnt[i];
    this.cellStart = cnt.slice(); const fill = cnt.slice(0, side * side); this.items = new Uint32Array(n);
    for (let k = 0; k < n; k++) this.items[fill[cell[k]]++] = k;
  }
  private cellOf(x: number, y: number) { const i = Math.min(this.gx - 1, Math.max(0, Math.floor((x - this.x0) / this.cw))); const j = Math.min(this.gy - 1, Math.max(0, Math.floor((y - this.y0) / this.ch))); return j * this.gx + i; }
  /** Nearest visible point within (rx, ry) data units of (x, y); prefers the topmost (last drawn) on ties. */
  nearest(x: number, y: number, rx: number, ry: number): number {
    const { layer } = this; let best = -1, bd = Infinity;
    const i0 = Math.max(0, Math.floor((x - rx - this.x0) / this.cw)), i1 = Math.min(this.gx - 1, Math.floor((x + rx - this.x0) / this.cw));
    const j0 = Math.max(0, Math.floor((y - ry - this.y0) / this.ch)), j1 = Math.min(this.gy - 1, Math.floor((y + ry - this.y0) / this.ch));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * this.gx + i;
      for (let q = this.cellStart[c]; q < this.cellStart[c + 1]; q++) {
        const k = this.items[q]; if (layer.rgba[k * 4 + 3] < 20) continue;
        const dx = (layer.x[k] - x) / rx, dy = (layer.y[k] - y) / ry, d = dx * dx + dy * dy;
        if (d <= 1 && (d < bd || (d === bd && k > best))) { bd = d; best = k; }
      }
    }
    return best;
  }
}

/** Points (draw positions) inside a polygon given in data coordinates. Even-odd rule, bounding-box prefilter. */
export function lassoSelect(layer: PointsLayer, poly: [number, number][]): number[] {
  if (poly.length < 3) return [];
  let xl = Infinity, xh = -Infinity, yl = Infinity, yh = -Infinity;
  for (const [px, py] of poly) { xl = Math.min(xl, px); xh = Math.max(xh, px); yl = Math.min(yl, py); yh = Math.max(yh, py); }
  const out: number[] = []; const m = poly.length;
  for (let k = 0; k < layer.n; k++) {
    const x = layer.x[k], y = layer.y[k];
    if (x < xl || x > xh || y < yl || y > yh || layer.rgba[k * 4 + 3] === 0) continue;
    let inside = false;
    for (let i = 0, j = m - 1; i < m; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside; }
    if (inside) out.push(k);
  }
  return out;
}
export function boxSelect(layer: PointsLayer, x0: number, x1: number, y0: number, y1: number): number[] {
  const [xl, xh] = x0 < x1 ? [x0, x1] : [x1, x0], [yl, yh] = y0 < y1 ? [y0, y1] : [y1, y0];
  const out: number[] = []; for (let k = 0; k < layer.n; k++) if (layer.rgba[k * 4 + 3] && layer.x[k] >= xl && layer.x[k] <= xh && layer.y[k] >= yl && layer.y[k] <= yh) out.push(k);
  return out;
}

/** A selection the chat can use: the table it came from, row ids and a short description. */
export interface CellSelection { table: string; ids: string[]; rows: number[]; source: string; how: "lasso" | "box" | "legend" | "search"; describe: string }

type Listener<T> = (v: T) => void;
/**
 * Linked state for every panel in a workspace view: the current selection (by table + id) and hidden legend levels per field.
 * Panels on the same table dim what is not selected; panels sharing a field hide the same levels.
 */
export class LinkBus {
  selection: CellSelection | null = null;
  hidden: Record<string, string[]> = {};
  private sel = new Set<Listener<CellSelection | null>>();
  private hid = new Set<Listener<Record<string, string[]>>>();
  onSelection(f: Listener<CellSelection | null>) { this.sel.add(f); return () => { this.sel.delete(f); }; }
  onHidden(f: Listener<Record<string, string[]>>) { this.hid.add(f); return () => { this.hid.delete(f); }; }
  select(s: CellSelection | null) { this.selection = s; for (const f of this.sel) f(s); }
  toggle(field: string, level: string) {
    const cur = new Set(this.hidden[field] ?? []);
    if (cur.has(level)) cur.delete(level); else cur.add(level);
    this.setHidden(field, [...cur]);
  }
  /** Show only `level` (or everything again when it is already the only one shown). */
  isolate(field: string, level: string, all: string[]) {
    const cur = new Set(this.hidden[field] ?? []);
    const alone = all.every((l) => (l === level ? !cur.has(l) : cur.has(l)));
    this.setHidden(field, alone ? [] : all.filter((l) => l !== level));
  }
  setHidden(field: string, levels: string[]) { this.hidden = { ...this.hidden, [field]: levels }; for (const f of this.hid) f(this.hidden); }
}

/** Row mask for a selection on a given table (or null when the selection is on another table). */
export function selectionMask(sel: CellSelection | null, tableName: string, n: number, ids?: ArrayLike<string>): Uint8Array | null {
  if (!sel || !sel.ids.length) return null;
  const m = new Uint8Array(n);
  if (sel.table === tableName) { for (const r of sel.rows) if (r < n) m[r] = 1; return m; }
  if (!ids) return null;
  const want = new Set(sel.ids); let any = false;
  for (let i = 0; i < n; i++) if (want.has(ids[i])) { m[i] = 1; any = true; }
  return any ? m : null;
}
