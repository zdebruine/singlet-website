/**
 * Catalog rows for Research Beta studies (Beta channel only).
 *
 * The campaign's shipper publishes each study through POST /api/ingest/s1-publish, which writes the objects, the manifest and the
 * s1_study / s1_sample rows. The pages list and search studies from the catalog tables gse, gsm and gse_meta, which s1-publish does
 * not write. This module fills gse and gsm for every published study whose rev it has not seen yet:
 *
 *   GEO metadata (titles, abstract, organism, PubMed ids)      from NCBI E-utilities (esummary, db=gds)
 *   sample fields (title, source name, characteristics)        from GEO's own sample records (acc.cgi, SOFT text)
 *   processing fields (status, cells, medians, version, date)   from the catalog's own s1_sample rows
 *
 * Samples GEO lists that Beta has not published yet are written as PENDING. gse_meta is left to the refresh-next crank (it fills the
 * normalized gsm columns, then recomputes the study rollup), and index-next reads sample_qc from the .s1 objects themselves.
 * Progress is kept in beta_catalog_sync (gse_id, rev): a study is synced again when its rev changes. A study whose metadata could not
 * be fetched is recorded with its error and retried after RETRY_AFTER_MS.
 */

import { reserveWrites } from "./write-budget";

const RETRY_AFTER_MS = 6 * 3600 * 1000;
const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const GEO_ACC = "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi";
const UA = "singlet-catalog/1 (+https://singlet.bio)";

export interface StudyMeta {
  source: "ncbi";
  title: string | null;
  abstract: string | null;
  organism: string | null;
  pubmed_ids: string[];
  submitted_date: string | null;
  n_geo: number;
  samples: SampleMeta[];
}

export interface SampleMeta {
  gsm_id: string;
  organism?: string | null;
  protocol?: string | null;
  modality?: string | null;
  tissue?: string | null;
  cell_type?: string | null;
  donor_id?: string | null;
  disease?: string | null;
  sex?: string | null;
  title?: string | null;
  source?: string | null;
  srr_ids?: string[] | null;
  characteristics?: Record<string, unknown> | null;
}

interface PublishedSample {
  gsm_id: string;
  n_called: number | null;
  median_umi: number | null;
  median_genes: number | null;
  updated_at: string;
}

interface PendingStudy {
  gse_id: string;
  rev: string;
  n_samples: number;
  n_cells_called: number | null;
  pipeline_json: string | null;
  updated_at: string;
}

const s = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

async function getJson(url: string, timeoutMs = 15000): Promise<unknown | null> {
  let r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  // NCBI allows three requests a second per address, and Workers share addresses: back off twice on 429.
  for (let i = 1; r.status === 429 && i <= 2; i++) {
    await new Promise((res) => setTimeout(res, 1200 * i));
    r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  }
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}

/** One GEO sample record from SOFT text: `!Sample_<field> = <value>` lines; characteristics are `key: value` pairs. */
export function parseSoftSamples(text: string): Map<string, SampleMeta> {
  const out = new Map<string, SampleMeta>();
  for (const block of text.split(/^\^SAMPLE = /m).slice(1)) {
    const lines = block.split(/\r?\n/);
    const gsm = lines[0].trim();
    if (!/^GSM\d+$/.test(gsm)) continue;
    const m: SampleMeta = { gsm_id: gsm, characteristics: null };
    const ch: Record<string, string> = {};
    for (const line of lines.slice(1)) {
      const k = /^!Sample_([A-Za-z0-9_]+) = (.*)$/.exec(line);
      if (!k) continue;
      const [, field, value] = k;
      const v = value.trim();
      if (!v) continue;
      if (field === "title") m.title = v;
      else if (field === "source_name_ch1") m.source = v;
      else if (field === "organism_ch1") m.organism = m.organism ?? v;
      else if (field === "characteristics_ch1") {
        const i = v.indexOf(":");
        const key = (i > 0 ? v.slice(0, i) : "characteristics").trim();
        const val = (i > 0 ? v.slice(i + 1) : v).trim();
        ch[key] = ch[key] ? `${ch[key]}; ${val}` : val;
      }
    }
    if (Object.keys(ch).length) m.characteristics = ch;
    out.set(gsm, m);
  }
  return out;
}

/** GEO's sample records for a series (SOFT, brief view): title, source name, organism and characteristics of every sample. */
export async function geoSoftSamples(gse: string): Promise<Map<string, SampleMeta> | null> {
  const r = await fetch(`${GEO_ACC}?acc=${gse}&targ=gsm&form=text&view=brief`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(30000),
  }).catch(() => null);
  if (!r || !r.ok) return null;
  const text = await r.text();
  return text.includes("^SAMPLE") ? parseSoftSamples(text) : null;
}

/** GEO's own summary of a series (NCBI E-utilities, db=gds): title, summary, organism, PubMed ids and the sample list with titles. */
export async function fromNcbi(gse: string): Promise<StudyMeta | null> {
  const es = (await getJson(`${EUTILS}/esearch.fcgi?db=gds&retmode=json&term=${gse}%5BACCN%5D+AND+gse%5BETYP%5D`)) as {
    esearchresult?: { idlist?: string[] };
  } | null;
  const uid = es?.esearchresult?.idlist?.[0];
  if (!uid) return null;
  const sm = (await getJson(`${EUTILS}/esummary.fcgi?db=gds&retmode=json&id=${uid}`)) as { result?: Record<string, Record<string, unknown>> } | null;
  const r = sm?.result?.[uid];
  if (!r) return null;
  const pdat = s(r.pdat);
  const samples = (Array.isArray(r.samples) ? (r.samples as { accession?: string; title?: string }[]) : [])
    .filter((x) => typeof x.accession === "string" && /^GSM\d+$/.test(x.accession))
    .map((x) => ({ gsm_id: String(x.accession), title: s(x.title), organism: s(r.taxon) }) as SampleMeta);
  const soft = await geoSoftSamples(gse).catch(() => null);
  if (soft) {
    for (const x of samples) Object.assign(x, soft.get(x.gsm_id) ?? {});
    for (const [gsm, x] of soft) if (!samples.some((y) => y.gsm_id === gsm)) samples.push(x);
  }
  return {
    source: "ncbi",
    title: s(r.title),
    abstract: s(r.summary),
    organism: s(r.taxon),
    pubmed_ids: Array.isArray(r.pubmedids) ? (r.pubmedids as unknown[]).map(String) : [],
    submitted_date: pdat ? pdat.replace(/\//g, "-") : null,
    n_geo: Number(r.n_samples) || samples.length,
    samples,
  };
}

export async function ensureSyncTable(db: D1Database): Promise<void> {
  await ensureProtocolSourceColumn(db);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS beta_catalog_sync (gse_id TEXT PRIMARY KEY, rev TEXT NOT NULL, source TEXT, n_geo INTEGER,
         n_published INTEGER, error TEXT, synced_at TEXT NOT NULL)`,
    )
    .run();
}

/** Published studies (verified s1 rev) whose catalog rows are missing or older than their rev. */
export async function pendingStudies(db: D1Database, n: number, only?: string[]): Promise<{ rows: PendingStudy[]; remaining: number }> {
  const retryBefore = new Date(Date.now() - RETRY_AFTER_MS).toISOString().replace(/\.\d{3}Z$/, "Z");
  const base = `FROM s1_study st JOIN s1_migration mg ON mg.gse_id = st.gse_id AND mg.status IN ('verified', 'retired')
                LEFT JOIN beta_catalog_sync y ON y.gse_id = st.gse_id`;
  const onlySql = only?.length ? ` AND st.gse_id IN (${only.map(() => "?").join(",")})` : "";
  const pend = only?.length ? `1 = 1` : `(y.rev IS NULL OR y.rev != st.rev OR (y.error IS NOT NULL AND y.synced_at < ?))`;
  const binds = only?.length ? only : [retryBefore];
  const rows = await db
    .prepare(`SELECT st.gse_id, st.rev, st.n_samples, st.n_cells_called, st.pipeline_json, st.updated_at ${base} WHERE ${pend}${onlySql} ORDER BY st.updated_at LIMIT ?`)
    .bind(...binds, n)
    .all<PendingStudy>();
  const cnt = await db
    .prepare(`SELECT COUNT(*) AS c ${base} WHERE ${pend}${onlySql}`)
    .bind(...binds)
    .first<{ c: number }>();
  return { rows: rows.results ?? [], remaining: Math.max(0, Number(cnt?.c ?? 0) - (rows.results?.length ?? 0)) };
}

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

/** Writes gse and gsm rows for one study. Returns the number of statements run. */
export async function writeStudy(db: D1Database, st: PendingStudy, meta: StudyMeta): Promise<{ statements: number; published: number; listed: number }> {
  const pub = await db
    .prepare(`SELECT gsm_id, n_called, median_umi, median_genes, updated_at FROM s1_sample WHERE gse_id = ? AND rev = ?`)
    .bind(st.gse_id, st.rev)
    .all<PublishedSample>();
  const published = new Map((pub.results ?? []).map((p) => [p.gsm_id, p]));
  let version: string | null = null;
  try {
    version = s(JSON.parse(st.pipeline_json ?? "{}").singlet_version);
  } catch {
    /* keep null */
  }
  const stamp = nowIso();
  const bySample = new Map(meta.samples.map((m) => [m.gsm_id, m]));
  for (const gsm of published.keys()) if (!bySample.has(gsm)) bySample.set(gsm, { gsm_id: gsm, organism: meta.organism });
  const nCells = [...published.values()].reduce((a, p) => a + (p.n_called ?? 0), 0);

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO gse (id, title, abstract, organism, n_gsm_total, n_gsm_done, n_gsm_failed, n_cells, pubmed_ids, submitted_date, last_updated)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?9, ?10)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, abstract = excluded.abstract, organism = excluded.organism,
           n_gsm_total = excluded.n_gsm_total, n_gsm_done = excluded.n_gsm_done, n_gsm_failed = 0, n_cells = excluded.n_cells,
           pubmed_ids = excluded.pubmed_ids, submitted_date = excluded.submitted_date, last_updated = excluded.last_updated`,
      )
      .bind(
        st.gse_id,
        meta.title,
        meta.abstract,
        meta.organism,
        Math.max(meta.n_geo, bySample.size),
        published.size,
        nCells || st.n_cells_called || 0,
        meta.pubmed_ids.length ? JSON.stringify(meta.pubmed_ids) : null,
        meta.submitted_date,
        stamp,
      ),
  ];
  for (const m of bySample.values()) {
    const p = published.get(m.gsm_id);
    stmts.push(
      db
        .prepare(
          `INSERT INTO gsm (gsm_id, gse_id, organism, protocol, modality, tissue, cell_type, donor_id, disease, sex, n_cells, mapping_rate,
             median_genes, median_umis, mt_pct, status, qc_flag, failure_category, failure_detail, singlet_version, pipeline_date, title, source,
             srr_ids, characteristics, last_updated, organism_primary, tissue_group, disease_group, assay_family)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, ?12, ?13, NULL, ?14, NULL, NULL, NULL, ?15, ?16, ?17, ?18, ?19, ?20, ?21,
             NULL, NULL, NULL, NULL)
           ON CONFLICT(gsm_id) DO UPDATE SET gse_id = excluded.gse_id, organism = excluded.organism, protocol = COALESCE((SELECT q.protocol FROM sample_qc q WHERE q.gsm_id = excluded.gsm_id AND q.protocol <> ''), excluded.protocol),
             protocol_source_label = excluded.protocol, modality = excluded.modality, tissue = excluded.tissue, cell_type = excluded.cell_type, donor_id = excluded.donor_id,
             disease = excluded.disease, sex = excluded.sex, n_cells = excluded.n_cells, mapping_rate = NULL, median_genes = excluded.median_genes,
             median_umis = excluded.median_umis, mt_pct = NULL, status = excluded.status, qc_flag = NULL, failure_category = NULL,
             failure_detail = NULL, singlet_version = excluded.singlet_version, pipeline_date = excluded.pipeline_date, title = excluded.title,
             source = COALESCE(excluded.source, gsm.source), srr_ids = COALESCE(excluded.srr_ids, gsm.srr_ids),
             characteristics = COALESCE(excluded.characteristics, gsm.characteristics), last_updated = excluded.last_updated,
             organism_primary = NULL, tissue_group = NULL, disease_group = NULL, assay_family = NULL`,
        )
        .bind(
          m.gsm_id,
          st.gse_id,
          m.organism ?? meta.organism,
          m.protocol ?? null,
          m.modality ?? null,
          m.tissue ?? null,
          m.cell_type ?? null,
          m.donor_id ?? null,
          m.disease ?? null,
          m.sex ?? null,
          p ? p.n_called : null,
          p ? p.median_genes : null,
          p ? p.median_umi : null,
          p ? "DONE" : "PENDING",
          p ? version : null,
          p ? p.updated_at.slice(0, 10) : null,
          m.title ?? null,
          m.source ?? null,
          m.srr_ids?.length ? JSON.stringify(m.srr_ids) : null,
          m.characteristics ? JSON.stringify(m.characteristics) : null,
          stamp,
        ),
    );
  }
  // PubMed links from GEO's own record (gse_publication references publications and gse, both written above or here).
  for (const pmid of meta.pubmed_ids.filter((p) => /^\d+$/.test(p))) {
    stmts.push(db.prepare(`INSERT OR IGNORE INTO publications (pmid) VALUES (?)`).bind(pmid));
    stmts.push(db.prepare(`INSERT OR IGNORE INTO gse_publication (gse_id, pmid) VALUES (?, ?)`).bind(st.gse_id, pmid));
  }
  // The study rollup is recomputed by refresh-next (missing or stale gse_meta).
  stmts.push(db.prepare(`UPDATE gse_meta SET n_usable_samples = NULL WHERE gse_id = ?`).bind(st.gse_id));
  stmts.push(
    db
      .prepare(
        `INSERT INTO beta_catalog_sync (gse_id, rev, source, n_geo, n_published, error, synced_at) VALUES (?, ?, ?, ?, ?, NULL, ?)
         ON CONFLICT(gse_id) DO UPDATE SET rev = excluded.rev, source = excluded.source, n_geo = excluded.n_geo,
           n_published = excluded.n_published, error = NULL, synced_at = excluded.synced_at`,
      )
      .bind(st.gse_id, st.rev, meta.source, meta.n_geo, published.size, stamp),
  );
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return { statements: stmts.length, published: published.size, listed: bySample.size };
}

export async function recordError(db: D1Database, st: PendingStudy, error: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO beta_catalog_sync (gse_id, rev, source, n_geo, n_published, error, synced_at) VALUES (?, ?, NULL, NULL, NULL, ?, ?)
       ON CONFLICT(gse_id) DO UPDATE SET rev = excluded.rev, error = excluded.error, synced_at = excluded.synced_at`,
    )
    .bind(st.gse_id, st.rev, error.slice(0, 300), nowIso())
    .run();
}

/** One bounded sync step over at most `n` studies. */
export async function syncStudies(
  db: D1Database,
  n: number,
  opts: { only?: string[] } = {},
): Promise<{ synced: { gse: string; source: string; published: number; listed: number }[]; failed: { gse: string; error: string }[]; remaining: number; statements: number }> {
  await ensureSyncTable(db);
  const { rows, remaining } = await pendingStudies(db, n, opts.only);
  const synced: { gse: string; source: string; published: number; listed: number }[] = [];
  const failed: { gse: string; error: string }[] = [];
  let statements = 0;
  for (const st of rows) {
    try {
      const meta = await fromNcbi(st.gse_id);
      if (!meta) throw new Error("no GEO record found at NCBI");
      const w = await writeStudy(db, st, meta);
      statements += w.statements;
      synced.push({ gse: st.gse_id, source: meta.source, published: w.published, listed: w.listed });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      failed.push({ gse: st.gse_id, error: msg });
      await recordError(db, st, msg).catch(() => undefined);
    }
  }
  return { synced, failed, remaining, statements };
}


/** gsm.protocol_source_label: the chemistry label a sample arrived with (the previous pipeline's read-derived inference) once Beta's own call replaces it. */
async function ensureProtocolSourceColumn(db: D1Database): Promise<void> {
  try {
    await db.prepare(`ALTER TABLE gsm ADD COLUMN protocol_source_label TEXT`).run();
  } catch (e) {
    if (!/duplicate column/i.test(String(e))) throw e;
  }
}

const ENGINE_PROTOCOL_DIFFERS = `FROM sample_qc q JOIN gsm g ON g.gsm_id = q.gsm_id
  WHERE q.protocol IS NOT NULL AND q.protocol <> '' AND g.protocol IS NOT q.protocol`;

/**
 * Beta's chemistry is the engine's own protocol call (summary.json protocol_name, which index-next keeps in sample_qc.protocol), never the
 * label inherited from the previous pipeline. Rows whose catalog label differs are corrected in one UPDATE, with the inherited label kept in
 * protocol_source_label. The rows are counted against the daily D1 write budget first; a run with nothing to correct writes nothing.
 */
export async function applyEngineProtocol(db: D1Database, env: { D1_DAILY_WRITE_ROWS?: string }): Promise<{ updated: number; skipped?: string }> {
  await ensureProtocolSourceColumn(db);
  const c = await db.prepare(`SELECT count(*) AS n ${ENGINE_PROTOCOL_DIFFERS}`).first<{ n: number }>();
  const n = Number(c?.n ?? 0);
  if (!n) return { updated: 0 };
  const reserved = await reserveWrites(db, env, 2 * n);
  if (!reserved.ok) return { updated: 0, skipped: reserved.message };
  const r = await db
    .prepare(
      `UPDATE gsm SET protocol_source_label = COALESCE(protocol_source_label, protocol),
         protocol = (SELECT q.protocol FROM sample_qc q WHERE q.gsm_id = gsm.gsm_id)
       WHERE gsm_id IN (SELECT g.gsm_id ${ENGINE_PROTOCOL_DIFFERS})`,
    )
    .run();
  return { updated: Number(r.meta?.changes ?? 0) };
}
