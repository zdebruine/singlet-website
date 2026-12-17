/**
 * GET /api/usage — how much of this month's free use is gone, as a percent (docs/USAGE-CAP.md).
 *
 *   { signed_in, percent, resets_at, signed_out_share }
 *
 * `percent` is 0 to 100 of the limit that will stop this caller first; null when it cannot be read, and the meter hides. `signed_out_share`
 * is the percent used of what everybody signed out on this network shares, null when signed in. Reading it is free, sets no cookie and is
 * never cached. Works with the session, an API key, or signed out.
 */
import type { AppEnv } from "../_shared/env";
import { CORS_HEADERS, handleOptions } from "../_shared/cors";
import { isSignedIn, resolveIdentity } from "../_shared/identity";
import { meter } from "../_shared/usage";
import { usageResetsAt } from "../_shared/usage-cap";

export interface UsageAnswer {
  signed_in: boolean;
  percent: number | null;
  resets_at: string;
  signed_out_share: number | null;
}

export const onRequestGet: PagesFunction<AppEnv> = async ({ request, env, waitUntil }) => {
  const id = await resolveIdentity(request, env, waitUntil);
  if (!id.ok) return id.response;
  const r = await meter(env, id.identity, { op: "status" });
  const u = r.state === "ok" ? r.usage : null;
  const body: UsageAnswer = {
    signed_in: isSignedIn(id.identity),
    percent: u?.percent ?? null,
    resets_at: u?.resets_at ?? new Date(usageResetsAt()).toISOString(),
    signed_out_share: u?.shared_percent ?? null,
  };
  return new Response(JSON.stringify(body), { headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } });
};

export const onRequestOptions: PagesFunction<AppEnv> = async () => handleOptions();
