/**
 * GET /study/<GSE> — the app shell with the study's own head and a plain-HTML summary (functions/_shared/study-page.ts), so a search
 * engine, a link preview or an assistant that does not run JavaScript reads what the study is. The app replaces the summary when it starts.
 *
 * Cost: one Function request per page view. The study's facts (a few keyed D1 reads, never a write) are kept in the edge cache for
 * FACTS_TTL per data centre; the shell is the static dist/spa.html, fetched from the deployment's own assets on every request, so a deploy
 * never leaves a page pointing at scripts that are gone. When D1 fails, the plain shell goes out as before, uncached.
 *
 * A withheld or unknown study answers 404 with the shell (the app draws its "No such study" page) and `noindex`. A served study that is not
 * downloadable keeps its head but is `noindex` and stays out of the sitemap.
 */
import { loadStudyPage, renderMissingPage, renderStudyPage, STUDY_PAGE_VERSION, type StudyPage } from "../_shared/study-page";
import { configureS1 } from "../_shared/s1-urls";

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  S1_ORIGIN?: string;
  V2_ORIGIN?: string;
}

/** Seconds a study's facts stay in one data centre's cache. The catalog changes about daily; a withdrawal shows within this. */
export const FACTS_TTL = 1800;
const MISSING_TTL = 300;
const GSE = /^GSE\d{1,9}$/i;

function edgeCache(): Cache | null {
  try {
    return (caches as unknown as { default?: Cache }).default ?? null;
  } catch {
    return null;
  }
}

async function facts(env: Env, origin: string, gse: string, waitUntil: (p: Promise<unknown>) => void): Promise<StudyPage | null> {
  const cache = edgeCache();
  const key = new Request(`${origin}/__study-page/${gse}?v=${STUDY_PAGE_VERSION}`);
  if (cache) {
    const hit = await cache.match(key).catch(() => undefined);
    if (hit) {
      const page = (await hit.json().catch(() => null)) as StudyPage | null;
      if (page && (page.kind === "study" || page.kind === "missing")) return page;
    }
  }
  try {
    const page = await loadStudyPage(env.DB, gse);
    const ttl = page.kind === "study" ? FACTS_TTL : MISSING_TTL;
    if (cache) waitUntil(cache.put(key, new Response(JSON.stringify(page), { headers: { "Cache-Control": `public, max-age=${ttl}` } })).catch(() => undefined));
    return page;
  } catch {
    return null;
  }
}

export const onRequest: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("GET only", { status: 405, headers: { Allow: "GET, HEAD" } });
  const url = new URL(request.url);
  let raw: string;
  try {
    raw = decodeURIComponent(url.pathname.slice("/study/".length)).replace(/\/+$/, "");
  } catch {
    raw = "";
  }
  // One address per study: /study/gse138867 and /study/GSE138867/ go to /study/GSE138867.
  if (GSE.test(raw) && url.pathname !== `/study/${raw.toUpperCase()}`) {
    return Response.redirect(`${url.origin}/study/${raw.toUpperCase()}${url.search}`, 301);
  }

  // No conditional headers: the page differs from the shell, so the shell's ETag must not answer for it.
  const shellRes = await env.ASSETS.fetch(new Request(`${url.origin}/spa`, { headers: { Accept: "text/html" } }));
  const type = shellRes.headers.get("Content-Type") ?? "";
  if (shellRes.status !== 200 || !type.includes("text/html")) return shellRes;
  const shell = await shellRes.text();
  const headers = new Headers(shellRes.headers);
  headers.delete("Content-Length");
  headers.delete("ETag");
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");

  const gse = raw.toUpperCase();
  if (!GSE.test(gse)) {
    headers.set("X-Robots-Tag", "noindex");
    return new Response(request.method === "HEAD" ? null : renderMissingPage(shell, raw.slice(0, 40)), { status: 404, headers });
  }
  configureS1(env);
  const page = await facts(env, url.origin, gse, waitUntil);
  if (!page) {
    headers.set("X-Study-Page", "shell");
    return new Response(request.method === "HEAD" ? null : shell, { status: 200, headers });
  }
  if (page.kind === "missing") {
    headers.set("X-Robots-Tag", "noindex");
    headers.set("X-Study-Page", "missing");
    return new Response(request.method === "HEAD" ? null : renderMissingPage(shell, gse), { status: 404, headers });
  }
  if (!page.facts.indexable) headers.set("X-Robots-Tag", "noindex");
  headers.set("X-Study-Page", page.facts.indexable ? "study" : "study-noindex");
  if (page.facts.s1) headers.append("Link", `</api/croissant/${gse}>; rel="describedby"; type="application/ld+json"`);
  return new Response(request.method === "HEAD" ? null : renderStudyPage(shell, page.facts), { status: 200, headers });
};
