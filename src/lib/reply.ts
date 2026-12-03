/**
 * What the search says back: the question as it was read, in a sentence, and a few facts about what came back, so a
 * visitor can see at a glance that the cells are the ones they asked for. Everything here is composed from the
 * answer itself; nothing is generated, so nothing can be made up.
 */
import { clausesOf, fieldName, isUnknown, labelOf, rangeText, tidy, type CellAnswer, type Clause } from "@/integrations/api/cells";

const or = (xs: string[]): string => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "T cell" -> "T cells", "monocyte" -> "monocytes". */
export function plural(label: string): string {
  if (/(cells|s)$/i.test(label)) return label;
  if (/[^aeiou]y$/i.test(label)) return `${label.slice(0, -1)}ies`;
  return `${label}s`;
}

const names = (answer: CellAnswer | null, c: Clause): string[] => c.any.map((v) => labelOf(answer, c.field, v));

/** One condition as the end of a sentence about cells: "from blood", "in COVID-19", "from donors aged 70 and over". */
function tail(answer: CellAnswer | null, c: Clause): string {
  const what = or(names(answer, c));
  switch (c.field) {
    case "tissue":
    case "tissue_group":
      return `from ${what}`;
    case "disease":
    case "disease_group":
      return `in ${what}`;
    case "donor_status":
      return c.any.includes("healthy") ? "from healthy donors" : "from donors with a recorded disease";
    case "development_stage":
      return `at the ${what}`;
    case "age_years":
      return `from donors aged ${rangeText(c)}`;
    case "perturbation":
      return c.any.includes("treated") ? "after a treatment" : c.any.includes("control") ? "from untreated controls" : "with a genetic perturbation";
    case "assay":
    case "chemistry":
      return `sequenced with ${what}`;
    case "ancestry":
      return `of ${what} ancestry`;
    case "study":
      return c.any.length === 1 ? `from study ${what}` : `from ${c.any.length} chosen studies`;
    default:
      return `with ${fieldName(c.field)} ${c.min != null || c.max != null ? rangeText(c) : what}`;
  }
}

/** The whole filter as a phrase: "female human T cells from blood, in COVID-19, from donors aged 70 and over". */
export function describeCells(answer: CellAnswer | null, clauses: Clause[]): string {
  const yes = clauses.filter((c) => !c.not);
  const no = clauses.filter((c) => c.not);
  const types = yes.filter((c) => c.field === "cell_type").flatMap((c) => names(answer, c).map(plural));
  const sexes = or(yes.filter((c) => c.field === "sex").flatMap((c) => names(answer, c)));
  const organisms = or(yes.filter((c) => c.field === "organism").flatMap((c) => names(answer, c)));
  const head = [sexes, organisms, types.length ? or(types) : "cells"].filter(Boolean).join(" ");
  const tails = yes.filter((c) => !["cell_type", "sex", "organism"].includes(c.field)).map((c) => tail(answer, c));
  const left = no.map((c) => `not ${c.field === "cell_type" ? or(names(answer, c).map(plural)) : tail(answer, c)}`);
  return [head, ...tails, ...left].join(", ").replace(/^([^,]+), (from|in|at) /, "$1 $2 ");
}

export interface Reply {
  /** "I read that as …" */
  read: string;
  /** Words of the question that were not used, when there were any that mattered. */
  unused: string[];
  /** A few facts about what came back, each a short sentence. */
  facts: string[];
}

/** Fields worth a sentence about how the cells divide, most telling first. */
const TELLING = ["donor_status", "disease", "sex", "tissue", "assay", "perturbation"];

/** How to say "62% of them are X" for a value of a field. */
function share(field: string, label: string, p: number): string {
  const share = `${p}%`;
  if (field === "sex") return `${share} are ${label}`;
  if (field === "donor_status") return `${share} are from ${label} donors`;
  if (field === "tissue") return `${share} are from ${label}`;
  if (field === "disease") return `${share} are from donors with ${label}`;
  if (field === "assay") return `${share} were sequenced with ${label}`;
  if (field === "perturbation") return `${share} are ${label === "control" ? "untreated controls" : label}`;
  return `${share} are ${label}`;
}

/** What the atlas cannot see: each field that was asked about and that most studies did not record. */
export function notRecorded(answer: CellAnswer): string[] {
  return (answer.unmapped ?? []).filter((u) => u.cells_share >= 0.5).map((u) => `${u.field === "donor_status" ? "Donor health" : cap(fieldName(u.field))} is recorded for ${Math.max(1, Math.round((1 - u.cells_share) * 100))}% of the atlas.`);
}

/** The reply to a question that found cells. */
export function replyTo(answer: CellAnswer): Reply {
  const clauses = clausesOf(answer.query.where) ?? [];
  const total = answer.totals.cells;
  const facts: string[] = [];

  // the cell types an ontology term brought with it
  const ct = answer.filters.find((f) => f.field === "cell_type");
  const under = (ct?.contributing ?? []).filter((v) => v.cells > 0);
  if (ct && (ct.terms_covered ?? 0) > 1 && under.length > 1) {
    const asked = or(ct.values.map((v) => plural(tidy(v.labels?.[0] ?? v.value))));
    facts.push(`${cap(asked)} include the more specific types under them: ${under.slice(0, 3).map((v) => tidy(v.label ?? v.value)).join(", ")}${under.length > 3 ? ` and ${under.length - 3} more` : ""}.`);
  }

  // how they divide on what was not asked for
  const pinned = new Set(clauses.filter((c) => !c.not).map((c) => c.field));
  const told: string[] = [];
  for (const field of TELLING) {
    if (pinned.has(field) || told.length >= 3) continue;
    const known = (answer.facets[field] ?? []).filter((v) => v.cells > 0 && !isUnknown(v));
    const cells = known.reduce((n, v) => n + v.cells, 0);
    if (!total || cells / total < 0.5 || !known.length) continue;
    const top = known[0];
    const p = Math.round((top.cells / cells) * 100);
    if (p < 100 || field === "sex" || field === "tissue") told.push(share(field, tidy(top.label ?? top.value), p));
  }
  if (told.length) facts.push(`Of the cells that say: ${told.join("; ")}.`);

  facts.push(...notRecorded(answer).map((s) => `${s} Cells whose study did not record it cannot match, so there may be more of these than are counted here.`));

  return {
    read: `I read that as ${describeCells(answer, clauses)}.`,
    unused: (answer.question?.unparsed ?? []).filter((w) => w.length > 2),
    facts,
  };
}

/** Why nothing matched, from what the search found when each condition was left out. */
export function whyEmpty(answer: CellAnswer): { filter: string; cells: number }[] {
  const clauses = clausesOf(answer.query.where) ?? [];
  const out: { filter: string; cells: number }[] = [];
  for (const r of answer.relaxations ?? []) {
    if (r.without <= 0) continue;
    const [field, value] = r.filter.split("=");
    const c = clauses.find((x) => x.field === field);
    out.push({ filter: c ? (c.min != null || c.max != null ? `age ${rangeText(c)}` : or(names(answer, c))) : (value ?? field).replace(/_/g, " "), cells: r.without });
  }
  return out.sort((a, b) => b.cells - a.cells);
}
