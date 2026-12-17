// @vitest-environment node
// Ontology-backed sample fields and natural contrasts (functions/_shared/ontology-fields.ts, cells/sample-facts.ts, cells/query.ts,
// cells/contrast.ts): a small catalog in SQLite goes through the real snapshot build, then filters and contrasts run over it.
import { describe, expect, it } from "vitest";
import type { CellIndex } from "../../functions/_shared/cells/atlas-index";
import { buildFacts, hydrateFacts, PERTURBATIONS } from "../../functions/_shared/cells/sample-facts";
import { parseWhere, QueryError, runCellQuery, type Expr } from "../../functions/_shared/cells/query";
import { buildContrast, parseContrastRequest, suggestControl } from "../../functions/_shared/cells/contrast";
import { fieldsBody } from "../../functions/_shared/cells/http";
import { fieldDef, FIELDS } from "../../functions/_shared/cells/fields";
import { suspensionByAssay, CXG_PERTURBATION_TYPE, cxgPerturbationTypes, MODALITY_BY_TYPE, PERTURBATION_MODALITIES, PERTURBATION_TYPES, perturbationModalities, perturbationStatus, perturbationSummary, sampleSource, SOURCE_TO_SAMPLE_KIND, SOURCE_TO_TISSUE_TYPE, tissueGeneral } from "../../functions/_shared/ontology-fields";
import { buildCube, type CubeWire } from "../../functions/_shared/cells/cube";
import { Cube, noChoices } from "../lib/cube";
import { choicesWhere, whereToChoices } from "../lib/choices";
import { designText } from "../components/search/ContrastDesign";
import { createTestD1 } from "./helpers/d1-sqlite";

const SCHEMA = `
CREATE TABLE s1_sample (gse_id TEXT, gsm_id TEXT, key TEXT, rev TEXT);
CREATE TABLE s1_study (gse_id TEXT, rev TEXT);
CREATE TABLE gse_meta (gse_id TEXT PRIMARY KEY, year INTEGER, has_bundle INTEGER, n_usable_samples INTEGER, n_lowqc_samples INTEGER, reference_mismatch INTEGER);
CREATE TABLE gse (id TEXT PRIMARY KEY, pubmed_ids TEXT);
CREATE TABLE gsm (gsm_id TEXT PRIMARY KEY, gse_id TEXT, organism_primary TEXT, assay_family TEXT, tissue_group TEXT, disease_group TEXT);
CREATE TABLE sample_qc (gsm_id TEXT PRIMARY KEY, gse_id TEXT, protocol TEXT, qc_tier INTEGER, n_cells_called INTEGER, median_umi REAL, median_genes REAL, median_mito_fraction REAL, mapping_rate REAL, usable INTEGER);
CREATE TABLE sample_term (gsm_id TEXT, gse_id TEXT, attr TEXT, term_id TEXT, source TEXT, confidence REAL, from_attr TEXT);
CREATE TABLE sample_property (gsm_id TEXT, gse_id TEXT, property TEXT, value TEXT, source TEXT, confidence REAL, evidence TEXT, version TEXT);
CREATE TABLE sample_attr (gsm_id TEXT, gse_id TEXT, attr TEXT, value_norm TEXT, value_num REAL, unit TEXT, source TEXT);
CREATE TABLE ontology_term (term_id TEXT PRIMARY KEY, ontology TEXT, label TEXT);
CREATE TABLE ontology_closure (term_id TEXT, ancestor_id TEXT, distance INTEGER);
CREATE TABLE ontology_label (label_norm TEXT, term_id TEXT);
CREATE TABLE sample_perturbation (gsm_id TEXT, gse_id TEXT, idx INTEGER, perturbation_type TEXT, agent TEXT, agent_id TEXT, role TEXT, dose_value REAL, dose_unit TEXT, duration_value REAL, duration_unit TEXT);
CREATE TABLE study_design_class (gse_id TEXT PRIMARY KEY, design_class TEXT);
CREATE TABLE design_factor (gse_id TEXT, factor_id TEXT, name TEXT, type TEXT);
CREATE TABLE design_level (gse_id TEXT, factor_id TEXT, level_id TEXT, label TEXT, standard TEXT, role TEXT);
CREATE TABLE design_unit (gse_id TEXT, unit_id TEXT, gsm_id TEXT);
CREATE TABLE design_unit_level (gse_id TEXT, unit_id TEXT, factor_id TEXT, level_id TEXT);
CREATE TABLE design_contrast (gse_id TEXT, contrast_id TEXT, factor_id TEXT, test TEXT, reference TEXT, grade TEXT);
`;

// GSE1: lung, healthy and COVID-19 donors, 10x 3' v3 (both sides in one study)
// GSE2: lung, COVID-19 only, 10x 5' v2, nuclei; GSE3: liver organoids treated with dexamethasone or DMSO (curated design)
const SAMPLES: [string, string, string, string][] = [
  ["GSM1", "GSE1", "10xv3", "UBERON:0008952"], // upper lobe of left lung
  ["GSM2", "GSE1", "10xv3", "UBERON:0002048"],
  ["GSM3", "GSE2", "10xv2-5p", "UBERON:0002048"],
  ["GSM4", "GSE3", "10xv3", "UBERON:0002107"],
  ["GSM5", "GSE3", "10xv3", "UBERON:0002107"],
];

async function catalog() {
  const db = createTestD1(SCHEMA);
  const run = (sql: string, ...v: unknown[]) => db.raw.prepare(sql).run(...(v as never[]));
  for (const g of ["GSE1", "GSE2", "GSE3"]) {
    run(`INSERT INTO s1_study VALUES (?, 'r1')`, g);
    run(`INSERT INTO gse_meta VALUES (?, 2024, 1, 2, 0, 0)`, g);
    run(`INSERT INTO gse VALUES (?, '[]')`, g);
  }
  for (const [gsm, gse, chem, tissue] of SAMPLES) {
    run(`INSERT INTO s1_sample VALUES (?, ?, 'k', 'r1')`, gse, gsm);
    run(`INSERT INTO gsm VALUES (?, ?, 'Homo sapiens', ?, 'Lung', NULL)`, gsm, gse, chem === "10xv2-5p" ? "10x 5'" : "10x 3'");
    run(`INSERT INTO sample_qc VALUES (?, ?, ?, 0, 100, 3000, 1000, 0.05, 0.9, 1)`, gsm, gse, chem);
    run(`INSERT INTO sample_term VALUES (?, ?, 'tissue', ?, 'geo', 0.9, 'tissue')`, gsm, gse, tissue);
  }
  for (const [t, l] of [["UBERON:0008952", "upper lobe of left lung"], ["UBERON:0002048", "lung"], ["UBERON:0002107", "liver"], ["UBERON:0000062", "organ"], ["UBERON:0001004", "respiratory system"], ["MONDO:0100096", "COVID-19"], ["PATO:0000461", "normal"]])
    run(`INSERT INTO ontology_term VALUES (?, ?, ?)`, t, t.split(":")[0], l);
  const closure: [string, string, number][] = [
    ["UBERON:0008952", "UBERON:0008952", 0], ["UBERON:0008952", "UBERON:0002048", 1], ["UBERON:0008952", "UBERON:0001004", 2], ["UBERON:0008952", "UBERON:0000062", 2],
    ["UBERON:0002048", "UBERON:0002048", 0], ["UBERON:0002048", "UBERON:0001004", 1], ["UBERON:0002048", "UBERON:0000062", 1],
    ["UBERON:0002107", "UBERON:0002107", 0], ["UBERON:0002107", "UBERON:0000062", 1],
    ["MONDO:0100096", "MONDO:0100096", 0], ["PATO:0000461", "PATO:0000461", 0],
  ];
  for (const c of closure) run(`INSERT INTO ontology_closure VALUES (?, ?, ?)`, ...c);
  run(`INSERT INTO ontology_label VALUES ('covid 19', 'MONDO:0100096')`);
  run(`INSERT INTO sample_term VALUES ('GSM1', 'GSE1', 'disease', 'PATO:0000461', 'geo', 0.9, 'disease')`);
  run(`INSERT INTO sample_term VALUES ('GSM2', 'GSE1', 'disease', 'MONDO:0100096', 'geo', 0.9, 'disease')`);
  run(`INSERT INTO sample_term VALUES ('GSM3', 'GSE2', 'disease', 'MONDO:0100096', 'geo', 0.9, 'disease')`);
  const prop = (gsm: string, gse: string, p: string, v: string) => run(`INSERT INTO sample_property VALUES (?, ?, ?, ?, 'geo', 0.9, NULL, 'v')`, gsm, gse, p, v);
  prop("GSM1", "GSE1", "donor_status", "healthy");
  prop("GSM2", "GSE1", "donor_status", "diseased");
  prop("GSM3", "GSE2", "donor_status", "diseased");
  for (const g of ["GSM1", "GSM2", "GSM3"]) { prop(g, g === "GSM3" ? "GSE2" : "GSE1", "tissue_type", "tissue"); prop(g, g === "GSM3" ? "GSE2" : "GSE1", "sample_kind", "primary"); }
  for (const g of ["GSM4", "GSM5"]) { prop(g, "GSE3", "tissue_type", "organoid"); prop(g, "GSE3", "sample_kind", "organoid"); }
  prop("GSM3", "GSE2", "suspension_type", "nucleus");
  prop("GSM1", "GSE1", "suspension_type", "cell");
  prop("GSM2", "GSE1", "suspension_type", "cell");
  run(`INSERT INTO sample_attr VALUES ('GSM1', 'GSE1', 'donor', 'D1', NULL, NULL, 'geo')`);
  run(`INSERT INTO sample_perturbation (gsm_id, gse_id, idx, perturbation_type, agent, agent_id, role) VALUES ('GSM4', 'GSE3', 0, 'small molecule', 'dexamethasone', 'CHEBI:41879', 'perturbed')`);
  run(`INSERT INTO sample_perturbation (gsm_id, gse_id, idx, perturbation_type, agent, agent_id, role) VALUES ('GSM5', 'GSE3', 0, 'small molecule', 'dimethyl sulfoxide', 'CHEBI:28262', 'vehicle control')`);
  run(`INSERT INTO design_factor VALUES ('GSE3', 'F1', 'treatment', 'treatment')`);
  run(`INSERT INTO design_level VALUES ('GSE3', 'F1', 'F1.a', 'Dex', 'dexamethasone, 100 nM', 'test')`);
  run(`INSERT INTO design_level VALUES ('GSE3', 'F1', 'F1.b', 'DMSO', 'vehicle (DMSO)', 'reference')`);
  run(`INSERT INTO design_unit VALUES ('GSE3', 'u1', 'GSM4')`);
  run(`INSERT INTO design_unit VALUES ('GSE3', 'u2', 'GSM5')`);
  run(`INSERT INTO design_unit_level VALUES ('GSE3', 'u1', 'F1', 'F1.a')`);
  run(`INSERT INTO design_unit_level VALUES ('GSE3', 'u2', 'F1', 'F1.b')`);
  run(`INSERT INTO design_contrast VALUES ('GSE3', 'GSE3.c1', 'F1', 'dexamethasone, 100 nM', 'vehicle (DMSO)', 'A')`);
  const wire = await buildFacts(db);
  return hydrateFacts(wire, 0, "d1");
}

function index(): CellIndex {
  // one summary row per sample: [so, cell type, sex, ancestry, cells]
  const rows = [
    [1, 1, 1, 0, 100],
    [2, 1, 2, 0, 80],
    [3, 1, 1, 0, 60],
    [4, 1, 1, 0, 50],
    [5, 1, 2, 0, 40],
  ];
  const col = (k: number) => rows.map((r) => r[k]);
  return {
    version: "v-onto",
    created_at: null,
    cellTypes: [
      { code: 0, id: null, label: "unknown", anc: [] },
      { code: 1, id: "CL:0000084", label: "T cell", anc: [] },
    ],
    sexes: [
      { code: 0, id: null, label: "unknown" },
      { code: 1, id: "PATO:0000383", label: "female" },
      { code: 2, id: "PATO:0000384", label: "male" },
    ],
    ancestries: [{ code: 0, id: null, label: "unknown", anc: [] }],
    organisms: [],
    terms: { "CL:0000084": "T cell" },
    n: rows.length,
    ct: Uint16Array.from(col(1)),
    sex: Uint8Array.from(col(2)),
    anc: Uint8Array.from(col(3)),
    so: Uint32Array.from(col(0)),
    cells: Uint32Array.from(col(4)),
    maxSo: 5,
    gsmOf: Uint32Array.from([0, 1, 2, 3, 4, 5]),
    gseOf: Uint32Array.from([0, 1, 1, 2, 3, 3]),
    umiQ50: new Uint32Array(6),
    genesQ50: new Uint32Array(6),
    soOfGsm: new Map([0, 1, 2, 3, 4, 5].map((g, so) => [g, so])),
    plan: { block_size: 256, blocks: {} },
    load: { bytes: 0, requests: 0, ms: 0 },
  } as unknown as CellIndex;
}

const gsms = (where: unknown, facts: Awaited<ReturnType<typeof catalog>>) =>
  runCellQuery({ where: parseWhere(where), include_low_qc: false, limit: 50, offset: 0 }, index(), facts)
    .samples.map((s) => s.gsm_id)
    .sort();

describe("sample source", () => {
  it("maps every pair of the older fields to one value, and back", () => {
    expect(sampleSource("tissue", "primary")).toBe("tissue");
    expect(sampleSource("tissue", "xenograft")).toBe("xenograft");
    expect(sampleSource("cell line", "stem_cell")).toBe("stem cell line");
    expect(sampleSource("cell line", "cell_line")).toBe("cell line");
    expect(sampleSource("organoid", "stem_cell")).toBe("organoid");
    expect(sampleSource("primary cell culture", "primary")).toBe("primary cell culture");
    expect(sampleSource(null, "xenograft")).toBe("xenograft");
    expect(sampleSource(null, null)).toBeNull();
    expect(SOURCE_TO_TISSUE_TYPE["stem cell line"]).toBe("cell line");
    expect(SOURCE_TO_TISSUE_TYPE.xenograft).toBe("tissue");
    expect(SOURCE_TO_SAMPLE_KIND["stem cell line"]).toBe("stem_cell");
  });
});

describe("tissue_general", () => {
  it("takes the most specific organ of the slim", () => {
    expect(tissueGeneral("UBERON:0008952", ["UBERON:0002048", "UBERON:0001004"])).toBe("UBERON:0002048");
    expect(tissueGeneral("UBERON:0001155", ["UBERON:0000059", "UBERON:0000160", "UBERON:0001007"])).toBe("UBERON:0001155");
    expect(tissueGeneral("UBERON:9999999", [])).toBeNull();
  });
});

describe("perturbation summary", () => {
  it("is genetic, then treated, then control", () => {
    expect(perturbationSummary([{ type: "CRISPRko", role: "perturbed" }, { type: "small molecule", role: "perturbed" }])).toBe("genetic");
    expect(perturbationSummary([{ type: "small molecule", role: "perturbed" }])).toBe("treated");
    expect(perturbationSummary([{ type: "small molecule", role: "vehicle control" }])).toBe("control");
    expect(perturbationSummary([{ type: "natural genetic variant", role: "perturbed" }])).toBeNull();
  });
});

describe("suspension type from the assay", () => {
  it("fixes it where the CELLxGENE table allows one value, and not where it allows two", () => {
    expect(suspensionByAssay("EFO:0010961")).toBe("na");
    expect(suspensionByAssay("EFO:0008992")).toBe("na");
    expect(suspensionByAssay("EFO:0007045")).toBe("nucleus");
    for (const t of ["EFO:0008796", "EFO:0008919", "EFO:0700003", "EFO:0008877", "EFO:0008679", "EFO:0008853", "EFO:0008953"]) expect(suspensionByAssay(t), t).toBe("cell");
    for (const t of ["EFO:0009922", "EFO:0009900", "EFO:0030004", "EFO:0008722", "EFO:0008780", "EFO:0009919", "EFO:0030028"]) expect(suspensionByAssay(t), t).toBeNull();
    expect(suspensionByAssay("EFO:0030059")).toBeNull();
  });
});

describe("perturbation status and modality", () => {
  const P = (type: string, role = "perturbed") => ({ type, role });
  it("earns none from the study, never from absent rows", () => {
    expect(perturbationStatus([], false)).toBeNull();
    expect(perturbationStatus([], true)).toBe("none");
    expect(perturbationStatus([P("small molecule")], true)).toBe("perturbed");
    expect(perturbationStatus([P("small molecule", "vehicle control")], false)).toBe("control");
    expect(perturbationStatus([P("CRISPRko"), P("CRISPRko", "non-targeting guide control")], false)).toBe("perturbed");
  });
  it("takes natural genetic variants off the axis", () => {
    expect(perturbationStatus([P("natural genetic variant")], false)).toBeNull();
    expect(perturbationStatus([P("natural genetic variant", "wild-type control")], false)).toBeNull();
    expect(perturbationStatus([P("natural genetic variant")], true)).toBe("none");
    expect(perturbationSummary([P("natural genetic variant"), P("natural genetic variant", "wild-type control")])).toBeNull();
    expect(perturbationModalities([P("natural genetic variant")])).toEqual([]);
  });
  it("groups every stored type except the natural variant, deterministically", () => {
    expect(Object.keys(MODALITY_BY_TYPE).sort()).toEqual(Object.keys(PERTURBATION_TYPES).filter((t) => t !== "natural genetic variant").sort());
    expect(new Set(Object.values(MODALITY_BY_TYPE))).toEqual(new Set(PERTURBATION_MODALITIES));
    expect(MODALITY_BY_TYPE["germline knockout or knock-in"]).toBe("germline_model");
    expect(["irradiation", "other physical"].map((t) => MODALITY_BY_TYPE[t])).toEqual(["physical", "physical"]);
    expect(["cell therapy", "injury or surgery", "co-culture", "other"].map((t) => MODALITY_BY_TYPE[t])).toEqual(["other", "other", "other", "other"]);
  });
  it("exports CELLxGENE perturbation_types", () => {
    expect(CXG_PERTURBATION_TYPE.antibody).toBe(CXG_PERTURBATION_TYPE.cytokine_ligand);
    expect(cxgPerturbationTypes(perturbationModalities([P("CRISPRi"), P("antibody"), P("small molecule", "vehicle control"), P("infection")]))).toBe("chemical || genetic || protein");
    expect(cxgPerturbationTypes(["infection", "other"])).toBe("");
  });
});

describe("perturbation status in the snapshot", async () => {
  const db = createTestD1(SCHEMA);
  const run = (sql: string, ...v: unknown[]) => db.raw.prepare(sql).run(...(v as never[]));
  // GSE1 is determined observational (GSM1 has no rows, GSM2 only a natural variant); GSE2 has no determination (GSM3, no rows);
  // GSE3 is a pooled CRISPR screen (GSM4 perturbed, GSM5 non-targeting)
  const samples: [string, string][] = [["GSM1", "GSE1"], ["GSM2", "GSE1"], ["GSM3", "GSE2"], ["GSM4", "GSE3"], ["GSM5", "GSE3"]];
  for (const g of ["GSE1", "GSE2", "GSE3"]) {
    run(`INSERT INTO s1_study VALUES (?, 'r1')`, g);
    run(`INSERT INTO gse_meta VALUES (?, 2024, 1, 2, 0, 0)`, g);
    run(`INSERT INTO gse VALUES (?, '[]')`, g);
  }
  for (const [gsm, gse] of samples) {
    run(`INSERT INTO s1_sample VALUES (?, ?, 'k', 'r1')`, gse, gsm);
    run(`INSERT INTO gsm VALUES (?, ?, 'Homo sapiens', ?, 'Lung', NULL)`, gsm, gse, "10x 3'");
    run(`INSERT INTO sample_qc VALUES (?, ?, '10xv3', 0, 100, 3000, 1000, 0.05, 0.9, 1)`, gsm, gse);
  }
  run(`INSERT INTO study_design_class VALUES ('GSE1', 'observational')`);
  run(`INSERT INTO sample_perturbation (gsm_id, gse_id, idx, perturbation_type, agent, agent_id, role) VALUES ('GSM2', 'GSE1', 0, 'natural genetic variant', 'APOE E3/E3', NULL, 'perturbed')`);
  run(`INSERT INTO sample_perturbation (gsm_id, gse_id, idx, perturbation_type, agent, agent_id, role) VALUES ('GSM4', 'GSE3', 0, 'CRISPRko', 'TP53', 'ENSG00000141510', 'perturbed')`);
  run(`INSERT INTO sample_perturbation (gsm_id, gse_id, idx, perturbation_type, agent, agent_id, role) VALUES ('GSM5', 'GSE3', 0, 'CRISPRko', 'Non-targeting control', NULL, 'non-targeting guide control')`);
  const facts = hydrateFacts(await buildFacts(db), 0, "d1");
  it("labels none only in the observational study, and leaves other rowless samples unknown", () => {
    expect(gsms({ perturbation_status: "none" }, facts)).toEqual(["GSM1", "GSM2"]);
    expect(gsms({ perturbation_status: "perturbed" }, facts)).toEqual(["GSM4"]);
    expect(gsms({ perturbation_status: "control" }, facts)).toEqual(["GSM5"]);
    expect(gsms({ perturbation_status: "unknown" }, facts)).toEqual(["GSM3"]);
  });
  it("keeps the natural variant off modality and the deprecated alias, and the alias itself unchanged", () => {
    expect(facts.perturbation[facts.index.get("GSM2")!]).toBe(0);
    expect(gsms({ perturbation: "genetic" }, facts)).toEqual(["GSM4"]);
    expect(gsms({ perturbation: "control" }, facts)).toEqual(["GSM5"]);
    expect(gsms({ perturbation: "unknown" }, facts)).toEqual(["GSM1", "GSM2", "GSM3"]);
    expect(gsms({ perturbation_modality: "crispr_ko" }, facts)).toEqual(["GSM4", "GSM5"]);
    expect(gsms({ perturbation_type: "natural genetic variant" }, facts)).toEqual(["GSM2"]);
  });
  it("records the control string", () => {
    expect(gsms({ control_label_source: "Non-targeting control" }, facts)).toEqual(["GSM5"]);
  });
});

describe("new fields in cell search", async () => {
  const facts = await catalog();
  it("filters on sample_source, and the old fields are its aliases", () => {
    expect(gsms({ sample_source: "organoid" }, facts)).toEqual(["GSM4", "GSM5"]);
    expect(gsms({ tissue_type: "organoid" }, facts)).toEqual(["GSM4", "GSM5"]);
    expect(gsms({ sample_kind: "primary" }, facts)).toEqual(["GSM1", "GSM2", "GSM3"]);
  });
  it("reads assay from the reads as EFO, and the old labels still match", () => {
    expect(gsms({ assay: "EFO:0009922" }, facts)).toEqual(["GSM1", "GSM2", "GSM4", "GSM5"]);
    expect(gsms({ assay: "10x 3'" }, facts)).toEqual(["GSM1", "GSM2", "GSM4", "GSM5"]);
    expect(gsms({ assay: "10x 5' v2" }, facts)).toEqual(["GSM3"]);
    expect(gsms({ assay: "10x transcription profiling" }, facts)).toHaveLength(5);
    expect(gsms({ assay_stated: "10x 5'" }, facts)).toEqual(["GSM3"]);
  });
  it("rolls tissue up to an organ", () => {
    expect(gsms({ tissue_general: "lung" }, facts)).toEqual(["GSM1", "GSM2", "GSM3"]);
    expect(gsms({ tissue_general: "UBERON:0002107" }, facts)).toEqual(["GSM4", "GSM5"]);
  });
  it("filters on suspension type, donors, perturbations and curated designs", () => {
    expect(gsms({ suspension_type: "nucleus" }, facts)).toEqual(["GSM3"]);
    expect(gsms({ suspension_type: "unknown" }, facts)).toEqual(["GSM4", "GSM5"]);
    expect(gsms({ donor_id: "GSE1/D1" }, facts)).toEqual(["GSM1"]);
    expect(gsms({ perturbation_agent: "dexamethasone" }, facts)).toEqual(["GSM4"]);
    expect(gsms({ perturbation_agent: "CHEBI:41879" }, facts)).toEqual(["GSM4"]);
    expect(gsms({ perturbation_role: "vehicle control" }, facts)).toEqual(["GSM5"]);
    expect(gsms({ perturbation: "treated" }, facts)).toEqual(["GSM4"]);
    expect(gsms({ perturbation: "control" }, facts)).toEqual(["GSM5"]);
    expect(gsms({ design_factor: "treatment" }, facts)).toEqual(["GSM4", "GSM5"]);
    expect(gsms({ design_level: "vehicle (DMSO)" }, facts)).toEqual(["GSM5"]);
    expect(gsms({ design_role: "treatment:test" }, facts)).toEqual(["GSM4"]);
    expect(gsms({ contrast_group: "GSE3.c1:test" }, facts)).toEqual(["GSM4"]);
    expect(gsms({ contrast_group: "GSE3.c1:reference" }, facts)).toEqual(["GSM5"]);
    expect(gsms({ is_primary_data: true }, facts)).toHaveLength(5);
    expect(gsms({ sampled_site_condition: "healthy" }, facts)).toEqual(["GSM1"]);
    expect(gsms({ sampled_site_condition: "unknown" }, facts)).toEqual(["GSM2", "GSM3", "GSM4", "GSM5"]);
  });
  it("reports values it does not know", () => {
    expect(() => gsms({ perturbation_agent: "no such drug" }, facts)).toThrow(QueryError);
  });
  it("breaks answers down by every new field, with ids", () => {
    const r = runCellQuery({ where: null, include_low_qc: false, limit: 5, offset: 0 }, index(), facts);
    expect(r.facets.sample_source.map((v) => v.value).sort()).toEqual(["organoid", "tissue"]);
    expect(r.facets.assay.find((v) => v.value === "EFO:0009922")?.label).toBe("10x 3' v3");
    expect(r.facets.organism[0].id).toBe("NCBITaxon:9606");
    expect(r.facets.perturbation_agent.find((v) => v.value === "CHEBI:41879")?.label).toBe("dexamethasone");
    expect(r.facets.contrast_group.filter((v) => v.value !== "unknown").length).toBe(2);
  });
  it("lists every new field with its coverage", () => {
    const body = fieldsBody({ idx: index(), facts, ms: { index: 0, facts: 0 }, cold: { index: false, facts: "d1" } }) as { fields: { name: string; coverage: { samples: number } | null }[] };
    const cov = Object.fromEntries(body.fields.map((f) => [f.name, f.coverage?.samples ?? null]));
    expect(cov.sample_source).toBe(5);
    expect(cov.suspension_type).toBe(3);
    expect(cov.assay).toBe(5);
    expect(cov.tissue_general).toBe(5);
    expect(cov.perturbation_type).toBe(2);
    expect(cov.contrast_group).toBe(2);
    for (const name of ["sample_source", "assay_stated", "tissue_general", "suspension_type", "donor_id", "perturbation_type", "perturbation_agent", "perturbation_role", "design_factor", "design_level", "design_role", "contrast_group", "is_primary_data"])
      expect(fieldDef(name), name).toBeTruthy();
    expect(new Set(FIELDS.map((f) => f.name)).size).toBe(FIELDS.length);
  });
});

describe("natural contrasts", async () => {
  const facts = await catalog();
  const contrast = (a: unknown, b: unknown, scope: "any" | "within" | "between" = "any") =>
    buildContrast({ a: parseWhere(a), b: b === null ? null : parseWhere(b), scope, include_low_qc: false, limit: 50 }, index(), facts);

  it("finds the study that holds both groups and the one that holds only one", () => {
    const r = contrast({ disease: "COVID-19" }, { donor_status: "healthy" });
    expect(r.design).toBe("mixed");
    expect(r.within_study.studies).toBe(1);
    expect(r.within_study.rows[0]).toMatchObject({ gse_id: "GSE1", a: { cells: 80, samples: 1 }, b: { cells: 100, samples: 1 } });
    expect(r.within_study.where?.a).toEqual({ and: [parseWhere({ disease: "COVID-19" }), { field: "study", any: ["GSE1"] }] });
    expect(r.between_study.a_only_studies).toBe(1);
    expect(r.between_study.a).toEqual({ cells: 60, samples: 1 });
  });
  it("suggests healthy donors as the control of a disease", () => {
    const r = contrast({ disease: "COVID-19", tissue: "lung" }, null);
    expect(r.suggested_control?.why).toMatch(/healthy/);
    expect(r.groups[1].samples).toBe(1);
    expect(r.within_study.rows.map((x) => x.gse_id)).toEqual(["GSE1"]);
  });
  it("suggests the control rows of a perturbation, and the reference side of a curated contrast", () => {
    expect(suggestControl(parseWhere({ perturbation_agent: "dexamethasone" }) as Expr, facts)?.where).toEqual({ field: "perturbation_role", any: ["vehicle control", "untreated control", "mock control"] });
    const r = contrast({ contrast_group: "GSE3.c1:test" }, null);
    expect(r.design).toBe("within");
    expect(r.groups.map((g) => g.cells)).toEqual([50, 40]);
    const lv = contrast({ design_level: "GSE3/F1/F1.a" }, null);
    expect(lv.groups[1].where).toEqual({ field: "design_level", any: ["GSE3/F1/F1.b"] });
  });
  it("offers the curated contrasts of the studies at hand", () => {
    const r = contrast({ sample_source: "organoid", perturbation_role: "perturbed" }, { sample_source: "organoid", perturbation_role: "vehicle control" });
    expect(r.curated.map((c) => c.contrast_id)).toEqual(["GSE3.c1"]);
    expect(r.curated[0].where.b).toEqual({ field: "contrast_group", any: ["GSE3.c1:reference"] });
  });
  it("reports what else differs, but not what the groups are told apart by", () => {
    const r = contrast({ disease: "COVID-19" }, { tissue_general: "liver" });
    expect(r.design).toBe("between");
    const fields = r.differences.map((d) => d.field);
    expect(fields).toContain("sample_source");
    expect(fields).not.toContain("tissue_general");
    expect(r.matched_control?.where).toBeTruthy();
  });
  it("refuses a lone group with no natural control", () => {
    expect(() => contrast({ tissue: "lung" }, null)).toThrow(QueryError);
  });
  it("reads requests from parameters and bodies alike", () => {
    const u = new URL(`https://x/api/cells/contrast?a=${encodeURIComponent('{"disease":"COVID-19"}')}&scope=within&names=Case,Control`);
    const q = parseContrastRequest(u, null);
    expect(q.scope).toBe("within");
    expect(q.names).toEqual(["Case", "Control"]);
    expect(parseContrastRequest(new URL("https://x/"), { a: { disease: "COVID-19" }, b: { donor_status: "healthy" }, limit: 9999 }).limit).toBe(500);
    expect(() => parseContrastRequest(new URL("https://x/?scope=sideways"), null)).toThrow(QueryError);
  });
});

describe("the search page's panels", async () => {
  const facts = await catalog();
  const r = runCellQuery({ where: null, include_low_qc: false, limit: 50, offset: 0 }, index(), facts);
  const wire = (await buildCube(null, r, index(), facts, async () => new Map())) as CubeWire;
  const cube = new Cube(wire as unknown as ConstructorParameters<typeof Cube>[0]);
  const labels = (field: string) =>
    cube
      .recount(noChoices())
      .fields[field].filter((v) => v.cells > 0)
      .map((v) => v.label)
      .sort();

  it("counts sample source, organ, assay, suspension and perturbation from the cube", () => {
    expect(labels("sample_source")).toEqual(["organoid", "tissue"]);
    expect(labels("tissue_general")).toContain("lung");
    expect(labels("assay")).toEqual(expect.arrayContaining([expect.stringMatching(/10x 3' v3/)]));
    expect(labels("suspension_type")).toContain("nucleus");
    expect(labels("perturbation_agent").length).toBeGreaterThan(0);
  });

  it("turns an unchecked set value into a filter the API reads, and back", () => {
    const c = noChoices();
    const tissue = cube.recount(noChoices()).fields.sample_source.find((v) => v.label === "tissue")!;
    c.out.sample_source = new Set([tissue.key]);
    const where = choicesWhere(cube, c);
    expect(where).toEqual({ not: { field: "sample_source", any: ["tissue"] } });
    expect(gsms(where, facts)).toEqual(["GSM4", "GSM5"]);
  });

  it("places an older tissue_type filter on the sample source panel", () => {
    const { choices, unplaced } = whereToChoices({ field: "tissue_type", any: ["organoid"] }, [], cube);
    expect(unplaced).toEqual([]);
    expect(gsms(choicesWhere(cube, choices), facts)).toEqual(["GSM4", "GSM5"]);
  });

  it("says in words where two groups meet", () => {
    const res = buildContrast({ a: parseWhere({ disease: "COVID-19" }), b: parseWhere({ donor_status: "healthy" }), scope: "any", include_low_qc: false, limit: 50 }, index(), facts);
    expect(designText(res, "COVID-19", "Healthy")).toMatch(/one study holds both groups/i);
  });
});

describe("a sample's perturbation rows replace the legacy property", () => {
  it("a genotype row alone does not leave the sample reading as a control", async () => {
    const db = createTestD1(SCHEMA);
    const run = (sql: string, ...v: unknown[]) => db.raw.prepare(sql).run(...(v as never[]));
    run(`INSERT INTO s1_study VALUES ('GSE9', 'r1')`);
    run(`INSERT INTO gse_meta VALUES ('GSE9', 2024, 1, 2, 0, 0)`);
    run(`INSERT INTO gse VALUES ('GSE9', '[]')`);
    for (const gsm of ["GSM9", "GSM10"]) {
      run(`INSERT INTO s1_sample VALUES ('GSE9', ?, 'k', 'r1')`, gsm);
      run(`INSERT INTO gsm VALUES (?, 'GSE9', 'Homo sapiens', ?, NULL, NULL)`, gsm, "10x 3'");
      run(`INSERT INTO sample_qc VALUES (?, 'GSE9', '10xv3', 0, 100, 3000, 1000, 0.05, 0.9, 1)`, gsm);
      run(`INSERT INTO sample_property VALUES (?, 'GSE9', 'perturbation', 'control', 'geo', 0.9, NULL, 'v')`, gsm);
    }
    // GSM10 also carries a genotype row, which the three-value summary deliberately cannot place: the rows are the
    // record, so the stale legacy "control" must not survive them
    run(`INSERT INTO sample_perturbation (gsm_id, gse_id, idx, perturbation_type, agent, agent_id, role) VALUES ('GSM10', 'GSE9', 0, 'natural genetic variant', 'APOE E3/E3', NULL, 'perturbed')`);
    const facts = hydrateFacts(await buildFacts(db), 0, "d1");
    const bit = (g: string) => facts.perturbation[facts.gsm.indexOf(g)];
    expect(bit("GSM9")).toBe(1 << (PERTURBATIONS as readonly string[]).indexOf("control"));
    expect(bit("GSM10")).toBe(0);
  });
});
