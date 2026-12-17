/**
 * Groups of cells set against each other (docs/LANDING.md, "Groups and comparisons").
 *
 * A comparison is two or more named groups, each a filter. This file holds the reasoning that needs no network:
 * turning one question into groups ("healthy and COVID-19", "lung or liver"), and checking a set of groups for the
 * things that differ between them besides what is being compared. Pure functions over the search's own answers.
 */
import { clauseText, clausesOf, fieldName, isUnknown, labelOf, tidy, whereOf, type CellAnswer, type Clause } from "@/integrations/api/cells";

export interface GroupDraft {
  name: string;
  where: unknown;
  /** Cells the filter matches, when the answer at hand already says. */
  cells?: number;
}

/** A group with its answer: what the check reads. */
export interface GroupData {
  name: string;
  where: unknown;
  answer: CellAnswer;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The filter with one more condition; a condition already set on that field is replaced. */
export function withClause(where: unknown, clause: Clause): unknown {
  const cs = clausesOf(where);
  if (!cs) return { and: [where, whereOf([clause])] };
  return whereOf([...cs.filter((c) => !(c.field === clause.field && c.not === clause.not)), clause]);
}

/**
 * "T cells from healthy and COVID-19 blood" matches nothing as one set, because no donor is both. Read as a
 * comparison it is two groups: the question with the disease, and the question with healthy donors.
 */
export function exclusiveGroups(answer: CellAnswer): GroupDraft[] | null {
  if (answer.totals.cells !== 0) return null;
  const clauses = clausesOf(answer.query.where);
  if (!clauses) return null;
  const healthy = clauses.find((c) => c.field === "donor_status" && !c.not && c.any.length === 1 && c.any[0] === "healthy");
  const diseases = clauses.filter((c) => (c.field === "disease" || c.field === "disease_group") && !c.not && c.any.length > 0);
  if (!healthy || !diseases.length) return null;
  const rest = clauses.filter((c) => c !== healthy && !diseases.includes(c));
  const without = (field: string) => answer.relaxations?.find((r) => r.filter.startsWith(`${field}=`))?.without;
  const single = diseases.length === 1 && diseases[0].any.length === 1;
  const groups: GroupDraft[] = [];
  for (const d of diseases)
    for (const v of d.any) groups.push({ name: cap(labelOf(answer, d.field, v)), where: whereOf([...rest, { field: d.field, any: [v], not: false }]), cells: single ? without("donor_status") : undefined });
  groups.push({ name: "Healthy", where: whereOf([...rest, healthy]), cells: single ? without(diseases[0].field) : undefined });
  return groups;
}

/** Fields whose values make sense as the two sides of a comparison. */
const COMPARABLE = new Set(["cell_type", "tissue", "tissue_group", "disease", "disease_group", "donor_status", "sex", "perturbation", "development_stage", "ancestry", "assay", "sample_source", "sample_kind", "tissue_type", "tissue_general", "tumor_sample_type", "organism", "perturbation_type", "perturbation_agent", "perturbation_role", "perturbation_dose", "perturbation_duration", "time_point", "genotype", "sampled_site_condition", "suspension_type", "design_level", "design_role", "contrast_group"]);

/** A condition that names two to four values ("lung or liver") is a comparison waiting to be made. */
export function namedSeveral(clauses: Clause[]): Clause | null {
  return clauses.find((c) => !c.not && COMPARABLE.has(c.field) && c.any.length >= 2 && c.any.length <= 4) ?? null;
}

/** One group per value of a field, everything else held the same. */
export function splitBy(answer: CellAnswer | null, clauses: Clause[], field: string, values: { value: string; label?: string | null; cells?: number }[]): GroupDraft[] {
  const rest = clauses.filter((c) => !(c.field === field && !c.not));
  return values.map((v) => ({ name: cap(tidy(v.label ?? labelOf(answer, field, v.value))), where: whereOf([...rest, { field, any: [v.value], not: false }]), cells: v.cells }));
}

/** A short name for a set, from what it asks for. Against other groups, only what sets it apart from the first of them. */
export function nameFor(answer: CellAnswer | null, where: unknown, others: { where: unknown }[] = []): string {
  const mine = clausesOf(where) ?? [];
  const key = (c: Clause) => JSON.stringify([c.field, c.not, [...c.any].sort(), c.min ?? null, c.max ?? null]);
  const theirs = new Set((clausesOf(others[0]?.where) ?? []).map(key));
  const apart = others.length ? mine.filter((c) => !theirs.has(key(c))) : mine;
  const said = (apart.length ? apart : mine).map((c) => `${c.not ? "not " : ""}${clauseText(answer, c)}`).join(", ");
  const name = cap(said || "All cells");
  return name.length > 42 ? `${name.slice(0, 40).trimEnd()}…` : name;
}

// ── the check ────────────────────────────────────────────────────────────────

export interface Finding {
  kind: "differs" | "no_shared_study" | "shared_studies";
  field?: string;
  /** One or two sentences, in words. */
  text: string;
  /** How each group divides on the field, largest part first. */
  shares?: { name: string; parts: { label: string; pct: number }[] }[];
  /** What would remove it: a condition to add to every group. */
  fix?: { label: string; clause: Clause };
}

/** Sample properties that can differ between groups without being the question. Cell type is left out: it is biology. */
const CHECKED = ["tissue", "assay", "sex", "perturbation", "donor_status", "sample_source", "suspension_type", "organism"];
/** Fields that describe the same thing at different grain: groups told apart by one are not reported as differing on another. */
const FAMILIES = [
  ["tissue", "tissue_group", "tissue_general"],
  ["disease", "disease_group", "donor_status"],
  ["sample_source", "tissue_type", "sample_kind", "cell_line"],
  ["assay", "assay_stated", "chemistry"],
  ["perturbation", "perturbation_type", "perturbation_agent", "perturbation_role", "perturbation_dose", "perturbation_duration"],
  ["design_factor", "design_level", "design_role", "contrast_group"],
  ["sex", "donor_sex"],
  ["ancestry", "donor_ancestry"],
];
/** Half the cells or more must record the field, in every group, before it is compared. */
const MIN_RECORDED = 0.5;
/** Largest difference in share between two groups that is let pass. */
const MAX_DIFFERENCE = 0.25;
/** A value counts as present in a group from this share up. */
const PRESENT = 0.1;

interface Split {
  name: string;
  recorded: number;
  share: Map<string, number>;
  label: Map<string, string>;
}

function splitOn(g: GroupData, field: string): Split {
  const known = (g.answer.facets[field] ?? []).filter((v) => v.cells > 0 && !isUnknown(v));
  const cells = known.reduce((n, v) => n + v.cells, 0);
  const total = g.answer.totals.cells || 1;
  return {
    name: g.name,
    recorded: cells / total,
    share: new Map(known.map((v) => [v.value, cells ? v.cells / cells : 0])),
    label: new Map(known.map((v) => [v.value, tidy(v.label ?? v.value)])),
  };
}

/** The fields the groups are told apart by: the comparison itself, which is never reported as a problem. */
export function contrastFields(groups: { where: unknown }[]): Set<string> {
  const per = groups.map((g) => {
    const m = new Map<string, string>();
    for (const c of clausesOf(g.where) ?? []) m.set(`${c.not ? "!" : ""}${c.field}`, JSON.stringify([[...c.any].sort(), c.min ?? null, c.max ?? null]));
    return m;
  });
  const out = new Set<string>();
  for (const m of per) for (const [k, v] of m) if (per.some((o) => o.get(k) !== v)) out.add(k.replace(/^!/, ""));
  for (const family of FAMILIES) if (family.some((f) => out.has(f))) family.forEach((f) => out.add(f));
  return out;
}

const pct = (x: number): number => Math.round(x * 100);
/** What is kept when groups are matched on a value: "male cells", "cells from blood", "cells sequenced with 10x 3'". */
function kept(field: string, label: string): string {
  if (field === "tissue") return `cells from ${label}`;
  if (field === "assay") return `cells sequenced with ${label}`;
  if (field === "perturbation") return label === "control" ? "untreated controls" : `${label} cells`;
  if (field === "donor_status") return `${label} donors`;
  if (field === "organism") return `${label} cells`;
  return `${label} ${field === "sex" ? "cells" : "samples"}`;
}
const list = (xs: string[]): string => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * What differs between the groups besides what they are compared on. A field is reported when the groups' cells divide
 * differently on it; when one value is well represented in every group, keeping only that value is offered as the fix.
 * Groups that share no study are reported too: then a difference between laboratories looks like a difference between groups.
 */
export function checkGroups(groups: GroupData[]): Finding[] {
  if (groups.length < 2 || groups.some((g) => g.answer.totals.cells === 0)) return [];
  const contrast = contrastFields(groups);
  const out: Finding[] = [];

  // studies in common
  const complete = groups.every((g) => g.answer.studies.length >= g.answer.totals.studies);
  const sets = groups.map((g) => new Set(g.answer.studies.map((s) => s.gse_id)));
  const shared = [...sets[0]].filter((id) => sets.every((s) => s.has(id)));
  if (complete && !contrast.has("study")) {
    if (shared.length === 0)
      out.push({
        kind: "no_shared_study",
        text: "No study has every group, so lab effects can look like group effects. Correct for study.",
      });
    else if (sets.some((s) => s.size > shared.length))
      out.push({
        kind: "shared_studies",
        field: "study",
        text: `${shared.length === 1 ? "One study has" : `${shared.length} studies have`} every group, collected and sequenced the same way.`,
        fix: shared.length <= 60 ? { label: shared.length === 1 ? "Keep only that study" : "Keep only those studies", clause: { field: "study", any: shared, not: false } } : undefined,
      });
  }

  for (const field of CHECKED) {
    if (contrast.has(field)) continue;
    const splits = groups.map((g) => splitOn(g, field));
    if (splits.some((s) => s.recorded < MIN_RECORDED || s.share.size === 0)) continue;
    const values = new Set(splits.flatMap((s) => [...s.share.keys()]));
    let worst = 0;
    for (let i = 0; i < splits.length; i++)
      for (let j = i + 1; j < splits.length; j++) {
        let d = 0;
        for (const v of values) d += Math.abs((splits[i].share.get(v) ?? 0) - (splits[j].share.get(v) ?? 0));
        worst = Math.max(worst, d / 2);
      }
    if (worst < MAX_DIFFERENCE) continue;
    const label = (v: string) => splits.find((s) => s.label.has(v))?.label.get(v) ?? v;
    const shares = splits.map((s) => ({ name: s.name, parts: [...s.share.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([v, x]) => ({ label: label(v), pct: pct(x) })).filter((part) => part.pct >= 1) }));
    const common = [...values].map((v) => ({ v, least: Math.min(...splits.map((s) => s.share.get(v) ?? 0)) })).filter((x) => x.least >= PRESENT).sort((a, b) => b.least - a.least);
    const name = fieldName(field);
    const told = shares.map((s) => `${s.name} is ${s.parts[0].pct}% ${s.parts[0].label}`);
    out.push({
      kind: "differs",
      field,
      text: `${cap(name)} differs: ${list(told)}.${common.length ? "" : ` No ${name} is common to every group.`}`,
      shares,
      fix: common.length ? { label: `Keep only ${kept(field, label(common[0].v))} in ${groups.length === 2 ? "both groups" : "every group"}`, clause: { field, any: [common[0].v], not: false } } : undefined,
    });
  }
  return out;
}

// ── natural contrasts ────────────────────────────────────────────────────────

/** A comparison the answer itself suggests: its cells split into healthy and diseased donors, or into untreated and treated. */
export interface NaturalContrast {
  /** The button: "Compare healthy vs idiopathic pulmonary fibrosis". */
  label: string;
  /** The field the sides differ on. */
  field: string;
  /** Reference side first. `cells` is set when the answer already says. */
  groups: GroupDraft[];
}

const HEALTHY_TERM = "PATO:0000461";
const facetCells = (answer: CellAnswer, field: string, value: string): number => answer.facets[field]?.find((v) => v.value === value)?.cells ?? 0;

/**
 * The one-click comparisons an answer offers. A question about one disease is compared with healthy donors; an answer that holds
 * both healthy and diseased donors is split into healthy and its largest disease; one that holds untreated and treated samples is
 * split into those. Everything else the question asked for is kept in both groups.
 */
export function naturalContrasts(answer: CellAnswer, clauses: Clause[]): NaturalContrast[] {
  if (answer.totals.cells === 0) return [];
  const out: NaturalContrast[] = [];
  const pinned = (field: string) => clauses.some((c) => c.field === field && !c.not);
  const plus = (rest: Clause[], field: string, value: string): unknown => whereOf([...rest.filter((c) => !(c.field === field && !c.not)), { field, any: [value], not: false }]);
  const disease = clauses.find((c) => (c.field === "disease" || c.field === "disease_group") && !c.not && c.any.length === 1 && c.any[0] !== HEALTHY_TERM);
  if (disease && !pinned("donor_status")) {
    const rest = clauses.filter((c) => c !== disease);
    const label = labelOf(answer, disease.field, disease.any[0]);
    const name = cap(label);
    out.push({
      label: `Compare healthy vs ${label}`,
      field: "donor_status",
      groups: [
        { name: "Healthy", where: plus(rest, "donor_status", "healthy") },
        { name, where: answer.query.where, cells: answer.totals.cells },
      ],
    });
  } else if (!disease && !pinned("donor_status") && !pinned("disease") && !pinned("disease_group")) {
    const healthy = facetCells(answer, "donor_status", "healthy");
    const top = (answer.facets.disease ?? []).find((v) => v.cells > 0 && v.value !== HEALTHY_TERM && !isUnknown(v));
    if (healthy > 0 && top) {
      const label = tidy(top.label ?? top.value);
      const name = cap(label);
      out.push({
        label: `Compare healthy vs ${label}`,
        field: "donor_status",
        groups: [
          { name: "Healthy", where: plus(clauses, "donor_status", "healthy"), cells: healthy },
          { name, where: plus(clauses, "disease", top.value), cells: top.cells },
        ],
      });
    }
  }
  if (!pinned("perturbation")) {
    const control = facetCells(answer, "perturbation", "control");
    const treated = facetCells(answer, "perturbation", "treated");
    if (control > 0 && treated > 0)
      out.push({
        label: "Compare untreated vs treated",
        field: "perturbation",
        groups: [
          { name: "Untreated", where: plus(clauses, "perturbation", "control"), cells: control },
          { name: "Treated", where: plus(clauses, "perturbation", "treated"), cells: treated },
        ],
      });
  }
  return out;
}
