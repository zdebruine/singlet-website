/**
 * A file of a uniform sample (`sampling: "uniform"` on /api/cells/export): cells drawn from every matching cell of the filter with
 * equal chance, with no floor per study. The site's download asks for it (src/lib/uniform.ts plans the files); the API's and the MCP
 * tool's default stays the spread sample (./spread.ts).
 *
 * One file is one cell-index request over the filter's matching samples (at most FILE_STUDIES studies): the index draws whole chunks
 * (runs of about 35 neighboring cells) at random with a fixed seed until it has `max_cells` cells, so every matching cell of those
 * samples has the same chance. A file that should hold more than one request gives continues from the previous file's `after`
 * (the index's cursor, returned in X-Export-Draw-Next): the next cells in the same random order, none of them repeated.
 *
 * A site download is a chain of such files and says how many cells it holds in all (`total_cells`, no cap) and how many studies it
 * draws from (`download_studies`): more than DOWNLOAD_STUDIES is refused.
 */
import { s1Url } from "../s1-urls";
import type { CellIndex } from "./atlas-index";
import { filterCellRows, QueryError, type Expr } from "./query";
import type { SampleFacts } from "./sample-facts";
import { FILE_STUDIES, keepOrder, REQUEST_CELLS, type SpreadSample } from "./spread";

/** Studies one site download may draw from, signed in or not (owner, 2026-12-15). Cells have no cap: a sample or a study downloads whole. */
export const DOWNLOAD_STUDIES = 50;
export const UNIFORM_SEED = 0;

export const UNIFORM_RULE =
  "A uniform random sample: every matching cell had the same chance to be drawn, with no floor per study. The cells were drawn in runs of about 35 neighboring cells of a sample's file (the cell index's chunks) with a fixed seed, so the same request gives the same file.";

export interface UniformOpts {
  headers: Record<string, string>;
  fetcher?: (url: string, init: RequestInit) => Promise<Response>;
}

export interface UniformResult {
  /** [GSM, columns] kept, by GSM */
  cells: [string, number[]][];
  /** GSE -> cells kept */
  studies: Record<string, number>;
  /** the index's cursor for the next cells of the same draw, or null when none are left */
  next: string | null;
}

/** `total_cells` of a site download: a whole number, or null when not given. */
export function parseTotal(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) throw new QueryError("total_cells is the number of cells of the whole download.");
  return Math.floor(n);
}

/** `download_studies` of a site download: the studies its files draw from, up to DOWNLOAD_STUDIES, or null when not given. */
export function parseStudies(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) throw new QueryError("download_studies is the number of studies the whole download draws from.");
  if (n > DOWNLOAD_STUDIES) throw new QueryError(`A download draws from at most ${DOWNLOAD_STUDIES} studies.`);
  return Math.floor(n);
}

/**
 * The cells of one file of a uniform sample. `samples` are the filter's matching samples (one organism, at most FILE_STUDIES studies);
 * `push` the cell index's form of the cell filters, or null when they are applied here: then the index draws from every cell of the
 * samples (asked for more in proportion) and the matching ones are kept, in the index's run order.
 */
export async function uniformCells(samples: SpreadSample[], n: number, after: string | null, where: Expr | null, push: Record<string, unknown> | null, idx: CellIndex, facts: SampleFacts, o: UniformOpts): Promise<UniformResult> {
  const studies = new Set(samples.map((s) => s.gse));
  if (studies.size > FILE_STUDIES) throw new QueryError(`A uniform file draws from at most ${FILE_STUDIES} studies; this filter matches ${studies.size}. Name fewer samples (a \`gsm\` filter).`);
  const cells = samples.reduce((k, s) => k + s.cells, 0);
  const budget = samples.reduce((k, s) => k + s.budget, 0);
  const ask = push ? n : Math.min(REQUEST_CELLS, Math.ceil((n * budget) / Math.max(1, cells)));
  const body = {
    version: idx.version,
    where: { samples: samples.map((s) => s.gsm), ...(push ?? {}) },
    return: "cells",
    n: Math.max(1, ask),
    max_studies: FILE_STUDIES,
    study_rank: "cells",
    seed: UNIFORM_SEED,
    sampling: "chunks",
    fields: push ? [] : ["ct", "sex", "anc"],
    ...(after ? { cursor: after } : {}),
  };
  const f = o.fetcher ?? ((u: string, init: RequestInit) => fetch(u, init));
  const res = await f(s1Url("s1/cidx/query"), { method: "POST", headers: o.headers, body: JSON.stringify(body) });
  const ans = (await res.json().catch(() => ({}))) as {
    cells?: { gsm: string[]; col: number[]; cell_type?: (string | null)[]; sex?: (string | null)[]; ancestry?: (string | null)[] };
    cursor?: string | null;
    message?: string;
    error?: string;
  };
  if (!res.ok || !ans.cells) throw new QueryError(`The cell index refused the sample: ${ans.message ?? ans.error ?? `HTTP ${res.status}`}`, { status: res.status });
  const c = ans.cells;
  const keep: ArrayLike<number> = push ? Array.from({ length: c.gsm.length }, (_, i) => i) : filterCellRows(where, idx, facts, { gsm: c.gsm, cell_type: c.cell_type ?? [], sex: c.sex ?? [], ancestry: c.ancestry ?? [] });
  const by = new Map<string, number[]>();
  for (let j = 0; j < keep.length; j++) {
    const i = keep[j];
    (by.get(c.gsm[i]) ?? by.set(c.gsm[i], []).get(c.gsm[i])!).push(c.col[i]);
  }
  // a filter applied here can leave more than asked: cut to `n`, whole runs at a time, each sample in proportion
  let got = [...by.values()].reduce((k, v) => k + v.length, 0);
  if (got > n) {
    for (const [gsm, cols] of by) {
      const want = Math.round((cols.length * n) / got);
      by.set(gsm, keepOrder(gsm, cols).slice(0, want));
    }
    got = [...by.values()].reduce((k, v) => k + v.length, 0);
  }
  const gse = new Map(samples.map((s) => [s.gsm, s.gse]));
  const out: [string, number[]][] = [...by.entries()].filter(([, v]) => v.length).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([g, v]) => [g, v.sort((a, b) => a - b)]);
  const st: Record<string, number> = {};
  for (const [g, v] of out) st[gse.get(g) ?? ""] = (st[gse.get(g) ?? ""] ?? 0) + v.length;
  return { cells: out, studies: st, next: ans.cursor ?? null };
}
