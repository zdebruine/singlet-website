/**
 * Headers that tell the data Worker who is asking. The export itself is retired (owner decision 2026-12-19): /api/cells/export answers
 * 410 with a plan (./local-plan.ts), and the Worker's /s1/cidx/export is read only by the site's own pages (the spatial viewer).
 */
import type { AppEnv } from "../env";
import type { Identity } from "../identity";
import { trustedHeaders } from "../usage";

/** Headers that tell the data Worker who is asking. */
export function workerHeaders(env: AppEnv, request: Request | null, identity: Identity): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const auth = request?.headers.get("authorization") ?? "";
  if (/^Bearer sk_live_/.test(auth)) return { ...h, authorization: auth };
  return { ...h, ...trustedHeaders(env, identity) };
}
