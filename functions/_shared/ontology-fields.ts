/**
 * Ontology-backed sample fields (singlet-agents docs/ONTOLOGY_PROPOSAL.md): sample source, assay from the reads (EFO), organ-level
 * tissue (UBERON slim), organism (NCBITaxon), suspension type, perturbation types and the old fields that are now aliases.
 * Pure tables and functions, shared by the cell-search snapshot (cells/sample-facts.ts), the registry (cells/fields.ts), the study
 * search (sample-type-filters.ts) and the backfill (scripts/ontology-fields/build.py mirrors sampleSource).
 */

// ── sample source: one field for what the sample is ─────────────────────────

export const SAMPLE_SOURCES = ["tissue", "primary cell culture", "organoid", "cell line", "stem cell line", "xenograft"] as const;
export type SampleSource = (typeof SAMPLE_SOURCES)[number];
export const SAMPLE_SOURCE_VERSION = "ontology-fields-2026-12-16";

/** CELLxGENE tissue_type of each sample source: xenograft is tissue, a stem-cell line is a cell line. */
export const SOURCE_TO_TISSUE_TYPE: Record<SampleSource, string> = {
  tissue: "tissue",
  "primary cell culture": "primary cell culture",
  organoid: "organoid",
  "cell line": "cell line",
  "stem cell line": "cell line",
  xenograft: "tissue",
};
/** The older sample_kind of each sample source. */
export const SOURCE_TO_SAMPLE_KIND: Record<SampleSource, string> = {
  tissue: "primary",
  "primary cell culture": "primary",
  organoid: "organoid",
  "cell line": "cell_line",
  "stem cell line": "stem_cell",
  xenograft: "xenograft",
};
const KIND_TO_SOURCE: Record<string, SampleSource> = { primary: "tissue", cell_line: "cell line", stem_cell: "stem cell line", organoid: "organoid", xenograft: "xenograft" };

/** Sample source from the two older fields (null when neither is known); the backfill stores the same value with its evidence. */
export function sampleSource(tissueType: string | null | undefined, sampleKind: string | null | undefined): SampleSource | null {
  const tt = tissueType || null;
  const sk = sampleKind || null;
  if (!tt) return sk ? (KIND_TO_SOURCE[sk] ?? null) : null;
  if (tt === "tissue") return !sk || sk === "primary" ? "tissue" : (KIND_TO_SOURCE[sk] ?? "tissue");
  if (tt === "organoid") return "organoid";
  if (tt === "primary cell culture") return "primary cell culture";
  if (tt === "cell line") return sk === "stem_cell" ? "stem cell line" : "cell line";
  return null;
}

/** SQL over sample_property for the study search: the stored sample_source, else the one the older fields give. */
export const SAMPLE_SOURCE_SQL = (gsmCol: string): string => `COALESCE(
  (SELECT p.value FROM sample_property p WHERE p.gsm_id = ${gsmCol} AND p.property = 'sample_source' LIMIT 1),
  (SELECT CASE
     WHEN tt.value = 'tissue' AND sk.value = 'xenograft' THEN 'xenograft'
     WHEN tt.value = 'tissue' AND sk.value = 'stem_cell' THEN 'stem cell line'
     WHEN tt.value = 'tissue' AND sk.value = 'cell_line' THEN 'cell line'
     WHEN tt.value = 'tissue' AND sk.value = 'organoid' THEN 'organoid'
     WHEN tt.value = 'tissue' THEN 'tissue'
     WHEN tt.value = 'cell line' AND sk.value = 'stem_cell' THEN 'stem cell line'
     WHEN tt.value IS NOT NULL THEN tt.value
     WHEN sk.value = 'primary' THEN 'tissue' WHEN sk.value = 'cell_line' THEN 'cell line' WHEN sk.value = 'stem_cell' THEN 'stem cell line'
     ELSE sk.value END
   FROM (SELECT 1) one
   LEFT JOIN sample_property tt ON tt.gsm_id = ${gsmCol} AND tt.property = 'tissue_type'
   LEFT JOIN sample_property sk ON sk.gsm_id = ${gsmCol} AND sk.property = 'sample_kind'))`;

// ── assay from the reads (EFO; labels and parents checked on OLS 2026-12-16) ──

export interface Term {
  label: string;
  parents: string[];
}
export const EFO_TERMS: Record<string, Term> = {
  "EFO:0009899": { label: "10x 3' v2", parents: ["EFO:0030003"] },
  "EFO:0009922": { label: "10x 3' v3", parents: ["EFO:0030003"] },
  "EFO:0022604": { label: "10x 3' v4", parents: ["EFO:0030003"] },
  "EFO:0011025": { label: "10x 5' v1", parents: ["EFO:0030004"] },
  "EFO:0009900": { label: "10x 5' v2", parents: ["EFO:0030004"] },
  "EFO:0022605": { label: "10x 5' v3", parents: ["EFO:0030004"] },
  "EFO:0030003": { label: "10x 3' transcription profiling", parents: ["EFO:0030080"] },
  "EFO:0030004": { label: "10x 5' transcription profiling", parents: ["EFO:0030080"] },
  "EFO:0030080": { label: "10x transcription profiling", parents: ["EFO:0008995"] },
  "EFO:0030059": { label: "10x multiome", parents: ["EFO:0008913", "EFO:0008995"] },
  "EFO:0010961": { label: "Visium Spatial Gene Expression", parents: ["EFO:0008995", "EFO:0030005"] },
  "EFO:0008995": { label: "10x technology", parents: [] },
  "EFO:0008913": { label: "single-cell RNA sequencing", parents: [] },
  "EFO:0030005": { label: "spatial transcriptomics by high-throughput sequencing", parents: [] },
};

/**
 * The engine's chemistry code (sample_qc.protocol, detected from the reads) -> the most specific EFO term the reads prove. 3' v3 and
 * v3.1 share barcode lists, so both are v3 (as CELLxGENE does). 10xv3-5p is a 5' library on the v3 barcode list, which no EFO term
 * names yet, so it takes the 5' parent; 10xv4-5p is GEM-X 5' (EFO "10x 5' v3").
 */
export const ASSAY_BY_CHEMISTRY: Record<string, string> = {
  "10xv2": "EFO:0009899",
  "10xv3": "EFO:0009922",
  "10xv4": "EFO:0022604",
  "10xv1": "EFO:0030003",
  "10xv2-5p": "EFO:0009900",
  "10xv3-5p": "EFO:0030004",
  "10xv4-5p": "EFO:0022605",
  "10x-arc-gex": "EFO:0030059",
  "10x-visium": "EFO:0010961",
};

/** The labels the older `assay` field used (GEO text families), as EFO terms, so old filters keep working. */
export const ASSAY_ALIASES: Record<string, string[]> = {
  "10x 3'": ["EFO:0030003"],
  "10x 5'": ["EFO:0030004"],
  "10x": ["EFO:0030080"],
  "10x (version unconfirmed)": ["EFO:0030059"],
  "10x multiome": ["EFO:0030059"],
  multiome: ["EFO:0030059"],
  spatial: ["EFO:0010961"],
  visium: ["EFO:0010961"],
  "3'": ["EFO:0030003"],
  "5'": ["EFO:0030004"],
};

export function efoAncestors(id: string): string[] {
  const out = new Set<string>();
  const walk = (t: string) => {
    for (const p of EFO_TERMS[t]?.parents ?? []) if (!out.has(p)) { out.add(p); walk(p); }
  };
  walk(id);
  return [...out];
}

// ── organism ────────────────────────────────────────────────────────────────

export const ORGANISM_TAXON: Record<string, string> = {
  "Homo sapiens": "NCBITaxon:9606",
  "Mus musculus": "NCBITaxon:10090",
  "Rattus norvegicus": "NCBITaxon:10116",
  "Macaca mulatta": "NCBITaxon:9544",
  "Macaca fascicularis": "NCBITaxon:9541",
  "Danio rerio": "NCBITaxon:7955",
  "Sus scrofa": "NCBITaxon:9823",
  "Drosophila melanogaster": "NCBITaxon:7227",
  "Callithrix jacchus": "NCBITaxon:9483",
};

// ── organ-level tissue (UBERON slim) ────────────────────────────────────────

/**
 * Organs and systems for browsing, as CELLxGENE's tissue_general. A sample's tissue takes the first entry of this list that is the
 * term itself or one of its ancestors (is_a and part_of), so specific organs come before the organs and systems that contain them.
 * Every id and label was checked against the catalog's UBERON release (ontology_term, 2026-12-16).
 */
export const TISSUE_GENERAL: [string, string][] = [
  ["UBERON:0000966", "retina"],
  ["UBERON:0000970", "eye"],
  ["UBERON:0000955", "brain"],
  ["UBERON:0002240", "spinal cord"],
  ["UBERON:0001021", "nerve"],
  ["UBERON:0002371", "bone marrow"],
  ["UBERON:0000178", "blood"],
  ["UBERON:0000029", "lymph node"],
  ["UBERON:0002106", "spleen"],
  ["UBERON:0002370", "thymus"],
  ["UBERON:0002372", "tonsil"],
  ["UBERON:0003126", "trachea"],
  ["UBERON:0002048", "lung"],
  ["UBERON:0000004", "nose"],
  ["UBERON:0000948", "heart"],
  ["UBERON:0001981", "blood vessel"],
  ["UBERON:0002049", "vasculature"],
  ["UBERON:0002394", "bile duct"],
  ["UBERON:0002110", "gallbladder"],
  ["UBERON:0002107", "liver"],
  ["UBERON:0001264", "pancreas"],
  ["UBERON:0001043", "esophagus"],
  ["UBERON:0000945", "stomach"],
  ["UBERON:0002108", "small intestine"],
  ["UBERON:0001052", "rectum"],
  ["UBERON:0001155", "colon"],
  ["UBERON:0000059", "large intestine"],
  ["UBERON:0000160", "intestine"],
  ["UBERON:0001723", "tongue"],
  ["UBERON:0001044", "salivary gland"],
  ["UBERON:0000167", "oral cavity"],
  ["UBERON:0002113", "kidney"],
  ["UBERON:0001255", "urinary bladder"],
  ["UBERON:0001911", "mammary gland"],
  ["UBERON:0000310", "breast"],
  ["UBERON:0002367", "prostate gland"],
  ["UBERON:0000473", "testis"],
  ["UBERON:0000992", "ovary"],
  ["UBERON:0003889", "fallopian tube"],
  ["UBERON:0000002", "uterine cervix"],
  ["UBERON:0002450", "decidua"],
  ["UBERON:0001987", "placenta"],
  ["UBERON:0000995", "uterus"],
  ["UBERON:0000996", "vagina"],
  ["UBERON:0002331", "umbilical cord"],
  ["UBERON:0001040", "yolk sac"],
  ["UBERON:0000922", "embryo"],
  ["UBERON:0002046", "thyroid gland"],
  ["UBERON:0002369", "adrenal gland"],
  ["UBERON:0000007", "pituitary gland"],
  ["UBERON:0002097", "skin of body"],
  ["UBERON:0001013", "adipose tissue"],
  ["UBERON:0001134", "skeletal muscle tissue"],
  ["UBERON:0002481", "bone tissue"],
  ["UBERON:0001016", "nervous system"],
  ["UBERON:0002390", "hematopoietic system"],
  ["UBERON:0002405", "immune system"],
  ["UBERON:0001004", "respiratory system"],
  ["UBERON:0001007", "digestive system"],
  ["UBERON:0004535", "cardiovascular system"],
  ["UBERON:0001008", "renal system"],
  ["UBERON:0000990", "reproductive system"],
  ["UBERON:0000949", "endocrine system"],
  ["UBERON:0002416", "integumental system"],
  ["UBERON:0002204", "musculoskeletal system"],
  ["UBERON:0002384", "connective tissue"],
  ["UBERON:0000483", "epithelium"],
];
const SLIM_RANK = new Map(TISSUE_GENERAL.map(([id], i) => [id, i]));

/** The organ-level term of a tissue term, from the term and its ancestors; null when none of the slim covers it. */
export function tissueGeneral(term: string, ancestors: readonly string[]): string | null {
  let best: string | null = null;
  let rank = Infinity;
  for (const t of [term, ...ancestors]) {
    const r = SLIM_RANK.get(t);
    if (r !== undefined && r < rank) { rank = r; best = t; }
  }
  return best;
}

// ── suspension type, perturbation ───────────────────────────────────────────

export const SUSPENSION_TYPES = ["cell", "nucleus", "na"] as const;

/**
 * CELLxGENE 7.1.0 suspension_type by assay (the 26-row table of schema.md; read 2026-12-16). Only the entries a reads-proven assay can
 * reach are keyed by EFO id; `anc` lists the spec's own ids a term descends from, since EFO_TERMS holds only the terms we emit.
 * A single allowed value is determined by the assay; two allowed values (10x, Drop-seq, inDrop, SPLiT-seq, sci-RNA-seq3 ...) are
 * not, and the value then comes from the sample's reads or text. Never inferred from silence.
 */
export const SUSPENSION_BY_ASSAY: { ids: string[]; allowed: readonly ("cell" | "nucleus" | "na")[] }[] = [
  { ids: ["EFO:0007045"], allowed: ["nucleus"] }, // ATAC-seq and descendants
  { ids: ["EFO:0008994", "EFO:0030005", "EFO:0010961", "EFO:0008992"], allowed: ["na"] }, // spatial transcriptomics and descendants (Visium), MERFISH
  { ids: ["EFO:0008796", "EFO:0008919", "EFO:0008877", "EFO:0008679", "EFO:0008853", "EFO:0008953", "EFO:0700003", "EFO:0700004", "EFO:0030002"], allowed: ["cell"] }, // MARS-seq, Seq-Well, Quartz-seq, CEL-seq, Patch-seq, STRT-seq, BD Rhapsody, microwell-seq
  { ids: ["EFO:0030080", "EFO:0008722", "EFO:0008780", "EFO:0009919", "EFO:0030028", "EFO:0010010", "EFO:0010184"], allowed: ["cell", "nucleus"] }, // 10x, Drop-seq, inDrop, SPLiT-seq, sci-RNA-seq3, CEL-seq2, Smart-like
];

/** The suspension type the spec fixes for an assay term (and its ancestors), or null where the spec allows more than one or is silent. */
export function suspensionByAssay(term: string, ancestors: readonly string[] = efoAncestors(term)): "cell" | "nucleus" | "na" | null {
  const have = new Set([term, ...ancestors]);
  const hit = SUSPENSION_BY_ASSAY.find((r) => r.ids.some((x) => have.has(x)));
  return hit && hit.allowed.length === 1 ? hit.allowed[0] : null;
}

/** Perturbation types (sample_perturbation.perturbation_type), closed list, with the EFO / OBI anchor of each (checked on OLS). */
export const PERTURBATION_TYPES: Record<string, string | null> = {
  CRISPRko: "EFO:0000510",
  CRISPRi: "EFO:0000510",
  CRISPRa: "EFO:0000510",
  "base editing": "EFO:0022873",
  "siRNA or shRNA": "OBI:0002626",
  overexpression: "EFO:0000510",
  "germline knockout or knock-in": "EFO:0000510",
  "natural genetic variant": "EFO:0004828",
  "small molecule": "EFO:0000369",
  "cytokine or growth factor": "EFO:0000369",
  antibody: "EFO:0000369",
  "cell therapy": null,
  infection: "EFO:0000544",
  vaccine: "EFO:0004292",
  irradiation: "EFO:0000554",
  "other physical": null,
  diet: "EFO:0002755",
  "injury or surgery": "EFO:0002571",
  "co-culture": "OBI:0000153",
  other: null,
};
export const GENETIC_PERTURBATIONS = new Set(["CRISPRko", "CRISPRi", "CRISPRa", "base editing", "siRNA or shRNA", "overexpression", "germline knockout or knock-in", "natural genetic variant"]);
export const PERTURBATION_ROLES = ["perturbed", "vehicle control", "untreated control", "non-targeting guide control", "wild-type control", "mock control"] as const;

/**
 * A natural genetic variant is a genotype the donor was born with, not an intervention, so its rows take no part in
 * perturbation status, modality or the old three-value summary. The rows stay in perturbation_type / role / agent: they are real
 * facts, and where they belong (a genotype axis) is not decided.
 */
export const NOT_AN_INTERVENTION = new Set(["natural genetic variant"]);
const intervention = <T extends { type: string }>(rows: T[]): T[] => rows.filter((r) => !NOT_AN_INTERVENTION.has(r.type));

/** The three-value summary kept from before (deprecated alias of perturbation_status): genetic, else treated, else control (only control rows). */
export function perturbationSummary(all: { type: string; role: string }[]): "genetic" | "treated" | "control" | null {
  const rows = intervention(all);
  if (rows.some((r) => r.role === "perturbed" && GENETIC_PERTURBATIONS.has(r.type))) return "genetic";
  if (rows.some((r) => r.role === "perturbed" && !GENETIC_PERTURBATIONS.has(r.type))) return "treated";
  if (rows.length && rows.every((r) => r.role !== "perturbed")) return "control";
  return null;
}

/**
 * Perturbation status of a sample: the arm it is in, not what each cell received (a pooled Perturb-seq GSM holds perturbed and
 * non-targeting cells together; CELLxGENE's fields are per cell).
 *   perturbed  a row says the sample received an intervention
 *   control    rows say it is a comparator arm and none says it is perturbed
 *   none       no intervention rows, and the study is positively determined to be observational (study_design_class)
 *   null       unknown: no rows in a study not known to be observational. Absent rows are never read as `none`: they mean either
 *              an observational study or an annotator that found nothing, and calling them untreated would put them in control sets.
 */
export const PERTURBATION_STATUSES = ["perturbed", "control", "none"] as const;
export type PerturbationStatus = (typeof PERTURBATION_STATUSES)[number];

export function perturbationStatus(all: { type: string; role: string }[], observational: boolean): PerturbationStatus | null {
  const rows = intervention(all);
  if (rows.some((r) => r.role === "perturbed")) return "perturbed";
  if (rows.length) return "control";
  return observational ? "none" : null;
}

/** Perturbation modality: a grouping of the stored types (all of them stay stored and filterable). */
export const PERTURBATION_MODALITIES = [
  "crispr_ko", "crispri", "crispra", "base_editing", "rnai", "overexpression", "germline_model",
  "chemical", "cytokine_ligand", "antibody", "infection", "vaccine", "physical", "diet", "other",
] as const;
export type PerturbationModality = (typeof PERTURBATION_MODALITIES)[number];

export const MODALITY_BY_TYPE: Record<string, PerturbationModality> = {
  CRISPRko: "crispr_ko",
  CRISPRi: "crispri",
  CRISPRa: "crispra",
  "base editing": "base_editing",
  "siRNA or shRNA": "rnai",
  overexpression: "overexpression",
  "germline knockout or knock-in": "germline_model",
  "small molecule": "chemical",
  "cytokine or growth factor": "cytokine_ligand",
  antibody: "antibody",
  infection: "infection",
  vaccine: "vaccine",
  irradiation: "physical",
  "other physical": "physical",
  diet: "diet",
  "cell therapy": "other",
  "injury or surgery": "other",
  "co-culture": "other",
  other: "other",
};

/** CELLxGENE 7.1.0 perturbation_types (chemical, diet, genetic, protein, temperature) of each modality; null where the schema has no value. */
export const CXG_PERTURBATION_TYPE: Record<PerturbationModality, string | null> = {
  crispr_ko: "genetic", crispri: "genetic", crispra: "genetic", base_editing: "genetic", rnai: "genetic", overexpression: "genetic", germline_model: "genetic",
  chemical: "chemical", cytokine_ligand: "protein", antibody: "protein", diet: "diet",
  infection: null, vaccine: null, physical: null, other: null,
};

/** Modalities of a sample's rows (natural genetic variants have none), in list order. */
export function perturbationModalities(rows: { type: string }[]): PerturbationModality[] {
  const have = new Set(intervention(rows).map((r) => MODALITY_BY_TYPE[r.type]).filter(Boolean));
  return PERTURBATION_MODALITIES.filter((m) => have.has(m));
}

/** The CELLxGENE perturbation_types of a set of modalities, joined as that schema writes a multi-value cell. */
export function cxgPerturbationTypes(modalities: readonly PerturbationModality[]): string {
  return [...new Set(modalities.map((m) => CXG_PERTURBATION_TYPE[m]).filter((x): x is string => !!x))].sort().join(" || ");
}

// ── curated designs ─────────────────────────────────────────────────────────

/** Factor types of the curated study designs (design_factor.type). */
export const DESIGN_FACTOR_TYPES = ["treatment", "disease", "genetic", "tissue_site", "time", "prep_tech", "cell_fraction", "differentiation_stage", "tumor_normal", "infection", "severity_stage", "age", "response", "sex", "other"] as const;
