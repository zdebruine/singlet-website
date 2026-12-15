/**
 * The first screen of the search page, counted ahead of time (scripts/atlas-snapshot.ts, at build) from the same atlas the page
 * loads: every field's values with every box checked, the cell-type tree, ages and the largest studies. The page paints from it
 * at once and swaps in the live atlas when it arrives, so it opens whole rather than empty.
 */
import { Cube, noChoices, type Recount, type StudyRow, type Value } from "./cube";
import type { AtlasWire } from "./atlas-decode";
import { acyclicParents } from "../../functions/_shared/cells/ct-tree";

export interface Snapshot {
  built_at: string;
  index_version: string;
  cells: number;
  samples: number;
  studies: number;
  fields: Record<string, Value[]>;
  cell_types: { label: string; parent: number }[];
  ctOwn: number[];
  age: Recount["age"];
  year?: Recount["year"];
  /** the examples the atlas answered when the page was built (src/lib/examples.ts) */
  examples?: string[];
  studyRows: StudyRow[];
  nStudyRows: number;
}

/** The snapshot of an atlas, with every box checked. */
export function makeSnapshot(atlas: AtlasWire, studyRows = 100): Snapshot {
  const cube = new Cube(atlas as never);
  const rc = cube.recount(noChoices());
  const rows = [...rc.studyRows].sort((a, b) => b.cells - a.cells);
  return {
    built_at: atlas.built_at,
    index_version: atlas.index_version,
    cells: rc.cells,
    samples: rc.samples,
    studies: rc.studies,
    fields: Object.fromEntries(Object.entries(rc.fields).map(([k, vs]) => [k, vs.filter((v) => v.cells > 0).map((v) => ({ ...v, cells: Math.round(v.cells) }))])),
    cell_types: atlas.cell_types.map((t) => ({ label: t.label, parent: t.parent })),
    ctOwn: Array.from(rc.ctOwn, Math.round),
    age: rc.age,
    year: rc.year,
    studyRows: rows.slice(0, studyRows).map((r) => ({ ...r, authors: null })),
    nStudyRows: rows.length,
  };
}

/** What the panels need of a cube, from a snapshot: the cell-type tree and a recount with every box checked. */
export interface TreeSource {
  w: { cell_types: { label: string; parent: number }[] };
  ctKids: Map<number, number[]>;
  ctParent: Int32Array;
  subtree(i: number): number[];
}

export function snapshotView(s: Snapshot): { tree: TreeSource; rc: Recount } {
  const ctParent = acyclicParents(s.cell_types);
  const ctKids = new Map<number, number[]>();
  ctParent.forEach((p, i) => ctKids.set(p, [...(ctKids.get(p) ?? []), i]));
  const ctOwn = Float64Array.from(s.ctOwn);
  const ctTree = Float64Array.from(s.ctOwn);
  const post: number[] = [];
  const walk = (k: number) => {
    for (const c of ctKids.get(k) ?? []) walk(c);
    if (k >= 0) post.push(k);
  };
  walk(-1);
  for (const k of post) if (ctParent[k] >= 0) ctTree[ctParent[k]] += ctTree[k];
  const tree: TreeSource = {
    w: { cell_types: s.cell_types },
    ctKids,
    ctParent,
    subtree(i) {
      const out: number[] = [];
      const go = (k: number) => {
        out.push(k);
        for (const c of ctKids.get(k) ?? []) go(c);
      };
      go(i);
      return out;
    },
  };
  const rc: Recount = { cells: s.cells, samples: s.samples, studies: s.studies, fields: s.fields, ctOwn, ctTree, studyRows: s.studyRows, age: s.age, year: s.year ?? { lo: [], cells: [], min: 0, max: 0, known: 0, unknown: 0 }, perSample: new Float64Array(0), ms: 0 };
  return { tree, rc };
}
