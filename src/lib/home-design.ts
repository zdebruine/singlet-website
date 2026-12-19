/**
 * The home page's experiment builder (src/components/home/DesignBuilder.tsx): a baseline group of samples set by choosing values of
 * the atlas's variables, and arms that each change one variable of it. This file holds the table the builder counts from, made
 * ahead of time from the atlas the search page loads (src/lib/home-design-make.ts), and the counting.
 *
 * The table has one entry for each study and each kind of sample in it: the sample's values of the variables stated for a sample,
 * and its cells by the sex and the ancestry called for them. A group's samples, cells and studies are counted as the search page
 * counts them: a sample is in a group when it has cells there.
 */

export interface DesignOption {
  label: string;
  /** the names the search page's address knows the value by ("-": not stated) */
  tokens: string[];
}
export interface DesignField {
  /** the search page's field */
  field: string;
  title: string;
  /** called for each cell, not stated for the sample */
  cell?: boolean;
  /** place 0 is "not stated" (or "not called") */
  options: DesignOption[];
}
export interface DesignData {
  built_at: string;
  index_version: string;
  samples: number;
  cells: number;
  studies: number;
  fields: DesignField[];
  /** for each field stated for a sample: the sets of values a sample can have (a place in the field's options each) */
  sets: number[][][];
  /** the kinds of sample: a place in each such field's sets */
  tuples: number[][];
  /** the mixes of called sex and ancestry a sample's cells have: sex * `mix` + ancestry each, both as places in their options */
  patterns: number[][];
  mix: number;
  /** one list for each study; in turn: a kind, a mix, how many samples, and their cells for each part of the mix */
  groups: number[][];
}
/** A group: for each field, the value its samples have (a place in the options), or null for any. */
export type Group = (number | null)[];
/** An arm: the baseline with one field changed. */
export interface Arm {
  f: number;
  v: number;
}
export interface Tally {
  samples: number;
  cells: number;
  studies: number;
  /** which studies */
  held: Uint8Array;
}

export interface DesignTable {
  d: DesignData;
  n: number;
  study: Int32Array;
  tuple: Int32Array;
  pattern: Int32Array;
  count: Int32Array;
  /** where a group's cells start in `cells` */
  at: Int32Array;
  cells: Float64Array;
  sex: number;
  ancestry: number;
  /** the fields stated for a sample, in the order of `sets` */
  stated: number[];
}
export function designTable(d: DesignData): DesignTable {
  let n = 0;
  let parts = 0;
  for (const g of d.groups) for (let i = 0; i < g.length; i += 3 + d.patterns[g[i + 1]].length, n++) parts += d.patterns[g[i + 1]].length;
  const t: DesignTable = { d, n, study: new Int32Array(n), tuple: new Int32Array(n), pattern: new Int32Array(n), count: new Int32Array(n), at: new Int32Array(n + 1), cells: new Float64Array(parts), sex: d.fields.findIndex((f) => f.field === "sex"), ancestry: d.fields.findIndex((f) => f.field === "ancestry"), stated: d.fields.flatMap((f, i) => (f.cell ? [] : [i])) };
  let r = 0;
  let c = 0;
  d.groups.forEach((g, s) => {
    for (let i = 0; i < g.length; r++) {
      const k = d.patterns[g[i + 1]].length;
      t.study[r] = s;
      t.tuple[r] = g[i];
      t.pattern[r] = g[i + 1];
      t.count[r] = g[i + 2];
      t.at[r] = c;
      for (let j = 0; j < k; j++) t.cells[c++] = g[i + 3 + j];
      i += 3 + k;
    }
  });
  t.at[n] = c;
  return t;
}

/** The samples, cells and studies of a group. */
export function tally(t: DesignTable, g: Group): Tally {
  const d = t.d;
  // the kinds of sample that have the group's values
  const kinds = new Uint8Array(d.tuples.length).fill(1);
  t.stated.forEach((f, j) => {
    const v = g[f];
    if (v == null) return;
    const ok = Uint8Array.from(d.sets[j], (set) => (v === 0 ? (set.length ? 0 : 1) : set.includes(v) ? 1 : 0));
    d.tuples.forEach((tu, k) => {
      if (!ok[tu[j]]) kinds[k] = 0;
    });
  });
  // the parts of each mix that have the group's sex and ancestry
  const sex = g[t.sex];
  const anc = g[t.ancestry];
  const parts = d.patterns.map((p) => Uint8Array.from(p, (key) => ((sex == null || Math.floor(key / d.mix) === sex) && (anc == null || key % d.mix === anc) ? 1 : 0)));
  const out: Tally = { samples: 0, cells: 0, studies: 0, held: new Uint8Array(d.groups.length) };
  for (let r = 0; r < t.n; r++) {
    if (!kinds[t.tuple[r]]) continue;
    const part = parts[t.pattern[r]];
    let cells = 0;
    let any = false;
    for (let j = 0; j < part.length; j++)
      if (part[j]) {
        cells += t.cells[t.at[r] + j];
        any = true;
      }
    if (!any) continue;
    out.cells += cells;
    out.samples += t.count[r];
    if (!out.held[t.study[r]]) {
      out.held[t.study[r]] = 1;
      out.studies++;
    }
  }
  return out;
}

/** The baseline with an arm's change. */
export const armGroup = (base: Group, arm: Arm): Group => base.map((v, f) => (f === arm.f ? arm.v : v));

export interface Choice extends Tally {
  v: number;
  label: string;
}
/** The values a field can take while the group's other fields stay: each with the samples it would have, most first, "not stated" last. */
export function choices(t: DesignTable, g: Group, f: number): Choice[] {
  const out: Choice[] = [];
  t.d.fields[f].options.forEach((o, v) => {
    const c = tally(t, armGroup(g, { f, v }));
    if (c.samples > 0) out.push({ v, label: o.label, ...c });
  });
  return out.sort((a, b) => +(a.v === 0) - +(b.v === 0) || b.samples - a.samples || b.cells - a.cells || a.v - b.v);
}

/** How many studies two groups share. */
export const shared = (a: Tally, b: Tally): number => a.held.reduce((n, x, i) => n + (x && b.held[i] ? 1 : 0), 0);

/** The most arms the search page opens for a visitor who is not signed in (functions/_shared/product-limits.ts). */
export const MAX_ARMS = 2;
/** An arm with fewer samples than this is said to be small. */
export const FEW_SAMPLES = 3;

/**
 * The address that opens the design on the search page: the baseline's values as the filters for every group, and each arm as a
 * comparison, A the arm (its one changed value) and B the baseline.
 */
export function designHref(d: DesignData, base: Group, arms: Arm[]): string {
  const p = new URLSearchParams({ f: "1" });
  const tokens = (f: number, v: number) => d.fields[f].options[v].tokens.join("*");
  base.forEach((v, f) => v != null && p.set(d.fields[f].field, tokens(f, v)));
  arms.slice(0, MAX_ARMS).forEach((a, i) => {
    const field = d.fields[a.f].field;
    p.set(`c${i + 1}.a.${field}`, tokens(a.f, a.v));
    const b = base[a.f];
    if (b == null) p.set(`c${i + 1}.b.any`, "1");
    else p.set(`c${i + 1}.b.${field}`, tokens(a.f, b));
  });
  return `/search?${p}`;
}

/** A group in words: its values, in the fields' order. */
export const groupWords = (d: DesignData, g: Group): string[] => g.flatMap((v, f) => (v == null ? [] : [d.fields[f].options[v].label]));
