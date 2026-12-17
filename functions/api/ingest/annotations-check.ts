/**
 * POST /api/ingest/annotations-check — check sample annotation rows against the vocabulary and the ontology tables, writing nothing.
 *
 *   body: { "table": "sample_attr" | "sample_term" | "sample_property" | "sample_perturbation", "rows": [ {...}, ... ] }   (at most 2000 rows)
 *   answer: { ok, validation }  with validation as ../../_shared/annotation-vocab ValidationReport (mode is always "report" here)
 *
 * For writers that load D1 directly rather than through POST /api/ingest/sample_attr (the daily curation job writes sample_term,
 * sample_property and sample_perturbation over the D1 API): post the rows here first and act on `validation.issues`. Reads only:
 * one ontology_term probe per id prefix and one IN-list read per 90 ids. Auth: `X-Ingest-Token`, as the other /api/ingest routes.
 */
import { ANNOTATION_TABLES, validateAnnotations, type AnnotationTable } from "../../_shared/annotation-vocab";
import { checkIngestToken } from "../../_shared/ingest-auth";

interface Env {
  DB: D1Database;
  INGEST_TOKEN_SHA256?: string;
}

const MAX_ROWS = 2000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await checkIngestToken(request, env);
  if (!auth.ok) return json({ error: auth.error }, 401);
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: "Body exceeds 4 MB" }, 413);
  let body: { table?: unknown; rows?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Body must be JSON" }, 400);
  }
  const table = String(body?.table ?? "");
  if (!(ANNOTATION_TABLES as readonly string[]).includes(table)) return json({ error: `table must be one of ${ANNOTATION_TABLES.join(", ")}` }, 400);
  const rows = body.rows;
  if (!Array.isArray(rows) || rows.length === 0) return json({ error: "rows must be a non-empty array" }, 400);
  if (rows.length > MAX_ROWS) return json({ error: `Too many rows (max ${MAX_ROWS})` }, 400);
  if (rows.some((r) => typeof r !== "object" || r === null || Array.isArray(r))) return json({ error: "every row must be an object" }, 400);
  const validation = await validateAnnotations(table as AnnotationTable, rows as Record<string, unknown>[], "report", env.DB);
  return json({ ok: true, validation });
};
