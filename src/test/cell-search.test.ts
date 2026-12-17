// @vitest-environment node
// Atlas-wide cell search (functions/_shared/cells): boolean filters over the cell index summary joined to the sample facts, ontology
// descendants, the natural-language reading, relaxations, the cell index pushdown and the vocabulary endpoint.
import { describe, expect, it } from "vitest";
import type { CellIndex } from "../../functions/_shared/cells/atlas-index";
import { hydrateFacts, ageYears, type FactsWire } from "../../functions/_shared/cells/sample-facts";
import { capped, normalizeOboId, canonicalWhere, cellPushdown, filterCellRows, parseWhere, QueryError, relaxations, rowScanWhere, runCellQuery } from "../../functions/_shared/cells/query";
import { parseCellQuestion, readAges, readAmount } from "../../functions/_shared/cells/nl";
import { assertQuestionUnderstood, cacheKey, fieldsBody, parseCellRequest, unmappedFor } from "../../functions/_shared/cells/http";
import { cellLineTypes, sampleColumns } from "../../functions/_shared/cells/export";
import { withCellLines } from "../../functions/_shared/cells/cell-lines";
import { buildAtlasCube, unlistedAbove } from "../../functions/_shared/cells/atlas-cube";
import { Cube, exactQc, NONE, noChoices, planParts, absenceLabel, ABSENCE, type Choices, type CubeWire } from "../lib/cube";
import { anyOf, choicesWhere, describeFields, scoped, whereToChoices, type FilterInfo } from "../lib/choices";
import { choiceParams, choicesFrom, hasLink, MAX_LINK, withChoices } from "../lib/choice-link";
import { decodeAtlas } from "../lib/atlas";
import { DISEASE_BRANCHES, diseaseGroup, diseaseTree } from "../../functions/_shared/disease-groups";
import { atlasLevels, levelRows, matchLevel, NO_NOT_RECORDED, sortLevels, type SortBy } from "../lib/levels";
import { finestStages, LIFE_STAGES, stageGroups, stageRow, stageStart } from "../../functions/_shared/life-stages";
import { cellTypeSentence, promptFor } from "../lib/prompt";

const cellTypes = [
  { code: 0, id: null, label: "unknown", anc: [] },
  { code: 1, id: "CL:0000084", label: "T cell", anc: ["CL:0000542", "CL:0000738"] },
  { code: 2, id: "CL:0000625", label: "CD8-positive, alpha-beta T cell", anc: ["CL:0000084", "CL:0000542", "CL:0000738"] },
  { code: 3, id: "CL:0000236", label: "B cell", anc: ["CL:0000542", "CL:0000738"] },
  { code: 4, id: "CL:0000182", label: "hepatocyte", anc: [] },
];
// rows: [so, ct, sex, anc, cells]
const ROWS = [
  [1, 2, 1, 1, 100], // GSM1: CD8, female, African
  [1, 3, 2, 2, 50], //        B, male, European
  [1, 1, 1, 0, 30], //        T, female
  [2, 2, 2, 0, 40], // GSM2: CD8, male
  [2, 0, 0, 0, 10], //        unknown
  [3, 4, 1, 0, 200], // GSM3: hepatocyte, female
  [4, 2, 1, 0, 999], // GSM4: not served (absent from the facts)
  [5, 2, 1, 0, 7], // GSM5: low QC
];
const GSM = [0, 1, 2, 3, 4, 5];
const GSE = [0, 1, 1, 2, 3, 2];

function makeIndex(): CellIndex {
  const col = (k: number) => ROWS.map((r) => r[k]);
  return {
    version: "20261027T2236Z-00000000",
    created_at: null,
    cellTypes,
    sexes: [
      { code: 0, id: null, label: "unknown" },
      { code: 1, id: "PATO:0000383", label: "female" },
      { code: 2, id: "PATO:0000384", label: "male" },
      { code: 3, id: null, label: "ambiguous" },
    ],
    ancestries: [
      { code: 0, id: null, label: "unknown", anc: [] },
      { code: 1, id: "HANCESTRO:0010", label: "African", anc: [] },
      { code: 2, id: "HANCESTRO:0005", label: "European", anc: [] },
    ],
    organisms: [],
    terms: { "CL:0000084": "T cell", "CL:0000542": "lymphocyte", "CL:0000738": "leukocyte", "CL:0000625": "CD8-positive, alpha-beta T cell", "CL:0000236": "B cell", "CL:0000182": "hepatocyte" },
    n: ROWS.length,
    ct: Uint16Array.from(col(1)),
    sex: Uint8Array.from(col(2)),
    anc: Uint8Array.from(col(3)),
    so: Uint32Array.from(col(0)),
    cells: Uint32Array.from(col(4)),
    maxSo: 5,
    gsmOf: Uint32Array.from(GSM),
    gseOf: Uint32Array.from(GSE),
    umiQ50: new Uint32Array(6),
    genesQ50: new Uint32Array(6),
    soOfGsm: new Map(GSM.map((g, so) => [g, so])),
    plan: { block_size: 256, blocks: {} },
    load: { bytes: 0, requests: 0, ms: 0 },
  };
}

function makeFacts() {
  const wire: FactsWire = {
    v: 1,
    built_at: "2026-10-28T00:00:00Z",
    policy: "alpha-2026-10-27e",
    gsm: ["GSM1", "GSM2", "GSM3", "GSM5"],
    gse: ["GSE1", "GSE1", "GSE2", "GSE2"],
    vocab: { organism: ["Homo sapiens", "Mus musculus"], assay: ["10x 3'"], chemistry: ["10xv3"], tissue_group: ["Lung", "Liver"], disease_group: ["Cancer"] },
    organism: [0, 0, 1, 1],
    assay: [0, 0, 0, -1],
    chemistry: [0, 0, 0, 0],
    tissue_group: [0, 0, 1, 1],
    disease_group: [0, -1, -1, -1],
    qc_tier: [0, 0, 0, 1],
    called: [180, 50, 200, 7],
    umi: [3000, 2500, 1500, 300],
    genes: [1200, 1100, 900, 200],
    mito: [0.05, 0.04, 0.1, 0.3],
    mapping: [0.9, 0.9, 0.85, 0.4],
    age: [ageYears(60, "years"), ageYears(30, "years"), ageYears(8, "weeks"), null],
    year: [2021, 2021, 2023, 2023],
    pub: [1, 1, 0, 0],
    donor_status: [2, 1, 0, 0],
    sample_kind: [1, 1, 4, 0],
    tissue_type: [1, 1, 4, 0],
    tumor_sample_type: [2, 0, 0, 0],
    perturbation: [0, 4, 1, 0],
    terms: {
      tissue: { "UBERON:0002048": [0, 1], "UBERON:0002107": [2, 3] },
      disease: { "MONDO:0008903": [0], "PATO:0000461": [1] },
      development_stage: { "HsapDv:0000267": [0], "HsapDv:0000266": [1], "HsapDv:0000055": [3] },
      cell_line: { CVCL_0004: [2] },
    },
    ancestors: {
      "UBERON:0002048": ["UBERON:0000062"],
      "UBERON:0002107": ["UBERON:0000062"],
      "MONDO:0008903": ["MONDO:0004992", "MONDO:0005070"],
      "PATO:0000461": [],
      "HsapDv:0000267": ["HsapDv:0000258"],
      "HsapDv:0000266": ["HsapDv:0000258"],
      "HsapDv:0000055": ["HsapDv:0000037"],
      // CL closure from D1: an ancestor the labeller's own levels do not list
      "CL:0000236": ["CL:0000945"],
    },
    labels: {
      "UBERON:0002048": "lung",
      "UBERON:0002107": "liver",
      "UBERON:0000062": "organ",
      "MONDO:0008903": "lung cancer",
      "MONDO:0004992": "cancer",
      "MONDO:0005070": "neoplasm",
      "PATO:0000461": "normal",
      "HsapDv:0000258": "adult stage",
      "HsapDv:0000267": "middle aged stage",
      "HsapDv:0000266": "young adult stage",
      "HsapDv:0000055": "18th week post-fertilization stage",
      "HsapDv:0000037": "fetal stage",
      "CL:0000945": "lymphocyte of B lineage",
      CVCL_0004: "K-562",
    },
    synonyms: { lung: ["UBERON:0002048"], liver: ["UBERON:0002107"], "lung cancer": ["MONDO:0008903"], cancer: ["MONDO:0004992"], tumor: ["MONDO:0005070"], "t cell": ["CL:0000084"], "k 562": ["CVCL_0004"], k562: ["CVCL_0004"], "cytotoxic t cell": ["CL:0000625"], tc: ["CL:0000625"], nsclc: ["MONDO:0008903"], hepatic: ["UBERON:0002107"] },
  };
  return hydrateFacts(wire, 0, "edge");
}

const idx = makeIndex();
const facts = makeFacts();
const run = (where: unknown, include_low_qc = false) => runCellQuery({ where: parseWhere(where), include_low_qc, limit: 20, offset: 0 }, idx, facts);

describe("cell search: evaluation", () => {
  it("counts every served, QC-passed cell without a filter; low-QC samples only when asked; unserved samples never", () => {
    expect(run({}).totals).toMatchObject({ cells: 430, samples: 3, studies: 2 });
    expect(run({}, true).totals.cells).toBe(437);
  });

  it("matches a cell type and its descendants, and reports the descendant terms that contributed", () => {
    const r = run({ cell_type: "T cell" });
    expect(r.totals.cells).toBe(170);
    const f = r.filters[0];
    expect(f.values[0].ids).toEqual(["CL:0000084"]);
    expect(f.contributing.map((c) => [c.id, c.cells])).toEqual([
      ["CL:0000625", 140],
      ["CL:0000084", 30],
    ]);
    expect(run({ and: [{ field: "cell_type", any: ["CL:0000084"], exact: true }] }).totals.cells).toBe(30);
    expect(run({ cell_type: "lymphocyte" }).totals.cells).toBe(220);
    // an ancestor known only from the D1 closure
    expect(run({ cell_type: "lymphocyte of B lineage" }).totals.cells).toBe(50);
  });

  it("expands sample ontology terms through the closure (cancer finds lung cancer; adult finds its stages)", () => {
    const r = run({ disease: "cancer" });
    expect(r.totals.cells).toBe(180);
    expect(r.filters[0].contributing.map((c) => c.label)).toEqual(["lung cancer"]);
    expect(run({ development_stage: "adult" }).totals.cells).toBe(230);
    expect(run({ tissue: "organ" }).totals.cells).toBe(430);
  });

  it("combines with AND, OR and NOT across cell and sample fields", () => {
    expect(run({ or: [{ tissue: "liver" }, { cell_type: "B cell" }] }).totals.cells).toBe(250);
    expect(run({ not: { sex: "male" } }).totals.cells).toBe(340);
    expect(run({ cell_type: "CD8 T cell", not_sex: "male", tissue: "lung" }).totals.cells).toBe(100);
    expect(run({ and: [{ or: [{ sex: "female" }, { ancestry: "European" }] }, { not: { tissue: "liver" } }] }).totals.cells).toBe(180);
    expect(run({ ancestry: "African" }).totals.cells).toBe(100);
  });

  it("filters on numbers, enums, booleans and accessions", () => {
    expect(run({ age_years: [18, 65] }).totals.cells).toBe(230);
    expect(run({ age_years: "..1" }).totals.cells).toBe(200);
    expect(run({ organism: "mouse" }).totals.cells).toBe(200);
    expect(run({ donor_status: "healthy" }).totals.cells).toBe(50);
    expect(run({ perturbation: "control" }).totals.cells).toBe(50);
    expect(run({ has_publication: true }).totals.cells).toBe(230);
    expect(run({ study: "GSE2" }).totals.cells).toBe(200);
    expect(run({ mito_fraction: [null, 0.06] }).totals.cells).toBe(230);
  });

  it("breaks the answer down by every facet, per study and sample", () => {
    const r = run({ cell_type: "T cell" });
    expect(r.studies).toEqual([{ gse_id: "GSE1", cells: 170, samples: 2 }]);
    expect(r.facets.sex.map((x) => [x.label, x.cells])).toEqual([
      ["female", 130],
      ["male", 40],
    ]);
    expect(r.facets.tissue[0]).toMatchObject({ label: "lung", cells: 170, samples: 2 });
    expect(r.cell_type_lineage[0]).toMatchObject({ id: "CL:0000084", cells: 170 });
  });

  it("refuses unknown fields and values with a message", () => {
    expect(() => run({ colour: "blue" })).toThrow(QueryError);
    expect(() => run({ cell_type: "unicorn cell" })).toThrow(/unicorn cell/);
  });

  it("gives relaxations when nothing matches", () => {
    const where = parseWhere({ cell_type: "hepatocyte", tissue: "lung" });
    expect(runCellQuery({ where, include_low_qc: false, limit: 5, offset: 0 }, idx, facts).totals.cells).toBe(0);
    const rx = relaxations(where, false, idx, facts);
    expect(rx).toEqual(
      expect.arrayContaining([
        { filter: "cell_type=hepatocyte", alone: 200, without: 230 },
        { filter: "tissue=lung", alone: 230, without: 200 },
      ])
    );
  });
});

describe("cell search: sample type fields", () => {
  it("filters on CELLxGENE tissue_type, GDC tumour sample type and a Cellosaurus line by accession or name", () => {
    const line = run({ tissue_type: "cell line" });
    expect(line.totals.samples).toBe(1);
    expect(run({ cell_line: "CVCL_0004" }).totals).toEqual(line.totals);
    expect(run({ cell_line: "K-562" }).totals).toEqual(line.totals);
    expect(run({ cell_line: "cvcl_0004" }).totals).toEqual(line.totals);
    expect(run({ tumor_sample_type: "primary tumor" }).totals.samples).toBe(1);
    expect(run({ tissue_type: "tissue" }).totals.samples).toBe(2);
  });
});

describe("cell search: query forms", () => {
  it("reads the flat and the tree form to the same canonical filter", () => {
    const a = parseWhere({ cell_type: ["T cell"], sex: "female" });
    const b = parseWhere({ and: [{ field: "sex", any: ["female"] }, { field: "cell_type", any: ["T cell"] }] });
    expect(canonicalWhere(a)).toBe(canonicalWhere(b));
  });

  it("reads GET parameters: flat fields, not_, | and min..max", () => {
    const p = parseCellRequest(new URL("https://singlet.bio/api/cells?cell_type=T%20cell|B%20cell&not_sex=male&age_years=18..65&limit=5"), null);
    expect(p.query.limit).toBe(5);
    expect(run(JSON.parse(canonicalWhere(p.query.where))).totals.cells).toBeGreaterThan(0);
    expect(cacheKey(p)).toContain("w=");
  });

  it("pushes plain AND-ed cell filters down to the cell index, and not OR / NOT ones", () => {
    expect(cellPushdown(parseWhere({ cell_type: "T cell", sex: "female", tissue: "lung" }), idx, facts)).toEqual({ cell_type: ["CL:0000084"], sex: ["female"] });
    expect(cellPushdown(parseWhere({ or: [{ cell_type: "T cell" }, { sex: "female" }] }), idx, facts)).toBeNull();
    expect(cellPushdown(parseWhere({ not_cell_type: "T cell" }), idx, facts)).toBeNull();
    expect(rowScanWhere(parseWhere({ cell_type: "T cell", n_umi: "500.." }), idx, facts, ["GSM1"])).toEqual({ samples: ["GSM1"], cell_type: ["CL:0000084"], ranges: { n_umi: [500, null] } });
    expect(() => rowScanWhere(parseWhere({ or: [{ cell_type: "T cell" }, { n_umi: "500.." }] }), idx, facts, [])).toThrow(QueryError);
  });

  it("filters a page of cells itself when the index cannot (OR across cell fields)", () => {
    const keep = filterCellRows(parseWhere({ or: [{ cell_type: "B cell" }, { sex: "female" }] }), idx, facts, {
      gsm: ["GSM1", "GSM1", "GSM2", "GSM4"],
      cell_type: ["CL:0000236", "CL:0000625", "CL:0000625", "CL:0000625"],
      sex: ["male", "female", "male", "female"],
      ancestry: [null, null, null, null],
    });
    expect([...keep]).toEqual([0, 1]);
  });
});

describe("cell search: natural language", () => {
  it("reads a question into filters at their ontology terms", () => {
    const p = parseCellQuestion("female CD8 T cells from adult lung tumours", idx, facts);
    expect(p.readings.map((r) => [r.field, r.values])).toEqual([
      ["sex", ["female"]],
      ["cell_type", ["CL:0000625"]],
      ["development_stage", expect.arrayContaining(["HsapDv:0000258"])],
      ["tissue", ["UBERON:0002048"]],
      ["disease", ["MONDO:0005070"]],
    ]);
    expect(runCellQuery({ where: p.where, include_low_qc: false, limit: 5, offset: 0 }, idx, facts).totals.cells).toBe(100);
  });

  it("reads the plain words for donors under 18", () => {
    for (const q of ["pediatric T cells", "paediatric T cells", "T cells from children"]) {
      const p = parseCellQuestion(q, idx, facts);
      expect(p.unparsed, q).toEqual([]);
      // HsapDv's pediatric stage ends at 15: ages 15 to 17 are named beside it
      expect(p.readings.find((r) => r.field === "development_stage")?.values, q).toEqual(["HsapDv:0000264", "HsapDv:0000109", "HsapDv:0000110", "HsapDv:0000111"]);
    }
  });

  it("negates, ORs one field and leaves unknown words", () => {
    const p = parseCellQuestion("B cells or T cells not from liver in zorbland", idx, facts);
    expect(p.readings.map((r) => `${r.negated ? "not " : ""}${r.field}=${r.values.join("|")}`)).toEqual(["cell_type=CL:0000236|CL:0000084", "not tissue=UBERON:0002107"]);
    expect(p.unparsed).toEqual(["zorbland"]);
  });
});

describe("cell search: ages and sources in words", () => {
  const range = (q: string) => {
    const r = readAges(q).reading;
    return r ? [r.min ?? null, r.max ?? null] : null;
  };
  it("reads an age as a range of whole recorded years", () => {
    expect(range("T cells from patients over the age of 70")).toEqual([70, null]);
    expect(range("donors older than 65 years")).toEqual([65, null]);
    expect(range("aged 70 and over")).toEqual([70, null]);
    expect(range("80+")).toEqual([80, null]);
    expect(range("children under 12")?.[0]).toBeNull();
    expect(range("children under 12")?.[1]).toBeCloseTo(12, 3);
    expect(range("children under 12")![1]!).toBeLessThan(12);
    expect(range("between the ages of 20 and 40")).toEqual([20, 40]);
    expect(range("30-50 years old")).toEqual([30, 50]);
    const exact = range("a 45-year-old donor")!;
    expect(exact[0]).toBe(45);
    expect(exact[1]!).toBeLessThan(46);
  });
  it("turns a negated bound around", () => {
    const over = range("T cells from donors not over 70")!;
    expect(over[0]).toBeNull();
    expect(over[1]!).toBeLessThan(70);
    expect(over[1]!).toBeGreaterThan(69.9);
    expect(range("not under 18")).toEqual([18, null]);
    expect(readAges("T cells not over 70 from lung").rest.replace(/\s+/g, " ").trim()).toBe("T cells from lung");
    const p = parseCellQuestion("T cells from lung not over 50", idx, facts);
    expect(p.readings.find((r) => r.field === "age_years")?.labels[0]).toBe("under 50");
    expect(p.readings.every((r) => !r.negated)).toBe(true);
  });
  it("does not take a count, a name or another unit for an age", () => {
    for (const q of [
      "over 500 cells", "more than 200 genes", "over 5,000 UMIs", "under 10 samples", "T cells", "lung over time", "over 300",
      "Ki-67+ T cells", "COVID-19+ patients", "IL-2+ cells", "CD8+ T cells", "over 100 macrophages", "over 50 B cells from lung",
      "infants under 6 months", "mice aged 8 weeks", "between 6 and 12 months", "UBERON:0002048 T cells", "10x 3' lung",
    ])
      expect(range(q), q).toBeNull();
  });
  it("keeps looking after a number that is not an age", () => {
    expect(range("over 200 T cells from donors over 70")).toEqual([70, null]);
    expect(range("over 500 cells from donors older than 65")).toEqual([65, null]);
  });
  it("does not guess at an age that is not one range", () => {
    for (const q of ["lung T cells under 30 or over 50", "children under 12 or adults over 65", "T cells not aged 20 to 40"]) {
      const r = readAges(q);
      expect(r.reading, q).toBeNull();
      expect(r.unused.length, q).toBeGreaterThan(0);
    }
    const p = parseCellQuestion("T cells from lung under 30 or over 50", idx, facts);
    expect(p.readings.map((r) => r.field)).toEqual(["cell_type", "tissue"]);
    expect(p.unparsed).toEqual(expect.arrayContaining(["under 30", "over 50"]));
    // one range said twice narrows
    expect(range("donors over 60 and under 80")?.[0]).toBe(60);
    expect(range("donors over 60 and under 80")![1]!).toBeLessThan(80);
  });
  it("keeps negation with the age it belongs to", () => {
    const a = parseCellQuestion("T cells not over 70 from lung", idx, facts);
    expect(a.readings.map((r) => `${r.negated ? "not " : ""}${r.field}`)).toEqual(["cell_type", "tissue", "age_years"]);
    expect(a.readings[2].max).toBeLessThan(70);
    const b = parseCellQuestion("T cells from lung, not over 70", idx, facts);
    expect(b.readings.map((r) => `${r.negated ? "not " : ""}${r.field}`)).toEqual(["cell_type", "tissue", "age_years"]);
    expect(b.readings[2].labels[0]).toBe("under 70");
  });
  it("puts the age into the filter and takes its words out of the question", () => {
    const p = parseCellQuestion("T cells from adult lung in patients over the age of 50", idx, facts);
    const age = p.readings.find((r) => r.field === "age_years")!;
    expect([age.min, age.max, age.labels[0]]).toEqual([50, null, "50 and over"]);
    expect(p.unparsed).toEqual([]);
    expect(JSON.stringify(p.where)).toContain('{"field":"age_years","min":50}');
    // the fixture's lung donors are 60 and 30: only the first is 50 or over
    const all = runCellQuery({ where: parseCellQuestion("T cells from lung", idx, facts).where, include_low_qc: false, limit: 5, offset: 0 }, idx, facts).totals.cells;
    const old = runCellQuery({ where: parseCellQuestion("T cells from lung over the age of 50", idx, facts).where, include_low_qc: false, limit: 5, offset: 0 }, idx, facts).totals.cells;
    expect(old).toBeGreaterThan(0);
    expect(old).toBeLessThan(all);
  });
  it("reads how many cells are wanted, and leaves other numbers alone", () => {
    expect(readAmount("20,000 macrophages from the lung").amount).toBe(20000);
    expect(readAmount("100k T cells").amount).toBe(100000);
    expect(readAmount("1.5 million neurons").amount).toBe(1500000);
    expect(readAmount("5000 cells from liver").amount).toBe(5000);
    expect(readAmount("give me 5000 T cells").amount).toBe(5000);
    expect(readAmount("please send me about 2,000 B cells").amount).toBe(2000);
    for (const q of [
      "CD8 T cells", "10x 3' lung", "T cells from 2021", "GSE138867", "GSE 138867", "50 cells", "IL-17 producing cells", "HLA-DR+ monocytes",
      "B cells from 120 samples", "top 2,000 genes in T cells", "organoids at day 100", "UBERON:0002048 T cells", "CL:0000236", "MONDO:0005015 lung",
      "120 samples of lung", "2021 lung studies", "over 100 macrophages",
    ])
      expect(readAmount(q).amount, q).toBeNull();
    // an ontology id keeps naming its term
    const byId = parseCellQuestion("UBERON:0002048 T cells", idx, facts);
    expect(byId.amount).toBeUndefined();
    expect(byId.readings.map((r) => [r.field, r.values])).toEqual(expect.arrayContaining([["tissue", ["UBERON:0002048"]]]));
    expect(byId.unparsed).toEqual([]);
    expect(parseCellQuestion("give me 5000 T cells from lung", idx, facts).unparsed).toEqual([]);
    const p = parseCellQuestion("5,000 T cells from lung", idx, facts);
    expect(p.amount).toBe(5000);
    expect(p.unparsed).toEqual([]);
    expect(p.readings.map((r) => r.field)).toEqual(["cell_type", "tissue"]);
  });
  it("reads a disease and healthy donors as two sides, not two conditions on one donor", () => {
    const both = { field: "disease", any: ["MONDO:0008903", "PATO:0000461"] };
    for (const q of ["lung cancer versus healthy controls", "healthy donors vs. lung cancer", "lung cancer and healthy donors", "lung cancer vs normal"]) {
      const p = parseCellQuestion(q, idx, facts);
      expect([q, p.where, p.unparsed]).toEqual([q, both, []]);
      expect(run(p.where).totals.samples, q).toBe(2);
    }
    // one side alone stays what it was, and "normal" is a donor only in a comparison
    expect(parseCellQuestion("T cells from healthy donors", idx, facts).where).toEqual({ and: [{ field: "cell_type", any: ["CL:0000084"] }, { field: "donor_status", any: ["healthy"] }] });
    expect(parseCellQuestion("lung cancer normal", idx, facts).unparsed).toEqual(["normal"]);
    // two sides that share no kind of filter are each what they say
    const vs = parseCellQuestion("lung cancer vs liver", idx, facts);
    expect([vs.unparsed, vs.groups?.a.where, vs.groups?.b.where]).toEqual([[], { field: "disease", any: ["MONDO:0008903"] }, { field: "tissue", any: ["UBERON:0002107"] }]);
    expect(parseCellQuestion("healthy donors not lung cancer", idx, facts).where).toEqual({ and: [{ field: "donor_status", any: ["healthy"] }, { not: { field: "disease", any: ["MONDO:0008903"] } }] });
  });
  it("reads a possessive name as the ontology writes it", () => {
    const f = makeFacts();
    f.labels["MONDO:0008903"] = "Alzheimer disease";
    f.built_at += "-possessive";
    expect(parseCellQuestion("Alzheimer's disease", idx, f)).toMatchObject({ where: { field: "disease", any: ["MONDO:0008903"] }, unparsed: [] });
  });
  it("reads PBMCs as cells taken from blood", () => {
    const p = parseCellQuestion("T cells from PBMCs", idx, facts);
    expect(p.readings.map((r) => [r.field, r.values])).toEqual([
      ["cell_type", ["CL:0000084"]],
      ["tissue", ["UBERON:0000178"]],
    ]);
    expect(p.unparsed).toEqual([]);
  });
});

describe("cell search: vocabulary", () => {
  it("lists every field with its coverage", () => {
    const b = fieldsBody({ idx, facts, ms: { index: 0, facts: 0 }, cold: { index: false, facts: "edge" } }) as { fields: { name: string; coverage: Record<string, number> | null }[] };
    const cov = Object.fromEntries(b.fields.map((f) => [f.name, f.coverage]));
    expect(cov.tissue).toMatchObject({ samples: 3, samples_share: 1 });
    expect(cov.disease).toMatchObject({ samples: 2, cells: 230 });
    expect(cov.ancestry).toMatchObject({ cells: 150 });
    expect(b.fields.map((f) => f.name)).toEqual(expect.arrayContaining(["cell_type", "sex", "ancestry", "tissue", "disease", "development_stage", "study", "year"]));
  });
});

describe("cell search: one set of totals", () => {
  it("totals the vocabulary over the same samples as a search with no filter, and says when the index was built", () => {
    // GSM3 is in the facts, which are live, but the daily index has not read it yet: it must not raise the sample count
    const keep = ROWS.flatMap((r, i) => (r[0] === 3 ? [] : [i]));
    const ahead: CellIndex = { ...idx, version: "20261028T0000Z-00000000", n: keep.length };
    for (const k of ["ct", "sex", "anc", "so", "cells"] as const) (ahead as unknown as Record<string, unknown>)[k] = idx[k].filter((_: number, i: number) => keep.includes(i));
    const all = runCellQuery({ where: null, include_low_qc: false, limit: 20, offset: 0 }, ahead, facts);
    expect(all.totals).toMatchObject({ cells: 230, samples: 2, studies: 1 });
    const b = fieldsBody({ idx: ahead, facts, ms: { index: 0, facts: 0 }, cold: { index: false, facts: "edge" } }) as { totals: Record<string, number>; basis: Record<string, unknown> };
    expect(b.totals).toEqual({ cells: 230, samples: 2, studies: 1 });
    expect(b.basis).toHaveProperty("index_created_at");
    expect(b.basis.served).toMatch(/rebuilt daily/);
  });
});

describe("cell search: coverage gaps of the filters", () => {
  it("counts the served samples and cells a sample-level filter cannot see", () => {
    const u = unmappedFor(parseWhere({ cell_type: "T cell", disease: "cancer", tissue: "lung" }), false, idx, facts);
    // GSM3 (200 hepatocytes) has no disease term; every served sample has a tissue; cell_type is per cell (not listed)
    expect(u.map((x) => x.field).sort()).toEqual(["disease", "tissue"]);
    expect(u.find((x) => x.field === "disease")).toMatchObject({ samples: 1, cells: 200 });
    expect(u.find((x) => x.field === "tissue")).toMatchObject({ samples: 0, cells: 0 });
  });
  it("counts low-QC samples only when asked", () => {
    const u = unmappedFor(parseWhere({ disease: "cancer" }), true, idx, facts);
    expect(u[0]).toMatchObject({ field: "disease", samples: 2 });
  });
  it("is empty without sample-level filters", () => {
    expect(unmappedFor(parseWhere({ cell_type: "T cell", sex: "female" }), false, idx, facts)).toEqual([]);
    expect(unmappedFor(null, false, idx, facts)).toEqual([]);
  });
});

describe("cell export: sample columns", () => {
  it("gives each exported sample its facts, labels and ontology ids", () => {
    const cols = sampleColumns(makeFacts(), ["GSM1", "GSM3", "GSM404"]);
    expect(Object.keys(cols).sort()).toEqual(["GSM1", "GSM3"]);
    expect(cols.GSM1).toMatchObject({
      organism: "Homo sapiens",
      assay: "10x 3'",
      tissue: "lung",
      tissue_ontology_term_id: "UBERON:0002048",
      disease: "lung cancer",
      disease_ontology_term_id: "MONDO:0008903",
      development_stage: "middle aged stage",
      donor_status: "diseased",
      age_years: 60,
      cell_line: null,
    });
    // CELLxGENE's names and its words for "not stated" and "does not apply"
    expect(cols.GSM1).toMatchObject({ organism_ontology_term_id: "NCBITaxon:9606", assay_stated: "10x 3'", is_primary_data: "True", self_reported_ethnicity_ontology_term_id: "unknown", ancestry_stated: null });
    expect(cols.GSM3).toMatchObject({ self_reported_ethnicity: "na" });
    expect(cols.GSM3).toMatchObject({ organism: "Mus musculus", tissue: "liver", disease: null, cell_line: "K-562" });
    const f = makeFacts();
    f.termSamples.set("ancestry", new Map([["HANCESTRO:0016", [0]]]));
    f.sets = { ...f.sets, donor_id: { "GSE1/D1": [0] }, genotype: { "APOE 3/3": [0], "TP53 knockout": [0] } };
    expect(sampleColumns(f, ["GSM1"]).GSM1).toMatchObject({ self_reported_ethnicity: "African American", self_reported_ethnicity_ontology_term_id: "HANCESTRO:0568", donor_id: "GSE1/D1", genotype: "APOE 3/3 || TP53 knockout" });
    // the K-562 sample's cells take its line as cell type in the export
    expect(cellLineTypes(makeFacts(), ["GSM1", "GSM3", "GSM3"])).toEqual({ GSM3: { id: "CVCL_0004", label: "K-562" } });
  });
});

describe("cell lines carry their line as cell type", () => {
  // GSM3 is the K-562 sample of the fixture; the labeller called its 200 cells hepatocytes
  const lidx = withCellLines(makeIndex(), facts);
  const lrun = (where: unknown) => runCellQuery({ where: parseWhere(where), include_low_qc: false, limit: 20, offset: 0 }, lidx, facts);

  it("drops the labeller's type on a cell line and answers by the line's name, id or synonym", () => {
    expect(lrun({ cell_type: "hepatocyte" }).totals.cells).toBe(0);
    for (const v of ["K-562", "CVCL_0004", "k562", "cultured cell"]) expect(lrun({ cell_type: v }).totals.cells, v).toBe(200);
    expect(lrun({ cell_type: "T cell" }).totals.cells).toBe(run({ cell_type: "T cell" }).totals.cells);
    expect(lrun({ cell_type: "K-562" }).facets.cell_type.map((f) => f.label)).toEqual(["K-562"]);
  });

  it("filters a cell-line page here: the data Worker only has the labeller's types", () => {
    expect(cellPushdown(parseWhere({ cell_type: "K-562" }), lidx, facts)).toBeNull();
    expect(cellPushdown(parseWhere({ cell_type: "T cell" }), lidx, facts)).not.toBeNull();
    const keep = filterCellRows(parseWhere({ cell_type: "K-562" }), lidx, facts, {
      gsm: ["GSM3", "GSM3", "GSM1"],
      cell_type: ["CL:0000182", null, "CL:0000182"],
      sex: ["female", "female", "female"],
      ancestry: [null, null, null],
    });
    expect([...keep]).toEqual([0, 1]);
  });
});

describe("cell search: ontology ids and unreadable questions", () => {
  it("normalizes OBO id variants", () => {
    expect(["CL:0000084", "cl:84", "CL_0000084", "cl:0000084", " CL:84 "].map(normalizeOboId)).toEqual(Array(5).fill("CL:0000084"));
    expect(normalizeOboId("UBERON:2048")).toBe("UBERON:0002048");
    expect(normalizeOboId("HANCESTRO:0010")).toBe("HANCESTRO:0010");
    expect(normalizeOboId("T cell")).toBe("T cell");
  });

  it("reads a bare CL id in a question as that term (descendants follow from the filter)", () => {
    for (const q of ["CL:0000084", "cl:84", "CL_0000084", "female CL:0000084"]) {
      const p = parseCellQuestion(q, idx, facts);
      const ct = p.readings.find((r) => r.field === "cell_type");
      expect(ct?.values, q).toEqual(["CL:0000084"]);
      expect(p.unparsed, q).toEqual([]);
    }
  });

  it("an id variant in `where` selects the term and its descendants", () => {
    const base = run({ cell_type: "CL:0000084" }).totals.cells;
    expect(base).toBeGreaterThan(0);
    for (const v of ["cl:84", "CL_0000084", "T cell"]) expect(run({ cell_type: v }).totals.cells, v).toBe(base);
  });

  it("an unknown id or label yields zero cells or an error, never every cell", () => {
    const all = run({ cell_type: "CL:0000084" }).totals.cells;
    const some = (() => {
      try {
        return run({ cell_type: "CL:9999999" }).totals.cells;
      } catch (e) {
        expect(e).toBeInstanceOf(QueryError);
        return 0;
      }
    })();
    expect(some).toBe(0);
    expect(all).toBeGreaterThan(0);
  });

  it("a question that places no term is an error, not every cell", () => {
    const nl = parseCellQuestion("CL:9999999 zorblax", idx, facts);
    expect(nl.readings).toEqual([]);
    expect(() => assertQuestionUnderstood("CL:9999999 zorblax", nl, false)).toThrow(QueryError);
    const ok = parseCellQuestion("CL:0000084", idx, facts);
    expect(() => assertQuestionUnderstood("CL:0000084", ok, false)).not.toThrow();
  });
});

describe("atlas cube: the browser's recount and filters agree with the API", () => {
  const atlas = async () => {
    const info = async () => new Map([["GSE1", { title: "A study", year: 2021, pmid: "12345", authors: "Doe J, Roe R" }]]);
    const built = await buildAtlasCube(idx, facts, info);
    const raw = await new Response(new Blob([built.body]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    return new Cube(decodeAtlas(raw) as unknown as CubeWire);
  };
  const ctKey = (cube: Cube, id: string) => cube.w.cell_types.findIndex((t) => t.id === id);
  it("round-trips through the binary form and counts every served cell", async () => {
    const cube = await atlas();
    const all = run(null);
    const rc = cube.recount(noChoices());
    expect(rc.cells).toBe(all.totals.cells);
    expect(rc.samples).toBe(all.totals.samples);
    expect(rc.studies).toBe(all.totals.studies);
    const st = rc.studyRows.find((s) => s.gse === "GSE1")!;
    expect([st.title, st.pmid, st.authors]).toEqual(["A study", "12345", "Doe J, Roe R"]);
    expect(rc.fields.tissue.find((v) => v.label === "lung")!.cells).toBe(run({ tissue: "lung" }).totals.cells);
  });
  it("places a sample before birth by its development stage", async () => {
    const cube = await atlas();
    const c = noChoices();
    c.low = true;
    const rc = cube.recount(c);
    expect(rc.age.unknown).toBe(0);
    expect(rc.age.cells[1]).toBe(7); // 2nd trimester: GSM5's 7 cells
  });
  it("low-QC samples count only when asked", async () => {
    const cube = await atlas();
    const c = noChoices();
    c.low = true;
    expect(cube.recount(c).cells).toBe(run(null, true).totals.cells);
  });
  it("every set of checkboxes is the filter it turns into", async () => {
    const cube = await atlas();
    const liver = cube.w.terms.tissue.findIndex((t) => t[1] === "liver");
    const lung = cube.w.terms.tissue.findIndex((t) => t[1] === "lung");
    const cases: ((c: Choices) => void)[] = [
      (c) => (c.out.cell_type = new Set(cube.subtree(ctKey(cube, "CL:0000084")))),
      (c) => (c.out.cell_type = new Set([ctKey(cube, "CL:0000084")])), // T cell called as T cell, CD8 calls kept
      (c) => (c.out.sex = new Set([1])),
      (c) => (c.out.ancestry = new Set([0])),
      (c) => (c.out.tissue = new Set([liver])),
      (c) => (c.out.tissue = new Set([NONE])),
      (c) => (c.out.tissue = new Set([NONE, liver])),
      (c) => (c.out.tissue = new Set([NONE, liver, lung])),
      (c) => (c.out.organism = new Set([1])),
      // the fields that name a kind of sample list "not a ..." too, and it can be unchecked
      (c) => (c.out.cell_line = new Set([NONE])),
      (c) => (c.out.perturbation = new Set([NONE])),
      (c) => (c.out.tumor_sample_type = new Set([NONE])),
      (c) => (c.out.sorted = new Set([NONE])),
      (c) => c.studies.add(0),
      (c) => (c.age = [20, 70]),
      (c) => ((c.age = [20, 70]), (c.noAge = true)),
      (c) => ((c.out.sex = new Set([2])), (c.age = [20, 70])),
      (c) => (c.keep = new Set([0])),
      (c) => (c.out.tissue = new Set([NONE, ...cube.w.terms.tissue.map((_, i) => i)])),
      (c) => (c.studies = new Set(cube.w.studies.map((_, i) => i))),
      // before birth: the low-QC sample is at 18 weeks post-fertilization
      (c) => ((c.low = true), (c.age = [-0.6, -0.1])),
      (c) => ((c.low = true), (c.age = [-0.6, 40])),
      (c) => ((c.low = true), (c.age = [-0.6, 40]), (c.noAge = true)),
      (c) => ((c.low = true), (c.noAge = true)),
      (c) => ((c.low = true), (c.age = [20, 70])),
    ];
    for (const set of cases) {
      const c = noChoices();
      set(c);
      const w = choicesWhere(cube, c);
      expect([JSON.stringify(w), cube.recount(c).cells]).toEqual([JSON.stringify(w), run(w, c.low).totals.cells]);
    }
  });
  it("a question's filter checks the boxes that count the same cells", async () => {
    const cube = await atlas();
    const wheres: unknown[] = [
      { field: "cell_type", any: ["T cell"] },
      { field: "tissue", any: ["lung"] },
      { and: [{ field: "tissue", any: ["organ"] }, { not: { field: "sex", any: ["male"] } }] },
      { field: "disease", any: ["cancer"] },
      { field: "organism", any: ["human"] },
      { field: "sample", any: ["GSM1", "GSM3"] },
    ];
    for (const where of wheres) {
      const r = run(where);
      const { choices, unplaced } = whereToChoices(where, r.filters as FilterInfo[], cube);
      expect(unplaced).toEqual([]);
      expect([JSON.stringify(where), cube.recount(choices).cells]).toEqual([JSON.stringify(where), r.totals.cells]);
    }
  });
  it("choices survive the trip through the page's address", async () => {
    const cube = await atlas();
    const cases: ((c: Choices) => void)[] = [
      () => {},
      (c) => (c.out.disease = new Set([0])),
      (c) => (c.out.disease = new Set([0, 1, NONE])),
      (c) => ((c.out.cell_type = new Set([0, 2])), (c.out.sex = new Set([1]))),
      (c) => (c.out.tissue = new Set([NONE])),
      (c) => ((c.studies = new Set([1])), (c.low = true), (c.noAge = true), (c.age = [-0.5, 40])),
      (c) => ((c.keep = new Set([0, 2])), (c.year = [2020, 2022]), (c.umi = [500, 20000])),
    ];
    for (const set of cases) {
      const c = noChoices();
      set(c);
      const p = withChoices(new URLSearchParams("q=T cells&utm=x"), choiceParams(cube, c));
      expect([p.get("q"), p.get("utm"), hasLink(p)]).toEqual(["T cells", "x", true]);
      const back = choicesFrom(cube, new URLSearchParams(p.toString()));
      expect(back).toEqual(c);
      expect(cube.recount(back).cells).toBe(cube.recount(c).cells);
    }
    // a name the atlas no longer has is skipped; without f=1 the address carries no choices (old /browse links)
    expect(choicesFrom(cube, new URLSearchParams("f=1&disease=MONDO_9999999"))).toEqual(noChoices());
    expect(hasLink(new URLSearchParams("q=x&organism=human"))).toBe(false);
    // the samples a comparison brought are its own part of the address
    const origin = new Set([0, 1]);
    expect(choiceParams(cube, { ...noChoices(), keep: new Set([1, 0]) }, origin).toString()).toBe("");
    expect(choicesFrom(cube, choiceParams(cube, noChoices(), origin), origin).keep).toBeNull();
    expect(choicesFrom(cube, new URLSearchParams("f=1&sex=male"), origin).keep).toBe(origin);
    expect(hasLink(withChoices(new URLSearchParams("q=x"), new URLSearchParams({ studies: "G".repeat(MAX_LINK + 1) })))).toBe(false);
  });
  it("a filter on more than 100 values is split into leaves the API takes", () => {
    const vals = Array.from({ length: 250 }, (_, i) => `GSM${i}`);
    const t = anyOf("sample", vals) as { or: { any: string[] }[] };
    expect(t.or.map((l) => l.any.length)).toEqual([100, 100, 50]);
    expect(scoped(null, ["GSM1"])).toEqual({ field: "sample", any: ["GSM1"] });
  });
  it("the cell index's exact range counts land on the cube's rows (sex comes as PATO ids)", async () => {
    const cube = await atlas();
    const groups: { sample: string; cell_type: string | null; sex: string | null; n_cells: number }[] = [];
    const ids: Record<string, string | null> = { female: "PATO:0000383", male: "PATO:0000384", unknown: null };
    for (let r = 0; r < cube.n; r++) {
      const sex = cube.w.sexes[cube.sex[r]];
      groups.push({ sample: cube.w.samples.gsm[cube.s[r]], cell_type: cube.w.cell_types[cube.ct[r]].id, sex: sex in ids ? ids[sex] : sex, n_cells: cube.cells[r] });
    }
    expect(Array.from(exactQc(cube, groups)).every((x) => x === 1)).toBe(true);
  });
  it("splits a large download into files of at most 10,000 cells and 2,000 samples", async () => {
    const cube = await atlas();
    const rc = cube.recount(noChoices());
    const parts = planParts(cube, rc, rc.cells, 200);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.cells <= 200)).toBe(true);
    expect(parts.flatMap((p) => p.gsms).sort()).toEqual(["GSM1", "GSM2", "GSM3"]);
    expect(planParts(cube, rc, 10, 10_000, 1).length).toBe(3);
  });
});

describe("round 2 helpers", () => {
  it("writes counts in at most four characters", async () => {
    const { fmtK } = await import("../components/find/parts");
    expect([0, 999, 1000, 1234, 9_960, 12_345, 123_456, 999_600, 1_234_567, 131_449_761, 2_500_000_000].map(fmtK)).toEqual(["0", "999", "1k", "1.2k", "10k", "12k", "123k", "1M", "1.2M", "131M", "2.5B"]);
  });
  it("names age ranges by stage", async () => {
    const { ageText, AGE_BINS, AGE_TOP } = await import("../lib/cube");
    const top = (i: number) => (AGE_BINS[i + 1]?.lo ?? AGE_TOP) - 1e-6;
    expect(ageText([AGE_BINS[8].lo, top(10)])).toBe("30s to 50s");
    expect(ageText([AGE_BINS[1].lo, top(1)])).toBe("2nd trimester");
    expect(ageText([80, 130])).toBe("80s to 90 and over");
    expect(ageText([65, 72])).toBe("65–72 y");
  });
});

describe("search page, round 3: panels keep their order, the prompt is plain words", () => {
  const cube = async () => {
    const info = async () => new Map([["GSE1", { title: "A study", year: 2021, pmid: "12345", authors: "Doe J, Roe R" }]]);
    const built = await buildAtlasCube(idx, facts, info);
    const raw = await new Response(new Blob([built.body]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    return new Cube(decodeAtlas(raw) as unknown as CubeWire);
  };
  const SORTED: SortBy[] = ["most", "fewest", "az", "za"];

  it("a panel's rows keep their order whatever is checked, and values with no cells stay with 0", async () => {
    const c = await cube();
    const atlasRc = c.recount(noChoices());
    for (const field of ["tissue", "sex", "ancestry", "chemistry", "sample_source"]) {
      const levels = atlasLevels(atlasRc.fields[field]);
      for (const sort of SORTED) {
        const base = levelRows(levels, atlasRc.fields[field], sort).map((r) => r.key);
        expect(base.length, field).toBe(levels.length);
        // uncheck each value in turn, and every value but one: same rows, same order
        for (const k of levels.map((l) => l.key)) {
          for (const out of [new Set([k]), new Set(levels.map((l) => l.key).filter((x) => x !== k))]) {
            const ch = noChoices();
            ch.out[field] = out;
            const rows = levelRows(levels, c.recount(ch).fields[field], sort);
            expect(rows.map((r) => r.key), `${field} ${sort}`).toEqual(base);
          }
        }
      }
    }
    // a selection that leaves a value with no cells: the row stays, with 0
    const ch = noChoices();
    const liver = c.w.terms.tissue.findIndex((t) => t[1] === "liver");
    ch.out.tissue = new Set([liver]);
    const sexRows = levelRows(atlasLevels(atlasRc.fields.sex), c.recount(ch).fields.sex, "most");
    expect(sexRows.length).toBe(atlasRc.fields.sex.length);
    const lungOnly = levelRows(atlasLevels(atlasRc.fields.tissue), c.recount(ch).fields.tissue, "most");
    expect(lungOnly.find((r) => r.key === liver)).toMatchObject({ out: true });
    const organism = levelRows(atlasLevels(atlasRc.fields.organism), c.recount(ch).fields.organism, "most");
    expect(organism.some((r) => r.cells === 0)).toBe(true);
  });

  it("sorts by the whole atlas, as chosen", async () => {
    const c = await cube();
    const levels = atlasLevels(c.recount(noChoices()).fields.sex);
    const most = sortLevels(levels, "most").map((l) => l.atlas);
    expect(most).toEqual([...most].sort((a, b) => b - a));
    expect(sortLevels(levels, "fewest").map((l) => l.atlas)).toEqual([...most].reverse());
    const az = sortLevels(levels, "az").map((l) => l.label.toLowerCase());
    expect(az).toEqual([...az].sort());
    expect(sortLevels(levels, "za").map((l) => l.label)).toEqual(sortLevels(levels, "az").map((l) => l.label).reverse());
  });

  it("not recorded is left out where it means 'not one', kept where it means unknown", () => {
    for (const f of ["sorted", "cell_line", "perturbation", "tumor_sample_type"]) expect(NO_NOT_RECORDED.has(f), f).toBe(true);
    for (const f of ["tissue", "disease", "donor_status", "development_stage", "tissue_type", "sample_kind"]) expect(NO_NOT_RECORDED.has(f), f).toBe(false);
    const rows = levelRows([{ key: NONE, label: "not recorded", atlas: 5 }, { key: 0, label: "K-562", atlas: 3 }], [], "most", { hideNone: true });
    expect(rows.map((r) => r.key)).toEqual([0]);
  });

  it("the prompt names the cells in words: no JSON, no 'In words', the amount and how it is drawn", async () => {
    const c = await cube();
    const ch = noChoices();
    const liver = c.w.terms.tissue.findIndex((t) => t[1] === "liver");
    ch.out.tissue = new Set([liver]);
    ch.age = [20, 70];
    ch.year = [2020, 2022];
    const rc = c.recount(ch);
    const p = promptFor(c, ch, rc, { amount: Math.max(1, Math.floor(rc.cells / 2)) });
    expect(p).not.toMatch(/[{}[\]]/);
    expect(p).not.toMatch(/In words/i);
    expect(p).not.toMatch(/"field"|"where"/);
    expect(p).toMatch(/uniform random sample/);
    expect(p).toMatch(/aged 20 to 70|20 to 70/);
    expect(p).toMatch(/2020 to 2022/);
    expect(p).toMatch(/liver/);
    const all = promptFor(c, ch, rc, { amount: rc.cells });
    expect(all).toMatch(/all .* of them/);
  });

  it("the prompt's cell types match the boxes: a chosen branch is named, never its parent left out", async () => {
    const c = await cube();
    const where = { field: "cell_type", any: ["T cell"] };
    const { choices } = whereToChoices(where, run(where).filters as FilterInfo[], c);
    expect(cellTypeSentence(c, choices.out.cell_type!)).toBe("cell type: only T cell (with the types under it)");
    const id = (label: string) => c.w.cell_types.findIndex((_, i) => c.label("cell_type", i) === label);
    // B cells and their kinds left out, everything else kept: the shorter side is what is left out
    const b = id("B cell");
    const off = new Set<number>();
    const drop = (k: number) => (off.add(k), (c.ctKids.get(k) ?? []).forEach(drop));
    drop(b);
    expect(cellTypeSentence(c, off)).toBe("cell type: anything except B cell (with the types under it)");
    // T cell's own call left out but its kinds kept: said as the call alone, not its branch
    expect(cellTypeSentence(c, new Set([id("T cell")]))).toBe("cell type: anything except cells called T cell and nothing finer");
    expect(cellTypeSentence(c, new Set())).toBeNull();
  });

  it("the chemistry panel reads 5' and 3'", async () => {
    const c = await cube();
    const labels = c.recount(noChoices()).fields.chemistry.map((v) => v.label);
    expect(labels).toContain("10x 3' v3");
    expect(labels.join(" ")).not.toMatch(/\b10xv\d/);
  });
});

describe("facet counts survive the value cut", () => {
  it("keeps the not-recorded row, so a wide facet never reads as complete", () => {
    const many = Array.from({ length: 45 }, (_, k) => ({ value: `t${k}`, cells: 1000 - k }));
    const out = capped([...many, { id: null, value: "unknown", label: "not recorded", cells: 3 }]);
    expect(out.length).toBe(41); // 40 values plus the none-row
    expect(out[out.length - 1]).toMatchObject({ value: "unknown", cells: 3 });
    expect(out.filter((x) => x.value === "unknown").length).toBe(1);
  });
  it("cuts to the top values when nothing is missing", () => {
    expect(capped(Array.from({ length: 45 }, (_, k) => ({ value: `t${k}`, cells: 1 }))).length).toBe(40);
  });

  it("field coverage counts the whole dictionary, not the facet's first 100 values", () => {
    const N = 150;
    const types = [
      { code: 0, id: null, label: "unknown", anc: [] as string[] },
      ...Array.from({ length: N }, (_, k) => ({ code: k + 1, id: `CL:${9000000 + k}`, label: `type ${k}`, anc: [] as string[] })),
    ];
    // one row per type, plus an unknown row big enough to sit inside the top 100 itself
    const cells = [1000, ...Array.from({ length: N }, (_, k) => N - k)];
    const wide: CellIndex = {
      ...makeIndex(),
      version: "20261027T2236Z-widedict", // its own version: the sample join is cached per index version
      cellTypes: types,
      n: N + 1,
      ct: Uint16Array.from([0, ...Array.from({ length: N }, (_, k) => k + 1)]),
      sex: new Uint8Array(N + 1),
      anc: new Uint8Array(N + 1),
      so: Uint32Array.from(new Array(N + 1).fill(1)),
      cells: Uint32Array.from(cells),
    };
    const r = runCellQuery({ where: null, include_low_qc: false, limit: 1, offset: 0 }, wide, facts);
    const known = (N * (N + 1)) / 2;
    expect(r.facets.cell_type.length).toBe(100); // the facet is cut and loses a tail that still carries cells
    expect(r.facets.cell_type.filter((x) => x.value !== "unknown").reduce((s, x) => s + x.cells, 0)).toBeLessThan(known);
    expect(r.coverage.cell_type).toBe(known);
    const body = fieldsBody({ idx: wide, facts }) as { fields: { name: string; coverage: { cells: number } | null }[] };
    expect(body.fields.find((f) => f.name === "cell_type")?.coverage).toMatchObject({ cells: known });
  });
});

describe("search rail: type-ahead by synonym and id, with ancestors", () => {
  const atlas = async () => {
    const info = async () => new Map([["GSE1", { title: "A study", year: 2021, pmid: "12345", authors: "Doe J, Roe R" }]]);
    const built = await buildAtlasCube(idx, facts, info);
    const raw = await new Response(new Blob([built.body]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    return new Cube(decodeAtlas(raw) as unknown as CubeWire);
  };
  const levelsOf = (c: Cube, field: string) => {
    const rc = c.recount(noChoices());
    return { rc, levels: atlasLevels(rc.fields[field], (k) => c.termInfo(field, k)) };
  };

  it("puts synonyms, ids and ancestors on the wire for the terms the page lists, never a synonym equal to the label", async () => {
    const c = await atlas();
    const cd8 = c.w.cell_types.find((t) => t.id === "CL:0000625")!.id!;
    expect(c.w.term_syn?.[cd8]).toEqual(expect.arrayContaining(["cytotoxic t cell", "tc"]));
    expect(c.w.term_syn?.["UBERON:0002048"] ?? []).not.toContain("lung");
    expect(c.w.term_syn?.["MONDO:0008903"]).toContain("nsclc");
    expect(c.w.term_anc?.["MONDO:0008903"]).toEqual(expect.arrayContaining(["MONDO:0004992", "MONDO:0005070"]));
    expect(c.w.anc_labels?.["MONDO:0004992"]).toBe("cancer");
    const inTree = (id: string) => (c.w.disease_tree ?? []).filter((n) => n.keys.includes((c.w.terms.disease ?? []).findIndex(([t]) => t === id))).map((n) => n.label);
    expect(inTree("MONDO:0008903")[0]).toBe("Cancer and tumors");
    expect(inTree("PATO:0000461")).toEqual([]);
    expect(c.w.tissue_organ?.["UBERON:0002048"]).toBe("UBERON:0002048");
    // only terms the atlas lists
    expect(c.w.term_syn?.["CL:0000084"] ?? []).not.toContain("k562");
  });

  it("finds a cell type by synonym or id, with its cell count and the calls above it", async () => {
    const c = await atlas();
    const { levels } = levelsOf(c, "cell_type");
    const find = (q: string) => levelRows(levels, [], "most", { find: q });
    const bySyn = find("cytotoxic");
    expect(bySyn.map((r) => r.label)).toEqual(["CD8-positive, alpha-beta T cell"]);
    expect(bySyn[0].via).toBe("cytotoxic t cell");
    expect(bySyn[0].atlas).toBeGreaterThan(0);
    expect(bySyn[0].path).toEqual(["T cell"]);
    expect(find("CL:0000625").map((r) => r.label)).toEqual(["CD8-positive, alpha-beta T cell"]);
    expect(find("cl:0000625")[0].via).toBe("CL:0000625");
    // a label match outranks a synonym match
    expect(find("t cell")[0].label).toBe("T cell");
    expect(find("tc").map((r) => r.via)).toContain("tc");
    expect(find("zzz")).toEqual([]);
  });

  it("covers anatomy, disease and cell line, and 'healthy' finds normal", async () => {
    const c = await atlas();
    const names = (field: string, q: string) => levelRows(levelsOf(c, field).levels, [], "most", { find: q }).map((r) => r.label);
    expect(names("tissue", "hepatic")).toEqual(["liver"]);
    expect(names("disease", "nsclc")).toEqual(["lung cancer"]);
    expect(names("disease", "healthy")).toEqual(["healthy donors (normal)"]);
    expect(names("cell_line", "CVCL_0004")).toEqual(["K-562"]);
    const lung = levelsOf(c, "tissue").levels.find((l) => l.label === "lung")!;
    expect(lung.path).toEqual(["organ"]);
    expect(lung.id).toBe("UBERON:0002048");
  });

  it("ranks id and synonym matches next to labels and keeps 'not recorded' last", () => {
    const l = [
      { key: NONE, label: "not stated by authors", atlas: 50 },
      { key: 0, label: "regulatory T cell", atlas: 10, id: "CL:0000815", syn: ["treg", "t reg"] },
      { key: 1, label: "Treg-like", atlas: 99 },
    ];
    expect(levelRows(l, [], "most", { find: "treg" }).map((r) => r.key)).toEqual([0, 1]);
    expect(matchLevel(l[1], "T-reg")).toBeNull();
    expect(matchLevel(l[1], "t reg")?.via).toBe("t reg");
    expect(levelRows(l, [], "most", { find: "stated" }).map((r) => r.key)).toEqual([NONE]);
  });
});

describe("search rail: coverage, absence and bars against recorded cells", () => {
  const atlas = async () => {
    const info = async () => new Map([["GSE1", { title: "A study", year: 2021, pmid: "12345", authors: "Doe J, Roe R" }]]);
    const built = await buildAtlasCube(idx, facts, info);
    const raw = await new Response(new Blob([built.body]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    return new Cube(decodeAtlas(raw) as unknown as CubeWire);
  };

  it("names the three kinds of absence, and every one of them is listed", async () => {
    const cube = await atlas();
    expect(ABSENCE.tissue.kind).toBe("unstated");
    expect(ABSENCE.cell_line.kind).toBe("na");
    expect(ABSENCE.sex.kind).toBe("uncalled");
    expect(absenceLabel("perturbation")).toBe("not a perturbation study");
    expect(absenceLabel("tissue")).toBe("not stated by authors");
    expect(absenceLabel("ancestry")).toBe("not called");
    const rc = cube.recount(noChoices());
    // the perturbation panel lists the gap that used to be hidden
    const rows = levelRows(atlasLevels(rc.fields.perturbation), rc.fields.perturbation, "most");
    const gap = rows.find((r) => r.key === NONE);
    expect(gap?.label).toBe("not a perturbation study");
    expect(rows[rows.length - 1].key).toBe(NONE);
    expect(gap!.cells).toBeGreaterThan(0);
    for (const f of ["cell_line", "sorted", "tumor_sample_type", "perturbation"]) expect(levelRows(atlasLevels(rc.fields[f]), rc.fields[f], "az").some((r) => r.key === NONE), f).toBe(true);
  });

  it("the cells a choice leaves out for a missing value are the not-recorded row's cells", async () => {
    const cube = await atlas();
    const c = noChoices();
    c.out.tissue = new Set([NONE]);
    const rc = cube.recount(c);
    const gap = rc.fields.tissue.find((v) => v.key === NONE)!;
    expect(gap.out).toBe(true);
    expect(gap.cells).toBe(cube.recount(noChoices()).cells - rc.cells);
  });

  it("groups a field's values under their organs, counting a sample once per organ", async () => {
    const cube = await atlas();
    const gs = cube.groupsOf("tissue");
    const lung = cube.w.terms.tissue.findIndex((t) => t[1] === "lung");
    const liver = cube.w.terms.tissue.findIndex((t) => t[1] === "liver");
    // organ-level terms come from tissue_general; here lung and liver sit under none the fixture names, so no group is invented
    for (const g of gs) expect(g.keys.length).toBeGreaterThan(0);
    expect(new Set(gs.flatMap((g) => g.keys))).toEqual(new Set(gs.flatMap((g) => g.keys.filter((k) => k === lung || k === liver))));
    const rc = cube.recount(noChoices());
    gs.forEach((g, i) => expect(rc.groups?.tissue?.[i]).toBeLessThanOrEqual(rc.cells + 1e-6));
  });
});

describe("search rail: cell types under two parents", () => {
  // B and T are lymphocytes; "NK-like" is under both T and B (a multi-parent CL term); "lymphocyte" holds no cells of its own
  const wire = (): CubeWire =>
    ({
      v: 1,
      rows: { s: [0, 0, 0, 0], ct: [0, 1, 2, 3], sex: [0, 0, 0, 0], anc: [0, 0, 0, 0], n: [10, 20, 30, 40] },
      samples: { gsm: ["GSM1"], study: [0] },
      studies: [{ gse: "GSE1", title: null, year: 2021 }],
      terms: {},
      vocab: {},
      cell_types: [
        { id: "CL:1", label: "lymphocyte", parent: -1, depth: 0 },
        { id: "CL:2", label: "T cell", parent: 0, depth: 1 },
        { id: "CL:3", label: "B cell", parent: 0, depth: 1 },
        { id: "CL:4", label: "NK-like", parent: 1, depth: 2 },
      ],
      cell_type_anc: [[], ["CL:1"], ["CL:1"], ["CL:1", "CL:2", "CL:3"]],
      sexes: ["unknown"],
      ancestries: [{ id: null, label: "unknown" }],
      scan: null,
      index_version: "t",
    }) as unknown as CubeWire;

  it("lists a call under each of its nearest parents and counts it once above them", () => {
    const cube = new Cube(wire());
    expect(cube.ctParent[3]).toBe(1);
    expect(cube.ctAlso[3]).toEqual([2]);
    expect(cube.ctAlsoKids.get(2)).toEqual([3]);
    const rc = cube.recount(noChoices());
    expect(rc.ctTree[1]).toBe(20 + 40); // T cell: itself and NK-like
    expect(rc.ctTree[2]).toBe(30 + 40); // B cell: itself and NK-like
    expect(rc.ctTree[0]).toBe(10 + 20 + 30 + 40); // lymphocyte: NK-like once
    expect(cube.subtree(2).sort()).toEqual([2, 3]);
  });

  it("checking a parent unchecks its other parent's shared child only through that child", () => {
    const cube = new Cube(wire());
    const c = noChoices();
    c.out.cell_type = new Set(cube.subtree(1)); // T cell and NK-like left out
    const rc = cube.recount(c);
    expect(rc.cells).toBe(10 + 30);
  });

  it("finds a cell type by an id and shows the calls above it", () => {
    const cube = new Cube(wire());
    const rc = cube.recount(noChoices());
    const levels = atlasLevels(rc.fields.cell_type, (k) => cube.termInfo("cell_type", k));
    const hit = levelRows(levels, [], "most", { find: "CL:4" });
    expect(hit.map((r) => r.label)).toEqual(["NK-like"]);
    expect(hit[0].path).toEqual(["lymphocyte", "T cell"]);
  });
});

describe("search rail: organs, the disease tree, assays and life-stage bands", () => {
  it("lists tissues under their organ and counts a sample once in an organ whatever tissues it carries", () => {
    const wire = {
      v: 1,
      rows: { s: [0, 1], ct: [0, 0], sex: [0, 0], anc: [0, 0], n: [100, 50] },
      // sample 0 carries both lung and bronchus; sample 1 only bronchus
      samples: { gsm: ["GSM1", "GSM2"], study: [0, 0], tissue: [[0, 1], [1]], tissue_general: [[0], [0]] },
      studies: [{ gse: "GSE1", title: null, year: 2021 }],
      terms: { tissue: [["UBERON:1", "lung"], ["UBERON:2", "bronchus"]], tissue_general: [["UBERON:1", "lung"]] },
      vocab: {},
      cell_types: [{ id: null, label: "unknown", parent: -1, depth: 0 }],
      sexes: ["unknown"],
      ancestries: [{ id: null, label: "unknown" }],
      scan: null,
      index_version: "t",
      tissue_organ: { "UBERON:1": "UBERON:1", "UBERON:2": "UBERON:1" },
    } as unknown as CubeWire;
    const cube = new Cube(wire);
    expect(cube.groupsOf("tissue")).toEqual([{ id: "UBERON:1", label: "lung", keys: [0, 1] }]);
    const rc = cube.recount(noChoices());
    expect(rc.groups!.tissue[0]).toBe(150);
    expect(rc.fields.tissue.map((v) => [v.label, v.cells]).sort()).toEqual([["bronchus", 150], ["lung", 100]]);
    const c = noChoices();
    c.out.tissue = new Set([1]);
    // a sample with any value unchecked is out (the page's rule), so no sample is left carrying a checked value of the organ
    expect(cube.recount(c).groupsIn!.tissue[0]).toBe(0);
    expect(cube.recount(c).groups!.tissue[0]).toBe(150);
  });

  it("groups a disease by its MONDO ids, not by words in the names above it", () => {
    expect(diseaseGroup("PATO:0000461")).toBe("Healthy");
    expect(diseaseGroup("MONDO:0005061", ["MONDO:0005070", "MONDO:0005087"])).toBe("Cancer and tumors"); // lung adenocarcinoma
    // idiopathic pulmonary fibrosis: MONDO files pneumonia under infectious disease
    expect(diseaseGroup("MONDO:0800029", ["MONDO:0002429", "MONDO:0005249", "MONDO:0005550", "MONDO:0005087"])).toBe("Lung and airway");
    expect(diseaseGroup("MONDO:0100096", ["MONDO:0005550", "MONDO:0005087"])).toBe("Infectious"); // COVID-19
    expect(diseaseGroup("MONDO:0005011", ["MONDO:0005265", "MONDO:0007179"])).toBe("Gut and digestive"); // Crohn disease, with its parent
    expect(diseaseGroup("MONDO:0005265", ["MONDO:0004335"])).toBe("Gut and digestive");
    expect(diseaseGroup("MONDO:0005147", ["MONDO:0005015", "MONDO:0007179"])).toBe("Metabolic and endocrine"); // type 1 diabetes
    expect(diseaseGroup("MONDO:0005301", ["MONDO:0007179", "MONDO:0002602"])).toBe("Autoimmune"); // multiple sclerosis
    expect(diseaseGroup("MONDO:0005081", ["MONDO:0004995", "MONDO:0024575"])).toBe("Pregnancy and reproductive"); // preeclampsia
    expect(diseaseGroup("MONDO:0009735", ["MONDO:0005328", "MONDO:0005093"])).toBe("Skin"); // Netherton syndrome
    expect(diseaseGroup("MONDO:0010797", ["MONDO:0002254"])).toBe("Other");
  });

  it("draws diseases as deep as MONDO nests them, each in the narrowest row above it, and once", () => {
    const up: Record<string, string[]> = {
      "PATO:0000461": [],
      "MONDO:0005070": [], // neoplasm
      "MONDO:0005061": ["MONDO:0005233", "MONDO:0008903", "MONDO:0021117", "MONDO:0004992", "MONDO:0005070"], // lung adenocarcinoma
      "MONDO:0005233": ["MONDO:0008903", "MONDO:0021117", "MONDO:0004992", "MONDO:0005070"], // non-small cell lung carcinoma
      "MONDO:0008903": ["MONDO:0021117", "MONDO:0004992", "MONDO:0005070"], // lung cancer
      "MONDO:0008433": ["MONDO:0008903", "MONDO:0021117", "MONDO:0004992", "MONDO:0005070"], // small cell lung carcinoma
      "MONDO:0002447": ["MONDO:0021117", "MONDO:0005070"], // a lung tumor beside the cancers
      "MONDO:0005011": ["MONDO:0005265"],
    };
    const terms = Object.keys(up).map((id) => [id, `t${id.slice(-4)}`] as const);
    const t = diseaseTree(terms, (id) => up[id]);
    const path = (i: number): string => (t[i].parent === undefined ? "" : `${path(t[i].parent!)} > `) + t[i].label;
    expect(t.map((_, i) => path(i))).toEqual([
      "Cancer and tumors",
      "Cancer and tumors > lung neoplasm",
      "Cancer and tumors > lung neoplasm > t8903",
      "Cancer and tumors > lung neoplasm > t8903 > t5233",
      "Gut and digestive",
    ]);
    expect(t[3].keys.map((k) => terms[k][0]).sort()).toEqual(["MONDO:0005061", "MONDO:0005233"]);
    // a row holds everything under it, and every disease but normal is in exactly one group
    for (const n of t) if (n.parent !== undefined) expect(n.keys.every((k) => t[n.parent!].keys.includes(k))).toBe(true);
    expect(t.filter((n) => n.parent === undefined).flatMap((n) => n.keys).sort()).toEqual(terms.flatMap(([id], k) => (id === "PATO:0000461" ? [] : [k])));
    for (const b of DISEASE_BRANCHES) if (b.parent) expect(DISEASE_BRANCHES.findIndex((x) => x.id === b.parent)).toBeLessThan(DISEASE_BRANCHES.indexOf(b));
  });

  it("lists the versions of a 10x assay under it, and an assay with one version by itself", () => {
    const wire = {
      v: 1,
      rows: { s: [0, 1, 2], ct: [0, 0, 0], sex: [0, 0, 0], anc: [0, 0, 0], n: [1, 2, 4] },
      samples: { gsm: ["GSM1", "GSM2", "GSM3"], study: [0, 0, 0], assay_efo: [[0], [1], [2]] },
      studies: [{ gse: "GSE1", title: null, year: 2021 }],
      terms: { assay_efo: [["EFO:0009922", "10x 3' v3"], ["EFO:0009899", "10x 3' v2"], ["EFO:0030059", "10x multiome"]] },
      vocab: {},
      cell_types: [{ id: null, label: "unknown", parent: -1, depth: 0 }],
      sexes: ["unknown"],
      ancestries: [{ id: null, label: "unknown" }],
      scan: null,
      index_version: "t",
    } as unknown as CubeWire;
    const cube = new Cube(wire);
    expect(cube.groupsOf("assay")).toEqual([{ id: "EFO:0030003", label: "10x 3'", keys: [0, 1] }]);
    expect(cube.termInfo("assay", 0)).toMatchObject({ path: ["10x 3'"], syn: ["10xv3"] });
    const c = noChoices();
    c.out.assay = new Set([2, NONE]);
    expect(describeFields(cube, c, 2)[0].text).toBe("10x 3'");
  });

  it("finds a cell type by the names of a term above it that the atlas does not list", () => {
    const facts2 = { ...facts, labels: { ...facts.labels, "CL:0000815": "regulatory T cell" }, synonyms: { ...facts.synonyms, treg: ["CL:0000815"], "cl:0000815": ["CL:0000815"] } };
    const above = unlistedAbove(["CL:0000084", "CL:0000792"], [[], ["CL:0000084", "CL:0000815"]], facts2);
    expect(above).toEqual({ "CL:0000815": ["regulatory t cell", "treg"] });
    const cube = new Cube({
      v: 1,
      rows: { s: [0], ct: [1], sex: [0], anc: [0], n: [5] },
      samples: { gsm: ["GSM1"], study: [0] },
      studies: [{ gse: "GSE1", title: null, year: 2021 }],
      terms: {},
      vocab: {},
      cell_types: [{ id: "CL:0000084", label: "T cell", parent: -1, depth: 0 }, { id: "CL:0000792", label: "CD4-positive, CD25-positive, alpha-beta regulatory T cell", parent: 0, depth: 1 }],
      sexes: ["unknown"],
      ancestries: [{ id: null, label: "unknown" }],
      scan: null,
      index_version: "t",
      cell_type_anc: [[], ["CL:0000084", "CL:0000815"]],
      cell_type_above: above,
    } as unknown as CubeWire);
    expect(cube.termInfo("cell_type", 1)?.syn).toContain("treg");
    expect(cube.termInfo("cell_type", 0)?.syn).not.toContain("treg");
  });

  it("lists development stages in the order of development, under the ontology's own stages", () => {
    const at = (id: string, label: string) => stageRow(id, label);
    const name = (id: string | null) => LIFE_STAGES.find((s) => s.id === id)?.label ?? null;
    expect(name(at("HsapDv:0000055", "18th week post-fertilization stage"))).toBe("fetal stage");
    expect(name(at("HsapDv:0000176", "3-month-old stage"))).toBe("infant stage");
    expect(name(at("HsapDv:0000185", "12-month-old stage"))).toBe("child stage (1-4 yo)");
    expect(name(at("HsapDv:0000109", "15-year-old stage"))).toBe("young adult stage"); // HsapDv's adult starts at 15
    expect(name(at("HsapDv:0000153", "59-year-old stage"))).toBe("middle aged stage");
    expect(name(at("HsapDv:0000154", "60-year-old stage"))).toBe("60-79 year-old stage");
    expect(name(at("HsapDv:0000240", "sixth decade stage"))).toBe("middle aged stage");
    expect(at("MmusDv:0000110", "adult stage")).toBeNull();
    expect(stageStart("MmusDv:0000110", "adult stage")).toBe(Infinity);

    const terms = [
      ["HsapDv:0000258", "adult stage"],
      ["HsapDv:0000154", "60-year-old stage"],
      ["HsapDv:0000264", "pediatric stage"],
      ["HsapDv:0000055", "18th week post-fertilization stage"],
      ["HsapDv:0000115", "21-year-old stage"],
      ["HsapDv:0000037", "fetal stage"],
      ["HsapDv:0000176", "3-month-old stage"],
      ["HsapDv:0000267", "middle aged stage"],
    ].map(([id, label], key) => ({ key, id, label }));
    const g = stageGroups(terms);
    expect(g.map((x) => [x.label, x.parent === undefined ? null : g[x.parent].label])).toEqual([
      ["prenatal stage", null],
      ["fetal stage", "prenatal stage"],
      ["pediatric stage", null],
      ["infant stage", "pediatric stage"],
      ["adult stage", null],
      ["young adult stage", "adult stage"],
      // "middle aged stage" holds only itself, so it is a value of the adult stage and not a row to open
      ["late adult stage", "adult stage"],
      ["60-79 year-old stage", "late adult stage"],
    ]);
    expect(g[4].keys).toEqual([0, 4, 7, 1]);
  });

  it("keeps a sample's exact age and drops the broad stage stored beside it", () => {
    expect(finestStages(["HsapDv:0000258", "HsapDv:0000139"])).toEqual(["HsapDv:0000139"]); // adult + 45 years
    expect(finestStages(["HsapDv:0000264", "HsapDv:0000111"])).toEqual(["HsapDv:0000111"]); // pediatric + 17 years
    expect(finestStages(["HsapDv:0000240", "HsapDv:0000258"])).toEqual(["HsapDv:0000240"]); // sixth decade + adult
    expect(finestStages(["HsapDv:0000258"])).toEqual(["HsapDv:0000258"]);
    expect(finestStages(["HsapDv:0000264", "HsapDv:0000258"])).toEqual(["HsapDv:0000264", "HsapDv:0000258"]); // a pool: neither restates the other
  });

});
