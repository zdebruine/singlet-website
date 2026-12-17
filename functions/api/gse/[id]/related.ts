/**
 * GET /api/gse/:id/related — up to 8 related studies.
 *
 * Same publication first (a shared PubMed id), then studies that share the
 * organism plus a tissue group and disease group, biggest first. Both tiers
 * only return downloadable studies, with the same predicate search uses
 * (DOWNLOADABLE_SQL: a file, usable count data, reference matches species),
 * and never match on placeholder groups ("Other", "Other / unspecified",
 * "Unknown"), which say nothing about the study. Nothing is invented: a study
 * only appears if the catalog says so.
 *
 * A failed query is a 500, never an empty list: cachedJson stores only 200s,
 * so a D1 hiccup must not leave the panel empty for the whole TTL.
 */
import { serverError } from "../../../_shared/errors";
import { corsOk, corsErr, handleOptions } from "../../../_shared/cors";
import { cachedJson } from "../../../_shared/cache";
import { GSE_RE } from "../../../_shared/study-core";
import { ensureCatalogColumns } from "../../../_shared/catalog-refresh";
import { relatedStudies } from "../../../_shared/related-core";

export type { RelatedStudy } from "../../../_shared/related-core";

interface Env {
  DB: D1Database;
}

const TTL = 3600;

export const onRequestGet: PagesFunction<Env> = async ({ env, params, request, waitUntil }) => {
  const id = String(params.id ?? "").toUpperCase();
  if (!GSE_RE.test(id)) return corsErr("Invalid series id", 400);

  return cachedJson(
    request,
    waitUntil,
    async () => {
      try {
        // DOWNLOADABLE_SQL reads gse_meta.n_usable_samples / reference_mismatch,
        // which are created on demand (a fresh or preview D1 lacks them).
        await ensureCatalogColumns(env.DB).catch(() => undefined);
        const out = await relatedStudies(env.DB, id);
        if (!out) return corsErr(`Series ${id} not found`, 404);
        return corsOk({ gse_id: id, total: out.length, related: out });
      } catch (e) {
        return serverError(e, "gse/[id]/related");
      }
    },
    TTL
  );
};

export const onRequestOptions: PagesFunction<Env> = async () => handleOptions();
