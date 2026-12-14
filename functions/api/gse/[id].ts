/**
 * GET /api/gse/:id
 * Study detail — see ../../_shared/study-core for the shape. Accepts an
 * optional API key (rejected when unknown / revoked / expired); no key is
 * needed to read or download.
 *
 * TODO: bundle sample count. The source of truth for how many GSMs are in the
 * published .singlet bundle is the bundle's manifest.json → n_gsms. The packing
 * job should read that value and write it into gse.r2_bundle_n_gsms so this
 * endpoint can return series.bundle_n_samples without hitting R2 per request.
 */
import { serverError } from "../../_shared/errors";
import { corsOk, corsErr, handleOptions } from "../../_shared/cors";
import { cachedJson } from "../../_shared/cache";
import { resolveIdentity } from "../../_shared/identity";
import { GSE_RE, loadStudy } from "../../_shared/study-core";
import { configureS1 } from "../../_shared/s1-urls";
import { isStudyReprocessing, REPROCESSING_NOTE } from "../../_shared/withdrawals";

interface Env {
  DB: D1Database;
  S1_ORIGIN?: string;
  V2_ORIGIN?: string;
}

const DETAIL_TTL = 300;

export const onRequestGet: PagesFunction<Env> = async ({ env, params, request, waitUntil }) => {
  configureS1(env);
  const identity = await resolveIdentity(request, env, waitUntil);
  if (!identity.ok) return identity.response;

  return cachedJson(
    request,
    waitUntil,
    async () => {
      try {
        const id = ((params.id as string) ?? "").toUpperCase();
        if (!GSE_RE.test(id)) return corsErr("Invalid series id", 400);
        const detail = await loadStudy(env.DB, id);
        if (!detail) return corsErr((await isStudyReprocessing(env.DB, id)) ? REPROCESSING_NOTE : `Series ${id} not found`, 404);
        return corsOk(detail);
      } catch (e) {
        return serverError(e, "gse/[id]");
      }
    },
    DETAIL_TTL
  );
};

export const onRequestOptions: PagesFunction<Env> = async () => handleOptions();
