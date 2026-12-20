/**
 * Whole studies, filtered on the user's own computer (owner decision 2026-12-19; singlet-agents docs/DOWNLOADS_PROPOSAL_2026-12-19.md).
 *
 * The page no longer asks the server to pick cells. It names the samples that hold matching cells (whole sample files download free
 * from data.singlet.bio and are cached by the packages), and writes the filter that keeps the matching cells as code: Python, R, or a
 * request for an assistant that runs code on the user's computer (Claude Code, Codex, Cursor). Sample-level choices (tissue, disease,
 * study, ...) are already settled by which samples are named; only cell-level choices (cell type, sex, ancestry, UMIs, genes) become
 * code. Studies are capped per day: LIMITS.studiesPerDay.
 */
import type { Choices, Cube } from "./cube";
import type { Take } from "./plan";
import { groupSlugs } from "./plan";
import { BYTES_PER_CELL, type CellFilter, type LocalGroup, type LocalPlan } from "../../functions/_shared/local-code";

export * from "../../functions/_shared/local-code";

function cellFilter(cube: Cube, c: Choices): CellFilter {
  const w = cube.w;
  const f: CellFilter = { typesIn: [], typesOut: [], typesNone: true, sex: null, ancestry: null, umi: c.umi ? [c.umi[0], c.umi[1]] : null, genes: c.genes ? [c.genes[0], c.genes[1]] : null };
  const ctOut = c.out.cell_type;
  if (ctOut?.size) {
    const kept = (i: number) => !ctOut.has(i);
    const named = (i: number) => ({ id: w.cell_types[i].id as string, label: w.cell_types[i].label });
    const roots: number[] = [];
    w.cell_types.forEach((t, i) => {
      if (t.id === null) f.typesNone = kept(i);
      else if (kept(i) && !(t.parent >= 0 && kept(t.parent))) roots.push(i);
    });
    const under = (i: number): boolean => {
      for (let p = w.cell_types[i].parent; p >= 0; p = w.cell_types[p].parent) if (roots.includes(p)) return true;
      return false;
    };
    f.typesIn = roots.map(named);
    f.typesOut = w.cell_types.map((t, i) => i).filter((i) => w.cell_types[i].id !== null && !kept(i) && under(i)).map(named);
  }
  const sexOut = c.out.sex;
  if (sexOut?.size) f.sex = { values: w.sexes.map((s, i) => ({ s, i })).filter((x) => x.i > 0 && !sexOut.has(x.i)).map((x) => x.s), none: !sexOut.has(0) };
  const ancOut = c.out.ancestry;
  if (ancOut?.size)
    f.ancestry = {
      values: w.ancestries.map((a, i) => ({ a, i })).filter((x) => x.i > 0 && x.a.id && !ancOut.has(x.i)).map((x) => ({ id: x.a.id as string, label: x.a.label })),
      none: !ancOut.has(0),
    };
  return f;
}


/** The studies and samples a selection (or a comparison's groups) needs, within the day's study cap. */
export function planLocal(cube: Cube, takes: Take[], cap: number): LocalPlan {
  const S = cube.nSamples;
  const size = cube.sampleSize();
  const study = cube.w.samples.study;
  const byStudy = new Map<number, { cells: number; samples: Set<number> }>();
  for (let i = 0; i < S; i++) {
    const n = Math.max(0, ...takes.map((t) => t.t.perSample[i] ?? 0));
    if (n <= 0) continue;
    const e = byStudy.get(study[i]) ?? { cells: 0, samples: new Set<number>() };
    e.cells += n;
    e.samples.add(i);
    byStudy.set(study[i], e);
  }
  const ranked = [...byStudy.entries()].sort((a, b) => b[1].cells - a[1].cells || (cube.w.studies[a[0]].gse < cube.w.studies[b[0]].gse ? -1 : 1));
  const taken = ranked.slice(0, cap);
  const left = ranked.slice(cap);
  const inStudy = new Set(taken.map(([s]) => s));
  const gsm = cube.w.samples.gsm;
  const slugs = groupSlugs(takes.map((t) => t.name));
  const groups: LocalGroup[] = takes.map((t, g) => {
    const xs: number[] = [];
    let cells = 0;
    for (let i = 0; i < S; i++)
      if ((t.t.perSample[i] ?? 0) > 0 && inStudy.has(study[i])) {
        xs.push(i);
        cells += t.t.perSample[i];
      }
    return { name: takes.length > 1 ? t.name : null, slug: takes.length > 1 ? slugs[g] : null, samples: xs.map((i) => gsm[i]).sort(), cells: Math.round(cells), filter: cellFilter(cube, t.choices) };
  });
  const sampleIdx = [...new Set(taken.flatMap(([, e]) => [...e.samples]))];
  const studies = taken.map(([s, e]) => ({ gse: cube.w.studies[s].gse, cells: Math.round(e.cells), samples: e.samples.size, bytes: [...e.samples].reduce((a, i) => a + size[i] * BYTES_PER_CELL, 0) }));
  return {
    groups,
    studies,
    samples: sampleIdx.map((i) => gsm[i]).sort(),
    cells: groups.reduce((a, g) => a + g.cells, 0),
    bytes: studies.reduce((a, s) => a + s.bytes, 0),
    over: { studies: left.length, cells: Math.round(left.reduce((a, [, e]) => a + e.cells, 0)) },
    cap,
    of: ranked.length,
  };
}

