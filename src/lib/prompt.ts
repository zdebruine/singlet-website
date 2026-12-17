/**
 * The prompt the search page offers for an assistant with the singlet connector: the cells in words, with no filter syntax, saying
 * everything that decides which cells they are (each field's chosen values, the studies and samples named by accession, ages and
 * years as ranges, the per-cell ranges), how many to take and how they are drawn. Pure.
 */
import { valueNames } from "./choices";
import { AGE_TOP, FIELDS, NONE, type Choices, type Cube, type Recount } from "./cube";

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const orList = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);

/** A number of years as words: whole years, or weeks after fertilization before birth. */
function age(v: number): string {
  if (v < 0) return `week ${Math.round((v * 365.25) / 7 + 38)} after fertilization`;
  const r = Math.round(v * 100) / 100;
  return `${r}`;
}

/** An age range in words, its top just under an edge read as "under" that edge. */
export function ageRange([lo, hi]: [number, number]): string {
  const under = Math.abs(hi - Math.round(hi)) > 0 && Math.abs(hi - Math.round(hi)) < 1e-3;
  const top = under ? `under ${age(Math.round(hi))}` : age(hi);
  if (hi >= AGE_TOP - 1) return lo < 0 ? `age from ${age(lo)} on` : `donor age ${age(lo)} years and over`;
  if (lo < 0 || hi < 0) return `age from ${age(lo)} to ${top}${hi >= 0 ? " years" : ""}`;
  return `donor age from ${age(lo)} to ${top} years`;
}

/**
 * Cell types in words, exact for any mix of boxes: whole branches kept ("T cell, with the types under it") and calls kept without
 * their finer types ("cells called lymphocyte and nothing finer"), or the same for what is left out, whichever names fewer. Every cell
 * has a call, so there is no "not recorded".
 */
export function cellTypeSentence(cube: Cube, o: Set<number>): string | null {
  // 1: the whole branch is kept, -1: the whole branch is left out, 0: mixed
  const whole = new Map<number, number>();
  const walk = (k: number): number => {
    let s = o.has(k) ? -1 : 1;
    for (const ch of cube.ctKids.get(k) ?? []) if (walk(ch) !== s) s = 0;
    whole.set(k, s);
    return s;
  };
  const roots = cube.ctKids.get(-1) ?? [];
  for (const r of roots) walk(r);
  if (roots.every((r) => whole.get(r) === 1)) return null;
  if (roots.every((r) => whole.get(r) === -1)) return "cell type: none at all (nothing matches)";
  const top = (want: number) => [...whole].filter(([k, s]) => s === want && (cube.ctParent[k] < 0 || whole.get(cube.ctParent[k]) !== want)).map(([k]) => k);
  const lab = (k: number) => cube.label("cell_type", k);
  const words = (branches: number[], calls: number[]) => {
    const b = branches.length ? `${orList(branches.map(lab))} (${branches.length > 1 ? "each " : ""}with the types under it)` : "";
    const c = calls.length ? `cells called ${orList(calls.map(lab))} and nothing finer` : "";
    return [b, c].filter(Boolean).join(", or ");
  };
  const mixed = [...whole].filter(([, s]) => s === 0).map(([k]) => k);
  const inB = top(1);
  const inC = mixed.filter((k) => !o.has(k));
  const outB = top(-1);
  const outC = mixed.filter((k) => o.has(k));
  return inB.length + inC.length <= outB.length + outC.length ? `cell type: only ${words(inB, inC)}` : `cell type: anything except ${words(outB, outC)}`;
}

/** Each choice as a sentence, in the page's field order. */
export function choiceSentences(cube: Cube, c: Choices): string[] {
  const out: string[] = [];
  for (const f of FIELDS) {
    const o = c.out[f.key];
    if (!o?.size) continue;
    const vals = valueNames(cube, f.key);
    if (![...o].some((k) => vals.some((v) => v.key === k))) continue;
    if (f.key === "cell_type") {
      const s = cellTypeSentence(cube, o);
      if (s) out.push(s);
      continue;
    }
    const name = f.title.toLowerCase();
    const isNone = (k: number) => k === NONE || (f.key === "ancestry" && k === 0);
    const kept = vals.filter((v) => !o.has(v.key) && !isNone(v.key)).map((v) => v.key);
    const dropped = vals.filter((v) => o.has(v.key) && !isNone(v.key)).map((v) => v.key);
    const lab = (k: number) => cube.label(f.key, k);
    const noneOut = vals.some((v) => isNone(v.key) && o.has(v.key));
    if (f.key === "sex" || noneOut) {
      if (!kept.length) out.push(`no ${name} at all (nothing matches)`);
      else out.push(`${name}: only ${orList(kept.map(lab))}`);
    } else if (dropped.length) {
      out.push(`${name}: anything except ${orList(dropped.map(lab))} (samples where it is not recorded are included)`);
    }
  }
  if (c.studies.size) {
    const kept = cube.w.studies.filter((_, i) => !c.studies.has(i)).map((s) => s.gse);
    const dropped = cube.w.studies.filter((_, i) => c.studies.has(i)).map((s) => s.gse);
    out.push(kept.length <= dropped.length ? `only these studies: ${list(kept)}` : `every study except ${list(dropped)}`);
  }
  if (c.keep) out.push(`only these samples: ${list(cube.w.samples.gsm.filter((_, i) => c.keep!.has(i)))}`);
  if (c.age) out.push(`${ageRange(c.age)}${c.noAge ? "" : ", plus samples with no recorded age"}`);
  else if (c.noAge) out.push("only samples with a recorded age");
  if (c.year) out.push(c.year[0] === c.year[1] ? `studies made public on GEO in ${c.year[0]}` : `studies made public on GEO from ${c.year[0]} to ${c.year[1]}`);
  if (c.umi) out.push(`UMIs per cell from ${fmt(c.umi[0])} to ${fmt(c.umi[1])}`);
  if (c.genes) out.push(`genes per cell from ${fmt(c.genes[0])} to ${fmt(c.genes[1])}`);
  if (c.low) out.push("including samples below the QC bar (include_low_qc)");
  return out;
}

export interface PromptOpts {
  /** cells to take */
  amount: number;
  groups?: { name: string; gsms: string[] }[];
  equal?: boolean;
}

/** The whole prompt. */
export function promptFor(cube: Cube, c: Choices, rc: Recount, o: PromptOpts): string {
  const said = choiceSentences(cube, c);
  const which = said.length ? ["Which cells, from the atlas's approved samples:", ...said.map((s) => `- ${s}`)] : ["Which cells: every cell of the atlas's approved samples."];
  const all = o.amount >= rc.cells;
  const how = all
    ? `How many: all ${fmt(rc.cells)} of them.`
    : `How many: ${fmt(o.amount)} of them, a uniform random sample: every one of these cells equally likely to be chosen, across studies, with no minimum per study.`;
  const groups = o.groups?.length ? [`Keep the groups apart: ${o.groups.map((g) => `${g.name} (${list(g.gsms)})`).join(" versus ")}${o.equal ? ", with equal numbers of cells" : ""}.`] : [];
  return [
    "Using the singlet connector, get cells from the singlet.bio atlas.",
    "",
    ...which,
    "",
    `That should come to ${fmt(rc.cells)} cells in ${fmt(rc.samples)} ${rc.samples === 1 ? "sample" : "samples"} from ${fmt(rc.studies)} ${rc.studies === 1 ? "study" : "studies"}.`,
    how,
    ...groups,
    "",
    "Save them to an AnnData file (.h5ad). Then give me a summary in the chat: the number of cells, samples and studies; the composition by cell type, tissue, disease, sex and ancestry; and key QC metrics (median UMIs and genes per cell, and mitochondrial fraction).",
  ].join("\n");
}

/** One comparison in words, for the prompt: each group's name, its choices as sentences and its cells. */
export interface SaidContrast {
  a: { name: string; c: Choices; cells: number };
  b: { name: string; c: Choices; cells: number };
}

/** The prompt for comparisons: what holds for every group, then each comparison's two groups, kept apart. */
export function contrastPrompt(cube: Cube, shared: Choices, xs: SaidContrast[], o: { amount: number; equal: boolean }): string {
  const common = choiceSentences(cube, shared);
  const group = (letter: string, g: SaidContrast["a"]) => [`- Group ${letter}, "${g.name}" (${fmt(g.cells)} cells):`, ...choiceSentences(cube, g.c).map((s) => `  - ${s}`)];
  return [
    `Using the singlet connector, compare groups of cells from the singlet.bio atlas.`,
    "",
    ...(common.length ? ["These hold for every group:", ...common.map((s) => `- ${s}`), ""] : []),
    ...xs.flatMap((x, i) => [xs.length > 1 ? `Comparison ${i + 1}:` : "The two groups:", ...group("A", x.a), ...group("B", x.b), ""]),
    `How many: about ${fmt(o.amount)} cells for ${xs.length > 1 ? "each comparison" : "both groups together"}${o.equal ? ", the same number from each group" : ""}.`,
    "",
    "Keep the groups apart in an AnnData file (.h5ad) with a column that names each cell's group. Check which studies hold both groups, and compare inside those studies first, with samples as the replicates. Then give me a summary in the chat: the cells, samples, donors and studies in each group, how the groups differ in composition and quality, and the genes that change most.",
  ].join("\n");
}
