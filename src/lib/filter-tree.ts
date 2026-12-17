/**
 * One field's values as the search page's filter panel shows them: a tree whose rows can be checked, whatever the field. Cell types
 * come from the Cell Ontology tree of the atlas; tissues, diseases, stages and assays from their groups (Cube.groupsOf); any other
 * field is one flat list. Pure: src/components/find/Filters.tsx draws it.
 *
 * Nothing is checked until the visitor picks something, and then only what they picked is kept. The page's choices are the values left
 * out (src/lib/cube.ts), so `picked` and `pick` turn one into the other.
 */
import { SAMPLE_SIZES, timeHours } from "../../functions/_shared/cells/stated-values";
import { stageStart } from "../../functions/_shared/life-stages";
import { valueNames } from "./choices";
import { absenceLabel, broadName, NONE, type Cube, type Recount } from "./cube";
import { fold, matchLevel, type SortBy } from "./levels";

export interface FilterNode {
  /** unique in the tree: a cell type under two parents is two nodes */
  id: string;
  label: string;
  /** ontology id, when the value has one */
  curie: string | null;
  /** every value under the node, itself included */
  keys: number[];
  kids: FilterNode[];
  /** cells over the whole atlas: the order of the rows, which never depends on what is chosen */
  atlas: number;
  /** where its count comes from */
  src: { of: "value"; key: number } | { of: "group"; index: number } | { of: "calls"; key: number } | { of: "call"; key: number };
  syn: string[];
  /** the row for what is missing */
  none?: boolean;
}

/** Every value a field can take on the page, the missing one included. */
export const allKeys = (cube: Cube, field: string): number[] => valueNames(cube, field).map((v) => v.key);

/** Fields whose values have an order of their own, which no sort changes. */
export const RANKED = new Set(["development_stage", "perturbation_duration", "time_point", "sample_size"]);

/** The key that stands for "not stated" or "not called" in a field. */
export function noneKey(cube: Cube, field: string): number {
  if (field === "sex" || field === "ancestry") return 0;
  if (field === "cell_type") return cube.w.cell_types.findIndex((t) => !t.id);
  return NONE;
}

const byAtlas = (a: FilterNode, b: FilterNode) => Number(!!a.none) - Number(!!b.none) || b.atlas - a.atlas || a.label.localeCompare(b.label);

/** The tree of a field over the whole atlas (`atlas`: a recount with nothing chosen). Values the atlas holds no cells of are left out. */
export function filterTree(cube: Cube, field: string, atlas: Recount): FilterNode[] {
  if (field === "cell_type") return cellTypeTree(cube, atlas);
  const cells = new Map((atlas.fields[field] ?? []).map((v) => [v.key, v.cells]));
  const none = noneKey(cube, field);
  const keys = allKeys(cube, field).filter((k) => (cells.get(k) ?? 0) > 0);
  const value = (key: number, name?: string, under = ""): FilterNode => {
    const info = cube.termInfo(field, key);
    return { id: `${under}v${key}`, label: key === none ? absenceLabel(field) : (name ?? cube.label(field, key)), curie: cube.id(field, key), keys: [key], kids: [], atlas: cells.get(key) ?? 0, src: { of: "value", key }, syn: info?.syn ?? [], ...(key === none ? { none: true } : {}) };
  };
  const ranked = RANKED.has(field);
  const rank = (k: number) => (field === "development_stage" ? stageStart(cube.id(field, k), cube.label(field, k)) : field === "sample_size" ? (SAMPLE_SIZES as readonly string[]).indexOf(cube.id(field, k) ?? "") : timeHours(cube.label(field, k)));
  const at = (n: FilterNode) => Math.min(...n.keys.map(rank));
  const order = (xs: FilterNode[]) => (ranked ? xs.sort((a, b) => Number(!!a.none) - Number(!!b.none) || at(a) - at(b) || b.keys.length - a.keys.length) : xs.sort(byAtlas));
  const groups = cube.groupsOf(field);
  const have = new Set(keys);
  const group = (gi: number): FilterNode | null => {
    const g = groups[gi];
    const own = g.keys.filter((k) => have.has(k));
    if (!own.length) return null;
    const below = groups.flatMap((x, i) => (x.parent === gi ? [i] : []));
    const inKid = new Set(below.flatMap((i) => groups[i].keys));
    const rest = own.filter((k) => !inKid.has(k));
    // the value that is the group itself says no more than the group does
    const broad = rest.filter((k) => g.id && cube.id(field, k) === g.id);
    const id = `g${gi}/`;
    if (own.length === 1 && broad.length === 1) return value(own[0]);
    const kids = order([...below.flatMap((i) => group(i) ?? []), ...rest.filter((k) => !broad.includes(k)).map((k) => value(k, undefined, id))]);
    const info = broad.length ? cube.termInfo(field, broad[0]) : null;
    return { id, label: g.label, curie: g.id, keys: own, kids: [...kids, ...broad.map((k) => value(k, broadName(field, cube.label(field, k)), id))], atlas: atlas.groups?.[field]?.[gi] ?? own.reduce((a, k) => a + (cells.get(k) ?? 0), 0), src: { of: "group", index: gi }, syn: info?.syn ?? [] };
  };
  const grouped = new Set(groups.flatMap((g) => g.keys));
  return order([...groups.flatMap((g, i) => (g.parent === undefined ? (group(i) ?? []) : [])), ...keys.filter((k) => !grouped.has(k)).map((k) => value(k))]);
}

/**
 * Cell types: a call and the calls under it. An intermediate no cell is called is not a row (its calls come up to its parent). A call
 * that has cells of its own beside finer ones lists them as a row of their own, so they can be kept or left out.
 */
function cellTypeTree(cube: Cube, atlas: Recount): FilterNode[] {
  const none = noneKey(cube, "cell_type");
  const kidsOf = (k: number, depth = 0): number[] => {
    if (depth > 24) return [];
    const direct = [...(cube.ctKids.get(k) ?? []), ...(cube.ctAlsoKids.get(k) ?? [])].filter((c) => atlas.ctTree[c] > 0);
    return [...new Set(direct.flatMap((c) => (atlas.ctOwn[c] > 0 ? [c] : kidsOf(c, depth + 1))))];
  };
  const node = (k: number, under: string, above: number[]): FilterNode => {
    const id = `${under}${k}/`;
    const t = cube.w.cell_types[k];
    const label = k === none ? absenceLabel("cell_type") : t.label;
    const syn = cube.termInfo("cell_type", k)?.syn ?? [];
    const below = above.includes(k) || above.length > 24 ? [] : kidsOf(k).filter((c) => !above.includes(c));
    const kids = below.map((c) => node(c, id, [...above, k])).sort(byAtlas);
    if (kids.length) kids.push({ id: `${id}own`, label: `${label}, no finer type`, curie: t.id, keys: [k], kids: [], atlas: atlas.ctOwn[k], src: { of: "call", key: k }, syn: [] });
    return { id, label, curie: t.id, keys: cube.subtree(k), kids, atlas: atlas.ctTree[k], src: { of: "calls", key: k }, syn, ...(k === none ? { none: true } : {}) };
  };
  return kidsOf(-1)
    .map((k) => node(k, "", []))
    .sort(byAtlas);
}

/** The cells each node would give, given everything else chosen: read from a recount. */
export function nodeCells(field: string, rc: Recount): (n: FilterNode) => number {
  const values = new Map((rc.fields[field] ?? []).map((v) => [v.key, v.cells]));
  return (n) => (n.src.of === "group" ? (rc.groups?.[field]?.[n.src.index] ?? 0) : n.src.of === "calls" ? (rc.ctTree[n.src.key] ?? 0) : n.src.of === "call" ? (rc.ctOwn[n.src.key] ?? 0) : (values.get(n.src.key) ?? 0));
}

// ── what is chosen ──────────────────────────────────────────────────────────

/** "keep": only the values picked. "drop": everything but the values picked. */
export type Mode = "keep" | "drop";

/**
 * How a field's choice reads: the values kept, or the values left out when that is how it was made (samples with nothing stated are still
 * in, and fewer values are out than in). Null when the field is not set.
 */
export function modeOf(cube: Cube, field: string, out: ReadonlySet<number> | undefined): Mode | null {
  if (!out?.size) return null;
  const none = noneKey(cube, field);
  if (out.has(none)) return "keep";
  const all = allKeys(cube, field).filter((k) => k !== none);
  const dropped = all.filter((k) => out.has(k)).length;
  return dropped < all.length - dropped ? "drop" : "keep";
}

/** The values picked, in a mode: none when the field is not set. */
export function picked(cube: Cube, field: string, out: ReadonlySet<number> | undefined, mode: Mode): Set<number> {
  if (!out?.size) return new Set();
  return mode === "drop" ? new Set(out) : new Set(allKeys(cube, field).filter((k) => !out.has(k)));
}

/** The values left out, for the values picked in a mode: nothing picked is no choice at all. */
export function leftOut(cube: Cube, field: string, sel: ReadonlySet<number>, mode: Mode): Set<number> {
  if (!sel.size) return new Set();
  return mode === "drop" ? new Set(sel) : new Set(allKeys(cube, field).filter((k) => !sel.has(k)));
}

/** A click on a node: its values are added, or taken away when all of them were already picked. */
export function pick(sel: ReadonlySet<number>, n: Pick<FilterNode, "keys">): Set<number> {
  const s = new Set(sel);
  if (n.keys.every((k) => s.has(k))) for (const k of n.keys) s.delete(k);
  else for (const k of n.keys) s.add(k);
  return s;
}

export function nodeState(sel: ReadonlySet<number>, n: FilterNode): "on" | "off" | "some" {
  let on = 0;
  for (const k of n.keys) if (sel.has(k)) on++;
  return on === 0 ? "off" : on === n.keys.length ? "on" : "some";
}

/** The columns to open so what is picked is in view: down to the first node that is picked whole. */
export function openPath(tree: FilterNode[], sel: ReadonlySet<number>): string[] {
  const path: string[] = [];
  let level = tree;
  for (let d = 0; d < 24; d++) {
    const some = level.find((n) => n.kids.length && nodeState(sel, n) === "some");
    if (some) {
      path.push(some.id);
      level = some.kids;
      continue;
    }
    const on = level.find((n) => n.kids.length && nodeState(sel, n) === "on");
    if (on) path.push(on.id);
    break;
  }
  return path;
}

// ── the find box ────────────────────────────────────────────────────────────

export interface Hit {
  node: FilterNode;
  /** the nodes it sits under, general first */
  above: FilterNode[];
  /** what it matched by, when that was a synonym or the id */
  via?: string;
  rank: number;
}

/** The nodes a find names, best first. A value under two parents is found once. */
export function findNodes(tree: FilterNode[], find: string, max = 120): Hit[] {
  if (!fold(find)) return [];
  const hits: Hit[] = [];
  const seen = new Set<string>();
  const walk = (ns: FilterNode[], above: FilterNode[]) => {
    for (const n of ns) {
      const key = n.keys.join(",");
      const m = matchLevel({ key: 0, label: n.label, atlas: n.atlas, id: n.curie, syn: n.syn }, find);
      if (m && !seen.has(key)) {
        seen.add(key);
        hits.push({ node: n, above, via: m.via, rank: m.rank });
      }
      walk(n.kids, [...above, n]);
    }
  };
  walk(tree, []);
  return hits.sort((a, b) => Math.floor(a.rank) - Math.floor(b.rank) || b.node.atlas - a.node.atlas).slice(0, max);
}

/** A column's rows in the order asked for; what is missing stays last. */
export function sortNodes(ns: FilterNode[], by: SortBy): FilterNode[] {
  if (by === "most") return ns;
  const f = by === "fewest" ? (a: FilterNode, b: FilterNode) => a.atlas - b.atlas : (a: FilterNode, b: FilterNode) => (by === "az" ? 1 : -1) * a.label.localeCompare(b.label, "en", { sensitivity: "base", numeric: true });
  return [...ns].sort((a, b) => Number(!!a.none) - Number(!!b.none) || f(a, b));
}
