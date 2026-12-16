/**
 * Natural contrasts from any two filters (singlet-agents docs/ONTOLOGY_PROPOSAL.md; the owner's request of 2026-12-16).
 *
 * A contrast is two groups of cells, each a cell-search filter over any field of ./fields.ts (curated design levels and contrast sides
 * included). The answer says, study by study, where both groups occur (a within-study contrast: same lab, same protocol) and where only
 * one does (a between-study contrast), suggests the control group when only one group is given, offers the curated contrasts the
 * studies already hold, and lists what else differs between the groups. The website's comparison panel, the MCP tool build_contrast
 * and the Python and R clients all call this one function (GET or POST /api/cells/contrast).
 *
 * Pure over the in-memory cell index and sample facts: no D1 per call.
 */
import type { CellIndex } from "./atlas-index";
import { leavesOf, parseWhere, QueryError, runCellQuery, type CellSearchResult, type Expr, type Leaf } from "./query";
import type { SampleFacts } from "./sample-facts";

export type ContrastScope = "any" | "within" | "between";

export interface ContrastRequest {
  a: Expr | null;
  b: Expr | null;
  /** within: keep only studies that hold both groups; between: report studies holding only one group; any: both */
  scope: ContrastScope;
  include_low_qc: boolean;
  names?: [string, string];
  /** studies listed */
  limit: number;
}

export interface SideCount {
  cells: number;
  samples: number;
}

export interface StudyRow {
  gse_id: string;
  a: SideCount;
  b: SideCount;
}

export interface Difference {
  field: string;
  /** total-variation distance between the groups' cell shares (0 same, 1 disjoint) */
  distance: number;
  a: { value: string; label: string; share: number }[];
  b: { value: string; label: string; share: number }[];
  /** a value well represented in both groups: keep only it to even the field out */
  common?: { value: string; label: string };
}

export interface CuratedOffer {
  contrast_id: string;
  gse_id: string;
  label: string;
  test: SideCount;
  reference: SideCount;
  where: { a: Expr; b: Expr };
}

export interface ContrastResult {
  groups: { name: string; where: Expr | null; cells: number; samples: number; studies: number }[];
  /** how the groups can be compared: within (every study holding a group holds both), between (no study holds both) or mixed */
  design: "within" | "between" | "mixed" | "empty";
  within_study: { studies: number; a: SideCount; b: SideCount; rows: StudyRow[]; where: { a: Expr | null; b: Expr | null } | null };
  between_study: { a_only_studies: number; b_only_studies: number; a: SideCount; b: SideCount; rows: StudyRow[] };
  overlap: { samples: number; note?: string };
  suggested_control: { where: Expr; why: string } | null;
  matched_control: { where: Expr; why: string } | null;
  curated: CuratedOffer[];
  differences: Difference[];
  notes: string[];
}

const CONTROL_ROLES_GENETIC = ["non-targeting guide control", "wild-type control"];
const CONTROL_ROLES_TREATMENT = ["vehicle control", "untreated control", "mock control"];
const HEALTHY = "PATO:0000461";
/** Fields compared between groups when the groups are not told apart by them. */
const CHECKED = ["tissue_general", "assay", "sex", "sample_source", "suspension_type", "organism", "donor_status", "perturbation", "development_stage", "ancestry"];
/** Fields that describe the same thing at different grain. */
const FAMILIES = [
  ["tissue", "tissue_general", "tissue_group"],
  ["disease", "disease_group", "donor_status", "tumor_sample_type"],
  ["sample_source", "tissue_type", "sample_kind", "cell_line"],
  ["assay", "assay_stated", "chemistry", "suspension_type"],
  ["sex", "donor_sex"],
  ["ancestry", "donor_ancestry"],
  ["perturbation", "perturbation_type", "perturbation_agent", "perturbation_role", "design_level", "design_role", "contrast_group", "design_factor"],
  ["age_years", "development_stage"],
];
const MIN_RECORDED = 0.5;
const MAX_DIFFERENCE = 0.25;
const PRESENT = 0.1;

const isLeaf = (e: Expr): e is Leaf => typeof (e as Leaf).field === "string";
/** The AND-ed leaves at the top of a filter, or null when the filter is not a plain AND of leaves. */
function topLeaves(e: Expr | null): Leaf[] | null {
  if (!e) return [];
  if (isLeaf(e)) return [e];
  if ("and" in e && e.and.every(isLeaf)) return e.and as Leaf[];
  return null;
}
const andOf = (leaves: Leaf[]): Expr => (leaves.length === 1 ? leaves[0] : { and: leaves });
const withStudies = (e: Expr | null, ids: string[]): Expr => {
  const s: Leaf = { field: "study", any: ids };
  return e ? { and: [e, s] } : s;
};

/**
 * The control group for a group given alone: the same filter with what makes it a case turned into its control. Curated contrast sides
 * and design levels first (the authors' own reference), then disease (to healthy donors), perturbation (to control rows) and tumour
 * (to adjacent normal). Null when the filter names nothing that has a control.
 */
export function suggestControl(a: Expr | null, facts: SampleFacts): { where: Expr; why: string } | null {
  const leaves = topLeaves(a);
  if (!leaves || !leaves.length) return null;
  const rest = (drop: (l: Leaf) => boolean) => leaves.filter((l) => !drop(l));
  for (const l of leaves) {
    if (l.field === "contrast_group" && l.any?.length) {
      const ref = l.any.filter((v) => v.endsWith(":test")).map((v) => v.replace(/:test$/, ":reference"));
      if (ref.length) return { where: andOf([...rest((x) => x === l), { field: "contrast_group", any: ref }]), why: "the reference side of the same curated contrast" };
    }
    if (l.field === "design_level" && l.any?.length) {
      const keys = Object.keys(facts.sets?.design_level ?? {});
      const refs = new Set<string>();
      for (const v of l.any) {
        const m = /^(GSE\d+)\/([^/]+)\//.exec(v);
        if (!m) continue;
        const sameFactor = keys.filter((k) => k.startsWith(`${m[1]}/${m[2]}/`) && k !== v);
        const role = facts.sets?.design_role ?? {};
        const isRef = (k: string) => Object.entries(role).some(([r, list]) => r.endsWith(":reference") && (facts.sets?.design_level?.[k] ?? []).some((i) => list.includes(i)));
        const picked = sameFactor.filter(isRef);
        (picked.length ? picked : sameFactor).forEach((k) => refs.add(k));
      }
      if (refs.size) return { where: andOf([...rest((x) => x === l), { field: "design_level", any: [...refs].sort() }]), why: "the reference level of the same factor in the curated design" };
    }
  }
  const disease = leaves.find((l) => (l.field === "disease" || l.field === "disease_group") && l.any?.length && !l.any.includes(HEALTHY));
  const diseased = leaves.find((l) => l.field === "donor_status" && l.any?.length === 1 && l.any[0] === "diseased");
  if (disease || diseased) {
    return { where: andOf([...rest((x) => x === disease || x === diseased || x.field === "donor_status"), { field: "donor_status", any: ["healthy"] }]), why: "healthy donors with everything else the same" };
  }
  const pert = leaves.filter((l) => ["perturbation_agent", "perturbation_type", "perturbation", "perturbation_role"].includes(l.field) && l.any?.length);
  if (pert.length && !pert.some((l) => l.field === "perturbation_role" && l.any!.every((v) => v !== "perturbed")) && !pert.some((l) => l.field === "perturbation" && l.any!.includes("control"))) {
    const genetic = pert.some((l) => l.field === "perturbation" && l.any!.includes("genetic")) || pert.some((l) => l.field === "perturbation_type" && l.any!.some((v) => /crispr|rna|overexpression|knock|base editing|genetic/i.test(v)));
    const roles = genetic ? CONTROL_ROLES_GENETIC : CONTROL_ROLES_TREATMENT;
    const keepType = pert.filter((l) => l.field === "perturbation_type");
    return {
      where: andOf([...rest((x) => pert.includes(x)), ...keepType, { field: "perturbation_role", any: roles }]),
      why: genetic ? "non-targeting guide and wild-type controls" : "vehicle, untreated and mock controls",
    };
  }
  const tumour = leaves.find((l) => l.field === "tumor_sample_type" && l.any?.some((v) => v !== "adjacent normal"));
  if (tumour) return { where: andOf([...rest((x) => x === tumour), { field: "tumor_sample_type", any: ["adjacent normal"] }]), why: "adjacent normal tissue" };
  return null;
}

/** Fields the two filters are told apart by (with their families): the comparison itself. */
function contrastFields(a: Expr | null, b: Expr | null): Set<string> {
  const sig = (e: Expr | null) => {
    const m = new Map<string, string>();
    for (const l of leavesOf(e)) m.set(l.field, JSON.stringify([l.any ?? null, l.min ?? null, l.max ?? null, l.is ?? null]));
    return m;
  };
  const sa = sig(a);
  const sb = sig(b);
  const out = new Set<string>();
  for (const k of new Set([...sa.keys(), ...sb.keys()])) if (sa.get(k) !== sb.get(k)) out.add(k);
  for (const f of FAMILIES) if (f.some((x) => out.has(x))) f.forEach((x) => out.add(x));
  if (out.has("study") || out.has("sample")) out.add("study");
  return out;
}

function shares(r: CellSearchResult, field: string): { recorded: number; parts: { value: string; label: string; share: number }[] } {
  const known = (r.facets[field] ?? []).filter((v) => v.cells > 0 && v.value !== "unknown" && v.value !== "ambiguous");
  const total = known.reduce((s, v) => s + v.cells, 0);
  return {
    recorded: total / Math.max(r.totals.cells, 1),
    parts: known.map((v) => ({ value: v.value, label: v.label ?? v.value, share: total ? v.cells / total : 0 })),
  };
}

export function differences(ra: CellSearchResult, rb: CellSearchResult, told: Set<string>): Difference[] {
  const out: Difference[] = [];
  for (const field of CHECKED) {
    if (told.has(field)) continue;
    const sa = shares(ra, field);
    const sb = shares(rb, field);
    if (sa.recorded < MIN_RECORDED || sb.recorded < MIN_RECORDED || !sa.parts.length || !sb.parts.length) continue;
    const ma = new Map(sa.parts.map((p) => [p.value, p.share]));
    const mb = new Map(sb.parts.map((p) => [p.value, p.share]));
    let d = 0;
    for (const v of new Set([...ma.keys(), ...mb.keys()])) d += Math.abs((ma.get(v) ?? 0) - (mb.get(v) ?? 0));
    d /= 2;
    if (d < MAX_DIFFERENCE) continue;
    const label = new Map([...sa.parts, ...sb.parts].map((p) => [p.value, p.label]));
    const common = [...ma.keys()].filter((v) => (ma.get(v) ?? 0) >= PRESENT && (mb.get(v) ?? 0) >= PRESENT).sort((x, y) => Math.min(mb.get(y)!, ma.get(y)!) - Math.min(mb.get(x)!, ma.get(x)!))[0];
    const round = (x: number) => Math.round(x * 1000) / 1000;
    const top = (p: { value: string; label: string; share: number }[]) => [...p].sort((x, y) => y.share - x.share).slice(0, 3).map((x) => ({ ...x, share: round(x.share) }));
    out.push({ field, distance: round(d), a: top(sa.parts), b: top(sb.parts), ...(common ? { common: { value: common, label: label.get(common) ?? common } } : {}) });
  }
  return out.sort((x, y) => y.distance - x.distance);
}

/** The curated contrasts whose two sides both have cells among the studies at hand, most cells on the smaller side first. */
export function curatedOffers(facts: SampleFacts, perA: Float64Array, perB: Float64Array | null, studies: Set<string>, limit = 20): CuratedOffer[] {
  const sides = facts.sets?.contrast_group ?? {};
  const byId = new Map<string, { test?: number[]; reference?: number[] }>();
  for (const [k, list] of Object.entries(sides)) {
    const m = /^(.*):(test|reference)$/.exec(k);
    if (!m || !list.length || !studies.has(facts.gse[list[0]])) continue;
    const e = byId.get(m[1]) ?? {};
    e[m[2] as "test" | "reference"] = list;
    byId.set(m[1], e);
  }
  const count = (list: number[], per: Float64Array | null): SideCount => {
    let cells = 0;
    let samples = 0;
    for (const i of list) {
      const c = per ? per[i] : 0;
      if (c) { cells += c; samples++; }
    }
    return { cells, samples };
  };
  const out: CuratedOffer[] = [];
  for (const [id, s] of byId) {
    if (!s.test || !s.reference) continue;
    // cells of each side among the cells either group asked for (cell type, sex and the other filters carry over)
    const t = count(s.test, perA);
    const tb = perB ? count(s.test, perB) : { cells: 0, samples: 0 };
    const r = count(s.reference, perA);
    const rb = perB ? count(s.reference, perB) : { cells: 0, samples: 0 };
    const test = { cells: t.cells + tb.cells, samples: Math.max(t.samples, tb.samples) };
    const reference = { cells: r.cells + rb.cells, samples: Math.max(r.samples, rb.samples) };
    if (!test.cells || !reference.cells) continue;
    const label = (facts.set_labels?.[`${id}:test`] ?? id).replace(/^\S+ test \(/, "").replace(/\)$/, "");
    out.push({
      contrast_id: id,
      gse_id: facts.gse[s.test[0]],
      label,
      test,
      reference,
      where: { a: { field: "contrast_group", any: [`${id}:test`] }, b: { field: "contrast_group", any: [`${id}:reference`] } },
    });
  }
  return out.sort((x, y) => Math.min(y.test.cells, y.reference.cells) - Math.min(x.test.cells, x.reference.cells)).slice(0, limit);
}

/** The groups' most common recorded values on fields a matched control should share, as filters. */
function matchedOn(ra: CellSearchResult, told: Set<string>): Leaf[] {
  const out: Leaf[] = [];
  for (const field of ["tissue_general", "sample_source", "assay"]) {
    if (told.has(field)) continue;
    const s = shares(ra, field);
    if (s.recorded < MIN_RECORDED) continue;
    const top = [...s.parts].sort((x, y) => y.share - x.share)[0];
    if (top && top.share >= 0.6) out.push({ field, any: [top.value] });
  }
  return out;
}

export function buildContrast(req: ContrastRequest, idx: CellIndex, facts: SampleFacts): ContrastResult {
  const notes: string[] = [];
  const run = (where: Expr | null) => runCellQuery({ where, include_low_qc: req.include_low_qc, limit: 1, offset: 0 }, idx, facts);
  if (!req.a) throw new QueryError("Give group `a` as a filter (any field of list_cell_fields).");
  const ra = run(req.a);
  let suggested: ContrastResult["suggested_control"] = null;
  let bWhere = req.b;
  if (!bWhere) {
    suggested = suggestControl(req.a, facts);
    if (!suggested) throw new QueryError("Group `b` is missing and group `a` names nothing with a natural control (a disease, a perturbation, a tumour, a curated contrast side or design level). Give `b` as a filter.");
    bWhere = suggested.where;
    notes.push(`Group b was suggested: ${suggested.why}.`);
  }
  const rb = run(bWhere);
  const perA = ra.perSample;
  const perB = rb.perSample;

  const studies = new Map<string, StudyRow>();
  let overlap = 0;
  for (let i = 0; i < facts.n; i++) {
    const ca = perA[i];
    const cb = perB[i];
    if (!ca && !cb) continue;
    if (ca && cb) overlap++;
    const g = facts.gse[i];
    const row = studies.get(g) ?? { gse_id: g, a: { cells: 0, samples: 0 }, b: { cells: 0, samples: 0 } };
    if (ca) { row.a.cells += ca; row.a.samples++; }
    if (cb) { row.b.cells += cb; row.b.samples++; }
    studies.set(g, row);
  }
  const both = [...studies.values()].filter((r) => r.a.cells && r.b.cells).sort((x, y) => Math.min(y.a.cells, y.b.cells) - Math.min(x.a.cells, x.b.cells));
  const aOnly = [...studies.values()].filter((r) => r.a.cells && !r.b.cells).sort((x, y) => y.a.cells - x.a.cells);
  const bOnly = [...studies.values()].filter((r) => !r.a.cells && r.b.cells).sort((x, y) => y.b.cells - x.b.cells);
  const sum = (rows: StudyRow[], side: "a" | "b"): SideCount => rows.reduce((s, r) => ({ cells: s.cells + r[side].cells, samples: s.samples + r[side].samples }), { cells: 0, samples: 0 });
  const design: ContrastResult["design"] = !studies.size || !ra.totals.cells || !rb.totals.cells ? "empty" : !both.length ? "between" : !aOnly.length && !bOnly.length ? "within" : "mixed";
  const ids = both.map((r) => r.gse_id);
  const withinWhere = both.length && both.length <= 100 ? { a: withStudies(req.a, ids), b: withStudies(bWhere, ids) } : both.length ? { a: req.a, b: bWhere } : null;
  if (both.length > 100) notes.push(`${both.length} studies hold both groups; the within-study filters are the groups as given, compared study by study.`);

  const told = contrastFields(req.a, bWhere);
  let matched: ContrastResult["matched_control"] = null;
  if (design === "between" || design === "mixed") {
    const m = matchedOn(ra, told);
    const have = new Set(leavesOf(bWhere).map((l) => l.field));
    const add = m.filter((l) => !have.has(l.field));
    if (add.length) {
      const b2 = bWhere ? { and: [bWhere, ...add] } : andOf(add);
      matched = { where: b2, why: `group b limited to the ${add.map((l) => l.field.replace(/_/g, " ")).join(", ")} most of group a has` };
    }
  }
  const scoped = (rows: StudyRow[]) => rows.slice(0, req.limit);
  const names = req.names ?? ["A", "B"];
  const sideOf = (r: CellSearchResult, name: string, where: Expr | null) => ({ name, where, cells: r.totals.cells, samples: r.totals.samples, studies: r.totals.studies });
  if (overlap) notes.push(`${overlap} samples have cells in both groups; their cells are counted on each side the filters place them.`);
  if (req.scope === "within" && !both.length) notes.push("No study holds both groups, so there is no within-study contrast. A between-study contrast confounds the groups with the studies; correct for study.");
  const curatedStudies = new Set((both.length ? both : [...aOnly, ...bOnly]).map((r) => r.gse_id));
  return {
    groups: [sideOf(ra, names[0], req.a), sideOf(rb, names[1], bWhere)],
    design,
    within_study: { studies: both.length, a: sum(both, "a"), b: sum(both, "b"), rows: scoped(both), where: withinWhere },
    between_study: req.scope === "within" ? { a_only_studies: aOnly.length, b_only_studies: bOnly.length, a: sum(aOnly, "a"), b: sum(bOnly, "b"), rows: [] } : { a_only_studies: aOnly.length, b_only_studies: bOnly.length, a: sum(aOnly, "a"), b: sum(bOnly, "b"), rows: scoped([...aOnly, ...bOnly]) },
    overlap: { samples: overlap },
    suggested_control: suggested,
    matched_control: matched,
    curated: curatedOffers(facts, perA, perB, curatedStudies),
    differences: differences(ra, rb, told),
    notes,
  };
}

/** The request, from query parameters or a JSON body (GET and POST /api/cells/contrast, the MCP tool). */
export function parseContrastRequest(url: URL, body: Record<string, unknown> | null): ContrastRequest {
  const get = (k: string): unknown => (body && k in body ? body[k] : url.searchParams.get(k) ?? undefined);
  const a = parseWhere(get("a") ?? get("where_a") ?? null);
  const b = parseWhere(get("b") ?? get("where_b") ?? null);
  const scope = String(get("scope") ?? "any").toLowerCase();
  if (!["any", "within", "between"].includes(scope)) throw new QueryError("scope is any, within or between.");
  const rawNames = get("names");
  const names = (Array.isArray(rawNames) ? rawNames.map(String) : typeof rawNames === "string" ? rawNames.split(",") : []).map((s) => s.trim()).filter(Boolean);
  const limit = Math.max(1, Math.min(500, Number(get("limit") ?? 50) || 50));
  const low = get("include_low_qc");
  return { a, b, scope: scope as ContrastScope, include_low_qc: low === true || low === "1" || low === "true", names: names.length === 2 ? [names[0], names[1]] : undefined, limit };
}

