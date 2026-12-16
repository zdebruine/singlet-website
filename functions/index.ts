/**
 * GET / — the prerendered home page with its atlas totals made live (functions/_shared/home-totals.ts).
 *
 * The static HTML holds the totals of the last build. This function reads the same live numbers as /api/stats (computeStats, D1),
 * keeps them in the edge cache for 5 minutes, and swaps them into the HTML. When the query fails the HTML goes out as built.
 */
import type { AppEnv } from "./_shared/env";
import { computeStats } from "./_shared/stats-core";
import { ensureCatalogColumns } from "./_shared/catalog-refresh";
import { fillHomeTotals, readTotals, type HomeTotals } from "./_shared/home-totals";

const TTL = 300;

async function liveTotals(env: AppEnv, origin: string, waitUntil: (p: Promise<unknown>) => void): Promise<HomeTotals | null> {
  let cache: Cache | null = null;
  try {
    cache = (caches as unknown as { default?: Cache }).default ?? null;
  } catch {
    cache = null;
  }
  const key = new Request(`${origin}/__home-totals`);
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return readTotals(await hit.json().catch(() => null));
  }
  try {
    await ensureCatalogColumns(env.DB);
    const s = await computeStats(env.DB);
    const t = readTotals(s && { cells_in_files: s.cells_in_files, samples_in_files: s.samples_in_files, studies_with_files: s.studies_with_files });
    if (t && cache) waitUntil(cache.put(key, new Response(JSON.stringify(t), { headers: { "Cache-Control": `public, max-age=${TTL}` } })).catch(() => undefined));
    return t;
  } catch {
    return null;
  }
}

export const onRequestGet: PagesFunction<AppEnv & { ASSETS: Fetcher }> = async ({ request, env, waitUntil }) => {
  const page = await env.ASSETS.fetch(request);
  const type = page.headers.get("Content-Type") ?? "";
  if (page.status !== 200 || !type.includes("text/html")) return page;
  const html = await page.text();
  const live = await liveTotals(env, new URL(request.url).origin, waitUntil);
  const headers = new Headers(page.headers);
  headers.delete("Content-Length");
  headers.delete("ETag");
  headers.set("X-Home-Totals", live ? "live" : "built");
  return new Response(live ? fillHomeTotals(html, live) : html, { status: 200, headers });
};
