/**
 * GET|POST /api/cells/slice — the cells of a cell search, one page at a time (functions/_shared/cells/slice.ts; docs/CELL-SEARCH.md).
 *
 * Retired for scripts and assistants (owner decision 2026-12-19): 410 `retired` with the plan (samples to load whole, and the code that
 * filters them locally). Only the site's own pages (the Analyze workspace, src/lib/workspace/engine.ts) still read it, from the browser.
 *
 * Same filter parameters as /api/cells, plus page_cells (<= 10,000, default 5,000), cursor (next_cursor of the last page) and
 * modalities. Each page: the cells as [GSM, [columns]] (the input of singlet.s1.atlas.gather), the byte ranges of their matrix chunks
 * per sample object, and the body that streams them in one `POST data.singlet.bio/s1/cidx/gather`. An `Authorization: Bearer` API key
 * is forwarded to the data Worker so the key's allowance applies.
 */
import { handleOptions } from "../../_shared/cors";
import type { AppEnv } from "../../_shared/env";
import { isSiteRequest, resolveIdentity } from "../../_shared/identity";
import { guarded } from "../../_shared/cells/reliability";
import { errorResponse, parseCellRequest, sliceResponse } from "../../_shared/cells/http";
import { withBrowserCookie } from "../../_shared/usage";
import { retiredResponse } from "../../_shared/cells/local-plan";

async function handle(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void, body: Record<string, unknown> | null): Promise<Response> {
  const id = await resolveIdentity(request, env, waitUntil);
  if (!id.ok) return id.response;
  try {
    if (!isSiteRequest(request)) return await retiredResponse(env, id.identity, waitUntil, parseCellRequest(new URL(request.url), body), "/api/cells/slice");
    return withBrowserCookie(id.identity, await sliceResponse(env, request, waitUntil, parseCellRequest(new URL(request.url), body), id.identity));
  } catch (e) {
    return withBrowserCookie(id.identity, errorResponse(e, "slice"));
  }
}

export const onRequestGet: PagesFunction<AppEnv> = ({ request, env, waitUntil }) => guarded(() => handle(request, env, waitUntil, null));

export const onRequestPost: PagesFunction<AppEnv> = ({ request, env, waitUntil }) =>
  guarded(async () => handle(request, env, waitUntil, (await request.json().catch(() => ({}))) as Record<string, unknown>));

export const onRequestOptions: PagesFunction<AppEnv> = () => handleOptions();
