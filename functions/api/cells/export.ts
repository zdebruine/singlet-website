/**
 * GET|POST /api/cells/export — retired (owner decision 2026-12-19). The server no longer decodes cells for a caller: 410 `retired`.
 * With a filter (the same parameters as /api/cells) the body carries `plan`: the samples and studies that hold the matching cells, the
 * day's study cap and Python / R code that loads them whole and keeps the matching cells on the caller's computer
 * (functions/_shared/cells/local-plan.ts). Without a filter, `plan` points to https://singlet.bio/docs#downloads.
 */
import { handleOptions } from "../../_shared/cors";
import type { AppEnv } from "../../_shared/env";
import { resolveIdentity } from "../../_shared/identity";
import { guarded } from "../../_shared/cells/reliability";
import { parseCellRequest } from "../../_shared/cells/http";
import { retiredResponse } from "../../_shared/cells/local-plan";

async function handle(request: Request, env: AppEnv, waitUntil: (p: Promise<unknown>) => void, body: Record<string, unknown> | null): Promise<Response> {
  const id = await resolveIdentity(request, env, waitUntil);
  if (!id.ok) return id.response;
  let p = null;
  try {
    p = parseCellRequest(new URL(request.url), body);
  } catch {
    /* no readable filter: the pointer to the docs */
  }
  return retiredResponse(env, id.identity, waitUntil, p, "/api/cells/export");
}

export const onRequestGet: PagesFunction<AppEnv> = ({ request, env, waitUntil }) => guarded(() => handle(request, env, waitUntil, null));

export const onRequestPost: PagesFunction<AppEnv> = ({ request, env, waitUntil }) =>
  guarded(async () => handle(request, env, waitUntil, (await request.json().catch(() => ({}))) as Record<string, unknown>));

export const onRequestOptions: PagesFunction<AppEnv> = () => handleOptions();
