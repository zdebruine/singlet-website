/**
 * Makes the table the home page's experiment builder counts from (src/lib/home-design.ts), from the cube the search page counts
 * with. Kept apart from the counting so the home page does not load the cube's code. scripts/home-snapshot.ts runs it, by hand.
 */
import { valueNames } from "./choices";
import { noChoices, type Cube } from "./cube";
import type { DesignData, DesignField, DesignOption } from "./home-design";

const HEALTHY = "PATO:0000461";
const token = (name: string | null) => (name === null ? "-" : name.replace(/^([A-Za-z]+):(\w+)$/, "$1_$2").replace(/[%*]/g, (c) => (c === "%" ? "%25" : "%2A")));
/** The variables, in the order a design is read: what the sample is, whom it is from, what was done to it, how it was read. */
const VARIABLES: { field: string; title: string; none: string; terms?: string; say?: Record<string, string> }[] = [
  { field: "tissue_general", title: "organ", none: "not stated", terms: "tissue_general" },
  { field: "sample_source", title: "origin", none: "not stated", terms: "sample_source" },
  { field: "disease", title: "disease", none: "not stated", terms: "disease", say: { [HEALTHY]: "healthy" } },
  { field: "sex", title: "sex", none: "not called" },
  { field: "ancestry", title: "ancestry", none: "not called" },
  { field: "perturbation", title: "treatment", none: "not stated", say: { control: "control", treated: "treated", genetic: "genetic change" } },
  { field: "suspension_type", title: "cells or nuclei", none: "not stated", terms: "suspension_type", say: { cell: "cells", nucleus: "nuclei", na: "neither (spatial)" } },
  { field: "assay", title: "assay", none: "not stated", terms: "assay_efo" },
];

type Wire = { terms: Record<string, [string, string][]>; sexes: string[]; ancestries: { id: string | null; label: string }[]; samples: { study: number[] }; built_at: string; index_version: string };

/** The table, from the cube the search page counts with. */
export function makeDesign(cube: Cube): DesignData {
  const w = cube.w as unknown as Wire;
  const NONE = -1;
  const A = w.ancestries.length;
  const fields: DesignField[] = [];
  const stated: { codes: Int32Array[]; place: Map<number, number> }[] = [];
  for (const x of VARIABLES) {
    if (x.field === "sex") {
      fields.push({ field: "sex", title: x.title, cell: true, options: [{ label: x.none, tokens: w.sexes.filter((s) => s !== "female" && s !== "male") }, { label: "female", tokens: ["female"] }, { label: "male", tokens: ["male"] }] });
      continue;
    }
    if (x.field === "ancestry") {
      fields.push({ field: "ancestry", title: x.title, cell: true, options: w.ancestries.map((a, i) => (i === 0 ? { label: x.none, tokens: ["-"] } : { label: a.label.replace(/ ancestry$/, ""), tokens: [token(a.id)] })) });
      continue;
    }
    const label = new Map((x.terms ? (w.terms[x.terms] ?? []) : []).map(([id, l]) => [id, l]));
    const options: DesignOption[] = [{ label: x.none, tokens: ["-"] }];
    const place = new Map<number, number>([[NONE, 0]]);
    for (const v of valueNames(cube, x.field)) {
      if (v.name === null) continue;
      place.set(v.key, options.length);
      options.push({ label: x.say?.[v.name] ?? label.get(v.name) ?? v.name, tokens: [token(v.name)] });
    }
    fields.push({ field: x.field, title: x.title, options });
    stated.push({ codes: cube.sampleCodes[x.field], place });
  }
  const female = w.sexes.indexOf("female");
  const male = w.sexes.indexOf("male");
  // each sample's cells by called sex and ancestry
  const mixes: Map<number, number>[] = Array.from({ length: cube.nSamples }, () => new Map());
  const gone = cube.gone(noChoices());
  for (let r = 0; r < cube.n; r++) {
    const n = cube.cells[r];
    const i = cube.s[r];
    if (!(n > 0) || gone[i]) continue;
    const key = (cube.sex[r] === female ? 1 : cube.sex[r] === male ? 2 : 0) * A + cube.anc[r];
    mixes[i].set(key, (mixes[i].get(key) ?? 0) + n);
  }
  const intern = (list: number[][], at: Map<string, number>, v: number[]) => {
    const k = v.join(",");
    let i = at.get(k);
    if (i === undefined) {
      i = list.length;
      list.push(v);
      at.set(k, i);
    }
    return i;
  };
  const sets: number[][][] = stated.map(() => []);
  const setAt = stated.map(() => new Map<string, number>());
  const tuples: number[][] = [];
  const tupleAt = new Map<string, number>();
  const patterns: number[][] = [];
  const patternAt = new Map<string, number>();
  // study -> kind and mix -> [samples, cells for each part]
  const perStudy = new Map<number, Map<string, number[]>>();
  let samples = 0;
  let cells = 0;
  for (let i = 0; i < cube.nSamples; i++) {
    if (!mixes[i].size) continue;
    samples++;
    const tu = intern(tuples, tupleAt, stated.map((x, j) => intern(sets[j], setAt[j], [...new Set([...x.codes[i]].flatMap((c) => (c === NONE ? [] : [x.place.get(c)!])))].sort((p, q) => p - q))));
    const keys = [...mixes[i].keys()].sort((p, q) => p - q);
    const pa = intern(patterns, patternAt, keys);
    const st = w.samples.study[i];
    let mine = perStudy.get(st);
    if (!mine) perStudy.set(st, (mine = new Map()));
    let g = mine.get(`${tu},${pa}`);
    if (!g) mine.set(`${tu},${pa}`, (g = [tu, pa, 0, ...keys.map(() => 0)]));
    g[2]++;
    keys.forEach((k, j) => {
      g![3 + j] += mixes[i].get(k)!;
      cells += mixes[i].get(k)!;
    });
  }
  const groups = [...perStudy.keys()].sort((a, b) => a - b).map((st) => [...perStudy.get(st)!.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]).flat());
  // a value no sample has is left out of what the builder offers, by having no samples; the options keep their places
  return { built_at: w.built_at, index_version: w.index_version, samples, cells, studies: groups.length, fields, sets, tuples, patterns, mix: A, groups };
}
