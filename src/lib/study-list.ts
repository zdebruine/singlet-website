/**
 * The studies an answer comes from, as the search page lists them (docs/LANDING.md, "One search for cells and studies"). A study
 * is a row; what matched inside it is a tag: "N cells match" for one set of cells, or one colored tag per group when groups are
 * kept. A study that holds every group is a comparison made inside one laboratory, the cleanest kind, and can be put first.
 */
import type { CellAnswer } from "@/integrations/api/cells";

export interface StudyTag {
  /** index of the group (its color), or -1 for the one set of cells */
  group: number;
  label: string;
  cells: number;
  samples: number;
}

export interface StudyHit {
  gse: string;
  /** cells that match, over every tag */
  cells: number;
  tags: StudyTag[];
  /** holds every group (two or more) */
  complete: boolean;
  /** found by its accession or its title rather than by its cells */
  named?: "accession" | "title";
}

export type StudySort = "cells" | "within";

/** One row per study for one set of cells. */
export function answerRows(answer: CellAnswer): StudyHit[] {
  return answer.studies.map((s) => ({ gse: s.gse_id, cells: s.cells, complete: false, tags: [{ group: -1, label: "match", cells: s.cells, samples: s.samples }] }));
}

/** One row per study that any group has cells in, with a tag for each group it holds. */
export function groupRows(groups: { name: string }[], answers: (CellAnswer | undefined)[]): StudyHit[] {
  const rows = new Map<string, StudyHit>();
  groups.forEach((g, i) => {
    for (const s of answers[i]?.studies ?? []) {
      const row = rows.get(s.gse_id) ?? rows.set(s.gse_id, { gse: s.gse_id, cells: 0, tags: [], complete: false }).get(s.gse_id)!;
      row.cells += s.cells;
      row.tags.push({ group: i, label: g.name, cells: s.cells, samples: s.samples });
    }
  });
  const out = [...rows.values()];
  for (const r of out) r.complete = groups.length > 1 && r.tags.length === groups.length;
  return out;
}

/** Studies found by name go first, in the order they were found; studies with no matching cells are added for them. */
export function withNamed(rows: StudyHit[], named: { gse: string; how: "accession" | "title" }[]): StudyHit[] {
  const seen = new Set(named.map((n) => n.gse));
  const first = named.map((n) => ({ ...(rows.find((r) => r.gse === n.gse) ?? { gse: n.gse, cells: 0, tags: [], complete: false }), named: n.how }));
  return [...first, ...rows.filter((r) => !seen.has(r.gse))];
}

/** Most matching cells first; or studies holding every group first (then most groups), each by cells. Named studies stay on top. */
export function sortRows(rows: StudyHit[], sort: StudySort): StudyHit[] {
  const named = rows.filter((r) => r.named);
  const rest = rows.filter((r) => !r.named);
  const by = sort === "within" ? (a: StudyHit, b: StudyHit) => Number(b.complete) - Number(a.complete) || b.tags.length - a.tags.length || b.cells - a.cells : (a: StudyHit, b: StudyHit) => b.cells - a.cells;
  return [...named, ...rest.sort(by)];
}

/** Accessions written in a question: "GSE136831", "gse 136831" is not one. */
export const accessionsIn = (q: string | null): string[] => [...new Set((q ?? "").match(/\bGSE\d{3,}\b/gi)?.map((a) => a.toUpperCase()) ?? [])];

/** The question without its accessions, or null when nothing else is left. */
export const withoutAccessions = (q: string | null): string | null => (q ?? "").replace(/\bGSE\d{3,}\b/gi, " ").replace(/[\s,;]+/g, " ").trim() || null;

/** Keywords as the study search reports them. */
interface Keyword {
  term: string;
  status: string;
  hits: string[];
}

/** A study search result is a match by name when every word of the question is in its title, or it is the accession asked for. */
export function namedMatches(rows: { gse_id: string; match?: { keywords?: Keyword[] } | null }[], q: string | null, max = 3): { gse: string; how: "accession" | "title" }[] {
  const accs = accessionsIn(q);
  const out: { gse: string; how: "accession" | "title" }[] = accs.filter((a) => rows.some((r) => r.gse_id === a)).map((gse) => ({ gse, how: "accession" as const }));
  if (withoutAccessions(q))
    for (const r of rows) {
      const kw = r.match?.keywords ?? [];
      if (out.length >= max + accs.length) break;
      if (kw.length >= 2 && kw.every((k) => k.status === "hit" && k.hits.includes("title")) && !out.some((o) => o.gse === r.gse_id)) out.push({ gse: r.gse_id, how: "title" });
    }
  return out;
}
