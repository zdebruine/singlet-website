/**
 * Cell search, as the site uses it: ask in words or with a filter, read the answer, take the cells
 * (functions/api/cells/*, docs/CELL-SEARCH.md). The filter travels as the API's own `where` tree; this file
 * flattens the common case, a list of AND-ed clauses, so the page can show each as something to remove or add.
 */
import { API_BASE } from "./client";

export interface FacetValue {
  id?: string | null;
  value: string;
  label?: string | null;
  cells: number;
  samples?: number;
}

export interface CellReading {
  text: string;
  field: string;
  values: string[];
  labels: string[];
  negated: boolean;
}

export interface CellAnswer {
  query: { where: unknown };
  question?: { q: string; readings: CellReading[]; unparsed: string[]; source: string; note?: string };
  totals: { cells: number; samples: number; studies: number };
  studies: { gse_id: string; cells: number; samples: number }[];
  filters: { field: string; values: { value: string; labels?: (string | null)[] }[]; contributing?: FacetValue[] }[];
  facets: Record<string, FacetValue[]>;
  relaxations?: { filter: string; alone: number; without: number }[];
  slice?: { url: string; python: string };
  caveats?: string[];
  timing?: { total_ms: number };
}

/** One AND-ed condition: the field is any of these values, or is none of them. */
export interface Clause {
  field: string;
  any: string[];
  not: boolean;
}

type Tree = { and?: Tree[]; or?: Tree[]; not?: Tree; field?: string; any?: unknown[] } | null;

/** The AND-ed clauses of a filter tree, or null when it holds something else (OR, ranges), which is shown as it is. */
export function clausesOf(where: unknown): Clause[] | null {
  const out: Clause[] = [];
  const walk = (t: Tree, negated: boolean): boolean => {
    if (!t) return true;
    if (Array.isArray(t.and)) return !negated && t.and.every((x) => walk(x, false));
    if (t.not) return !negated && walk(t.not, true);
    if (typeof t.field === "string" && Array.isArray(t.any)) {
      out.push({ field: t.field, any: t.any.map(String), not: negated });
      return true;
    }
    return false;
  };
  return walk(where as Tree, false) ? out : null;
}

export function whereOf(clauses: Clause[]): unknown {
  const leaves = clauses.map((c) => (c.not ? { not: { field: c.field, any: c.any } } : { field: c.field, any: c.any }));
  return leaves.length === 0 ? null : leaves.length === 1 ? leaves[0] : { and: leaves };
}

/** Cell Ontology names, shortened the way people say them: "CD8-positive, alpha-beta T cell" -> "CD8+ T cell". */
export const tidy = (label: string): string => label.replace(/-positive, alpha-beta/g, "+").replace(/-positive/g, "+").replace(/thymus-derived /g, "").replace(/^Homo sapiens$/, "human").replace(/^Mus musculus$/, "mouse");

/** What a filter value is called: the label the answer carries for it, or the value itself. */
export function labelOf(answer: CellAnswer, field: string, value: string): string {
  const fromFilter = answer.filters.find((f) => f.field === field)?.values.find((v) => v.value === value)?.labels?.[0];
  const fromFacet = answer.facets[field]?.find((v) => v.value === value)?.label;
  return tidy(fromFilter ?? fromFacet ?? value);
}

const FIELD_NAMES: Record<string, string> = {
  cell_type: "cell type",
  sex: "sex",
  ancestry: "ancestry",
  tissue: "tissue",
  tissue_group: "tissue",
  disease: "disease",
  disease_group: "disease",
  development_stage: "life stage",
  donor_status: "donors",
  perturbation: "treatment",
  organism: "organism",
  assay: "assay",
  chemistry: "chemistry",
  sample_kind: "sample",
  sorted_cell_type: "sorted for",
  donor_sex: "recorded sex",
  donor_ancestry: "recorded ancestry",
  tissue_type: "tissue type",
  tumor_sample_type: "tumor sample",
  cell_line: "cell line",
  study: "study",
  sample: "sample",
};
export const fieldName = (field: string): string => FIELD_NAMES[field] ?? field.replace(/_/g, " ");

/** Values that say nothing was recorded: never offered as a way to narrow. */
export const isUnknown = (v: FacetValue): boolean => /^(unknown|not recorded|other \/ unspecified|unspecified)$/i.test(v.label ?? v.value);

const query = (params: { q?: string | null; where?: unknown; ai?: boolean }): URLSearchParams => {
  const u = new URLSearchParams();
  if (params.where) u.set("where", JSON.stringify(params.where));
  if (params.q?.trim()) u.set("q", params.q.trim());
  if (params.ai === false) u.set("ai", "0");
  return u;
};

/** The answer to a question, a filter, or both (they are AND-ed). `ai: false` reads with the built-in vocabulary only. */
export async function askCells(params: { q?: string | null; where?: unknown; ai?: boolean }, signal?: AbortSignal): Promise<CellAnswer> {
  const r = await fetch(`${API_BASE}/api/cells?${query(params)}`, { signal, headers: { Accept: "application/json" } });
  const j = (await r.json().catch(() => null)) as (CellAnswer & { error?: string; message?: string }) | null;
  if (!r.ok || !j || j.error) throw Object.assign(new Error(j?.message ?? `The search answered ${r.status}.`), { status: r.status });
  return { ...j, studies: j.studies ?? [], filters: j.filters ?? [], facets: j.facets ?? {} };
}

/** A link that downloads the first `maxCells` matching cells as a zip of 10x-style files. */
export function exportUrl(where: unknown, o: { maxCells: number; genes?: string[] }): string {
  const u = query({ where });
  u.set("max_cells", String(o.maxCells));
  if (o.genes?.length) u.set("genes", o.genes.join(","));
  return `${API_BASE}/api/cells/export?${u}`;
}

export interface GeneSummary {
  cells: number;
  samples: number;
  studies: number;
  genes: { id: string; symbol: string }[];
  missing_genes: string[];
  groups: { cell_type: string; cells: number; genes: { symbol: string; mean_cp10k: number; frac_expressing: number }[] }[];
}

/** Expression of a few genes across the first cells of a filter, by cell type: the quick look before a download. */
export async function geneSummary(where: unknown, genes: string[], signal?: AbortSignal): Promise<GeneSummary> {
  const u = query({ where });
  u.set("max_cells", "5000");
  u.set("genes", genes.join(","));
  u.set("format", "summary");
  const r = await fetch(`${API_BASE}/api/cells/export?${u}`, { signal, headers: { Accept: "application/json" } });
  const j = (await r.json().catch(() => null)) as (GeneSummary & { error?: string; message?: string }) | null;
  if (!r.ok || !j || j.error) throw Object.assign(new Error(j?.message ?? `The summary answered ${r.status}.`), { status: r.status });
  return j;
}
