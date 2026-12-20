/**
 * The requests behind the search page (src/pages/Find.tsx): the answer with its cube (one request per question), a sample of
 * cells for the UMI and gene histograms and the exact per-cell range recount. Everything after the first answer
 * is optional: the page works from the cube alone.
 */
import { API_BASE } from "@/integrations/api/client";
import type { RecurringResult } from "../../functions/_shared/cells/contrast";
import type { CellSample, CubeWire } from "./cube";
import { scoped } from "./choices";
import type { SampleGroup } from "./examples";
import { CURATED_CONTRAST_RE, curatedComparison } from "./study-contrasts";
import type { StudyDesignView } from "../../functions/_shared/design-view";

const DATA = "https://data.singlet.bio";

export interface Reading {
  text: string;
  field: string;
  values: string[];
  labels: string[];
  negated: boolean;
  min?: number | null;
  max?: number | null;
}

export interface FindAnswer {
  query: { where: unknown };
  question?: { q: string; readings: Reading[]; unparsed: string[]; notes?: string[]; source: string; note?: string };
  totals: { cells: number; samples: number; studies: number };
  filters: { field: string; values: { value: string; ids?: string[]; labels?: (string | null)[] }[]; exact?: boolean; covered?: string[] }[];
  relaxations?: { filter: string; alone: number; without: number }[];
  cube?: CubeWire | { skipped: string; rows: number };
  timing?: { total_ms: number; cube_ms?: number };
  error?: string;
  message?: string;
}

export class FindError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown
  ) {
    super(message);
  }
}

/** One question (or filter) to an answer with its cube. `ai`: let the server's model read what the vocabulary cannot. */
export async function ask(input: { q?: string; where?: unknown; ai: boolean; includeLowQc?: boolean; cube?: boolean }, signal?: AbortSignal): Promise<{ answer: FindAnswer; ms: number; quota: string | null }> {
  const p = new URLSearchParams();
  if (input.q) p.set("q", input.q);
  if (input.where) p.set("where", JSON.stringify(input.where));
  if (input.cube !== false) p.set("cube", "1");
  p.set("limit", "1");
  if (!input.ai) p.set("ai", "0");
  if (input.includeLowQc) p.set("include_low_qc", "1");
  const t0 = performance.now();
  const res = await fetch(`${API_BASE}/api/cells?${p}`, { signal, credentials: "include" });
  const body = (await res.json().catch(() => ({}))) as FindAnswer;
  if (!res.ok) throw new FindError(body.message ?? body.error ?? `HTTP ${res.status}`, res.status, body);
  return { answer: body, ms: performance.now() - t0, quota: res.headers.get("X-Singlet-Quota") };
}

export interface Comparison {
  groups: SampleGroup[];
  equal?: boolean;
  studies?: number;
}

/** The two sides of a contrast that recurs across studies (a row of /contrasts), by its key and the covariates held fixed. */
export async function recurringSides(key: string, hold: string, signal?: AbortSignal): Promise<Comparison> {
  if (CURATED_CONTRAST_RE.test(key)) return studyContrastSides(key, signal);
  const res = await fetch(`${API_BASE}/api/cells/contrast?${new URLSearchParams({ recurring: "1", hold, key })}`, { signal, headers: { Accept: "application/json" } });
  const body = (await res.json().catch(() => ({}))) as Partial<RecurringResult> & { error?: string; message?: string };
  const d = body.detail;
  if (!res.ok || !d?.where) throw new FindError(body.message ?? body.error ?? `HTTP ${res.status}`, res.status, body);
  return {
    groups: [
      { name: d.test, gsms: d.gsms.test, where: d.where.a },
      { name: d.reference, gsms: d.gsms.reference, where: d.where.b },
    ],
    studies: d.studies,
  };
}

/** The two sides of one study's curated contrast (a study page's "Open both"), by its id: GSE138867.c1. */
export async function studyContrastSides(id: string, signal?: AbortSignal): Promise<Comparison> {
  const study = id.slice(0, id.lastIndexOf("."));
  const res = await fetch(`${API_BASE}/api/gse/${study}/design`, { signal, headers: { Accept: "application/json" } });
  const body = (await res.json().catch(() => ({}))) as Partial<StudyDesignView> & { error?: string; message?: string };
  if (!res.ok || !body.factors) throw new FindError(body.message ?? body.error ?? `HTTP ${res.status}`, res.status, body);
  const c = curatedComparison(body as StudyDesignView, id);
  if (!c) throw new FindError(`${study} has no curated contrast ${id}.`, 404);
  return c;
}

/** A sample of up to 10,000 cells (from the 10 studies with most matching cells) with their counts, for the histograms. */
export async function cellSample(cube: CubeWire, scan: Record<string, unknown> | null, signal?: AbortSignal): Promise<{ sample: CellSample; ms: number }> {
  if (!scan) throw new FindError("no cell filter", 400);
  const t0 = performance.now();
  const ask = async (maxStudies: number) =>
    fetch(`${DATA}/s1/cidx/query`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: cube.index_version, where: scan, return: "cells", n: 10000, max_studies: maxStudies, study_rank: "cells", fields: ["ct", "umi_exon", "umi_intron", "feat_exon"] }),
    });
  let res = await ask(10);
  if (res.status === 413) res = await ask(2);
  const body = (await res.json().catch(() => ({}))) as { cells?: { gsm: string[]; cell_type: (string | null)[]; n_umi_exon: number[]; n_umi_intron: number[]; n_feat_exon: number[] }; message?: string };
  if (!res.ok || !body.cells) throw new FindError(body.message ?? `HTTP ${res.status}`, res.status);
  const c = body.cells;
  const sOf = new Map(cube.samples.gsm.map((g, i) => [g, i]));
  const ctOf = new Map<string, number>();
  cube.cell_types.forEach((t, i) => ctOf.set(t.id ?? "", i));
  const n = c.gsm.length;
  const sample: CellSample = { s: new Int32Array(n), ct: new Int32Array(n), umi: new Float64Array(n), genes: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    sample.s[i] = sOf.get(c.gsm[i]) ?? -1;
    sample.ct[i] = ctOf.get(c.cell_type[i] ?? "") ?? -1;
    sample.umi[i] = (c.n_umi_exon[i] ?? 0) + (c.n_umi_intron[i] ?? 0);
    sample.genes[i] = c.n_feat_exon[i] ?? 0;
  }
  return { sample, ms: performance.now() - t0 };
}

/** The exact count of cells inside the per-cell ranges, per (sample, cell type, sex). */
export async function rangeCount(
  cube: CubeWire,
  scan: Record<string, unknown> | null,
  umi: [number, number] | null,
  genes: [number, number] | null,
  signal?: AbortSignal
): Promise<{ groups: { sample?: string; cell_type?: string | null; sex?: string | null; n_cells: number }[]; complete: boolean; ms: number }> {
  if (!scan) throw new FindError("no cell filter", 400);
  const ranges: Record<string, [number | null, number | null]> = {};
  if (umi) ranges.n_umi = umi;
  if (genes) ranges.n_genes = genes;
  const t0 = performance.now();
  const res = await fetch(`${DATA}/s1/cidx/query`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: cube.index_version, where: { ...scan, ranges }, return: "count", by: ["sample", "cell_type", "sex"] }),
  });
  const body = (await res.json().catch(() => ({}))) as { groups?: { sample?: string; cell_type?: string | null; sex?: string | null; n_cells: number }[]; complete?: boolean; message?: string };
  if (!res.ok) throw new FindError(body.message ?? `HTTP ${res.status}`, res.status);
  return { groups: body.groups ?? [], complete: body.complete !== false, ms: performance.now() - t0 };
}

export const LAYERS = [
  { key: "counts", label: "Gene counts", doc: "/docs/processing#layers", gloss: "spliced + unspliced UMIs per gene" },
  { key: "spliced", label: "Spliced", doc: "/docs/processing#layers", gloss: "exonic UMIs" },
  { key: "unspliced", label: "Unspliced", doc: "/docs/processing#layers", gloss: "intronic UMIs" },
] as const;

/** Layers in every sample's file, read with the Python and R packages (singlet.load / singlet::load). */

// ── counters kept in this browser: the sign-in prompts (owner rules D-200 and 2026-12-12) ────────────────

const DL_KEY = "singlet:downloads:v1";
const AI_KEY = "singlet:ai-searches:v1";
const read = (k: string) => {
  try {
    return Number(window.localStorage.getItem(k) ?? "0") || 0;
  } catch {
    return 0;
  }
};
const bump = (k: string) => {
  try {
    window.localStorage.setItem(k, String(read(k) + 1));
  } catch {
    /* no storage */
  }
};
/** Downloads a signed-out visitor may make before the page asks them to sign in. Not said up front. */
export const FREE_DOWNLOADS = 10;
/** Searches a signed-out visitor may make before the page asks them to sign in (choosing values by hand is never counted). */
export const FREE_AI_SEARCHES = 10;
export const downloads = { count: () => read(DL_KEY), bump: () => bump(DL_KEY) };
export const aiSearches = { count: () => read(AI_KEY), bump: () => bump(AI_KEY) };
