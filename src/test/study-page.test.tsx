import { describe, expect, it } from "vitest";
import type { GsmRow } from "@/integrations/api/types";
import type { CubeWire } from "@/lib/cube";
import { composition, compositionCsv, compositionTitle } from "@/lib/study-cells";
import { alsoDiffers, gridTitle, studyGrid } from "@/lib/study-grid";
import { studyAsks } from "@/lib/study-prompts";
import { contrastRows } from "@/lib/study-contrasts";
import type { StudyDesignView } from "../../functions/_shared/design-view";

const sample = (gsm: string, ch: Record<string, string>, over: Partial<GsmRow> = {}) => ({ gsm_id: gsm, characteristics: ch, protocol: "10xv3", tissue: null, sex: null, donor_id: null, ...over }) as unknown as GsmRow;
const level = (id: string, standard: string, gsms: string[], role = "other") => ({ id, label: standard, standard, role, ontology: [], gsms, n_units: gsms.length });
const design = (over: Partial<StudyDesignView> = {}): StudyDesignView =>
  ({
    study: "GSE1", rev: "r", tier: "candidate", tier_text: "", design_class: "case_control", summary: null,
    factors: [
      { id: "F2", name: "sampling site", type: "tissue_site", confidence: null, evidence: null, levels: [level("s1", "rectum", ["GSM1", "GSM2"]), level("s2", "colon", ["GSM3", "GSM4", "GSM5", "GSM6"])] },
      { id: "F1", name: "disease", type: "disease", confidence: null, evidence: null, levels: [level("d1", "colitis", ["GSM1", "GSM2", "GSM3"]), level("d2", "healthy", ["GSM4", "GSM5", "GSM6"])] },
    ],
    comparisons: [
      { id: "GSE1.c1", factor_id: "F1", factor: "disease", factor_type: "disease", test: "colitis", reference: "healthy", test_level: "d1", reference_level: "d2", symmetric: false, stated: true, grade: "A", replication_unit: "donor", pairing: null, n_test: 3, n_reference: 3, donors_test: null, donors_reference: null, confounds: [], shared: {}, differs: [], evidence: null },
    ],
    weaker: [], collapsed: [], held: 0, conflicts: [], abstentions: [], n_units: 6, status_counts: null,
    provenance: { model: null, prompt_version: null, paper_used: false, pubmed: [], method: null }, ...over,
  }) as StudyDesignView;
const six = ["GSM1", "GSM2", "GSM3", "GSM4", "GSM5", "GSM6"].map((g, i) => sample(g, { sex: i % 2 ? "F" : "male", tissue: "gut" }));

describe("the design figure", () => {
  it("groups the columns by what was compared, the reference first, whatever order the record has", () => {
    const g = studyGrid(six, design(), []);
    expect(g.main!.name).toBe("disease");
    expect(g.main!.levels.map((l) => [l.name, l.reference])).toEqual([["healthy", true], ["colitis", false]]);
    expect(g.columns.slice(0, 3).sort()).toEqual(["GSM4", "GSM5", "GSM6"]);
    expect(g.rows.map((r) => r.label)).toEqual(["Disease", "Sampling site", "Assay", "Sex"]); // a site factor stands for the tissue row
    expect(g.missing).toEqual(["age", "donor"]);
    expect(gridTitle(g)).toBe("Colitis against healthy, with assay the same in every sample");
  });

  it("takes the reference from a symmetric comparison that names no level", () => {
    const d = design();
    d.comparisons[0] = { ...d.comparisons[0], symmetric: true, reference_level: null };
    expect(studyGrid(six, d, []).main!.levels[0]).toMatchObject({ name: "healthy", reference: true });
  });

  it("leaves a gap where the record is silent and names a pooled library for both groups", () => {
    const d = design();
    d.factors[1].levels[0].gsms = ["GSM1", "GSM2", "GSM4"];
    const row = studyGrid(six, d, []).rows[0];
    expect(row.runs.map((r) => r.value)).toEqual(["healthy", "colitis", "healthy + colitis", null]);
  });

  it("falls back to what was deposited, and calls a control a reference", () => {
    const s = ["a", "b", "c", "d"].map((x, i) => sample(`GSM${i}`, { treatment: i < 2 ? "drug" : "Control", "sample id": x, sex: i % 2 ? "f" : "m" }));
    const g = studyGrid(s, null, [{ key: "sex", values: ["f", "m"], counts: [2, 2] }, { key: "sample id", values: ["a", "b", "c", "d"], counts: [1, 1, 1, 1] }, { key: "treatment", values: ["drug", "Control"], counts: [2, 2] }]);
    expect(g.curated).toBe(false);
    expect(g.main).toMatchObject({ name: "treatment" });
    expect(g.main!.levels[0]).toMatchObject({ name: "Control", reference: true });
    expect(g.rows.some((r) => /sample id/i.test(r.label))).toBe(false);
  });

  it("draws a study with one sample and nothing to compare", () => {
    const g = studyGrid([sample("GSM1", {})], null, []);
    expect(g.main).toBeNull();
    expect(gridTitle(g)).toBe("Assay the same in every sample");
  });

  it("says what else differs between two sides, with counts, and stays quiet about a small imbalance", () => {
    const g = studyGrid(six, design(), []);
    expect(alsoDiffers(g, "disease", ["GSM1", "GSM2", "GSM3"], ["GSM4", "GSM5", "GSM6"])).toEqual([{ label: "Sampling site", test: "rectum (2), colon (1)", reference: "colon (3)" }]);
  });
});

const cube = (): CubeWire =>
  ({
    v: 1,
    rows: { s: [0, 0, 0, 1, 1, 2], ct: [2, 3, 0, 2, 1, 2], sex: [0, 0, 0, 0, 0, 0], anc: [0, 0, 0, 0, 0, 0], n: [60, 30, 10, 40, 50, 99] },
    samples: { gsm: ["GSM1", "GSM2", "GSMother"], study: [0, 0, 0] },
    studies: [{ gse: "GSE1", title: "t", year: 2021 }],
    terms: {}, vocab: {}, sexes: ["unknown"], ancestries: [{ id: null, label: "unknown" }],
    cell_types: [{ id: null, label: "unknown", parent: -1 }, { id: "CL:1", label: "hematopoietic cell", parent: -1 }, { id: "CL:3", label: "T cell", parent: 4 }, { id: "CL:5", label: "monocyte", parent: 5 }, { id: "CL:2", label: "lymphocyte", parent: 1 }, { id: "CL:4", label: "myeloid leukocyte", parent: 1 }],
    scan: null, index_version: 1,
  }) as unknown as CubeWire;

describe("the cell share bars", () => {
  it("counts finer calls under their lineage, in the order of the design, and keeps cells without a call apart", () => {
    const c = composition(cube(), ["GSM2", "GSM1"]);
    expect(c.totals).toEqual([90, 100]);
    expect(c.groups.map((g) => [g.label, g.by])).toEqual([
      ["lymphocyte", [40, 60]],
      ["hematopoietic cell, no finer call", [50, 0]],
      ["myeloid leukocyte", [0, 30]],
      ["no call", [0, 10]],
    ]);
    expect(compositionTitle(c)).toBe("The largest group changes from sample to sample");
  });

  it("gathers the smallest types and loses no cell", () => {
    const c = composition(cube(), ["GSM1", "GSM2"], 1);
    expect(c.groups.map((g) => g.kind)).toEqual(["type", "rest", "none"]);
    expect(c.groups.reduce((a, g) => a + g.cells, 0)).toBe(c.cells);
    expect(compositionCsv(c, () => "x, y").split("\n")[0]).toBe("sample,group,cells,lymphocyte,2 smaller types,no call");
    expect(compositionCsv(c, () => "x, y")).toContain('GSM1,"x, y",100,60,30,10');
  });
});

describe("the assistant requests", () => {
  const s = { gse: "GSE1", title: "T", organism: "Human", tissue: "Gut", samples: 6 };
  it("name the study, the comparison and the unit of the test", () => {
    const [row] = contrastRows(design(), new Set(six.map((x) => x.gsm_id)));
    const asks = studyAsks(s, row);
    expect(asks[0].title).toBe("Which genes differ between colitis and healthy?");
    for (const a of asks.slice(0, 3)) expect(a.prompt).toContain("GSE1.c1 (colitis against healthy, 3 and 3 samples)");
    expect(asks[0].prompt).toContain("Never treat cells as replicates");
  });
  it("ask about cells and controls when nothing is compared", () => {
    expect(studyAsks(s, null).map((a) => a.key)).toEqual(["cells", "controls", "similar"]);
  });
});
