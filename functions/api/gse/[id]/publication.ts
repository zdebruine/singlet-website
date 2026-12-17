/**
 * GET /api/gse/:id/publication
 * The study's papers (title, journal, year, DOI, authors) from PubMed, for a study page whose catalog record holds only the PubMed ids.
 * The ids are the study's own (gse.pubmed_ids), so this is not a general PubMed proxy. One esummary request per cache miss; answers are
 * kept at the edge for a week. Nothing is written to D1. A withheld study answers 404.
 */
import { serverError } from "../../../_shared/errors";
import { corsOk, corsErr, handleOptions } from "../../../_shared/cors";
import { cachedJson, NO_CACHE_HEADER } from "../../../_shared/cache";
import { GSE_RE } from "../../../_shared/study-core";
import { safeList } from "../../../_shared/json";
import { isStudyWithheld } from "../../../_shared/withdrawals";
import { ESUMMARY, parseEsummary, PMID_RE } from "../../../_shared/publication";

interface Env {
  DB: D1Database;
}

const TTL = 7 * 24 * 3600;
const UA = { "user-agent": "singlet.bio study page (https://singlet.bio)" };

export const onRequestGet: PagesFunction<Env> = async ({ env, params, request, waitUntil }) => {
  const id = ((params.id as string) ?? "").toUpperCase();
  if (!GSE_RE.test(id)) return corsErr("Invalid GSE accession", 400);
  return cachedJson(
    request,
    waitUntil,
    async () => {
      try {
        if (await isStudyWithheld(env.DB, id)) return corsErr(`${id} is not in the atlas`, 404);
        const row = await env.DB.prepare(`SELECT pubmed_ids FROM gse WHERE id = ?`).bind(id).first<{ pubmed_ids: string | null }>();
        if (!row) return corsErr(`No such study ${id}`, 404);
        const pmids = safeList(row.pubmed_ids).filter((p) => PMID_RE.test(p)).slice(0, 10);
        if (!pmids.length) return corsOk({ study: id, papers: [] });
        const res = await fetch(`${ESUMMARY}?db=pubmed&retmode=json&id=${pmids.join(",")}`, { headers: UA }).catch(() => null);
        if (!res?.ok) {
          // PubMed unreachable: say so without storing the empty answer
          const r = corsOk({ study: id, papers: [], unavailable: true });
          r.headers.set(NO_CACHE_HEADER, "1");
          return r;
        }
        return corsOk({ study: id, papers: parseEsummary(await res.json(), pmids), source: "PubMed esummary" });
      } catch (e) {
        return serverError(e, "gse/[id]/publication");
      }
    },
    TTL
  );
};

export const onRequestOptions: PagesFunction<Env> = async () => handleOptions();
