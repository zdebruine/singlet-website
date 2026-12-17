/**
 * Ingest validation for sample annotations (docs/DEVELOPMENT-PROPOSAL.md gap G47, section 6 rule 1): attribute names the vocabulary
 * knows, values inside the closed lists, and ontology ids that are well formed, of the right ontology for the attribute and present in
 * the catalog's ontology tables.
 *
 * Rows are checked as the four annotation tables store them:
 *   sample_attr          attr (ATTRS of ./attr-extract, cell_line, and the labeller's sex_genetic / ancestry_genetic / cell_type),
 *                        value_norm for the attributes with a closed list, ontology_id
 *   sample_term          attr (SAMPLE_TERM_ATTRS), term_id
 *   sample_property      property and value (every property here has a closed list)
 *   sample_perturbation  perturbation_type, role, agent_id
 *
 * Two modes. `report` (the default) writes the rows as before and answers with the issues found, so a running campaign learns what would
 * be refused without being broken by it. `enforce` refuses the whole post (422) when any row has an issue. The Pages variable
 * ANNOTATION_VALIDATION sets the mode; a request can ask for `enforce` (?validate=enforce) but never loosen an enforcing deployment.
 *
 * The syntax and list checks are pure (validateAnnotationRows), so the curation job can run them before it writes to D1 itself.
 * The existence check reads ontology_term: one primary-key range probe per id prefix (is the ontology loaded at all?) and one
 * IN-list read per 90 ids. An id whose ontology the catalog has never loaded is counted as unchecked, not as unknown.
 */
import { ATTRS } from "./attr-extract";
import { SAMPLE_SOURCES, SUSPENSION_TYPES, PERTURBATION_TYPES, PERTURBATION_ROLES } from "./ontology-fields";
import { TISSUE_TYPES, TUMOR_SAMPLE_TYPES } from "./sample-type";
import { LABEL_ATTRS } from "./s1-labels";
import { SAMPLE_TERM_ATTRS, DONOR_STATUS, SAMPLE_KINDS, PERTURBATIONS } from "./cells/sample-facts";

export const VALIDATION_MODES = ["report", "enforce"] as const;
export type ValidationMode = (typeof VALIDATION_MODES)[number];
export const ANNOTATION_TABLES = ["sample_attr", "sample_term", "sample_property", "sample_perturbation"] as const;
export type AnnotationTable = (typeof ANNOTATION_TABLES)[number];

export const ISSUE_CODES = ["unknown_attr", "not_in_list", "malformed_id", "wrong_ontology", "unknown_id"] as const;
export type IssueCode = (typeof ISSUE_CODES)[number];

export interface ValidationIssue {
  /** Index of the row in the posted array. */
  row: number;
  field: string;
  value: string | null;
  code: IssueCode;
  message: string;
}

export interface ValidationReport {
  mode: ValidationMode;
  table: AnnotationTable;
  rows_checked: number;
  rows_with_issues: number;
  counts: Partial<Record<IssueCode, number>>;
  /** Ids whose ontology has no term at all in ontology_term, so existence could not be checked. */
  unchecked_ids: number;
  /** The first MAX_LISTED issues. */
  issues: ValidationIssue[];
  issues_listed: number;
}

const MAX_LISTED = 100;

/** sample_attr attribute names: the GEO rules' own, the Cellosaurus line, and the labeller's pipeline facts. */
export const SAMPLE_ATTR_NAMES: readonly string[] = [...ATTRS, "cell_line", ...LABEL_ATTRS];

/** value_norm closed lists of sample_attr (attributes not listed keep verbatim text). */
export const ATTR_VALUES: Record<string, readonly string[]> = {
  sex: ["male", "female", "mixed"],
  sex_genetic: ["female", "male"],
  treatment_status: ["untreated", "vehicle", "treated"],
  disease_state: ["case", "control"],
  life_stage: ["embryonic", "fetal", "neonatal", "pediatric", "adult", "aged"],
};

/** sample_property: every property has a closed list. */
export const PROPERTY_VALUES: Record<string, readonly string[]> = {
  tissue_type: TISSUE_TYPES,
  tumor_sample_type: TUMOR_SAMPLE_TYPES,
  sample_kind: SAMPLE_KINDS,
  donor_status: DONOR_STATUS,
  perturbation: PERTURBATIONS,
  sample_source: SAMPLE_SOURCES,
  suspension_type: SUSPENSION_TYPES,
};

/** Id syntax per ontology prefix. */
const ID_SYNTAX: Record<string, RegExp> = {
  UBERON: /^UBERON:\d{7}$/,
  CL: /^CL:\d{7}$/,
  MONDO: /^MONDO:\d{7}$/,
  PATO: /^PATO:\d{7}$/,
  HsapDv: /^HsapDv:\d{7}$/,
  MmusDv: /^MmusDv:\d{7}$/,
  HANCESTRO: /^HANCESTRO:\d{4,7}$/,
  CVCL: /^CVCL_[A-Z0-9]{4}$/,
  EFO: /^EFO:\d{7}$/,
  CHEBI: /^CHEBI:\d{1,7}$/,
  PR: /^PR:(\d{9}|[A-Z0-9]{6,10}(-\d+)?)$/,
  NCBITaxon: /^NCBITaxon:\d{1,8}$/,
  ENS: /^ENS[A-Z]{0,6}G\d{11}$/,
};

/** The prefix of an id ("UBERON" for UBERON:0002048, "CVCL" for CVCL_0004, "ENS" for an Ensembl gene), or null when it is no id. */
export function idPrefix(id: string): string | null {
  if (/^ENS[A-Z]{0,6}G\d/.test(id)) return "ENS";
  const m = id.match(/^([A-Za-z][A-Za-z0-9]*)[:_]/);
  return m ? m[1] : null;
}

/** The ontologies an attribute's id may come from; `ids` narrows to exact terms (PATO for sex is two terms). */
interface IdRule {
  prefixes: readonly string[];
  ids?: readonly string[];
}
const TERM_RULES: Record<string, IdRule> = {
  tissue: { prefixes: ["UBERON"] },
  disease: { prefixes: ["MONDO", "PATO"] },
  development_stage: { prefixes: ["HsapDv", "MmusDv", "UBERON"] },
  sex: { prefixes: ["PATO"], ids: ["PATO:0000383", "PATO:0000384"] },
  ancestry: { prefixes: ["HANCESTRO"] },
  cell_type: { prefixes: ["CL"] },
  cell_line: { prefixes: ["CVCL"] },
};
/** PATO is a disease id only for "normal" (CELLxGENE). */
const PATO_NORMAL = "PATO:0000461";

/** sample_attr.ontology_id: the term attribute each attr maps to (annotate_meta TERM_ATTR), plus the pipeline and treatment attrs. */
const ATTR_ID_RULES: Record<string, IdRule> = {
  tissue: TERM_RULES.tissue,
  disease: TERM_RULES.disease,
  age: TERM_RULES.development_stage,
  life_stage: TERM_RULES.development_stage,
  cell_type_sorted: TERM_RULES.cell_type,
  cell_type: { prefixes: ["CL", "CVCL"] },
  sex: TERM_RULES.sex,
  sex_genetic: TERM_RULES.sex,
  ancestry: TERM_RULES.ancestry,
  ancestry_genetic: TERM_RULES.ancestry,
  cell_line: TERM_RULES.cell_line,
  treatment: { prefixes: ["CHEBI", "PR", "NCBITaxon", "EFO"] },
};
const AGENT_RULE: IdRule = { prefixes: ["CHEBI", "PR", "NCBITaxon", "ENS", "EFO"] };

const str = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));

/** One id against its rule: null when it passes. */
function checkId(id: string, rule: IdRule | undefined, field: string, attr: string): Omit<ValidationIssue, "row"> | null {
  const prefix = idPrefix(id);
  const syntax = prefix ? ID_SYNTAX[prefix] : undefined;
  if (!prefix || (syntax && !syntax.test(id)) || (!syntax && !/^[A-Za-z][A-Za-z0-9]*[:_][A-Za-z0-9.-]+$/.test(id))) {
    return { field, value: id, code: "malformed_id", message: `${field} '${id}' is not a well-formed ontology id` };
  }
  if (rule && !rule.prefixes.includes(prefix)) {
    return { field, value: id, code: "wrong_ontology", message: `${field} '${id}' is not from ${rule.prefixes.join(" / ")}, the ontologies for ${attr}` };
  }
  if (rule?.ids && !rule.ids.includes(id)) {
    return { field, value: id, code: "not_in_list", message: `${field} '${id}' is not one of ${rule.ids.join(", ")} for ${attr}` };
  }
  if (attr === "disease" && prefix === "PATO" && id !== PATO_NORMAL) {
    return { field, value: id, code: "not_in_list", message: `${field} '${id}': the only PATO disease term is ${PATO_NORMAL} (normal)` };
  }
  return null;
}

/** The ontology ids a row carries, with the field each came from (for the existence check). */
export interface IdRef {
  row: number;
  field: string;
  id: string;
}

/**
 * Pure checks: attribute names, closed lists, id syntax and ontology. Returns the issues and the well-formed ids, which
 * checkIdsExist then looks up. Rows must already be objects; column types are the ingest route's business.
 */
export function validateAnnotationRows(table: AnnotationTable, rows: readonly Record<string, unknown>[]): { issues: ValidationIssue[]; ids: IdRef[] } {
  const issues: ValidationIssue[] = [];
  const ids: IdRef[] = [];
  const add = (row: number, i: Omit<ValidationIssue, "row"> | null) => {
    if (i) issues.push({ row, ...i });
    return !i;
  };
  const id = (row: number, field: string, value: unknown, rule: IdRule | undefined, attr: string) => {
    const v = str(value);
    if (v === null) return;
    if (add(row, checkId(v, rule, field, attr))) ids.push({ row, field, id: v });
  };
  rows.forEach((r, i) => {
    if (table === "sample_attr") {
      const attr = str(r.attr) ?? "";
      if (!SAMPLE_ATTR_NAMES.includes(attr)) {
        add(i, { field: "attr", value: attr, code: "unknown_attr", message: `attr '${attr}' is not in the vocabulary (${SAMPLE_ATTR_NAMES.join(", ")})` });
        return;
      }
      const list = ATTR_VALUES[attr];
      const v = str(r.value_norm);
      if (list && v !== null && !list.includes(v)) add(i, { field: "value_norm", value: v, code: "not_in_list", message: `value_norm '${v}' for ${attr} must be one of ${list.join(", ")}` });
      id(i, "ontology_id", r.ontology_id, ATTR_ID_RULES[attr], attr);
    } else if (table === "sample_term") {
      const attr = str(r.attr) ?? "";
      if (!(SAMPLE_TERM_ATTRS as readonly string[]).includes(attr)) {
        add(i, { field: "attr", value: attr, code: "unknown_attr", message: `attr '${attr}' is not a sample_term attribute (${SAMPLE_TERM_ATTRS.join(", ")})` });
        return;
      }
      const t = str(r.term_id);
      if (t === null) add(i, { field: "term_id", value: null, code: "malformed_id", message: "term_id is required" });
      else id(i, "term_id", t, TERM_RULES[attr], attr);
    } else if (table === "sample_property") {
      const p = str(r.property) ?? "";
      const list = PROPERTY_VALUES[p];
      if (!list) {
        add(i, { field: "property", value: p, code: "unknown_attr", message: `property '${p}' is not in the vocabulary (${Object.keys(PROPERTY_VALUES).join(", ")})` });
        return;
      }
      const v = str(r.value);
      if (v === null || !list.includes(v)) add(i, { field: "value", value: v, code: "not_in_list", message: `value '${v ?? ""}' for ${p} must be one of ${list.join(", ")}` });
    } else {
      const type = str(r.perturbation_type) ?? "";
      if (!(type in PERTURBATION_TYPES)) add(i, { field: "perturbation_type", value: type, code: "not_in_list", message: `perturbation_type '${type}' must be one of ${Object.keys(PERTURBATION_TYPES).join(", ")}` });
      const role = str(r.role) ?? "";
      if (!(PERTURBATION_ROLES as readonly string[]).includes(role)) add(i, { field: "role", value: role, code: "not_in_list", message: `role '${role}' must be one of ${PERTURBATION_ROLES.join(", ")}` });
      id(i, "agent_id", r.agent_id, AGENT_RULE, "agent");
    }
  });
  return { issues, ids };
}

/** The range of primary keys an id prefix spans in ontology_term ("UBERON:" up to "UBERON;"). */
function prefixRange(id: string, prefix: string): [string, string] {
  const sep = id.charAt(prefix.length);
  return [prefix + sep, prefix + String.fromCharCode(sep.charCodeAt(0) + 1)];
}

/**
 * Ids not in ontology_term. Reads only: one probe per prefix (is any term of that ontology loaded?) and one IN-list per 90 ids.
 * Ids of an ontology with no loaded term are returned as unchecked rather than unknown.
 */
export async function checkIdsExist(db: D1Database, refs: readonly IdRef[]): Promise<{ unknown: IdRef[]; unchecked: IdRef[] }> {
  if (!refs.length) return { unknown: [], unchecked: [] };
  const byPrefix = new Map<string, string>();
  for (const r of refs) {
    const p = idPrefix(r.id);
    if (p && !byPrefix.has(p)) byPrefix.set(p, r.id);
  }
  const loaded = new Set<string>();
  for (const [p, sample] of byPrefix) {
    const [lo, hi] = prefixRange(sample, p);
    const hit = await db.prepare(`SELECT 1 AS x FROM ontology_term WHERE term_id >= ? AND term_id < ? LIMIT 1`).bind(lo, hi).first<{ x: number }>();
    if (hit) loaded.add(p);
  }
  const want = [...new Set(refs.filter((r) => loaded.has(idPrefix(r.id) ?? "")).map((r) => r.id))];
  const found = new Set<string>();
  for (let i = 0; i < want.length; i += 90) {
    const chunk = want.slice(i, i + 90);
    const rs = await db.prepare(`SELECT term_id FROM ontology_term WHERE term_id IN (${chunk.map(() => "?").join(", ")})`).bind(...chunk).all<{ term_id: string }>();
    for (const r of rs.results ?? []) found.add(r.term_id);
  }
  const unknown: IdRef[] = [];
  const unchecked: IdRef[] = [];
  for (const r of refs) {
    if (!loaded.has(idPrefix(r.id) ?? "")) unchecked.push(r);
    else if (!found.has(r.id)) unknown.push(r);
  }
  return { unknown, unchecked };
}

/** The mode for one request: the deployment's (ANNOTATION_VALIDATION, default report), tightened to enforce when the request asks. */
export function validationMode(envValue: string | undefined, requested: string | null): ValidationMode {
  const base: ValidationMode = (envValue ?? "").trim().toLowerCase() === "enforce" ? "enforce" : "report";
  return base === "enforce" || (requested ?? "").trim().toLowerCase() === "enforce" ? "enforce" : "report";
}

/** Every check, with the existence lookup when a database is given. */
export async function validateAnnotations(
  table: AnnotationTable,
  rows: readonly Record<string, unknown>[],
  mode: ValidationMode,
  db?: D1Database
): Promise<ValidationReport> {
  const { issues, ids } = validateAnnotationRows(table, rows);
  let unchecked = 0;
  if (db) {
    const ex = await checkIdsExist(db, ids);
    unchecked = ex.unchecked.length;
    for (const r of ex.unknown) issues.push({ row: r.row, field: r.field, value: r.id, code: "unknown_id", message: `${r.field} '${r.id}' is not in the catalog's ontology tables` });
  } else unchecked = ids.length;
  issues.sort((a, b) => a.row - b.row);
  const counts: Partial<Record<IssueCode, number>> = {};
  for (const i of issues) counts[i.code] = (counts[i.code] ?? 0) + 1;
  return {
    mode,
    table,
    rows_checked: rows.length,
    rows_with_issues: new Set(issues.map((i) => i.row)).size,
    counts,
    unchecked_ids: unchecked,
    issues: issues.slice(0, MAX_LISTED),
    issues_listed: Math.min(MAX_LISTED, issues.length),
  };
}
