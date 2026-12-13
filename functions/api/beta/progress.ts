/**
 * GET /api/beta/progress — public, live numbers for the Research Beta campaign page (/campaign). Counts only.
 *
 *   published   studies, samples and cells Beta serves right now, read from this channel's catalog (s1_study with a verified rev),
 *               the time of the newest publish, and the studies whose catalog rows are still being filled
 *   campaign    the public campaign summary the cluster posts every 15 minutes (beta/campaign-public.json in the dashboard bucket,
 *               written by singlet-agents hpc/clipper/campaign/public_feed.py): processed, shipped, held, excluded with reasons
 *   alpha       the coverage target: what the previous catalog served on its last day (studies with files, samples in files, cells)
 *
 * Each block is null when its source is unavailable, so the page can show what it has.
 */
interface Env {
  DB: D1Database;
  HPC_DASHBOARD?: R2Bucket;
  /** singlet.bio binds the campaign feed bucket separately; the former Beta project had it as HPC_DASHBOARD. */
  CAMPAIGN_FEED?: R2Bucket;
}

const PUBLIC_FEED = "beta/campaign-public.json";

/**
 * The coverage target: what the previous catalog served on its last day (singlet.bio/api/stats, 2026-11-30, before its count data was
 * deleted under D-180). Kept under the key `alpha` so the campaign page reads it unchanged.
 */
const ALPHA_FINAL = { studies: 6978, samples: 46649, cells: 221161455 };

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const [published, campaign, alpha] = await Promise.all([
    env.DB.prepare(
      `SELECT COUNT(*) AS studies, COALESCE(SUM(st.n_samples), 0) AS samples, COALESCE(SUM(st.n_cells_called), 0) AS cells,
              MAX(st.updated_at) AS last_publish,
              (SELECT COUNT(*) FROM s1_study s2 LEFT JOIN beta_catalog_sync y ON y.gse_id = s2.gse_id
                WHERE y.rev IS NULL OR y.rev != s2.rev) AS catalog_pending
         FROM s1_study st JOIN s1_migration mg ON mg.gse_id = st.gse_id AND mg.status IN ('verified', 'retired')`,
    )
      .first<Record<string, number | string>>()
      .catch(() =>
        env.DB.prepare(
          `SELECT COUNT(*) AS studies, COALESCE(SUM(n_samples), 0) AS samples, COALESCE(SUM(n_cells_called), 0) AS cells, MAX(updated_at) AS last_publish FROM s1_study`,
        )
          .first<Record<string, number | string>>()
          .catch(() => null),
      ),
    (env.CAMPAIGN_FEED ?? env.HPC_DASHBOARD)?.get(PUBLIC_FEED)
      .then((o) => (o ? o.json() : null))
      .catch(() => null) ?? Promise.resolve(null),
    Promise.resolve(ALPHA_FINAL),
  ]);
  return new Response(JSON.stringify({ schema: "beta-progress/1", generated_at: new Date().toISOString(), published, campaign, alpha }), {
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60", "Access-Control-Allow-Origin": "*" },
  });
};
