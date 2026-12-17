/**
 * POST /api/ingest/:table — authenticated bulk upsert into catalog maintenance
 * tables, so the HPC packing job can write manifests / GEO metadata into D1
 * without the Cloudflare dashboard.
 *
 * Auth: header `X-Ingest-Token`, checked by ../../_shared/ingest-auth (only
 * the SHA-256 hex digest of the token is known to this repo; the
 * `INGEST_TOKEN_SHA256` Pages variable holds the comma-separated accepted
 * digests, see that file for rotation). POST /api/ingest/hpc (./hpc.ts) uses
 * the same token.
 *
 * GET /api/ingest/index-next?n=25 — backfill crank, same `X-Ingest-Token` as the
 * POSTs (it writes production D1, so it is not public). It only reads public
 * `.singlet` files and fills the cache tables `bundle_index` and `sample_qc`.
 * It is single-flight through one D1 row (`meta_cache` key `index-next:lock`,
 * taken with one atomic upsert, see _shared/crank-lock): one run in flight at a
 * time and at least one second between runs globally — otherwise 429. Each call picks
 * the next `n` studies from `bundle_manifest` that have no `bundle_index` row
 * or whose summaries were never read (no `sample_qc` rows and no
 * `summaries_indexed` row), and are not parked in `bundle_index_failure`, and
 * returns `{ indexed: [...], failed: [{gse_id, error}], warnings: [{gse_id,
 * note}], remaining }`. A study is in exactly one of indexed (sample_qc
 * written; warnings adds notes such as partial summaries) or failed (unreadable
 * or no summary.json; parked so it is not retried). Loop until `remaining` is 0.
 *
 * Studies moved to the per-sample layout (schema/032): a study whose legacy file is retired (s1_migration.status = 'retired') is left out of the
 * legacy pending set, because its `.singlet` is deleted; its catalog rows (gse.r2_bundle_key, bundle_manifest, bundle_index, sample_qc) stay
 * as they were. A study served from s1 that has no QC rows and whose legacy file is retired or never existed is indexed from its sample
 * objects instead: summary.json is read from each `.s1` (_shared/s1-summaries) and the usable flags come from the matrix sizes in the s1
 * catalog. Both kinds count in `remaining`. POST index-bundle does the same for a retired study.
 *
 * GET /api/ingest/refresh-next?n=50 — freshness crank, token-protected and locked
 * the same way (`meta_cache` key `refresh-next:lock`) and idempotent. Each call:
 * (a) fills gsm.organism_primary/tissue_group/disease_group/assay_family where
 * organism_primary IS NULL (vocab.ts rules); (b) computes sample_qc.usable /
 * matrix_bytes from bundle_index (usable = 0 where the study has no file or a
 * file parked as a broken zip); (c) creates bundle_manifest rows for files in
 * gse.r2_bundle_key that have none (reads manifest.json, which also stores
 * bundle_index); (d) recomputes gse_meta for studies missing one or marked
 * stale, except those still waiting for index-next ((b) and (d) treat a study served from s1 as having a file; `has_bundle` is 1 for a
 * legacy key or a served s1 study; (e) usable flags for served per-sample studies come from `s1_sample.members_json`, counted as `sample_usable_s1`).
 * Returns `{ done: {...},
 * remaining: {...}, remaining_total }`; a count that failed is -1 in
 * `remaining` and makes `remaining_total` -1 (unknown, not done). New
 * manifests are then picked up by index-next for sample_qc.
 *
 * ORCHESTRATOR CONTRACT: after every ingest batch into gse/gsm, loop
 * refresh-next until remaining_total is 0, then index-next until remaining is
 * 0, then refresh-next once more (so new sample_qc rows get usable flags).
 *
 * Cache note: functions/_shared/cache.ts is TTL-only (Cache API + meta_cache),
 * with no per-key invalidation, so an ingested change becomes visible to
 * /api/gse/:id after its 300 s TTL expires. If per-key purge is added later,
 * bust `/api/gse/<id>` for every id in the batch here.
 */


import { StaleBundleError, getBundleIndex, ensureSampleQcTable } from "../../_shared/bundle-reader";
import { readSampleSummaries, shapeSummary, upsertSampleQcStatement } from "../../_shared/bundle-core";
import {
  UNREADABLE_FILE_ERRORS,
  applyUsable,
  applyUsableS1,
  ensureCatalogColumns,
  ensureCrankTables,
  markMetaDrift,
  markSummariesIndexed,
  refreshNext,
  refreshRemaining,
} from "../../_shared/catalog-refresh";
import { acquireCrankLock, releaseCrankLock } from "../../_shared/crank-lock";
import { validateAnnotations, validationMode, type AnnotationTable } from "../../_shared/annotation-vocab";
import { serverError } from "../../_shared/errors";
import { checkIngestToken } from "../../_shared/ingest-auth";
import { estimateIngest, reserveWrites } from "../../_shared/write-budget";
import { getS1State, isLegacyAlive, legacyRetiredSql, s1Available } from "../../_shared/s1-catalog";
import { readS1Summaries } from "../../_shared/s1-summaries";
import { configureS1 } from "../../_shared/s1-urls";

const MAX_ROWS = 2000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_STRING_BYTES = 64 * 1024;
const BATCH_SIZE = 100;

const GSE_RE = /^GSE\d+$/;
const GSM_RE = /^GSM\d+$/;

/** Studies indexed per POST /api/ingest/index-bundle call. */
const MAX_INDEX_PER_CALL = 25;

const ALLOWED_ORIGIN_RE = /^https:\/\/(singlet\.bio|[a-z0-9-]+\.singlet-4gc\.pages\.dev)$/i;

interface Env {
  DB: D1Database;
  INGEST_TOKEN_SHA256?: string;
  S1_ORIGIN?: string;
  /** Daily cap on estimated D1 rows written through this endpoint (default 1.5M); raise it for a planned bulk load. */
  D1_DAILY_WRITE_ROWS?: string;
  /** Annotation checks (../../_shared/annotation-vocab): "report" (default) writes and lists issues, "enforce" refuses the post. */
  ANNOTATION_VALIDATION?: string;
}

type ColKind = "text" | "int" | "real";

interface TableSpec {
  columns: Record<string, ColKind>;
  /** Columns that are set to the current timestamp on every write. */
  stamp: string;
  /** Primary key column (also the ON CONFLICT target). */
  pk?: string;
  /** Composite ON CONFLICT target, when the key is more than `pk` (pk then names the id column validated). */
  conflict?: string[];
  /** Skip the gse/gse_meta follow-up updates (the table is not part of the GEO enrichment). */
  noDerived?: boolean;
  /** Physical table written to, when it differs from the route name. */
  target?: string;
  /** UPDATE existing rows only — never INSERT. For writing onto `gsm`. */
  updateOnly?: boolean;
  /** Closed value sets, enforced before any SQL runs. */
  enums?: Record<string, readonly string[]>;
  /** Columns every row must carry (the table has NOT NULL columns without a default). */
  required?: string[];
  /** Created on demand — the table is not part of the original catalog schema. */
  ensure?: (db: D1Database) => Promise<void>;
  /** Sample annotations: checked against the vocabulary and the ontology tables (../../_shared/annotation-vocab) before any write. */
  annotations?: AnnotationTable;
}

/** The pipeline's QC vocabulary (scripts/pipeline/backfill_qc_flags.py). */
export const QC_FLAGS = ["HEALTHY", "WARN", "LOW_QUALITY"] as const;

/** `gsm.qc_reasons` is not in the v0.9.0 base schema; add it on first write. */
async function ensureGsmQcColumns(db: D1Database): Promise<void> {
  await db
    .prepare(`ALTER TABLE gsm ADD COLUMN qc_reasons TEXT`)
    .run()
    .catch(() => undefined); // already present
}

const TABLES: Record<string, TableSpec> = {
  bundle_manifest: {
    columns: {
      gse_id: "text",
      bytes: "int",
      n_files: "int",
      n_gsms_in_bundle: "int",
      manifest_n_gsms: "int",
      gsm_ids: "text",
      manifest_created_at: "text",
      reference_build: "text",
      singlet_version: "text",
    },
    stamp: "audited_at",
  },
  geo_enrich: {
    columns: {
      gse_id: "text",
      pdat: "text",
      pubmed_ids: "text",
      n_samples_geo: "int",
      gdstype: "text",
    },
    stamp: "fetched_at",
  },
  sample_qc: {
    pk: "gsm_id",
    columns: {
      gsm_id: "text",
      gse_id: "text",
      protocol: "text",
      reference_build: "text",
      n_input_reads: "int",
      uniquely_mapped_pct: "real",
      n_cells_called: "int",
      median_umi: "real",
      median_genes: "real",
      mapping_rate: "real",
      exonic_fraction: "real",
      intronic_fraction: "real",
      sequencing_saturation: "real",
      median_mito_fraction: "real",
      fraction_reads_in_cells: "real",
      total_genes_detected: "int",
      singlet_version: "text",
    },
    stamp: "updated_at",
    ensure: ensureSampleQcTable,
  },
  // Search facts (schema/030_search_facts.sql, docs/SEARCH-ROADMAP.md). Tables are created by the schema file,
  // not on demand; a missing table is a 500 from the batch. Idempotent: re-sending a row overwrites it.
  sample_attr: {
    pk: "gsm_id",
    conflict: ["gsm_id", "attr", "source", "value_norm"],
    noDerived: true,
    columns: {
      gsm_id: "text",
      gse_id: "text",
      attr: "text",
      value_raw: "text",
      value_norm: "text",
      ontology_id: "text",
      unit: "text",
      value_num: "real",
      source: "text",
      confidence: "real",
      evidence: "text",
      extractor_version: "text",
    },
    stamp: "updated_at",
    enums: { source: ["geo", "pipeline", "model"] },
    required: ["gse_id", "attr", "value_norm", "source", "extractor_version"],
    annotations: "sample_attr",
  },
  study_card: {
    noDerived: true,
    columns: {
      gse_id: "text",
      card_json: "text",
      summary_text: "text",
      extractor_version: "text",
      model: "text",
      grounded: "int",
    },
    stamp: "updated_at",
    required: ["card_json", "extractor_version"],
  },
  pz_chunk_index: {
    pk: "gsm_id",
    conflict: ["gsm_id", "file"],
    noDerived: true,
    columns: {
      gsm_id: "text",
      gse_id: "text",
      file: "text",
      n_cols: "int",
      chunk_cols: "int",
      chunk_offsets: "text",
      perm_present: "int",
      extractor_version: "text",
    },
    stamp: "indexed_at",
    required: ["gse_id", "file", "n_cols", "chunk_cols", "chunk_offsets"],
  },
  // Per-sample QC verdict computed on the HPC side. Writes onto the existing
  // `gsm` row — never creates one, so a GSM absent from the catalog is a no-op.
  gsm_qc: {
    pk: "gsm_id",
    target: "gsm",
    updateOnly: true,
    columns: {
      gsm_id: "text",
      qc_flag: "text",
      qc_reasons: "text",
      modality: "text",
    },
    enums: { qc_flag: QC_FLAGS },
    stamp: "last_updated",
    ensure: ensureGsmQcColumns,
  },
};

function cors(origin: string | null): Record<string, string> {
  const allow = origin && ALLOWED_ORIGIN_RE.test(origin) ? origin : "https://singlet.bio";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Ingest-Token",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
    "Content-Type": "application/json",
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), { status, headers: cors(origin) });
}

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export const onRequestOptions: PagesFunction<Env> = async ({ request }) =>
  new Response(null, { status: 204, headers: cors(request.headers.get("Origin")) });

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  configureS1(env); // sample objects of this channel (Beta: beta-data.singlet.bio)
  const origin = request.headers.get("Origin");
  const started = Date.now();

  // ── Auth ──────────────────────────────────────────────────────────────────
  const auth = await checkIngestToken(request, env);
  if (!auth.ok) return json({ error: auth.error }, 401, origin);

  // ── POST /api/ingest/index-bundle?gse=GSE…&gse=… ─────────────────────────
  // Reads each study's .singlet central directory and its per-sample
  // summary.json files, and persists both (bundle_index + sample_qc). Tolerant:
  // a study that cannot be read is reported, never fatal.
  if (String(params.table ?? "") === "index-bundle") {
    const url = new URL(request.url);
    const wanted = [...new Set(url.searchParams.getAll("gse").flatMap((v) => v.split(",")))]
      .map((v) => v.trim().toUpperCase())
      .filter(Boolean);
    if (!wanted.length) return json({ error: "At least one ?gse=GSE… is required" }, 400, origin);
    if (wanted.length > MAX_INDEX_PER_CALL) {
      return json({ error: `Too many studies (max ${MAX_INDEX_PER_CALL} per call)` }, 400, origin);
    }
    // D1 writes cost money: about 10 sample_qc rows a study, counted against the daily budget before anything is written.
    const reserved = await reserveWrites(env.DB, env, estimateIngest("sample_qc", wanted.length * 10));
    if (!reserved.ok) return json({ error: reserved.message, used: reserved.used, budget: reserved.budget, estimate: reserved.estimate }, 429, origin);
    await ensureSampleQcTable(env.DB).catch(() => undefined);
    await ensureCrankTables(env.DB).catch(() => undefined);
    const results: Record<string, unknown>[] = [];
    for (const gse of wanted) {
      if (!GSE_RE.test(gse)) {
        results.push({ gse_id: gse, ok: false, error: "not a GSE accession" });
        continue;
      }
      try {
        // The legacy file of a retired study is deleted: its summaries are read from the sample objects, and its matrices measured from the catalog.
        const s1 = await getS1State(env.DB, gse);
        if (s1 && !isLegacyAlive(s1.migration)) {
          const samples = (await readS1Summaries(env.DB, gse, s1.study.rev)).map((r) => shapeSummary(gse, r.gsm_id, r.summary));
          const st = nowIso();
          const statements = samples.map((s) => upsertSampleQcStatement(env.DB, s as unknown as Record<string, unknown>, st));
          for (let i = 0; i < statements.length; i += BATCH_SIZE) await env.DB.batch(statements.slice(i, i + BATCH_SIZE));
          if (samples.length) await markSummariesIndexed(env.DB, gse, samples.length, st).catch(() => undefined);
          await applyUsableS1(env.DB, gse, s1.study.rev);
          results.push({ gse_id: gse, ok: true, source: "s1", bytes: s1.study.bytes, entries: null, samples_qc: samples.length });
          continue;
        }
        const index = await getBundleIndex(env.DB, gse, { refresh: true });
        const samples = await readSampleSummaries(gse, index);
        const st = nowIso();
        const statements = samples.map((s) => upsertSampleQcStatement(env.DB, s as unknown as Record<string, unknown>, st));
        for (let i = 0; i < statements.length; i += BATCH_SIZE) await env.DB.batch(statements.slice(i, i + BATCH_SIZE));
        if (samples.length) await markSummariesIndexed(env.DB, gse, samples.length, st).catch(() => undefined);
        results.push({ gse_id: gse, ok: true, bytes: index.bytes, entries: index.entries.length, samples_qc: samples.length });
      } catch (e) {
        results.push({ gse_id: gse, ok: false, error: String(e) });
      }
    }
    return json(
      {
        ok: true,
        table: "index-bundle",
        received: wanted.length,
        written: results.filter((r) => r.ok).length,
        ms: Date.now() - started,
        results,
      },
      200,
      origin
    );
  }

  // ── Table allow-list ──────────────────────────────────────────────────────
  const table = String(params.table ?? "");
  const spec = TABLES[table];
  if (!spec) {
    return json({ error: `Unknown table '${table}'. Allowed: ${Object.keys(TABLES).join(", ")}` }, 400, origin);
  }

  // ── Body ──────────────────────────────────────────────────────────────────
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: "Body exceeds 4 MB" }, 413, origin);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return json({ error: "Body must be JSON" }, 400, origin);
  }
  const rows = (parsed as { rows?: unknown })?.rows;
  if (!Array.isArray(rows)) return json({ error: "Body must be { rows: [...] }" }, 400, origin);
  if (rows.length === 0) return json({ error: "rows is empty" }, 400, origin);
  if (rows.length > MAX_ROWS) return json({ error: `Too many rows (max ${MAX_ROWS})` }, 400, origin);

  // ── Validate ──────────────────────────────────────────────────────────────
  const clean: Record<string, string | number | null>[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      return json({ error: `Row ${i} is not an object` }, 400, origin);
    }
    const rec = row as Record<string, unknown>;
    const out: Record<string, string | number | null> = {};
    for (const [key, value] of Object.entries(rec)) {
      const kind = spec.columns[key];
      if (!kind) return json({ error: `Row ${i}: unknown key '${key}' for table '${table}'` }, 400, origin);
      if (value === null || value === undefined) {
        out[key] = null;
        continue;
      }
      if (kind === "int" || kind === "real") {
        if (typeof value !== "number" || !Number.isFinite(value) || (kind === "int" && !Number.isInteger(value))) {
          return json({ error: `Row ${i}: '${key}' must be ${kind === "int" ? "an integer" : "a number"}` }, 400, origin);
        }
        out[key] = value;
      } else {
        const s = typeof value === "string" ? value : Array.isArray(value) ? JSON.stringify(value) : null;
        if (s === null) return json({ error: `Row ${i}: '${key}' must be a string` }, 400, origin);
        if (s.length > MAX_STRING_BYTES) return json({ error: `Row ${i}: '${key}' exceeds 64 KB` }, 400, origin);
        const allowed = spec.enums?.[key];
        if (allowed && !allowed.includes(s)) {
          return json(
            { error: `Row ${i}: '${key}' must be one of ${allowed.join(", ")}` },
            400,
            origin
          );
        }
        out[key] = s;
      }
    }
    for (const key of spec.required ?? []) {
      if (out[key] == null || out[key] === "") return json({ error: `Row ${i}: '${key}' is required` }, 400, origin);
    }
    if (spec.pk === "gsm_id") {
      const gsmId = out.gsm_id;
      if (typeof gsmId !== "string" || !GSM_RE.test(gsmId)) {
        return json({ error: `Row ${i}: gsm_id must match /^GSM\\d+$/` }, 400, origin);
      }
      if (out.gse_id != null && (typeof out.gse_id !== "string" || !GSE_RE.test(out.gse_id))) {
        return json({ error: `Row ${i}: gse_id must match /^GSE\\d+$/` }, 400, origin);
      }
    } else {
      const gseId = out.gse_id;
      if (typeof gseId !== "string" || !GSE_RE.test(gseId)) {
        return json({ error: `Row ${i}: gse_id must match /^GSE\\d+$/` }, 400, origin);
      }
    }
    clean.push(out);
  }

  // ── Annotation vocabulary (G47) ───────────────────────────────────────────
  // report (default): the rows are written and the answer lists what enforce would refuse; enforce: any issue refuses the whole post.
  let validation: Awaited<ReturnType<typeof validateAnnotations>> | undefined;
  if (spec.annotations) {
    const mode = validationMode(env.ANNOTATION_VALIDATION, new URL(request.url).searchParams.get("validate"));
    validation = await validateAnnotations(spec.annotations, clean, mode, env.DB);
    if (mode === "enforce" && validation.rows_with_issues > 0) {
      return json({ error: `${validation.rows_with_issues} of ${clean.length} rows do not conform to the annotation vocabulary; nothing was written`, validation }, 422, origin);
    }
  }

  // ── Upsert ────────────────────────────────────────────────────────────────
  const stamp = nowIso();
  const pk = spec.pk ?? "gse_id";
  const target = spec.target ?? table;
  // D1 writes cost money (rows written: the row, its indexes, FTS shadow rows). Count the estimate against the daily budget first.
  const reserved = await reserveWrites(env.DB, env, estimateIngest(target, clean.length));
  if (!reserved.ok) return json({ error: reserved.message, used: reserved.used, budget: reserved.budget, estimate: reserved.estimate }, 429, origin);
  if (spec.ensure) await spec.ensure(env.DB).catch(() => undefined);
  const statements: D1PreparedStatement[] = [];
  for (const row of clean) {
    const cols = Object.keys(row);
    if (spec.updateOnly) {
      const setCols = cols.filter((c) => c !== pk);
      if (!setCols.length) continue;
      // Only when a value differs: re-posting an unchanged verdict writes nothing (the stamp alone is not a change).
      const sql =
        `UPDATE ${target} SET ${[...setCols, spec.stamp].map((c) => `${c} = ?`).join(", ")} ` +
        `WHERE ${pk} = ? AND (${setCols.map((c) => `${c} IS NOT ?`).join(" OR ")})`;
      statements.push(env.DB.prepare(sql).bind(...setCols.map((c) => row[c]), stamp, row[pk], ...setCols.map((c) => row[c])));
      continue;
    }
    const allCols = [...cols, spec.stamp];
    const placeholders = allCols.map(() => "?").join(", ");
    const keyCols = spec.conflict ?? [pk];
    const dataCols = cols.filter((c) => !keyCols.includes(c));
    const updates = [...dataCols, spec.stamp].map((c) => `${c} = excluded.${c}`).join(", ");
    // Re-sending an unchanged row writes nothing: the update applies only when a data column differs (the stamp alone is not a change).
    const changed = dataCols.length ? ` WHERE ${dataCols.map((c) => `${target}.${c} IS NOT excluded.${c}`).join(" OR ")}` : "";
    const sql =
      `INSERT INTO ${target} (${allCols.join(", ")}) VALUES (${placeholders}) ` +
      `ON CONFLICT(${keyCols.join(", ")}) DO UPDATE SET ${updates}${changed}`;
    statements.push(env.DB.prepare(sql).bind(...cols.map((c) => row[c]), stamp));
  }

  let written = 0;
  try {
    for (let i = 0; i < statements.length; i += BATCH_SIZE) {
      const chunk = statements.slice(i, i + BATCH_SIZE);
      await env.DB.batch(chunk);
      written += chunk.length;
    }

    // ── Derived catalog columns for the ids in this batch ───────────────────
    const ids = table === "sample_qc" || spec.updateOnly || spec.noDerived ? [] : clean.map((r) => String(r.gse_id));
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const chunk = ids.slice(i, i + BATCH_SIZE);
      const inList = chunk.map(() => "?").join(", ");
      if (table === "bundle_manifest") {
        await env.DB.prepare(
          `UPDATE gse SET r2_bundle_n_gsms = (SELECT n_gsms_in_bundle FROM bundle_manifest b WHERE b.gse_id = gse.id)
           WHERE id IN (${inList})`
        )
          .bind(...chunk)
          .run();
      } else {
        await env.DB.prepare(
          `UPDATE gse SET
             submitted_date = COALESCE(submitted_date, (SELECT pdat FROM geo_enrich g WHERE g.gse_id = gse.id)),
             pubmed_ids = (SELECT CASE WHEN g.pubmed_ids IS NULL OR g.pubmed_ids = '' THEN NULL
                                       ELSE '["' || replace(g.pubmed_ids, ';', '","') || '"]' END
                           FROM geo_enrich g WHERE g.gse_id = gse.id)
           WHERE id IN (${inList})`
        )
          .bind(...chunk)
          .run();
        await env.DB.prepare(
          `UPDATE gse_meta SET year = NULLIF(CAST(substr((SELECT submitted_date FROM gse WHERE gse.id = gse_meta.gse_id), 1, 4) AS INTEGER), 0)
           WHERE gse_id IN (${inList}) AND (year IS NULL OR year = 0)`
        )
          .bind(...chunk)
          .run();
      }
    }
  } catch (e) {
    return serverError(e, `ingest ${table}`, { table, received: rows.length, written });
  }

  return json({ ok: true, table, received: rows.length, written, ms: Date.now() - started, ...(validation ? { validation } : {}) }, 200, origin);
};

// ── GET /api/ingest/index-next?n=25 ─────────────────────────────────────────
// Token-protected backfill crank (see header comment). Only writes the cache
// tables bundle_index / sample_qc from public files.

const LOCK_KEY = "index-next:lock";
/** A run may hold the lock for at most this long before it is considered dead. */
const LOCK_MS = 120_000;
/** Minimum spacing between runs once one finishes. */
const COOLDOWN_MS = 1_000;

// Pending = a manifest but no central-directory index, OR summaries never
// read: refresh-next phase (c) stores bundle_index for new files without
// reading their summaries, so "has an index" alone does not mean done. "Never
// read" is no sample_qc row for the study AND no summaries_indexed row: owning
// sample_qc rows alone is not enough, because sample_qc is keyed on gsm_id and
// two bundles with the same GSMs (a SuperSeries and its SubSeries) would take
// the rows from each other and turn each other pending again forever. All
// probes are index lookups (PKs, sample_qc(gse_id, …)) and never touch the
// large `entries` blobs, so counting stays cheap.
// Studies that cannot be read (missing/corrupt file) are parked in
// bundle_index_failure so the backfill loop can reach remaining = 0 instead of
// retrying them forever.
// A park holds for good when the file itself is the problem (broken zip, no
// summary.json). Any other reason (5xx, timeout, subrequest budget) is treated
// as transient: the study is retried once the park is PARK_RETRY_HOURS old, so a
// bad minute at R2 does not hide a study from the catalog forever.
const PARK_RETRY_HOURS = 6;
const PARK_HOLDS = `(instr(f.error, 'no summary.json') > 0
    OR ${UNREADABLE_FILE_ERRORS.map((e) => `instr(f.error, '${e}') > 0`).join(" OR ")}
    OR f.updated_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${PARK_RETRY_HOURS} hours'))`;

export const PENDING_SQL = `FROM bundle_manifest m
  WHERE (NOT EXISTS (SELECT 1 FROM bundle_index i WHERE i.gse_id = m.gse_id)
         OR (NOT EXISTS (SELECT 1 FROM sample_qc q WHERE q.gse_id = m.gse_id)
             AND NOT EXISTS (SELECT 1 FROM summaries_indexed s WHERE s.gse_id = m.gse_id)))
    AND NOT EXISTS (SELECT 1 FROM bundle_index_failure f WHERE f.gse_id = m.gse_id AND ${PARK_HOLDS})`;

/**
 * The same with studies whose legacy file is retired left out (their summaries are not in a deleted file; PENDING_S1_SQL reads them from the
 * sample objects). Used once the s1 tables exist.
 */
export const PENDING_NOT_RETIRED_SQL = `${PENDING_SQL}
    AND NOT EXISTS (SELECT 1 FROM s1_migration vm WHERE vm.gse_id = m.gse_id AND ${legacyRetiredSql("vm")})`;

/**
 * A study the campaign publishes sample by sample gets a new rev for each pass. It is read again when its current rev has a sample
 * without a sample_qc row and its summaries were last read before that rev was written, so each rev is read at most once.
 */
const S1_REREAD_SQL = `OR (COALESCE((SELECT s.indexed_at FROM summaries_indexed s WHERE s.gse_id = vs.gse_id), '') < vs.updated_at
          AND EXISTS (SELECT 1 FROM s1_sample ss WHERE ss.gse_id = vs.gse_id AND ss.rev = vs.rev
                        AND NOT EXISTS (SELECT 1 FROM sample_qc q WHERE q.gsm_id = ss.gsm_id)))`;

/**
 * Studies served from s1 that have no QC rows yet and whose legacy file is gone (retired) or never existed (no bundle_manifest): the
 * s1 analogue of PENDING_SQL. Same park rules.
 */
export const PENDING_S1_SQL = `FROM s1_study vs JOIN s1_migration vm ON vm.gse_id = vs.gse_id
  WHERE vm.status IN ('verified', 'retired')
    AND (${legacyRetiredSql("vm")} OR NOT EXISTS (SELECT 1 FROM bundle_manifest m WHERE m.gse_id = vs.gse_id))
    AND ((NOT EXISTS (SELECT 1 FROM sample_qc q WHERE q.gse_id = vs.gse_id)
          AND NOT EXISTS (SELECT 1 FROM summaries_indexed s WHERE s.gse_id = vs.gse_id))
         ${S1_REREAD_SQL})
    AND NOT EXISTS (SELECT 1 FROM bundle_index_failure f WHERE f.gse_id = vs.gse_id AND ${PARK_HOLDS})`;

const SUMMARY_RE = /^samples\/GSM\d+\/summary\.json$/;

/** Per-sample summary.json entries listed in a central directory. */
function summaryCount(index: { entries: { p: string }[] }): number {
  let n = 0;
  for (const e of index.entries) if (SUMMARY_RE.test(e.p)) n++;
  return n;
}

async function parkStudy(db: D1Database, gse: string, reason: string): Promise<void> {
  await db
    .prepare(`INSERT OR REPLACE INTO bundle_index_failure (gse_id, error, updated_at) VALUES (?, ?, ?)`)
    .bind(gse, reason, nowIso())
    .run()
    .catch(() => undefined);
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  configureS1(env);
  const origin = request.headers.get("Origin");
  const route = String(params.table ?? "");
  const auth = await checkIngestToken(request, env);
  if (!auth.ok) return json({ error: auth.error }, 401, origin);
  if (route === "refresh-next") return refreshNextHandler(request, env, origin);
  if (route !== "index-next") {
    return json({ error: "Unknown GET endpoint. Use /api/ingest/index-next?n=25 or /api/ingest/refresh-next?n=50" }, 404, origin);
  }
  const started = Date.now();
  const url = new URL(request.url);
  const n = Math.min(MAX_INDEX_PER_CALL, Math.max(1, Number(url.searchParams.get("n") ?? "25") || 25));

  const got = await acquireCrankLock(env.DB, LOCK_KEY, LOCK_MS).catch((e) => e as Error);
  if (got instanceof Error) return serverError(got, "index-next lock");
  if (!got.ok) {
    return json({ error: "Busy — another index-next run is in flight or cooling down", retry_after_ms: got.retryAfterMs }, 429, origin);
  }

  const indexed: string[] = [];
  const failed: { gse_id: string; error: string }[] = [];
  const warnings: { gse_id: string; note: string }[] = [];
  try {
    await ensureSampleQcTable(env.DB).catch(() => undefined);
    await ensureCrankTables(env.DB).catch(() => undefined);
    await ensureCatalogColumns(env.DB);
    const s1 = await s1Available(env.DB);
    const legacyPending = s1 ? PENDING_NOT_RETIRED_SQL : PENDING_SQL;
    const pending = await env.DB.prepare(
      `SELECT m.gse_id, EXISTS (SELECT 1 FROM bundle_index i WHERE i.gse_id = m.gse_id) AS has_index
       ${legacyPending} ORDER BY m.gse_id LIMIT ?`
    )
      .bind(n)
      .all<{ gse_id: string; has_index: number }>();

    for (const { gse_id, has_index } of pending.results ?? []) {
      const cached = Number(has_index) === 1;
      let parked: string | null = null;
      try {
        // Reuse a stored index (refresh-next phase (c) has just written one for
        // every new file) instead of re-reading the zip. If some summaries in it
        // cannot be read, re-read the central directory once — the cached
        // offsets may predate a re-pack — and re-read the summaries only when
        // the file actually changed.
        let index = await getBundleIndex(env.DB, gse_id, { refresh: !cached });
        let samples: Awaited<ReturnType<typeof readSampleSummaries>>;
        let reread = !cached;
        try {
          samples = await readSampleSummaries(gse_id, index);
        } catch (e) {
          // The stored offsets no longer match the file (it was overwritten): read the central directory again.
          if (!cached || !(e instanceof StaleBundleError)) throw e;
          index = await getBundleIndex(env.DB, gse_id, { refresh: true });
          reread = true;
          samples = await readSampleSummaries(gse_id, index);
        }
        if (!reread && samples.length < summaryCount(index)) {
          // The re-read is only a check. If it fails itself (5xx, timeout,
          // subrequest budget), keep the stored index and the summaries
          // already read, with a warning, instead of parking the study and
          // dropping them. (getBundleIndex stores nothing when the read fails.)
          try {
            const fresh = await getBundleIndex(env.DB, gse_id, { refresh: true });
            const changed = fresh.bytes !== index.bytes || fresh.entries.length !== index.entries.length;
            index = fresh;
            if (changed) samples = await readSampleSummaries(gse_id, index);
          } catch (e) {
            warnings.push({ gse_id, note: `central directory re-read failed, kept the stored index: ${String(e).slice(0, 200)}` });
          }
        }
        // Keep every row we did parse — never delete existing sample_qc rows.
        if (samples.length > 0) {
          const st = nowIso();
          const statements = samples.map((s) => upsertSampleQcStatement(env.DB, s as unknown as Record<string, unknown>, st));
          for (let i = 0; i < statements.length; i += BATCH_SIZE) await env.DB.batch(statements.slice(i, i + BATCH_SIZE));
          // Not pending again even if another bundle with the same GSMs later
          // takes these rows over (see PENDING_SQL).
          await markSummariesIndexed(env.DB, gse_id, samples.length, st).catch(() => undefined);
        }
        // Flags for every sample_qc row of the study, including rows posted by
        // the HPC job without a summary in the file.
        await applyUsable(env.DB, gse_id, index);
        if (samples.length === 0) {
          parked = "no summary.json";
        } else {
          indexed.push(gse_id);
          const expected = await env.DB.prepare(`SELECT n_gsms_in_bundle AS n FROM bundle_manifest WHERE gse_id = ?`)
            .bind(gse_id)
            .first<{ n: number }>()
            .catch(() => null);
          const want = Number(expected?.n ?? 0);
          // Not parked: it now has sample_qc rows, so it is no longer pending.
          if (want > 0 && samples.length < want) {
            warnings.push({ gse_id, note: `partial summaries: ${samples.length}/${want} samples` });
          }
          if (!cached) {
            // getBundleIndex swallows a failed cache write (e.g. an index over
            // D1's 2 MB value limit); without a row the study would stay pending
            // and be re-read on every call, so park it.
            const stored = await env.DB.prepare(`SELECT 1 AS ok FROM bundle_index WHERE gse_id = ?`)
              .bind(gse_id)
              .first<{ ok: number }>()
              .catch(() => ({ ok: 1 }));
            if (!stored) {
              const note = "sample_qc written but bundle_index could not be stored";
              warnings.push({ gse_id, note });
              await parkStudy(env.DB, gse_id, note);
            }
          }
        }
      } catch (e) {
        parked = String(e).slice(0, 500);
      }
      if (parked) {
        failed.push({ gse_id, error: parked });
        await parkStudy(env.DB, gse_id, parked);
      }
    }

    // Studies served from s1 whose legacy file is gone: the summaries come from the sample objects, the usable flags from the catalog.
    let s1Handled = 0;
    if (s1) {
      const room = Math.max(1, n - (pending.results ?? []).length);
      const s1Pending = await env.DB.prepare(`SELECT vs.gse_id AS gse_id, vs.rev AS rev ${PENDING_S1_SQL} ORDER BY vs.gse_id LIMIT ?`)
        .bind(room)
        .all<{ gse_id: string; rev: string }>();
      for (const { gse_id, rev } of s1Pending.results ?? []) {
        s1Handled++;
        let parked: string | null = null;
        try {
          const samples = (await readS1Summaries(env.DB, gse_id, rev)).map((r) => shapeSummary(gse_id, r.gsm_id, r.summary));
          if (samples.length > 0) {
            const st = nowIso();
            const statements = samples.map((s) => upsertSampleQcStatement(env.DB, s as unknown as Record<string, unknown>, st));
            for (let i = 0; i < statements.length; i += BATCH_SIZE) await env.DB.batch(statements.slice(i, i + BATCH_SIZE));
            await markSummariesIndexed(env.DB, gse_id, samples.length, st).catch(() => undefined);
            await applyUsableS1(env.DB, gse_id, rev);
            indexed.push(gse_id);
          } else {
            parked = "no summary.json";
          }
        } catch (e) {
          parked = String(e).slice(0, 500);
        }
        if (parked) {
          failed.push({ gse_id, error: parked });
          await parkStudy(env.DB, gse_id, parked);
        }
      }
    }

    // Nothing was pending → nothing is (skips a second scan on idle calls).
    const ranSomething = (pending.results ?? []).length > 0 || s1Handled > 0;
    const rest = ranSomething ? await env.DB.prepare(`SELECT COUNT(*) AS c ${legacyPending}`).first<{ c: number }>() : { c: 0 };
    const restS1 = ranSomething && s1 ? await env.DB.prepare(`SELECT COUNT(*) AS c ${PENDING_S1_SQL}`).first<{ c: number }>() : { c: 0 };
    return json(
      { ok: true, indexed, failed, warnings, remaining: Number(rest?.c ?? 0) + Number(restS1?.c ?? 0), ms: Date.now() - started },
      200,
      origin
    );
  } catch (e) {
    return serverError(e, "index-next", { indexed, failed, warnings });
  } finally {
    await releaseCrankLock(env.DB, got.lock, COOLDOWN_MS);
  }
};

const REFRESH_LOCK_KEY = "refresh-next:lock";

async function refreshNextHandler(request: Request, env: Env, origin: string | null): Promise<Response> {
  const started = Date.now();
  const url = new URL(request.url);
  const n = Math.min(200, Math.max(1, Number(url.searchParams.get("n") ?? "50") || 50));
  const got = await acquireCrankLock(env.DB, REFRESH_LOCK_KEY, LOCK_MS).catch((e) => e as Error);
  if (got instanceof Error) return serverError(got, "refresh-next lock");
  if (!got.ok) {
    return json({ error: "Busy — another refresh-next run is in flight or cooling down", retry_after_ms: got.retryAfterMs }, 429, origin);
  }
  try {
    // META_PENDING reads summaries_indexed, so it must exist before counting.
    await ensureCrankTables(env.DB).catch(() => undefined);
    // Every phase selects exactly what one of these counts measures, so when
    // all of them are 0 the phase scans are skipped: an idle call (the hourly
    // GitHub Actions crank, most of the time) costs one round of counts.
    // A failed count (-1) is never treated as idle.
    // Once a day: studies whose stored rollup drifted from sample_qc are marked stale first, so the counts below include them.
    const drift = await markMetaDrift(env.DB).catch(() => null);
    const before = await refreshRemaining(env.DB);
    const idle = Object.values(before).every((v) => v === 0);
    const { done, errors } = idle
      ? { done: { gsm_normalized: 0, samples_usable: 0, manifests_created: 0, meta_recomputed: 0 }, errors: [] as string[] }
      : await refreshNext(env.DB, n);
    const remaining = idle ? before : await refreshRemaining(env.DB);
    // A failed count (-1) makes the total unknown (-1), never a false 0 that
    // would tell a caller looping "until remaining_total is 0" to stop.
    const counts = Object.values(remaining);
    const remaining_total = counts.some((v) => v < 0) ? -1 : counts.reduce((a, b) => a + b, 0);
    return json({ ok: true, done, errors, remaining, remaining_total, meta_drift_marked: drift, ms: Date.now() - started }, 200, origin);
  } catch (e) {
    return serverError(e, "refresh-next");
  } finally {
    await releaseCrankLock(env.DB, got.lock, COOLDOWN_MS);
  }
}
