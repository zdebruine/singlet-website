/**
 * What keeps /api/cells from ever answering with an unhandled Worker exception (Cloudflare error 1101).
 *
 * Route code awaits a few things before it reaches the handled query path (the facts epoch in the cache key, the caller's identity); a
 * throw there escapes the route as a bare "error code: 1101". `guarded` wraps a handler so any escape becomes a 503 with a short message
 * and Retry-After, and `safeEpoch` reads the facts epoch without ever throwing.
 */
import { CORS_HEADERS } from "../cors";
import { factsEpoch } from "./sample-facts";
import { IndexUnavailableError } from "./atlas-index";

/** The facts epoch for a cache key, or null when D1 could not be read (callers then skip the edge cache for this request). */
export async function safeEpoch(db: D1Database): Promise<string | null> {
  try {
    return await factsEpoch(db);
  } catch (e) {
    console.error("[cells epoch]", e instanceof Error ? e.message : String(e));
    return null;
  }
}

export function unavailable(retryAfter = 15): Response {
  return new Response(JSON.stringify({ error: "unavailable", message: "Cell search could not answer right now. Try again in a minute." }), {
    status: 503,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": String(retryAfter) },
  });
}

/** A 503 always says when to come back. */
export function withRetryAfter(res: Response, retryAfter = 15): Response {
  if (res.status !== 503 || res.headers.has("Retry-After")) return res;
  const headers = new Headers(res.headers);
  headers.set("Retry-After", String(retryAfter));
  return new Response(res.body, { status: 503, statusText: res.statusText, headers });
}

/** Run a route handler; whatever it throws becomes a handled 503, and every 503 carries Retry-After. */
export async function guarded(run: () => Promise<Response>): Promise<Response> {
  try {
    return withRetryAfter(await run());
  } catch (e) {
    console.error("[cells route]", e instanceof Error ? (e.stack ?? e.message) : String(e));
    return unavailable(e instanceof IndexUnavailableError ? e.retryAfter : 15);
  }
}
