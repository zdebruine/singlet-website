// @vitest-environment node
// Ranked controls with tiers and confounds, same-donor pairing, and the contrasts that recur across studies (cells/contrast.ts):
// a small catalog goes through the real snapshot build, then contrasts run over it.
import { describe, expect, it } from "vitest";
import type { CellIndex } from "../../functions/_shared/cells/atlas-index";
import { buildFacts, hydrateFacts } from "../../functions/_shared/cells/sample-facts";
import { canonicalWhere, leavesOf, parseWhere, QueryError } from "../../functions/_shared/cells/query";
import { buildContrast, canonLevel, controlStates, donorControl, parseRecurringRequest, recurringContrasts, sendable, suggestControls, type RecurringRequest } from "../../functions/_shared/cells/contrast";
import { contrastText } from "../../functions/_shared/cells/mcp";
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
CREATE TABLE design_factor (gse_id TEXT, factor_id TEXT, name TEXT, type TEXT);
CREATE TABLE design_level (gse_id TEXT, factor_id TEXT, level_id TEXT, label TEXT, standard TEXT, role TEXT);
CREATE TABLE design_unit (gse_id TEXT, unit_id TEXT, gsm_id TEXT);
CREATE TABLE design_unit_level (gse_id TEXT, unit_id TEXT, factor_id TEXT, level_id TEXT);
CREATE TABLE design_contrast (gse_id TEXT, contrast_id TEXT, factor_id TEXT, test TEXT, reference TEXT, grade TEXT);
`;

// GSE10, GSE11 (lung) and GSE12 (liver) each curate dexamethasone against vehicle; GSE10 has the same donor D1 on both arms; GSE13 is one disease contrast.
// [gsm number, study, tissue, role, donor]
const SAMPLES: [number, string, string, "dex" | "dmso" | "covid" | "healthy", string | null][] = [
  [101, "GSE10", "UBERON:0002048", "dex", "D1"],
  [102, "GSE10", "UBERON:0002048", "dmso", "D1"],
  [103, "GSE10", "UBERON:0002048", "dmso", "D2"],
  [104, "GSE11", "UBERON:0002048", "dex", null],
  [105, "GSE11", "UBERON:0002048", "dmso", null],
  [106, "GSE12", "UBERON:0002107", "dex", null],
  [107, "GSE12", "UBERON:0002107", "dmso", null],
  [108, "GSE13", "UBERON:0002048", "covid", null],
  [109, "GSE13", "UBERON:0002048", "healthy", null],
];
const DOSE: Record<string, string> = { GSE10: "dexamethasone, 100 nM", GSE11: "dexamethasone, 1 uM", GSE12: "dexamethasone, 100 nM" };

async function catalog() {
  const db = createTestD1(SCHEMA);
  const run = (sql: string, ...v: unknown[]) => db.raw.prepare(sql).run(...(v as never[]));
  for (const g of ["GSE10", "GSE11", "GSE12", "GSE13"]) {
    run(`INSERT INTO s1_study VALUES (?, 'r1')`, g);
    run(`INSERT INTO gse_meta VALUES (?, 2024, 1, 2, 0, 0)`, g);
    run(`INSERT INTO gse VALUES (?, '[]')`, g);
  }
  for (const [t, l] of [["UBERON:0002048", "lung"], ["UBERON:0002107", "liver"], ["UBERON:0000062", "organ"], ["MONDO:0100096", "COVID-19"], ["PATO:0000461", "normal"]]) run(`INSERT INTO ontology_term VALUES (?, ?, ?)`, t, t.split(":")[0], l);
  for (const c of [["UBERON:0002048", "UBERON:0002048", 0], ["UBERON:0002048", "UBERON:0000062", 1], ["UBERON:0002107", "UBERON:0002107", 0], ["UBERON:0002107", "UBERON:0000062", 1], ["MONDO:0100096", "MONDO:0100096", 0], ["PATO:0000461", "PATO:0000461", 0]]) run(`INSERT INTO ontology_closure VALUES (?, ?, ?)`, ...c);
  run(`INSERT INTO ontology_label VALUES ('covid 19', 'MONDO:0100096')`);
  for (const [n, gse, tissue, role, donor] of SAMPLES) {
    const gsm = `GSM${n}`;
    run(`INSERT INTO s1_sample VALUES (?, ?, 'k', 'r1')`, gse, gsm);
    run(`INSERT INTO gsm VALUES (?, ?, 'Homo sapiens', '10x 3''', 'Lung', NULL)`, gsm, gse);
    run(`INSERT INTO sample_qc VALUES (?, ?, '10xv3', 0, 100, 3000, 1000, 0.05, 0.9, 1)`, gsm, gse);
    run(`INSERT INTO sample_term VALUES (?, ?, 'tissue', ?, 'geo', 0.9, 'tissue')`, gsm, gse, tissue);
    if (donor) run(`INSERT INTO sample_attr VALUES (?, ?, 'donor', ?, NULL, NULL, 'geo')`, gsm, gse, donor);
    if (role === "dex") run(`INSERT INTO sample_perturbation (gsm_id, gse_id, idx, perturbation_type, agent, agent_id, role) VALUES (?, ?, 0, 'small molecule', 'dexamethasone', 'CHEBI:41879', 'perturbed')`, gsm, gse);
    if (role === "dmso") run(`INSERT INTO sample_perturbation (gsm_id, gse_id, idx, perturbation_type, agent, agent_id, role) VALUES (?, ?, 0, 'small molecule', 'dimethyl sulfoxide', 'CHEBI:28262', 'vehicle control')`, gsm, gse);
    if (role === "covid" || role === "healthy") {
      run(`INSERT INTO sample_term VALUES (?, ?, 'disease', ?, 'geo', 0.9, 'disease')`, gsm, gse, role === "covid" ? "MONDO:0100096" : "PATO:0000461");
      run(`INSERT INTO sample_property VALUES (?, ?, 'donor_status', ?, 'geo', 0.9, NULL, 'v')`, gsm, gse, role === "covid" ? "diseased" : "healthy");
    }
  }
  for (const g of ["GSE10", "GSE11", "GSE12"]) {
    run(`INSERT INTO design_factor VALUES (?, 'F1', 'treatment', 'treatment')`, g);
    run(`INSERT INTO design_level VALUES (?, 'F1', 'F1.a', 'Dex', ?, 'test')`, g, DOSE[g]);
    run(`INSERT INTO design_level VALUES (?, 'F1', 'F1.b', 'DMSO', 'vehicle (DMSO)', 'reference')`, g);
    run(`INSERT INTO design_contrast VALUES (?, ?, 'F1', ?, 'vehicle (DMSO)', 'A')`, g, `${g}.c1`, DOSE[g]);
  }
  for (const [n, gse, , role] of SAMPLES) {
    if (role !== "dex" && role !== "dmso") continue;
    run(`INSERT INTO design_unit VALUES (?, ?, ?)`, gse, `u${n}`, `GSM${n}`);
    run(`INSERT INTO design_unit_level VALUES (?, ?, 'F1', ?)`, gse, `u${n}`, role === "dex" ? "F1.a" : "F1.b");
  }
  return hydrateFacts(await buildFacts(db), 0, "d1");
}

function index(): CellIndex {
  const n = SAMPLES.length;
  const so = SAMPLES.map((_, i) => i + 1);
  const gsmOf = [0, ...SAMPLES.map((s) => s[0])];
  return {
    version: "v-contrast",
    created_at: null,
    cellTypes: [{ code: 0, id: null, label: "unknown", anc: [] }, { code: 1, id: "CL:0000084", label: "T cell", anc: [] }],
    sexes: [{ code: 0, id: null, label: "unknown" }, { code: 1, id: "PATO:0000383", label: "female" }],
    ancestries: [{ code: 0, id: null, label: "unknown", anc: [] }],
    organisms: [],
    terms: { "CL:0000084": "T cell" },
    n,
    ct: Uint16Array.from(so.map(() => 1)),
    sex: Uint8Array.from(so.map(() => 1)),
    anc: Uint8Array.from(so.map(() => 0)),
    so: Uint32Array.from(so),
    cells: Uint32Array.from(so.map(() => 100)),
    maxSo: n,
    gsmOf: Uint32Array.from(gsmOf),
    gseOf: Uint32Array.from([0, ...SAMPLES.map((s) => Number(s[1].slice(3)))]),
    umiQ50: new Uint32Array(n + 1),
    genesQ50: new Uint32Array(n + 1),
    soOfGsm: new Map(gsmOf.map((g, s) => [g, s])),
    plan: { block_size: 256, blocks: {} },
    load: { bytes: 0, requests: 0, ms: 0 },
  } as unknown as CellIndex;
}

describe("ranked controls", async () => {
  const facts = await catalog();
  const contrast = (a: unknown, b: unknown = null) => buildContrast({ a: parseWhere(a), b: b === null ? null : parseWhere(b), scope: "any", include_low_qc: false, limit: 50 }, index(), facts);

  it("yields every control it can build, best tier first, with the tier and why", () => {
    const c = suggestControls(parseWhere({ contrast_group: "GSE10.c1:test" }), facts);
    expect(c.map((x) => x.tier)).toEqual([1]);
    expect(c[0].tier_name).toBe("declared reference arm");
    expect(c[0].why).toMatch(/reference side/);
    const t = suggestControls(parseWhere({ perturbation_agent: "dexamethasone" }), facts);
    expect(t.map((x) => x.tier)).toEqual([3]);
    // a disease and a perturbation together: the vehicle control outranks healthy donors
    const both = suggestControls(parseWhere({ disease: "COVID-19", perturbation_agent: "dexamethasone" }), facts);
    expect(both.map((x) => x.tier)).toEqual([3, 5]);
  });

  it("keeps suggested_control as the top control and lists the rest beside it", () => {
    const r = contrast({ contrast_group: "GSE10.c1:test" });
    expect(r.suggested_control).toMatchObject({ tier: 1, where: { field: "contrast_group", any: ["GSE10.c1:reference"] } });
    expect(r.controls.map((c) => [c.rank, c.tier])).toEqual([[1, 1], [2, 4]]);
    expect(r.controls[1]).toMatchObject({ tier_name: "same donor, other arm", design: "within", cells: 100 });
    expect(r.groups[1].where).toEqual(r.suggested_control!.where);
  });

  it("puts confounds on the wire as ids a client can filter on", () => {
    const r = contrast({ perturbation_agent: "dexamethasone" });
    expect(r.suggested_control!.tier).toBe(3);
    expect(r.suggested_control!.confounds.map((c) => c.id)).toEqual(["vehicle_exposure"]);
    // the vehicle rows sit in studies the dexamethasone rows are not in (GSE12 holds both, GSE11 too): study confound only when the design says so
    const d = contrast({ perturbation_agent: "dexamethasone", tissue_general: "lung" }, { tissue_general: "liver" });
    expect(d.design).toBe("between");
    expect(d.confounds.map((c) => c.id)).toEqual(["study"]);
    expect(d.confounds[0].severity).toBe("high");
    expect(d.controls.find((c) => c.tier === 7)?.confounds.map((c) => c.id)).toContain("study");
    const h = contrast({ disease: "COVID-19" });
    expect(h.suggested_control!.confounds.map((c) => c.id)).toContain("donor_pool");
  });

  it("pairs a donor with itself inside a study and says cross-study pairing is unavailable", () => {
    const r = contrast({ perturbation_role: "perturbed" }, { perturbation_role: "vehicle control" });
    expect(r.donor_pairing.within_study).toMatchObject({ available: true, donors: 1, studies: 1, samples: { a: 1, b: 1 } });
    expect(r.donor_pairing.within_study.where?.a).toEqual({ and: [parseWhere({ perturbation_role: "perturbed" }), { field: "donor_id", any: ["GSE10/D1"] }] });
    expect(r.donor_pairing.cross_study).toMatchObject({ available: false, status: "unavailable" });
    expect(r.donor_pairing.cross_study.reason).toMatch(/donor-identity|no donor-identity key/i);
    const none = contrast({ disease: "COVID-19" }, { donor_status: "healthy" });
    expect(none.donor_pairing.within_study.available).toBe(false);
    expect(none.donor_pairing.within_study.note).toMatch(/No donor/);
  });

  it("says what each control states, and never suggests one that states neither healthy nor untreated", () => {
    const r = contrast({ contrast_group: "GSE10.c1:test" });
    expect(r.controls.map((c) => [c.tier, c.states])).toEqual([[1, "the study's declared reference arm"], [4, null]]);
    expect(r.notes.join(" ")).toMatch(/1 control does not state healthy or untreated cells/);
    // dexamethasone in GSE10: the vehicle control is suggested; the same donor's other samples are listed after it
    const d = contrast({ and: [{ perturbation_agent: "CHEBI:41879" }, { study: "GSE10" }] });
    expect(d.suggested_control?.tier).toBe(3);
    expect(d.controls.at(-1)?.states).toBeNull();
    expect(controlStates(parseWhere({ donor_status: "healthy" }))).toBe("healthy donors");
    expect(controlStates(parseWhere({ not: { disease: "COVID-19" } }))).toBeNull();
  });

  it("ranks controls inside group a's studies first, and reports how each matches", () => {
    const r = contrast({ perturbation_agent: "CHEBI:41879" });
    const top = r.controls[0];
    expect(top.match.same_study).toBe(1);
    expect(r.controls.every((c, i, all) => i === 0 || (all[i - 1].match.same_study > 0 ? 1 : 0) >= (c.match.same_study > 0 ? 1 : 0) || !c.states || !c.cells)).toBe(true);
  });

  it("says plainly when the design cannot support the comparison, counting donors and samples", () => {
    const r = contrast({ disease: "COVID-19" });
    expect(r.groups.map((g) => [g.samples, g.donors])).toEqual([[1, 0], [1, 0]]);
    expect(r.verdict).toMatchObject({ supported: false, level: "none" });
    expect(r.verdict.reasons[0]).toMatch(/1 sample: 0 recorded donors and 1 sample with no donor recorded\. A comparison across donors needs at least 3/);
    expect(contrastText(r as never)).toMatch(/Verdict: the design cannot support this comparison/);
  });

  it("balances by sex: each side's strata, and filters keeping the ones both hold", () => {
    const r = buildContrast({ a: parseWhere({ perturbation_agent: "CHEBI:41879" }), b: parseWhere({ perturbation_role: "vehicle control" }), scope: "any", include_low_qc: false, limit: 50, balance: ["sex", "donor"] }, index(), facts);
    const sex = r.balance!.find((p) => p.field === "sex")!;
    expect(sex.strata.map((x) => [x.value, x.a.samples, x.b.samples])).toEqual([["female", 3, 4]]);
    expect(sex.note).toMatch(/Both groups hold female/);
    expect(r.balance!.find((p) => p.field === "donor")!.strata[0].a.donors).toBe(1);
  });

  it("counts the donors the authors recorded in each control", () => {
    const r = contrast({ contrast_group: "GSE10.c1:test" });
    // the reference side of GSE10 holds GSM102 (donor D1) and GSM103 (D2); the same-donor control holds D1's other sample
    expect(r.controls.map((c) => [c.tier, c.donors])).toEqual([[1, 2], [4, 1]]);
    // samples with no donor recorded are not counted
    expect(contrast({ disease: "COVID-19" }).controls[0]).toMatchObject({ tier: 5, samples: 1, donors: 0 });
  });

  it("returns filters that can be sent back unchanged", () => {
    const r = contrast({ perturbation_role: "perturbed" }, { perturbation_role: "vehicle control" });
    const back = (e: unknown) => parseWhere(JSON.parse(JSON.stringify(e)));
    for (const e of [...r.groups.map((g) => g.where), ...r.controls.map((c) => c.where), r.donor_pairing.within_study.where?.a, r.donor_pairing.within_study.where?.b]) {
      expect(canonicalWhere(back(e))).toBe(canonicalWhere(back(back(e))));
    }
    expect(r.controls.every((c) => sendable(c.where))).toBe(true);
  });

  it("splits a long donor list over an `or` a client can send back, and drops a control that would pass the leaf limit", () => {
    const a = parseWhere({ perturbation_role: "perturbed", cell_type: "T cell" });
    const donors = Array.from({ length: 250 }, (_, i) => `GSE10/D${String(i).padStart(3, "0")}`);
    const c = donorControl(a, donors)!;
    const list = (c.where as { and: { or?: { any: string[] }[] }[] }).and[0].or!;
    expect(list.map((l) => l.any.length)).toEqual([100, 100, 50]);
    const back = parseWhere(JSON.parse(JSON.stringify(c.where)));
    expect(canonicalWhere(back)).toBe(canonicalWhere(c.where));
    expect(new Set(leavesOf(back).filter((l) => l.field === "donor_id").flatMap((l) => l.any))).toEqual(new Set(donors));
    // 3,950 donors take 40 leaves; with nine filters of its own the group would need 49 of the 48 a filter may have
    const many = Array.from({ length: 3950 }, (_, i) => `GSE10/D${i}`);
    expect(donorControl(a, many)).not.toBeNull();
    const busy = parseWhere({ perturbation_role: "perturbed", cell_type: "T cell", sex: "female", tissue_general: "lung", assay: "10x 3'", sample_source: "tissue", suspension_type: "cell", development_stage: "adult", chemistry: "10xv3" });
    expect(leavesOf(busy)).toHaveLength(9);
    expect(donorControl(busy, many.slice(0, 3800))).not.toBeNull(); // 38 leaves: 47 in all
    expect(donorControl(busy, many)).toBeNull();
  });

  it("puts the controls, their confounds and donor pairing in the MCP text", () => {
    const t = contrastText(contrast({ contrast_group: "GSE10.c1:test" }) as never);
    expect(t).toMatch(/Controls for A, best first/);
    expect(t).toMatch(/- 1\. tier 1 \(declared reference arm\).*2 donors/);
    expect(t).toMatch(/- 2\. tier 4 \(same donor, other arm\)/);
    expect(t).toMatch(/Donor pairing across studies: unavailable/);
    expect(contrastText(contrast({ disease: "COVID-19" }) as never)).toMatch(/confounded with donor_pool/);
  });

  it("still refuses a lone group with nothing to compare against", () => {
    expect(() => contrast({ tissue_general: "liver" })).toThrow(QueryError);
  });
});

describe("contrasts that recur across studies", async () => {
  const facts = await catalog();
  const req = (o: Partial<RecurringRequest> = {}): RecurringRequest => ({ min_studies: 2, hold: [], limit: 50, offset: 0, key: null, include_low_qc: false, ...o });

  it("folds doses away when matching the two levels", () => {
    expect(canonLevel("dexamethasone, 100 nM")).toBe(canonLevel("dexamethasone, 1 uM"));
    expect(canonLevel("dexamethasone, 24 h")).toBe("dexamethasone");
    expect(canonLevel("vehicle (DMSO)")).toBe("vehicle");
    expect(canonLevel("healthy donors")).toBe(canonLevel("Healthy control"));
    expect(canonLevel("WT")).toBe("wild type");
    expect(canonLevel("day 7")).toBe("");
  });

  it("counts the studies that make the same contrast, and keeps the one-off out", () => {
    const r = recurringContrasts(req(), index(), facts);
    expect(r.totals).toMatchObject({ curated_contrasts: 3, studies_with_contrast: 3, recurring_contrasts: 1 });
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ studies: 3, contrasts: 3, samples: { test: 3, reference: 4 }, cells: { test: 300, reference: 400 } });
    expect(r.groups[0].variants.test).toEqual(["dexamethasone, 1 uM", "dexamethasone, 100 nM"]);
    const tissue = r.groups[0].components.find((c) => c.field === "tissue_general")!;
    expect(tissue.match).toBe("differ");
    expect(tissue.values).toEqual([{ value: "lung", studies: 2 }, { value: "liver", studies: 1 }]);
    expect(r.groups[0].components.find((c) => c.field === "assay")!.match).toBe("all");
    expect(r.groups[0].components.find((c) => c.field === "chemistry")).toMatchObject({ match: "all", values: [{ value: "10xv3", studies: 3 }] });
    expect(r.groups[0].components.find((c) => c.field === "cell_type")).toMatchObject({ match: "all", values: [{ value: "T cell", studies: 3 }] });
  });

  it("splits a contrast by the covariates held fixed", () => {
    const r = recurringContrasts(req({ hold: ["tissue_general"] }), index(), facts);
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ studies: 2, held: [{ field: "tissue_general", value: "lung" }] });
    expect(r.groups[0].components.find((c) => c.field === "tissue_general")!.match).toBe("held");
    expect(recurringContrasts(req({ hold: ["tissue_general"], min_studies: 3 }), index(), facts).groups).toHaveLength(0);
  });

  it("reports what differs between the test and reference cells of one group, with the machinery of a contrast", () => {
    const g = recurringContrasts(req(), index(), facts).groups[0];
    const r = recurringContrasts(req({ key: g.key }), index(), facts);
    expect(r.detail).toMatchObject({ cells_test: 300, cells_reference: 400 });
    expect(Array.isArray(r.detail!.differences)).toBe(true);
    // the search page opens the comparison from these
    expect(r.detail!.gsms.test).toHaveLength(3);
    expect(r.detail!.gsms.reference).toHaveLength(4);
    expect(r.detail!.gsms.test.every((x) => /^GSM/.test(x))).toBe(true);
    expect(r.detail!.where!.a).toEqual({ field: "contrast_group", any: ["GSE10.c1:test", "GSE11.c1:test", "GSE12.c1:test"] });
    expect(() => recurringContrasts(req({ key: "nope" }), index(), facts)).toThrow(QueryError);
  });

  it("reads its request from parameters", () => {
    const q = parseRecurringRequest(new URL("https://x/?recurring=1&hold=organism,assay&min_studies=3"), null);
    expect(q).toMatchObject({ hold: ["organism", "assay"], min_studies: 3, key: null });
    expect(() => parseRecurringRequest(new URL("https://x/?hold=colour"), null)).toThrow(QueryError);
  });
});
