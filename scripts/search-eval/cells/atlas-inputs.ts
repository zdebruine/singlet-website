/**
 * The cell index and sample facts rebuilt from the atlas the search page loads (`GET /api/cells/atlas`,
 * functions/_shared/cells/atlas-cube.ts), so a question can be read and counted offline against the real vocabulary.
 *
 * What the rebuild has and lacks, against the snapshot the API reads (functions/_shared/cells/sample-facts.ts):
 *  - every served row (sample, cell type, sex, ancestry, cells) and every sample's facts: counts match the API's;
 *  - the terms the samples use, their labels, and up to 8 synonyms per term (<= 48 characters); ancestors are cut to the 6 most
 *    specific, and ancestors have labels but no synonyms (the API's dictionary has all of them), so a few phrases the API
 *    reads are not read here: a question that fails only here is a fixture gap, not a reading fault;
 *  - no tissue_group / disease_group (not on the atlas) and no curated designs (design_*, contrast_group, donor_id).
 */
import { gunzipSync } from "node:zlib";
import type { CellIndex, IndexDictEntry } from "../../../functions/_shared/cells/atlas-index";
import { hydrateFacts, normLabel, type FactsWire, type SampleFacts } from "../../../functions/_shared/cells/sample-facts";
import { decodeAtlas, type AtlasWire } from "../../../src/lib/atlas-decode";

const TERM_ATTRS: [string, string][] = [
  ["tissue", "tissue"],
  ["disease", "disease"],
  ["development_stage", "development_stage"],
  ["sex", "sex"],
  ["ancestry", "ancestry"],
  ["cell_type", "cell_type"],
  ["cell_line", "cell_line"],
  ["tissue_general", "tissue_general"],
  ["assay", "assay_efo"],
];
const SETS = ["sample_source", "suspension_type", "perturbation_type", "perturbation_role", "perturbation_agent"];
const SEX_IDS: Record<string, string> = { female: "PATO:0000383", male: "PATO:0000384" };

type Header = AtlasWire & {
  term_syn?: Record<string, string[]>;
  term_anc?: Record<string, string[]>;
  anc_labels?: Record<string, string>;
  cell_type_above?: Record<string, string[]>;
};

/** A gzip-compressed atlas (as served, or as trimmed by build-fixture.ts) into the cell index and sample facts. */
export function atlasInputs(gz: Uint8Array): { idx: CellIndex; facts: SampleFacts; atlas: AtlasWire } {
  const raw = gunzipSync(gz);
  const a = decodeAtlas(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer) as Header;
  const S = a.samples.gsm.length;
  const col = (k: string) => (a.samples[k] as (number | null)[] | undefined) ?? new Array(S).fill(null);
  const code = (k: string) => col(k).map((v) => (v === null || v === undefined ? -1 : v));
  const labels: Record<string, string> = { ...(a.anc_labels ?? {}) };
  const terms: Record<string, Record<string, number[]>> = {};
  for (const [attr, wire] of TERM_ATTRS) {
    const list = a.terms[wire] ?? [];
    const per = (a.samples[wire] as number[][] | undefined) ?? [];
    const m: Record<string, number[]> = {};
    per.forEach((ts, si) => ts.forEach((t) => (m[list[t][0]] ??= []).push(si)));
    for (const [id, l] of list) labels[id] ??= l;
    terms[attr] = m;
  }
  const sets: Record<string, Record<string, number[]>> = {};
  const set_labels: Record<string, string> = {};
  for (const f of SETS) {
    const list = a.terms[f] ?? [];
    const per = (a.samples[f] as number[][] | undefined) ?? [];
    const m: Record<string, number[]> = {};
    per.forEach((ts, si) => ts.forEach((t) => (m[list[t][0]] ??= []).push(si)));
    for (const [k, l] of list) set_labels[k] = l;
    sets[f] = m;
  }
  const ancestors: Record<string, string[]> = { ...(a.term_anc ?? {}) };
  a.cell_types.forEach((t, i) => {
    if (!t.id) return;
    labels[t.id] ??= t.label;
    ancestors[t.id] = [...new Set([...(ancestors[t.id] ?? []), ...(a.cell_type_anc[i] ?? [])])];
  });
  const synonyms: Record<string, string[]> = {};
  const syn = (s: string, id: string) => {
    const k = normLabel(s);
    if (!(synonyms[k] ??= []).includes(id)) synonyms[k].push(id);
  };
  for (const [id, l] of Object.entries(a.term_syn ?? {})) l.forEach((s) => syn(s, id));
  for (const [id, l] of Object.entries(a.cell_type_above ?? {})) {
    labels[id] ??= l[0];
    l.slice(1).forEach((s) => syn(s, id));
  }
  const gse = a.samples.study.map((i) => a.studies[i].gse);
  const wire: FactsWire = {
    v: 1,
    built_at: a.built_at,
    policy: null,
    gsm: a.samples.gsm,
    gse,
    vocab: { organism: [...a.vocab.organism], assay: [...a.vocab.assay], chemistry: [...a.vocab.chemistry], tissue_group: [], disease_group: [] },
    organism: code("organism"),
    assay: code("assay"),
    chemistry: code("chemistry"),
    tissue_group: new Array(S).fill(-1),
    disease_group: new Array(S).fill(-1),
    qc_tier: col("qc_tier").map((v) => v ?? 0),
    called: col("called"),
    umi: col("umi"),
    genes: col("genes"),
    mito: col("mito"),
    mapping: col("mapping"),
    age: col("age"),
    year: col("year"),
    pub: col("pub").map((v) => v ?? 0),
    donor_status: col("donor_status").map((v) => v ?? 0),
    sample_kind: col("sample_kind").map((v) => v ?? 0),
    tissue_type: col("tissue_type").map((v) => v ?? 0),
    tumor_sample_type: col("tumor_sample_type").map((v) => v ?? 0),
    perturbation: col("perturbation").map((v) => v ?? 0),
    terms,
    sets,
    set_labels,
    ancestors,
    labels,
    synonyms,
  };
  const facts = hydrateFacts(wire, raw.length, "isolate");

  // rows: the atlas groups them by sample; ordinal so = sample index + 1 (0 means no sample), GSM number from the accession
  const n = a.rows.n.length;
  const so = new Uint32Array(n);
  for (let i = 0; i < n; i++) so[i] = a.rows.s[i] + 1;
  const gsmOf = new Uint32Array(S + 1);
  a.samples.gsm.forEach((g, i) => (gsmOf[i + 1] = Number(g.slice(3))));
  const cellTypes: IndexDictEntry[] = a.cell_types.map((t, i) => ({ code: i, id: t.id, label: t.label, anc: a.cell_type_anc[i] ?? [] }));
  const idxTerms: Record<string, string> = {};
  for (const e of cellTypes) if (e.id) idxTerms[e.id] = e.label;
  for (const [id, l] of Object.entries(labels)) if (id.startsWith("CL:")) idxTerms[id] ??= l;
  const idx: CellIndex = {
    version: a.index_version,
    created_at: null,
    cellTypes,
    sexes: a.sexes.map((l, i) => ({ code: i, id: SEX_IDS[l] ?? null, label: l })),
    ancestries: a.ancestries.map((e, i) => ({ code: i, id: e.id, label: e.label, anc: [] })),
    organisms: [],
    terms: idxTerms,
    n,
    ct: a.rows.ct,
    sex: a.rows.sex,
    anc: a.rows.anc,
    so,
    cells: a.rows.n,
    maxSo: S,
    gsmOf,
    gseOf: new Uint32Array(S + 1),
    umiQ50: new Uint32Array(S + 1),
    genesQ50: new Uint32Array(S + 1),
    soOfGsm: new Map([...gsmOf].map((g, s) => [g, s])),
    plan: { block_size: 256, blocks: {} },
    load: { bytes: gz.length, requests: 0, ms: 0 },
  };
  return { idx, facts, atlas: a };
}
