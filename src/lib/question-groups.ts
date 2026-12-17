/**
 * The two groups a question was read into (/api/cells `question.groups`, functions/_shared/cells/nl-compare.ts), as the search page's
 * comparison: each group's samples (its filter, checked on the atlas the page holds) and a name. The page then shows, keeps and
 * downloads them as it does an example's groups or a recurring contrast's sides.
 */
import { whereToChoices, type FilterInfo } from "./choices";
import { noChoices, type Choices, type Cube } from "./cube";
import type { Comparison, FindAnswer } from "./find-api";

export interface ReadGroup {
  name: string;
  where: unknown;
  source?: "question" | "control";
  counts?: { cells: number; samples: number; studies: number; donors: number };
  filters?: FilterInfo[];
}

export const groupsOf = (a: FindAnswer | undefined): { a: ReadGroup; b: ReadGroup } | null => (a?.question as { groups?: { a: ReadGroup; b: ReadGroup } } | undefined)?.groups ?? null;

/** The samples of a filter with at least one matching cell on the page's atlas. */
function samplesOf(cube: Cube, g: ReadGroup): string[] {
  const { choices } = whereToChoices(g.where, g.filters ?? [], cube);
  const rc = cube.recount(choices);
  const gsms: string[] = [];
  rc.perSample.forEach((n, i) => n > 0 && gsms.push(cube.w.samples.gsm[i]));
  return gsms;
}

/** The comparison a question asked for, or undefined when it asked for one set of cells. */
export function readComparison(cube: Cube | null, answer: FindAnswer | undefined): Comparison | undefined {
  const g = groupsOf(answer);
  if (!cube || !g) return undefined;
  return { groups: [g.a, g.b].map((x) => ({ name: x.name, gsms: samplesOf(cube, x), where: x.where })) };
}

type Leafish = { field?: string };
const top = (e: unknown): unknown[] => (!e ? [] : typeof e === "object" && e && "and" in e ? (e as { and: unknown[] }).and : [e]);

/** The boxes a comparison checks: the filters both groups share (the rest is in which samples each group keeps). */
export function sharedChoices(cube: Cube, answer: FindAnswer, keep: Set<number> | null): { choices: Choices; unplaced: string[] } {
  const g = groupsOf(answer);
  if (!g) return { choices: noChoices(), unplaced: [] };
  const kb = new Set(top(g.b.where).map((x) => JSON.stringify(x)));
  const common = top(g.a.where).filter((x) => kb.has(JSON.stringify(x)) && !!(x as Leafish).field);
  const r = whereToChoices(common.length === 1 ? common[0] : common.length ? { and: common } : null, answer.filters as FilterInfo[], cube);
  return { choices: { ...r.choices, keep }, unplaced: r.unplaced };
}
