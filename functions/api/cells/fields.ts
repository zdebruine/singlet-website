/**
 * GET /api/cells/fields — the cell-search vocabulary: every filter, its level (cell / sample / study), ontology, source table, the
 * share of the served atlas it covers, and its most common values. Edge-cached for an hour, keyed by facts_epoch so a metadata
 * backfill shows within five minutes.
 */
import { handleOptions } from "../../_shared/cors";
import type { AppEnv } from "../../_shared/env";
import { cachedJson, errorResponse, fieldsBody, json, loadInputs } from "../../_shared/cells/http";
import { guarded, safeEpoch } from "../../_shared/cells/reliability";

export const onRequestGet: PagesFunction<AppEnv> = ({ request, env, waitUntil }) =>
  guarded(async () => {
    const run = async () => {
      try {
        return json(200, fieldsBody(await loadInputs(env, waitUntil)));
      } catch (e) {
        return errorResponse(e, "fields");
      }
    };
    const epoch = await safeEpoch(env.DB);
    return epoch === null ? run() : cachedJson(request, waitUntil, run, { ttl: 3600, key: `v=1&e=${encodeURIComponent(epoch)}` });
  });

export const onRequestOptions: PagesFunction<AppEnv> = () => handleOptions();
