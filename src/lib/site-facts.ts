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
  /** Share of cells with a genetic sex call, and with a donor sex recorded in GEO. */
  sexCalled: "94%",
  sexInGeo: "19%",
};

export const CITATION = (year: number) =>
  `DeBruine Lab, Grand Valley State University. singlet.bio: public single-cell RNA-seq studies, reprocessed from raw reads. https://singlet.bio (accessed ${year}).`;

export const DEVELOPED_BY = "Developed by the DeBruine Lab at Grand Valley State University.";
