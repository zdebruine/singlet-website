/**
 * A contrast asked in words: the question is read by the same reader as the search page and search_cells (./nl.ts), with the vocabulary
 * only (build_contrast calls no model), into group a, group b and what to balance. The groups are the ones the search page and
 * search_cells show for the same question; buildContrast lists the other controls of group a beside them, ranked.
 */
import type { CellIndex } from "./atlas-index";
import { buildContrast, type ContrastRequest, type ContrastResult } from "./contrast";
import { parseCellQuestion, type NlParse } from "./nl";
import { QueryError, type Expr } from "./query";
import type { SampleFacts } from "./sample-facts";

export interface ContrastReading {
  q: string;
  readings: NlParse["readings"];
  unparsed: string[];
  groups: NlParse["groups"] | null;
  /** every comparison the question makes, when more than one */
  contrasts?: NonNullable<NlParse["contrasts"]>;
  notes: string[];
}

export function contrastFromQuestion(req: ContrastRequest, idx: CellIndex, facts: SampleFacts): { req: ContrastRequest; reading: ContrastReading | null } {
  if (!req.question || req.a) return { req, reading: null };
  const nl = parseCellQuestion(req.question, idx, facts);
  const reading: ContrastReading = { q: req.question, readings: nl.readings, unparsed: nl.unparsed, groups: nl.groups ?? null, ...(nl.contrasts ? { contrasts: nl.contrasts } : {}), notes: nl.notes };
  const and = (x: Expr | null, y: Expr | null): Expr | null => (x && y ? { and: [x, y] } : (x ?? y));
  if (nl.groups) {
    // group b as read (a control the reader made is the first stated control of contrast.ts suggestControls); the builder still ranks
    // every alternative under `controls`
    const b = and(nl.groups.b.where, req.b);
    const balance = req.balance ?? (Array.isArray(nl.balance) ? nl.balance.filter((f) => ["sex", "age_band", "donor"].includes(f)) : undefined);
    return { req: { ...req, a: nl.groups.a.where, b, names: req.names ?? [nl.groups.a.name, nl.groups.b.source === "control" ? "controls" : nl.groups.b.name], ...(balance?.length ? { balance } : {}) }, reading };
  }
  if (!nl.where) throw new QueryError(`Could not read a group from "${req.question}"${nl.unparsed.length ? `: ${nl.unparsed.map((w) => `"${w}"`).join(", ")} not placed` : ""}. Give \`a\` (and \`b\`) as filters.`);
  return { req: { ...req, a: nl.where }, reading };
}

/** The contrast for a request, read from its question when it has one: the one answer /api/cells/contrast and build_contrast give. */
export function contrastAnswer(req0: ContrastRequest, idx: CellIndex, facts: SampleFacts): ContrastResult & { reading?: ContrastReading } {
  const { req, reading } = contrastFromQuestion(req0, idx, facts);
  const r = buildContrast(req, idx, facts);
  if (!reading) return r;
  const said = reading.groups ? `"${reading.q}" was read as ${r.groups[0].name} vs ${r.groups[1].name}.` : `"${reading.q}" was read as group a.`;
  const more = reading.contrasts?.length ? ` It makes ${reading.contrasts.length} comparisons; this is the first. The others, as ready a and b: reading.contrasts.` : "";
  const unused = reading.unparsed.length ? ` Not used: ${reading.unparsed.join(", ")}.` : "";
  return { ...r, reading, notes: [said + more + unused, ...reading.notes, ...r.notes] };
}
