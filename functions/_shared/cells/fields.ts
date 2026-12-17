/**
 * The cell-search vocabulary: every filter cell search answers, at which level it applies, its ontology, and where its values come from.
 * GET /api/cells/fields serves this list with live coverage, so the vocabulary describes itself.
 */
export type FieldLevel = "cell" | "sample" | "study";
export type FieldKind = "ontology" | "enum" | "number" | "accession" | "boolean";

export interface FieldDef {
  name: string;
  level: FieldLevel;
  kind: FieldKind;
  ontology?: string[];
  /** enum values (fixed vocabularies) */
  values?: readonly string[];
  unit?: string;
  description: string;
  source: string;
  /** a per-cell numeric range that needs the cell index's row scan (counts from the data Worker; AND-only) */
  rowScan?: boolean;
  aliases?: string[];
}

export const FIELDS: FieldDef[] = [
  // ── per cell: the .s1 labeller's calls, from the atlas cell index summary
  {
    name: "cell_type",
    level: "cell",
    kind: "ontology",
    ontology: ["CL", "Cellosaurus"],
    description:
      "Cell Ontology cell type called for the cell from its expression; a term matches its descendants (T cell finds CD4 and CD8 T cells). Cells of a cell-line sample carry the line instead (Cellosaurus id and name, e.g. CVCL_0004 K-562), each line under CL:0000010 cultured cell: the labeller was trained on primary tissue and is unreliable on cultured lines.",
    source: "atlas cell index (cell_type, with each term's CL ancestors)",
    aliases: ["cell_type_label", "celltype"],
  },
  {
    name: "sex",
    level: "cell",
    kind: "enum",
    ontology: ["PATO"],
    values: ["female", "male", "ambiguous", "unknown"],
    description: "Chromosomal sex called per cell from XIST and chrY expression (PATO:0000383 female, PATO:0000384 male).",
    source: "atlas cell index (sex)",
    aliases: ["sex_genetic", "chromosomal_sex"],
  },
  {
    name: "ancestry",
    level: "cell",
    kind: "ontology",
    ontology: ["HANCESTRO"],
    description: "Genetic ancestry group inferred per donor from its reads, carried by each of its cells (human donors with enough covered sites; HANCESTRO children of HANCESTRO:0004). Genotypes are never served.",
    source: "atlas cell index (ancestry)",
    aliases: ["ancestry_genetic", "genetic_ancestry"],
  },
  { name: "n_umi", level: "cell", kind: "number", unit: "UMIs", description: "UMIs of the cell (exon + intron).", source: "atlas cell index rows (data Worker row scan)", rowScan: true },
  { name: "n_genes", level: "cell", kind: "number", unit: "genes", description: "Genes detected in the cell (exon).", source: "atlas cell index rows (data Worker row scan)", rowScan: true },
  // ── per sample
  {
    name: "tissue",
    level: "sample",
    kind: "ontology",
    ontology: ["UBERON"],
    description: "Tissue of the sample (UBERON, mapped from GEO); a term matches its is_a and part_of descendants.",
    source: "D1 sample_term (attr tissue)",
  },
  {
    name: "disease",
    level: "sample",
    kind: "ontology",
    ontology: ["MONDO", "PATO"],
    description: "Disease of the donor (MONDO; PATO:0000461 normal for healthy donors), mapped from GEO.",
    source: "D1 sample_term (attr disease)",
  },
  {
    name: "development_stage",
    level: "sample",
    kind: "ontology",
    ontology: ["HsapDv", "MmusDv"],
    description: "Developmental stage of the donor (HsapDv human, MmusDv mouse), mapped from GEO age and life-stage fields. A sample with an exact age carries that term alone; a broad stage (\"adult stage\") matches every age in it.",
    source: "D1 sample_term (attr development_stage)",
    aliases: ["stage", "life_stage"],
  },
  { name: "age_years", level: "sample", kind: "number", unit: "years", description: "Donor age as written in GEO, converted to years.", source: "D1 sample_attr (attr age, source geo)", aliases: ["age"] },
  {
    name: "donor_sex",
    level: "sample",
    kind: "ontology",
    ontology: ["PATO"],
    description: "Sex the authors recorded for the sample in GEO (PATO). Per-cell chromosomal sex is `sex`.",
    source: "D1 sample_term (attr sex)",
    aliases: ["author_sex"],
  },
  {
    name: "donor_ancestry",
    level: "sample",
    kind: "ontology",
    ontology: ["HANCESTRO"],
    description: "Ancestry or ethnicity the authors recorded in GEO (HANCESTRO). Per-cell genetic ancestry is `ancestry`.",
    source: "D1 sample_term (attr ancestry)",
    aliases: ["author_ancestry"],
  },
  {
    name: "sorted_cell_type",
    level: "sample",
    kind: "ontology",
    ontology: ["CL"],
    description: "Cell population the authors sorted or enriched (GEO cell type field, CL).",
    source: "D1 sample_term (attr cell_type)",
    aliases: ["author_cell_type"],
  },
  {
    name: "organism",
    level: "sample",
    kind: "enum",
    ontology: ["NCBITaxon"],
    description: "Primary organism of the sample (scientific name; each value carries its NCBITaxon id, e.g. NCBITaxon:9606 Homo sapiens).",
    source: "D1 gsm.organism_primary (GEO and ENA)",
    aliases: ["organism_ontology_term_id"],
  },
  {
    name: "assay",
    level: "sample",
    kind: "ontology",
    ontology: ["EFO"],
    description:
      "Assay as the reads prove it: the EFO term of the chemistry the pipeline detected (10x 3' v2 / v3 / v4, 10x 5' v2 / v3, 10x multiome, Visium), as CELLxGENE's assay. A term matches its children, so \"10x 3' transcription profiling\" (or the older label \"10x 3'\") finds every 3' version. The family on the catalog record is assay_stated.",
    source: "pipeline: sample_qc.protocol mapped to EFO (ids and parents checked on OLS 2026-12-16)",
    aliases: ["assay_ontology_term_id", "assay_family"],
  },
  { name: "assay_stated", level: "sample", kind: "enum", description: "Assay family on the sample's catalog record (10x 3', 10x 5', ...). Mostly the chemistry detected from the reads, in family form, so it is not an independent record of what the authors stated. Use `assay`.", source: "D1 gsm.assay_family" },
  { name: "chemistry", level: "sample", kind: "enum", description: "Chemistry the pipeline detected from the reads (10xv2, 10xv3, ...).", source: "D1 sample_qc.protocol", aliases: ["protocol"] },
  {
    name: "tissue_general",
    level: "sample",
    kind: "ontology",
    ontology: ["UBERON"],
    description: "Organ or system of the sample's tissue (UBERON), from a fixed list of about 65 organs and systems: the most specific of them that contains the tissue term (upper lobe of left lung -> lung). As CELLxGENE's tissue_general; replaces tissue_group for browsing.",
    source: "computed from tissue and the UBERON closure (functions/_shared/ontology-fields.ts TISSUE_GENERAL)",
    aliases: ["organ"],
  },
  { name: "tissue_group", level: "sample", kind: "enum", description: "Older hand-made tissue group of the catalog search, kept for existing queries. tissue_general is the ontology-backed replacement.", source: "D1 gsm.tissue_group" },
  { name: "disease_group", level: "sample", kind: "enum", description: "Coarse disease group of the catalog search.", source: "D1 gsm.disease_group" },
  { name: "donor_status", level: "sample", kind: "enum", values: ["healthy", "diseased"], description: "Healthy (disease PATO:0000461 normal, from explicit text such as \"healthy donor\") or diseased (a MONDO disease term) donor, as CELLxGENE's disease field. Never inferred from silence.", source: "D1 sample_property", aliases: ["disease_status"] },
  {
    name: "perturbation_status",
    level: "sample",
    kind: "enum",
    values: ["perturbed", "control", "none"],
    description:
      "The arm the sample is in, read from its perturbation rows. perturbed: a row says it received an intervention. control: it has control rows and no perturbed row. none: the sample's study is positively determined to be observational, so there is no intervention to be a control for (not \"untreated control\"). unknown (a sample with none of these): no rows, in a study not known to be observational; this holds most of the atlas and is never read as none or control, so a recall miss does not become a claim that cells are untreated. A natural genetic variant is a genotype, not an intervention, and does not count. Status is the sample's, not the cell's: a pooled Perturb-seq sample holds perturbed and non-targeting cells under one status, where CELLxGENE's equivalent fields are per cell.",
    source: "computed from D1 sample_perturbation rows; none from D1 study_design_class (observational)",
  },
  {
    name: "perturbation",
    level: "sample",
    kind: "enum",
    values: ["treated", "genetic", "control"],
    description: "Deprecated: use perturbation_status (with perturbation_modality). Three-value summary of the sample's perturbations: genetic (CRISPR, RNAi, overexpression, engineered knockout), treated (any other agent) or control (only control rows). Natural genetic variants do not count. Computed from perturbation_type and perturbation_role where a sample has rows.",
    source: "D1 sample_perturbation, else sample_property",
  },
  {
    name: "perturbation_modality",
    level: "sample",
    kind: "enum",
    values: ["crispr_ko", "crispri", "crispra", "base_editing", "rnai", "overexpression", "germline_model", "chemical", "cytokine_ligand", "antibody", "infection", "vaccine", "physical", "diet", "other"],
    description: "Grouping of perturbation_type, which stays available at the finer grain: CRISPRko crispr_ko, CRISPRi crispri, CRISPRa crispra, base editing, siRNA or shRNA rnai, overexpression, germline knockout or knock-in germline_model, small molecule chemical, cytokine or growth factor cytokine_ligand, antibody, infection, vaccine, irradiation and other physical physical, diet; cell therapy, injury or surgery, co-culture and other are other. A sample with several agents carries several. For CELLxGENE export, genetic modalities are genetic, chemical chemical, cytokine_ligand and antibody protein, diet diet; the rest have no value there.",
    source: "computed from D1 sample_perturbation.perturbation_type",
  },
  {
    name: "perturbation_type",
    level: "sample",
    kind: "enum",
    values: ["CRISPRko", "CRISPRi", "CRISPRa", "base editing", "siRNA or shRNA", "overexpression", "germline knockout or knock-in", "natural genetic variant", "small molecule", "cytokine or growth factor", "antibody", "cell therapy", "infection", "vaccine", "irradiation", "other physical", "diet", "injury or surgery", "co-culture", "other"],
    description: "Kind of each agent the sample was exposed to, from a closed list (each anchored to an EFO or OBI term). A control row (vehicle, untreated, non-targeting guide, wild type, mock) carries the type of what it controls for; combine with perturbation_role. natural genetic variant is a genotype, not an intervention: it stays filterable here but does not drive perturbation_status or perturbation_modality.",
    source: "D1 sample_perturbation (curated designs, then GEO treatment / genotype / agent / infection fields)",
  },
  {
    name: "perturbation_agent",
    level: "sample",
    kind: "enum",
    ontology: ["ChEBI", "PR", "NCBITaxon", "Ensembl"],
    description: "The agent of a perturbed row: a compound (ChEBI id), protein (PR), pathogen (NCBITaxon) or target gene (Ensembl id), else its name. Values are ids or names (\"dexamethasone\", \"CHEBI:41879\", \"TP53\").",
    source: "D1 sample_perturbation.agent_id / agent",
    aliases: ["agent", "treatment_agent", "target_gene"],
  },
  {
    name: "perturbation_dose",
    level: "sample",
    kind: "enum",
    description: "Dose of an agent the sample received, as the authors gave it, in one unit per size (\"100 nM\", \"10 ng/mL\", \"2 Gy\"; 1000 nM is 1 µM). Combine with perturbation_agent.",
    source: "D1 sample_perturbation.dose_value / dose_unit of perturbed rows",
    aliases: ["dose"],
  },
  {
    name: "perturbation_duration",
    level: "sample",
    kind: "enum",
    description: "How long the sample was exposed to an agent (\"6 hours\", \"3 days\"; 72 hours is 3 days).",
    source: "D1 sample_perturbation.duration_value / duration_unit of perturbed rows",
    aliases: ["duration", "treatment_time", "treatment_duration"],
  },
  {
    name: "time_point",
    level: "sample",
    kind: "enum",
    description: "Time point the authors gave the sample: of a treatment, an infection, a differentiation or a follow-up (\"0 (start)\", \"7 days\", \"8 weeks\"). What it counts from is the study's own.",
    source: "D1 sample_attr (attr timepoint, source geo)",
    aliases: ["timepoint", "time"],
  },
  {
    name: "genotype",
    level: "sample",
    kind: "enum",
    description: "Genotype the authors stated for the sample's donor or cells (\"wild type\", \"APOE 3/3\", \"GRN-/-\"), as written apart from spelling. From GEO text alone: genotypes read from the sequences are never served.",
    source: "D1 sample_attr (attr genotype, source geo)",
    aliases: ["stated_genotype"],
  },
  {
    name: "control_label_source",
    level: "sample",
    kind: "enum",
    description: "For a control sample, the text of the study's control level its role was read from (\"non-targeting control\", \"PBS\", \"untreated\"); a vehicle is named by the vehicle (\"dimethyl sulfoxide\"). Lets a control set be audited string by string.",
    source: "D1 sample_perturbation.agent of control rows",
  },
  { name: "perturbation_role", level: "sample", kind: "enum", values: ["perturbed", "vehicle control", "untreated control", "non-targeting guide control", "wild-type control", "mock control"], description: "Role of the sample in its perturbation: perturbed, or which kind of control.", source: "D1 sample_perturbation.role" },
  {
    name: "sample_source",
    level: "sample",
    kind: "enum",
    values: ["tissue", "primary cell culture", "organoid", "cell line", "stem cell line", "xenograft"],
    description: "What the sample is: tissue, primary cell culture, organoid, cell line, stem cell line or xenograft. One field for what tissue_type and sample_kind each said in part; the CELLxGENE tissue_type is the same list with xenograft as tissue and stem cell line as cell line.",
    source: "D1 sample_property (from the sample's GEO fields)",
    aliases: ["source_type"],
  },
  { name: "sample_kind", level: "sample", kind: "enum", values: ["primary", "cell_line", "stem_cell", "organoid", "xenograft"], description: "Older name for sample_source, computed from it (primary = tissue or primary cell culture).", source: "computed from sample_source" },
  { name: "tissue_type", level: "sample", kind: "enum", values: ["tissue", "organoid", "primary cell culture", "cell line"], description: "CELLxGENE tissue_type, computed from sample_source (xenograft counts as tissue, stem cell line as cell line). For an organoid the UBERON tissue is the tissue of origin; for a cell line see cell_line.", source: "computed from sample_source" },
  { name: "suspension_type", level: "sample", kind: "enum", values: ["cell", "nucleus", "na"], description: "Whole cells or isolated nuclei, as CELLxGENE's suspension_type (na for spatial spots, which the CELLxGENE assay table fixes: Visium is na whatever the text says). Where the assay allows both (10x), called from the share of reads in introns for the sample's chemistry, with explicit GEO text (\"nuclei\", \"snRNA-seq\") where the reads are in between.", source: "D1 sample_property (pipeline: sample_qc intronic fraction; geo text)" },
  {
    name: "sampled_site_condition",
    level: "sample",
    kind: "enum",
    values: ["healthy", "diseased", "adjacent"],
    description: "State of the site the cells were taken from, as the Human Cell Atlas sampled_site_condition: diseased (a tumour sample type), adjacent (adjacent normal tissue) or healthy (a healthy donor's sample). Separate from donor_status: a diseased donor's adjacent normal sample is adjacent, which is why tumour studies leave donor status unrecorded. A diseased donor with no site evidence has no value.",
    source: "computed from tumor_sample_type and donor_status",
  },
  { name: "donor_id", level: "sample", kind: "enum", description: "Donor the authors recorded for the sample, within its study (values are GSE/donor, e.g. GSE111015/CLL1).", source: "D1 sample_attr (attr donor, from GEO donor / patient / subject / individual fields)", aliases: ["donor", "individual"] },
  { name: "is_primary_data", level: "sample", kind: "boolean", description: "The cells appear once in the atlas, as CELLxGENE's is_primary_data. True for every cell search returns: when several GEO samples hold one library (its lanes filed separately, or the same reads in two series), search and counts use one of them and the study pages link the others.", source: "D1 sample_identity (shared cell barcodes)" },
  { name: "design_factor", level: "sample", kind: "enum", values: ["treatment", "disease", "genetic", "tissue_site", "time", "prep_tech", "cell_fraction", "differentiation_stage", "tumor_normal", "infection", "severity_stage", "age", "response", "sex", "other"], description: "Factors the sample's study varies, from its curated design (a sample has a type when its study design assigns it a level on a factor of that type).", source: "D1 design_factor / design_unit_level (curated designs)" },
  { name: "design_level", level: "sample", kind: "enum", description: "The sample's level on a factor of its curated study design. Values are GSE/factor/level keys (GSE3/F1/F1.b), or the level's standardized label (\"vehicle (DMSO)\").", source: "D1 design_level" },
  { name: "design_role", level: "sample", kind: "enum", description: "Role of the sample's level in its curated design, as factor_type:role (treatment:reference, disease:test, ...).", source: "D1 design_level.role" },
  {
    name: "contrast_group",
    level: "sample",
    kind: "enum",
    description: "One side of a curated natural contrast: <contrast id>:test or <contrast id>:reference (GSE96583.c1:test). Two groups with the two sides of one contrast reproduce it; find_contrasts and get_contrast list them.",
    source: "D1 design_contrast with the design levels it names",
    aliases: ["curated_contrast"],
  },
  { name: "cell_line", level: "sample", kind: "ontology", ontology: ["Cellosaurus"], description: "Cellosaurus cell line (CVCL_xxxx) the GEO cell line field names: only exact identifier or synonym matches of the sample's species.", source: "D1 sample_term (attr cell_line)", aliases: ["cellosaurus"] },
  { name: "tumor_sample_type", level: "sample", kind: "enum", values: ["tumor", "primary tumor", "metastatic", "recurrent tumor", "adjacent normal"], description: "Tumour or adjacent normal tissue, in the GDC/TCGA sample_type vocabulary (adjacent normal = Solid Tissue Normal), when the sample's GEO fields say so. The cancer is the disease term, the site the tissue term.", source: "D1 sample_property (GEO evidence)", aliases: ["tumor_status", "sample_type_gdc"] },
  { name: "median_umi", level: "sample", kind: "number", unit: "UMIs", description: "Median UMIs per called cell of the sample.", source: "D1 sample_qc.median_umi" },
  { name: "median_genes", level: "sample", kind: "number", unit: "genes", description: "Median genes per called cell of the sample.", source: "D1 sample_qc.median_genes" },
  { name: "mito_fraction", level: "sample", kind: "number", unit: "fraction", description: "Median mitochondrial fraction of the sample's called cells. Not filled yet: no sample has a value, so this filter matches nothing. Each sample's file has every cell's mitochondrial read count (qc_mito_reads).", source: "D1 sample_qc.median_mito_fraction" },
  { name: "cells_called", level: "sample", kind: "number", unit: "cells", description: "Cells called in the sample.", source: "D1 sample_qc.n_cells_called" },
  { name: "mapping_rate", level: "sample", kind: "number", unit: "fraction", description: "Fraction of reads mapped.", source: "D1 sample_qc.mapping_rate" },
  { name: "sample_size", level: "sample", kind: "enum", values: ["under 500 cells", "500 to 2,000 cells", "2,000 to 5,000 cells", "5,000 to 10,000 cells", "10,000 cells and over"], description: "Cells called in the sample, in bands. cells_called takes a range.", source: "computed from D1 sample_qc.n_cells_called" },
  { name: "qc", level: "sample", kind: "enum", values: ["pass", "low"], description: "QC tier of the sample: pass, or low (only searched with include_low_qc).", source: "D1 sample_qc.qc_tier" },
  { name: "sample", level: "sample", kind: "accession", description: "GEO sample accessions (GSM).", source: "D1 s1_sample", aliases: ["gsm", "gsm_id"] },
  // ── per study
  { name: "study", level: "study", kind: "accession", description: "GEO series accessions (GSE).", source: "D1 s1_sample", aliases: ["gse", "gse_id"] },
  { name: "year", level: "study", kind: "number", description: "Year of the GEO series' public date (GEO DataSets pdat).", source: "D1 gse_meta.year" },
  { name: "has_publication", level: "study", kind: "boolean", description: "The study has a paper in PubMed.", source: "D1 gse.pubmed_ids, gse_authors.pmid" },
  { name: "publication", level: "study", kind: "enum", values: ["published"], description: "has_publication as a value: published when the study has a paper in PubMed.", source: "D1 gse.pubmed_ids, gse_authors.pmid" },
  { name: "also_in", level: "study", kind: "enum", values: ["CELLxGENE"], description: "Another atlas that holds the same study: CELLxGENE, when a collection there cites the same paper (DOI).", source: "D1 study_also_in" },
];

/** Asked for, but not in the catalog today. */
export const UNAVAILABLE: { name: string; why: string }[] = [
  { name: "submitter", why: "GEO contact names are not in the catalog (D1 has no submitter column)." },
  { name: "sra_accession", why: "SRR run ids are stored per sample but not indexed; search by GSM/GSE." },
  { name: "mt_fraction (per cell)", why: "The cell index has no mitochondrial fraction, per cell or per sample (mito_fraction is not filled yet). Each sample's file has every cell's mitochondrial read count: qc_mito_reads, beside qc_n_reads." },
  { name: "tissue / disease / stage per cell", why: "These are sample facts: a cell inherits its sample's terms." },
];

const BY_NAME = new Map<string, FieldDef>();
for (const f of FIELDS) {
  BY_NAME.set(f.name, f);
  for (const a of f.aliases ?? []) BY_NAME.set(a, f);
}

export function fieldDef(name: string): FieldDef | undefined {
  return BY_NAME.get(name.trim().toLowerCase());
}

/** Facets a cell answer breaks down by (all of the ontology and enum fields). */
export const FACET_FIELDS = FIELDS.filter((f) => f.kind === "ontology" || f.kind === "enum").map((f) => f.name);
