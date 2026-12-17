/**
 * A download's cells as a sample spread across the matching studies and samples, rather than the first cells in accession order.
 * Used by /api/cells/export for its default (first) file and for every group of a `groups` export (./export.ts).
 *
 * The rule (SPREAD_RULE says it in words, and every export carries it in manifest.json):
 *   1. Studies. A file may hold cells from at most FILE_STUDIES studies (the data Worker's cap). When more match, the studies with the
 *      most matching cells are taken; with groups, the groups take turns choosing their next-largest study, and a study chosen by one
 *      group is open to every group.
 *   2. Samples. At most FILE_SAMPLES samples per file, shared equally by the groups, and fewer when the samples are large: each costs
 *      its matrix headers and cells table (about SAMPLE_BYTES per cell it holds) whatever it gives, so the samples drawn from may hold
 *      only as many cells as FILE_BYTES leaves after the cells kept (a study with several picks gives one up, the most-picked first).
 *      The data Worker reads the samples one after another, so the sample count is also what a file takes to build. A group's sample
 *      slots go to its studies in proportion to their matching cells, at least one each (when there are more studies than slots, the
 *      largest studies get them). Within a study the slots are spread over its samples ranked by matching cells: the largest, then
 *      evenly spaced down the ranking.
 *   3. Cells. The budget goes to the studies with a floor and a proportional share: each study first gets a quarter of an equal share
 *      (budget / (4 x studies)) or all its cells if it has fewer, the rest goes in proportion to the study's matching cells, and what a
 *      study cannot fill goes to the others in the same proportion. Within a study its cells come from its drawn samples in proportion
 *      to their matching cells.
 *   4. Which cells. The cell index draws them at random with a fixed seed in whole chunks (runs of about 35 neighboring cells that
 *      share a stretch of the file, so a chunk costs about what one of its cells does): one request per band of studies whose shares
 *      need about the same fraction of their cells, asking for the band's total (planRequests). Each group gets exactly its cells; a
 *      study's count lands near its share (chunks come whole). The same request gives the same file.
 *
 * Cost: per group at most FILE_REQUESTS / groups cell-index requests (at least one), sent at once. A request scans the same index rows
 * whatever `n` is (2 to 18 s, about 6 to 12 million rows, measured 2026-12-11), so their number is what is kept small.
 */
import { s1Url } from "../s1-urls";
import type { CellIndex } from "./atlas-index";
import { filterCellRows, QueryError, type Expr } from "./query";
import type { SampleFacts } from "./sample-facts";

/** Studies one file may hold cells from (the data Worker's per-request cap). */
export const FILE_STUDIES = 10;
/** Samples one file draws from, shared by its groups. */
export const FILE_SAMPLES = 16;
/** Cell-index requests per file, shared by its groups (each group gets at least one). */
export const FILE_REQUESTS = 6;
/** Cells one cell-index request returns at most. */
export const REQUEST_CELLS = 10_000;
/** Returned columns closer than this belong to one run (a chunk of the file is 30 to 40 columns, so separate chunks are further apart). */
export const RUN_GAP = 16;
/** What a file may read, planned (the data Worker refuses more than 64 MB): about CELL_BYTES per cell kept, SAMPLE_BYTES per cell of each sample drawn from (its headers and cells table). */
export const FILE_BYTES = 48 * 1024 * 1024;
export const CELL_BYTES = 5_000;
export const SAMPLE_BYTES = 130;
export const SPREAD_SEED = 0;

export const SPREAD_RULE =
  "A sample spread across studies: each study gets at least a quarter of an equal share of the cells (or all it has), the rest in proportion to its matching cells. At most 10 studies (those with the most matching cells) and 16 samples per file, fewer when they are large; within a study, cells come from its drawn samples in proportion to their matching cells. Cells are drawn at random with a fixed seed, in runs of neighboring cells, so the same request gives the same file.";

/** Studies a balanced file draws from, and the cell-index requests it may take (each reads millions of index rows of the caller's day). */
export const BALANCED_STUDIES = 6;
export const BALANCED_REQUESTS = 2;
/** asked over the need, since the index's draw is of whole chunks and lands near a share, not on it */
const BALANCED_MARGIN = 1.3;
export const BALANCED_RULE = `The same number of cells from each study (all it has, when fewer; the others make up the difference). At most ${BALANCED_STUDIES} studies (those with the most matching cells) and 16 samples per file, fewer when they are large; within a study, cells come from its drawn samples in proportion to their matching cells. Cells are drawn at random with a fixed seed, in runs of neighboring cells, so the same request gives the same file.`;

/** A matching sample: its matching cells, and the rows the cell index returns for it (all its cells when the filter is applied here). */
export interface SpreadSample {
  si: number;
  gsm: string;
  gse: string;
  cells: number;
  budget: number;
  /** every cell of the sample (its matrix headers and cells table grow with it); `cells` when not given */
  size?: number;
}

export interface PlannedSample extends SpreadSample {
  /** cells this sample should give */
  quota: number;
}

export interface PlannedStudy {
  gse: string;
  /** matching cells and samples of the study (for this group) */
  cells: number;
  samples: number;
  /** samples drawn from, and the cells they hold */
  chosen: number;
  capacity: number;
  quota: number;
}

export interface GroupSpread {
  quota: number;
  studies: PlannedStudy[];
  samples: PlannedSample[];
  matching: { cells: number; samples: number; studies: number };
}

/** splitmix-style 32-bit mixer (the cell index's own, singlet.s1.atlas.hash32) */
function mix32(x: number): number {
  x >>>= 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}
const hash32 = (seed: number, a: number, b: number): number => mix32((mix32((seed ^ a) >>> 0) ^ b) >>> 0);

/**
 * `total` split over items: each first gets min(cap, floor), the rest in proportion to `weights` (largest remainder, ties to the
 * earlier item), never above `cap`; what a capped item cannot take goes to the others in the same proportion. Sums to
 * min(total, sum of caps). Items with zero weight share only what the weighted ones cannot take (then equally).
 */
export function apportion(total: number, weights: number[], caps: number[], floor = 0): number[] {
  const n = weights.length;
  const cap = caps.map((c) => Math.max(0, Math.floor(c)));
  const t = Math.min(Math.max(0, Math.floor(total)), cap.reduce((a, b) => a + b, 0));
  let f = Math.max(0, Math.floor(floor));
  if (n && f * n > t) f = Math.floor(t / n);
  const out = cap.map((c) => Math.min(c, f));
  let rest = t - out.reduce((a, b) => a + b, 0);
  for (let guard = 0; rest > 0 && guard < 4 * n + 4; guard++) {
    const open = out.map((o, i) => i).filter((i) => out[i] < cap[i]);
    if (!open.length) break;
    let w = open.map((i) => Math.max(0, weights[i] || 0));
    if (!w.some((x) => x > 0)) w = open.map(() => 1);
    const W = w.reduce((a, b) => a + b, 0);
    const share = open.map((_, k) => (rest * w[k]) / W);
    // items whose share fills them are filled first; the rest of the budget is then shared again
    const full = open.filter((i, k) => share[k] >= cap[i] - out[i]);
    if (full.length) {
      for (const i of full) {
        rest -= cap[i] - out[i];
        out[i] = cap[i];
      }
      continue;
    }
    const base = share.map(Math.floor);
    open.forEach((i, k) => (out[i] += base[k]));
    let left = rest - base.reduce((a, b) => a + b, 0);
    const order = open.map((i, k) => ({ i, r: share[k] - base[k], w: w[k] })).filter((x) => x.w > 0).sort((a, b) => b.r - a.r || a.i - b.i);
    for (const x of order) {
      if (left <= 0) break;
      if (out[x.i] < cap[x.i]) out[x.i]++, left--;
    }
    rest = left;
  }
  return out;
}

const byCells = <T extends { cells: number; gse?: string; gsm?: string }>(a: T, b: T) => b.cells - a.cells || ((a.gsm ?? a.gse ?? "") < (b.gsm ?? b.gse ?? "") ? -1 : 1);

interface StudyRow {
  gse: string;
  cells: number;
  samples: SpreadSample[];
}

function studiesOf(samples: SpreadSample[]): StudyRow[] {
  const m = new Map<string, StudyRow>();
  for (const s of samples) {
    if (!(s.cells > 0)) continue;
    const r = m.get(s.gse) ?? m.set(s.gse, { gse: s.gse, cells: 0, samples: [] }).get(s.gse)!;
    r.cells += s.cells;
    r.samples.push(s);
  }
  for (const r of m.values()) r.samples.sort(byCells);
  return [...m.values()].sort((a, b) => b.cells - a.cells || (a.gse < b.gse ? -1 : 1));
}

/** The studies a file draws from: each group in turn takes its largest study not yet taken, until `max` (a taken study serves every group). */
export function chooseStudies(groups: { gse: string; cells: number }[][], max = FILE_STUDIES): Set<string> {
  const ranked = groups.map((g) => [...g].sort((a, b) => b.cells - a.cells || (a.gse < b.gse ? -1 : 1)));
  const taken = new Set<string>();
  const pos = ranked.map(() => 0);
  for (let more = true; more && taken.size < max; ) {
    more = false;
    for (let g = 0; g < ranked.length && taken.size < max; g++) {
      while (pos[g] < ranked[g].length && taken.has(ranked[g][pos[g]].gse)) pos[g]++;
      if (pos[g] < ranked[g].length) {
        taken.add(ranked[g][pos[g]].gse);
        pos[g]++;
        more = true;
      }
    }
  }
  return taken;
}

/** `k` of a study's samples (ranked by matching cells): the largest, then evenly spaced down the ranking. */
export function pickSamples<T>(ranked: T[], k: number): T[] {
  const n = ranked.length;
  if (k >= n) return ranked.slice();
  const out: T[] = [];
  for (let i = 0; i < k; i++) out.push(ranked[Math.floor((i * n) / k)]);
  return out;
}

/**
 * Where each group's cells come from: the studies, the samples drawn from and each sample's share (the rule in the file comment).
 * `groups` are each group's matching samples (one organism); `cellsPerGroup` the cells each group should give. Pure.
 */
export function planSpread(groups: SpreadSample[][], cellsPerGroup: number, o: { maxStudies?: number; maxSamples?: number; maxSampleCells?: number; /** every study the same share, not at least a quarter of one */ balanced?: boolean } = {}): GroupSpread[] {
  const studyRows = groups.map(studiesOf);
  const chosen = chooseStudies(
    studyRows.map((rows) => rows.map((r) => ({ gse: r.gse, cells: r.cells }))),
    o.maxStudies ?? FILE_STUDIES
  );
  const slotsPerGroup = Math.max(1, Math.floor((o.maxSamples ?? FILE_SAMPLES) / Math.max(1, groups.length)));
  const sizePerGroup = (o.maxSampleCells ?? Infinity) / Math.max(1, groups.length);
  return studyRows.map((rows) => {
    const matching = { cells: rows.reduce((n, r) => n + r.cells, 0), samples: rows.reduce((n, r) => n + r.samples.length, 0), studies: rows.length };
    let mine = rows.filter((r) => chosen.has(r.gse));
    if (mine.length > slotsPerGroup) mine = mine.slice(0, slotsPerGroup);
    const slots = apportion(
      slotsPerGroup,
      mine.map((r) => r.cells),
      mine.map((r) => r.samples.length),
      1
    );
    // fewer samples while the ones picked hold more cells than the file's share allows (each study keeps one): the study with the
    // most picks gives one up
    const size = (k: number[]) => mine.reduce((n, r, i) => n + pickSamples(r.samples, k[i]).reduce((m, x) => m + (x.size ?? x.cells), 0), 0);
    while (size(slots) > sizePerGroup) {
      let j = -1;
      slots.forEach((k, i) => k > 1 && (j < 0 || k > slots[j]) && (j = i));
      if (j < 0) break;
      slots[j]--;
    }
    const picked = mine.map((r, i) => pickSamples(r.samples, slots[i]));
    const capacity = picked.map((p) => p.reduce((n, s) => n + s.cells, 0));
    const k = mine.length;
    const studyQuota = apportion(
      cellsPerGroup,
      mine.map((r) => (o.balanced ? 1 : r.cells)),
      capacity,
      k && !o.balanced ? Math.floor(cellsPerGroup / (4 * k)) : 0
    );
    const samples: PlannedSample[] = [];
    const studies: PlannedStudy[] = mine.map((r, i) => {
      const p = picked[i];
      const q = apportion(
        studyQuota[i],
        p.map((s) => s.cells),
        p.map((s) => s.cells),
        0
      );
      p.forEach((s, j) => q[j] > 0 && samples.push({ ...s, quota: q[j] }));
      return { gse: r.gse, cells: r.cells, samples: r.samples.length, chosen: p.length, capacity: capacity[i], quota: studyQuota[i] };
    });
    return { quota: studyQuota.reduce((a, b) => a + b, 0), studies, samples, matching };
  });
}

export interface SpreadRequest {
  samples: PlannedSample[];
  /** cells to ask the index for */
  n: number;
}

/** Studies whose shares need fractions of their drawn cells within this factor of each other share a cell-index request. */
export const BAND = 1.5;

/**
 * A group's studies as cell-index requests. The index draws the same fraction of every cell of one request's samples, whole chunks at
 * a time, so a request's studies should need about the same fraction (share / cells of the samples drawn from): studies are sorted by
 * that fraction and cut where it falls by more than BAND, and past `maxRequests` the rest join the last request. Each request asks
 * for the sum of its studies' shares, so the group gets exactly its cells, and the index's draw (fixed seed) decides each study's and
 * sample's exact count around its share. When the filter is applied here the index draws from every cell of the samples, so the
 * request asks for more in proportion.
 */
export function planRequests(samples: PlannedSample[], maxRequests: number): SpreadRequest[] {
  const studies = new Map<string, PlannedSample[]>();
  for (const s of samples) if (s.quota > 0 && s.cells > 0) (studies.get(s.gse) ?? studies.set(s.gse, []).get(s.gse)!).push(s);
  const rows = [...studies.entries()]
    .map(([gse, list]) => {
      const q = list.reduce((n, s) => n + s.quota, 0);
      const cap = list.reduce((n, s) => n + s.cells, 0);
      return { gse, list, q, r: Math.min(1, q / cap), ask: list.reduce((n, s) => n + (s.quota * s.budget) / s.cells, 0) };
    })
    .sort((a, b) => b.r - a.r || (a.gse < b.gse ? -1 : 1));
  const bands: (typeof rows)[] = [];
  for (const x of rows) {
    const cur = bands[bands.length - 1];
    if (cur && (x.r * BAND >= cur[0].r || bands.length >= Math.max(1, maxRequests))) cur.push(x);
    else bands.push([x]);
  }
  return bands.map((b) => ({
    samples: b.flatMap((x) => x.list).sort((p, q) => (p.gsm < q.gsm ? -1 : 1)),
    n: Math.max(1, Math.min(REQUEST_CELLS, Math.ceil(b.reduce((n, x) => n + x.ask, 0)))),
  }));
}

/**
 * A balanced file's cell-index requests: at most `maxRequests`, each asking for enough that the study needing the largest fraction of its
 * cells gets its share; takeCells then cuts every study to its own. Studies are sorted by that fraction and cut where the cells asked for
 * are fewest, so one small study does not make a request draw everything from the large ones.
 */
export function planBalanced(samples: PlannedSample[], maxRequests = BALANCED_REQUESTS): SpreadRequest[] {
  const studies = new Map<string, PlannedSample[]>();
  for (const s of samples) if (s.quota > 0 && s.cells > 0) (studies.get(s.gse) ?? studies.set(s.gse, []).get(s.gse)!).push(s);
  const rows = [...studies.entries()]
    .map(([gse, list]) => ({ gse, list, r: Math.min(1, list.reduce((n, s) => n + s.quota, 0) / list.reduce((n, s) => n + s.cells, 0)), all: list.reduce((n, s) => n + s.budget, 0) }))
    .sort((a, b) => b.r - a.r || (a.gse < b.gse ? -1 : 1));
  const ask = (xs: typeof rows) => {
    const all = xs.reduce((n, x) => n + x.all, 0);
    return Math.min(all, Math.ceil(all * xs[0].r * BALANCED_MARGIN));
  };
  let cuts = rows.length ? [rows] : [];
  if (maxRequests > 1)
    for (let i = 1; i < rows.length; i++) {
      const two = [rows.slice(0, i), rows.slice(i)];
      const most = (c: (typeof rows)[]) => c.reduce((n, xs) => n + ask(xs), 0);
      if (most(two) < most(cuts)) cuts = two;
    }
  return cuts.map((xs) => ({ samples: xs.flatMap((x) => x.list).sort((p, q) => (p.gsm < q.gsm ? -1 : 1)), n: Math.max(1, Math.min(REQUEST_CELLS, ask(xs))) }));
}

/**
 * A sample's returned columns in the order they are kept. The index returns whole runs of neighboring cells (its chunks), so the
 * columns are split into runs (a gap of more than RUN_GAP columns starts a new one), the runs put in fixed-seed random order, and the
 * columns ascending inside each: cutting this list keeps whole runs, so the cells kept stay in few chunks of the file.
 */
export function keepOrder(gsm: string, cols: number[]): number[] {
  const g = Number(gsm.replace(/^GSM/i, "")) >>> 0;
  const sorted = [...new Set(cols)].sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const c of sorted) {
    const last = runs[runs.length - 1];
    if (last && c - last[last.length - 1] <= RUN_GAP) last.push(c);
    else runs.push([c]);
  }
  runs.sort((a, b) => hash32(SPREAD_SEED, g, a[0]) - hash32(SPREAD_SEED, g, b[0]) || a[0] - b[0]);
  return runs.flat();
}

/**
 * The cells kept: each sample's share of what the index returned. A sample that returned fewer passes the difference to the other
 * samples of its study (in proportion to their shares, as far as they returned more), then to the other studies' samples. Pure.
 */
export function takeCells(samples: PlannedSample[], got: Map<string, number[]>): Map<string, number[]> {
  const avail = samples.map((s) => keepOrder(s.gsm, got.get(s.gsm) ?? []));
  const take = samples.map((s, i) => Math.min(s.quota, avail[i].length));
  const spare = (i: number) => avail[i].length - take[i];
  const give = (idx: number[], amount: number) => {
    if (amount <= 0 || !idx.length) return 0;
    const add = apportion(
      amount,
      idx.map((i) => samples[i].quota),
      idx.map(spare)
    );
    idx.forEach((i, k) => (take[i] += add[k]));
    return add.reduce((a, b) => a + b, 0);
  };
  const studies = new Map<string, number[]>();
  samples.forEach((s, i) => (studies.get(s.gse) ?? studies.set(s.gse, []).get(s.gse)!).push(i));
  let left = 0;
  for (const idx of studies.values()) {
    const short = idx.reduce((n, i) => n + (samples[i].quota - take[i]), 0);
    left += short - give(idx, short);
  }
  give(
    samples.map((_, i) => i),
    left
  );
  const out = new Map<string, number[]>();
  samples.forEach((s, i) => {
    if (take[i] > 0) out.set(s.gsm, avail[i].slice(0, take[i]).sort((a, b) => a - b));
  });
  return out;
}

export interface SpreadFetchOpts {
  /** headers naming the caller to the data Worker (workerHeaders in ./export) */
  headers: Record<string, string>;
  fetcher?: (url: string, init: RequestInit) => Promise<Response>;
}

/** Said when an older data Worker, which counts by the day, refuses. */
export const ALLOWANCE_USED = "Today's free allowance for this network is used up. It starts again at midnight UTC; signing in or sending an API key gives a larger one.";

/** The cell index's refusal, as the caller reads it. */
export function refused(status: number, ans: { message?: string; error?: string }): QueryError {
  if (ans.error === "allowance_used") {
    const { message, ...rest } = ans;
    return new QueryError(message ?? "You have used this month's allowance.", { status: 429, ...rest });
  }
  if (ans.error === "quota_exceeded") return new QueryError(ALLOWANCE_USED, { status: 429, error: "quota_exceeded" });
  return new QueryError(`The cell index refused the sample: ${ans.message ?? ans.error ?? `HTTP ${status}`}`, { status });
}

/** One cell-index request: the matching columns of its samples (filtered here when the index cannot apply the filter). */
async function fetchCells(req: SpreadRequest, where: Expr | null, push: Record<string, unknown> | null, idx: CellIndex, facts: SampleFacts, o: SpreadFetchOpts): Promise<Map<string, number[]>> {
  const body = {
    version: idx.version,
    where: { samples: req.samples.map((s) => s.gsm), ...(push ?? {}) },
    return: "cells",
    n: req.n,
    max_studies: FILE_STUDIES,
    study_rank: "cells",
    seed: SPREAD_SEED,
    sampling: "chunks",
    fields: push ? [] : ["ct", "sex", "anc"],
  };
  const f = o.fetcher ?? ((u: string, init: RequestInit) => fetch(u, init));
  const res = await f(s1Url("s1/cidx/query"), { method: "POST", headers: o.headers, body: JSON.stringify(body) });
  const ans = (await res.json().catch(() => ({}))) as {
    cells?: { gsm: string[]; col: number[]; cell_type?: (string | null)[]; sex?: (string | null)[]; ancestry?: (string | null)[] };
    message?: string;
    error?: string;
  };
  if (!res.ok || !ans.cells) throw refused(res.status, ans);
  const c = ans.cells;
  const keep: ArrayLike<number> = push ? Array.from({ length: c.gsm.length }, (_, i) => i) : filterCellRows(where, idx, facts, { gsm: c.gsm, cell_type: c.cell_type ?? [], sex: c.sex ?? [], ancestry: c.ancestry ?? [] });
  const out = new Map<string, number[]>();
  for (let j = 0; j < keep.length; j++) {
    const i = keep[j];
    (out.get(c.gsm[i]) ?? out.set(c.gsm[i], []).get(c.gsm[i])!).push(c.col[i]);
  }
  return out;
}

export interface SpreadGroupInput {
  where: Expr | null;
  /** the cell index's form of the cell filters (cellPushdown), null when they are applied here */
  push: Record<string, unknown> | null;
  samples: SpreadSample[];
}

export interface SpreadResult {
  plan: GroupSpread;
  /** [GSM, columns] kept, by GSM */
  cells: [string, number[]][];
  /** GSE -> cells kept */
  studies: Record<string, number>;
  requests: number;
}

/** Plan, ask the cell index (every request at once) and keep each sample's share, for every group. */
/**
 * How far a file spreads. `narrow` is the second try of a file the data Worker refused as too large to read (dense cells from many
 * large samples): half the studies and samples, so the file keeps its cells and gives up some spread.
 */
export function spreadLimits(narrow: boolean): { maxStudies: number; maxSamples: number; minSampleCells: number } {
  return narrow ? { maxStudies: Math.ceil(FILE_STUDIES / 2), maxSamples: FILE_SAMPLES / 2, minSampleCells: 30_000 } : { maxStudies: FILE_STUDIES, maxSamples: FILE_SAMPLES, minSampleCells: 60_000 };
}

export async function spreadCells(groups: SpreadGroupInput[], cellsPerGroup: number, idx: CellIndex, facts: SampleFacts, o: SpreadFetchOpts & { narrow?: boolean; balanced?: boolean }): Promise<SpreadResult[]> {
  const lim = spreadLimits(!!o.narrow);
  // the cells of the samples drawn from, as far as the file's bytes allow after the cells kept (at least a few samples' worth)
  const maxSampleCells = Math.max(lim.minSampleCells, (FILE_BYTES - CELL_BYTES * cellsPerGroup * groups.length) / SAMPLE_BYTES);
  const plans = planSpread(
    groups.map((g) => g.samples),
    cellsPerGroup,
    { maxSampleCells, maxStudies: o.balanced ? BALANCED_STUDIES : lim.maxStudies, maxSamples: lim.maxSamples, balanced: o.balanced }
  );
  const perGroup = Math.max(1, Math.floor(FILE_REQUESTS / Math.max(1, groups.length)));
  const reqs = plans.map((p) => (o.balanced ? planBalanced(p.samples) : planRequests(p.samples, perGroup)));
  const answers = await Promise.all(reqs.map((rs, g) => Promise.all(rs.map((r) => fetchCells(r, groups[g].where, groups[g].push, idx, facts, o)))));
  return plans.map((plan, g) => {
    const got = new Map<string, number[]>();
    for (const a of answers[g]) for (const [gsm, cols] of a) got.set(gsm, [...(got.get(gsm) ?? []), ...cols]);
    // the index returned the group's cells (its draw spreads each request over its samples); a filter applied here can leave more
    // than the shares, which are then cut to them
    const kept = groups[g].push && !o.balanced ? got : takeCells(plan.samples, got);
    const gseOf = new Map(plan.samples.map((s) => [s.gsm, s.gse]));
    const studies: Record<string, number> = {};
    const cells = [...kept.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    for (const [gsm, cols] of cells) studies[gseOf.get(gsm)!] = (studies[gseOf.get(gsm)!] ?? 0) + cols.length;
    return { plan, cells, studies, requests: reqs[g].length };
  });
}
