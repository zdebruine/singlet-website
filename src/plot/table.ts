/** Columnar tables: the only data shape templates read. Built from result rows (JSON) or from a binary column file. */

export type NumColumn = { kind: "num"; values: ArrayLike<number>; label?: string; role?: string };
export type CatColumn = { kind: "cat"; codes: ArrayLike<number>; levels: string[]; label?: string; role?: string };
export type Column = NumColumn | CatColumn;

export interface Table {
  name: string;
  n: number;
  columns: Record<string, Column>;
  /** Stable row ids (cells, genes); selections return these. */
  ids?: ArrayLike<string>;
  meta?: Record<string, unknown>;
}

type Row = Record<string, unknown>;

export function fromRows(name: string, rows: Row[], opts: { id?: string; meta?: Record<string, unknown> } = {}): Table {
  const n = rows.length;
  const keys = new Set<string>();
  for (let i = 0; i < Math.min(n, 200); i++) for (const k of Object.keys(rows[i])) keys.add(k);
  const columns: Record<string, Column> = {};
  for (const k of keys) {
    let numeric = true;
    for (let i = 0; i < n; i++) { const v = rows[i][k]; if (v !== null && v !== undefined && v !== "" && typeof v !== "number") { numeric = false; break; } }
    if (numeric) {
      const a = new Float64Array(n);
      for (let i = 0; i < n; i++) { const v = rows[i][k]; a[i] = typeof v === "number" ? v : NaN; }
      columns[k] = { kind: "num", values: a };
    } else {
      const counts = new Map<string, number>();
      const s = rows.map((r) => (r[k] === null || r[k] === undefined ? "" : String(r[k])));
      for (const v of s) counts.set(v, (counts.get(v) ?? 0) + 1);
      const levels = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || a.localeCompare(b));
      const idx = new Map(levels.map((l, i) => [l, i]));
      columns[k] = { kind: "cat", codes: Uint32Array.from(s, (v) => idx.get(v)!), levels };
    }
  }
  const ids = opts.id && columns[opts.id] ? rows.map((r) => String(r[opts.id!])) : undefined;
  return { name, n, columns, ids, meta: opts.meta };
}

export interface BinaryManifest {
  n: number;
  ids?: string[];
  columns: { name: string; type: "f32" | "u8" | "u16"; offset: number; levels?: string[]; scale?: number; label?: string; role?: string }[];
  [k: string]: unknown;
}

/** Columns stored back to back in one buffer (scripts/plot-gallery/build-examples.mjs writes this layout). */
export function fromBinary(name: string, m: BinaryManifest, buf: ArrayBuffer): Table {
  const columns: Record<string, Column> = {};
  for (const c of m.columns) {
    if (c.type === "f32") columns[c.name] = { kind: "num", values: new Float32Array(buf, c.offset, m.n), label: c.label, role: c.role };
    else {
      const raw = c.type === "u8" ? new Uint8Array(buf, c.offset, m.n) : new Uint16Array(buf, c.offset, m.n);
      if (c.levels) columns[c.name] = { kind: "cat", codes: raw, levels: c.levels, label: c.label, role: c.role };
      else { const f = new Float32Array(m.n); const s = c.scale ?? 1; for (let i = 0; i < m.n; i++) f[i] = raw[i] * s; columns[c.name] = { kind: "num", values: f, label: c.label, role: c.role }; }
    }
  }
  return { name, n: m.n, columns, ids: m.ids, meta: m as unknown as Record<string, unknown> };
}

export function col(t: Table, field: string): Column {
  const c = t.columns[field];
  if (!c) throw new Error(`column "${field}" is not in table "${t.name}" (has: ${Object.keys(t.columns).slice(0, 12).join(", ")})`);
  return c;
}
export function num(t: Table, field: string): ArrayLike<number> {
  const c = col(t, field);
  if (c.kind !== "num") throw new Error(`column "${field}" is categorical; a number is needed`);
  return c.values;
}
export function cat(t: Table, field: string): CatColumn {
  const c = col(t, field);
  if (c.kind === "cat") return c;
  // numbers used as categories (e.g. cluster ids)
  const counts = new Map<string, number>(); const s: string[] = [];
  for (let i = 0; i < t.n; i++) { const v = String(c.values[i]); s.push(v); counts.set(v, (counts.get(v) ?? 0) + 1); }
  const levels = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
  const idx = new Map(levels.map((l, i) => [l, i]));
  return { kind: "cat", codes: Uint32Array.from(s, (v) => idx.get(v)!), levels };
}
export function value(t: Table, field: string, i: number): string | number {
  const c = t.columns[field];
  if (!c) return "";
  return c.kind === "num" ? c.values[i] : c.levels[c.codes[i]];
}
export const labelOf = (t: Table, field: string) => t.columns[field]?.label ?? field.replace(/_/g, " ");

/** Levels ordered by how many rows carry them (respecting an optional row mask). */
export function levelsByCount(c: CatColumn, mask?: Uint8Array): { level: string; code: number; count: number }[] {
  const cnt = new Float64Array(c.levels.length);
  for (let i = 0; i < c.codes.length; i++) if (!mask || mask[i]) cnt[c.codes[i]]++;
  return c.levels.map((level, code) => ({ level, code, count: cnt[code] })).filter((l) => l.count > 0).sort((a, b) => b.count - a.count);
}

export interface Filter { field: string; oneOf?: (string | number)[]; range?: [number | null, number | null]; exclude?: (string | number)[] }

export function filterMask(t: Table, filters: Filter[] = []): Uint8Array {
  const m = new Uint8Array(t.n).fill(1);
  for (const f of filters) {
    const c = t.columns[f.field];
    if (!c) continue;
    if (c.kind === "cat") {
      const keep = f.oneOf ? new Set(f.oneOf.map(String)) : null, drop = f.exclude ? new Set(f.exclude.map(String)) : null;
      const ok = c.levels.map((l) => (!keep || keep.has(l)) && (!drop || !drop.has(l)));
      for (let i = 0; i < t.n; i++) if (!ok[c.codes[i]]) m[i] = 0;
    } else {
      const lo = f.range?.[0] ?? -Infinity, hi = f.range?.[1] ?? Infinity;
      const keep = f.oneOf ? new Set(f.oneOf.map(Number)) : null;
      for (let i = 0; i < t.n; i++) { const v = c.values[i]; if (!(v >= lo && v <= hi) || (keep && !keep.has(v))) m[i] = 0; }
    }
  }
  return m;
}
