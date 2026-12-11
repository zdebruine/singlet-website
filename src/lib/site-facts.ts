/**
 * Facts the public pages quote that do not come from a live endpoint, each with where it was measured. Live counts
 * (cells, samples, studies) always come from /api/stats, never from here.
 */

/** The study the examples load: the IPF Cell Atlas (lung, idiopathic pulmonary fibrosis and controls). */
export const EXAMPLE_STUDY = "GSE136831";

/** The question the home page's screenshot asks, and what singlet.bio/search answered on 2026-12-10. */
export const DEMO_QUESTION = "T cells in lung from people with idiopathic pulmonary fibrosis";

/** Label agreement, from the atlas's own validation (get_atlas_stats, 2026-12-10). */
export const LABEL_AGREEMENT = {
  /** Share of samples whose genetic sex call agrees with the sex GEO records. */
  sexWithGeo: "98.1%",
  /** Agreement with the authors' own cell-type labels, by level. */
  compartment: "0.84",
  lineage: "0.75",
  /** Previews (functions/_shared/croissant.ts PUBLISHED_ACCURACY): 16 studies of an earlier release, measured once. */
  cellType: "0.43",
  subtype: "0.32",
  /** Share of cells with a genetic sex call, and with a donor sex recorded in GEO. */
  sexCalled: "94%",
  sexInGeo: "19%",
};

/**
 * Measured checks of the labels that are not live, each with its source. The label explorer (src/components/site/LabelExplorer.tsx)
 * shows them; coverage of every label comes live from /api/cells/fields.
 */
export const LABEL_CHECKS = {
  /** Cell calling against published cell lists on 8 reference datasets (public/data/benchmarks/cell-calling.json, conclusion). */
  cellsRecall: [0.91, 1.0] as const,
  cellsPrecision: [0.88, 0.98] as const,
  cellsDatasets: 8,
  /**
   * Genetic ancestry: share of 150 reference samples of known ancestry (MAGE, bulk RNA-seq of 1000 Genomes lines) called correctly at
   * 8 million reads (singlet-agents docs/nm-paper/draft/manuscript.md, Donors, SNPs and ancestry; achievements-inventory.md 1.6).
   */
  ancestryAccuracy: 0.973,
  ancestrySamples: 150,
};

export const CITATION = (year: number) =>
  `DeBruine, Z. J. singlet.bio: public single-cell RNA-seq studies, reprocessed from raw reads. https://singlet.bio (${year}).`;

export const DEVELOPED_BY = "Developed by the DeBruine Lab at Grand Valley State University.";
