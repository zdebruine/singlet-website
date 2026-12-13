/**
 * The answer cube in the browser: every count on the search page, recomputed from the rows the API sent
 * (functions/_shared/cells/cube.ts), so a click on a value, a range or a study changes the numbers without a request.
 *
 * Rows are (sample, cell type, sex, ancestry, cells). A choice is either a value left out of a field (`out`), or a range
 * (age; per-cell UMIs and genes). Each panel counts the cells that pass every other choice, so a value left out still
 * shows what it would add back. Per-cell ranges are not in the rows: `qc` holds, per (sample, cell type, sex), the share
 * of cells inside the ranges, first estimated from a sample of cells and then replaced by the cell index's exact count.
 */

export interface CubeWire {
  v: 1;
  rows: { s: number[]; ct: number[]; sex: number[]; anc: number[]; n: number[] };
  samples: Record<string, unknown[]> & { gsm: string[]; study: number[] };
  studies: { gse: string; title: string | null; year: number | null }[];
  terms: Record<string, [string, string][]>;
  vocab: Record<string, string[]>;
  cell_types: { id: string | null; label: string; parent: number; depth: number }[];
  sexes: string[];
  ancestries: { id: string | null; label: string }[];
  scan: Record<string, unknown> | null;
  index_version: string;
}

/** A field the page shows as a panel of values. `level` says whether a value belongs to a cell or to its sample. */
export interface FieldSpec {
  key: string;
  title: string;
  level: "cell" | "sample";
  /** where the value comes from, as the panel says it */
  source: string;
  doc: string;
}

export const FIELDS: FieldSpec[] = [
  { key: "cell_type", title: "Cell type", level: "cell", source: "from expression", doc: "/docs/labels#cell-type" },
  { key: "tissue", title: "Tissue", level: "sample", source: "from GEO", doc: "/docs/labels#tissue" },
  { key: "tissue_type", title: "Tissue type", level: "sample", source: "from GEO", doc: "/docs/labels#tissue" },
  { key: "sample_kind", title: "Sample kind", level: "sample", source: "from GEO", doc: "/docs/labels#tissue" },
  { key: "disease", title: "Disease", level: "sample", source: "from GEO", doc: "/docs/labels#disease" },
  { key: "donor_status", title: "Donor", level: "sample", source: "from GEO", doc: "/docs/labels#disease" },
  { key: "sex", title: "Sex", level: "cell", source: "from reads", doc: "/docs/labels#sex" },
  { key: "development_stage", title: "Development stage", level: "sample", source: "from GEO", doc: "/docs/labels#development-stage" },
  { key: "ancestry", title: "Ancestry", level: "cell", source: "from reads", doc: "/docs/labels#ancestry" },
  { key: "assay", title: "Assay", level: "sample", source: "from GEO", doc: "/docs/processing#chemistry" },
  { key: "chemistry", title: "Chemistry", level: "sample", source: "from reads", doc: "/docs/processing#chemistry" },
  { key: "perturbation", title: "Perturbation", level: "sample", source: "from GEO", doc: "/docs/labels" },
  { key: "cell_line", title: "Cell line", level: "sample", source: "from GEO", doc: "/docs/labels" },
  { key: "tumor_sample_type", title: "Tumor sample", level: "sample", source: "from GEO", doc: "/docs/labels" },
  { key: "sorted", title: "Sorted population", level: "sample", source: "from GEO", doc: "/docs/labels" },
  { key: "organism", title: "Species", level: "sample", source: "from reads", doc: "/docs/processing" },
];

/** Sample fields holding several terms per sample (GEO text mapped to ontologies). The rest hold one code. */
const TERM_FIELDS: Record<string, string> = { tissue: "tissue", disease: "disease", development_stage: "development_stage", cell_line: "cell_line", sorted: "cell_type" };
const CODE_FIELDS = ["tissue_type", "sample_kind", "donor_status", "tumor_sample_type"] as const; // 0 unknown, else 1 + index
const VOCAB_FIELDS = ["organism", "assay", "chemistry"] as const; // index, or null / -1 unknown

/** The key of "not recorded" in every sample field. */
export const NONE = -1;

export interface Choices {
  /** field -> values left out, i.e. unchecked (local codes; NONE = not recorded) */
  out: Record<string, Set<number>>;
  /** studies left out (local study index) */
  studies: Set<number>;
  /** the only samples in play when a question named samples (null: every sample) */
  keep: Set<number> | null;
  age: [number, number] | null;
  /** leave out the samples with no exact age (kept by default, whatever the age range) */
  noAge?: boolean;
  umi: [number, number] | null;
  genes: [number, number] | null;
  /** count samples below the QC bar too */
  low: boolean;
}

export const noChoices = (): Choices => ({ out: {}, studies: new Set(), keep: null, age: null, umi: null, genes: null, low: false });

export interface Value {
  key: number;
  label: string;
  id: string | null;
  /** cells passing every other choice */
  cells: number;
  /** left out (unchecked) by the visitor */
  out: boolean;
}

export interface StudyRow {
  i: number;
  gse: string;
  title: string | null;
  year: number | null;
  pmid: string | null;
  authors: string | null;
  samples: number;
  cells: number;
  out: boolean;
}

export interface Hist {
  /** bin edges (lo of each bin) and the cells in each, passing every other choice */
  lo: number[];
  cells: number[];
  min: number;
  max: number;
}

export interface Recount {
  cells: number;
  samples: number;
  studies: number;
  fields: Record<string, Value[]>;
  /** cell types: cells of each call passing every other choice (by call), and of its whole subtree */
  ctOwn: Float64Array;
  ctTree: Float64Array;
  studyRows: StudyRow[];
  age: Hist & { known: number; unknown: number };
  /** cells per sample that pass every choice (local sample index) */
  perSample: Float64Array;
  ms: number;
}

type Rows = { s: ArrayLike<number>; ct: ArrayLike<number>; sex: ArrayLike<number>; anc: ArrayLike<number>; n: ArrayLike<number> };
const u32 = (a: ArrayLike<number>) => (a instanceof Uint32Array ? a : Uint32Array.from(a));
const u16 = (a: ArrayLike<number>) => (a instanceof Uint16Array ? a : Uint16Array.from(a));
const u8 = (a: ArrayLike<number>) => (a instanceof Uint8Array ? a : Uint8Array.from(a));

/**
 * Whether a sample with these codes passes a field's choice. Checked values are the ones not in `out`. With "not recorded" left out,
 * a sample passes when any of its values is checked; otherwise it passes unless any of its values is unchecked. Both forms are a
 * filter the API reads (`any` of the checked values, or `not any` of the unchecked), so a download gives what the page counts.
 */
export function samplePasses(codes: Int32Array, out: Set<number>): boolean {
  if (out.has(NONE)) {
    for (let k = 0; k < codes.length; k++) if (codes[k] !== NONE && !out.has(codes[k])) return true;
    return false;
  }
  for (let k = 0; k < codes.length; k++) if (out.has(codes[k])) return false;
  return true;
}

/** The cube, decoded once into typed arrays and per-sample codes. */
export class Cube {
  readonly n: number;
  readonly s: Uint32Array;
  readonly ct: Uint16Array;
  readonly sex: Uint8Array;
  readonly anc: Uint8Array;
  readonly cells: Uint32Array;
  readonly nSamples: number;
  readonly nStudies: number;
  /** field -> per sample, its codes (term fields: several; others: one) */
  readonly sampleCodes: Record<string, Int32Array[]>;
  readonly ages: Float64Array;
  readonly qcTier: Uint8Array;
  readonly ctParent: Int32Array;
  /** cell types: children of each call (and of -1, the roots) */
  readonly ctKids: Map<number, number[]>;
  /** per (row), the share of its cells inside the per-cell ranges (1 when no range is set) */
  qc: Float32Array;
  /** where the per-cell shares come from */
  qcBasis: "none" | "estimate" | "exact" = "none";

  constructor(readonly w: CubeWire) {
    const r = w.rows as unknown as Rows;
    this.n = r.n.length;
    this.s = u32(r.s);
    this.ct = u16(r.ct);
    this.sex = u8(r.sex);
    this.anc = u8(r.anc);
    this.cells = u32(r.n);
    this.nSamples = w.samples.gsm.length;
    this.nStudies = w.studies.length;
    this.qc = new Float32Array(this.n).fill(1);
    this.sampleCodes = {};
    for (const f of Object.keys(TERM_FIELDS)) {
      const col = (w.samples[TERM_FIELDS[f]] ?? []) as number[][];
      this.sampleCodes[f] = Array.from({ length: this.nSamples }, (_, i) => Int32Array.from(col[i]?.length ? col[i] : [NONE]));
    }
    for (const f of CODE_FIELDS) {
      const col = (w.samples[f] ?? []) as (number | null)[];
      this.sampleCodes[f] = Array.from({ length: this.nSamples }, (_, i) => Int32Array.of(col[i] ? (col[i] as number) - 1 : NONE));
    }
    for (const f of VOCAB_FIELDS) {
      const col = (w.samples[f] ?? []) as (number | null)[];
      this.sampleCodes[f] = Array.from({ length: this.nSamples }, (_, i) => Int32Array.of(col[i] == null || (col[i] as number) < 0 ? NONE : (col[i] as number)));
    }
    {
      const col = (w.samples.perturbation ?? []) as (number | null)[];
      const n = w.vocab.perturbation?.length ?? 0;
      this.sampleCodes.perturbation = Array.from({ length: this.nSamples }, (_, i) => {
        const b = col[i] ?? 0;
        const out: number[] = [];
        for (let k = 0; k < n; k++) if (b & (1 << k)) out.push(k);
        return Int32Array.from(out.length ? out : [NONE]);
      });
    }
    this.ages = Float64Array.from((w.samples.age ?? []) as (number | null)[], (a) => (a == null ? NaN : a));
    this.qcTier = Uint8Array.from((w.samples.qc_tier ?? []) as (number | null)[], (t) => (t ? 1 : 0));
    this.ctParent = Int32Array.from(w.cell_types.map((c, i) => (c.parent === i ? -1 : c.parent)));
    this.ctKids = new Map();
    this.ctParent.forEach((p, i) => this.ctKids.set(p, [...(this.ctKids.get(p) ?? []), i]));
  }

  /** The label of a value of a field. */
  label(field: string, key: number): string {
    if (key === NONE) return field === "ancestry" ? "not called" : "not recorded";
    if (field === "cell_type") return this.w.cell_types[key]?.label ?? "unknown";
    if (field === "sex") return key === 0 ? "not called" : (this.w.sexes[key] ?? "unknown");
    if (field === "ancestry") return key === 0 ? "not called" : ancestryLabel(this.w.ancestries[key]?.label ?? "unknown");
    if (TERM_FIELDS[field]) return this.w.terms[TERM_FIELDS[field]]?.[key]?.[1] ?? "unknown";
    const list = this.w.vocab[field];
    return (list?.[key] ?? "unknown").replace(/_/g, " ");
  }

  id(field: string, key: number): string | null {
    if (key === NONE) return null;
    if (field === "cell_type") return this.w.cell_types[key]?.id ?? null;
    if (field === "ancestry") return this.w.ancestries[key]?.id ?? null;
    if (TERM_FIELDS[field]) return this.w.terms[TERM_FIELDS[field]]?.[key]?.[0] ?? null;
    return null;
  }

  /** A call and every call under it. */
  subtree(i: number): number[] {
    const out: number[] = [];
    const walk = (k: number) => {
      out.push(k);
      for (const c of this.ctKids.get(k) ?? []) walk(c);
    };
    walk(i);
    return out;
  }

  /** Cell types left out (unchecked), as a mask by call. */
  ctOutMask(c: Choices): Uint8Array {
    const m = new Uint8Array(this.w.cell_types.length);
    for (const k of c.out.cell_type ?? []) if (k >= 0 && k < m.length) m[k] = 1;
    return m;
  }

  /** Samples out of play whatever the panels say: below the QC bar (unless asked for), or not among the samples a question named. */
  gone(c: Choices): Uint8Array {
    const g = new Uint8Array(this.nSamples);
    for (let i = 0; i < this.nSamples; i++) if ((!c.low && this.qcTier[i]) || (c.keep && !c.keep.has(i))) g[i] = 1;
    return g;
  }

  /**
   * Every count of the page under the visitor's choices. One pass over the rows: a row that fails no choice counts everywhere,
   * a row that fails exactly one counts only in that field's panel (to show what the value would add back).
   */
  recount(c: Choices): Recount {
    const t0 = performance.now();
    const S = this.nSamples;
    const sampleFields = FIELDS.filter((f) => f.level === "sample").map((f) => f.key);
    // per sample: which sample-level choice it fails (-1 none, -2 more than one); field indices into sampleFields, then study, age
    const STUDY = sampleFields.length;
    const AGE = STUDY + 1;
    const gone = this.gone(c);
    const sFail = new Int32Array(S).fill(-1);
    for (let i = 0; i < S; i++) if (gone[i]) sFail[i] = -3;
    const fail = (i: number, f: number) => {
      if (sFail[i] === -3) return;
      sFail[i] = sFail[i] === -1 ? f : -2;
    };
    sampleFields.forEach((f, fi) => {
      const out = c.out[f];
      if (!out?.size) return;
      const codes = this.sampleCodes[f];
      for (let i = 0; i < S; i++) if (!samplePasses(codes[i], out)) fail(i, fi);
    });
    const study = this.w.samples.study;
    if (c.studies.size) for (let i = 0; i < S; i++) if (c.studies.has(study[i])) fail(i, STUDY);
    if (c.age || c.noAge)
      for (let i = 0; i < S; i++) {
        const a = this.ages[i];
        if (!(a >= 0) ? c.noAge : c.age && !(a >= c.age[0] && a <= c.age[1])) fail(i, AGE);
      }

    const ctOut = this.ctOutMask(c);
    const sexOut = new Uint8Array(64);
    for (const k of c.out.sex ?? []) if (k >= 0 && k < 64) sexOut[k] = 1;
    const ancOut = new Uint8Array(64);
    for (const k of c.out.ancestry ?? []) if (k >= 0 && k < 64) ancOut[k] = 1;
    const sOk = new Uint8Array(S); // 0 gone or failing two or more, 1 passing, 2 failing one sample choice
    for (let i = 0; i < S; i++) sOk[i] = sFail[i] === -1 ? 1 : sFail[i] >= 0 ? 2 : 0;
    const nCt = this.w.cell_types.length;
    const ctCells = new Float64Array(nCt);
    const sexCells = new Float64Array(Math.max(this.w.sexes.length, 4));
    const ancCells = new Float64Array(Math.max(this.w.ancestries.length, 64));
    const perSample = new Float64Array(S); // passing every choice
    const nearSample = new Float64Array(S); // passing every cell choice (sample choices counted per field below)
    const qc = this.qc;
    const ranged = this.qcBasis !== "none";
    let total = 0;
    for (let r = 0; r < this.n; r++) {
      const i = this.s[r];
      const ok = sOk[i];
      if (!ok) continue;
      const w = ranged ? this.cells[r] * qc[r] : this.cells[r];
      if (!w) continue;
      const t = this.ct[r];
      const x = this.sex[r];
      const a = this.anc[r];
      const fCt = ctOut[t];
      const fSex = sexOut[x];
      const fAnc = ancOut[a];
      const fS = ok === 2 ? 1 : 0;
      const k = fCt + fSex + fAnc + fS;
      if (k === 0) {
        total += w;
        perSample[i] += w;
        nearSample[i] += w;
        ctCells[t] += w;
        sexCells[x] += w;
        ancCells[a] += w;
      } else if (k === 1) {
        if (fCt) ctCells[t] += w;
        else if (fSex) sexCells[x] += w;
        else if (fAnc) ancCells[a] += w;
        else nearSample[i] += w;
      }
    }

    const fields: Record<string, Value[]> = {};
    const sorted = (vals: Value[]) => vals.filter((v) => v.cells > 0 || v.out).sort((a, b) => b.cells - a.cells);
    fields.cell_type = this.w.cell_types.map((t, i) => ({ key: i, label: t.label, id: t.id, cells: ctCells[i], out: !!ctOut[i] }));
    const ctTree = Float64Array.from(ctCells);
    // children before parents: depth-first post-order from the roots
    const post: number[] = [];
    const walk = (k: number) => {
      for (const ch of this.ctKids.get(k) ?? []) walk(ch);
      if (k >= 0) post.push(k);
    };
    walk(-1);
    for (const k of post) if (this.ctParent[k] >= 0) ctTree[this.ctParent[k]] += ctTree[k];
    fields.sex = sorted(this.w.sexes.map((_, k) => ({ key: k, label: this.label("sex", k), id: null, cells: sexCells[k], out: !!sexOut[k] })));
    fields.ancestry = sorted(this.w.ancestries.map((a, k) => ({ key: k, label: this.label("ancestry", k), id: a.id, cells: ancCells[k], out: !!ancOut[k] })));
    sampleFields.forEach((f, fi) => {
      const sums = new Map<number, number>();
      const codes = this.sampleCodes[f];
      for (let i = 0; i < S; i++) {
        const w = nearSample[i];
        if (!w || (sFail[i] !== -1 && sFail[i] !== fi)) continue;
        const cs = codes[i];
        for (let k = 0; k < cs.length; k++) sums.set(cs[k], (sums.get(cs[k]) ?? 0) + w);
      }
      for (const k of c.out[f] ?? []) if (!sums.has(k)) sums.set(k, 0);
      fields[f] = sorted([...sums].map(([k, cells]) => ({ key: k, label: this.label(f, k), id: this.id(f, k), cells, out: !!c.out[f]?.has(k) })));
    });

    // studies: cells passing every other choice
    const stCells = new Float64Array(this.nStudies);
    const stSamples = new Uint32Array(this.nStudies);
    for (let i = 0; i < S; i++) {
      const w = nearSample[i];
      if (!w || (sFail[i] !== -1 && sFail[i] !== STUDY)) continue;
      stCells[study[i]] += w;
      stSamples[study[i]]++;
    }
    const studyRows: StudyRow[] = [];
    this.w.studies.forEach((s, g) => {
      if (!(stCells[g] > 0) && !c.studies.has(g)) return;
      const x = s as typeof s & { pmid?: string | null; authors?: string | null };
      studyRows.push({ i: g, gse: s.gse, title: s.title, year: s.year, pmid: x.pmid ?? null, authors: x.authors ?? null, samples: stSamples[g], cells: stCells[g], out: c.studies.has(g) });
    });

    // ages: cells per year passing every other choice
    const ageSums = new Map<number, number>();
    let known = 0;
    let unknown = 0;
    let amin = Infinity;
    let amax = -Infinity;
    for (let i = 0; i < S; i++) {
      const w = nearSample[i];
      const a = this.ages[i];
      if (!w || (sFail[i] !== -1 && sFail[i] !== AGE)) continue;
      if (!(a >= 0)) {
        unknown += w;
        continue;
      }
      const y = Math.floor(a);
      ageSums.set(y, (ageSums.get(y) ?? 0) + w);
      known += w;
      amin = Math.min(amin, y);
      amax = Math.max(amax, y);
    }
    const age: Recount["age"] = { lo: [], cells: [], min: amin, max: amax, known, unknown };
    if (known) for (let y = amin; y <= amax; y++) {
      age.lo.push(y);
      age.cells.push(ageSums.get(y) ?? 0);
    }

    let samples = 0;
    const studies = new Set<number>();
    for (let i = 0; i < S; i++)
      if (perSample[i] > 0) {
        samples++;
        studies.add(study[i]);
      }
    return { cells: Math.round(total), samples, studies: studies.size, fields, ctOwn: ctCells, ctTree, studyRows, age, perSample, ms: performance.now() - t0 };
  }
}

export function ancestryLabel(l: string): string {
  return l
    .replace(/ ancestry$/, "")
    .replace(/^Latin or Admixed American$/, "Latin American / admixed")
    .replace(/^admixed$/, "admixed");
}

// ── per-cell ranges ─────────────────────────────────────────────────────────

/** A sample of cells (from the cell index) with their sample, cell type and counts, for the UMI and gene histograms. */
export interface CellSample {
  s: Int32Array; // local sample index, -1 when unknown
  ct: Int32Array; // local cell type, -1 when unknown
  umi: Float64Array;
  genes: Float64Array;
}

/** Log-spaced bin edges from lo to hi. */
export function logBins(lo: number, hi: number, n = 28): number[] {
  const a = Math.log10(Math.max(1, lo));
  const b = Math.log10(Math.max(lo + 1, hi));
  return Array.from({ length: n + 1 }, (_, i) => Math.round(10 ** (a + ((b - a) * i) / n)));
}

/**
 * Histogram of a per-cell value over the cells passing every choice: each sampled cell stands for the cells of its
 * (sample, cell type) in the cube, so studies drawn less in the sample still weigh what they hold.
 */
export function cellHist(cube: Cube, sample: CellSample, rc: Recount, c: Choices, which: "umi" | "genes", edges: number[]): number[] {
  const ctOut = cube.ctOutMask(c);
  // cells per (sample, cell type) passing the other choices; and sampled cells per (sample, cell type)
  const key = (s: number, t: number) => s * 65536 + t;
  const want = new Map<number, number>();
  for (let r = 0; r < cube.n; r++) {
    const i = cube.s[r];
    if (!rc.perSample[i] || ctOut[cube.ct[r]] || c.out.sex?.has(cube.sex[r]) || c.out.ancestry?.has(cube.anc[r])) continue;
    const k = key(i, cube.ct[r]);
    want.set(k, (want.get(k) ?? 0) + cube.cells[r]);
  }
  const got = new Map<number, number>();
  for (let j = 0; j < sample.s.length; j++) {
    const k = key(sample.s[j], sample.ct[j]);
    if (want.has(k)) got.set(k, (got.get(k) ?? 0) + 1);
  }
  let covered = 0;
  let all = 0;
  for (const [k, v] of want) {
    all += v;
    if (got.has(k)) covered += v;
  }
  const scaleUp = covered ? all / covered : 1;
  const vals = sample[which];
  const out = new Array(edges.length - 1).fill(0);
  for (let j = 0; j < sample.s.length; j++) {
    const k = key(sample.s[j], sample.ct[j]);
    const w = want.get(k);
    if (!w) continue;
    const v = vals[j];
    let b = upper(edges, v) - 1;
    if (b < 0) b = 0;
    if (b >= out.length) b = out.length - 1;
    out[b] += (w / got.get(k)!) * scaleUp;
  }
  return out;
}

function upper(a: number[], v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] <= v) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/**
 * Estimated share of each row's cells inside the ranges, from the cell sample: per (sample, cell type) when sampled, else per
 * sample, else over all sampled cells.
 */
export function estimateQc(cube: Cube, sample: CellSample, umi: [number, number] | null, genes: [number, number] | null): Float32Array {
  const q = new Float32Array(cube.n).fill(1);
  if (!umi && !genes) return q;
  const inside = (j: number) => (!umi || (sample.umi[j] >= umi[0] && sample.umi[j] <= umi[1])) && (!genes || (sample.genes[j] >= genes[0] && sample.genes[j] <= genes[1]));
  const by = new Map<number, [number, number]>();
  const bys = new Map<number, [number, number]>();
  let pin = 0;
  for (let j = 0; j < sample.s.length; j++) {
    const ok = inside(j) ? 1 : 0;
    pin += ok;
    const k = sample.s[j] * 65536 + sample.ct[j];
    const a = by.get(k) ?? [0, 0];
    a[0] += ok;
    a[1]++;
    by.set(k, a);
    const b = bys.get(sample.s[j]) ?? [0, 0];
    b[0] += ok;
    b[1]++;
    bys.set(sample.s[j], b);
  }
  const all = sample.s.length ? pin / sample.s.length : 1;
  for (let r = 0; r < cube.n; r++) {
    const a = by.get(cube.s[r] * 65536 + cube.ct[r]);
    const b = bys.get(cube.s[r]);
    q[r] = a && a[1] >= 5 ? a[0] / a[1] : b && b[1] >= 5 ? b[0] / b[1] : all;
  }
  return q;
}

/** Exact shares from a cell-index count grouped by (sample, cell type, sex): passing cells over the cube's cells of that group. */
const SEX_IDS: Record<string, string> = { "PATO:0000383": "female", "PATO:0000384": "male", "PATO:0001340": "ambiguous" };

/** The cube keys sex by label; the cell index answers with PATO ids (and sex_label). */
function sexKey(g: { sex?: string | null; sex_label?: string | null }): string {
  if (g.sex_label) return g.sex_label;
  if (!g.sex) return "unknown";
  return SEX_IDS[g.sex] ?? g.sex;
}

export function exactQc(cube: Cube, groups: { sample?: string; cell_type?: string | null; sex?: string | null; sex_label?: string | null; n_cells: number }[]): Float32Array {
  const sOf = new Map(cube.w.samples.gsm.map((g, i) => [g, i]));
  const ctOf = new Map<string, number>();
  cube.w.cell_types.forEach((t, i) => ctOf.set(t.id ?? "unknown", i));
  const sexOf = new Map(cube.w.sexes.map((l, i) => [l, i]));
  const key = (s: number, t: number, x: number) => (s * 65536 + t) * 8 + x;
  const pass = new Map<number, number>();
  for (const g of groups) {
    const s = sOf.get(g.sample ?? "");
    const t = ctOf.get(g.cell_type ?? "unknown");
    const x = sexOf.get(sexKey(g));
    if (s === undefined || t === undefined || x === undefined) continue;
    pass.set(key(s, t, x), (pass.get(key(s, t, x)) ?? 0) + g.n_cells);
  }
  const all = new Map<number, number>();
  for (let r = 0; r < cube.n; r++) {
    const k = key(cube.s[r], cube.ct[r], cube.sex[r]);
    all.set(k, (all.get(k) ?? 0) + cube.cells[r]);
  }
  const q = new Float32Array(cube.n);
  for (let r = 0; r < cube.n; r++) {
    const k = key(cube.s[r], cube.ct[r], cube.sex[r]);
    q[r] = Math.min(1, (pass.get(k) ?? 0) / (all.get(k) || 1));
  }
  return q;
}

/**
 * Split a download of `target` cells into files of at most `perFile`: samples packed in order, each file asking for its
 * samples' share of the target, so every sample is drawn at about the same rate.
 */
export function planParts(cube: Cube, rc: Recount, target: number, perFile = 10_000, maxSamples = 2000): { gsms: string[]; cells: number; samples: { gsm: string; cells: number }[] }[] {
  const total = rc.cells;
  if (!total) return [];
  const f = Math.min(1, target / total);
  const order = Array.from({ length: cube.nSamples }, (_, i) => i).filter((i) => rc.perSample[i] > 0);
  order.sort((a, b) => cube.w.samples.study[a] - cube.w.samples.study[b] || (cube.w.samples.gsm[a] < cube.w.samples.gsm[b] ? -1 : 1));
  type P = { gsms: string[]; cells: number; samples: { gsm: string; cells: number }[] };
  const parts: P[] = [];
  let cur: P = { gsms: [], cells: 0, samples: [] };
  for (const i of order) {
    const want = rc.perSample[i] * f;
    if (cur.gsms.length && (cur.cells + want > perFile || cur.gsms.length >= maxSamples)) {
      parts.push(cur);
      cur = { gsms: [], cells: 0, samples: [] };
    }
    cur.gsms.push(cube.w.samples.gsm[i]);
    cur.samples.push({ gsm: cube.w.samples.gsm[i], cells: want });
    cur.cells += want;
  }
  if (cur.gsms.length) parts.push(cur);
  return parts.map((p) => ({ ...p, cells: Math.max(1, Math.min(perFile, Math.round(p.cells))) }));
}
