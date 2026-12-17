/**
 * What the atlas holds and how well its sex call holds up, worded once for the site, the API and the MCP server. Dependency-free, so the
 * pages in src/ import it too. Counts of cells, samples and studies never belong here: they come live from ./stats-core.
 */

/**
 * Scope, checked 2026-12-16 against D1: all 23,609 samples in files are human (gsm.organism_primary), mapped to GRCh38-2024-A
 * (sample_qc.reference_build), and their chemistries (sample_qc.protocol) are 10x 3′ v2 to v4, 5′ v2 and v3, Multiome and Visium.
 * Edit these two lines when the first study of another species or assay is published.
 */
export const ATLAS_SPECIES = "human";
export const ATLAS_ASSAYS = "10x Genomics 3′ and 5′ gene expression, Multiome and Visium";

/**
 * Chromosomal sex against the sex each sample's GEO record states: public/data/benchmarks/curation-sex.json (2026-12-16). Of 4,292 samples
 * with a stated sex and a decisive call (at least 90% of at least 50 sexed cells), 141 are called the opposite sex.
 */
export const SEX_CHECK = { samples: 4292, opposite: 141, agree_pct: "96.7%", opposite_pct: "3.3%", date: "2026-12-16" } as const;

/**
 * Female cell lines, checked 2026-12-16: sample_term cell_line against the line's sex in Cellosaurus. Of 727 usable samples of 105 female lines
 * with a sex call, 372 are called male; of 568 samples of 85 male lines, 19 are called female.
 */
export const SEX_CELL_LINES = { female_samples: 727, female_called_male: 372, male_samples: 568, male_called_female: 19, date: "2026-12-16" } as const;

export const SEX_CHECK_TEXT = `The sample-level call matches the sex the GEO record states for ${SEX_CHECK.agree_pct} of ${SEX_CHECK.samples.toLocaleString("en-US")} samples that have both; ${SEX_CHECK.opposite_pct} are called the opposite sex, and either source can be wrong.`;
export const SEX_CELL_LINE_TEXT =
  "The sex call is unreliable for female cell lines: cultured lines often lose XIST expression, and about half of the samples with a call are called male. For a cell line, use the sex in its Cellosaurus record.";
