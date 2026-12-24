/**
 * GET /ontology/ and /ontology/<term> — the Singlet Cell Ontology draft pages, for listed accounts only (_shared/ontology.ts).
 * Anyone else, signed in or not, gets a plain 404.
 */
import type { AppEnv } from "../_shared/env";
import { resolveIdentity } from "../_shared/identity";
import { mayReadOntology, ONTOLOGY_PAGE_HEADERS, type OntologyEnv } from "../_shared/ontology";

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } });

export const onRequest: PagesFunction<AppEnv & OntologyEnv & { ASSETS: Fetcher }> = async ({ request, env, waitUntil }) => {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("GET only", { status: 405, headers: { Allow: "GET, HEAD" } });
  const who = await resolveIdentity(request, env, waitUntil);
  const allowed = who.ok && who.identity.kind !== "anonymous" && mayReadOntology(who.identity.userId, env);
  if (!allowed) return notFound();
  const page = await env.ASSETS.fetch(request);
  const headers = new Headers(page.headers);
  for (const [name, value] of Object.entries(ONTOLOGY_PAGE_HEADERS)) headers.set(name, value);
  return new Response(page.body, { status: page.status, statusText: page.statusText, headers });
};
