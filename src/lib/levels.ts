/**
 * The order of a field's values on the search page. Every value the atlas holds is listed, in an order fixed by the whole atlas
 * (most cells first by default, or as the visitor sorts), so checking and unchecking never moves a row; values with no cells in the
 * current selection stay, dimmed, with 0. Pure: src/components/find/parts.tsx draws the rows.
 */
import { DISEASE_GROUPS } from "../../functions/_shared/disease-groups";
import { HEALTHY, NONE, type Value } from "./cube";

export type SortBy = "most" | "fewest" | "az" | "za";

export const SORTS: { key: SortBy; label: string }[] = [
  { key: "most", label: "Most cells" },
  { key: "fewest", label: "Fewest cells" },
  { key: "az", label: "A to Z" },
  { key: "za", label: "Z to A" },
];

/** Rows a panel shows before it scrolls. */
export const PANEL_ROWS = 10;

/**
 * Fields that name a kind of sample only some samples are (a sorted population, a cell line, a perturbation, a tumor sample). Their
 * "not recorded" row used to be left out of the panel, which hid 96.7M cells on Perturbation. The page now lists it, last, as "not a
 * ..." (src/lib/cube.ts: ABSENCE), so this set no longer drives the page; `levelRows`' `hideNone` stays for callers that want it.
 */
export const NO_NOT_RECORDED = new Set(["sorted", "cell_line", "perturbation", "tumor_sample_type"]);

/** A value of the field over the whole atlas: its cells with every box checked. */
export interface Level {
  key: number;
  label: string;
  atlas: number;
  /** what the find box also matches: the ontology id, synonyms (normalised), and where the term sits (general to specific, as labels) */
  id?: string | null;
  syn?: string[];
  path?: string[];
  /** a disease's heading */
  group?: string;
}

export interface LevelRow extends Level {
  /** cells in the current selection (or what the value would add back, when unchecked) */
  cells: number;
  out: boolean;
  /** with a find: what the row matched by when it is not its label (a synonym, or the id) */
  via?: string;
}

/** What the find box knows of a value: see Cube.termInfo. */
export type InfoOf = (key: number) => { id: string | null; syn: string[]; path: string[]; group?: string } | null;

/** The atlas's values of a field (a recount with every box checked). */
export function atlasLevels(values: Value[] | undefined, info?: InfoOf): Level[] {
  return (values ?? []).map((v) => {
    const i = info?.(v.key);
    return { key: v.key, label: v.label, atlas: v.cells, ...(i ? { id: i.id ?? v.id ?? null, syn: i.syn, path: i.path, ...(i.group ? { group: i.group } : {}) } : v.id ? { id: v.id } : {}) };
  });
}

/** Lower case, accents and underscores folded, spaces collapsed: the same folding the server applies to labels and synonyms. */
export const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[_\s]+/g, " ")
    .trim();

/** How well a text holds the words: 0 is the text, 1 starts with them, 2 has every word starting a word, 3 holds them; null does not. */
function textRank(text: string, f: string, words: string[]): number | null {
  if (text === f) return 0;
  if (text.startsWith(f)) return 1;
  const ws = text.split(/[^a-z0-9]+/);
  if (words.every((w) => ws.some((x) => x.startsWith(w)))) return 2;
  return text.includes(f) ? 3 : null;
}

/**
 * How a value answers a find: its rank (lower is better) and what it matched by when that was a synonym or the id. The label ranks
 * first, then the id (exact or a prefix) and synonyms, so "Treg" finds a term whose label is "regulatory T cell" and "CL:0000815"
 * finds the same one. Null when nothing matches.
 */
export function matchLevel(l: Level, find: string): { rank: number; via?: string } | null {
  const f = fold(find);
  if (!f) return { rank: 0 };
  const words = f.split(" ");
  const byLabel = textRank(fold(l.label), f, words);
  let best: { rank: number; via?: string } | null = byLabel === null ? null : { rank: byLabel };
  const id = l.id ? fold(l.id) : "";
  if (id && (id === f || (f.length >= 3 && id.startsWith(f)))) {
    const rank = id === f ? 0.5 : 1.5;
    if (!best || rank < best.rank) best = { rank, via: l.id as string };
  }
  for (const syn of l.syn ?? []) {
    const r = textRank(syn, f, words);
    if (r === null) continue;
    // a synonym is a little behind the label it belongs to
    const rank = r + 0.6;
    if (!best || rank < best.rank) best = { rank, via: syn };
  }
  return best;
}

const byLabel = (a: Level, b: Level) => a.label.localeCompare(b.label, "en", { sensitivity: "base", numeric: true }) || a.key - b.key;

/** The order of the levels for a sort; it depends on the atlas alone, never on the current counts. */
export function sortLevels<T extends Level>(levels: T[], sort: SortBy): T[] {
  const xs = levels.filter((l) => l.key !== NONE);
  // MOCKUP: "not recorded" always last, whatever the sort: it is what is missing, not a value people come for
  const none = levels.filter((l) => l.key === NONE);
  if (sort === "az") return [...xs.sort(byLabel), ...none];
  if (sort === "za") return [...xs.sort((a, b) => byLabel(b, a)), ...none];
  if (sort === "fewest") return [...xs.sort((a, b) => a.atlas - b.atlas || byLabel(a, b)), ...none];
  return [...xs.sort((a, b) => b.atlas - a.atlas || byLabel(a, b)), ...none];
}

/**
 * A panel's rows: every atlas level (and any value the current counts hold that the atlas list lacks), in the sort's order, with the
 * current cells (0 when the selection has none) and whether it is unchecked. `hideNone` leaves "not recorded" out; `find` keeps the
 * rows whose label holds it.
 */
export function levelRows(levels: Level[], values: Value[], sort: SortBy, o: { hideNone?: boolean; find?: string } = {}): LevelRow[] {
  const cur = new Map(values.map((v) => [v.key, v]));
  const seen = new Set(levels.map((l) => l.key));
  const all: LevelRow[] = [...levels, ...values.filter((v) => !seen.has(v.key)).map((v) => ({ key: v.key, label: v.label, atlas: 0, id: v.id }))].map((l) => {
    const v = cur.get(l.key);
    return { ...l, label: v?.label ?? l.label, cells: v?.cells ?? 0, out: v?.out ?? false };
  });
  const f = (o.find ?? "").trim();
  const kept = all.filter((r) => !(o.hideNone && r.key === NONE));
  if (!f) return sortLevels(kept, sort);
  // a find: the best matches first (label, id, synonym), each rank in the sort's order; "not recorded" stays last
  const hit = new Map<number, { rank: number; via?: string }>();
  for (const r of kept) {
    const m = r.key === NONE ? null : matchLevel(r, f);
    if (m) hit.set(r.key, m);
  }
  const none = kept.filter((r) => r.key === NONE && fold(r.label).includes(fold(f)));
  const rows = sortLevels(
    kept.filter((r) => hit.has(r.key)),
    sort
  )
    .map((r, i) => ({ r, i }))
    .sort((a, b) => Math.floor(hit.get(a.r.key)!.rank) - Math.floor(hit.get(b.r.key)!.rank) || a.i - b.i)
    .map(({ r }) => ({ ...r, via: hit.get(r.key)!.via }));
  return [...rows, ...none];
}

// ── headings for the lists that are not trees ──────────────────────────────────

/**
 * Disease is a flat list, most cells first, under a few headings people look diseases up by. Not a MONDO tree: its upper levels are
 * not how anyone finds IPF or AML (type a name or a synonym instead). The atlas says which heading each disease goes under
 * (functions/_shared/disease-groups.ts works it out from the MONDO ids).
 */
export const DISEASE_HEADINGS: string[] = [...DISEASE_GROUPS];

/** The heading of a disease (see DISEASE_HEADINGS). */
export const diseaseHeading = (l: Level): string => (l.id === HEALTHY ? "Healthy" : (l.group ?? "Other"));
