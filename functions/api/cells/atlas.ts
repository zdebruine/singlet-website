/**
 * GET /api/cells/atlas — the whole atlas as one cube for the search page (functions/_shared/cells/atlas-cube.ts): every served summary
 * row and every sample's facts, gzip-compressed binary.
 *
 * Without `v` it redirects to the current build's address (`?v=<index version>&e=<facts epoch>&a=<studies with authors>&l=<layout>`),
 * which is immutable: the browser and the edge keep it until the index, the facts, the study authors or the format change.
 */
import { handleOptions } from "../../_shared/cors";
import type { AppEnv } from "../../_shared/env";
import { ATLAS_LAYOUT, buildAtlasCube, studyInfo } from "../../_shared/cells/atlas-cube";
import { fillAuthors } from "../../_shared/cells/authors";
import { fillPublications } from "../../_shared/cells/publications";
import { errorResponse, loadInputs } from "../../_shared/cells/http";
import { factsEpoch } from "../../_shared/cells/sample-facts";
import { guarded } from "../../_shared/cells/reliability";

async function currentKey(env: AppEnv, version: string): Promise<string> {
  const [e, a] = await Promise.all([factsEpoch(env.DB), env.DB.prepare("SELECT (SELECT COUNT(*) FROM gse_authors) + (SELECT COUNT(*) FROM publications WHERE journal IS NOT NULL) AS n").first<{ n: number }>().catch(() => ({ n: 0 }))]);
  return new URLSearchParams({ v: version, e, a: String(a?.n ?? 0), l: String(ATLAS_LAYOUT) }).toString();
}

export const onRequestGet: PagesFunction<AppEnv> = ({ request, env, waitUntil }) => guarded(() => atlas(request, env, waitUntil));

async function atlas(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const url = new URL(request.url);
  try {
    const inputs = await loadInputs(env, waitUntil);
    const want = await currentKey(env, inputs.idx.version);
    const asked = new URLSearchParams({ v: url.searchParams.get("v") ?? "", e: url.searchParams.get("e") ?? "", a: url.searchParams.get("a") ?? "", l: url.searchParams.get("l") ?? "" }).toString();
    if (asked !== want) {
      return new Response(null, { status: 302, headers: { Location: `${url.pathname}?${want}`, "Cache-Control": "no-store" } });
    }
    const cache = (caches as unknown as { default: Cache }).default;
    const key = new Request(`${url.origin}${url.pathname}?${want}`);
    const hit = await cache.match(key);
    if (hit) return hit;
    const t0 = Date.now();
    const built = await buildAtlasCube(inputs.idx, inputs.facts, (g) => studyInfo(env.DB, g));
    const res = new Response(built.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Atlas-Rows": String(built.rows),
        "X-Atlas-Raw-Bytes": String(built.raw),
        "Server-Timing": `build;dur=${Date.now() - t0}`,
      },
    });
    waitUntil(cache.put(key, res.clone()));
    // studies still without authors or a paper's journal: look up a bounded batch (the next build shows them)
    waitUntil(
      fillAuthors(env.DB, 200, 20)
        .then(() => fillPublications(env.DB))
        .catch(() => undefined)
    );
    return res;
  } catch (e) {
    return errorResponse(e, "atlas");
  }
}

export const onRequestOptions: PagesFunction<AppEnv> = () => handleOptions();
