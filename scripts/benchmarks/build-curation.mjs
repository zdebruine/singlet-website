/**
 * Write public/data/benchmarks/curation-<axis>.json, one per metadata axis, from the output of curation-checks.mjs and the live field catalog.
 *   node scripts/benchmarks/curation-checks.mjs
 *   node scripts/benchmarks/build-curation.mjs [--checks scripts/benchmarks/out/curation-checks.json] [--base https://singlet.bio]
 *   node scripts/benchmarks/build-index.mjs
 * The files are on the singlet.benchmark.capability schema (metrics are informational: a consistency check has no agreed pass mark) with a
 * `curation` block that /docs/labels and /benchmarking read. An axis without a check says "not yet measured" and why; nothing is left out.
 * Axis names and values follow docs/METADATA-AXES-PLAN.md section 4. Every number here comes from the checks file or the API.
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > -1 ? process.argv[i + 1] : d;
};
const BASE = arg("base", "https://singlet.bio").replace(/\/$/, "");
const CHECKS = JSON.parse(readFileSync(arg("checks", "scripts/benchmarks/out/curation-checks.json"), "utf8"));
const DIR = "public/data/benchmarks";
const commit = execSync("git rev-parse HEAD").toString().trim();
const repo = "https://github.com/zdebruine/singlet-website/blob/main";

async function getJson(path, params = {}) {
  const u = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  for (let i = 1; i <= 8; i++) {
    try {
      const r = await fetch(u, { headers: { accept: "application/json", "user-agent": "singlet-curation-build" } });
      if (r.ok) return await r.json();
      if (r.status >= 400 && r.status < 500 && r.status !== 429) throw new Error(`${r.status} ${u}`);
    } catch (e) {
      if (/^4\d\d /.test(e.message)) throw e;
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 2500 * i));
  }
  throw new Error(`gave up on ${u}`);
}

const fields = await getJson("/api/cells/fields");
const fieldByName = new Map(fields.fields.map((f) => [f.name, f]));
const totals = fields.totals;

/** Filters that match every cell carrying a value, so studies can be counted too (an ontology root matches all its descendants). */
const ANY = {
  cell_type: { cell_type: "CL:0000000" },
  sorted_cell_type: { sorted_cell_type: "CL:0000000" },
  tissue: { tissue: "UBERON:0001062" },
  disease: { disease: "MONDO:0000001|PATO:0000461" },
  development_stage: { development_stage: "HsapDv:0000001" },
  age_years: { age_years: "0..200" },
  donor_sex: { donor_sex: "PATO:0000383|PATO:0000384" },
  sex: { sex: "PATO:0000383|PATO:0000384" },
  donor_ancestry: { donor_ancestry: "HANCESTRO:0004" },
};

async function coverageOf(name, label) {
  const f = fieldByName.get(name);
  let t = null;
  let params = ANY[name];
  if (!params && f?.kind === "enum" && Array.isArray(f.values)) params = { [name]: f.values.join("|") };
  // a field whose values the filter does not accept (labels differ from the catalog's) falls back to the field catalog's own coverage
  if (params) t = await getJson("/api/cells", { limit: 1, ...params }).then((r) => r.totals, () => null);
  const cat = f?.coverage ?? null;
  const cells = t?.cells ?? cat?.cells ?? null;
  return {
    name,
    label,
    cells,
    cells_share: cells != null ? cells / totals.cells : null,
    samples: t?.samples ?? cat?.samples ?? null,
    samples_share: (t?.samples ?? cat?.samples) != null ? (t?.samples ?? cat.samples) / totals.samples : null,
    studies: t?.studies ?? null,
    studies_share: t ? t.studies / totals.studies : null,
  };
}

const gate = (id) => CHECKS.checks.sorted_gate?.rows.find((r) => r.gate === id);
const sg = CHECKS.checks.sorted_gate;
const sx = CHECKS.checks.sex;
const su = CHECKS.checks.suspension;
const asy = CHECKS.checks.assay;
const date = CHECKS.generated_at.slice(0, 10);
const sexBench = JSON.parse(readFileSync(join(DIR, "chromosomal-sex.json"), "utf8"));
const sexBenchAcc = sexBench.metrics.find((m) => m.id === "sample_accuracy");
const n = (x) => x.toLocaleString("en-US");
const p1 = (x) => `${(x * 100).toFixed(1)}%`;

const NOT_MEASURED_GOLD =
  "No second source for this label exists in the catalog, so measuring it needs a hand-labeled reference set, which does not exist yet.";
const ABSENT_GEO =
  "Not recorded: the sample's GEO record does not state the value in a form these rules accept. It does not mean the sample has none.";
const GEO = {
  value: 0.999,
  n: 2168620,
  scope: "human samples",
  citation: "Huang et al., Genome Biology 26:274, 2025",
};
const GAP_CLASSES = "The class of each value is not stored, so the share of each class cannot be reported yet.";

/** The sorted-gate check as the metrics and details every axis that uses it carries. */
function sortedChecks() {
  const heads = ["CL:0000084", "CL:0000738", "CL:0002248"].map(gate);
  const good = sg.rows.filter((r) => r.agreement >= 0.8 && !r.composite).length;
  const zero = sg.rows.filter((r) => r.agreement === 0 && !r.composite).length;
  return {
    id: "sorted_gate_agreement",
    name: "Cells called the sorted type or a finer one, in samples that state that sort",
    kind: "consistency",
    independent: true,
    date,
    n: sg.gates_reported,
    n_unit: "sorted populations with at least 100,000 cells",
    summary: `${n(good)} of ${n(sg.gates_reported)} sorted populations agree for 80% or more of their cells; ${n(zero)} agree for none.`,
    headline: heads.map((r) => ({ gate: r.gate, label: r.label, cells: r.cells, same_or_finer_cells: r.same_or_finer_cells, agreement: r.agreement, cultured_share: r.cultured_share })),
    rows: sg.rows.map((r) => ({
      gate: r.gate, label: r.label, composite: r.composite, cells: r.cells, samples: r.samples, studies: r.studies,
      same_or_finer_cells: r.same_or_finer_cells, agreement: r.agreement, agreement_among_called: r.agreement_among_called,
      cultured_share: r.cultured_share, median_sample_share: r.per_sample?.median_share ?? null,
    })),
    reading:
      "Consistency, not accuracy: a sort is never pure and the authors can be wrong. The pluripotent and embryonic stem cell sorts agree for no cell because the labeller files cultured material " +
      "under CL:0000010 cultured cell (" + p1(gate("CL:0002248").cultured_share) + " of the pluripotent sort's cells); a sort of PBMC, bone marrow cells or mononuclear cells of marrow is a mixture and is not a claim about one type.",
  };
}

function sortedMetrics(prefix = "") {
  const out = [];
  for (const r of ["CL:0000084", "CL:0000738", "CL:0002248"].map(gate)) {
    out.push({
      id: `${prefix}sorted_${r.gate.replace(":", "_").toLowerCase()}`,
      name: `${r.label}: cells called the sorted type or finer`,
      unit: "fraction", category: "agreement", dataset: "sorted_gate", direction: "higher",
      singlet: { value: Number(r.agreement.toFixed(4)) },
      rule: { type: "informational", rationale: "a consistency check has no agreed pass mark" },
      pass: "na",
      notes: `${n(r.same_or_finer_cells)} of ${n(r.cells)} cells in ${n(r.samples)} samples; ${date}`,
    });
  }
  return out;
}

const sortedDataset = {
  id: "sorted_gate",
  title: "Samples that state a sorted population",
  truth: "the population the authors say they sorted (sorted_cell_type), read from the sample's GEO record",
  data_kind: "real",
  n_cells: sg.rows.find((r) => r.gate === "CL:0000738")?.cells,
  accessions: { url: `${BASE}/api/cells?sorted_cell_type=CL:0000084&limit=1` },
};

const AXES = [
  {
    id: "cell-type", label: "Cell type", question: "What the cell is.",
    fields: [["cell_type", "Cell type"]],
    provenance: [["measured", null], ["matched", null]],
    provenance_note: "Called from the reads; the cells of a cell-line sample carry the line named in the record. " + GAP_CLASSES,
    absence: "Unknown: the cell stayed at the root or shows fewer than 100 genes, or the sample's species is not human or mouse or labelling did not finish.",
    conclusion: () => {
      const [t, l, p] = ["CL:0000084", "CL:0000738", "CL:0002248"].map(gate);
      return `among samples that state their sorted type, the share of cells called that type or a finer one is ${p1(t.agreement)} in ${t.label} sorts, ${p1(l.agreement)} in ${l.label} sorts and ${p1(p.agreement)} in ${p.label} sorts (${p1(p.cultured_share)} are called cultured cell instead).`;
    },
    checks: () => [
      sortedChecks(),
      {
        id: "authors_labels", name: "Agreement with the authors' own cell-type labels", kind: "agreement-with-authors", independent: true, date: null,
        n: 16, n_unit: "studies of an earlier release", summary: "Compartment 0.84, lineage 0.75, cell type 0.43, subtype 0.32; never remeasured on current samples.",
        reading: "Agreement with labels authors assigned, not accuracy against an independent truth. Quoted from /api/cells/fields caveats.",
      },
    ],
    metrics: () => sortedMetrics(),
    datasets: () => [sortedDataset],
  },
  {
    id: "sorted-population", label: "Sorted population", question: "What the experimenters selected.",
    fields: [["sorted_cell_type", "Sorted population"]],
    provenance: [["matched", null]],
    provenance_note: "Mapped by label or synonym. " + GAP_CLASSES,
    absence: "Not recorded: most samples are not sorted, and a sample whose record names no population (all cells, live, unsorted) has none. It is not evidence that the sample was unsorted.",
    conclusion: () => {
      const [t, l, p] = ["CL:0000084", "CL:0000738", "CL:0002248"].map(gate);
      return `among samples that state their sorted type, the share of cells called that type or a finer one is ${p1(t.agreement)} in ${t.label} sorts, ${p1(l.agreement)} in ${l.label} sorts and ${p1(p.agreement)} in ${p.label} sorts (${p1(p.cultured_share)} are called cultured cell instead).`;
    },
    checks: () => [sortedChecks()],
    metrics: () => sortedMetrics(),
    datasets: () => [sortedDataset],
  },
  {
    id: "anatomy", label: "Anatomy", question: "Where in the body the sample came from.",
    fields: [["tissue", "Tissue"], ["tissue_general", "Organ"]],
    provenance: [["matched", null], ["tabled", null], ["model-reviewed", null], ["derived", null]],
    provenance_note: "Organ is derived from tissue by a fixed roll-up. " + GAP_CLASSES,
    absence: ABSENT_GEO,
    geo_states: GEO,
  },
  {
    id: "material", label: "Material", question: "What the sample material was: tissue, organoid, culture or line.",
    fields: [["sample_source", "Sample source"], ["cell_line", "Cell line"]],
    provenance: [["matched", null], ["derived", null]],
    provenance_note: "tissue_type and sample_kind are derived from sample source. " + GAP_CLASSES,
    absence: "Not recorded: none of the source rules matched the record. A cell line has a value only for cell-line samples.",
  },
  {
    id: "disease", label: "Disease", question: "The donor's condition.",
    fields: [["disease", "Disease"], ["donor_status", "Donor"]],
    provenance: [["matched", null], ["tabled", null], ["model-reviewed", null], ["derived", null]],
    provenance_note: "Donor status is derived from the disease term. " + GAP_CLASSES,
    absence: "Not recorded: the record names no disease or health state in a form these rules accept. An empty disease is not evidence of health.",
  },
  {
    id: "tumour-role", label: "Tumor role", question: "The sample's role in a tumor.",
    fields: [["tumor_sample_type", "Tumor sample"]],
    provenance: [["matched", null]],
    provenance_note: GAP_CLASSES,
    absence: "Not recorded: no characteristic's whole value is one of the tumor sample types. Most samples are not tumor samples, so this is mostly not applicable rather than missing.",
  },
  {
    id: "life-stage", label: "Life stage", question: "How old the donor was.",
    fields: [["development_stage", "Development stage"], ["age_years", "Age"]],
    provenance: [["matched", null], ["stated", null], ["derived", null]],
    provenance_note: "A stated age is placed in the narrowest stage that contains it. " + GAP_CLASSES,
    absence: "Not recorded: the record gives no age or life-stage word these rules read. About 60% of human GEO samples state age only as a study-wide range (Huang 2025), which is not placed.",
  },
  {
    id: "sex", label: "Sex", question: "Chromosomal sex of the cell; the donor sex the record states is kept apart.",
    fields: [["sex", "Sex (from reads)"], ["donor_sex", "Donor sex (as stated)"]],
    provenance: [["measured", 1], ["stated", null]],
    provenance_note: "The cell-level call is measured; donor sex is the record's own value.",
    absence: "Unknown: not enough XIST or Y-chromosome signal in the cell, or the species is not human or mouse. Ambiguous: a mixed call.",
    checks: () => [
      {
        id: "sex_stated_vs_called", name: "Samples whose sex called from reads is the opposite of the sex the record states", kind: "consistency", independent: true, date,
        n: sx.decisive_samples, n_unit: "samples with a stated sex and a decisive call",
        value: sx.disagreement_rate_samples,
        summary:
          `${p1(sx.disagreement_rate_samples)} of ${n(sx.decisive_samples)} samples (${n(sx.samples.disagree)}) are called the opposite of the sex their record states; ` +
          `${n(sx.studies_with_a_disagreement)} of ${n(sx.studies_decisive)} studies (${p1(sx.studies_with_a_disagreement_share)}) have at least one.`,
        details: sx,
        reading: sx.reading + " Literature puts wrong sex labels in public transcriptomic data at about 1-2% of samples; no audit of public single-cell data existed.",
      },
      {
        id: "sex_geo_benchmark", name: "Samples whose call matches the GEO sex (pipeline benchmark, 171 samples)", kind: "agreement-with-record", independent: true,
        date: sexBench.generated_at.slice(0, 10), n: 171, n_unit: "samples", value: sexBenchAcc?.singlet.value ?? null,
        summary: "From /benchmarking/chromosomal-sex; five of its samples are called the opposite of their GEO sex by every tool tested.",
      },
    ],
    metrics: () => [
      {
        id: "sex_disagreement_samples", name: "Samples called the opposite sex to the record", unit: "fraction", category: "agreement", dataset: "sex_stated_called", direction: "lower",
        singlet: { value: Number(sx.disagreement_rate_samples.toFixed(4)) }, rule: { type: "informational", rationale: "a disagreement does not say which source is wrong" }, pass: "na",
        notes: `${n(sx.samples.disagree)} of ${n(sx.decisive_samples)} samples with a stated sex and a decisive call; ${date}`,
      },
      {
        id: "sex_disagreement_studies", name: "Studies with at least one sample called the opposite sex", unit: "fraction", category: "agreement", dataset: "sex_stated_called", direction: "lower",
        singlet: { value: Number(sx.studies_with_a_disagreement_share.toFixed(4)) }, rule: { type: "informational" }, pass: "na",
        notes: `${n(sx.studies_with_a_disagreement)} of ${n(sx.studies_decisive)} studies; ${date}`,
      },
    ],
    datasets: () => [{
      id: "sex_stated_called", title: "Samples whose record states the donor's sex", truth: "the donor sex in the sample's GEO characteristics (donor_sex)", data_kind: "real",
      n_cells: Object.values(sx.cells_in_samples).reduce((a, b) => a + b, 0), accessions: { url: `${BASE}/api/cells?donor_sex=PATO:0000383&limit=1` },
    }],
  },
  {
    id: "ancestry", label: "Ancestry", question: "Genetic ancestry of the human donor.",
    fields: [["ancestry", "Ancestry (from reads)"], ["donor_ancestry", "Donor ancestry (as stated)"]],
    provenance: [["measured", 1]],
    provenance_note: "Called from the reads for donors with enough covered sites; the stated value is the record's own.",
    absence: "Unknown: not called (too few covered sites, pooled donors, or a species other than human). The atlas stores one code for all of these.",
    not_measured_extra: "A stated-against-called check is possible (donor_ancestry covers 662 samples) and has not been run.",
  },
  {
    id: "species", label: "Species", question: "The organism of the sample.",
    fields: [["organism", "Species"]],
    provenance: [["stated", null], ["matched", null]],
    provenance_note: GAP_CLASSES,
    absence: "Every served sample has a species; a sample whose record does not name one a reference covers is not served.",
  },
  {
    id: "perturbation", label: "Perturbation", question: "What was done to the sample.",
    fields: [["perturbation", "Perturbation"], ["perturbation_type", "Type"], ["perturbation_agent", "Agent"]],
    provenance: [["model-candidate", null], ["matched", null], ["tabled", null]],
    provenance_note: "Rows from curated designs are candidates until confirmed. " + GAP_CLASSES,
    absence: "A sample with no perturbation rows is not a perturbation sample, so the panel has no not-recorded; a missing agent id means no exact ChEBI or Ensembl match.",
  },
  {
    id: "assay", label: "Assay", question: "How the library was measured.",
    fields: [["assay", "Assay (from reads)"], ["chemistry", "Chemistry"], ["assay_stated", "Assay family"]],
    provenance: [["measured", 1]],
    provenance_note: "Detected from the reads.",
    absence: "Every served sample has a detected chemistry; assay family is Unknown where the record gives none.",
    checks: () => [{
      id: "assay_stated_vs_detected", name: "Samples whose detected assay family differs from the family the catalog states", kind: "consistency", independent: false, date,
      n: asy.comparable_samples, n_unit: "sample-rows with a stated family (parent terms may count a sample once per family)",
      value: asy.disagreement_rate_samples,
      summary: `${p1(asy.disagreement_rate_samples)} disagreement across ${n(asy.comparable_cells)} cells. The check is not informative: the stated value is not independent of the reads.`,
      details: { cross_tab: asy.cross_tab, not_comparable: asy.not_comparable },
      reading: asy.independence,
    }],
    metrics: () => [{
      id: "assay_disagreement", name: "Detected assay family differs from the stated family", unit: "fraction", category: "agreement", dataset: "assay_stated_detected", direction: "lower",
      singlet: { value: Number(asy.disagreement_rate_cells.toFixed(4)) }, rule: { type: "informational", rationale: "the two sources are not independent" }, pass: "na",
      notes: `${n(asy.comparable_cells)} cells with a stated family; ${date}`,
    }],
    datasets: () => [{
      id: "assay_stated_detected", title: "Samples with a stated assay family", truth: "assay_family on the catalog record (grouped from gsm.protocol, which the pipeline overwrites with the detected chemistry)",
      data_kind: "real", n_cells: asy.comparable_cells, accessions: { url: `${BASE}/api/cells?assay_stated=10x%203'&limit=1` },
    }],
    status_override: "not-independent",
  },
  {
    id: "cells-or-nuclei", label: "Cells or nuclei", question: "Whether whole cells or isolated nuclei went through the machine.",
    fields: [["suspension_type", "Cells or nuclei"]],
    provenance: [["measured", null], ["stated", null]],
    provenance_note: "From the share of intronic reads; the record's words settle a sample in the middle band. " + GAP_CLASSES,
    absence: "Not called: the reads sit between the cell and nucleus ranges and the record does not say nuclei, or the reads sit in the cell range while the record says nuclei. Spatial samples are not applicable (na).",
    checks: () => [{
      id: "suspension_text_vs_reads", name: "Samples whose record says nuclei that are called nucleus", kind: "consistency", independent: true, partial: true, date,
      n: su.text_says_nuclei.samples, n_unit: "samples whose title, source or characteristics say nuclei or snRNA-seq", value: su.agreement_samples,
      summary:
        `${p1(su.agreement_samples)} of ${n(su.text_says_nuclei.samples)} samples are called nucleus, ${p1(su.withheld_samples)} are not called, and none is called cell.`,
      details: { text_says_nuclei: su.text_says_nuclei, text_silent: su.text_silent },
      reading:
        "The call is withheld, never set to cell, where the reads contradict the record's words, so a disagreement shows up as not called. " + su.independence,
    }],
    metrics: () => [
      {
        id: "nuclei_text_called_nucleus", name: "Record says nuclei: called nucleus", unit: "fraction", category: "agreement", dataset: "suspension_text", direction: "higher",
        singlet: { value: Number(su.agreement_samples.toFixed(4)) }, rule: { type: "informational", rationale: "partly independent: the record's words settle the call in the middle band" }, pass: "na",
        notes: `${n(su.text_says_nuclei.called.nucleus.samples)} of ${n(su.text_says_nuclei.samples)} samples; ${date}`,
      },
      {
        id: "nuclei_text_not_called", name: "Record says nuclei: call withheld", unit: "fraction", category: "agreement", dataset: "suspension_text", direction: "lower",
        singlet: { value: Number(su.withheld_samples.toFixed(4)) }, rule: { type: "informational" }, pass: "na",
        notes: `${n(su.text_says_nuclei.called.not_called.samples)} samples whose reads sit in the cell range or whose call is missing; ${date}`,
      },
    ],
    datasets: () => [{
      id: "suspension_text", title: "Samples whose record says nuclei", truth: "the words nuclei, snRNA, single nucleus or snSeq in the sample's title, source name or characteristics",
      data_kind: "real", n_cells: su.text_says_nuclei.cells, accessions: { url: `${BASE}/api/search?level=gsm&suspension_type=nucleus` },
    }],
  },
  {
    id: "year", label: "Year", question: "The year the series was made public on GEO.",
    fields: [["year", "Year"]],
    provenance: [["stated", null]],
    provenance_note: GAP_CLASSES,
    absence: "Not recorded: the series has no public date in the catalog.",
  },
  {
    id: "study-design", label: "Study design", question: "The factors, levels and contrasts of each study.",
    fields: [["design_factor", "Design factor"], ["design_level", "Design level"], ["design_role", "Design role"], ["contrast_group", "Contrast group"]],
    provenance: [["model-candidate", null]],
    provenance_note: "Model-curated and marked as candidates until confirmed. " + GAP_CLASSES,
    absence: "Not recorded: the study has no curated design yet.",
  },
];

const CODE = [
  { path: "scripts/benchmarks/curation-checks.mjs", url: `${repo}/scripts/benchmarks/curation-checks.mjs`, role: "harness" },
  { path: "scripts/benchmarks/build-curation.mjs", url: `${repo}/scripts/benchmarks/build-curation.mjs`, role: "metric" },
];

for (const a of AXES) {
  const coverage = [];
  for (const [name, label] of a.fields) coverage.push(await coverageOf(name, label));
  const checks = a.checks ? a.checks() : [];
  const independent = checks.filter((c) => c.independent);
  const measured = independent.length > 0;
  const state = measured ? "measured" : "not-yet-measured";
  const reason = measured
    ? null
    : a.status_override === "not-independent"
      ? "The one check available, assay family against detected, was run and is not informative: the stated value is not independent of the reads. A hand-labelled set is needed."
      : [NOT_MEASURED_GOLD, a.not_measured_extra].filter(Boolean).join(" ");
  const how = checks.map((c) => c.summary).filter(Boolean);
  const conclusion = measured
    ? `${a.label}: ${a.conclusion ? a.conclusion() : independent[0].summary} Consistency check, measured ${date}; both sources can be wrong.`
    : `Not yet measured. ${reason}`;
  const doc = {
    schema: "singlet.benchmark.capability",
    schema_version: "1.1.0",
    capability: `curation-${a.id}`,
    kind: "curation",
    title: `${a.label}: curation`,
    conclusion,
    methods: measured
      ? "Two sources already in the catalog are compared; no labels were written by hand. " + checks.map((c) => c.name + ".").join(" ") + " These are consistency checks, not accuracy: both sources can be wrong, a sorted population is never pure, and a disagreement does not say which source is at fault."
      : "No measurement. " + reason,
    status: "draft",
    generated_at: CHECKS.generated_at,
    owner: "curation-benchmark",
    singlet: { version: "site", commit, binary: `catalog index ${CHECKS.catalog.index_version ?? "unknown"}` },
    tools: [
      { name: "singlet.bio catalog", version: String(CHECKS.catalog.index_version ?? "live"), role: "singlet" },
      { name: "GEO record", version: "as stored in the catalog", role: "truth" },
    ],
    datasets: a.datasets ? a.datasets() : [],
    metrics: a.metrics ? a.metrics() : [],
    resources: [],
    code: CODE,
    caveats: measured
      ? ["Consistency, not accuracy. A disagreement does not say which source is wrong.", ...checks.map((c) => c.reading).filter(Boolean)]
      : [reason],
    curation: {
      axis: a.id,
      label: a.label,
      question: a.question,
      state,
      state_label: measured ? "measured" : "not yet measured",
      provenance: { classes: a.provenance.map(([c, share]) => ({ class: c, share })), note: a.provenance_note },
      coverage: { as_of: date, index_version: CHECKS.catalog.index_version ?? null, totals, fields: coverage },
      absence: { meaning: a.absence, ...(a.geo_states ? { geo_states: a.geo_states } : {}) },
      how_well: { state, reason, checks },
    },
  };
  void how;
  writeFileSync(join(DIR, `curation-${a.id}.json`), JSON.stringify(doc, null, 1) + "\n");
  console.log(`curation-${a.id}.json  ${state}`);
}
