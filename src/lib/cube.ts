/**
 * The answer cube in the browser: every count on the search page, recomputed from the rows the API sent
 * (functions/_shared/cells/cube.ts), so a click on a value, a range or a study changes the numbers without a request.
 *
 * Rows are (sample, cell type, sex, ancestry, cells). A choice is either a value left out of a field (`out`), or a range
 * (age; per-cell UMIs and genes). Each panel counts the cells that pass every other choice, so a value left out still
 * shows what it would add back. Per-cell ranges are not in the rows: `qc` holds, per (sample, cell type, sex), the share
 * of cells inside the ranges, first estimated from a sample of cells and then replaced by the cell index's exact count.
 */
import type { DiseaseNode } from "../../functions/_shared/disease-groups";
import { stageGroups } from "../../functions/_shared/life-stages";
import { chemistryLabel } from "../../functions/_shared/chemistry";
import { ASSAY_BY_CHEMISTRY, EFO_TERMS } from "../../functions/_shared/ontology-fields";
import { acyclicParents } from "../../functions/_shared/cells/ct-tree";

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
  /** the atlas's find-box extras (functions/_shared/cells/atlas-cube.ts): synonyms and ancestors by term id, and the ancestors' labels */
  term_syn?: Record<string, string[]>;
  term_anc?: Record<string, string[]>;
  anc_labels?: Record<string, string>;
  /** per cell type (same order as cell_types): every ancestor id */
  cell_type_anc?: string[][];
  /** names of the terms above a cell type that are not cell types of the atlas (see functions/_shared/cells/atlas-cube.ts) */
  cell_type_above?: Record<string, string[]>;
  /** the organ each tissue rolls up to, by term id: the same roll-up as the `tissue_general` field */
  tissue_organ?: Record<string, string>;
  /** the diseases as a tree: groups, MONDO branches and diseases with others under them (functions/_shared/disease-groups.ts) */
  disease_tree?: DiseaseNode[];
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
  { key: "tissue_general", title: "Organ", level: "sample", source: "from GEO", doc: "/docs/labels#tissue" },
  { key: "sample_source", title: "Sample source", level: "sample", source: "from GEO", doc: "/docs/labels#sample-source" },
  { key: "disease", title: "Disease", level: "sample", source: "from GEO", doc: "/docs/labels#disease" },
  { key: "donor_status", title: "Donor", level: "sample", source: "from GEO", doc: "/docs/labels#donor-status" },
  { key: "sex", title: "Sex", level: "cell", source: "from reads", doc: "/docs/labels#sex" },
  { key: "development_stage", title: "Development stage", level: "sample", source: "from GEO", doc: "/docs/labels#stage" },
  { key: "ancestry", title: "Ancestry", level: "cell", source: "from reads", doc: "/docs/labels#ancestry" },
  { key: "assay", title: "Assay", level: "sample", source: "from reads", doc: "/docs/labels#assay" },
  { key: "assay_stated", title: "Assay family", level: "sample", source: "from the catalog", doc: "/docs/labels#assay" },
  { key: "chemistry", title: "Chemistry", level: "sample", source: "from reads", doc: "/docs/labels#chemistry" },
  { key: "suspension_type", title: "Cells or nuclei", level: "sample", source: "from reads", doc: "/docs/labels#suspension" },
  { key: "perturbation", title: "Perturbation", level: "sample", source: "from GEO", doc: "/docs/labels#treatment" },
  { key: "perturbation_type", title: "Perturbation type", level: "sample", source: "from GEO", doc: "/docs/labels#treatment" },
  { key: "perturbation_agent", title: "Agent", level: "sample", source: "from GEO", doc: "/docs/labels#treatment" },
  { key: "perturbation_role", title: "Control kind", level: "sample", source: "from GEO", doc: "/docs/labels#treatment" },
  { key: "perturbation_dose", title: "Dose", level: "sample", source: "from GEO", doc: "/docs/labels#treatment" },
  { key: "perturbation_duration", title: "Treatment time", level: "sample", source: "from GEO", doc: "/docs/labels#treatment" },
  { key: "time_point", title: "Time point", level: "sample", source: "from GEO", doc: "/docs/labels#time-genotype" },
  { key: "genotype", title: "Genotype", level: "sample", source: "from GEO", doc: "/docs/labels#time-genotype" },
  { key: "donor_ancestry", title: "Ancestry, as stated", level: "sample", source: "from GEO", doc: "/docs/labels#ancestry" },
  { key: "sampled_site_condition", title: "Sampled site", level: "sample", source: "from GEO", doc: "/docs/labels#tumor" },
  { key: "cell_line", title: "Cell line", level: "sample", source: "from GEO", doc: "/docs/labels#cell-line" },
  { key: "tumor_sample_type", title: "Tumor sample", level: "sample", source: "from GEO", doc: "/docs/labels#tumor" },
  { key: "sorted", title: "Sorted population", level: "sample", source: "from GEO", doc: "/docs/labels#sorted" },
  { key: "organism", title: "Species", level: "sample", source: "from GEO", doc: "/docs/labels#species" },
  { key: "sample_size", title: "Cells in the sample", level: "sample", source: "from reads", doc: "/docs/labels#cell-type" },
  { key: "publication", title: "Paper", level: "sample", source: "from PubMed", doc: "/docs/labels#paper" },
  { key: "also_in", title: "Also in", level: "sample", source: "by the paper's DOI", doc: "/docs/labels#paper" },
];

/** Sample fields holding several values per sample: ontology terms, and the multi-valued enum fields (sample source, perturbation, ...). */
export const TERM_FIELDS: Record<string, string> = {
  tissue: "tissue",
  tissue_general: "tissue_general",
  disease: "disease",
  development_stage: "development_stage",
  cell_line: "cell_line",
  sorted: "cell_type",
  assay: "assay_efo",
  sample_source: "sample_source",
  suspension_type: "suspension_type",
  perturbation_type: "perturbation_type",
  perturbation_agent: "perturbation_agent",
  perturbation_role: "perturbation_role",
  perturbation_dose: "perturbation_dose",
  perturbation_duration: "perturbation_duration",
  time_point: "time_point",
  genotype: "genotype",
  donor_ancestry: "ancestry",
  sampled_site_condition: "sampled_site_condition",
  sample_size: "sample_size",
  publication: "publication",
  also_in: "also_in",
};
/** Of those, the ones whose values are keys of a closed list, not ontology ids. */
export const SET_FIELDS = new Set(["sample_source", "suspension_type", "perturbation_type", "perturbation_agent", "perturbation_role", "perturbation_dose", "perturbation_duration", "time_point", "genotype", "sampled_site_condition", "sample_size", "publication", "also_in"]);
const CODE_FIELDS = ["tissue_type", "sample_kind", "donor_status", "tumor_sample_type"] as const; // 0 unknown, else 1 + index
const VOCAB_FIELDS = ["organism", "assay_stated", "chemistry"] as const; // index, or null / -1 unknown

/** Weeks from fertilization to birth, for placing prenatal stages on the age axis (years relative to birth). */
const TERM_WEEKS = 38;
const wpfYears = (w: number) => ((w - TERM_WEEKS) * 7) / 365.25;

/**
 * The age axis in stages, conception to old age: lower edges in years relative to birth (prenatal ages are negative), and the
 * label of each bin. The last bin is open.
 */
export const AGE_BINS: { lo: number; label: string }[] = [
  { lo: wpfYears(0), label: "1st trimester" },
  { lo: wpfYears(13), label: "2nd trimester" },
  { lo: wpfYears(27), label: "3rd trimester" },
  { lo: 0, label: "under 1 y" },
  { lo: 1, label: "1–4 y" },
  { lo: 5, label: "5–11 y" },
  { lo: 12, label: "12–17 y" },
  { lo: 18, label: "18–29 y" },
  { lo: 30, label: "30s" },
  { lo: 40, label: "40s" },
  { lo: 50, label: "50s" },
  { lo: 60, label: "60s" },
  { lo: 70, label: "70s" },
  { lo: 80, label: "80s" },
  { lo: 90, label: "90 and over" },
];
export const AGE_TOP = 130;

/** An age range in words: by stage when it matches the stages ("30s to 50s"), else in years or weeks after fertilization. */
export function ageText([lo, hi]: [number, number]): string {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  const a = AGE_BINS.findIndex((x) => near(x.lo, lo));
  const b = AGE_BINS.findIndex((x, i) => near((AGE_BINS[i + 1]?.lo ?? AGE_TOP) - 1e-6, hi) || near((AGE_BINS[i + 1]?.lo ?? AGE_TOP) - 1, hi));
  if (a >= 0 && b >= a) return a === b ? AGE_BINS[a].label : `${AGE_BINS[a].label} to ${AGE_BINS[b].label}`;
  const one = (v: number) => (v < 0 ? `week ${Math.round((v * 365.25) / 7 + TERM_WEEKS)} after fertilization` : `${+v.toFixed(1)} y`);
  if (hi >= AGE_TOP - 1) return `${one(lo)} and over`;
  if (lo >= 0 && hi >= 0) return `${+lo.toFixed(1)}–${+hi.toFixed(1)} y`;
  return `${one(lo)} to ${one(hi)}`;
}

/** Age in years relative to birth (negative before birth) of a development stage term's label, when the label gives one. */
export function stageAge(label: string): number | null {
  const wpf = /(\d+)(?:st|nd|rd|th) week post-fertilization/i.exec(label);
  if (wpf) return wpfYears(Number(wpf[1]));
  const cs = /^Carnegie stage (\d+)/i.exec(label);
  if (cs) return wpfYears(Math.min(8, (Number(cs[1]) * 8) / 23));
  const eday = /(?:embryonic day|^E)\s?(\d+(?:\.\d+)?)/i.exec(label); // mouse, birth at E19.5
  if (eday) return (Number(eday[1]) - 19.5) / 365.25;
  return null;
}

/** The key of "not recorded" in every sample field. */
export const NONE = -1;

/**
 * The three ways a value can be absent, which a bare "not recorded" runs together: the authors did not say (`unstated`), the
 * question does not apply to the sample (`na`: a cell line field on a tissue sample), or the pipeline looked and could not tell
 * (`uncalled`). `label` is the row's name; `cover` finishes "<field> · ..." on the folded line.
 */
export type AbsenceKind = "unstated" | "na" | "uncalled";
const absent = (kind: AbsenceKind, label: string, cover: string) => ({ kind, label, cover });
export const ABSENCE: Record<string, { kind: AbsenceKind; label: string; cover: string }> = {
  tissue: absent("unstated", "not stated by authors", "recorded for"),
  tissue_general: absent("unstated", "not stated by authors", "recorded for"),
  disease: absent("unstated", "not stated by authors", "recorded for"),
  donor_status: absent("unstated", "not stated by authors", "recorded for"),
  development_stage: absent("unstated", "not stated by authors", "recorded for"),
  sample_source: absent("unstated", "not stated by authors", "recorded for"),
  assay_stated: absent("uncalled", "not called", "called for"),
  organism: absent("unstated", "not stated by authors", "recorded for"),
  perturbation: absent("na", "not a perturbation study", "applies to"),
  perturbation_type: absent("na", "not a perturbation study", "applies to"),
  perturbation_agent: absent("na", "not a perturbation study", "applies to"),
  perturbation_role: absent("na", "not a perturbation study", "applies to"),
  perturbation_dose: absent("unstated", "no dose stated", "recorded for"),
  perturbation_duration: absent("unstated", "no time stated", "recorded for"),
  time_point: absent("unstated", "no time point stated", "recorded for"),
  genotype: absent("unstated", "not stated by authors", "recorded for"),
  donor_ancestry: absent("unstated", "not stated by authors", "recorded for"),
  sampled_site_condition: absent("unstated", "not stated by authors", "recorded for"),
  sample_size: absent("uncalled", "not counted", "called for"),
  publication: absent("unstated", "no paper in PubMed", "recorded for"),
  also_in: absent("unstated", "not in CELLxGENE", "recorded for"),
  cell_line: absent("na", "not a cell line", "applies to"),
  sorted: absent("na", "not a sorted population", "applies to"),
  tumor_sample_type: absent("na", "not a tumor sample", "applies to"),
  sex: absent("uncalled", "not called", "called for"),
  ancestry: absent("uncalled", "not called", "called for"),
  assay: absent("uncalled", "not called", "called for"),
  chemistry: absent("uncalled", "not called", "called for"),
  suspension_type: absent("uncalled", "not called", "called for"),
  cell_type: absent("uncalled", "not called", "called for"),
  age: absent("unstated", "not stated by authors", "recorded for"),
};
/** The disease term for no disease: healthy donors. */
export const HEALTHY = "PATO:0000461";
/** The name of the row for what is missing in a field. */
export const absenceLabel = (field: string) => ABSENCE[field]?.label ?? "not recorded";

export interface Choices {
  /** field -> values left out, i.e. unchecked (local codes; NONE = not recorded) */
  out: Record<string, Set<number>>;
  /** studies left out (local study index) */
  studies: Set<number>;
  /** the only samples in play when a question named samples (null: every sample) */
  keep: Set<number> | null;
  age: [number, number] | null;
  /** the studies' years (GEO public date), inclusive; samples of a study without a year are left out while a range is set */
  year: [number, number] | null;
  /** leave out the samples with no exact age (kept by default, whatever the age range) */
  noAge?: boolean;
  umi: [number, number] | null;
  genes: [number, number] | null;
  /** count samples below the QC bar too */
  low: boolean;
}

export const noChoices = (): Choices => ({ out: {}, studies: new Set(), keep: null, age: null, year: null, umi: null, genes: null, low: false });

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
  /** cells of each call and every call under it (a call listed under two parents counts once in each, and once in their common ancestors) */
  ctTree: Float64Array;
  /** cells of each group of a grouped field (Cube.groupsOf), a sample counted once however many of the group's values it carries */
  groups?: Record<string, Float64Array>;
  /** the same, counting only the samples that carry a checked value of the group, and pass every choice */
  groupsIn?: Record<string, Float64Array>;
  studyRows: StudyRow[];
  age: Hist & { known: number; unknown: number };
  /** cells per study year (one bin a year), passing every other choice */
  year: Hist & { known: number; unknown: number };
  /** cells per sample that pass every choice (local sample index) */
  perSample: Float64Array;
  ms: number;
}

/** The cells each sample keeps, and their totals: the part of a recount a download, a comparison and the studies table need. */
export type Tally = Pick<Recount, "cells" | "samples" | "studies" | "perSample">;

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
  /** each sample's study year (GEO public date), 0 when not known */
  readonly years: Int32Array;
  /** the first and last study year in the atlas */
  readonly yearSpan: [number, number];
  /** development stage terms that place a sample before birth: term code -> age (years relative to birth) */
  readonly prenatal: Map<number, number>;
  readonly qcTier: Uint8Array;
  readonly ctParent: Int32Array;
  /** cell types: children of each call (and of -1, the roots) */
  readonly ctKids: Map<number, number[]>;
  /**
   * cell types listed under more than one parent (multi-parent CL terms): the extra parents of each call, besides `ctParent`. A call
   * is listed under each of them; `ctAlsoKids` is the same, by parent. Empty when the atlas carries no ancestor lists.
   */
  readonly ctAlso: number[][];
  readonly ctAlsoKids: Map<number, number[]>;
  /** every call under each call (itself included), through both kinds of parent */
  readonly ctDesc: Int32Array[];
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
    this.years = Int32Array.from(w.samples.study, (g) => {
      const y = Number(w.studies[g]?.year);
      return y >= 1990 && y <= 2100 ? y : 0;
    });
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const y of this.years) {
      if (!y) continue;
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    this.yearSpan = y0 <= y1 ? [y0, y1] : [0, 0];
    // before birth there is no age in years: the sample's development stage places it, when its label gives weeks
    this.prenatal = new Map();
    (w.terms.development_stage ?? []).forEach(([, label], k) => {
      const a = stageAge(label ?? "");
      if (a !== null && a < 0) this.prenatal.set(k, a);
    });
    if (this.prenatal.size)
      this.sampleCodes.development_stage.forEach((codes, i) => {
        if (!Number.isNaN(this.ages[i])) return;
        for (const k of codes) if (this.prenatal.has(k)) this.ages[i] = this.prenatal.get(k)!;
      });
    this.qcTier = Uint8Array.from((w.samples.qc_tier ?? []) as (number | null)[], (t) => (t ? 1 : 0));
    this.ctParent = acyclicParents(w.cell_types);
    this.ctKids = new Map();
    this.ctParent.forEach((p, i) => this.ctKids.set(p, [...(this.ctKids.get(p) ?? []), i]));
    const nCt = w.cell_types.length;
    this.ctAlso = Array.from({ length: nCt }, () => [] as number[]);
    this.ctAlsoKids = new Map();
    const anc = w.cell_type_anc;
    if (anc?.length === nCt) {
      const local = new Map<string, number>();
      w.cell_types.forEach((t, i) => t.id && local.set(t.id, i));
      const ancSets = anc.map((l) => new Set(l));
      for (let i = 0; i < nCt; i++) {
        // the parents a call has among the calls of the atlas: its nearest ancestors (none of which is an ancestor of another)
        const present = [...ancSets[i]].map((a) => local.get(a)).filter((j): j is number => j !== undefined && j !== i && !(w.cell_types[i].id && ancSets[j].has(w.cell_types[i].id as string)));
        for (const j of present) {
          if (j === this.ctParent[i]) continue;
          const dominated = present.some((o) => o !== j && ancSets[o].has(w.cell_types[j].id as string));
          if (dominated) continue;
          // never under its own descendant: a loop in the display parents would hide both
          let up = j;
          let loop = false;
          for (let n = 0; up >= 0 && n < 64; up = this.ctParent[up], n++) if (up === i) loop = true;
          if (loop) continue;
          this.ctAlso[i].push(j);
          this.ctAlsoKids.set(j, [...(this.ctAlsoKids.get(j) ?? []), i]);
        }
      }
    }
    this.ctDesc = Array.from({ length: nCt }, () => new Int32Array(0));
    const done = new Uint8Array(nCt);
    const descOf = (k: number, depth = 0): Int32Array => {
      if (done[k]) return this.ctDesc[k];
      const set = new Set<number>([k]);
      if (depth < 64) for (const c of [...(this.ctKids.get(k) ?? []), ...(this.ctAlsoKids.get(k) ?? [])]) for (const d of descOf(c, depth + 1)) set.add(d);
      this.ctDesc[k] = Int32Array.from(set);
      done[k] = 1;
      return this.ctDesc[k];
    };
    for (let k = 0; k < nCt; k++) descOf(k);
  }

  private size: Float64Array | null = null;
  /** Every cell of each sample (all its rows), whatever the choices. */
  sampleSize(): Float64Array {
    if (!this.size) {
      this.size = new Float64Array(this.nSamples);
      for (let r = 0; r < this.n; r++) this.size[this.s[r]] += this.cells[r];
    }
    return this.size;
  }

  /** The label of a value of a field. */
  label(field: string, key: number): string {
    if (key === NONE) return absenceLabel(field);
    if (field === "cell_type") return this.w.cell_types[key]?.label ?? "unknown";
    if (field === "sex") return key === 0 ? absenceLabel("sex") : (this.w.sexes[key] ?? "unknown");
    if (field === "ancestry") return key === 0 ? absenceLabel("ancestry") : ancestryLabel(this.w.ancestries[key]?.label ?? "unknown");
    if (TERM_FIELDS[field]) {
      const t = this.w.terms[TERM_FIELDS[field]]?.[key];
      // "normal" is what people look for as healthy donors
      return field === "disease" && t?.[0] === HEALTHY ? "healthy donors (normal)" : (t?.[1] ?? "unknown");
    }
    const list = this.w.vocab[field];
    if (field === "chemistry") return chemistryLabel(list?.[key]) || "unknown";
    return (list?.[key] ?? "unknown").replace(/_/g, " ");
  }

  id(field: string, key: number): string | null {
    if (key === NONE) return null;
    if (field === "cell_type") return this.w.cell_types[key]?.id ?? null;
    if (field === "ancestry") return this.w.ancestries[key]?.id ?? null;
    if (TERM_FIELDS[field]) return this.w.terms[TERM_FIELDS[field]]?.[key]?.[0] ?? null;
    return null;
  }

  /**
   * What a panel's find box matches for a value, besides its label: the id, the synonyms, and where the term sits. A cell type's path
   * is its parents in the tree; another term's is its ancestors (general first). Null where the atlas carries none of it.
   */
  termInfo(field: string, key: number): { id: string | null; syn: string[]; path: string[] } | null {
    if (key === NONE) return null;
    const id = this.id(field, key);
    if (!id) return null;
    // "healthy" is what people ask for; the atlas calls it `normal` (PATO:0000461)
    const syn = id === HEALTHY ? [...new Set([...(this.w.term_syn?.[id] ?? []), "healthy", "healthy donor", "healthy control"])] : [...(this.w.term_syn?.[id] ?? [])];
    let path: string[] = [];
    if (field === "cell_type") {
      // a term above this call that the atlas does not list ("regulatory T cell") has no row to be found by, so its names find the calls under it
      const above = (this.w.cell_type_anc?.[key] ?? []).flatMap((a) => this.w.cell_type_above?.[a] ?? []);
      if (above.length) syn.push(...above.filter((s) => !syn.includes(s)));
      for (let p = this.ctParent[key], n = 0; p >= 0 && n < 12; p = this.ctParent[p], n++) path.unshift(this.w.cell_types[p].label);
    } else {
      // where the panel lists it, when the panel is a tree; otherwise the ontology's terms above it
      const gs = this.groupsOf(field);
      let at = gs.reduce((best, g, i) => (g.id !== id && g.keys.includes(key) && (best < 0 || g.keys.length <= gs[best].keys.length) ? i : best), -1);
      if (at < 0) path = gs.length ? [] : (this.w.term_anc?.[id] ?? []).map((a) => this.w.anc_labels?.[a] ?? a);
      for (; at >= 0; at = gs[at].parent ?? -1) path.unshift(gs[at].label);
    }
    // the pipeline's chemistry codes ("10xv3") find the assay they stand for
    if (field === "assay") syn.push(...Object.entries(ASSAY_BY_CHEMISTRY).flatMap(([code, t]) => (t === id ? [code.toLowerCase()] : [])));
    return { id, syn, path };
  }

  private groupMemo = new Map<string, { id: string | null; label: string; keys: number[]; parent?: number }[]>();
  /**
   * The groups of a field's values, for the panels that list values under headings. Tissue: its values under the organ each lies in
   * (the curated roll-up, `tissue_general`, which the atlas states per tissue), so an organ's count here is the Organ field's. The many
   * UBERON nodes between an organ and a tissue that hold no cells are not listed: only values the atlas has. Empty when the atlas
   * carries no roll-up.
   *
   * Disease: groups, MONDO branches and the diseases under them. Assay: the versions of 10x 3' and 10x 5' under each.
   *
   * Development stage: the HsapDv stages in order of development (functions/_shared/life-stages.ts), each group naming the one it is in.
   */
  groupsOf(field: string): { id: string | null; label: string; keys: number[]; parent?: number }[] {
    const hit = this.groupMemo.get(field);
    if (hit) return hit;
    let out: { id: string | null; label: string; keys: number[]; parent?: number }[] = [];
    const organ = this.w.tissue_organ;
    if (field === "tissue" && organ) {
      const terms = this.w.terms.tissue ?? [];
      out = (this.w.terms.tissue_general ?? [])
        .map(([id, label]) => ({ id, label, keys: terms.flatMap(([t], k) => (organ[t] === id ? [k] : [])) }))
        .filter((g) => g.keys.length);
    }
    if (field === "disease") out = this.w.disease_tree ?? [];
    if (field === "assay") {
      // the versions of a 10x assay under it, as EFO has them; an assay with one version, or none, is a row of its own
      const terms = this.w.terms[TERM_FIELDS.assay] ?? [];
      for (const id of ["EFO:0030003", "EFO:0030004"]) {
        const keys = terms.flatMap(([t], k) => (t === id || EFO_TERMS[t]?.parents.includes(id) ? [k] : []));
        if (keys.length > 1) out.push({ id, label: id === "EFO:0030003" ? "10x 3'" : "10x 5'", keys });
      }
    }
    if (field === "development_stage") out = stageGroups((this.w.terms.development_stage ?? []).map(([id, label], key) => ({ key, id, label })));
    this.groupMemo.set(field, out);
    return out;
  }

  /** A call and every call under it. */
  subtree(i: number): number[] {
    return i >= 0 && this.ctDesc[i] ? [...this.ctDesc[i]] : [i];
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
   * The cells each sample keeps under the choices, and nothing else: what a comparison's groups and the studies table need, at a
   * fraction of a full recount. A left-out study is left out here as in `recount`.
   */
  tally(c: Choices): Tally {
    const S = this.nSamples;
    const gone = this.gone(c);
    const study = this.w.samples.study;
    const set = FIELDS.filter((f) => f.level === "sample" && c.out[f.key]?.size).map((f) => ({ codes: this.sampleCodes[f.key], out: c.out[f.key] }));
    const ok = new Uint8Array(S);
    for (let i = 0; i < S; i++) {
      if (gone[i] || c.studies.has(study[i])) continue;
      const a = this.ages[i];
      if (Number.isNaN(a) ? c.noAge : c.age && !(a >= c.age[0] && a <= c.age[1])) continue;
      const y = this.years[i];
      if (c.year && (!y || y < c.year[0] || y > c.year[1])) continue;
      if (set.every((f) => samplePasses(f.codes[i], f.out))) ok[i] = 1;
    }
    const ctOut = this.ctOutMask(c);
    const sexOut = c.out.sex ?? new Set<number>();
    const ancOut = c.out.ancestry ?? new Set<number>();
    const sexes = Uint8Array.from({ length: 256 }, (_, k) => (sexOut.has(k) ? 1 : 0));
    const ancs = Uint8Array.from({ length: 256 }, (_, k) => (ancOut.has(k) ? 1 : 0));
    const ranged = this.qcBasis !== "none";
    const perSample = new Float64Array(S);
    for (let r = 0; r < this.n; r++) {
      const i = this.s[r];
      if (!ok[i] || ctOut[this.ct[r]] || sexes[this.sex[r]] || ancs[this.anc[r]]) continue;
      perSample[i] += ranged ? this.cells[r] * this.qc[r] : this.cells[r];
    }
    return this.totals(perSample);
  }

  /** The totals of a per-sample count. */
  totals(perSample: Float64Array): Tally {
    let cells = 0;
    let samples = 0;
    const studies = new Set<number>();
    for (let i = 0; i < perSample.length; i++)
      if (perSample[i] > 0) {
        cells += perSample[i];
        samples++;
        studies.add(this.w.samples.study[i]);
      }
    return { cells: Math.round(cells), samples, studies: studies.size, perSample };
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
    const YEAR = STUDY + 2;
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
        if (Number.isNaN(a) ? c.noAge : c.age && !(a >= c.age[0] && a <= c.age[1])) fail(i, AGE);
      }
    if (c.year)
      for (let i = 0; i < S; i++) {
        const y = this.years[i];
        if (!y || y < c.year[0] || y > c.year[1]) fail(i, YEAR);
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
    // a call's tree: the cells of every distinct call under it, so a call listed under two parents is counted once above them
    const ctTree = new Float64Array(nCt);
    for (let k = 0; k < nCt; k++) for (const d of this.ctDesc[k]) ctTree[k] += ctCells[d];
    fields.sex = sorted(this.w.sexes.map((_, k) => ({ key: k, label: this.label("sex", k), id: null, cells: sexCells[k], out: !!sexOut[k] })));
    fields.ancestry = sorted(this.w.ancestries.map((a, k) => ({ key: k, label: this.label("ancestry", k), id: a.id, cells: ancCells[k], out: !!ancOut[k] })));
    const groups: Record<string, Float64Array> = {};
    const groupsIn: Record<string, Float64Array> = {};
    sampleFields.forEach((f, fi) => {
      const sums = new Map<number, number>();
      const codes = this.sampleCodes[f];
      const gs = this.groupsOf(f);
      const members = new Map<number, number[]>();
      gs.forEach((g, gi) => g.keys.forEach((k) => members.set(k, [...(members.get(k) ?? []), gi])));
      const gAll = new Float64Array(gs.length);
      const gIn = new Float64Array(gs.length);
      const seenAll = new Int32Array(gs.length).fill(-1);
      const seenIn = new Int32Array(gs.length).fill(-1);
      const outF = c.out[f];
      for (let i = 0; i < S; i++) {
        const w = nearSample[i];
        if (!w || (sFail[i] !== -1 && sFail[i] !== fi)) continue;
        const cs = codes[i];
        for (let k = 0; k < cs.length; k++) {
          sums.set(cs[k], (sums.get(cs[k]) ?? 0) + w);
          for (const g of members.get(cs[k]) ?? []) {
            if (seenAll[g] !== i) {
              seenAll[g] = i;
              gAll[g] += w;
            }
            if (sFail[i] === -1 && !outF?.has(cs[k]) && seenIn[g] !== i) {
              seenIn[g] = i;
              gIn[g] += w;
            }
          }
        }
      }
      if (gs.length) {
        groups[f] = gAll;
        groupsIn[f] = gIn;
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

    // ages: cells per stage bin passing every other choice
    const binCells = new Array<number>(AGE_BINS.length).fill(0);
    let known = 0;
    let unknown = 0;
    for (let i = 0; i < S; i++) {
      const w = nearSample[i];
      const a = this.ages[i];
      if (!w || (sFail[i] !== -1 && sFail[i] !== AGE)) continue;
      if (Number.isNaN(a)) {
        unknown += w;
        continue;
      }
      let k = AGE_BINS.length - 1;
      while (k > 0 && a < AGE_BINS[k].lo) k--;
      binCells[k] += w;
      known += w;
    }
    const age: Recount["age"] = { lo: AGE_BINS.map((x) => x.lo), cells: binCells, min: AGE_BINS[0].lo, max: AGE_TOP, known, unknown };

    // years: cells per study year passing every other choice
    const [ya, yb] = this.yearSpan;
    const yCells = new Array<number>(ya ? yb - ya + 1 : 0).fill(0);
    let yKnown = 0;
    let yUnknown = 0;
    for (let i = 0; i < S; i++) {
      const w = nearSample[i];
      if (!w || (sFail[i] !== -1 && sFail[i] !== YEAR)) continue;
      const y = this.years[i];
      if (!y) yUnknown += w;
      else {
        yCells[y - ya] += w;
        yKnown += w;
      }
    }
    const year: Recount["year"] = { lo: yCells.map((_, k) => ya + k), cells: yCells, min: ya, max: ya ? yb + 1 : 0, known: yKnown, unknown: yUnknown };

    let samples = 0;
    const studies = new Set<number>();
    for (let i = 0; i < S; i++)
      if (perSample[i] > 0) {
        samples++;
        studies.add(study[i]);
      }
    return { cells: Math.round(total), samples, studies: studies.size, fields, ctOwn: ctCells, ctTree, groups, groupsIn, studyRows, age, year, perSample, ms: performance.now() - t0 };
  }
}

/** What to relax when nothing passes: each kind of choice reset on its own, with the cells it would give, most first. */
export function relaxHints(cube: Cube, c: Choices): { what: string; cells: number; apply: (c: Choices) => Choices }[] {
  const tries: { what: string; apply: (c: Choices) => Choices }[] = [];
  for (const f of FIELDS) if (c.out[f.key]?.size) tries.push({ what: `any ${f.title.toLowerCase()}`, apply: (x) => ({ ...x, out: { ...x.out, [f.key]: new Set() } }) });
  if (c.age || c.noAge) tries.push({ what: "any age", apply: (x) => ({ ...x, age: null, noAge: false }) });
  if (c.year) tries.push({ what: "any year", apply: (x) => ({ ...x, year: null }) });
  if (c.studies.size) tries.push({ what: "every study", apply: (x) => ({ ...x, studies: new Set() }) });
  if (c.keep) tries.push({ what: "every sample", apply: (x) => ({ ...x, keep: null }) });
  if (!c.low) tries.push({ what: "low-QC samples", apply: (x) => ({ ...x, low: true }) });
  return tries
    .map((t) => ({ ...t, cells: cube.recount(t.apply(c)).cells }))
    .filter((t) => t.cells > 0)
    .sort((a, b) => b.cells - a.cells)
    .slice(0, 4);
}

/** What a value is called inside its own group: the sample says lung, and not which part of it. */
const BROAD: Record<string, (label: string) => string> = {
  tissue: (l) => `${l}, part not stated`,
  disease: (l) => `${l}, type not stated`,
  development_stage: () => "no exact age",
  assay: (l) => `${l}, version not stated`,
};
export const broadName = (field: string, label: string): string => BROAD[field]?.(label) ?? label;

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
