/**
 * Every served sample's catalog facts in one snapshot, for cell search (./query.ts).
 *
 * Read from D1 once per colo and six hours (then kept in the Cache API and in the isolate), so a cell query touches no D1 rows at all:
 *   samples     s1_sample (current rev) of studies on DOWNLOADABLE_SQL, sample_qc usable with qc_tier <= 1, withdrawals applied
 *               (the same basis as the site's headline numbers; tier 1 is only counted when a query asks for low-QC samples)
 *   gsm         organism_primary, assay_family, tissue_group, disease_group
 *   sample_qc   chemistry (protocol), median UMI / genes / mito fraction, cells called, mapping rate, qc_tier
 *   gse_meta    study year; gse.pubmed_ids (has a publication)
 *   sample_term ontology terms per sample (tissue UBERON, disease MONDO/PATO, development_stage HsapDv/MmusDv, author sex PATO,
 *               author ancestry HANCESTRO, author-sorted cell type CL)
 *   sample_property  donor_status, perturbation, sample_kind, tissue_type (CELLxGENE 7.0.0), tumor_sample_type (GDC sample_type)
 *   sample_attr age (geo), converted to years; donor identifiers (attr donor), kept per study
 *   sample_property sample_source (one field for tissue / primary cell culture / organoid / cell line / stem cell line / xenograft; the
 *               older tissue_type and sample_kind are computed from it) and suspension_type (cell / nucleus / na)
 *   sample_perturbation  one row per agent: type, agent (ChEBI / PR / NCBITaxon / Ensembl id when resolved) and role. From these rows, with
 *               no further D1 rows: perturbation_status (perturbed / control; `none` only where study_design_class says the study is
 *               observational, else the sample has no status), perturbation_modality (the 19 stored types grouped), control_label_source
 *               (the string a control row matched on) and the old three-value perturbation, kept as a deprecated alias
 *   stated text (./stated-values.ts)  dose and treatment time of a perturbed row, sample_attr time point and genotype, each in one
 *               spelling; text that is no genotype is left out
 *   study_also_in  the CELLxGENE collection made from the study's paper (schema/049); optional table
 *   study_design_class  gse_id -> observational | perturbation | mixed, set by a study-level determination (schema/048); optional table
 *   design_*    the curated study designs: factor types, levels and the two sides of each curated contrast
 *   computed    assay as the EFO term of the chemistry the reads show; tissue_general, the organ-level UBERON term of the tissue
 *   ontology_closure / ontology_term / ontology_label  descendants, labels and synonyms of the terms the samples use, and the
 *               whole CL closure in D1 (cell-type filters match a call by its CL ancestors, not only the labeller's levels)
 * About 400k D1 rows per build ($0.0004 at the D1 list price), a few MB of JSON.
 */
import { sampleCountedSql } from "../withdrawals";
import { downloadableSql } from "../search-core";
import { finestStages } from "../life-stages";
import { doseText, genotypeText, sampleSize, timeText } from "./stated-values";
import { TISSUE_TYPES, TUMOR_SAMPLE_TYPES } from "../sample-type";
import {
  ASSAY_BY_CHEMISTRY,
  EFO_TERMS,
  efoAncestors,
  perturbationModalities,
  perturbationStatus,
  perturbationSummary,
  sampleSource,
  SOURCE_TO_SAMPLE_KIND,
  SOURCE_TO_TISSUE_TYPE,
  suspensionByAssay,
  tissueGeneral,
  type SampleSource,
} from "../ontology-fields";

export const SAMPLE_TERM_ATTRS = ["tissue", "disease", "development_stage", "sex", "ancestry", "cell_type", "cell_line"] as const;
export type SampleTermAttr = (typeof SAMPLE_TERM_ATTRS)[number];

export const DONOR_STATUS = ["healthy", "diseased"] as const;
export const SAMPLE_KINDS = ["primary", "cell_line", "stem_cell", "organoid", "xenograft"] as const;
/** The deprecated three-value `perturbation` (a bitmask on the wire, indexed by position here). perturbation_status replaces it. */
export const PERTURBATIONS = ["treated", "genetic", "control"] as const;
export { TISSUE_TYPES, TUMOR_SAMPLE_TYPES };

/** The snapshot as stored (columnar JSON). */
export interface FactsWire {
  v: 1;
  built_at: string;
  policy: string | null;
  gsm: string[];
  gse: string[];
  vocab: Record<"organism" | "assay" | "chemistry" | "tissue_group" | "disease_group", string[]>;
  organism: number[];
  assay: number[];
  chemistry: number[];
  tissue_group: number[];
  disease_group: number[];
  qc_tier: number[];
  called: (number | null)[];
  umi: (number | null)[];
  genes: (number | null)[];
  mito: (number | null)[];
  mapping: (number | null)[];
  age: (number | null)[];
  year: (number | null)[];
  pub: number[];
  /** 0 unknown, else 1 + index in DONOR_STATUS / SAMPLE_KINDS; perturbation: bit i = PERTURBATIONS[i] */
  donor_status: number[];
  sample_kind: number[];
  /** 0 unknown, else 1 + index in TISSUE_TYPES / TUMOR_SAMPLE_TYPES */
  tissue_type: number[];
  tumor_sample_type: number[];
  perturbation: number[];
  /** attr -> term -> sample indices */
  terms: Record<string, Record<string, number[]>>;
  /** multi-valued enum fields (sample_source, suspension_type, perturbation_*, control_label_source, donor_id, design_*, contrast_group): field -> value -> sample indices */
  sets: Record<string, Record<string, number[]>>;
  /** labels of set values that are keys ("GSE1/F1.a" -> "vehicle (DMSO)", "CHEBI:41879" -> "dexamethasone") */
  set_labels: Record<string, string>;
  /** term -> its ancestors (the closure, restricted to terms the samples use) */
  ancestors: Record<string, string[]>;
  labels: Record<string, string>;
  /** normalised label or synonym -> term ids */
  synonyms: Record<string, string[]>;
}

export interface SampleFacts extends FactsWire {
  n: number;
  index: Map<string, number>;
  /** attr -> term -> sample indices */
  termSamples: Map<string, Map<string, Int32Array>>;
  /** ancestor -> its descendants among the terms the samples use (itself included) */
  descendants: Map<string, Set<string>>;
  /** lower-case id -> id as stored ("hsapdv:0000258" -> "HsapDv:0000258") */
  idCase: Map<string, string>;
  bytes: number;
  source: "isolate" | "edge" | "d1";
}

export const normLabel = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[_\s]+/g, " ")
    .trim();

/** HCA `sampled_site_condition`: the state of the site the cells came from, apart from the donor's. */
export const SAMPLED_SITE_CONDITIONS = ["healthy", "diseased", "adjacent"] as const;
export type SampledSiteCondition = (typeof SAMPLED_SITE_CONDITIONS)[number];

/**
 * Sampled site condition from a sample's stored tumour sample type and donor status. Tumour types say diseased, adjacent normal says
 * adjacent, a healthy donor's sample says healthy; a diseased donor with no site evidence stays unknown (null), because the sample may be
 * healthy tissue. Pure, so the curation job can compute the same value without the snapshot.
 */
export function sampledSiteCondition(tumorSampleType: string | null | undefined, donorStatus: string | null | undefined): SampledSiteCondition | null {
  if (tumorSampleType === "adjacent normal") return "adjacent";
  if (tumorSampleType) return "diseased";
  return donorStatus === "healthy" ? "healthy" : null;
}

/**
 * The control label a perturbation row was read from: a control row's agent is the text of the study's control level ("non-targeting",
 * "PBS", "untreated"). `value` is the normalised key the facet stores, `label` the text as written. Null for a perturbed row, a natural
 * genetic variant (not an intervention) or a row with no agent text. Pure, for the curation job.
 */
export function controlLabelSource(row: { perturbation_type: string; agent: string | null | undefined; role: string }): { value: string; label: string } | null {
  const agent = String(row.agent ?? "").trim();
  if (!agent || row.role === "perturbed" || row.perturbation_type === "natural genetic variant") return null;
  return { value: normLabel(agent), label: agent };
}

/** Age as written in GEO (value and unit) in years, or null. */
export function ageYears(value: number | null, unit: string | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const u = (unit ?? "years").toLowerCase();
  const f = /^y/.test(u) ? 1 : /^mo/.test(u) ? 1 / 12 : /^w/.test(u) ? 7 / 365.25 : /^d/.test(u) ? 1 / 365.25 : /^h/.test(u) ? 1 / 8766 : null;
  return f === null ? null : Math.round(value * f * 10000) / 10000;
}

type Row = Record<string, unknown>;

/** All rows of a statement, paged by a key so no single D1 answer is large. */
async function pagedRows(db: D1Database, sql: (after: string) => string, key: string, page = 20000): Promise<Row[]> {
  const out: Row[] = [];
  let after = "";
  for (;;) {
    const rs = await db.prepare(sql(after)).bind(after, page).all<Row>();
    const rows = rs.results ?? [];
    out.push(...rows);
    if (rows.length < page) return out;
    after = String(rows[rows.length - 1][key]);
  }
}

/** All rows of a statement paged by an integer rowid (`rid`), bound as ?1 (after) and ?2 (page). */
async function pagedRowid(db: D1Database, sql: string, page = 20000): Promise<Row[]> {
  const out: Row[] = [];
  let after = 0;
  for (;;) {
    const rows = (await db.prepare(sql).bind(after, page).all<Row>()).results ?? [];
    out.push(...rows);
    if (rows.length < page) return out;
    after = Number(rows[rows.length - 1].rid);
  }
}

/** Build the snapshot from D1 (read-only). */
export async function buildFacts(db: D1Database): Promise<FactsWire> {
  const samples = await pagedRows(
    db,
    () => `SELECT s.gsm_id, s.gse_id, g.organism_primary AS organism, g.assay_family AS assay, g.tissue_group, g.disease_group,
                  q.protocol AS chemistry, COALESCE(q.qc_tier, 0) AS qc_tier, q.n_cells_called AS called, q.median_umi AS umi,
                  q.median_genes AS genes, q.median_mito_fraction AS mito, q.mapping_rate AS mapping, m.year,
                  (SELECT CASE WHEN x.pubmed_ids IS NOT NULL AND x.pubmed_ids NOT IN ('', '[]', 'null') THEN 1 ELSE 0 END FROM gse x WHERE x.id = s.gse_id) AS pub
             FROM s1_sample s
             JOIN s1_study st ON st.gse_id = s.gse_id AND st.rev = s.rev
             JOIN gse_meta m ON m.gse_id = s.gse_id AND ${downloadableSql(true)}
             JOIN sample_qc q ON q.gsm_id = s.gsm_id AND q.usable = 1 AND COALESCE(q.qc_tier, 0) <= 1
             LEFT JOIN gsm g ON g.gsm_id = s.gsm_id
            WHERE ${sampleCountedSql("s.gsm_id")} AND s.gsm_id > ?1
            ORDER BY s.gsm_id LIMIT ?2`,
    "gsm_id"
  );
  // a sample can appear under two revs only if the catalog is mid-update: keep the first
  const index = new Map<string, number>();
  const keep: Row[] = [];
  for (const r of samples) {
    const g = String(r.gsm_id);
    if (index.has(g)) continue;
    index.set(g, keep.length);
    keep.push(r);
  }
  const n = keep.length;
  const vocab: FactsWire["vocab"] = { organism: [], assay: [], chemistry: [], tissue_group: [], disease_group: [] };
  const code = (field: keyof FactsWire["vocab"], v: unknown): number => {
    if (v === null || v === undefined || v === "") return -1;
    const s = String(v);
    let i = vocab[field].indexOf(s);
    if (i < 0) i = vocab[field].push(s) - 1;
    return i;
  };
  const num = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  const wire: FactsWire = {
    v: 1,
    built_at: new Date().toISOString(),
    policy: null,
    gsm: keep.map((r) => String(r.gsm_id)),
    gse: keep.map((r) => String(r.gse_id)),
    vocab,
    organism: keep.map((r) => code("organism", r.organism)),
    assay: keep.map((r) => code("assay", r.assay)),
    chemistry: keep.map((r) => code("chemistry", r.chemistry)),
    tissue_group: keep.map((r) => code("tissue_group", r.tissue_group)),
    disease_group: keep.map((r) => code("disease_group", r.disease_group)),
    qc_tier: keep.map((r) => Number(r.qc_tier) || 0),
    called: keep.map((r) => num(r.called)),
    umi: keep.map((r) => num(r.umi)),
    genes: keep.map((r) => num(r.genes)),
    mito: keep.map((r) => num(r.mito)),
    mapping: keep.map((r) => num(r.mapping)),
    age: new Array(n).fill(null),
    year: keep.map((r) => num(r.year)),
    pub: keep.map((r) => Number(r.pub) || 0),
    donor_status: new Array(n).fill(0),
    sample_kind: new Array(n).fill(0),
    tissue_type: new Array(n).fill(0),
    tumor_sample_type: new Array(n).fill(0),
    perturbation: new Array(n).fill(0),
    terms: {},
    sets: {},
    set_labels: {},
    ancestors: {},
    labels: {},
    synonyms: {},
  };

  const opt = <T,>(p: Promise<T[]>): Promise<T[]> => p.catch(() => [] as T[]);
  const [donors, perts, levels, units, contrasts, observationalRows, statedRows, alsoIn, papers] = await Promise.all([
    opt(db.prepare(`SELECT gsm_id, value_norm FROM sample_attr WHERE attr = 'donor' AND source = 'geo'`).all<Row>().then((r) => r.results ?? [])),
    opt(db.prepare(`SELECT gsm_id, perturbation_type, agent, agent_id, role, dose_value, dose_unit, duration_value, duration_unit FROM sample_perturbation`).all<Row>().then((r) => r.results ?? [])),
    opt(db.prepare(`SELECT l.gse_id, l.factor_id || '/' || l.level_id AS level_id, l.label, l.standard, l.role, f.type FROM design_level l JOIN design_factor f ON f.gse_id = l.gse_id AND f.factor_id = l.factor_id`).all<Row>().then((r) => r.results ?? [])),
    opt(pagedRowid(db, `SELECT ul.rowid AS rid, u.gsm_id, ul.gse_id, ul.factor_id, ul.factor_id || '/' || ul.level_id AS level_id FROM design_unit_level ul JOIN design_unit u ON u.gse_id = ul.gse_id AND u.unit_id = ul.unit_id WHERE u.gsm_id IS NOT NULL AND ul.rowid > ?1 ORDER BY ul.rowid LIMIT ?2`)),
    opt(db.prepare(`SELECT gse_id, contrast_id, factor_id, test, reference, grade FROM design_contrast`).all<Row>().then((r) => r.results ?? [])),
    opt(db.prepare(`SELECT gse_id FROM study_design_class WHERE design_class = 'observational'`).all<Row>().then((r) => r.results ?? [])),
    opt(db.prepare(`SELECT gsm_id, attr, value_norm, value_num, unit FROM sample_attr WHERE attr IN ('timepoint', 'genotype') AND source = 'geo'`).all<Row>().then((r) => r.results ?? [])),
    opt(db.prepare(`SELECT gse_id FROM study_also_in WHERE atlas = 'CELLxGENE'`).all<Row>().then((r) => r.results ?? [])),
    opt(db.prepare(`SELECT gse_id FROM gse_authors WHERE pmid <> ''`).all<Row>().then((r) => r.results ?? [])),
  ]);
  const observational = new Set(observationalRows.map((r) => String(r.gse_id)));
  const [terms, props, ages, policy] = await Promise.all([
    db.prepare(`SELECT gsm_id, attr, term_id FROM sample_term`).all<Row>().then((r) => r.results ?? []),
    db.prepare(`SELECT gsm_id, property, value FROM sample_property`).all<Row>(),
    db.prepare(`SELECT gsm_id, value_num, unit FROM sample_attr WHERE attr = 'age' AND source = 'geo' AND value_num IS NOT NULL`).all<Row>(),
    db.prepare(`SELECT MAX(policy_version) AS p FROM alpha_exclusions`).first<{ p: string | null }>(),
  ]);
  wire.policy = policy?.p ?? null;
  const used = new Set<string>();
  // a sample's development stages, without a broad stage stored beside an exact age (../life-stages.ts)
  const stages = new Map<string, string[]>();
  for (const r of terms) if (r.attr === "development_stage") stages.set(String(r.gsm_id), [...(stages.get(String(r.gsm_id)) ?? []), String(r.term_id)]);
  for (const [g, ids] of stages) stages.set(g, finestStages(ids));
  for (const r of terms) {
    const i = index.get(String(r.gsm_id));
    if (i === undefined) continue;
    const attr = String(r.attr);
    const t = String(r.term_id);
    if (attr === "development_stage" && !stages.get(String(r.gsm_id))!.includes(t)) continue;
    ((wire.terms[attr] ??= {})[t] ??= []).push(i);
    used.add(t);
  }
  const addSet = (field: string, value: string, i: number, label?: string) => {
    const l = ((wire.sets[field] ??= {})[value] ??= []);
    if (l[l.length - 1] !== i && !l.includes(i)) l.push(i);
    if (label && label !== value) wire.set_labels[value] ??= label;
  };
  const storedSource = new Map<number, string>();
  for (const r of props.results ?? []) {
    const i = index.get(String(r.gsm_id));
    if (i === undefined) continue;
    const v = String(r.value);
    if (r.property === "sample_source") storedSource.set(i, v);
    else if (r.property === "suspension_type") addSet("suspension_type", v, i);
    if (r.property === "donor_status") wire.donor_status[i] = (DONOR_STATUS as readonly string[]).indexOf(v) + 1;
    else if (r.property === "sample_kind") wire.sample_kind[i] = (SAMPLE_KINDS as readonly string[]).indexOf(v) + 1;
    else if (r.property === "tissue_type") wire.tissue_type[i] = (TISSUE_TYPES as readonly string[]).indexOf(v) + 1;
    else if (r.property === "tumor_sample_type") wire.tumor_sample_type[i] = (TUMOR_SAMPLE_TYPES as readonly string[]).indexOf(v) + 1;
    else if (r.property === "perturbation") {
      const b = (PERTURBATIONS as readonly string[]).indexOf(v);
      if (b >= 0) wire.perturbation[i] |= 1 << b;
    }
  }
  // sample source: the stored value, else the one the older fields give; the older fields are then computed from it (aliases)
  for (let i = 0; i < n; i++) {
    const tt = wire.tissue_type[i] ? TISSUE_TYPES[wire.tissue_type[i] - 1] : null;
    const sk = wire.sample_kind[i] ? SAMPLE_KINDS[wire.sample_kind[i] - 1] : null;
    const src = (storedSource.get(i) as SampleSource | undefined) ?? sampleSource(tt, sk);
    if (!src) continue;
    addSet("sample_source", src, i);
    wire.tissue_type[i] = (TISSUE_TYPES as readonly string[]).indexOf(SOURCE_TO_TISSUE_TYPE[src]) + 1;
    wire.sample_kind[i] = (SAMPLE_KINDS as readonly string[]).indexOf(SOURCE_TO_SAMPLE_KIND[src]) + 1;
  }
  // sampled_site_condition (HCA): the state of the site the cells came from, apart from the donor's. Tumour types say diseased, adjacent
  // normal says adjacent, a healthy donor's sample says healthy; a diseased donor with no site evidence stays unknown (the sample may be
  // healthy tissue)
  for (let i = 0; i < n; i++) {
    const tum = wire.tumor_sample_type[i] ? TUMOR_SAMPLE_TYPES[wire.tumor_sample_type[i] - 1] : null;
    const v = sampledSiteCondition(tum, wire.donor_status[i] ? DONOR_STATUS[wire.donor_status[i] - 1] : null);
    if (v) addSet("sampled_site_condition", v, i);
  }
  // assay: the EFO term of the chemistry the reads show (the GEO claim stays in vocab.assay as assay_stated)
  keep.forEach((r, i) => {
    const t = ASSAY_BY_CHEMISTRY[String(r.chemistry ?? "")];
    if (t) ((wire.terms.assay ??= {})[t] ??= []).push(i);
  });
  // suspension type the assay fixes (spatial: na), for samples no stored value covers; where the spec allows both, the stored value stands
  {
    const stored = wire.sets.suspension_type ?? {};
    const has = new Set<number>();
    for (const l of Object.values(stored)) for (const i of l) has.add(i);
    for (const [t, list] of Object.entries(wire.terms.assay ?? {})) {
      const v = suspensionByAssay(t);
      if (v) for (const i of list) if (!has.has(i)) addSet("suspension_type", v, i);
    }
  }
  for (const [t, def] of Object.entries(EFO_TERMS)) {
    wire.labels[t] = def.label;
    wire.ancestors[t] = efoAncestors(t);
  }
  for (const r of donors) {
    const i = index.get(String(r.gsm_id));
    if (i === undefined) continue;
    const v = String(r.value_norm ?? "").trim();
    if (v) addSet("donor_id", `${wire.gse[i]}/${v}`, i, `${v} (${wire.gse[i]})`);
  }
  for (const r of statedRows) {
    const i = index.get(String(r.gsm_id));
    if (i === undefined) continue;
    const v = r.attr === "genotype" ? genotypeText(String(r.value_norm ?? "")) : timeText(num(r.value_num), r.unit as string | null);
    if (v) addSet(r.attr === "genotype" ? "genotype" : "time_point", v, i);
  }
  const inCellxgene = new Set(alsoIn.map((r) => String(r.gse_id)));
  // a study whose paper PubMed knows and GEO's record does not list
  const withPaper = new Set(papers.map((r) => String(r.gse_id)));
  for (let i = 0; i < n; i++) {
    if (withPaper.has(wire.gse[i])) wire.pub[i] = 1;
    if (wire.pub[i]) addSet("publication", "published", i);
    if (inCellxgene.has(wire.gse[i])) addSet("also_in", "CELLxGENE", i);
    const size = sampleSize(wire.called[i]);
    if (size) addSet("sample_size", size, i);
  }
  // perturbations: type, agent and role per sample; status, modality and the three-value alias are computed from them
  const pertBy = new Map<number, { type: string; role: string }[]>();
  for (const r of perts) {
    const i = index.get(String(r.gsm_id));
    if (i === undefined) continue;
    const type = String(r.perturbation_type);
    const role = String(r.role);
    addSet("perturbation_type", type, i);
    addSet("perturbation_role", role, i);
    const agent = String(r.agent ?? "").trim();
    if (role === "perturbed") {
      const dose = doseText(num(r.dose_value), r.dose_unit as string | null);
      if (dose) addSet("perturbation_dose", dose, i);
      const time = timeText(num(r.duration_value), r.duration_unit as string | null);
      if (time) addSet("perturbation_duration", time, i);
    }
    if (agent && role === "perturbed") {
      const key = r.agent_id ? String(r.agent_id) : normLabel(agent);
      addSet("perturbation_agent", key, i, agent);
    }
    // a control row's agent is the text of the study's control level ("non-targeting", "PBS", "untreated"): the string the role was read from
    const cls = controlLabelSource({ perturbation_type: type, agent, role });
    if (cls) addSet("control_label_source", cls.value, i, cls.label);
    const l = pertBy.get(i) ?? [];
    l.push({ type, role });
    pertBy.set(i, l);
  }
  // status exists only where the rows (or an observational study) say so; a sample with neither has no status, which is `unknown`
  for (let i = 0; i < n; i++) {
    const rows = pertBy.get(i) ?? [];
    const status = perturbationStatus(rows, observational.has(wire.gse[i]));
    if (status) addSet("perturbation_status", status, i);
    for (const m of perturbationModalities(rows)) addSet("perturbation_modality", m, i);
  }
  for (const [i, rows] of pertBy) {
    const s = perturbationSummary(rows);
    // the rows are the record, so they replace the legacy sample_property rather than only overriding it when they
    // happen to roll up: a sample whose only perturbed row is a natural genetic variant has no three-value summary,
    // and leaving the legacy value in place read it as a control
    wire.perturbation[i] = s ? 1 << (PERTURBATIONS as readonly string[]).indexOf(s) : 0;
  }
  // curated designs: factor types, levels, and both sides of every curated contrast
  const levelInfo = new Map<string, { label: string; role: string | null; type: string }>();
  for (const r of levels) levelInfo.set(`${r.gse_id}/${r.level_id}`, { label: String(r.standard ?? r.label ?? r.level_id), role: r.role ? String(r.role) : null, type: String(r.type ?? "other") });
  const unitsByLevel = new Map<string, number[]>();
  const levelsByFactor = new Map<string, string[]>();
  for (const r of units) {
    const i = index.get(String(r.gsm_id));
    if (i === undefined) continue;
    const key = `${r.gse_id}/${r.level_id}`;
    const info = levelInfo.get(key);
    const type = info?.type ?? "other";
    addSet("design_factor", type, i);
    addSet("design_level", key, i, info?.label);
    if (info?.role === "reference" || info?.role === "test") addSet("design_role", `${type}:${info.role}`, i);
    const l = unitsByLevel.get(key) ?? [];
    l.push(i);
    unitsByLevel.set(key, l);
    const fk = `${r.gse_id}/${r.factor_id}`;
    const fl = levelsByFactor.get(fk) ?? [];
    if (!fl.includes(key)) fl.push(key);
    levelsByFactor.set(fk, fl);
  }
  for (const c of contrasts) {
    const fk = `${c.gse_id}/${c.factor_id}`;
    const lv = levelsByFactor.get(fk) ?? [];
    const named = (want: unknown) => (want === null || want === undefined || want === "" ? [] : lv.filter((k) => normLabel(levelInfo.get(k)?.label ?? "") === normLabel(String(want)) || k.endsWith(`/${String(want)}`)));
    const test = named(c.test);
    let ref = named(c.reference);
    if (!ref.length && (c.reference === null || c.reference === undefined || c.reference === "")) ref = lv.filter((k) => !test.includes(k));
    if (!test.length || !ref.length) continue;
    const id = String(c.contrast_id);
    const said = `${levelInfo.get(test[0])?.label ?? c.test} vs ${c.reference ? (levelInfo.get(ref[0])?.label ?? c.reference) : "the rest"}`;
    for (const [side, keys] of [["test", test], ["reference", ref]] as const)
      for (const k of keys) for (const i of unitsByLevel.get(k) ?? []) addSet("contrast_group", `${id}:${side}`, i, `${id} ${side} (${said}${c.grade ? `, grade ${c.grade}` : ""})`);
  }
  for (const r of ages.results ?? []) {
    const i = index.get(String(r.gsm_id));
    if (i === undefined || wire.age[i] !== null) continue;
    wire.age[i] = ageYears(num(r.value_num), r.unit === null || r.unit === undefined ? null : String(r.unit));
  }

  // the ontology slice: every term the samples use and its ancestors, with labels and synonyms
  const [closure, labels, syn] = await Promise.all([
    db.prepare(`SELECT term_id, ancestor_id FROM ontology_closure`).all<Row>(),
    db.prepare(`SELECT term_id, label FROM ontology_term`).all<Row>(),
    db.prepare(`SELECT label_norm, term_id FROM ontology_label`).all<Row>(),
  ]);
  for (const r of closure.results ?? []) {
    const t = String(r.term_id);
    // every CL term too: the cell index lists only the labeller's own levels as ancestors; the closure adds the rest of CL
    if (!used.has(t) && !t.startsWith("CL:")) continue;
    (wire.ancestors[t] ??= []).push(String(r.ancestor_id));
  }
  const known = new Set<string>(used);
  for (const a of Object.values(wire.ancestors)) for (const x of a) known.add(x);
  for (const r of labels.results ?? []) if (known.has(String(r.term_id))) wire.labels[String(r.term_id)] = String(r.label);
  for (const r of syn.results ?? []) {
    const t = String(r.term_id);
    if (!known.has(t)) continue;
    const k = normLabel(String(r.label_norm));
    const l = (wire.synonyms[k] ??= []);
    if (!l.includes(t)) l.push(t);
  }
  // tissue_general: the organ-level term of each sample's tissue terms
  for (const [t, list] of Object.entries(wire.terms.tissue ?? {})) {
    const g = tissueGeneral(t, wire.ancestors[t] ?? []);
    if (!g) continue;
    const dst = ((wire.terms.tissue_general ??= {})[g] ??= []);
    for (const i of list) if (!dst.includes(i)) dst.push(i);
  }
  return wire;
}

/** In-memory form: indices and descendant sets. */
export function hydrateFacts(w: FactsWire, bytes: number, source: SampleFacts["source"]): SampleFacts {
  const index = new Map<string, number>();
  w.gsm.forEach((g, i) => index.set(g, i));
  const termSamples = new Map<string, Map<string, Int32Array>>();
  for (const [attr, m] of Object.entries(w.terms)) termSamples.set(attr, new Map(Object.entries(m).map(([t, a]) => [t, Int32Array.from(a)])));
  const descendants = new Map<string, Set<string>>();
  const idCase = new Map<string, string>();
  const addCase = (t: string) => idCase.set(t.toLowerCase(), t);
  for (const [t, anc] of Object.entries(w.ancestors)) {
    addCase(t);
    for (const a of [t, ...anc]) {
      addCase(a);
      let s = descendants.get(a);
      if (!s) descendants.set(a, (s = new Set()));
      s.add(t);
    }
  }
  for (const m of termSamples.values()) for (const t of m.keys()) {
    addCase(t);
    if (!descendants.has(t)) descendants.set(t, new Set([t]));
  }
  for (const t of Object.keys(w.labels)) addCase(t);
  return { ...w, n: w.gsm.length, index, termSamples, descendants, idCase, bytes, source };
}

/** Six hours: the facts change with catalog loads and withdrawals, a few times a week. */
const SNAPSHOT_TTL_S = 6 * 3600;
/** Bump when buildFacts changes what the snapshot holds: the Cache API copy is keyed by it, so a deploy never reads an older layout. */
export const FACTS_LAYOUT = 7;
const SNAPSHOT_URL = "https://singlet.bio/__internal/cell-search/sample-facts";
/**
 * A metadata backfill bumps `meta_cache.facts_epoch` (any new value), and every isolate and colo moves to a fresh snapshot within
 * EPOCH_CHECK_S instead of serving its own copy for up to six hours: before this, two calls could see snapshots from either side of
 * a backfill. Bump it with:
 *   INSERT OR REPLACE INTO meta_cache (key, value, updated_at) VALUES ('facts_epoch', strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'));
 * The check is one D1 row read per isolate every five minutes.
 */
export const FACTS_EPOCH_KEY = "facts_epoch";
const EPOCH_CHECK_S = 300;
let memo: { at: number; epoch: string; facts: Promise<SampleFacts> } | null = null;
let epochMemo: { at: number; epoch: Promise<string> } | null = null;

/** Test hook. */
export function clearFactsMemo(): void {
  memo = null;
  epochMemo = null;
}

/** The current facts_epoch (cached per isolate for EPOCH_CHECK_S); edge-cached answers built on the facts put it in their cache key. */
export async function factsEpoch(db: D1Database, now = Date.now()): Promise<string> {
  if (epochMemo && now - epochMemo.at < EPOCH_CHECK_S * 1000) return epochMemo.epoch;
  // The epoch this isolate last read, captured before the memo below overwrites it. The catch must not return
  // the promise it is settling: by the time it runs, epochMemo.epoch is that promise, and returning it is a
  // chaining cycle, which rejects and is then memoized for EPOCH_CHECK_S -- so one D1 hiccup became five
  // minutes of bare 1101s on /api/cells. It must not reject either, for the same reason.
  const prev = epochMemo;
  const p = db
    .prepare(`SELECT value FROM meta_cache WHERE key = ?`)
    .bind(FACTS_EPOCH_KEY)
    .first<{ value: string }>()
    .then((r) => String(r?.value ?? "0"))
    .catch(async () => {
      if (!prev) return "0";
      try {
        return await prev.epoch;
      } catch {
        return "0";
      }
    });
  epochMemo = { at: now, epoch: p };
  return p;
}

/** The snapshot: this isolate's copy, else the colo's Cache API copy (both six hours, and both dropped when facts_epoch changes), else a fresh build from D1. */
export async function sampleFacts(db: D1Database, waitUntil?: (p: Promise<unknown>) => void, now = Date.now()): Promise<SampleFacts> {
  const epoch = await factsEpoch(db, now);
  if (memo && memo.epoch === epoch && now - memo.at < SNAPSHOT_TTL_S * 1000) return memo.facts;
  const p = (async (): Promise<SampleFacts> => {
    const hour = Math.floor(now / (SNAPSHOT_TTL_S * 1000));
    const key = new Request(`${SNAPSHOT_URL}?h=${hour}&v=${FACTS_LAYOUT}&e=${encodeURIComponent(epoch)}`);
    let cache: Cache | null = null;
    try {
      cache = (caches as unknown as { default?: Cache }).default ?? null;
    } catch {
      cache = null;
    }
    if (cache) {
      const hit = await cache.match(key).catch(() => undefined);
      if (hit) {
        const text = await hit.text();
        return hydrateFacts(JSON.parse(text) as FactsWire, text.length, "edge");
      }
    }
    const wire = await buildFacts(db);
    const text = JSON.stringify(wire);
    if (cache) {
      const put = cache.put(key, new Response(text, { headers: { "content-type": "application/json", "cache-control": `public, max-age=${SNAPSHOT_TTL_S}` } })).catch(() => undefined);
      if (waitUntil) waitUntil(put);
    }
    return hydrateFacts(wire, text.length, "d1");
  })();
  memo = { at: now, epoch, facts: p };
  p.catch(() => {
    if (memo?.facts === p) memo = null;
  });
  return p;
}
