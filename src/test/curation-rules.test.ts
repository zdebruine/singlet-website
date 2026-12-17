// @vitest-environment node
// The curation rules the daily job runs (functions/_shared/sample-type.ts, attr-extract.ts): the sample-source rule review (G20), tissue
// recall (G19), declined values with a reason (G49), the read-time derivations exported for the job, and ingest validation (G47).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractSampleAttrs, tissueInText, tissuesInText, DECLINE_REASONS } from "../../functions/_shared/attr-extract";
import { classifySampleType, TYPE_DECLINE_REASONS, type CellLineHit } from "../../functions/_shared/sample-type";
import { controlLabelSource, sampledSiteCondition } from "../../functions/_shared/cells/sample-facts";
import { checkIdsExist, idPrefix, validateAnnotationRows, validateAnnotations, validationMode } from "../../functions/_shared/annotation-vocab";
import { sha256Hex } from "../../functions/_shared/hash";
import { onRequestPost as ingestTable } from "../../functions/api/ingest/[table]";
import { onRequestPost as annotationsCheck } from "../../functions/api/ingest/annotations-check";
import { createTestD1 } from "./helpers/d1-sqlite";

const LINES: Record<string, CellLineHit> = { k562: { ac: "CVCL_0004", name: "K-562", category: "Cancer cell line" } };
const lookup = (raw: string) => LINES[raw.toLowerCase()] ?? null;
const classify = (characteristics: string, source?: string) => classifySampleType({ organism_primary: "Homo sapiens", characteristics, source }, lookup);
const facts = (characteristics: string, source?: string) => Object.fromEntries(classify(characteristics, source).facts.map((f) => [f.property, f.value]));
const reasons = (characteristics: string, source?: string) => classify(characteristics, source).declined.map((d) => `${d.property}:${d.reason}`);
const attrs = (characteristics: string, source?: string) => extractSampleAttrs({ gsm_id: "GSM1", gse_id: "GSE1", characteristics, source, organism_primary: "Homo sapiens" });

describe("sample source from a named site (G20)", () => {
  it("reads a place under a site key even when the lexicon does not know it", () => {
    for (const c of ["tissue: nasopharynx", "tissue: ileal;; status: Involved", "tissue: Brodmann Area 38", "tissue: Limb bud", "tissue: vaginal wall", "body site: sigmoid"]) {
      const r = classify(c);
      expect(r.facts.find((f) => f.property === "tissue_type"), c).toMatchObject({ value: "tissue", confidence: 0.7 });
    }
    // a lexicon tissue keeps its higher confidence, now also under the other site keys
    expect(classify("brain region: hippocampus").facts.find((f) => f.property === "tissue_type")).toMatchObject({ value: "tissue", confidence: 0.8 });
  });
  it("does not read a culture word inside a freezing reagent or a tumour grade as culture", () => {
    expect(facts("tissue: skeletal muscle;; freezing medium: Commercial (Recovery Cell Culture Freezing Medium, 10% DMSO)").tissue_type).toBe("tissue");
    expect(facts("tissue: thyroid;; histology: poorly differentiated carcinoma").tissue_type).toBe("tissue");
  });
  it("still declines when the record says the cells were cultured, differentiated or come from stem cells", () => {
    expect(reasons("tissue: Prostate;; culture condition: Cell culture plate")).toContain("tissue_type:culture_evidence");
    expect(reasons("tissue: peripheral blood;; culture conditions: Differentiated 9days")).toContain("tissue_type:culture_evidence");
    expect(reasons("tissue origin: Liver", "hiPSC-endothelial cells")).toContain("tissue_type:culture_evidence");
    expect(facts("tissue origin: Liver", "hiPSC-endothelial cells").tissue_type).toBeUndefined();
    // the declined record names the statement it rests on
    expect(classify("tissue: lung;; culture: 3 days in vitro").declined[0]).toMatchObject({ property: "tissue_type", key: "tissue", value: "lung", evidence: "culture: 3 days in vitro" });
  });
  it("reads a passaged sample from a named site as a primary cell culture", () => {
    expect(classify("tissue: carotid artery;; cell type: endothelial cells;; passages: 2-5").facts.find((f) => f.property === "tissue_type")).toMatchObject({ value: "primary cell culture", evidence: "passages: 2-5", confidence: 0.75 });
    expect(facts("tissue: Adult human vessel;; passage: 1")).toEqual({ tissue_type: "primary cell culture", sample_kind: "primary" });
    expect(facts("tissue: lung;; passage: 3;; cell type: iPSC-derived AT2 cells").tissue_type).not.toBe("primary cell culture");
    expect(facts("tissue: lung;; passage: 3", "lung cells from iPSC").tissue_type).toBeUndefined();
    // GSM4257515: "passages: Freshly isolated" says the cells were not passaged
    expect(facts("tissue: peripheral blood;; passages: Freshly isolated").tissue_type).toBe("tissue");
    // GSM9463965 and GSM8031354: a line code that did not resolve, and a patient-derived organoid, are not tissue
    expect(facts("tissue: hindbrain;; cell line: 1231A3;; cell type: Stem cells").tissue_type).toBeUndefined();
    expect(facts("tissue: melanoma;; cell line: WM989 A6-G3").tissue_type).toBeUndefined();
    expect(facts("tissue: Pdo;; tissue source: MOSR11").tissue_type).toBeUndefined();
    expect(facts("tissue: lung;; cell line: Patient 15").tissue_type).toBe("tissue");
  });
  it("declines a site key that describes cells, a code or a health word, and never reads the source field's free text as a place", () => {
    expect(reasons("tissue: dermal fibroblasts")).toEqual(["tissue_type:not_a_site"]);
    expect(facts("tissue: R1").tissue_type).toBeUndefined();
    expect(facts("tissue: healthy").tissue_type).toBeUndefined();
    expect(facts("age: 40", "Surgical resection").tissue_type).toBeUndefined();
  });
  it("records an unresolved line, a strain in a line field and a tumour value on a cell-line sample", () => {
    expect(reasons("cell line: XYZ-99")).toContain("cell_line:line_unresolved");
    expect(reasons("cell line: C57BL/6;; tissue: spleen")).toContain("cell_line:strain_in_line");
    expect(reasons("cell line: K562;; tumor type: primary tumor")).toContain("tumor_sample_type:cell_line_sample");
    expect(facts("cell line: K562;; tumor type: primary tumor").tumor_sample_type).toBeUndefined();
  });
  it("uses only reasons from its closed list", () => {
    const all = ["tissue: lung;; culture: in vitro", "tissue: dermal fibroblasts", "cell line: XYZ-99", "cell line: C57BL/6", "cell line: K562;; tumor type: primary tumor"].flatMap((c) => classify(c).declined);
    for (const d of all) expect(TYPE_DECLINE_REASONS).toContain(d.reason);
  });
});

describe("tissue from GEO text (G19) and declined values (G49)", () => {
  it("reads PBMC from a source field: synonyms are folded after containment, not before", () => {
    expect(tissuesInText("peripheral blood mononuclear cells")).toEqual(["pbmc"]);
    expect(tissueInText("Human PBMCs")).toBe("pbmc");
    expect(attrs("Sex: male", "peripheral blood mononuclear cells").rows.find((r) => r.attr === "tissue")).toMatchObject({ value_norm: "pbmc", confidence: 0.8 });
    // two different tissues are still two, and are declined as such
    expect(tissueInText("liver and spleen")).toBeNull();
    expect(attrs("age: 3", "liver and spleen").declined).toEqual([{ attr: "tissue", key: "source", value: "liver and spleen", evidence: "liver and spleen", reason: "source_ambiguous" }]);
  });
  it("names the one lexicon tissue inside a longer tissue value, and a tissue stated under a cell type key", () => {
    const t = (c: string) => attrs(c).rows.find((r) => r.attr === "tissue");
    expect(t("tissue: lung from humanized mice")).toMatchObject({ value_raw: "lung from humanized mice", value_norm: "lung", confidence: 0.8 });
    expect(t("tissue: Pancreatic Islet cells")).toMatchObject({ value_norm: "pancreatic islet", confidence: 0.8 });
    expect(attrs("tissue: lung from humanized mice").unplaced).toEqual([]);
    // two tissues, or none the lexicon knows, stay verbatim for the ontology and model passes
    expect(t("tissue: PBMC from peripheral blood")).toMatchObject({ value_norm: "PBMC from peripheral blood", confidence: 0.7 });
    expect(t("tissue: nasopharynx")).toMatchObject({ value_norm: "nasopharynx", confidence: 0.7 });
    // an anatomical qualifier keeps the whole value, which may name a more specific term
    expect(t("tissue: Entorhinal cortex")).toMatchObject({ value_norm: "Entorhinal cortex", confidence: 0.7 });
    expect(t("tissue: carotid artery")).toMatchObject({ value_norm: "carotid artery", confidence: 0.7 });
    expect(t("cell type: pancreatic islets")).toMatchObject({ value_norm: "pancreatic islet", confidence: 0.8, evidence: "cell type: pancreatic islets" });
    expect(t("cell type: PBMC;; tissue: spleen")).toMatchObject({ value_norm: "spleen" });
    expect(t("cell type: T cells")).toBeUndefined();
  });
  it("returns a reason for each value it reads and does not write, and nothing for an absent value", () => {
    const ex = attrs("tissue: healthy;; region: R1;; cell type: unsorted;; age: adult-ish;; sex: unknown;; tissue: lung;; tissue: liver");
    expect(ex.declined.map((d) => `${d.attr}:${d.reason}`)).toEqual(["tissue:not_a_tissue", "tissue:region_code", "cell_type_sorted:noninformative", "age:unparsed", "tissue:duplicate"]);
    for (const d of ex.declined) expect(DECLINE_REASONS).toContain(d.reason);
    // the shape the daily job reads is unchanged
    expect(Object.keys(ex).sort()).toEqual(["declined", "rows", "unmapped", "unplaced"]);
    expect(ex.rows.map((r) => `${r.attr}:${r.value_norm}`)).toEqual(["tissue:lung"]);
  });
  it("declines 'primary' and 'none' in a cell line field (the guard held a backspace byte where \\b was meant)", () => {
    for (const v of ["primary", "none", "Primary cells"]) {
      const ex = attrs(`cell line: ${v}`);
      expect(ex.rows.find((r) => r.attr === "sample_type"), v).toBeUndefined();
      expect(ex.declined.map((d) => d.reason)).toEqual(["not_a_cell_line"]);
    }
    expect(attrs("cell line: HeLa").rows.find((r) => r.attr === "sample_type")?.value_norm).toBe("cell line");
    expect(attrs("cell line: NOD-1").rows.find((r) => r.attr === "sample_type")?.value_norm).toBe("cell line");
  });
  it("keeps no control characters in the rule sources (a pasted \\b once became a backspace byte)", () => {
    for (const f of readdirSync("functions/_shared").filter((x) => x.endsWith(".ts"))) {
      expect(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(readFileSync(`functions/_shared/${f}`, "utf8")), f).toBe(false);
    }
  });
});

describe("read-time derivations exported for the curation job", () => {
  it("sampled_site_condition", () => {
    expect(sampledSiteCondition("adjacent normal", "diseased")).toBe("adjacent");
    expect(sampledSiteCondition("primary tumor", null)).toBe("diseased");
    expect(sampledSiteCondition(null, "healthy")).toBe("healthy");
    expect(sampledSiteCondition(null, "diseased")).toBeNull();
    expect(sampledSiteCondition(undefined, undefined)).toBeNull();
  });
  it("control_label_source", () => {
    expect(controlLabelSource({ perturbation_type: "small molecule", agent: " DMSO_TF ", role: "vehicle control" })).toEqual({ value: "dmso tf", label: "DMSO_TF" });
    expect(controlLabelSource({ perturbation_type: "CRISPRko", agent: "TP53", role: "perturbed" })).toBeNull();
    expect(controlLabelSource({ perturbation_type: "natural genetic variant", agent: "wild type", role: "wild-type control" })).toBeNull();
    expect(controlLabelSource({ perturbation_type: "small molecule", agent: "", role: "untreated control" })).toBeNull();
  });
});

const ONTOLOGY = `CREATE TABLE ontology_term (term_id TEXT PRIMARY KEY, ontology TEXT NOT NULL, label TEXT NOT NULL, release TEXT, depth INTEGER);
INSERT INTO ontology_term (term_id, ontology, label) VALUES ('UBERON:0002048', 'UBERON', 'lung'), ('MONDO:0005015', 'MONDO', 'diabetes mellitus'), ('PATO:0000461', 'PATO', 'normal'), ('CL:0000084', 'CL', 'T cell');`;

describe("annotation vocabulary (G47)", () => {
  it("names unknown attributes, values outside closed lists and malformed or misplaced ids", () => {
    const { issues, ids } = validateAnnotationRows("sample_attr", [
      { attr: "tissue", value_norm: "lung", ontology_id: "UBERON:0002048" },
      { attr: "tisue", value_norm: "lung" },
      { attr: "sex", value_norm: "M" },
      { attr: "tissue", value_norm: "lung", ontology_id: "UBERON:2048" },
      { attr: "tissue", value_norm: "lung", ontology_id: "CL:0000084" },
      { attr: "disease", value_norm: "x", ontology_id: "PATO:0000383" },
      { attr: "cell_line", value_norm: "K-562", ontology_id: "CVCL_0004" },
    ]);
    expect(issues.map((i) => `${i.row}:${i.code}`)).toEqual(["1:unknown_attr", "2:not_in_list", "3:malformed_id", "4:wrong_ontology", "5:not_in_list"]);
    expect(ids.map((r) => r.id)).toEqual(["UBERON:0002048", "CVCL_0004"]);
    expect(validateAnnotationRows("sample_property", [{ property: "sample_source", value: "tissue" }, { property: "sample_source", value: "biopsy" }, { property: "colour", value: "red" }]).issues.map((i) => i.code)).toEqual(["not_in_list", "unknown_attr"]);
    expect(validateAnnotationRows("sample_term", [{ attr: "sex", term_id: "PATO:0000461" }]).issues[0].code).toBe("not_in_list");
    expect(validateAnnotationRows("sample_perturbation", [{ perturbation_type: "small molecule", role: "perturbed", agent_id: "CHEBI:41879" }, { perturbation_type: "magic", role: "treated", agent_id: "chebi41879" }]).issues.map((i) => `${i.row}:${i.field}`)).toEqual(["1:perturbation_type", "1:role", "1:agent_id"]);
    expect(idPrefix("ENSG00000141510")).toBe("ENS");
    expect(idPrefix("CVCL_0004")).toBe("CVCL");
  });
  it("checks existence only for ontologies the catalog has loaded", async () => {
    const db = createTestD1(ONTOLOGY);
    const r = await checkIdsExist(db, [
      { row: 0, field: "ontology_id", id: "UBERON:0002048" },
      { row: 1, field: "ontology_id", id: "UBERON:9999999" },
      { row: 2, field: "ontology_id", id: "CVCL_0004" },
    ]);
    expect(r.unknown.map((x) => x.id)).toEqual(["UBERON:9999999"]);
    expect(r.unchecked.map((x) => x.id)).toEqual(["CVCL_0004"]);
    const rep = await validateAnnotations("sample_term", [{ attr: "tissue", term_id: "UBERON:9999999" }], "report", db);
    expect(rep).toMatchObject({ rows_checked: 1, rows_with_issues: 1, counts: { unknown_id: 1 }, unchecked_ids: 0 });
  });
  it("defaults to report; a request may tighten to enforce but never loosen it", () => {
    expect(validationMode(undefined, null)).toBe("report");
    expect(validationMode("", "enforce")).toBe("enforce");
    expect(validationMode("enforce", "report")).toBe("enforce");
    expect(validationMode("report", "nonsense")).toBe("report");
  });
});

describe("POST /api/ingest/sample_attr and /api/ingest/annotations-check", () => {
  const TOKEN = "test-ingest-token";
  const SCHEMA = readFileSync("schema/030_search_facts.sql", "utf8") + "\n" + ONTOLOGY;
  const row = (over: Record<string, unknown> = {}) => ({ gsm_id: "GSM1", gse_id: "GSE1", attr: "tissue", value_raw: "Lung", value_norm: "lung", ontology_id: "UBERON:0002048", source: "geo", confidence: 0.95, evidence: "tissue: Lung", extractor_version: "v1", ...over });
  const env = async (mode?: string) => ({ DB: createTestD1(SCHEMA), INGEST_TOKEN_SHA256: await sha256Hex(TOKEN), ANNOTATION_VALIDATION: mode });
  const post = (fn: typeof ingestTable, url: string, body: unknown, e: unknown, table?: string) =>
    fn({ request: new Request(url, { method: "POST", headers: { "x-ingest-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) }), env: e, params: { table } } as never);

  it("report mode (the default) writes the rows and lists the issues", async () => {
    const e = await env();
    const res = await post(ingestTable, "https://singlet.bio/api/ingest/sample_attr", { rows: [row(), row({ attr: "sex", value_norm: "M", ontology_id: null })] }, e, "sample_attr");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { written: number; validation: { mode: string; rows_with_issues: number; issues: { row: number; code: string }[] } };
    expect(body.written).toBe(2);
    expect(body.validation).toMatchObject({ mode: "report", rows_with_issues: 1 });
    expect(body.validation.issues.map((i) => `${i.row}:${i.code}`)).toEqual(["1:not_in_list"]);
  });
  it("enforce mode refuses the whole post with 422 and writes nothing", async () => {
    for (const [mode, url] of [["enforce", "https://singlet.bio/api/ingest/sample_attr"], [undefined, "https://singlet.bio/api/ingest/sample_attr?validate=enforce"]] as const) {
      const e = await env(mode);
      const res = await post(ingestTable, url, { rows: [row(), row({ ontology_id: "UBERON:9999999" })] }, e, "sample_attr");
      expect(res.status).toBe(422);
      expect(((await res.json()) as { validation: { counts: Record<string, number> } }).validation.counts).toEqual({ unknown_id: 1 });
      expect((await e.DB.prepare("SELECT COUNT(*) AS n FROM sample_attr").first<{ n: number }>())!.n).toBe(0);
    }
    const ok = await post(ingestTable, "https://singlet.bio/api/ingest/sample_attr?validate=enforce", { rows: [row()] }, await env(), "sample_attr");
    expect(ok.status).toBe(200);
  });
  it("the check-only route writes nothing and needs the token", async () => {
    const e = await env();
    const res = await post(annotationsCheck as never, "https://singlet.bio/api/ingest/annotations-check", { table: "sample_term", rows: [{ attr: "tissue", term_id: "UBERON:0002048" }, { attr: "organ", term_id: "UBERON:0002048" }] }, e);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { validation: { counts: Record<string, number> } }).validation.counts).toEqual({ unknown_attr: 1 });
    const bad = await annotationsCheck({ request: new Request("https://singlet.bio/api/ingest/annotations-check", { method: "POST", body: "{}" }), env: e } as never);
    expect(bad.status).toBe(401);
  });
});
