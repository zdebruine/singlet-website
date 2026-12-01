/**
 * Sample quality control: the one place the thresholds live.
 *
 * Every sample in a published file gets a tier from three numbers the pipeline measured, the median genes
 * detected per cell, the fraction of reads that mapped and the number of cells called:
 *
 *   tier 2, removed: almost no reads map AND almost no genes are detected. These are failed runs, so they are
 *     left out of the catalog entirely (counts, searches, sample lists).
 *   tier 1, low QC: few genes detected OR few reads mapped OR fewer than 20 cells called. singlet's QC found an issue with the sample; proceed
 *     with caution. Hidden from searches, counts and bulk downloads unless the user opts in.
 *   tier 0: everything else.
 *
 * A sample with no measurements is never judged (tier 0). The evidence for these cut points is in
 * docs/DATA-AUDIT.md and docs/QC.md.
 */

/** Bump when a threshold changes, and re-run the tier backfill (schema/022_low_qc.sql) over existing rows. */
export const QC_RULES_VERSION = "2026-12-01";

/** Removed: fraction of reads mapped below this AND median genes per cell below QC_REMOVED_MAX_GENES. */
export const QC_REMOVED_MAX_MAPPING = 0.05;
export const QC_REMOVED_MAX_GENES = 10;
/** Low QC: median genes per cell below this, OR fraction of reads mapped below QC_LOW_MIN_MAPPING. */
export const QC_LOW_MIN_GENES = 30;
export const QC_LOW_MIN_MAPPING = 0.2;
/** Low QC: fewer cells called than this is not a usable single-cell sample (same floor as the campaign's qc_rules.py). */
export const QC_LOW_MIN_CELLS = 20;

const fin = (v: number | null | undefined): number | null => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));

export type QcTier = 0 | 1 | 2;

export function qcTier(medianGenes: number | null | undefined, mappingRate: number | null | undefined, cellsCalled?: number | null): QcTier {
  const g = fin(medianGenes);
  const m = fin(mappingRate);
  const c = fin(cellsCalled);
  if (g != null && m != null && m < QC_REMOVED_MAX_MAPPING && g < QC_REMOVED_MAX_GENES) return 2;
  if ((g != null && g < QC_LOW_MIN_GENES) || (m != null && m < QC_LOW_MIN_MAPPING) || (c != null && c < QC_LOW_MIN_CELLS)) return 1;
  return 0;
}

/** "ok", "low_qc" or "removed", for API output. */
export function qcStatus(medianGenes: number | null | undefined, mappingRate: number | null | undefined, cellsCalled?: number | null): "ok" | "low_qc" | "removed" {
  const t = qcTier(medianGenes, mappingRate, cellsCalled);
  return t === 2 ? "removed" : t === 1 ? "low_qc" : "ok";
}

/** SQL for the same rule over a sample_qc alias, for backfills and reports. */
export const qcTierSql = (a = "q") =>
  `CASE WHEN ${a}.median_genes IS NOT NULL AND ${a}.mapping_rate IS NOT NULL AND ${a}.mapping_rate < ${QC_REMOVED_MAX_MAPPING} AND ${a}.median_genes < ${QC_REMOVED_MAX_GENES} THEN 2
        WHEN ${a}.median_genes < ${QC_LOW_MIN_GENES} OR ${a}.mapping_rate < ${QC_LOW_MIN_MAPPING} OR ${a}.n_cells_called < ${QC_LOW_MIN_CELLS} THEN 1 ELSE 0 END`;

/** What a visitor is told about a flagged sample. */
export const QC_LOW_MESSAGE =
  "singlet's QC algorithms detected an issue with this sample. It is recommended to proceed with caution.";

/** The reasons behind a tier, in plain words, from the same three numbers (wording shared with the campaign's qc_rules.py). */
export function qcReasons(medianGenes: number | null | undefined, mappingRate: number | null | undefined, cellsCalled?: number | null): string[] {
  const out: string[] = [];
  const g = fin(medianGenes);
  const m = fin(mappingRate);
  const c = fin(cellsCalled);
  if (g != null && g < QC_LOW_MIN_GENES) out.push(`median ${Math.round(g)} genes per cell (below ${QC_LOW_MIN_GENES})`);
  if (m != null && m < QC_LOW_MIN_MAPPING) out.push(`${(m * 100).toFixed(1)}% of reads mapped (below ${Math.round(QC_LOW_MIN_MAPPING * 100)}%)`);
  if (c != null && c < QC_LOW_MIN_CELLS) out.push(`${Math.trunc(c)} cells called (below ${QC_LOW_MIN_CELLS})`);
  return out;
}

/**
 * The campaign writes its own verdict into each sample's summary.json (`qc_tier`, `qc_reasons`, `qc_rules_version`), computed with these
 * same thresholds (singlet-agents hpc/clipper/campaign/qc_rules.py, pinned to this file by a test). The catalog keeps it in sample_qc (`qc_tier_campaign`, `qc_reasons`, `qc_rules_version`) and prefers it; a sample
 * without it stays on the two-number rule above.
 */
export interface StoredQc {
  qc_tier_campaign?: number | null;
  qc_reasons?: string | null;
  median_genes?: number | null;
  mapping_rate?: number | null;
  n_cells_called?: number | null;
}

/** A campaign tier read from a summary or a row: 0, 1 or 2, else null. */
export function campaignTier(v: unknown): QcTier | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return n === 0 || n === 1 || n === 2 ? n : null;
}

/** Campaign reasons as stored (a JSON list of strings), or null when absent or malformed. */
export function campaignReasons(v: unknown): string[] | null {
  let a: unknown = v;
  if (typeof v === "string") {
    try {
      a = JSON.parse(v);
    } catch {
      return null;
    }
  }
  return Array.isArray(a) && a.every((x) => typeof x === "string") ? (a as string[]) : null;
}

/** The tier a sample is served under: the campaign's when it wrote one, else the two-number rule. */
export function effectiveTier(r: StoredQc): QcTier {
  return campaignTier(r.qc_tier_campaign) ?? qcTier(r.median_genes, r.mapping_rate, r.n_cells_called);
}

/** The reasons shown for that tier. */
export function effectiveReasons(r: StoredQc): string[] {
  if (campaignTier(r.qc_tier_campaign) != null) return campaignReasons(r.qc_reasons) ?? [];
  return qcReasons(r.median_genes, r.mapping_rate, r.n_cells_called);
}

export function tierStatus(t: QcTier): "ok" | "low_qc" | "removed" {
  return t === 2 ? "removed" : t === 1 ? "low_qc" : "ok";
}

export const QC_RULES = {
  version: QC_RULES_VERSION,
  removed: { max_mapping_rate: QC_REMOVED_MAX_MAPPING, max_median_genes: QC_REMOVED_MAX_GENES },
  low_qc: { min_median_genes: QC_LOW_MIN_GENES, min_mapping_rate: QC_LOW_MIN_MAPPING, min_cells_called: QC_LOW_MIN_CELLS },
} as const;
