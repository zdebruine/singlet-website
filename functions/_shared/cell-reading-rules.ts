/**
 * Words the cell-question reader (cells/nl.ts) understands beyond the ontologies' own labels and synonyms: abbreviations, eponyms,
 * plain-English tissue and cell names, perturbation agents written several ways, adjectives of diseases, and the species words.
 *
 * Every rule names a term by its ontology LABEL, never by an id: the reader resolves a label against the terms the atlas uses
 * (sample-facts `labels`), so a rule whose term the atlas does not hold reads nothing, and no rule can invent an id.
 *
 * Curation: the daily curation job (singlet-agents hpc/clipper/campaign/annotate/, cidx-daily) imports this file with the other
 * shared rules. It should pick up
 *  - DISEASE_ABBREVIATIONS and EPONYM_DISEASE as synonyms when it maps GEO text to MONDO (an abbreviation in a characteristics
 *    field is read the same way a question is);
 *  - agentName() and AGENT_SYNONYMS when it resolves sample_perturbation.agent to ChEBI / PR / Ensembl: the free-text agents
 *    ("pembrolizumab 200mg q3w", "cisplatin, relapsed", "LPS" beside "lipopolysaccharide") are what the reader has to fold today;
 *  - TISSUE_PHRASES ("islets", "cord blood", "synovium") as UBERON synonyms.
 * Changing a rule changes readings: bump INTERPRET_RULES_VERSION (interpret.ts), which also keys the cell reader's cache.
 */

/**
 * Abbreviations as written in single-cell papers, to the MONDO label they stand for. Ontology synonyms of three letters or fewer are
 * noisy (MONDO gives "AD" to both Alzheimer disease and atopic dermatitis); where a row here names a term, it is read first and the
 * others are shown as alternatives.
 */
export const DISEASE_ABBREVIATIONS: Record<string, string[]> = {
  ad: ["Alzheimer disease"],
  pd: ["Parkinson disease"],
  als: ["amyotrophic lateral sclerosis"],
  ms: ["multiple sclerosis"],
  hd: ["Huntington disease"],
  ftd: ["frontotemporal dementia"],
  lbd: ["Lewy body dementia"],
  dlb: ["Lewy body dementia"],
  uc: ["ulcerative colitis"],
  ibd: ["inflammatory bowel disease"],
  ra: ["rheumatoid arthritis"],
  sle: ["systemic lupus erythematosus"],
  ssc: ["systemic sclerosis"],
  oa: ["osteoarthritis"],
  psa: ["psoriatic arthritis"],
  t1d: ["type 1 diabetes mellitus"],
  t2d: ["type 2 diabetes mellitus"],
  copd: ["chronic obstructive pulmonary disease"],
  ipf: ["idiopathic pulmonary fibrosis"],
  cf: ["cystic fibrosis"],
  pah: ["pulmonary arterial hypertension"],
  lam: ["lymphangioleiomyomatosis"],
  nsclc: ["non-small cell lung carcinoma"],
  sclc: ["small cell lung carcinoma"],
  luad: ["lung adenocarcinoma"],
  lusc: ["lung squamous cell carcinoma"],
  hnscc: ["head and neck squamous cell carcinoma"],
  escc: ["esophageal squamous cell carcinoma"],
  pdac: ["pancreatic ductal adenocarcinoma"],
  hcc: ["hepatocellular carcinoma"],
  crc: ["colorectal cancer"],
  rcc: ["renal cell carcinoma"],
  ccrcc: ["clear cell renal carcinoma"],
  tnbc: ["triple-negative breast carcinoma"],
  gbm: ["glioblastoma"],
  dipg: ["diffuse intrinsic pontine glioma"],
  aml: ["acute myeloid leukemia"],
  cll: ["chronic lymphocytic leukemia"],
  cml: ["chronic myelogenous leukemia"],
  cmml: ["chronic myelomonocytic leukemia"],
  "b-all": ["B-cell acute lymphoblastic leukemia"],
  "t-all": ["T-cell acute lymphoblastic leukemia"],
  mm: ["plasma cell myeloma"],
  mgus: ["monoclonal gammopathy of uncertain significance"],
  dlbcl: ["diffuse large B-cell lymphoma"],
  mds: ["myelodysplastic syndrome"],
  pnh: ["paroxysmal nocturnal hemoglobinuria"],
  mash: ["metabolic dysfunction-associated steatohepatitis"],
  nash: ["metabolic dysfunction-associated steatohepatitis"],
  masld: ["metabolic dysfunction-associated steatotic liver disease"],
  nafld: ["metabolic dysfunction-associated steatotic liver disease"],
  dkd: ["diabetic kidney disease"],
  ckd: ["chronic kidney disease"],
  aki: ["acute kidney injury"],
  igan: ["IgA glomerulonephritis"],
  hiv: ["HIV infectious disease"],
  tb: ["tuberculosis"],
  ltbi: ["latent tuberculosis infection"],
  covid: ["COVID-19"],
  "covid19": ["COVID-19"],
  "sars-cov-2": ["COVID-19"],
  "mis-c": ["COVID-19–associated multisystem inflammatory syndrome in children"],
  gvhd: ["graft versus host disease"],
  amd: ["age-related macular degeneration"],
  dcm: ["dilated cardiomyopathy"],
  hcm: ["hypertrophic cardiomyopathy"],
  mdd: ["major depressive disorder"],
  scz: ["schizophrenia"],
  asd: ["autism spectrum disorder"],
  eoe: ["eosinophilic esophagitis"],
  hlhs: ["hypoplastic left heart syndrome"],
  tof: ["tetralogy of fallot"],
};

/** An eponymous MONDO label ("Alzheimer disease", "Crohn disease") is also asked for by the name alone ("Alzheimer's", "Crohn's"). */
export const EPONYM_DISEASE = /^([A-Z][a-z]+) disease$/;

/** Adjectives that name a disease ("non-diabetic", "asthmatic donors"), to the MONDO label. */
export const DISEASE_ADJECTIVES: Record<string, string> = {
  diabetic: "diabetes mellitus",
  asthmatic: "asthma",
  sepsis: "infectious disease with sepsis",
  cancerous: "cancer",
  malignant: "cancer",
  fibrotic: "fibrosis",
  obese: "obesity",
  septic: "infectious disease with sepsis",
  psoriatic: "psoriasis",
};

/** Words that say "not affected by what the other side has" in a comparison ("HIV-infected vs uninfected"). */
export const UNAFFECTED = new Set(["uninfected", "noninfected", "non-infected", "unaffected", "nondiseased", "non-diseased", "disease-free"]);

/** Plain-English names of tissues, to the UBERON label. */
export const TISSUE_PHRASES: Record<string, string> = {
  islet: "islet of Langerhans",
  islets: "islet of Langerhans",
  "pancreatic islet": "islet of Langerhans",
  "pancreatic islets": "islet of Langerhans",
  "cord blood": "umbilical cord blood",
  "umbilical cord blood": "umbilical cord blood",
  synovium: "layer of synovial tissue",
  synovial: "layer of synovial tissue",
  csf: "cerebrospinal fluid",
  gut: "intestine",
  bowel: "intestine",
  womb: "uterus",
  fat: "adipose tissue",
  prostate: "prostate gland",
  "peripheral blood": "blood",
  "whole blood": "blood",
  marrow: "bone marrow",
  hippocampus: "hippocampal formation",
  cartilage: "cartilage tissue",
  "skeletal muscle": "skeletal muscle tissue",
  muscle: "skeletal muscle tissue",
};

/** Plain-English names of cell types, to the Cell Ontology label. */
export const CELL_PHRASES: Record<string, string> = {
  "immune cell": "leukocyte",
  "immune cells": "leukocyte",
  "white blood cell": "leukocyte",
  "beta cell": "type B pancreatic cell",
  "beta cells": "type B pancreatic cell",
  "pancreatic beta cell": "type B pancreatic cell",
  "alpha cell": "pancreatic A cell",
  "airway epithelium": "respiratory tract epithelial cell",
  "airway epithelial cell": "respiratory tract epithelial cell",
  "airway epithelial cells": "respiratory tract epithelial cell",
  "tumor cell": "malignant cell",
  "tumor cells": "malignant cell",
  "cancer cell": "malignant cell",
  "cancer cells": "malignant cell",
  "stem cell": "stem cell",
  "excitatory neuron": "glutamatergic neuron",
  "inhibitory neuron": "GABAergic neuron",
  oligodendrocytes: "oligodendrocyte",
};

/** Whole-sample properties in words, to a field and value of the cell search (fields.ts). */
export const PROPERTY_PHRASES: Record<string, { field: string; values: string[] }> = {
  nuclei: { field: "suspension_type", values: ["nucleus"] },
  nucleus: { field: "suspension_type", values: ["nucleus"] },
  "single-nucleus": { field: "suspension_type", values: ["nucleus"] },
  "single nucleus": { field: "suspension_type", values: ["nucleus"] },
  "single-nuclei": { field: "suspension_type", values: ["nucleus"] },
  "snrna-seq": { field: "suspension_type", values: ["nucleus"] },
  snrnaseq: { field: "suspension_type", values: ["nucleus"] },
  "sn-rna-seq": { field: "suspension_type", values: ["nucleus"] },
  "whole cells": { field: "suspension_type", values: ["cell"] },
  organoid: { field: "sample_source", values: ["organoid"] },
  organoids: { field: "sample_source", values: ["organoid"] },
  "cell line": { field: "sample_source", values: ["cell line"] },
  "cell lines": { field: "sample_source", values: ["cell line"] },
  "primary tissue": { field: "sample_source", values: ["tissue"] },
  "primary cell culture": { field: "sample_source", values: ["primary cell culture"] },
  "primary culture": { field: "sample_source", values: ["primary cell culture"] },
  xenograft: { field: "sample_source", values: ["xenograft"] },
  xenografts: { field: "sample_source", values: ["xenograft"] },
  "stem cell derived": { field: "sample_source", values: ["stem cell line"] },
  "ipsc derived": { field: "sample_source", values: ["stem cell line"] },
  "ipsc-derived": { field: "sample_source", values: ["stem cell line"] },
  primary: { field: "sample_source", values: ["tissue", "primary cell culture"] },
  "adjacent normal": { field: "tumor_sample_type", values: ["adjacent normal"] },
  "tumor-adjacent": { field: "tumor_sample_type", values: ["adjacent normal"] },
  metastatic: { field: "tumor_sample_type", values: ["metastatic"] },
  metastasis: { field: "tumor_sample_type", values: ["metastatic"] },
  metastases: { field: "tumor_sample_type", values: ["metastatic"] },
  untreated: { field: "perturbation_role", values: ["untreated control"] },
  mock: { field: "perturbation_role", values: ["mock control"] },
  "mock-treated": { field: "perturbation_role", values: ["mock control"] },
  "mock treated": { field: "perturbation_role", values: ["mock control"] },
  "mock-infected": { field: "perturbation_role", values: ["mock control"] },
  "mock infected": { field: "perturbation_role", values: ["mock control"] },
  "vehicle-treated": { field: "perturbation_role", values: ["vehicle control"] },
  vehicle: { field: "perturbation_role", values: ["vehicle control"] },
  "wild-type": { field: "perturbation_role", values: ["wild-type control"] },
  "wild type": { field: "perturbation_role", values: ["wild-type control"] },
  wt: { field: "perturbation_role", values: ["wild-type control"] },
  "non-targeting": { field: "perturbation_role", values: ["non-targeting guide control"] },
  "crispr knockout": { field: "perturbation_type", values: ["CRISPRko"] },
  "crispr ko": { field: "perturbation_type", values: ["CRISPRko"] },
  crispri: { field: "perturbation_type", values: ["CRISPRi"] },
  "crispr interference": { field: "perturbation_type", values: ["CRISPRi"] },
  crispra: { field: "perturbation_type", values: ["CRISPRa"] },
  "crispr activation": { field: "perturbation_type", values: ["CRISPRa"] },
  "base editing": { field: "perturbation_type", values: ["base editing"] },
  sirna: { field: "perturbation_type", values: ["siRNA or shRNA"] },
  shrna: { field: "perturbation_type", values: ["siRNA or shRNA"] },
  overexpression: { field: "perturbation_type", values: ["overexpression"] },
};

/** Assays in words, to the EFO label of the assay the reads show (fields.ts `assay`; a term matches its children). */
export const ASSAY_PHRASES: Record<string, string> = {
  spatial: "Visium Spatial Gene Expression",
  visium: "Visium Spatial Gene Expression",
  "spatial transcriptomics": "Visium Spatial Gene Expression",
  multiome: "10x multiome",
  "10x multiome": "10x multiome",
  "single-cell multiome": "10x multiome",
};

/** Species words: the only words an organism is read from (CLAUDE.md: organism is a hard filter and comes from explicit species words). */
export const SPECIES_WORDS: Record<string, string> = {
  human: "Homo sapiens",
  humans: "Homo sapiens",
  "homo sapiens": "Homo sapiens",
  mouse: "Mus musculus",
  mice: "Mus musculus",
  murine: "Mus musculus",
  "mus musculus": "Mus musculus",
  rat: "Rattus norvegicus",
  rats: "Rattus norvegicus",
  zebrafish: "Danio rerio",
  "danio rerio": "Danio rerio",
  macaque: "Macaca mulatta",
  monkey: "Macaca mulatta",
  pig: "Sus scrofa",
  porcine: "Sus scrofa",
  drosophila: "Drosophila melanogaster",
  "fruit fly": "Drosophila melanogaster",
  chicken: "Gallus gallus",
  yeast: "Saccharomyces cerevisiae",
};

/** Agents written several ways: every spelling to one name (the name is then looked up among the atlas's agents). */
export const AGENT_SYNONYMS: Record<string, string> = {
  lps: "lipopolysaccharide",
  "ifn-gamma": "interferon gamma",
  "ifn gamma": "interferon gamma",
  ifng: "interferon gamma",
  "ifn-γ": "interferon gamma",
  "interferon-gamma": "interferon gamma",
  "ifn-beta": "interferon beta",
  "ifn-β": "interferon beta",
  "ifn-alpha": "interferon alpha",
  "tnf-alpha": "tnf",
  "tnf alpha": "tnf",
  tnfa: "tnf",
  "il-6": "interleukin 6",
  il6: "interleukin 6",
  "il-1b": "interleukin 1 beta",
  "il-1 beta": "interleukin 1 beta",
  "il-17": "interleukin 17",
  "interleukin-17": "interleukin 17",
  "tgf-beta": "tgfbeta",
  "tgf beta": "tgfbeta",
  tgfb: "tgfbeta",
  dex: "dexamethasone",
  "retinoic acid": "retinoic acid",
  dmso: "dimethyl sulfoxide",
  "anti-pd-1": "anti-pd-1",
  "anti pd-1": "anti-pd-1",
};

/**
 * An agent's name as a reader would write it: the stored label up to its first qualifier ("cisplatin, relapsed" -> "cisplatin",
 * "durvalumab (anti-PD-L1" -> "durvalumab", "Pembrolizumab 200mg Q3W" -> "pembrolizumab", "human recombinant IFN-β" -> "ifn-β"),
 * folded through AGENT_SYNONYMS. Null for labels that name several agents or a condition rather than an agent.
 */
export function agentName(label: string): string | null {
  let s = label.toLowerCase().normalize("NFKC").trim();
  if (/\b(?:and|with|plus|followed by|then)\b|\+|\//.test(s)) return null;
  s = s.split(/[(,;]/)[0];
  s = s.replace(/^(?:human\s+)?recombinant\s+/, "").replace(/^(?:after|before|post|pre|on|off)\s+/, "");
  s = s.replace(/\s+(?:\d[\w.]*\s*(?:mg|ug|µg|ng|nm|um|µm|mm|mg\/kg|mg\/ml|ug\/ml|ng\/ml|iu|u)\b.*|therapy|treatment|treated|exposure|infection|stimulation|from day.*|at day.*|in vivo|in vitro|twice daily.*|once daily.*|weekly.*|q\dw.*)$/, "");
  // "HIV-infected", "LPS-stimulated": the agent, not how it was applied
  s = s.replace(/[\s-]+(?:infected|treated|stimulated|exposed|challenged|primed|pulsed)$/, "");
  s = s.replace(/\s+/g, " ").trim();
  if (!s || s.length < 2 || s.split(" ").length > 3 || /\d{2,}\s*(?:h|hr|d|day)/.test(s)) return null;
  return AGENT_SYNONYMS[s] ?? s;
}

/** Words that, next to an agent, say how it was applied: read with the agent, not as a filter of their own. */
export const AGENT_MODIFIERS = new Set([
  "treated", "treatment", "treat", "exposed", "exposure", "stimulated", "stimulation", "given", "dosed", "knockout", "knockouts", "ko",
  "knockdown", "knockdowns", "kd", "mutant", "mutants", "mutation", "mutations", "mutated", "deficient", "null", "carrier", "carriers",
  "overexpressing", "overexpression", "edited", "deleted", "deletion", "variant", "variants", "challenged", "infected",
]);

/** Gene expression is not a filter of the cell search: these words, around a gene symbol, are shown as not used with a note. */
export const EXPRESSION_WORDS = new Set(["expressing", "expression", "expresses", "express", "high", "low", "positive", "negative", "hi", "lo", "copies", "levels", "level", "counts", "umis"]);
