/**
 * The order of a field's values on the search page. Every value the atlas holds is listed, in an order fixed by the whole atlas
 * (most cells first by default, or as the visitor sorts), so checking and unchecking never moves a row; values with no cells in the
 * current selection stay, dimmed, with 0. Pure: src/components/find/parts.tsx draws the rows.
 */
import { NONE, type Value } from "./cube";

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
 * Fields that name a kind of sample only some samples are (a sorted population, a cell line, a perturbation, a tumor sample): for
 * them "not recorded" means the sample is not one, so it is no value to choose and the panel leaves it out. Fields every sample has
 * (tissue, disease, donor status, stage, tissue type, sample kind) keep "not recorded": there it means the value is unknown.
 */
export const NO_NOT_RECORDED = new Set(["sorted", "cell_line", "perturbation", "tumor_sample_type"]);

/** A value of the field over the whole atlas: its cells with every box checked. */
export interface Level {
  key: number;
  label: string;
  atlas: number;
}

export interface LevelRow extends Level {
  /** cells in the current selection (or what the value would add back, when unchecked) */
  cells: number;
  out: boolean;
}

/** The atlas's values of a field (a recount with every box checked). */
export function atlasLevels(values: Value[] | undefined): Level[] {
  return (values ?? []).map((v) => ({ key: v.key, label: v.label, atlas: v.cells }));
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
  const all: LevelRow[] = [...levels, ...values.filter((v) => !seen.has(v.key)).map((v) => ({ key: v.key, label: v.label, atlas: 0 }))].map((l) => {
    const v = cur.get(l.key);
    return { key: l.key, label: v?.label ?? l.label, atlas: l.atlas, cells: v?.cells ?? 0, out: v?.out ?? false };
  });
  const f = (o.find ?? "").trim().toLowerCase();
  return sortLevels(
    all.filter((r) => !(o.hideNone && r.key === NONE) && (!f || r.label.toLowerCase().includes(f))),
    sort
  );
}
