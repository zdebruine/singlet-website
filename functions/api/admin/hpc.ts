/**
 * GET /api/admin/hpc?range=24h|7d|all — the latest Clipper snapshot and the history points for the /HPC-dashboard page.
 * Site admins only (ANALYTICS_ADMINS, the same list as /api/admin/analytics). Data posted by POST /api/ingest/hpc-ops.
 */
import type { AppEnv } from "../../_shared/env";
import { requireUser } from "../../_shared/identity";
import { inRange, OPS_LATEST, OPS_SERIES, type Point, type Range } from "../../_shared/hpc-ops";
import { isAnalyticsAdmin } from "./analytics";
import { computeStats } from "../../_shared/stats-core";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** Samples, cells called and QC tier counts of every sample in sample_qc (the campaign's tier when it wrote one), and `published`: the
 * samples, cells and studies singlet.bio serves, on the /api/stats basis (computeStats), so the dashboard's headline matches the site's.
 * Memoised for 10 minutes per isolate. */
let catalogMemo: { at: number; value: unknown } | null = null;
async function catalogCounts(db: D1Database): Promise<unknown> {
  if (catalogMemo && Date.now() - catalogMemo.at < 600_000) return catalogMemo.value;
  try {
    const { results } = await db
      .prepare(`SELECT COALESCE(qc_tier_campaign, qc_tier, 0) AS tier, COUNT(*) AS samples, COALESCE(SUM(n_cells_called), 0) AS cells FROM sample_qc GROUP BY 1`)
      .all<{ tier: number; samples: number; cells: number }>();
    const tiers = { ok: 0, low_qc: 0, removed: 0 };
    let samples = 0, cells = 0;
    for (const r of results ?? []) {
      samples += r.samples;
      cells += r.cells;
      if (r.tier === 2) tiers.removed += r.samples;
      else if (r.tier === 1) tiers.low_qc += r.samples;
      else tiers.ok += r.samples;
    }
    const st = await computeStats(db).catch(() => null);
    const published = st ? { samples: st.samples_in_files, cells: st.cells_in_files, studies: st.studies_with_files } : null;
    const value = { samples, cells, tiers, published };
    catalogMemo = { at: Date.now(), value };
    return value;
  } catch {
    return null;
  }
}

export const onRequest: PagesFunction<AppEnv> = async ({ request, env, waitUntil }) => {
  if (request.method !== "GET") return json({ error: "method_not_allowed", message: "GET only." }, 405);
  const who = await requireUser(request, env, waitUntil, "Sign in to see the HPC dashboard.");
  if (!who.ok) return who.response;
  if (!isAnalyticsAdmin(who.identity.userId, env.ANALYTICS_ADMINS)) return json({ error: "forbidden", message: "The HPC dashboard is for site admins." }, 403);
  if (!env.HPC_DASHBOARD) return json({ error: "not_configured", message: "The HPC_DASHBOARD bucket is not bound." }, 503);

  const r = new URL(request.url).searchParams.get("range") ?? "24h";
  const range: Range = r === "7d" || r === "all" ? r : "24h";
  const [latestObj, seriesObj] = await Promise.all([env.HPC_DASHBOARD.get(OPS_LATEST), env.HPC_DASHBOARD.get(OPS_SERIES)]);
  let latest: unknown = null;
  let points: Point[] = [];
  try {
    latest = latestObj ? await latestObj.json() : null;
    const s = seriesObj ? ((await seriesObj.json()) as { points?: Point[] }) : null;
    if (s && Array.isArray(s.points)) points = s.points;
  } catch {
    /* a damaged object reads as missing */
  }
  const now = Date.now();
  return json({ range, now: new Date(now).toISOString(), latest, points: inRange(points, range, now), catalog: await catalogCounts(env.DB) });
};
