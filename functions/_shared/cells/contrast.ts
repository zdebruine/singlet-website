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
import { canonicalWhere, joinOf, leavesOf, parseWhere, QueryError, runCellQuery, type CellSearchResult, type Expr, type Leaf } from "./query";
import { fieldDef } from "./fields";
import { normLabel, type SampleFacts } from "./sample-facts";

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
  /** what to even out between the groups: sex, age_band, donor (study is held by the within-study filters) */
  balance?: string[];
  /** a plain-English question, read into a and b by the cell reader (./contrast-question.ts) when a is not given */
  question?: string;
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

export interface RankedControl extends ControlCandidate {
  rank: number;
  /** what the control's own filter says its cells are (healthy donors, untreated or vehicle cells, a declared reference arm, adjacent
   * normal tissue); null when it says none, and then it is listed for reference but never suggested */
  states: string | null;
  /**
   * How well the control matches group a, each 0 (nothing in common) to 1 (the same): the share of the control's cells in studies that
   * hold group a (study stands in for batch: no batch is recorded across studies), then tissue, assay, age (development stage) and sex as
   * 1 minus the distance between the groups' cell shares. Null where either group records too little of the field to say.
   */
  match: { same_study: number; tissue: number | null; assay: number | null; age: number | null; sex: number | null };
  cells: number;
  samples: number;
  /** distinct donors the authors recorded among the control's samples (samples with no donor recorded are not counted) */
  donors: number;
  studies: number;
  /** against group a: within (every study holds both), between (none does), mixed, or empty (the control has no cells) */
  design: ContrastResult["design"];
  /** studies that hold cells of both group a and this control */
  shared_studies: number;
}

export interface DonorPairing {
  /** donor pairing inside a study, from the donor the authors recorded (donor_id) */
  within_study: {
    available: boolean;
    donors: number;
    studies: number;
    /** samples of each group that belong to a paired donor */
    samples: { a: number; b: number };
    /** how many of group a's samples record a donor at all (pairing can only use those) */
    coverage: { a_samples: number; a_samples_with_donor: number };
    /** the two groups limited to the paired donors: compare each donor with itself */
    where: { a: Expr; b: Expr } | null;
    note: string;
  };
  /** the same donor in different studies: not available until a donor-identity key exists (it is a data-governance decision, not a code one) */
  cross_study: { available: false; status: "unavailable"; reason: string; requires: string };
}

const CROSS_STUDY_DONOR = {
  available: false as const,
  status: "unavailable" as const,
  reason: "A donor recorded in one study cannot be recognised in another: donor_id is the authors' label and means nothing outside its study, and no donor-identity key is published. Studies are never joined on donor, so a cross-study contrast is not donor-paired.",
  requires: "A genotype-derived donor-identity key (a hash or a same_donor_as link). Genotypes are private to the pipeline; what may cross that boundary is an open data-governance question.",
};

export interface BalanceStratum {
  value: string;
  a: { cells: number; samples: number; donors: number };
  b: { cells: number; samples: number; donors: number };
}

export interface BalancePlan {
  field: string;
  strata: BalanceStratum[];
  /** both groups limited to the strata both hold; take the same number of samples (or cells) from each stratum on each side */
  where: { a: Expr; b: Expr } | null;
  note: string;
}

export interface Verdict {
  /** whether the groups can carry a comparison across donors at all */
  supported: boolean;
  /** within-study: studies hold both groups with enough donors; between-study: only across studies (study confounds the groups) */
  level: "within-study" | "between-study" | "none";
  reasons: string[];
}

export interface ContrastResult {
  groups: { name: string; where: Expr | null; cells: number; samples: number; donors: number; studies: number }[];
  /** how the groups can be compared: within (every study holding a group holds both), between (no study holds both) or mixed */
  design: "within" | "between" | "mixed" | "empty";
  within_study: { studies: number; a: SideCount; b: SideCount; rows: StudyRow[]; where: { a: Expr | null; b: Expr | null } | null };
  between_study: { a_only_studies: number; b_only_studies: number; a: SideCount; b: SideCount; rows: StudyRow[] };
  overlap: { samples: number; note?: string };
  /** the best control by tier, when group b was not given (the first of `controls`); tier, tier_name and confounds were added to where and why */
  suggested_control: ControlCandidate | null;
  matched_control: { where: Expr; why: string } | null;
  /**
   * Every control that can be built for group a, best tier first, each with the cells it holds, where it sits against group a and what it is
   * confounded with. Given group b, these are the alternatives to it. Tier 7 is the matched control (a cross-study match), when there is one.
   */
  controls: RankedControl[];
  /** what the comparison as returned is confounded with: the study, when the groups do not share studies, plus the tier's own */
  confounds: Confound[];
  /** the same donor on both sides: possible inside a study, not across studies */
  donor_pairing: DonorPairing;
  curated: CuratedOffer[];
  differences: Difference[];
  /** with `balance`: each field's strata on each side, and filters keeping the strata both groups hold */
  balance?: BalancePlan[];
  /** whether the design can support the comparison, and why not when it cannot */
  verdict: Verdict;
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

export type ControlTier = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** The tiers of a control, best first (docs/DEVELOPMENT-PROPOSAL.md section 5.3). */
export const TIER_NAMES: Record<ControlTier, string> = {
  1: "declared reference arm",
  2: "curated design reference",
  3: "modality-matched vehicle or non-targeting guide",
  4: "same donor, other arm",
  5: "healthy donors, everything else equal",
  6: "adjacent normal",
  7: "cross-study covariate match",
};

/**
 * What a control is confounded with besides the intervention, as a field a client can sort, filter and caveat on. `study` is the one that
 * dominates when the groups come from different studies: a model names the submitting site at AUROC 0.964-0.998 (Howard et al., Nat Commun
 * 12:4423, 2021), and keeping sites out of the training folds left 20 of 56 predictable features undetectable.
 */
export interface Confound {
  id: "study" | "vehicle_exposure" | "donor_pool" | "donor_status_unreliable";
  severity: "high" | "medium" | "low";
  note: string;
}

const CONFOUNDS: Record<Confound["id"], Omit<Confound, "id">> = {
  study: { severity: "high", note: "The groups come from different studies, so group is confounded with lab, protocol and batch; a model identifies the submitting site at AUROC 0.964-0.998 (Howard et al., Nat Commun 12:4423, 2021). Correct for study." },
  vehicle_exposure: { severity: "low", note: "The control cells received the vehicle or a non-targeting construct, so the contrast is net of that exposure." },
  donor_pool: { severity: "medium", note: "The control is other donors, so donor differences (age, sex, ancestry, genotype) are mixed into the contrast." },
  donor_status_unreliable: { severity: "medium", note: "Adjacent normal depends on a sample label that most tumour samples do not record (76% carry donor status not recorded), so the control may not be what it says." },
};
const confound = (id: Confound["id"], severity?: Confound["severity"]): Confound => ({ id, ...CONFOUNDS[id], ...(severity ? { severity } : {}) });
/** The confounds a tier carries whatever the data (the study is added from where the groups actually sit). */
const TIER_CONFOUNDS: Record<ControlTier, Confound["id"][]> = { 1: [], 2: [], 3: ["vehicle_exposure"], 4: [], 5: ["donor_pool"], 6: ["donor_status_unreliable"], 7: ["study"] };

export interface ControlCandidate {
  /** 1 (the study's own reference arm) to 7 (a cross-study covariate match); lower is better */
  tier: ControlTier;
  tier_name: string;
  where: Expr;
  why: string;
  confounds: Confound[];
}

const candidate = (tier: ControlTier, where: Expr, why: string): ControlCandidate => ({ tier, tier_name: TIER_NAMES[tier], where, why, confounds: TIER_CONFOUNDS[tier].map((c) => confound(c)) });

/**
 * Every control group that can be built for a group given alone, best tier first: the same filter with what makes it a case turned into its
 * control. Curated contrast sides (tier 1) and design levels (2), the control rows of a perturbation (3), healthy donors for a disease (5) and
 * adjacent normal for a tumour (6). Tier 4 (the same donor's other samples) needs the cells of the group and is built by `donorControl`; tier 7
 * (a cross-study covariate match) needs the groups' studies and is built by buildContrast. Empty when the filter names nothing that has a control.
 */
export function suggestControls(a: Expr | null, facts: SampleFacts): ControlCandidate[] {
  const leaves = topLeaves(a);
  if (!leaves || !leaves.length) return [];
  const out: ControlCandidate[] = [];
  const rest = (drop: (l: Leaf) => boolean) => leaves.filter((l) => !drop(l));
  for (const l of leaves) {
    if (l.field === "contrast_group" && l.any?.length) {
      const ref = l.any.filter((v) => v.endsWith(":test")).map((v) => v.replace(/:test$/, ":reference"));
      if (ref.length) out.push(candidate(1, andOf([...rest((x) => x === l), { field: "contrast_group", any: ref }]), "the reference side of the same curated contrast"));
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
      if (refs.size) out.push(candidate(2, andOf([...rest((x) => x === l), { field: "design_level", any: [...refs].sort() }]), "the reference level of the same factor in the curated design"));
    }
  }
  const pert = leaves.filter((l) => ["perturbation_agent", "perturbation_type", "perturbation", "perturbation_role"].includes(l.field) && l.any?.length);
  if (pert.length && !pert.some((l) => l.field === "perturbation_role" && l.any!.every((v) => v !== "perturbed")) && !pert.some((l) => l.field === "perturbation" && l.any!.includes("control"))) {
    const genetic = pert.some((l) => l.field === "perturbation" && l.any!.includes("genetic")) || pert.some((l) => l.field === "perturbation_type" && l.any!.some((v) => /crispr|rna|overexpression|knock|base editing|genetic/i.test(v))) ||
      pert.some((l) => l.field === "perturbation_agent" && l.any!.every((v) => /^ENS[A-Z]*G\d/.test(v)));
    const roles = genetic ? CONTROL_ROLES_GENETIC : CONTROL_ROLES_TREATMENT;
    const keepType = pert.filter((l) => l.field === "perturbation_type");
    out.push(candidate(3, andOf([...rest((x) => pert.includes(x)), ...keepType, { field: "perturbation_role", any: roles }]), genetic ? "non-targeting guide and wild-type controls" : "vehicle, untreated and mock controls"));
  }
  const disease = leaves.find((l) => (l.field === "disease" || l.field === "disease_group") && l.any?.length && !l.any.includes(HEALTHY));
  const diseased = leaves.find((l) => l.field === "donor_status" && l.any?.length === 1 && l.any[0] === "diseased");
  if (disease || diseased) {
    out.push(candidate(5, andOf([...rest((x) => x === disease || x === diseased || x.field === "donor_status"), { field: "donor_status", any: ["healthy"] }]), "healthy donors with everything else the same"));
  }
  const tumour = leaves.find((l) => l.field === "tumor_sample_type" && l.any?.some((v) => v !== "adjacent normal"));
  if (tumour) out.push(candidate(6, andOf([...rest((x) => x === tumour), { field: "tumor_sample_type", any: ["adjacent normal"] }]), "adjacent normal tissue"));
  const seen = new Set<string>();
  return out
    .filter((c) => !seen.has(JSON.stringify(c.where)) && !!seen.add(JSON.stringify(c.where)))
    .sort((x, y) => x.tier - y.tier);
}

/** The best control by tier, or null: what the first version of this function returned (clients that read `suggested_control` rely on it). */
export function suggestControl(a: Expr | null, facts: SampleFacts): ControlCandidate | null {
  return suggestControls(a, facts)[0] ?? null;
}

/** Donors with a sample in `perA` and another sample in `perB` (or, with no `perB`, outside `perA`), as the facet's `GSE/donor` keys. */
export function pairedDonors(perA: Float64Array, perB: Float64Array | null, facts: SampleFacts): { donors: string[]; studies: Set<string>; a_samples: number; b_samples: number } {
  const donors: string[] = [];
  const studies = new Set<string>();
  let na = 0;
  let nb = 0;
  for (const [donor, list] of Object.entries(facts.sets?.donor_id ?? {})) {
    const inA = list.filter((i) => perA[i] > 0);
    if (!inA.length) continue;
    const other = list.filter((j) => (perB ? perB[j] > 0 : perA[j] === 0));
    if (!other.some((j) => inA.some((i) => i !== j))) continue;
    donors.push(donor);
    studies.add(facts.gse[list[0]]);
    na += inA.length;
    nb += other.length;
  }
  return { donors: donors.sort(), studies, a_samples: na, b_samples: nb };
}

/** Samples with cells in `per` that no donor id covers: each may be a donor of its own, or one already counted. */
export function samplesWithoutDonor(per: Float64Array, facts: SampleFacts): number {
  const covered = new Uint8Array(facts.n);
  for (const list of Object.values(facts.sets?.donor_id ?? {})) for (const i of list) covered[i] = 1;
  let n = 0;
  for (let i = 0; i < facts.n; i++) if (per[i] > 0 && !covered[i]) n++;
  return n;
}

/** Distinct donors (the facet's `GSE/donor` keys) with a sample that has cells in `per`. */
export function donorsIn(per: Float64Array, facts: SampleFacts): number {
  let n = 0;
  for (const list of Object.values(facts.sets?.donor_id ?? {})) if (list.some((i) => per[i] > 0)) n++;
  return n;
}

/** The most values a leaf of a filter takes (query.ts parseWhere) and the most leaves a filter has: longer lists are split over an `or`. */
const LEAF_VALUES = 100;
const FILTER_LEAVES = 40;
/** `field` is any of `values`, as one leaf or an `or` of leaves a client can send back; null when even that is too long. */
function anyOf(field: string, values: string[]): Expr | null {
  const sorted = [...new Set(values)].sort();
  if (sorted.length > LEAF_VALUES * FILTER_LEAVES) return null;
  const leaves: Leaf[] = [];
  for (let i = 0; i < sorted.length; i += LEAF_VALUES) leaves.push({ field, any: sorted.slice(i, i + LEAF_VALUES) });
  return leaves.length === 1 ? leaves[0] : { or: leaves };
}

/** Whether a filter can be sent back as it is: parseWhere takes it (at most 48 leaves of 100 values, 8 levels deep). */
export function sendable(e: Expr | null): boolean {
  try {
    parseWhere(e);
    return true;
  } catch {
    return false;
  }
}

/** A filter without the values the data does not hold; null when a leaf loses all of them (it would no longer say what it was for). */
function withoutUnknown(e: Expr, unknown: { field: string; values: string[] }[]): Expr | null {
  if ("and" in e || "or" in e) {
    const kids = ("and" in e ? e.and : e.or).map((k) => withoutUnknown(k, unknown));
    if (kids.some((k) => k === null)) return null;
    return "and" in e ? { and: kids as Expr[] } : { or: kids as Expr[] };
  }
  if ("not" in e) {
    const k = withoutUnknown(e.not, unknown);
    return k ? { not: k } : null;
  }
  const bad = unknown.filter((u) => u.field === e.field).flatMap((u) => u.values);
  if (!bad.length || !e.any) return e;
  const any = e.any.filter((v) => !bad.includes(v));
  return any.length ? { ...e, any } : null;
}

/** The most donors a pairing filter lists; past it the filter is left out rather than sent as thousands of values. */
const MAX_DONORS = LEAF_VALUES * FILTER_LEAVES;

/**
 * Tier 4: the same donors' samples outside the group. The group's sample-level filters are negated and its cell-level ones (cell type, sex,
 * ancestry) carried over, so the control is the same cells of the same donor in the other arm. Null when the group has no sample-level filter
 * (it has no "other arm"), no donor with both, or more donors than MAX_DONORS.
 */
export function donorControl(a: Expr | null, donors: string[]): ControlCandidate | null {
  const leaves = topLeaves(a);
  if (!leaves?.length || !donors.length || donors.length > MAX_DONORS) return null;
  const cell = leaves.filter((l) => fieldDef(l.field)?.level === "cell");
  const arm = leaves.filter((l) => !cell.includes(l) && l.field !== "donor_id");
  if (!arm.length) return null;
  const where: Expr = { and: [anyOf("donor_id", donors)!, ...cell, { not: andOf(arm) }] };
  // the donor list and the group's own filters together can pass the leaf limit: a control that cannot be sent back is no control
  return sendable(where) ? candidate(4, where, "the same donors' other samples, in the same study") : null;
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

/** Where two groups sit against each other by study: both in the same studies (within), in none (between), or some of each (mixed). */
function studyDesign(perA: Float64Array, perB: Float64Array, facts: SampleFacts): { design: ContrastResult["design"]; shared: number } {
  const a = new Set<string>();
  const b = new Set<string>();
  for (let i = 0; i < facts.n; i++) {
    if (perA[i]) a.add(facts.gse[i]);
    if (perB[i]) b.add(facts.gse[i]);
  }
  if (!a.size || !b.size) return { design: "empty", shared: 0 };
  let shared = 0;
  for (const g of a) if (b.has(g)) shared++;
  return { design: !shared ? "between" : shared === a.size && shared === b.size ? "within" : "mixed", shared };
}

/** The study confound a design implies: none inside the studies, partial when some studies hold only one group, dominant when none holds both. */
const studyConfound = (design: ContrastResult["design"]): Confound[] => (design === "between" ? [confound("study", "high")] : design === "mixed" ? [confound("study", "medium")] : []);

/**
 * What a control's filter states its cells are: healthy donors, untreated, vehicle, mock, wild-type or non-targeting cells, the study's
 * declared or curated reference, or adjacent normal tissue. Null for a control that states none of these (the same donor's other samples,
 * a filter that only leaves the case out): such a control can hold diseased or treated cells, so it is never suggested.
 */
export function controlStates(where: Expr | null): string | null {
  for (const l of topLeaves(where) ?? []) {
    const any = l.any ?? [];
    if (!any.length) continue;
    if ((l.field === "donor_status" && any.every((v) => v === "healthy")) || (l.field === "disease" && any.every((v) => v === HEALTHY))) return "healthy donors";
    if (l.field === "perturbation_role" && any.every((v) => [...CONTROL_ROLES_TREATMENT, ...CONTROL_ROLES_GENETIC].includes(v))) return any.map((v) => v.replace(/ control$/, "")).join(", ");
    if (l.field === "perturbation" && any.every((v) => v === "control")) return "untreated";
    if (l.field === "tumor_sample_type" && any.every((v) => v === "adjacent normal")) return "adjacent normal tissue";
    if (l.field === "contrast_group" && any.every((v) => v.endsWith(":reference"))) return "the study's declared reference arm";
    if (l.field === "design_level") return "the curated design's reference level";
  }
  return null;
}

/** 1 minus the total-variation distance between two groups' cell shares of a field; null when either records too little of it. */
function similarity(ra: CellSearchResult, rb: CellSearchResult, field: string): number | null {
  const sa = shares(ra, field);
  const sb = shares(rb, field);
  if (sa.recorded < MIN_RECORDED || sb.recorded < MIN_RECORDED || !sa.parts.length || !sb.parts.length) return null;
  const ma = new Map(sa.parts.map((p) => [p.value, p.share]));
  const mb = new Map(sb.parts.map((p) => [p.value, p.share]));
  let d = 0;
  for (const v of new Set([...ma.keys(), ...mb.keys()])) d += Math.abs((ma.get(v) ?? 0) - (mb.get(v) ?? 0));
  return Math.round((1 - d / 2) * 1000) / 1000;
}

/** The share of `per`'s cells in studies that hold cells of `perA`. */
function sameStudyShare(perA: Float64Array, per: Float64Array, facts: SampleFacts): number {
  const studies = new Set<string>();
  for (let i = 0; i < facts.n; i++) if (perA[i]) studies.add(facts.gse[i]);
  let inside = 0;
  let all = 0;
  for (let i = 0; i < facts.n; i++) {
    if (!per[i]) continue;
    all += per[i];
    if (studies.has(facts.gse[i])) inside += per[i];
  }
  return all ? Math.round((inside / all) * 1000) / 1000 : 0;
}

/** Age bands as ranges of recorded years (the bands recurring contrasts use). */
const AGE_BANDS: [string, number | null, number | null][] = [
  ["infant (under 1)", null, 1],
  ["child (1-12)", 1, 13],
  ["adolescent (13-17)", 13, 18],
  ["adult (18-64)", 18, 65],
  ["older adult (65+)", 65, null],
];
const MIN_DONORS = 3;

/** Each field's strata on both sides and filters keeping the strata both hold (balance by sex, age band or donor). */
function balancePlans(fields: string[], a: Expr, b: Expr, ra: CellSearchResult, rb: CellSearchResult, run: (w: Expr) => CellSearchResult, facts: SampleFacts): BalancePlan[] {
  const out: BalancePlan[] = [];
  const count = (r: CellSearchResult) => ({ cells: r.totals.cells, samples: r.totals.samples, donors: donorsIn(r.perSample, facts) });
  for (const field of [...new Set(fields)]) {
    if (field === "donor") {
      const per = (r: CellSearchResult) => {
        const cells: number[] = [];
        for (const [, list] of Object.entries(facts.sets?.donor_id ?? {})) {
          const c = list.reduce((s, i) => s + (r.perSample[i] || 0), 0);
          if (c) cells.push(c);
        }
        return cells.sort((x, y) => x - y);
      };
      const ca = per(ra);
      const cb = per(rb);
      const least = Math.min(ca[0] ?? 0, cb[0] ?? 0);
      out.push({
        field,
        strata: [{ value: "donors recorded", a: { cells: ca.reduce((s, x) => s + x, 0), samples: ra.totals.samples, donors: ca.length }, b: { cells: cb.reduce((s, x) => s + x, 0), samples: rb.totals.samples, donors: cb.length } }],
        where: null,
        note: ca.length && cb.length ? `Take the same number of cells from every donor: the donor with fewest cells has ${least}. Samples with no donor recorded cannot be balanced by donor.` : "A group has no donor recorded by the authors, so it cannot be balanced by donor.",
      });
      continue;
    }
    const leaves: [string, Leaf][] =
      field === "sex" ? [["female", { field: "sex", any: ["female"] }], ["male", { field: "sex", any: ["male"] }]] : field === "age_band" ? AGE_BANDS.map(([v, lo, hi]) => [v, { field: "age_years", ...(lo !== null ? { min: lo } : {}), ...(hi !== null ? { max: hi - 0.0001 } : {}) }]) : [];
    if (!leaves.length) continue;
    const strata: BalanceStratum[] = [];
    for (const [value, leaf] of leaves) {
      const sa = run({ and: [a, leaf] });
      const sb = run({ and: [b, leaf] });
      if (sa.totals.cells || sb.totals.cells) strata.push({ value, a: count(sa), b: count(sb) });
    }
    const both = strata.filter((x) => x.a.samples && x.b.samples);
    const keep = leaves.filter(([v]) => both.some((x) => x.value === v)).map(([, l]) => l);
    const lim: Expr | null = keep.length === 1 ? keep[0] : keep.length ? { or: keep } : null;
    const missing = strata.filter((x) => !x.a.samples || !x.b.samples).map((x) => x.value);
    out.push({
      field,
      strata,
      where: lim && keep.length < leaves.length ? { a: { and: [a, lim] }, b: { and: [b, lim] } } : lim ? { a, b } : null,
      note: !both.length
        ? `No ${field.replace("_", " ")} is held by both groups, so they cannot be balanced on it.`
        : `Both groups hold ${both.map((x) => x.value).join(", ")}${missing.length ? `; ${missing.join(", ")} only one does, so it is left out` : ""}. Take from each the same share of samples on both sides.${field === "age_band" ? " Samples with no age recorded are left out." : ""}`,
    });
  }
  return out;
}

/** Whether the groups can carry a comparison across donors, and on what footing. */
function verdictOf(groups: ContrastResult["groups"], design: ContrastResult["design"], within: { a: SideCount; b: SideCount; studies: number }, perA: Float64Array, perB: Float64Array, facts: SampleFacts, bStates: string | null, bSuggested: boolean): Verdict {
  const reasons: string[] = [];
  for (const g of groups) if (!g.cells) reasons.push(`Group ${g.name} has no cells.`);
  if (reasons.length) return { supported: false, level: "none", reasons };
  // replicates: recorded donors, plus samples that record no donor (each counted once: it may repeat a donor, so this is an upper bound)
  const loose = [samplesWithoutDonor(perA, facts), samplesWithoutDonor(perB, facts)];
  const units = (k: number) => groups[k].donors + loose[k];
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  groups.forEach((g, k) => {
    if (units(k) < MIN_DONORS)
      reasons.push(`Group ${g.name} has ${plural(g.samples, "sample")}: ${plural(g.donors, "recorded donor")}${loose[k] ? ` and ${plural(loose[k], "sample")} with no donor recorded` : ""}. A comparison across donors needs at least ${MIN_DONORS} on each side; cells of one donor are not independent replicates.`);
  });
  if (bSuggested && !bStates) reasons.push("The control does not state healthy or untreated cells, so it may hold diseased or treated cells.");
  if (reasons.length) return { supported: false, level: "none", reasons };
  // within studies: donors (or samples) of each group inside the studies that hold both
  let wa = 0;
  let wb = 0;
  if (within.studies) {
    const shared = new Set<string>();
    const sa = new Set<string>();
    for (let i = 0; i < facts.n; i++) if (perA[i]) sa.add(facts.gse[i]);
    for (let i = 0; i < facts.n; i++) if (perB[i] && sa.has(facts.gse[i])) shared.add(facts.gse[i]);
    const only = (per: Float64Array) => {
      const p = new Float64Array(per.length);
      for (let i = 0; i < facts.n; i++) if (per[i] && shared.has(facts.gse[i])) p[i] = per[i];
      return p;
    };
    const pa = only(perA);
    const pb = only(perB);
    wa = donorsIn(pa, facts) + samplesWithoutDonor(pa, facts);
    wb = donorsIn(pb, facts) + samplesWithoutDonor(pb, facts);
  }
  groups.forEach((g, k) => {
    if (loose[k]) reasons.push(`Group ${g.name}: ${plural(loose[k], "sample")} record no donor and are counted as one donor each, which overstates replication if a donor gave several.`);
  });
  if (within.studies && wa >= MIN_DONORS && wb >= MIN_DONORS) {
    if (design !== "within") reasons.push(`${within.studies} stud${within.studies === 1 ? "y holds" : "ies hold"} both groups; compare inside them (within_study.where) and treat the rest as between-study.`);
    return { supported: true, level: "within-study", reasons };
  }
  reasons.push(
    within.studies
      ? `The studies that hold both groups have too few donors on one side (${wa} vs ${wb}, a sample with no donor recorded counted as one); a comparison rests on differences between studies.`
      : "No study holds both groups: every difference between them is also a difference between studies (lab, protocol, batch). Include study as a covariate; it cannot be separated from the groups.",
  );
  return { supported: true, level: "between-study", reasons };
}

export function buildContrast(req: ContrastRequest, idx: CellIndex, facts: SampleFacts): ContrastResult {
  const notes: string[] = [];
  const run = (where: Expr | null) => runCellQuery({ where, include_low_qc: req.include_low_qc, limit: 1, offset: 0 }, idx, facts);
  if (!req.a) throw new QueryError("Give group `a` as a filter (any field of list_cell_fields).");
  const ra = run(req.a);
  const memo = new Map<string, CellSearchResult>();
  const runMemo = (where: Expr | null) => {
    const k = canonicalWhere(where);
    let r = memo.get(k);
    if (!r) memo.set(k, (r = run(where)));
    return r;
  };
  // every control that can be built for group a, ranked by tier; the first becomes group b when none was given
  const found = suggestControls(req.a, facts);
  const donorsA = pairedDonors(ra.perSample, null, facts);
  const t4 = donorControl(req.a, donorsA.donors);
  if (t4) found.push(t4);
  const given = req.b ? canonicalWhere(req.b) : null;
  const rankedOf = (c0: ControlCandidate): RankedControl => {
    let c = c0;
    let r: CellSearchResult;
    try {
      r = runMemo(c.where);
    } catch (e) {
      // a role the catalogue holds none of (no mock control, say) is dropped from the list, not made to fail the whole answer
      const trimmed = e instanceof QueryError && Array.isArray(e.detail.unknown) ? withoutUnknown(c.where, e.detail.unknown as { field: string; values: string[] }[]) : null;
      if (!trimmed) throw e;
      c = { ...c, where: trimmed };
      r = runMemo(c.where);
    }
    const d = studyDesign(ra.perSample, r.perSample, facts);
    const have = new Set(c.confounds.map((x) => x.id));
    const match = { same_study: sameStudyShare(ra.perSample, r.perSample, facts), tissue: similarity(ra, r, "tissue_general"), assay: similarity(ra, r, "assay"), age: similarity(ra, r, "development_stage"), sex: similarity(ra, r, "sex") };
    return { ...c, confounds: [...c.confounds, ...studyConfound(d.design).filter((x) => !have.has(x.id))], rank: 0, states: controlStates(c.where), match, cells: r.totals.cells, samples: r.totals.samples, donors: donorsIn(r.perSample, facts), studies: r.totals.studies, design: d.design, shared_studies: d.shared };
  };
  // a control with no cells is kept (it says what was tried) but ranks after the ones that hold cells
  // a candidate naming a value the data does not hold (no vehicle control in this catalogue) is no control: it is left out
  let firstError: QueryError | null = null;
  const controls = found
    .filter((c) => canonicalWhere(c.where) !== given)
    .flatMap((c) => {
      try {
        return [rankedOf(c)];
      } catch (e) {
        if (!(e instanceof QueryError)) throw e;
        firstError ??= e;
        return [];
      }
    })
    .sort(byMatch);
  let suggested: ContrastResult["suggested_control"] = null;
  let bWhere = req.b;
  if (!bWhere) {
    // only a control that states healthy or untreated cells is suggested
    const top = controls.find((c) => c.states && c.cells > 0) ?? controls.find((c) => c.states);
    if (!top && firstError) throw firstError;
    if (!top)
      throw new QueryError(
        controls.length
          ? "Group `b` is missing and no control of group `a` states healthy or untreated cells (the same donor's other samples can be diseased or treated). Give `b` as a filter; `controls` would have listed them."
          : "Group `b` is missing and group `a` names nothing with a natural control (a disease, a perturbation, a tumour, a curated contrast side or design level, or a donor with samples outside it). Give `b` as a filter.",
      );
    suggested = { tier: top.tier, tier_name: top.tier_name, where: top.where, why: top.why, confounds: top.confounds };
    bWhere = top.where;
    notes.push(`Group b was suggested: ${suggested.why}.`);
    if (controls.length > 1) notes.push(`${controls.length - 1} other ${controls.length === 2 ? "control is" : "controls are"} listed in \`controls\`, ranked by how well they match group a.`);
  }
  const unstated = controls.filter((c) => !c.states).length;
  if (unstated) notes.push(`${unstated} control${unstated === 1 ? " does" : "s do"} not state healthy or untreated cells and ${unstated === 1 ? "is" : "are"} listed last, never suggested.`);
  const rb = runMemo(bWhere);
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
  const narrowed = both.length && both.length <= 100 ? { a: withStudies(req.a, ids), b: withStudies(bWhere, ids) } : null;
  const withinWhere = narrowed && sendable(narrowed.a) && sendable(narrowed.b) ? narrowed : both.length ? { a: req.a, b: bWhere } : null;
  if (both.length > 100) notes.push(`${both.length} studies hold both groups; the within-study filters are the groups as given, compared study by study.`);

  const told = contrastFields(req.a, bWhere);
  let matched: ContrastResult["matched_control"] = null;
  if (design === "between" || design === "mixed") {
    const m = matchedOn(ra, told);
    const have = new Set(leavesOf(bWhere).map((l) => l.field));
    const add = m.filter((l) => !have.has(l.field));
    const b2: Expr | null = add.length ? (bWhere ? { and: [bWhere, ...add] } : andOf(add)) : null;
    if (b2 && sendable(b2)) {
      matched = { where: b2, why: `group b limited to the ${add.map((l) => l.field.replace(/_/g, " ")).join(", ")} most of group a has` };
      controls.push({ ...rankedOf(candidate(7, b2, matched.why)), rank: 0 });
    }
  }
  const scoped = (rows: StudyRow[]) => rows.slice(0, req.limit);
  const names = req.names ?? ["A", "B"];
  const sideOf = (r: CellSearchResult, name: string, where: Expr | null) => ({ name, where, cells: r.totals.cells, samples: r.totals.samples, donors: donorsIn(r.perSample, facts), studies: r.totals.studies });
  if (overlap) notes.push(`${overlap} samples have cells in both groups; their cells are counted on each side the filters place them.`);
  if (req.scope === "within" && !both.length) notes.push("No study holds both groups, so there is no within-study contrast. A between-study contrast confounds the groups with the studies; correct for study.");
  controls.sort(byMatch);
  controls.forEach((c, i) => (c.rank = i + 1));
  const pair = pairedDonors(perA, perB, facts);
  const pairWhere = pair.donors.length && pair.donors.length <= MAX_DONORS ? { a: { and: [req.a, anyOf("donor_id", pair.donors)!] }, b: { and: [bWhere, anyOf("donor_id", pair.donors)!] } } : null;
  const pairSendable = !!pairWhere && sendable(pairWhere.a) && sendable(pairWhere.b);
  const withDonor = new Set<number>();
  for (const list of Object.values(facts.sets?.donor_id ?? {})) for (const i of list) if (perA[i]) withDonor.add(i);
  let aSamples = 0;
  for (let i = 0; i < facts.n; i++) if (perA[i]) aSamples++;
  const donor_pairing: DonorPairing = {
    within_study: {
      available: pair.donors.length > 0,
      donors: pair.donors.length,
      studies: pair.studies.size,
      samples: { a: pair.a_samples, b: pair.b_samples },
      coverage: { a_samples: aSamples, a_samples_with_donor: withDonor.size },
      where: pairSendable ? pairWhere : null,
      note: pair.donors.length
        ? `${pair.donors.length} donor${pair.donors.length === 1 ? "" : "s"} recorded by the authors ${pair.donors.length === 1 ? "has" : "have"} samples in both groups (${pair.studies.size} stud${pair.studies.size === 1 ? "y" : "ies"}); compare each donor with itself.${pair.donors.length > MAX_DONORS ? ` More than ${MAX_DONORS} donors, so no filter is listed.` : !pairSendable ? " The donor list and the groups' filters together pass the filter limit, so no filter is listed." : ""}`
        : `No donor the authors recorded has samples in both groups (${withDonor.size} of ${aSamples} samples of group a record a donor).`,
    },
    cross_study: CROSS_STUDY_DONOR,
  };
  const confounds = [...(suggested?.confounds ?? []), ...studyConfound(design).filter((x) => !(suggested?.confounds ?? []).some((y) => y.id === x.id))];
  const curatedStudies = new Set((both.length ? both : [...aOnly, ...bOnly]).map((r) => r.gse_id));
  const groups = [sideOf(ra, names[0], req.a), sideOf(rb, names[1], bWhere)];
  const within = { studies: both.length, a: sum(both, "a"), b: sum(both, "b") };
  const verdict = verdictOf(groups, design, within, perA, perB, facts, controlStates(bWhere), !req.b);
  const balance = req.balance?.length && bWhere ? balancePlans(req.balance, req.a, bWhere, ra, rb, runMemo, facts) : undefined;
  return {
    groups,
    design,
    within_study: { studies: both.length, a: sum(both, "a"), b: sum(both, "b"), rows: scoped(both), where: withinWhere },
    between_study: req.scope === "within" ? { a_only_studies: aOnly.length, b_only_studies: bOnly.length, a: sum(aOnly, "a"), b: sum(bOnly, "b"), rows: [] } : { a_only_studies: aOnly.length, b_only_studies: bOnly.length, a: sum(aOnly, "a"), b: sum(bOnly, "b"), rows: scoped([...aOnly, ...bOnly]) },
    overlap: { samples: overlap },
    suggested_control: suggested,
    matched_control: matched,
    controls,
    confounds,
    donor_pairing,
    curated: curatedOffers(facts, perA, perB, curatedStudies),
    differences: differences(ra, rb, told),
    ...(balance ? { balance } : {}),
    verdict,
    notes,
  };
}

/**
 * Controls best first: those with cells; those that state healthy or untreated cells; those inside group a's studies (study stands in for
 * batch); then by tier; then by how closely tissue, assay, age and sex match group a.
 */
function byMatch(x: RankedControl, y: RankedControl): number {
  const close = (c: RankedControl) => [c.match.tissue, c.match.assay, c.match.age, c.match.sex].reduce<number>((s, v) => s + (v ?? 0.5), 0);
  return (
    (x.cells > 0 ? 0 : 1) - (y.cells > 0 ? 0 : 1) ||
    (x.states ? 0 : 1) - (y.states ? 0 : 1) ||
    (x.match.same_study > 0 ? 0 : 1) - (y.match.same_study > 0 ? 0 : 1) ||
    x.tier - y.tier ||
    close(y) - close(x)
  );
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
  const rawBalance = get("balance");
  const balance = (Array.isArray(rawBalance) ? rawBalance.map(String) : typeof rawBalance === "string" ? rawBalance.split(/[,|]/) : []).map((x) => x.trim()).filter(Boolean);
  const badBalance = balance.filter((x) => !["sex", "age_band", "donor"].includes(x));
  if (badBalance.length) throw new QueryError(`balance takes sex, age_band and donor; not ${badBalance.join(", ")}.`);
  const question = get("question") ?? get("q");
  return {
    a,
    b,
    scope: scope as ContrastScope,
    include_low_qc: low === true || low === "1" || low === "true",
    names: names.length === 2 ? [names[0], names[1]] : undefined,
    limit,
    ...(balance.length ? { balance } : {}),
    ...(typeof question === "string" && question.trim() ? { question: question.trim().slice(0, 500) } : {}),
  };
}


// ── contrasts that recur across studies ─────────────────────────────────────

/** The covariates a recurring contrast is grouped and described by. */
export const COVARIATES = ["organism", "tissue_general", "cell_type", "assay", "chemistry", "suspension_type", "sample_source", "sex", "age_band", "ancestry"] as const;
export type Covariate = (typeof COVARIATES)[number];

export interface RecurringRequest {
  /** studies a contrast must recur in to be listed */
  min_studies: number;
  /** covariates held fixed: a contrast replicates only among studies whose value is the same */
  hold: Covariate[];
  limit: number;
  offset: number;
  /** one group by its `key`, with what differs between its test and reference cells */
  key: string | null;
  include_low_qc: boolean;
}

export interface RecurringComponent {
  field: Covariate;
  /** held: part of the grouping key, so it matches by construction; all: every study that records it agrees; differ: they do not; unrecorded: none does */
  match: "held" | "all" | "differ" | "unrecorded";
  recorded_studies: number;
  /** the value each study's cells mostly have, with the studies that share it */
  values: { value: string; studies: number }[];
}

/**
 * What a recurring contrast compares: biology (a disease, a treatment, a tissue, a genotype), technical (batch, run, library, chemistry,
 * replicate: a difference in how the cells were measured) or one level against all the others in its study ("the rest").
 */
export type ContrastKind = "biology" | "technical" | "versus_rest";

const TECHNICAL_LEVEL = /\b(?:batch(?:es)?|runs?|lanes?|replicates?|reps?|librar(?:y|ies)|sequencing|seq|chips?|channels?|pools?|plates?|wells?|kits?|chemistry|chemistries|v[1-4]|protocols?|10x|lots?|flow ?cells?|technical|captures?|gem|fresh|frozen|fixed|cryopreserved|dissociation|platform|sample \d+|donor \d+|run \d+)\b/;
const REST_LEVEL = /\b(?:the rest|rest|others?|all other|remaining|everything else|other (?:samples|levels|groups|cells))\b/;

export function contrastKind(test: string, reference: string): ContrastKind {
  if (REST_LEVEL.test(canonLevel(reference)) || REST_LEVEL.test(normLabel(reference))) return "versus_rest";
  if (TECHNICAL_LEVEL.test(normLabel(test)) || TECHNICAL_LEVEL.test(normLabel(reference))) return "technical";
  return "biology";
}
const KIND_ORDER: Record<ContrastKind, number> = { biology: 0, technical: 1, versus_rest: 2 };

export interface RecurringGroup {
  key: string;
  kind: ContrastKind;
  test: string;
  reference: string;
  /** the labels as the studies wrote them, when more than one spelling (doses and times are folded together) */
  variants: { test: string[]; reference: string[] };
  held: { field: Covariate; value: string }[];
  /** distinct studies that made this contrast: the replication count */
  studies: number;
  contrasts: number;
  samples: { test: number; reference: number };
  cells: { test: number; reference: number };
  components: RecurringComponent[];
  members: { gse_id: string; contrast_id: string; label: string; grade: string | null; cells: { test: number; reference: number } }[];
  /** the two sides across every member, as filters (null past MAX_IDS contrasts) */
  where: { a: Expr; b: Expr } | null;
}

export interface RecurringResult {
  mode: "recurring";
  hold: Covariate[];
  min_studies: number;
  totals: { curated_contrasts: number; studies_with_contrast: number; distinct_contrasts: number; recurring_contrasts: number; groups: number; by_kind?: Record<ContrastKind, number> };
  groups: RecurringGroup[];
  detail?: RecurringGroup & { differences: Difference[]; cells_test: number; cells_reference: number; gsms: { test: string[]; reference: string[] } };
  notes: string[];
}

const MAX_IDS = LEAF_VALUES * FILTER_LEAVES;

interface Instance {
  id: string;
  gse: string;
  canon: string;
  test: string;
  reference: string;
  grade: string | null;
  label: string;
  testSamples: number[];
  refSamples: number[];
  cells: { test: number; reference: number };
  profile: Map<Covariate, Map<string, number>>;
}

/**
 * A level label as the contrast is matched on: doses and times folded away ("dexamethasone, 100 nM" and "dexamethasone, 1 uM" are one level),
 * the nouns that only say it is a comparison group dropped ("healthy control" and "healthy donors" are "healthy"), "WT" read as wild type, and
 * the vehicle spellings read as one. Empty when nothing is left (a bare time point such as "day 7").
 */
export function canonLevel(label: string): string {
  const folded = normLabel(label)
    .replace(/\b\d+(?:\.\d+)?\s*(?:[nmuµμ]m|[nmuµμ]?g\/m?l|mg\/kg|iu|u\/ml|x|%)(?=\W|$)/g, " ")
    .replace(/\b\d+(?:\.\d+)?\s*(?:h|hr|hrs|hours?|d|days?|mins?|minutes?|wk|wks|weeks?)(?=\W|$)/g, " ")
    .replace(/\b(?:day|week|d|wk|hr|h)\s*\d+\b/g, " ")
    .replace(/[(),;]+/g, " ")
    .replace(/\bwt\b/g, "wild type")
    .replace(/\s+/g, " ")
    .trim();
  const bare = folded.replace(/\b(?:controls?|donors?|individuals?|subjects?|samples?|group|tissue)\b/g, " ").replace(/\s+/g, " ").trim();
  const out = bare || folded;
  return /^(?:vehicle|dmso|vehicle dmso|dmso vehicle)$/.test(out) ? "vehicle" : out;
}

const ageBand = (y: number | null): string | null => (y === null ? null : y < 1 ? "infant (under 1)" : y < 13 ? "child (1-12)" : y < 18 ? "adolescent (13-17)" : y < 65 ? "adult (18-64)" : "older adult (65+)");

/** The curated contrast sides of one study, from the labels the snapshot keeps: id -> { test, reference, grade }. */
function curatedSides(facts: SampleFacts): { id: string; gse: string; test: number[]; ref: number[]; testLabel: string; refLabel: string; grade: string | null; label: string }[] {
  const sets = facts.sets?.contrast_group ?? {};
  const byId = new Map<string, { test?: number[]; ref?: number[] }>();
  for (const [k, list] of Object.entries(sets)) {
    const m = /^(.*):(test|reference)$/.exec(k);
    if (!m || !list.length) continue;
    const e = byId.get(m[1]) ?? {};
    if (m[2] === "test") e.test = list;
    else e.ref = list;
    byId.set(m[1], e);
  }
  const out: ReturnType<typeof curatedSides> = [];
  for (const [id, s] of byId) {
    if (!s.test || !s.ref) continue;
    const lab = facts.set_labels?.[`${id}:test`] ?? "";
    const m = /^\S+ test \((.*)\)$/.exec(lab);
    let said = m ? m[1] : "";
    let grade: string | null = null;
    const g = /, grade (\w+)$/.exec(said);
    if (g) {
      grade = g[1];
      said = said.slice(0, g.index);
    }
    const cut = said.indexOf(" vs ");
    if (cut < 0) continue;
    out.push({ id, gse: facts.gse[s.test[0]], test: s.test, ref: s.ref, testLabel: said.slice(0, cut).trim(), refLabel: said.slice(cut + 4).trim(), grade, label: said });
  }
  return out;
}

let recurringMemo: { key: string; instances: Instance[]; totals: RecurringResult["totals"] } | null = null;

/**
 * Every curated contrast that more than one study makes, with each study's cells and what its cells are (organism, tissue, assay, chemistry,
 * suspension, material, age band at the sample; cell type, sex and ancestry in the cells). One pass over the cell index, kept per index version.
 */
function recurringInstances(idx: CellIndex, facts: SampleFacts, includeLow: boolean): { instances: Instance[]; totals: RecurringResult["totals"] } {
  const key = `${idx.version}|${facts.built_at}|${includeLow ? 1 : 0}`;
  if (recurringMemo?.key === key) return recurringMemo;
  const join = joinOf(idx, facts);
  const ok = (i: number) => includeLow || facts.qc_tier[i] === 0;
  const sides = curatedSides(facts);
  const sideCells = (list: number[]) => list.reduce((s, i) => s + (ok(i) ? join.siCells[i] : 0), 0);
  const all: Instance[] = [];
  for (const s of sides) {
    const test = sideCells(s.test);
    const reference = sideCells(s.ref);
    if (!test || !reference) continue;
    const ct = canonLevel(s.testLabel);
    const cr = canonLevel(s.refLabel);
    // a contrast with no level of its own to match on ("day 7 vs day 0") does not recur in any useful sense
    if (!ct || !cr || ct === cr) continue;
    all.push({ id: s.id, gse: s.gse, canon: `${ct} vs ${cr}`, test: s.testLabel, reference: s.refLabel, grade: s.grade, label: s.label, testSamples: s.test.filter(ok), refSamples: s.ref.filter(ok), cells: { test, reference }, profile: new Map() });
  }
  const studiesOf = new Map<string, Set<string>>();
  for (const x of all) (studiesOf.get(x.canon) ?? studiesOf.set(x.canon, new Set()).get(x.canon)!).add(x.gse);
  const instances = all.filter((x) => (studiesOf.get(x.canon)?.size ?? 0) >= 2);

  // sample-level covariates of the samples in a recurring contrast
  const memberOf: (Instance[] | undefined)[] = new Array(facts.n);
  for (const x of instances) for (const i of new Set([...x.testSamples, ...x.refSamples])) (memberOf[i] ??= []).push(x);
  const add = (x: Instance, field: Covariate, value: string, cells: number) => {
    const m = x.profile.get(field) ?? new Map<string, number>();
    m.set(value, (m.get(value) ?? 0) + cells);
    x.profile.set(field, m);
  };
  const spread = (i: number, field: Covariate, values: string[]) => {
    if (!values.length) return;
    const c = join.siCells[i] / values.length;
    for (const x of memberOf[i] ?? []) for (const v of values) add(x, field, v, c);
  };
  const inverse = (map: Map<string, ArrayLike<number>> | undefined, label: (t: string) => string) => {
    const out = new Map<number, string[]>();
    for (const [t, list] of map ?? []) for (let k = 0; k < list.length; k++) if (memberOf[list[k]]) (out.get(list[k]) ?? out.set(list[k], []).get(list[k])!).push(label(t));
    return out;
  };
  const setMap = (f: string) => new Map(Object.entries(facts.sets?.[f] ?? {}));
  const termLabel = (t: string) => facts.labels[t] ?? t;
  const tissue = inverse(facts.termSamples.get("tissue_general"), termLabel);
  const assay = inverse(facts.termSamples.get("assay"), termLabel);
  const susp = inverse(setMap("suspension_type"), (t) => t);
  const source = inverse(setMap("sample_source"), (t) => t);
  for (let i = 0; i < facts.n; i++) {
    if (!memberOf[i]) continue;
    const org = facts.organism[i] >= 0 ? facts.vocab.organism[facts.organism[i]] : null;
    const chem = facts.chemistry[i] >= 0 ? facts.vocab.chemistry[facts.chemistry[i]] : null;
    spread(i, "organism", org ? [org] : []);
    spread(i, "chemistry", chem ? [chem] : []);
    spread(i, "tissue_general", tissue.get(i) ?? []);
    spread(i, "assay", assay.get(i) ?? []);
    spread(i, "suspension_type", (susp.get(i) ?? []).filter((v) => v !== "na"));
    spread(i, "sample_source", source.get(i) ?? []);
    const band = ageBand(facts.age[i] ?? null);
    spread(i, "age_band", band ? [band] : []);
  }
  // cell-level covariates, in one pass over the rows of those samples
  const dom = includeLow ? join.rowsAll : join.rowsPass;
  const byCode = (dict: { code: number; label: string }[]) => new Map(dict.map((e) => [e.code, e.label]));
  const ctLabel = byCode(idx.cellTypes);
  const sexLabel = byCode(idx.sexes);
  const ancLabel = byCode(idx.ancestries);
  for (let k = 0; k < dom.length; k++) {
    const r = dom[k];
    const mem = memberOf[join.rowSi[r]];
    if (!mem) continue;
    const c = idx.cells[r];
    const ct = ctLabel.get(idx.ct[r]);
    const sx = sexLabel.get(idx.sex[r]);
    const an = ancLabel.get(idx.anc[r]);
    for (const x of mem) {
      if (ct && ct !== "unknown") add(x, "cell_type", ct, c);
      if (sx && sx !== "unknown") add(x, "sex", sx, c);
      if (an && an !== "unknown" && an !== "ambiguous") add(x, "ancestry", an, c);
    }
  }
  const keys = new Set(instances.map((x) => x.canon));
  const totals = {
    curated_contrasts: all.length,
    studies_with_contrast: new Set(all.map((x) => x.gse)).size,
    distinct_contrasts: new Set(all.map((x) => x.canon)).size,
    recurring_contrasts: keys.size,
    groups: 0,
  };
  recurringMemo = { key, instances, totals };
  return recurringMemo;
}

const top = (m: Map<string, number> | undefined): string | null => {
  let best: string | null = null;
  let c = -1;
  for (const [v, n] of m ?? []) if (n > c) (best = v), (c = n);
  return best;
};

/**
 * Contrasts the catalog's curated designs make in more than one study, grouped by the covariates held fixed. A contrast is the same when
 * its two levels read the same once doses and times are folded away; it replicates in a group when studies with the same held values
 * made it. Each group says which of the other covariates agree between its studies and which differ, and (with `key`) what differs between
 * its test and reference cells, by differences().
 */
export function recurringContrasts(req: RecurringRequest, idx: CellIndex, facts: SampleFacts): RecurringResult {
  const { instances, totals } = recurringInstances(idx, facts, req.include_low_qc);
  const heldOf = (x: Instance) => req.hold.map((f) => ({ field: f, value: top(x.profile.get(f)) ?? "not recorded" }));
  const groups = new Map<string, Instance[]>();
  for (const x of instances) {
    const k = [x.canon, ...heldOf(x).map((h) => h.value)].join(" | ");
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(x);
  }
  const built: RecurringGroup[] = [];
  for (const [key, list] of groups) {
    const gses = new Set(list.map((x) => x.gse));
    if (gses.size < req.min_studies) continue;
    const spellings = (side: "test" | "reference") => [...new Set(list.map((x) => x[side]))].sort();
    const ids = list.map((x) => x.id);
    const components: RecurringComponent[] = COVARIATES.map((field) => {
      const perStudy = new Map<string, string>();
      for (const x of list) {
        const v = top(x.profile.get(field));
        if (v && !perStudy.has(x.gse)) perStudy.set(x.gse, v);
      }
      const count = new Map<string, number>();
      for (const v of perStudy.values()) count.set(v, (count.get(v) ?? 0) + 1);
      const values = [...count].map(([value, studies]) => ({ value, studies })).sort((p, q) => q.studies - p.studies || (p.value < q.value ? -1 : 1)).slice(0, 6);
      return { field, match: req.hold.includes(field) ? "held" : !count.size ? "unrecorded" : count.size === 1 ? "all" : "differ", recorded_studies: perStudy.size, values };
    });
    built.push({
      key,
      kind: contrastKind(list[0].test, list[0].reference),
      test: list[0].test,
      reference: list[0].reference,
      variants: { test: spellings("test"), reference: spellings("reference") },
      held: heldOf(list[0]),
      studies: gses.size,
      contrasts: list.length,
      samples: { test: list.reduce((s, x) => s + x.testSamples.length, 0), reference: list.reduce((s, x) => s + x.refSamples.length, 0) },
      cells: { test: list.reduce((s, x) => s + x.cells.test, 0), reference: list.reduce((s, x) => s + x.cells.reference, 0) },
      components,
      members: list.map((x) => ({ gse_id: x.gse, contrast_id: x.id, label: x.label, grade: x.grade, cells: x.cells })).sort((p, q) => Math.min(q.cells.test, q.cells.reference) - Math.min(p.cells.test, p.cells.reference)),
      where: ids.length <= MAX_IDS ? { a: anyOf("contrast_group", ids.map((i) => `${i}:test`))!, b: anyOf("contrast_group", ids.map((i) => `${i}:reference`))! } : null,
    });
  }
  // biology first; technical contrasts and contrasts against "the rest" after it, each kind by replication
  built.sort((x, y) => KIND_ORDER[x.kind] - KIND_ORDER[y.kind] || y.studies - x.studies || Math.min(y.cells.test, y.cells.reference) - Math.min(x.cells.test, x.cells.reference) || (x.key < y.key ? -1 : 1));
  const notes = [
    "Replication counts studies, not independent laboratories or donors: no donor-identity key exists across studies, so a donor who appears in several studies counts in each.",
    "Contrasts are matched by their two level labels with doses and times folded away; the spellings found are listed under variants. A contrast whose reference is \"the rest\" matches only on its test label.",
    "Listed biology first (a disease, treatment, tissue or genotype), then technical contrasts (batch, run, library, chemistry, replicate), then contrasts of one level against the rest of its study; `kind` says which.",
  ];
  const out: RecurringResult = { mode: "recurring", hold: req.hold, min_studies: req.min_studies, totals: { ...totals, groups: built.length, by_kind: { biology: built.filter((g) => g.kind === "biology").length, technical: built.filter((g) => g.kind === "technical").length, versus_rest: built.filter((g) => g.kind === "versus_rest").length } }, groups: built.slice(req.offset, req.offset + req.limit).map((g) => ({ ...g, members: g.members.slice(0, 50) })), notes };
  if (req.key) {
    const g = built.find((x) => x.key === req.key);
    if (!g) throw new QueryError("No recurring contrast has that key; list /api/cells/contrast?recurring=1 and use a group's `key`.");
    if (!g.where) throw new QueryError(`This contrast recurs in ${g.contrasts} contrasts, too many to compare as one filter pair; narrow it with hold.`);
    const run = (where: Expr) => runCellQuery({ where, include_low_qc: req.include_low_qc, limit: 1, offset: 0 }, idx, facts);
    const ra = run(g.where.a);
    const rb = run(g.where.b);
    const list = groups.get(g.key)!;
    const gsms = (side: "testSamples" | "refSamples") => [...new Set(list.flatMap((x) => x[side]))].sort((a, b) => a - b).map((i) => facts.gsm[i]);
    out.detail = { ...g, gsms: { test: gsms("testSamples"), reference: gsms("refSamples") }, differences: differences(ra, rb, contrastFields(g.where.a, g.where.b)), cells_test: ra.totals.cells, cells_reference: rb.totals.cells };
    out.groups = [];
  }
  return out;
}

const COVARIATE_SET = new Set<string>(COVARIATES);

/** The recurring-contrast request, from query parameters or a JSON body (`recurring=1`). */
export function parseRecurringRequest(url: URL, body: Record<string, unknown> | null): RecurringRequest {
  const get = (k: string): unknown => (body && k in body ? body[k] : url.searchParams.get(k) ?? undefined);
  const raw = get("hold");
  const hold = (Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(",") : ["organism"]).map((s) => s.trim()).filter(Boolean);
  const bad = hold.filter((h) => !COVARIATE_SET.has(h));
  if (bad.length) throw new QueryError(`hold takes ${COVARIATES.join(", ")}; not ${bad.join(", ")}.`);
  const low = get("include_low_qc");
  const key = get("key");
  return {
    min_studies: Math.max(2, Math.min(1000, Number(get("min_studies") ?? 2) || 2)),
    hold: [...new Set(hold)] as Covariate[],
    limit: Math.max(1, Math.min(200, Number(get("limit") ?? 50) || 50)),
    offset: Math.max(0, Number(get("offset") ?? 0) || 0),
    key: typeof key === "string" && key ? key : null,
    include_low_qc: low === true || low === "1" || low === "true",
  };
}
