/**
 * Cell search, as the site uses it: ask in words or with a filter, read the answer, take the cells
 * (functions/api/cells/*, docs/CELL-SEARCH.md). The filter travels as the API's own `where` tree; this file
 * flattens the common case, a list of AND-ed clauses, so the page can show each as something to remove or add.
 */
import { API_BASE } from "./client";
import type { ContrastResult } from "../../../functions/_shared/cells/contrast";

export type { ContrastResult };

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
  min?: number | null;
  max?: number | null;
}

export interface CellAnswer {
  query: { where: unknown };
  /** `amount`: how many cells the question asked for ("20,000 macrophages"), when it said. */
  question?: { q: string; readings: CellReading[]; unparsed: string[]; source: string; note?: string; amount?: number };
  totals: { cells: number; samples: number; studies: number };
  studies: { gse_id: string; cells: number; samples: number }[];
  filters: { field: string; values: { value: string; labels?: (string | null)[] }[]; terms_covered?: number; contributing?: FacetValue[] }[];
  facets: Record<string, FacetValue[]>;
  relaxations?: { filter: string; alone: number; without: number }[];
  /** Per sample field filtered on: how much of the atlas records nothing for it, and so can never match. */
  unmapped?: { field: string; cells_share: number; samples_share: number }[];
  caveats?: string[];
  timing?: { total_ms: number };
}

/** One AND-ed condition: the field is any of these values (or none of them), or a number in a range. */
export interface Clause {
  field: string;
  any: string[];
  not: boolean;
  min?: number | null;
  max?: number | null;
}

type Tree = { and?: Tree[]; or?: Tree[]; not?: Tree; field?: string; any?: unknown[]; min?: number | null; max?: number | null } | null;

const isRange = (c: { min?: number | null; max?: number | null }): boolean => c.min != null || c.max != null;

/** The AND-ed clauses of a filter tree, or null when it holds something else (an OR of fields), which is shown as it is. */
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
    if (typeof t.field === "string" && isRange(t)) {
      out.push({ field: t.field, any: [], not: negated, min: t.min ?? null, max: t.max ?? null });
      return true;
    }
    return false;
  };
  return walk(where as Tree, false) ? out : null;
}

export function whereOf(clauses: Clause[]): unknown {
  const leaves = clauses.map((c) => {
    const leaf = isRange(c) ? { field: c.field, ...(c.min != null ? { min: c.min } : {}), ...(c.max != null ? { max: c.max } : {}) } : { field: c.field, any: c.any };
    return c.not ? { not: leaf } : leaf;
  });
  return leaves.length === 0 ? null : leaves.length === 1 ? leaves[0] : { and: leaves };
}

/** Two filters that ask for the same thing, whatever order their parts are in. */
export const sameWhere = (a: unknown, b: unknown): boolean => {
  const key = (w: unknown) => {
    const c = clausesOf(w);
    return c ? JSON.stringify(c.map((x) => JSON.stringify({ ...x, any: [...x.any].sort() })).sort()) : JSON.stringify(w);
  };
  return key(a) === key(b);
};

/** Cell Ontology names, shortened the way people say them: "CD8-positive, alpha-beta T cell" -> "CD8+ T cell". */
export const tidy = (label: string): string => label.replace(/-positive, alpha-beta/g, "+").replace(/-positive/g, "+").replace(/thymus-derived /g, "").replace(/^Homo sapiens$/, "human").replace(/^Mus musculus$/, "mouse");

/** What a filter value is called: the label the answer carries for it, or the value itself. */
export function labelOf(answer: CellAnswer | null | undefined, field: string, value: string): string {
  const fromFilter = answer?.filters.find((f) => f.field === field)?.values.find((v) => v.value === value)?.labels?.[0];
  const fromFacet = answer?.facets[field]?.find((v) => v.value === value)?.label;
  return tidy(fromFilter ?? fromFacet ?? value);
}

/** A whole number of years, as GEO records ages: 69.9999 is the top of "under 70". */
const years = (n: number): number => Math.round(n * 100) / 100;

/** A number range in words: "70 and over", "under 18", "20 to 40". */
export function rangeText(c: { min?: number | null; max?: number | null }): string {
  const lo = c.min ?? null;
  const hi = c.max ?? null;
  const whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-6;
  if (lo !== null && hi === null) return `${years(lo)} and over`;
  if (lo === null && hi !== null) return whole(hi) ? `${years(hi)} and under` : `under ${Math.ceil(hi)}`;
  if (lo !== null && hi !== null) return whole(hi) ? `${years(lo)} to ${years(hi)}` : Math.ceil(hi) - lo === 1 ? `${years(lo)}` : `${years(lo)} to under ${Math.ceil(hi)}`;
  return "any";
}

/** What one clause asks for, in words: its values by their labels, or its range. */
export function clauseText(answer: CellAnswer | null | undefined, c: Clause): string {
  return isRange(c) ? rangeText(c) : c.any.map((v) => labelOf(answer, c.field, v)).join(" or ");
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
  age_years: "age",
  donor_status: "donors",
  perturbation: "treatment",
  organism: "organism",
  assay: "assay",
  chemistry: "chemistry",
  sample_kind: "sample",
  sample_source: "sample source",
  tissue_general: "organ",
  assay_stated: "assay as stated",
  suspension_type: "cells or nuclei",
  perturbation_type: "perturbation type",
  perturbation_agent: "agent",
  perturbation_role: "control kind",
  donor_id: "donor",
  design_factor: "study factor",
  design_level: "study group",
  design_role: "group role",
  contrast_group: "curated contrast arm",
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
export const isUnknown = (v: { value: string; label?: string | null }): boolean => /^(unknown|not recorded|other \/ unspecified|unspecified|other|ambiguous)$/i.test(v.label ?? v.value);

const query = (params: { q?: string | null; where?: unknown; ai?: boolean; limit?: number }): URLSearchParams => {
  const u = new URLSearchParams();
  if (params.where) u.set("where", JSON.stringify(params.where));
  if (params.q?.trim()) u.set("q", params.q.trim());
  if (params.ai === false) u.set("ai", "0");
  if (params.limit) u.set("limit", String(params.limit));
  return u;
};

/** The answer to a question, a filter, or both (they are AND-ed). `ai: false` reads with the built-in vocabulary only. */
export async function askCells(params: { q?: string | null; where?: unknown; ai?: boolean; limit?: number }, signal?: AbortSignal): Promise<CellAnswer> {
  const r = await fetch(`${API_BASE}/api/cells?${query(params)}`, { signal, headers: { Accept: "application/json" } });
  const j = (await r.json().catch(() => null)) as (CellAnswer & { error?: string; message?: string }) | null;
  if (!r.ok || !j || j.error) throw Object.assign(new Error(j?.message ?? `The search answered ${r.status}.`), { status: r.status });
  return { ...j, studies: j.studies ?? [], filters: j.filters ?? [], facets: j.facets ?? {} };
}

/** A link that downloads `maxCells` matching cells, sampled across the matching studies, as a zip of 10x-style files. */
export function exportUrl(where: unknown, o: { maxCells: number; genes?: string[] }): string {
  const u = query({ where });
  u.set("max_cells", String(o.maxCells));
  if (o.genes?.length) u.set("genes", o.genes.join(","));
  return `${API_BASE}/api/cells/export?${u}`;
}

export interface ExportFile {
  blob: Blob;
  /** Cells in this file (a file may hold fewer than asked: see `next`). */
  cells: number;
  name: string;
  /** More cells: the walk through every matching cell in accession order (after a sampled first file it starts over, so it repeats that file's cells). */
  next: string | null;
}

/**
 * One file of cells. A file is capped by what one request may read, so when the cells are spread thin across samples the
 * request is refused (413) and asked again for half as many.
 */
export async function fetchExport(where: unknown, o: { maxCells: number; genes?: string[]; from?: string | null }, signal?: AbortSignal): Promise<ExportFile> {
  let res: Response | null = null;
  for (let n = o.maxCells; n >= 250 || n === o.maxCells; n = Math.floor(n / 2)) {
    res = await fetch(o.from ?? exportUrl(where, { maxCells: n, genes: o.genes }), { signal });
    if (res.status !== 413 || o.from) break;
  }
  if (!res || !res.ok) {
    const j = (await res?.json().catch(() => null)) as { message?: string } | null;
    throw Object.assign(new Error(j?.message ?? "The download did not start. Try fewer cells, or name a few genes."), { status: res?.status });
  }
  const blob = await res.blob();
  return {
    blob,
    cells: Number(res.headers.get("X-Export-Cells") ?? 0),
    name: /filename="?([^";]+)"?/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "singlet-cells.zip",
    next: res.headers.get("X-Export-Next"),
  };
}

export interface GeneSummary {
  cells: number;
  samples: number;
  studies: number;
  genes: { id: string; symbol: string }[];
  missing_genes: string[];
  groups: { cell_type: string; cells: number; genes: { symbol: string; mean_cp10k: number; frac_expressing: number }[] }[];
}

/** Expression of a few genes across a sample of a filter's cells (spread across its studies), by cell type: the quick look before a download. */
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

/**
 * Every group's cells in one export: one matrix, with manifest.json saying which cells are in which group (the bundle is made
 * from it by src/lib/group-bundle.ts). `maxCells` is per group; the file's 10,000 cells are shared between the groups. Refused
 * as too large (413), it is asked again for half as many.
 */
export async function fetchGroupExport(groups: { name: string; where: unknown }[], o: { maxCells: number; genes?: string[] }, signal?: AbortSignal): Promise<{ bytes: Uint8Array; cells: number }> {
  let res: Response | null = null;
  const share = Math.max(1, Math.floor(10000 / Math.max(1, groups.length)));
  for (let n = Math.min(o.maxCells, share); ; n = Math.floor(n / 2)) {
    res = await fetch(`${API_BASE}/api/cells/export`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ groups, max_cells: n, ...(o.genes?.length ? { genes: o.genes } : {}) }),
    });
    if (res.status !== 413 || n < 250) break;
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { message?: string } | null;
    throw Object.assign(new Error(j?.message ?? "The download did not start. Try fewer cells, or name a few genes."), { status: res.status });
  }
  return { bytes: new Uint8Array(await res.arrayBuffer()), cells: Number(res.headers.get("X-Export-Cells") ?? 0) };
}


/** How two filters meet as a comparison: within studies or between them, a suggested control, curated contrasts and other differences. */
export async function fetchContrast(a: unknown, b: unknown | null, o: { names?: [string, string]; scope?: "any" | "within" | "between" } = {}, signal?: AbortSignal): Promise<ContrastResult> {
  const r = await fetch(`${API_BASE}/api/cells/contrast`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ a, ...(b ? { b } : {}), ...(o.names ? { names: o.names } : {}), scope: o.scope ?? "any", limit: 50 }),
  });
  const j = (await r.json().catch(() => null)) as (ContrastResult & { error?: string; message?: string }) | null;
  if (!r.ok || !j || j.error) throw Object.assign(new Error(j?.message ?? `The contrast answered ${r.status}.`), { status: r.status });
  return j;
}
