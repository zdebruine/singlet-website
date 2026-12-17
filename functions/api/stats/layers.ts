/**
 * GET /api/stats/layers — how many downloadable studies hold each layer beyond gene counts
 * (splicing, junctions, donors, …). See ../../_shared/layers-core.
 *
 * Computed at most every 12 h (meta_cache) and cached at the edge for an hour. Public.
 */
import { serverError } from "../../_shared/errors";
import { corsOk, handleOptions } from "../../_shared/cors";
import { cachedJson, metaCached } from "../../_shared/cache";
import { computeLayerStats, LAYER_STATS_KEY, LAYER_STATS_MAX_AGE_MS } from "../../_shared/layers-core";

interface Env {
  DB: D1Database;
}

export const onRequestGet: PagesFunction<Env> = async ({ env, request, waitUntil }) =>
  cachedJson(
    request,
    waitUntil,
    async () => {
      try {
        return corsOk(await metaCached(env.DB, waitUntil, LAYER_STATS_KEY, LAYER_STATS_MAX_AGE_MS, () => computeLayerStats(env.DB)));
      } catch (e) {
        return serverError(e, "stats/layers");
      }
    },
    // The key carries the payload version, so a change of shape or of what is counted never meets an old cached copy.
    { ttl: 3600, key: "v4" },
  );

export const onRequestOptions: PagesFunction<Env> = async () => handleOptions();
