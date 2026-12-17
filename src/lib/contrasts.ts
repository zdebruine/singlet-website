/**
 * Comparisons on the search page: two groups of cells, A against B. The filters in the bar hold for both groups; each group adds its
 * own, which replace the bar's for the same field. A question ("macrophages in lung cancer vs healthy donors"), an example with named
 * samples, a row of /contrasts and the Compare button all make the same thing. Pure: src/components/find/Contrasts.tsx draws it.
 */
import { LIMITS } from "../../functions/_shared/product-limits";
import { choiceParams, choicesFrom } from "./choice-link";
import { describeFields, valueNames, whereToChoices, type FilterInfo } from "./choices";
import { FIELDS, HEALTHY, noChoices, type Choices, type Cube, type Recount } from "./cube";
import type { Comparison, FindAnswer } from "./find-api";
import { noneKey } from "./filter-tree";

export interface Side {
  /** the name a question or an example gave it; otherwise it is named by what it sets */
  name?: string;
  c: Choices;
}
export interface Contrast {
  id: number;
  a: Side;
  b: Side;
}
export type SideKey = "a" | "b";

export const emptySide = (): Side => ({ c: noChoices() });
export const contrastLimit = (signedIn: boolean): number => (signedIn ? LIMITS.contrasts.signedIn : LIMITS.contrasts.signedOut);

/** Whether anything is chosen. */
export const hasChoices = (c: Choices): boolean => Object.values(c.out).some((s) => s.size) || c.studies.size > 0 || !!c.keep || !!c.age || !!c.year || !!c.noAge || c.low || !!c.umi || !!c.genes;

/** The cells of one group: what the bar sets, with the group's own filters in place of the bar's for the same field. */
export function merge(shared: Choices, side: Choices): Choices {
  const out = { ...shared.out };
  for (const [f, s] of Object.entries(side.out)) if (s.size) out[f] = s;
  return {
    ...shared,
    out,
    age: side.age ?? shared.age,
    noAge: side.age || side.noAge ? side.noAge : shared.noAge,
    year: side.year ?? shared.year,
    umi: side.umi ?? shared.umi,
    genes: side.genes ?? shared.genes,
    low: shared.low || side.low,
    studies: side.studies.size ? new Set([...shared.studies, ...side.studies]) : shared.studies,
    keep: side.keep && shared.keep ? new Set([...side.keep].filter((i) => shared.keep!.has(i))) : (side.keep ?? shared.keep),
  };
}

/** A group's name: the one it was given, or what sets it apart. */
export function sideName(cube: Cube, s: Side, fallback: string, rc?: Recount): string {
  if (s.name) return s.name;
  const words = describeFields(cube, s.c, 2, rc).map((w) => w.text);
  return words.join(", ") || fallback;
}

// ── making a comparison ─────────────────────────────────────────────────────

/** Fields that say the same kind of thing: they move to a group together, or the two groups would contradict the bar. */
const FAMILIES: string[][] = [
  ["perturbation", "perturbation_agent", "perturbation_type", "perturbation_role", "perturbation_dose", "perturbation_duration"],
  ["disease", "tumor_sample_type", "donor_status"],
  ["sex"],
  ["development_stage", "age"],
  ["tissue", "tissue_general"],
  ["sample_source"],
  ["suspension_type"],
  ["cell_line"],
  ["sorted"],
  ["ancestry"],
  ["cell_type"],
  ["assay", "assay_stated", "chemistry"],
  ["organism"],
];

const isSet = (c: Choices, f: string) => (f === "age" ? !!(c.age || c.noAge) : (c.out[f]?.size ?? 0) > 0);

/** Keep these values of a field, and no others. */
export function keepOnly(cube: Cube, field: string, keys: number[]): Choices {
  const c = noChoices();
  const want = new Set(keys);
  c.out[field] = new Set(valueNames(cube, field).map((v) => v.key).filter((k) => !want.has(k)));
  return c;
}

const keysNamed = (cube: Cube, field: string, names: string[]) => valueNames(cube, field).filter((v) => v.name !== null && names.includes(v.name)).map((v) => v.key);

/** The natural control of a group: healthy donors for a disease, control samples for a perturbation, adjacent normal for a tumor, the other sex. */
export function naturalControl(cube: Cube, a: Choices): Choices | null {
  const kept = (f: string) => valueNames(cube, f).filter((v) => v.key !== noneKey(cube, f) && !a.out[f]?.has(v.key)).map((v) => v.name ?? "");
  const only = (field: string, names: string[]): Choices | null => {
    const keys = keysNamed(cube, field, names);
    return keys.length ? keepOnly(cube, field, keys) : null;
  };
  if (FAMILIES[0].some((f) => isSet(a, f))) {
    if (isSet(a, "perturbation") && kept("perturbation").join() === "control") return only("perturbation", ["treated", "genetic"]);
    return only("perturbation", ["control"]);
  }
  if (isSet(a, "disease")) return kept("disease").join() === HEALTHY ? null : only("disease", [HEALTHY]);
  if (isSet(a, "tumor_sample_type")) return kept("tumor_sample_type").join() === "adjacent normal" ? null : only("tumor_sample_type", ["adjacent normal"]);
  if (isSet(a, "donor_status")) return kept("donor_status").join() === "healthy" ? only("donor_status", ["diseased"]) : only("donor_status", ["healthy"]);
  if (isSet(a, "sex")) {
    const k = kept("sex").join();
    return k === "female" ? only("sex", ["male"]) : k === "male" ? only("sex", ["female"]) : null;
  }
  if (isSet(a, "suspension_type")) {
    const k = kept("suspension_type").join();
    return k === "cell" ? only("suspension_type", ["nucleus"]) : k === "nucleus" ? only("suspension_type", ["cell"]) : null;
  }
  return null;
}

/** Fields taken out of a set of choices, and the choices without them. */
function take(c: Choices, fields: string[]): { taken: Choices; rest: Choices } {
  const taken = noChoices();
  const rest: Choices = { ...c, out: { ...c.out } };
  for (const f of fields) {
    if (f === "age") {
      taken.age = c.age;
      taken.noAge = c.noAge;
      rest.age = null;
      rest.noAge = false;
    } else if (c.out[f]?.size) {
      taken.out[f] = c.out[f];
      delete rest.out[f];
    }
  }
  return { taken, rest };
}

/**
 * Compare what is on the page: the filter that tells groups apart best (a perturbation, then a disease, ...) becomes A, the others stay
 * shared, and B starts as A's natural control. With nothing to compare yet, both groups start empty for the visitor to fill.
 */
export function startContrast(cube: Cube, shared: Choices, id: number): { shared: Choices; contrast: Contrast } {
  const fam = FAMILIES.find((fs) => fs.some((f) => isSet(shared, f)));
  if (!fam) return { shared, contrast: { id, a: emptySide(), b: emptySide() } };
  const { taken, rest } = take(shared, fam);
  return { shared: rest, contrast: { id, a: { c: taken }, b: { c: naturalControl(cube, taken) ?? noChoices() } } };
}

/** Another comparison beside the ones there: the same B (a control usually serves several groups), and an A to choose. */
export const nextContrast = (last: Contrast, id: number): Contrast => ({ id, a: emptySide(), b: { ...last.b } });

/** The bar's choices after the last comparison is removed: what A was stays on the page. */
export const endContrasts = (shared: Choices, last: Contrast): Choices => merge(shared, last.a.c);

/** The field the two groups differ by, to offer it again on the next comparison or on an empty group. */
export function contrastField(x: Contrast): string | null {
  for (const s of [x.a, x.b]) {
    const f = [...FIELDS.map((y) => y.key), "age"].find((k) => isSet(s.c, k));
    if (f) return f === "age" ? "development_stage" : f;
  }
  return null;
}

// ── from named samples, and from a question ─────────────────────────────────

/** Groups given as lists of samples (an example, a row of /contrasts). */
export function fromSamples(cube: Cube, cmp: Comparison, id: number): Contrast | null {
  const at = new Map(cube.w.samples.gsm.map((g, i) => [g, i]));
  const side = (g: Comparison["groups"][number]): Side => ({ name: g.name, c: { ...noChoices(), keep: new Set(g.gsms.flatMap((x) => at.get(x) ?? [])) } });
  return cmp.groups.length === 2 ? { id, a: side(cmp.groups[0]), b: side(cmp.groups[1]) } : null;
}

export interface ReadGroup {
  name: string;
  where: unknown;
  source?: "question" | "control";
  filters?: FilterInfo[];
}
type Pair = { a: ReadGroup; b: ReadGroup };

/** The comparisons a question was read into (/api/cells `question.contrasts`, or its one pair of `groups`). */
export function readPairs(a: FindAnswer | undefined): Pair[] {
  const q = a?.question as { groups?: Pair; contrasts?: Pair[] } | undefined;
  return q?.contrasts?.length ? q.contrasts : q?.groups ? [q.groups] : [];
}

const top = (e: unknown): unknown[] => (!e ? [] : typeof e === "object" && e && "and" in e ? (e as { and: unknown[] }).and : [e]);
const join = (xs: unknown[]): unknown => (xs.length === 0 ? null : xs.length === 1 ? xs[0] : { and: xs });

/** A question's comparisons as the page holds them: the filters every group has go in the bar, the rest on each group. */
export function fromAnswer(cube: Cube, answer: FindAnswer): { shared: Choices; contrasts: Contrast[]; unplaced: string[] } {
  const pairs = readPairs(answer);
  const wheres = pairs.flatMap((p) => [p.a, p.b]).map((g) => top(g.where));
  const sets = wheres.map((w) => new Set(w.map((x) => JSON.stringify(x))));
  const isShared = (x: unknown) => sets.every((s) => s.has(JSON.stringify(x)));
  const infos = [...(answer.filters as FilterInfo[]), ...pairs.flatMap((p) => [...(p.a.filters ?? []), ...(p.b.filters ?? [])])];
  const unplaced: string[] = [];
  const read = (xs: unknown[]): Choices => {
    const r = whereToChoices(join(xs), infos, cube);
    unplaced.push(...r.unplaced);
    return r.choices;
  };
  const shared = read((wheres[0] ?? []).filter(isShared));
  const side = (g: ReadGroup): Side => {
    const c = read(top(g.where).filter((x) => !isShared(x)));
    // a range of UMIs or genes is counted for the whole page at once, so it holds for both groups
    shared.umi ??= c.umi;
    shared.genes ??= c.genes;
    return { c: { ...c, umi: null, genes: null } };
  };
  return { shared, contrasts: pairs.map((p, i) => ({ id: i + 1, a: side(p.a), b: side(p.b) })), unplaced: [...new Set(unplaced)] };
}

// ── in the address ──────────────────────────────────────────────────────────

const KEY = /^c(\d+)\.([ab])\.(.+)$/;

/** In place of a long list of samples: the ones the question, the example or the row of /contrasts in the same address already names. */
const NAMED = "named";
const same = (a: Set<number> | null | undefined, b: Set<number> | null | undefined) => !!a && !!b && a.size === b.size && [...a].every((i) => b.has(i));

/**
 * The comparisons as parameters: `c1.a.disease=...&c1.b.disease=...`, with `on=2` when another than the first is the one shown.
 * `named`: the comparison the rest of the address makes by itself, whose samples are then not listed again.
 */
export function contrastParams(cube: Cube, xs: Contrast[], active: number, named?: Contrast | null): URLSearchParams {
  const p = new URLSearchParams();
  xs.forEach((x, i) => {
    for (const k of ["a", "b"] as const) {
      const own = choiceParams(cube, x[k].c);
      for (const n of ["a", "b"] as const) if (same(x[k].c.keep, named?.[n].c.keep)) own.set("samples", `${NAMED}.${n}`);
      if (x[k].name) own.set("name", x[k].name!);
      // an empty group is said, or the comparison would lose it
      if (![...own].length) own.set("any", "1");
      for (const [f, v] of own) p.set(`c${i + 1}.${k}.${f}`, v);
    }
  });
  const at = xs.findIndex((x) => x.id === active);
  if (at > 0) p.set("on", String(at + 1));
  return p;
}

/** The comparisons an address carries, at most `max` of them. `named` as in contrastParams. */
export function contrastsFrom(cube: Cube, params: URLSearchParams, max: number, named?: Contrast | null): { contrasts: Contrast[]; active: number; more: number } {
  const by = new Map<number, Record<SideKey, URLSearchParams>>();
  for (const [k, v] of params) {
    const m = KEY.exec(k);
    if (!m) continue;
    const n = Number(m[1]);
    if (!by.has(n)) by.set(n, { a: new URLSearchParams(), b: new URLSearchParams() });
    by.get(n)![m[2] as SideKey].set(m[3], v);
  }
  const all = [...by].sort((x, y) => x[0] - y[0]).map(([, s], i): Contrast => {
    const side = (p: URLSearchParams): Side => {
      const own = /^named\.([ab])$/.exec(p.get("samples") ?? "")?.[1] as SideKey | undefined;
      if (own) p.delete("samples");
      return { ...(p.get("name") ? { name: p.get("name")! } : {}), c: { ...choicesFrom(cube, p), ...(own ? { keep: named?.[own].c.keep ?? null } : {}), umi: null, genes: null } };
    };
    return { id: i + 1, a: side(s.a), b: side(s.b) };
  });
  const contrasts = all.slice(0, max);
  const on = Number(params.get("on") ?? 1);
  return { contrasts, active: contrasts[on - 1]?.id ?? contrasts[0]?.id ?? 0, more: all.length - contrasts.length };
}
