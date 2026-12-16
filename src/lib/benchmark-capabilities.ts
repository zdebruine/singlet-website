/**
 * The capabilities benchmarked for the engine (Singlet 1.0.0; ids from the results contract), in display order.
 * Hero copy lives here; numbers only ever come from result files. Hero copy describes the engine or a goal.
 */

export interface Capability {
  slug: string;
  name: string;
  group: string;
  /** What Singlet does, in two plain sentences. */
  hero: string;
  /** Tools it is compared against. */
  competitors: string[];
}

export const CAPABILITIES: Capability[] = [
  { slug: "gex-counts", name: "Gene expression", group: "Counting", competitors: ["STARsolo", "Cell Ranger", "alevin-fry", "scBaseCount"],
    hero: "The engine aligns raw reads genome-wide with an exact aligner and counts UMIs per gene and cell, with one pipeline for every chemistry. This page compares its counts with the standard tools on the same reads." },
  { slug: "spliced-unspliced", name: "Spliced / unspliced counting", group: "Counting", competitors: ["STARsolo Velocyto", "alevin-fry USA"],
    hero: "Goal: assign each molecule once to spliced, unspliced or ambiguous, so RNA velocity needs no second pass." },
  { slug: "junctions-psi", name: "Splice junctions and PSI", group: "Counting", competitors: ["STARsolo SJ"],
    hero: "The engine reports per-cell junction counts and percent spliced in (PSI) for exon-skipping events. This page compares them with STARsolo on the same reads." },
  { slug: "cell-calling", name: "Cell calling", group: "Quality", competitors: ["Cell Ranger", "EmptyDrops"],
    hero: "Goal: modern droplet calling that keeps low-RNA cells. Calls are compared with Cell Ranger and EmptyDrops, and with truth from barnyard, hashtag and genotype data." },
  { slug: "ambient-rna", name: "Ambient RNA", group: "Quality", competitors: ["SoupX", "DecontX", "CellBender"],
    hero: "Goal: estimate the ambient RNA contamination of each sample." },
  { slug: "doublets", name: "Doublets", group: "Quality", competitors: ["scDblFinder", "Scrublet", "vireo"],
    hero: "Goal: a doublet score for each cell, measured against genotype-based doublet calls." },
  { slug: "donor-demux", name: "Donor demultiplexing", group: "Genetics", competitors: ["vireo", "souporcell", "demuxlet"],
    hero: "Goal: split pooled samples by donor without a reference genotype, including when the number of donors is unknown." },
  { slug: "donor-snps", name: "Donor SNP calling", group: "Genetics", competitors: ["cellsnp-lite", "bcftools"],
    hero: "The engine calls donor variants from the reads for use inside the pipeline. Variants are never in public downloads, so this page reports accuracy only." },
  { slug: "genetic-ancestry", name: "Ancestry inference", group: "Genetics", competitors: ["somalier", "peddy"],
    hero: "Measured for the engine: genetic ancestry inferred from the reads, compared with 1000 Genomes labels. No genotypes are published." },
  { slug: "chromosomal-sex", name: "Chromosomal sex", group: "Genetics", competitors: ["cellXY", "XIST/chrY rule"],
    hero: "Measured for the engine: sex inferred per cell from X and Y chromosome signal, checked against the donor sex recorded in GEO." },
  { slug: "mtdna", name: "mtDNA", group: "Genetics", competitors: ["mgatk", "pileup"],
    hero: "Being designed: mitochondrial heteroplasmy per cell for clonality and lineage, released only as derived, donor-relative values." },
  { slug: "non-host", name: "Non-host screening", group: "Screening", competitors: ["Kraken2"],
    hero: "Goal: screen reads that do not map to the host against microbial and viral references, per sample." },
  { slug: "cell-type", name: "Cell-type calling", group: "Annotation", competitors: ["CellTypist", "Azimuth", "SingleR"],
    hero: "Measured for the engine: cell-type labels on a shared ontology, scored against CELLxGENE author and curated annotations." },
  { slug: "adt", name: "ADT", group: "Modalities", competitors: ["CITE-seq-Count", "Cell Ranger"],
    hero: "Goal: antibody-derived tags (CITE-seq) counted per cell alongside genes." },
  { slug: "hto", name: "HTO", group: "Modalities", competitors: ["HTODemux", "demuxEM", "GMM-Demux"],
    hero: "Goal: hashtag oligos counted per cell and used to assign cells to samples." },
  { slug: "atac", name: "ATAC", group: "Modalities", competitors: ["Cell Ranger ARC", "ArchR", "Signac"],
    hero: "Goal: chromatin accessibility processed from the same raw reads as the rest of the pipeline." },
  { slug: "multiome", name: "Multiome", group: "Modalities", competitors: ["Cell Ranger ARC"],
    hero: "Goal: joint RNA and ATAC libraries processed together, with cells matched across both." },
  { slug: "spatial", name: "Spatial", group: "Modalities", competitors: ["Space Ranger"],
    hero: "Goal: Visium-style libraries counted per spot with coordinates, compared with Space Ranger." },
  { slug: "vdj", name: "V(D)J", group: "Modalities", competitors: ["Cell Ranger VDJ", "TRUST4", "MiXCR"],
    hero: "Goal: T- and B-cell receptor clonotypes assembled and attached to cells." },
  { slug: "crispr-guides", name: "CRISPR guide capture", group: "Modalities", competitors: ["Cell Ranger"],
    hero: "Goal: guide RNA tags counted and assigned per cell, so perturbation screens can be analysed from the file." },
  { slug: "alignment-performance", name: "Optimized STAR aligner", group: "Engine", competitors: ["STARsolo", "alevin-fry", "Cell Ranger"],
    hero: "The engine ships an optimized STAR. Each change is measured for speed and memory, and its output is checked against the stock aligner." },
  { slug: "download", name: "Download orchestration", group: "Engine", competitors: ["prefetch + fasterq-dump"],
    hero: "The engine feeds downloads from SRA and ENA straight into the pipeline, so alignment starts while reads arrive." },
  { slug: "curation-cell-type", name: "Cell type", group: "Curation", competitors: [],
    hero: "Goal: the cell type checked against a second source. Where a sample states its sorted population, the called types are compared with it." },
  { slug: "curation-sorted-population", name: "Sorted population", group: "Curation", competitors: [],
    hero: "Goal: the stated sort checked against the types called in the same samples." },
  { slug: "curation-anatomy", name: "Anatomy", group: "Curation", competitors: [],
    hero: "Goal: tissue and organ measured against a hand-labelled set. Not yet measured." },
  { slug: "curation-material", name: "Material", group: "Curation", competitors: [],
    hero: "Goal: sample source and cell line measured against a hand-labelled set. Not yet measured." },
  { slug: "curation-disease", name: "Disease", group: "Curation", competitors: [],
    hero: "Goal: disease terms measured against a hand-labelled set. Not yet measured." },
  { slug: "curation-tumour-role", name: "Tumour role", group: "Curation", competitors: [],
    hero: "Goal: tumour sample types measured against a hand-labelled set. Not yet measured." },
  { slug: "curation-life-stage", name: "Life stage", group: "Curation", competitors: [],
    hero: "Goal: development stage and age measured against a hand-labelled set. Not yet measured." },
  { slug: "curation-sex", name: "Sex", group: "Curation", competitors: [],
    hero: "Goal: the sex called from the reads checked against the donor sex each record states, per sample." },
  { slug: "curation-ancestry", name: "Ancestry", group: "Curation", competitors: [],
    hero: "Goal: called ancestry checked against stated ancestry. Not yet measured." },
  { slug: "curation-species", name: "Species", group: "Curation", competitors: [],
    hero: "Goal: species measured against a hand-labelled set. Not yet measured." },
  { slug: "curation-perturbation", name: "Perturbation", group: "Curation", competitors: [],
    hero: "Goal: perturbation rows measured against a hand-labelled set. Not yet measured." },
  { slug: "curation-assay", name: "Assay", group: "Curation", competitors: [],
    hero: "Goal: the detected assay checked against the assay a record states. The stated value is not independent of the reads, so this is not yet measured." },
  { slug: "curation-cells-or-nuclei", name: "Cells or nuclei", group: "Curation", competitors: [],
    hero: "Goal: the intronic-share call checked against records whose own words say nuclei." },
  { slug: "curation-year", name: "Year", group: "Curation", competitors: [],
    hero: "Goal: publication year measured against a hand-labelled set. Not yet measured." },
  { slug: "curation-study-design", name: "Study design", group: "Curation", competitors: [],
    hero: "Goal: curated designs measured against a hand-labelled set. Not yet measured." },
];

export const GROUPS = Array.from(new Set(CAPABILITIES.map((c) => c.group)));

export function findCapability(slug: string | undefined): Capability | undefined {
  return CAPABILITIES.find((c) => c.slug === slug);
}
