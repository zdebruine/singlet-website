/**
 * GET|POST /api/cells/slice — the cells of a cell search, one page at a time (functions/_shared/cells/slice.ts; docs/CELL-SEARCH.md).
 *
 * Same filter parameters as /api/cells, plus page_cells (<= 10,000, default 5,000), cursor (next_cursor of the last page) and
 * modalities. Each page: the cells as [GSM, [columns]] (the input of singlet.s1.atlas.gather), the byte ranges of their matrix chunks
 * per sample object, and the body that streams them in one `POST data.singlet.bio/s1/cidx/gather`. An `Authorization: Bearer` API key
 * is forwarded to the data Worker so the key's allowance applies.
 */
import { handleOptions } from "../../_shared/cors";
import type { AppEnv } from "../../_shared/env";
import { resolveIdentity } from "../../_shared/identity";
import { guarded } from "../../_shared/cells/reliability";
import { errorResponse, parseCellRequest, sliceResponse } from "../../_shared/cells/http";
import { withBrowserCookie } from "../../_shared/usage";

async function handle(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void, body: Record<string, unknown> | null): Promise<Response> {
  const id = await resolveIdentity(request, env, waitUntil);
  if (!id.ok) return id.response;
  try {
    return withBrowserCookie(id.identity, await sliceResponse(env, request, waitUntil, parseCellRequest(new URL(request.url), body), id.identity));
  } catch (e) {
    return withBrowserCookie(id.identity, errorResponse(e, "slice"));
  }
}

export const onRequestGet: PagesFunction<AppEnv> = ({ request, env, waitUntil }) => guarded(() => handle(request, env, waitUntil, null));

export const onRequestPost: PagesFunction<AppEnv> = ({ request, env, waitUntil }) =>
  guarded(async () => handle(request, env, waitUntil, (await request.json().catch(() => ({}))) as Record<string, unknown>));

export const onRequestOptions: PagesFunction<AppEnv> = () => handleOptions();
