/**
 * GET /api/gse
 * Flat listing of series straight off the `gse` table.
 *
 * Supported: q (FTS; words only — operators and punctuation are ignored),
 *            organism, has_bundle, has_pubmed, min_cells, max_cells,
 *            min_samples, min_done, page, page_size, sort, asc
 *
 * Cached at the edge for CATALOG_CACHE_TTL seconds, keyed on the full URL.
 *
 * Anything this endpoint cannot honour is rejected with 400 rather than
 * silently ignored. Sample-derived facets (tissue_group, disease_group,
 * assay_family, protocol, reference_build, year, cell_type, …) require the
 * `gse_meta` join and live on /api/search.
 */
import { studyServedSql } from "../../_shared/withdrawals";
import { serverError } from "../../_shared/errors";
import { corsOk, corsErr, handleOptions, intParam, clampPageSize } from "../../_shared/cors";
import { cachedJson, CATALOG_CACHE_TTL } from "../../_shared/cache";
import { safeList } from "../../_shared/json";
import { tokenizeQuery } from "../../_shared/search-core";
import { studyS1Map } from "../../_shared/file-facts";
import { s1Available } from "../../_shared/s1-catalog";

interface Env {
  DB: D1Database;
}

const ALLOWED_SORT_COLS = new Set([
  "id", "title", "organism", "n_gsm_total", "n_gsm_done",
  "n_cells", "submitted_date", "last_updated"
]);

/** Every query param this endpoint understands. */
const KNOWN_PARAMS = new Set([
  "q", "organism", "has_bundle", "has_pubmed",
  "min_cells", "max_cells", "min_samples", "min_done",
  "page", "page_size", "sort", "asc",
]);

/** Params that are valid on /api/search but cannot be answered here. */
const SEARCH_ONLY_PARAMS = new Set([
  "tissue_group", "disease_group", "assay_family", "cell_type", "protocol",
  "reference_build", "year", "year_min", "year_max", "min_file_samples",
  "min_file_cells", "max_file_bytes", "has_conditions", "level", "limit", "format",
]);

/** Parse a tri-state boolean param. Returns undefined for absent, null for invalid. */
function boolParam(url: URL, key: string): boolean | null | undefined {
  const raw = url.searchParams.get(key);
  if (raw == null) return undefined;
  const v = raw.trim().toLowerCase();
  if (["1", "true", "yes"].includes(v)) return true;
  if (["0", "false", "no"].includes(v)) return false;
  return null;
}

// Edge-cached: an uncached full COUNT on every pageview is what exhausted the
// D1 read quota on 2026-09-03 (see ../../_shared/cache). Only 200s are stored.
export const onRequestGet: PagesFunction<Env> = async ({ env, request, waitUntil }) =>
  cachedJson(request, waitUntil, () => listSeries(env, request), CATALOG_CACHE_TTL);

/** Cells called in the study's file (gse_meta.n_usable_cells); the catalog's gse.n_cells (raw barcodes) is not served. */
const FILE_CELLS = "COALESCE((SELECT m.n_usable_cells FROM gse_meta m WHERE m.gse_id = gse.id), 0)";

async function listSeries(env: Env, request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);

    // ── Validate params up front; never silently drop a filter ──────────────
    const unknown: string[] = [];
    const searchOnly: string[] = [];
    const paramKeys = new Set<string>(); url.searchParams.forEach((_v, k) => paramKeys.add(k)); for (const key of paramKeys) {
      if (KNOWN_PARAMS.has(key)) continue;
      (SEARCH_ONLY_PARAMS.has(key) ? searchOnly : unknown).push(key);
    }
    if (searchOnly.length) {
      return corsErr(
        `/api/gse cannot filter on: ${searchOnly.sort().join(", ")}. ` +
          `These are sample-derived facets — use /api/search instead.`,
        400
      );
    }
    if (unknown.length) {
      return corsErr(
        `Unknown query parameter(s): ${unknown.sort().join(", ")}. ` +
          `Supported: ${[...KNOWN_PARAMS].sort().join(", ")}.`,
        400
      );
    }

    const q = url.searchParams.get("q")?.trim() ?? "";
    const organism = url.searchParams.get("organism") ?? "";
    const minCells = url.searchParams.get("min_cells") ? parseInt(url.searchParams.get("min_cells")!, 10) : null;
    const maxCells = url.searchParams.get("max_cells") ? parseInt(url.searchParams.get("max_cells")!, 10) : null;
    const minSamples = url.searchParams.get("min_samples") ? parseInt(url.searchParams.get("min_samples")!, 10) : null;
    const minDone = url.searchParams.get("min_done") ? parseInt(url.searchParams.get("min_done")!, 10) : null;
    const page = Math.max(0, intParam(url, "page", 0));
    const pageSize = clampPageSize(intParam(url, "page_size", 25));

    const hasBundle = boolParam(url, "has_bundle");
    if (hasBundle === null) return corsErr(`Invalid has_bundle: expected true or false.`, 400);
    const hasPubmed = boolParam(url, "has_pubmed");
    if (hasPubmed === null) return corsErr(`Invalid has_pubmed: expected true or false.`, 400);

    const sortRaw = url.searchParams.get("sort");
    if (sortRaw && !ALLOWED_SORT_COLS.has(sortRaw)) {
      return corsErr(
        `Invalid sort column "${sortRaw}". Allowed: ${[...ALLOWED_SORT_COLS].sort().join(", ")}.`,
        400
      );
    }
    const sort = sortRaw ?? null;
    const asc = url.searchParams.get("asc") === "1";

    const dir = asc ? "ASC" : "DESC";
    const offset = page * pageSize;

    // Default ordering: series with completed samples and real data first.
    const orderBy = sort
      ? `${sort} ${dir} NULLS LAST`
      : `(n_gsm_done > 0) DESC, n_cells DESC`;

    // Build WHERE clauses. Withdrawals: a withheld study is never listed.
    const conditions: string[] = [studyServedSql("gse.id")];
    const params: (string | number)[] = [];

    // Never bind raw input into MATCH (`x*`, `foo"`, `a OR` are FTS5 syntax
    // errors → 500): tokenizeQuery quotes every word as an FTS5 string and ANDs
    // them, as /api/search does. Nothing searchable left → no text filter.
    const match = q ? tokenizeQuery(q).and : null;
    if (match) {
      conditions.push("id IN (SELECT id FROM fts_gse WHERE fts_gse MATCH ?)");
      params.push(match);
    }
    if (organism) {
      conditions.push("organism = ?");
      params.push(organism);
    }
    if (minCells != null && !isNaN(minCells)) {
      conditions.push(`${FILE_CELLS} >= ?`);
      params.push(minCells);
    }
    if (maxCells != null && !isNaN(maxCells)) {
      conditions.push(`${FILE_CELLS} <= ?`);
      params.push(maxCells);
    }
    if (minSamples != null && !isNaN(minSamples)) {
      conditions.push("n_gsm_total >= ?");
      params.push(minSamples);
    }
    if (minDone != null && !isNaN(minDone)) {
      conditions.push("n_gsm_done >= ?");
      params.push(minDone);
    }
    if (hasBundle !== undefined) {
      // A file is the legacy single file (its key stays in the catalog after the file is retired) or, for a study served from s1, its manifest.
      const hasKey = "(r2_bundle_key IS NOT NULL AND r2_bundle_key != '')";
      const served = (await s1Available(env.DB))
        ? "id IN (SELECT s.gse_id FROM s1_study s JOIN s1_migration m ON m.gse_id = s.gse_id WHERE m.status IN ('verified', 'retired'))"
        : null;
      conditions.push(hasBundle ? `(${hasKey}${served ? ` OR ${served}` : ""})` : `(NOT ${hasKey}${served ? ` AND NOT ${served}` : ""})`);
    }
    if (hasPubmed !== undefined) {
      conditions.push(
        hasPubmed
          ? "(pubmed_ids IS NOT NULL AND pubmed_ids NOT IN ('', '[]'))"
          : "(pubmed_ids IS NULL OR pubmed_ids IN ('', '[]'))"
      );
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    // Count
    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) as n FROM gse ${where}`
    ).bind(...params).first<{ n: number }>();
    const total = countRow?.n ?? 0;

    // Data
    const rows = await env.DB.prepare(
      `SELECT id, title, organism, n_gsm_total, n_gsm_done, n_gsm_failed, ${FILE_CELLS} AS n_cells,
              pubmed_ids, r2_bundle_key, r2_bundle_bytes, submitted_date, last_updated
       FROM gse ${where}
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`
    ).bind(...params, pageSize, offset).all<Record<string, unknown>>();

    // Studies served from s1 say where their files are; a retired study's legacy key and size are replaced (the file is deleted).
    const facts = await studyS1Map(env.DB, rows.results.map((r) => String(r.id)));
    const data = rows.results.map(r => {
      const s1 = facts.get(String(r.id)) ?? null;
      const gone = !!s1 && !s1.legacy_available;
      return {
        ...r,
        ...(gone ? { r2_bundle_key: null, r2_bundle_bytes: s1!.bytes ?? r.r2_bundle_bytes } : {}),
        s1,
        v2: s1, // DUAL: old name of the block
        pubmed_ids: safeList(r.pubmed_ids),
      };
    });

    return corsOk({ total, page, page_size: pageSize, data });
  } catch (e) {
    return serverError(e, "gse/index");
  }
}

export const onRequestOptions: PagesFunction<Env> = async () => handleOptions();
