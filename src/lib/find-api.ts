/**
 * The requests behind the search page (src/pages/Find.tsx): the answer with its cube (one request per question), a sample of
 * cells for the UMI and gene histograms, the exact per-cell range recount, and the download. Everything after the first answer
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
  question?: { q: string; readings: Reading[]; unparsed: string[]; source: string; note?: string };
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
export const FILE_LAYERS = ["ambiguous counts", "splice junctions", "poly(A) sites (3′ chemistries)", "transposable elements", "V(D)J segment usage", "non-host taxa per sample", "multimapped counts", "sample QC reports"];

export interface Part {
  where: unknown;
  /** count samples below the QC bar too */
  low?: boolean;
  maxCells: number;
  groups?: { name: string; where: unknown; gsms?: string[] }[];
  /** the samples of the part and the cells wanted from each, so a part too big to read at once can be split */
  base?: unknown;
  samples?: { gsm: string; cells: number }[];
  /**
   * A file of the uniform sample (src/lib/uniform.ts): `total` cells in the whole download, drawn from `studies` studies, `rest` this
   * bin still gives after this file (more files continue the same draw with `after`, the previous file's X-Export-Draw-Next).
   */
  draw?: { total: number; studies?: number; rest: number; after?: string | null };
  /** the same number of cells from each study */
  even?: boolean;
}

/** The non-zero values a file may hold (the data Worker refuses over 30 M), with room for the estimate's error. */
export const MAX_FILE_VALUES = 27_000_000;
/** Values a cell holds per gene of its sample's median (genes are counted on exons; the counts layer adds intronic genes): measured 1.35-1.4. */
const VALUES_PER_GENE = 1.4;

/** A part's non-zero values, estimated from each sample's median genes per cell. */
export function estimateValues(p: Part, genesOf: (gsm: string) => number, cellsOf: (gsm: string) => number): number {
  if (p.groups)
    return p.groups.reduce((a, g) => {
      const gs = g.gsms ?? [];
      const cells = Math.min(p.maxCells, gs.reduce((k, x) => k + cellsOf(x), 0));
      const genes = gs.length ? gs.reduce((k, x) => k + genesOf(x), 0) / gs.length : 0;
      return a + cells * genes * VALUES_PER_GENE;
    }, 0);
  const ss = p.samples ?? [];
  const want = ss.reduce((a, x) => a + x.cells, 0) || 1;
  return ss.reduce((a, x) => a + x.cells * (p.maxCells / want) * genesOf(x.gsm) * VALUES_PER_GENE, 0);
}

/** Parts split until each is estimated to fit in a file. */
export function fitParts(parts: Part[], genesOf: (gsm: string) => number, cellsOf: (gsm: string) => number, equal = false): Part[] {
  const out: Part[] = [];
  const todo = [...parts];
  for (let n = 0; todo.length && n < 200; n++) {
    const p = todo.shift()!;
    const est = estimateValues(p, genesOf, cellsOf);
    const smaller = est > MAX_FILE_VALUES ? splitPart(p, est / MAX_FILE_VALUES) : [];
    if (smaller.length) todo.unshift(...smaller);
    else out.push(p);
  }
  const all = [...out, ...todo];
  // equal numbers: a group that had to take fewer cells sets the number for every group
  if (equal && all.some((p) => p.groups)) {
    const n = Math.min(...all.filter((p) => p.groups).map((p) => p.maxCells));
    for (const p of all) if (p.groups) p.maxCells = n;
  }
  return all;
}

/** How far over the export's read budget a refusal says the part is (bytes asked / bytes allowed), or 0 for another refusal. */
export function overBudget(e: unknown): number {
  if (!(e instanceof FindError) || e.status !== 413) return 0;
  const b = e.body as { error?: string; plan?: { bytes?: number; limits?: { bytes?: number } } } | undefined;
  if (b?.error === "too_many_values") return 2; // over the non-zero values a file may hold (dense cells): halve
  if (b?.error !== "over_budget") return 0;
  return Math.max(1.01, (b.plan?.bytes ?? 2) / (b.plan?.limits?.bytes ?? 1));
}

/** A part refused as over budget, as smaller parts: its samples in two halves, or one sample with fewer cells. */
export function splitPart(p: Part, ratio: number): Part[] {
  // a file of the uniform sample: a smaller file, and the cells it no longer holds come in the next file of the same draw
  if (p.draw) {
    const n = Math.floor(p.maxCells / (ratio * 1.15));
    return n >= 1 ? [{ ...p, maxCells: n, draw: { ...p.draw, rest: p.draw.rest + (p.maxCells - n) } }] : [];
  }
  if (p.even) return p.maxCells > 1 ? [{ ...p, maxCells: Math.floor(p.maxCells / (ratio * 1.15)) }] : [];
  // groups: a file for each group (each still carries its group's name)
  if (p.groups && p.groups.length > 1) return p.groups.map((g) => ({ where: p.where, maxCells: p.maxCells, groups: [g], low: p.low }));
  if (p.groups) return p.maxCells > 1 ? [{ ...p, maxCells: Math.floor(p.maxCells / (ratio * 1.15)) }] : [];
  const ss = p.samples ?? [];
  const mk = (xs: { gsm: string; cells: number }[], max?: number): Part => ({
    where: scoped(p.base, xs.map((x) => x.gsm)),
    maxCells: Math.max(1, Math.round(max ?? xs.reduce((a, x) => a + x.cells, 0))),
    base: p.base,
    low: p.low,
    samples: xs,
  });
  if (ss.length > 4000) return []; // too many samples to name in one filter: the server's own spread decides
  if (ss.length > 1) {
    const total = ss.reduce((a, x) => a + x.cells, 0);
    let acc = 0;
    let cut = 1;
    for (; cut < ss.length - 1; cut++) if ((acc += ss[cut - 1].cells) >= total / 2) break;
    return [mk(ss.slice(0, cut)), mk(ss.slice(cut))];
  }
  if (ss.length === 1 && p.maxCells > 1) return [mk(ss, Math.floor(p.maxCells / (ratio * 1.15)))];
  return [];
}

/**
 * Download one file of the export: the zip comes back as a stream; `onBytes` reports progress. Returns the blob and the file name.
 */
export async function downloadPart(part: Part, layer: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<{ blob: Blob; name: string; cells: number; next: string | null }> {
  const body: Record<string, unknown> = { where: part.where, max_cells: part.maxCells, modality: layer, format: "mtx" };
  if (part.groups) body.groups = part.groups;
  if (part.low) body.include_low_qc = true;
  if (part.even) body.sampling = "balanced";
  if (part.draw) {
    body.sampling = "uniform";
    body.total_cells = part.draw.total;
    if (part.draw.studies) body.download_studies = part.draw.studies;
    if (part.draw.after) body.after = part.draw.after;
  }
  const res = await fetch(`${API_BASE}/api/cells/export`, { method: "POST", signal, credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => "");
    let msg = `HTTP ${res.status}`;
    let j: { message?: string; error?: string } | undefined;
    try {
      j = JSON.parse(t) as { message?: string; error?: string };
      msg = j.message ?? j.error ?? msg;
      // the data Worker's own words count bytes and index rows
      if (j.error === "quota_exceeded") msg = "Today's free allowance for your network is used up. It starts again at midnight UTC, and signing in gives a larger one.";
    } catch {
      /* not JSON */
    }
    throw new FindError(msg, res.status, j);
  }
  const cd = res.headers.get("content-disposition") ?? "";
  const name = /filename="?([^";]+)"?/.exec(cd)?.[1] ?? `singlet_cells_${layer}.zip`;
  // straight into a blob, which the browser may keep on disk, instead of holding every piece in the page's memory
  let got = 0;
  const counted = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(piece, out) {
        got += piece.length;
        onBytes(got);
        out.enqueue(piece);
      },
    })
  );
  const blob = await new Response(counted, { headers: { "content-type": "application/zip" } }).blob();
  const cells = Number(res.headers.get("x-export-cells")) || part.maxCells * (part.groups?.length ?? 1);
  return { blob, name, cells, next: res.headers.get("x-export-draw-next") };
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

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
