/**
 * GET|POST /api/cells — atlas-wide cell search (functions/_shared/cells; docs/CELL-SEARCH.md).
 *
 *   ?where=<JSON>  or  ?cell_type=T%20cell&sex=female&tissue=lung&not_disease=cancer  or  ?q=<plain English>
 *   &include_low_qc=1 &limit= &offset=
 *
 * Answers: matching cells, studies and samples (most cells first), a breakdown by every facet, the descendant terms each filter
 * matched, the per-cell-range count when n_umi / n_genes are given, and how to slice the cells (/api/cells/slice). GETs are edge-cached
 * for five minutes by their canonical query; an answer that needed a degraded model reading is not cached.
 */
import { handleOptions } from "../../_shared/cors";
import type { AppEnv } from "../../_shared/env";
import { resolveIdentity } from "../../_shared/identity";
import { cachedJson, cacheKey, CELLS_CACHE_TTL, cellSearchResponse, errorResponse, parseCellRequest, refuseApiCaller } from "../../_shared/cells/http";
import { guarded, safeEpoch } from "../../_shared/cells/reliability";
import { withBrowserCookie } from "../../_shared/usage";

async function handle(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void, body: Record<string, unknown> | null): Promise<Response> {
  const id = await resolveIdentity(request, env, waitUntil);
  if (!id.ok) return id.response;
  let p;
  try {
    p = parseCellRequest(new URL(request.url), body);
  } catch (e) {
    return errorResponse(e, "parse");
  }
  const run = async () => (await refuseApiCaller(env, request, id.identity)) ?? (await cellSearchResponse(env, id.identity, waitUntil, p, request).catch((e) => errorResponse(e, "query")));
  // keyed by facts_epoch too, so an answer cached before a metadata backfill is not served after it; without an epoch (D1 unreadable) the answer is not cached
  const epoch = await safeEpoch(env.DB);
  const res = epoch === null ? await run() : await cachedJson(request, waitUntil, run, { ttl: CELLS_CACHE_TTL, key: `${cacheKey(p)}&e=${encodeURIComponent(epoch)}` });
  return withBrowserCookie(id.identity, res);
}

export const onRequestGet: PagesFunction<AppEnv> = ({ request, env, waitUntil }) => guarded(() => handle(request, env, waitUntil, null));

export const onRequestPost: PagesFunction<AppEnv> = ({ request, env, waitUntil }) => guarded(() => post(request, env, waitUntil));

async function post(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(new (await import("../../_shared/cells/query")).QueryError("The body is not JSON."), "parse");
  }
  return handle(request, env, waitUntil, body);
}

export const onRequestOptions: PagesFunction<AppEnv> = () => handleOptions();
