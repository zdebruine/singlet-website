/**
 * GET /api/gsm/:id
 * Sample detail: sample row + parent series (summary) + siblings (same GSE, up to 20).
 */
import { sampleServedSql, studyServedSql } from "../../_shared/withdrawals";
import { serverError } from "../../_shared/errors";
import { corsOk, corsErr, handleOptions } from "../../_shared/cors";
import { safeJson, safeList } from "../../_shared/json";
import { normalizeModality, sanitizeQcFlag } from "../../_shared/data-quality";

interface Env {
  DB: D1Database;
}

/** Withdrawals: an excluded sample, or any sample of a withheld study, is not found. */
const SERVED = `${sampleServedSql("gsm.gsm_id")} AND ${studyServedSql("gsm.gse_id")}`;

export const onRequestGet: PagesFunction<Env> = async ({ env, params }) => {
  try {
    const id = (params.id as string ?? "").toUpperCase();
    if (!id) return corsErr("Missing id", 400);

    const sample = await env.DB.prepare(
      `SELECT gsm_id, gse_id, organism, protocol, assay_family, modality, tissue, cell_type, donor_id,
              disease, sex, (SELECT q.n_cells_called FROM sample_qc q WHERE q.gsm_id = gsm.gsm_id) AS n_cells,
              mapping_rate, median_genes, median_umis,
              status, qc_flag, failure_category, failure_detail,
              pipeline_date, pz_size_bytes, title, source, srr_ids, characteristics, last_updated
       FROM gsm WHERE gsm_id = ? AND ${SERVED}`
    ).bind(id).first<Record<string, unknown>>();

    if (!sample) return corsErr(`Sample ${id} not found`, 404);

    const gseId = sample.gse_id as string;

    const [seriesRow, siblingsResult] = await Promise.all([
      env.DB.prepare(
        `SELECT id, title, organism, n_gsm_total, n_gsm_done, n_gsm_failed,
                (SELECT m.n_usable_cells FROM gse_meta m WHERE m.gse_id = gse.id) AS n_cells, submitted_date
         FROM gse WHERE id = ?`
      ).bind(gseId).first<Record<string, unknown>>(),

      env.DB.prepare(
        `SELECT gsm_id, status, (SELECT q.n_cells_called FROM sample_qc q WHERE q.gsm_id = gsm.gsm_id) AS n_cells, title, qc_flag
         FROM gsm WHERE gse_id = ? AND gsm_id != ? AND ${SERVED}
         ORDER BY gsm_id ASC LIMIT 20`
      ).bind(gseId, id).all<Record<string, unknown>>(),
    ]);

    return corsOk({
      sample: {
        ...sample,
        modality: normalizeModality(sample.modality, sample.assay_family),
        qc_flag: sanitizeQcFlag(sample.qc_flag),
        srr_ids: safeList(sample.srr_ids),
        characteristics: safeJson(sample.characteristics, sample.characteristics ?? null),
      },
      series: seriesRow ?? null,
      siblings: siblingsResult.results.map((r) => ({ ...r, qc_flag: sanitizeQcFlag(r.qc_flag) })),
    });
  } catch (e) {
    return serverError(e, "gsm/[id]");
  }
};

export const onRequestOptions: PagesFunction<Env> = async () => handleOptions();
