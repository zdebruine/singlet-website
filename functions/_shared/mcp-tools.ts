/**
 * The deterministic half of the MCP server: everything /mcp exposes beyond the
 * original four tools. No model calls happen in here — every number comes from
 * D1 or from the study's own `.singlet` file read over HTTP Range requests, so
 * an assistant can quote the output verbatim.
 */
import { GSE_RE, bundleUrl, loadStudy, type StudyDetail } from "./study-core";
import { downloadUrl, studyS1Map } from "./file-facts";
import { StaleBundleError, getBundleIndex, ensureSampleQcTable, entryRange, strongEtag, withIndexRetry, MAX_INFLATE_BYTES, type ZipEntry } from "./bundle-reader";
import { sampleServedSql, servedEntries, studyIsHuman, studyServedSql } from "./withdrawals";
import { bundleIndexResponse, loadSampleQc, normalizeQc, publicQc, SAMPLE_QC_COLUMNS, CAMPAIGN_QC_COLUMNS, s1BundleIndexResponse, type SampleQc } from "./bundle-core";
import {
  buildManifestFromIds,
  buildManifestFromSearch,
  MANIFEST_FORMATS,
  MAX_MANIFEST_STUDIES,
  type ManifestFormat,
} from "./manifest-core";
import { normalizeFilters, parseSearchParams, type Ctx } from "./search-core";
import { MODALITIES, resolveModalities } from "./modalities";
import { loadRules, organismToCommon, resolveGroup } from "./vocab";
import { countUnmappedStudies, unclassifiedStudies, unmappedNote, type UnclassifiedStudy } from "./coverage-gaps";
import { safeList } from "./json";
import { QC_LOW_MESSAGE, QC_RULES, effectiveReasons, effectiveTier, tierStatus } from "./qc-rules";

import { ACCOUNT_URL, GSM_RE, LOADERS, SITE, fmt, fmtBytes, toolError, toolResult, type ToolResult } from "./mcp-core";
import { combineRev, fileRev, knownRev, legacyRev, unchangedBody } from "./rev";
import { getS1State } from "./s1-catalog";
import { s1ListFiles, s1Modalities, s1PartialDownload } from "./mcp-s1";
export { ACCOUNT_URL, LOADERS, SITE, fmt, fmtBytes, toolError, toolResult, type ToolResult };

/** Summary fields are stored as either a fraction (0–1) or a percentage. */
function pct(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  return v <= 1 ? Number((v * 100).toFixed(2)) : Number(v.toFixed(2));
}

function median(values: number[]): number | null {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : Number(((v[mid - 1] + v[mid]) / 2).toFixed(2));
}

function uniq(values: (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((v): v is string => !!v))];
}

function gseArg(args: Record<string, unknown>, key = "gse_id"): string | null {
  const v = typeof args[key] === "string" ? (args[key] as string).trim().toUpperCase() : "";
  return GSE_RE.test(v) ? v : null;
}

// ── 1. get_sample_qc ────────────────────────────────────────────────────────

const LOW_CELLS = 500;
const LOW_MAPPING_PCT = 60;

export interface SampleQcArgs {
  db: D1Database;
  waitUntil: (p: Promise<unknown>) => void;
}

export async function getSampleQc(ctx: SampleQcArgs, args: Record<string, unknown>): Promise<ToolResult> {
  const gse = gseArg(args);
  if (!gse) return toolError("`gse_id` must be a GEO series accession like GSE200901.");
  const wanted = Array.isArray(args.gsm_ids)
    ? new Set((args.gsm_ids as unknown[]).map((v) => String(v).trim().toUpperCase()).filter((v) => GSM_RE.test(v)))
    : null;

  let source: "d1" | "bundle";
  let samples: SampleQc[];
  try {
    const r = await loadSampleQc(ctx.db, gse, { waitUntil: ctx.waitUntil });
    source = r.source;
    samples = r.samples;
  } catch (e) {
    return toolError(`Could not read per-sample QC for ${gse}: ${String(e).slice(0, 200)}. The study file may not be built yet.`);
  }
  if (!samples.length) return toolError(`No per-sample QC recorded for ${gse}. Its study file may not be built yet — check get_study.`);

  // rev: the file, plus when the QC rows last changed
  const stamp = await ctx.db
    .prepare(`SELECT COUNT(*) AS n, MAX(updated_at) AS u FROM sample_qc WHERE gse_id = ? AND ${sampleServedSql("sample_qc.gsm_id")}`)
    .bind(gse)
    .first<{ n: number; u: string | null }>()
    .catch(() => null);
  // The one pipeline version of the study: the file's own provenance (its manifest), not each summary.json's aligner self-report.
  const pipeline = await ctx.db
    .prepare(`SELECT singlet_version FROM bundle_manifest WHERE gse_id = ?`)
    .bind(gse)
    .first<{ singlet_version: string | null }>()
    .catch(() => null);
  const rev = await combineRev([(await fileRev(ctx.db, gse))?.rev, stamp?.n, stamp?.u]);
  if (knownRev(args) === rev) return toolResult(`${gse}: per-sample QC is unchanged since rev ${rev}.`, unchangedBody(gse, rev));

  // median_mito_fraction is not reported: the previous pipeline never computed it (0 in every summary.json).
  const rows = (wanted ? samples.filter((s) => wanted.has(s.gsm_id)) : samples).map((s) => ({
    ...publicQc(s),
    uniquely_mapped_pct: pct(s.uniquely_mapped_pct),
    mapping_rate_pct: pct(s.mapping_rate),
    fraction_reads_in_cells_pct: pct(s.fraction_reads_in_cells),
    sequencing_saturation_pct: pct(s.sequencing_saturation || null),
    sequencing_saturation: s.sequencing_saturation || null,
    input_reads_capped: s.n_input_reads === 30_000_000,
    qc_status: tierStatus(effectiveTier(s)),
    qc_reasons: effectiveReasons(s),
  }));
  if (!rows.length) return toolError(`None of those GSM ids are in ${gse}'s file. Samples present: ${samples.map((s) => s.gsm_id).join(", ")}.`);

  const warnings: { gsm_id: string; issue: string }[] = [];
  for (const r of rows) {
    if (r.n_cells_called != null && r.n_cells_called < LOW_CELLS)
      warnings.push({ gsm_id: r.gsm_id, issue: `only ${fmt(r.n_cells_called)} cells called (< ${LOW_CELLS})` });
    const mapping = r.uniquely_mapped_pct ?? r.mapping_rate_pct;
    if (mapping != null && mapping < LOW_MAPPING_PCT)
      warnings.push({ gsm_id: r.gsm_id, issue: `${mapping.toFixed(1)}% uniquely mapped (< ${LOW_MAPPING_PCT}%)` });
  }

  const flagged = rows.filter((r) => r.qc_status === "low_qc");
  const removedRows = rows.filter((r) => r.qc_status === "removed");
  const totals = {
    n_low_qc: flagged.length,
    n_removed: removedRows.length,
    n_samples: rows.length,
    n_samples_in_file: samples.length,
    total_cells_called: rows.reduce((n, r) => n + (r.n_cells_called ?? 0), 0),
    total_input_reads: rows.reduce((n, r) => n + (r.n_input_reads ?? 0), 0),
    median_umi_across_samples: median(rows.map((r) => r.median_umi ?? NaN)),
    median_genes_across_samples: median(rows.map((r) => r.median_genes ?? NaN)),
    median_uniquely_mapped_pct: median(rows.map((r) => r.uniquely_mapped_pct ?? NaN)),
    median_reads_in_cells_pct: median(rows.map((r) => r.fraction_reads_in_cells_pct ?? NaN)),
    protocols: uniq(rows.map((r) => r.protocol)),
    reference_builds: uniq(rows.map((r) => r.reference_build)),
    pipeline_version: pipeline?.singlet_version ?? null,
  };

  const lines: string[] = [];
  lines.push(`${gse} — per-sample QC for ${rows.length} sample${rows.length === 1 ? "" : "s"} (read from the study file itself).`);
  lines.push(
    `Totals: ${fmt(totals.total_cells_called)} cells called · median ${fmt(totals.median_umi_across_samples)} UMI and ${fmt(totals.median_genes_across_samples)} genes per cell · ${totals.median_uniquely_mapped_pct ?? "—"}% uniquely mapped${totals.reference_builds.length ? ` · reference ${totals.reference_builds.join(", ")}` : ""}${totals.protocols.length ? ` · ${totals.protocols.join(", ")}` : ""}.`
  );
  lines.push("");
  for (const r of rows) {
    lines.push(
      `- ${r.qc_status === "low_qc" ? "⚠ LOW QC " : r.qc_status === "removed" ? "✗ REMOVED " : ""}${r.gsm_id}: ${fmt(r.n_cells_called)} cells · ${fmt(r.median_umi)} UMI · ${fmt(r.median_genes)} genes · ${r.uniquely_mapped_pct ?? "—"}% uniquely mapped · ${r.fraction_reads_in_cells_pct ?? "—"}% reads in cells · ${fmt(r.n_input_reads)} input reads`
    );
  }
  if (flagged.length || removedRows.length) {
    lines.push("");
    lines.push(`QC: ${flagged.length} flagged low QC, ${removedRows.length} removed. ${QC_LOW_MESSAGE} (${flagged.map((r) => `${r.gsm_id}: ${r.qc_reasons.join("; ")}`).join(" | ") || "none flagged"}). Removed samples are failed runs that stay in the file but are not counted anywhere on singlet.bio.`);
  }
  if (warnings.length) {
    lines.push("");
    lines.push("Warnings:");
    for (const w of warnings) lines.push(`- ${w.gsm_id}: ${w.issue}`);
  }

  return toolResult(lines.join("\n"), {
    gse_id: gse,
    rev,
    source,
    samples: rows,
    totals,
    warnings,
    thresholds: { low_cells: LOW_CELLS, low_uniquely_mapped_pct: LOW_MAPPING_PCT },
    qc_rules: QC_RULES,
    study_url: `${SITE}/study/${gse}`,
  });
}

// ── 2. list_bundle_files ────────────────────────────────────────────────────

export async function listBundleFiles(ctx: SampleQcArgs, args: Record<string, unknown>): Promise<ToolResult> {
  const gse = gseArg(args);
  if (!gse) return toolError("`gse_id` must be a GEO series accession like GSE200901.");
  const gsm = typeof args.gsm_id === "string" ? args.gsm_id.trim().toUpperCase() : "";
  if (gsm && !GSM_RE.test(gsm)) return toolError("`gsm_id` must be a GEO sample accession like GSM4746717.");

  // A migrated study is answered from the catalog; everything below is the legacy bundle.
  const s1 = await getS1State(ctx.db, gse);
  if (s1) return s1ListFiles(ctx, gse, gsm, s1, args);

  let index;
  try {
    // verify: the size and listing reported here must be those of the file as it is now.
    index = await bundleIndexResponse(ctx.db, gse, await getBundleIndex(ctx.db, gse, { verify: true, waitUntil: ctx.waitUntil }), ctx.waitUntil);
  } catch (e) {
    return toolError(`Could not read ${gse}'s study file: ${String(e).slice(0, 200)}. The file may not be built yet.`);
  }
  const rev = await legacyRev(index.etag, index.bytes);
  if (knownRev(args) === rev) return toolResult(`${gse}: this study's file listing is unchanged since rev ${rev}.`, unchangedBody(gse, rev));

  const samples = gsm ? index.samples.filter((s) => s.gsm_id === gsm) : index.samples;
  if (gsm && !samples.length)
    return toolError(`${gsm} is not in ${gse}'s study file. Samples in the file: ${index.samples.map((s) => s.gsm_id).join(", ")}.`);

  const lines: string[] = [];
  lines.push(
    `${gse} study file — ${fmtBytes(index.bytes)}, ${fmt(index.n_samples)} samples${index.reference_build ? `, reference ${index.reference_build}` : ""}${index.created_at ? `, packed ${index.created_at.slice(0, 10)}` : ""}.`
  );
  if (index.study_files.length) {
    lines.push("");
    lines.push("Study-level files:");
    for (const f of index.study_files) lines.push(`- ${f.path} (${fmtBytes(f.bytes_uncompressed)} uncompressed)`);
  }
  for (const s of samples) {
    lines.push("");
    lines.push(`${s.gsm_id} — ${fmtBytes(s.total_bytes)} in the file:`);
    for (const f of s.files) lines.push(`- ${f.path} (${fmtBytes(f.bytes_uncompressed)} uncompressed)`);
  }
  lines.push("");
  lines.push("Use get_partial_download to pull one of these files without downloading the whole study.");

  return toolResult(lines.join("\n"), {
    gse_id: gse,
    rev,
    bytes: index.bytes,
    reference_build: index.reference_build,
    singlet_version: index.singlet_version,
    created_at: index.created_at,
    n_samples: index.n_samples,
    study_files: index.study_files,
    samples,
    download_url: bundleUrl(gse),
  });
}

// ── 3. get_modalities ───────────────────────────────────────────────────────

/**
 * Which of the pipeline's non-gene-expression outputs a sample actually has,
 * with the Python and R one-liners that read each one.
 *
 * `list_bundle_files` answers "what files are in there"; this answers "what
 * science can I do with it", which is the question an assistant is usually
 * really being asked.
 */
export async function getModalities(ctx: SampleQcArgs, args: Record<string, unknown>): Promise<ToolResult> {
  const gse = gseArg(args);
  if (!gse) return toolError("`gse_id` must be a GEO series accession like GSE200901.");
  const gsm = typeof args.gsm_id === "string" ? args.gsm_id.trim().toUpperCase() : "";
  if (gsm && !GSM_RE.test(gsm)) return toolError("`gsm_id` must be a GEO sample accession like GSM4746717.");

  const s1 = await getS1State(ctx.db, gse);
  if (s1) return s1Modalities(ctx, gse, gsm, s1, args);

  let index;
  try {
    index = await bundleIndexResponse(ctx.db, gse, await getBundleIndex(ctx.db, gse, { waitUntil: ctx.waitUntil }), ctx.waitUntil);
  } catch (e) {
    return toolError(`Could not read ${gse}'s study file: ${String(e).slice(0, 200)}. The file may not be built yet.`);
  }
  const rev = await legacyRev(index.etag, index.bytes);
  if (knownRev(args) === rev) return toolResult(`${gse}: this study's modalities are unchanged since rev ${rev}.`, unchangedBody(gse, rev));

  const samples = gsm ? index.samples.filter((s) => s.gsm_id === gsm) : index.samples;
  if (!samples.length)
    return gsm
      ? toolError(`${gsm} is not in ${gse}'s study file. Samples in the file: ${index.samples.map((s) => s.gsm_id).join(", ")}.`)
      : toolError(`${gse}'s study file contains no samples.`);

  // Every sample of a study goes through one pipeline invocation, so the first
  // sample is representative; we still report per-sample presence because a
  // sample can drop an output when, say, no chrM variants were called.
  const human = await studyIsHuman(ctx.db, gse);
  const offered = MODALITIES.filter((m) => !m.humanOnly || human);
  const perSample = samples.map((s) => {
    const prefix = `samples/${s.gsm_id}/`;
    const files = s.files.map((f) => (f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path));
    return { gsm_id: s.gsm_id, found: resolveModalities(files, { human }) };
  });

  const counts = new Map<string, number>();
  for (const s of perSample) for (const { modality } of s.found) counts.set(modality.name, (counts.get(modality.name) ?? 0) + 1);

  const rows = offered.filter((m) => counts.has(m.name)).map((m) => ({
    name: m.name,
    ...(m.label ? { label: m.label } : {}),
    group: m.group,
    kind: m.kind,
    description: m.description,
    n_samples: counts.get(m.name) ?? 0,
    python: m.python,
    r: m.r,
  }));
  const missing = offered.filter((m) => !counts.has(m.name)).map((m) => m.name);
  // The per-modality lines below read `b`, `path` and `gsm`; the preamble and
  // raw_counts snippets define all three so every line runs as written.
  const exampleGsm = samples[0].gsm_id;

  const lines: string[] = [];
  lines.push(
    `${gse}'s study file carries ${rows.length} modalit${rows.length === 1 ? "y" : "ies"} across ${fmt(samples.length)} sample${samples.length === 1 ? "" : "s"}${index.reference_build ? ` (reference ${index.reference_build})` : ""}.`
  );
  lines.push("");
  lines.push("Open the bundle once, then read any modality by name:");
  lines.push("");
  lines.push(`  Python:  import singlet; b = singlet.open_bundle("${gse}"); gsm = "${exampleGsm}"; b.modalities(gsm)`);
  lines.push(`  R:       library(singlet); path <- download("${gse}"); gsm <- "${exampleGsm}"; singlet_modalities(path, gsm)`);
  lines.push("");
  let group = "";
  for (const r of rows) {
    if (r.group !== group) {
      group = r.group;
      lines.push(`${group}:`);
    }
    const scope = r.n_samples === samples.length ? "all samples" : `${r.n_samples}/${samples.length} samples`;
    lines.push(`- ${r.name}${r.label ? ` [${r.label}]` : ""} (${r.kind}, ${scope}) — ${r.description}`);
    lines.push(`    Python: ${r.python}    R: ${r.r}`);
  }
  lines.push("");
  lines.push(
    "For a conventional combined counts matrix (exonic + intronic, with spliced/unspliced kept as layers) use b.raw_counts(gsm) in Python or singlet_raw_counts(path, gsm) in R — do not sum the matrices by hand, the feature axis has to be projected onto the gene axis first. The spliced/unspliced split has not been benchmarked for RNA velocity yet (https://singlet.bio/benchmarking)."
  );
  if (missing.length) {
    lines.push("");
    lines.push(`Not in this bundle: ${missing.join(", ")}. Not every bundle has the donor, non-host and per-cell annotation outputs.`);
  }

  return toolResult(lines.join("\n"), {
    gse_id: gse,
    rev,
    n_samples: samples.length,
    reference_build: index.reference_build,
    singlet_version: index.singlet_version,
    modalities: rows,
    missing,
    per_sample: perSample.map((s) => ({ gsm_id: s.gsm_id, modalities: s.found.map((f) => f.modality.name) })),
    raw_counts: {
      python: `import singlet\nb = singlet.open_bundle("${gse}")\ngsm = "${exampleGsm}"\nadata = b.raw_counts(gsm)                 # X = exon + intron\nadata.layers["spliced"], adata.layers["unspliced"]`,
      r: `library(singlet)\npath <- download("${gse}")\ngsm  <- "${exampleGsm}"\nsce  <- singlet_raw_counts(path, gsm)     # counts = exon + intron\nassayNames(sce)                          # counts, spliced, unspliced`,
    },
    download_url: bundleUrl(gse),
    study_url: `${SITE}/study/${gse}`,
  });
}

// ── 4. get_partial_download ─────────────────────────────────────────────────

function pythonSnippet(url: string, start: number, end: number, method: string, outName: string, etag: string | null): string {
  // If-Match: the read fails with 412 if the file was overwritten since the range was computed, instead of returning other bytes.
  const headers = etag ? `{"Range": "bytes=${start}-${end}", "If-Match": '${etag}'}` : `{"Range": "bytes=${start}-${end}"}`;
  if (method === "stored") {
    return `import requests

url = "${url}"
r = requests.get(url, headers=${headers}, timeout=600)
r.raise_for_status()
open("${outName}", "wb").write(r.content)`;
  }
  return `import requests, zlib

url = "${url}"
r = requests.get(url, headers=${headers}, timeout=600)
r.raise_for_status()
data = zlib.decompressobj(-15).decompress(r.content)   # -15 = raw deflate, no zlib header
open("${outName}", "wb").write(data)`;
}

export async function getPartialDownload(ctx: SampleQcArgs, args: Record<string, unknown>): Promise<ToolResult> {
  const gse = gseArg(args);
  if (!gse) return toolError("`gse_id` must be a GEO series accession like GSE296768.");
  const gsm = typeof args.gsm_id === "string" ? args.gsm_id.trim().toUpperCase() : "";
  if (!GSM_RE.test(gsm)) return toolError("`gsm_id` must be a GEO sample accession like GSM8976273.");
  const file = typeof args.file === "string" ? args.file.trim() : "";
  const byModalities = args.modalities !== undefined && args.modalities !== null;
  if (!file && !byModalities) return toolError("`file` is required — e.g. exon_counts.1pz (or `modalities`, e.g. [\"spliced\"]). Use list_bundle_files to see what is in the study.");

  const s1 = await getS1State(ctx.db, gse);
  if (s1) return s1PartialDownload(ctx, gse, gsm, file, s1, args);
  if (!file) {
    // a legacy bundle is one ZIP: each matrix is its own entry, asked for by name
    return toolError(`${gse} is still stored as one study file, so \`modalities\` cannot be answered in one call: ask for each file by name (counts = exon_counts.1pz + intron_counts.1pz, spliced = exon_counts.1pz, unspliced = intron_counts.1pz, splice_junctions / psi = sj_counts.1pz).`);
  }

  const prefix = `samples/${gsm}/`;
  type Found = { err: string } | { unchanged: string } | { entry: ZipEntry; range: Awaited<ReturnType<typeof entryRange>>; etag: string | null; rev: string };
  let found: Found;
  try {
    // The cached index can be stale (the file was overwritten): entryRange checks the zip header at the offset
    // and withIndexRetry re-reads the central directory once if it does not match.
    found = await withIndexRetry(ctx.db, gse, { waitUntil: ctx.waitUntil }, async (index): Promise<Found> => {
      const rev = await legacyRev(index.etag, index.bytes);
      if (knownRev(args) === rev) return { unchanged: rev };
      const inSample = (await servedEntries(ctx.db, gse, index.entries)).filter((e: ZipEntry) => e.p.startsWith(prefix) && !e.p.endsWith("/"));
      if (!inSample.length) return { err: `${gsm} is not in ${gse}'s study file. Use list_bundle_files to see which samples are.` };
      const entry =
        inSample.find((e) => e.p === file) ??
        inSample.find((e) => e.p === `${prefix}${file}`) ??
        inSample.find((e) => e.p.endsWith(`/${file}`)) ??
        null;
      if (!entry)
        return { err: `No file '${file}' for ${gsm} in ${gse}'s study file. Files for this sample: ${inSample.map((e) => e.p.slice(prefix.length)).join(", ")}.` };
      const range = await entryRange(gse, entry, index);
      return { entry, range, etag: strongEtag(range.etag ?? index.etag), rev };
    });
  } catch (e) {
    if (e instanceof StaleBundleError) return toolError(`The index of ${gse}'s study file did not match the file and was refreshed; try again in a minute.`);
    return toolError(`Could not read ${gse}'s study file: ${String(e).slice(0, 200)}.`);
  }
  if ("err" in found) return toolError(found.err);
  if ("unchanged" in found) return toolResult(`${gse}: this study's files are unchanged since rev ${found.unchanged}.`, unchangedBody(gse, found.unchanged));
  const { entry, range, etag, rev } = found;

  const { url, start, end } = range;
  const method = entry.n === 8 ? "deflate-raw" : "stored";
  const outName = entry.p.split("/").pop() ?? file;
  const ifMatch = etag ? ` -H 'If-Match: ${etag}'` : "";
  const curl =
    method === "stored"
      ? `curl${ifMatch} -r ${start}-${end} "${url}" -o ${outName}`
      : `curl -s${ifMatch} -r ${start}-${end} "${url}" | python3 -c "import sys,zlib; sys.stdout.buffer.write(zlib.decompress(sys.stdin.buffer.read(), -15))" > ${outName}`;

  const structured = {
    gse_id: gse,
    gsm_id: gsm,
    rev,
    path: entry.p,
    url,
    range: `bytes=${start}-${end}`,
    etag,
    method,
    bytes_compressed: entry.c,
    bytes_uncompressed: entry.u,
    curl,
    python: pythonSnippet(url, start, end, method, outName, etag),
    inflatable_at_edge: entry.u <= MAX_INFLATE_BYTES,
    edge_url: entry.u <= MAX_INFLATE_BYTES ? `${SITE}/api/bundle/${gse}/entry?path=${encodeURIComponent(entry.p)}` : null,
  };

  const text = [
    `${gse} / ${gsm} / ${entry.p}`,
    `Range request: ${fmtBytes(entry.c)} of the ${gse} study file (${fmtBytes(entry.u)} once inflated) — you never download the rest of the study.`,
    `${url}`,
    `Range: bytes=${start}-${end} · compression: ${method}${etag ? ` · If-Match: ${etag} (the read fails with 412 if the file has been replaced)` : ""}`,
    "",
    curl,
    "",
    structured.python,
  ].join("\n");

  return toolResult(text, structured);
}

// ── 4. export_manifest ──────────────────────────────────────────────────────

const MANIFEST_TEXT_CAP = 60_000;

export async function exportManifest(
  env: { DB: D1Database },
  waitUntil: (p: Promise<unknown>) => void,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const rawFormat = typeof args.format === "string" ? args.format.toLowerCase() : "tsv";
  if (!MANIFEST_FORMATS.includes(rawFormat as ManifestFormat))
    return toolError(`Unknown format '${rawFormat}'. Use ${MANIFEST_FORMATS.join(", ")}.`);
  const format = rawFormat as ManifestFormat;

  const ids = Array.isArray(args.gse_ids)
    ? (args.gse_ids as unknown[]).map((v) => String(v).trim().toUpperCase()).filter((v) => GSE_RE.test(v))
    : [];

  let m;
  let applied: unknown = null;
  if (ids.length) {
    m = await buildManifestFromIds(env.DB, ids, format);
    applied = { gse_ids: ids };
  } else {
    const url = new URL(`${SITE}/api/manifest`);
    if (typeof args.query === "string" && args.query.trim()) url.searchParams.set("q", args.query.trim().slice(0, 500));
    const f = (args.filters && typeof args.filters === "object" ? args.filters : {}) as Record<string, unknown>;
    const push = (param: string, value: unknown) => {
      if (Array.isArray(value)) for (const v of value) url.searchParams.append(param, String(v));
      else if (typeof value === "string" && value.trim()) url.searchParams.append(param, value.trim());
    };
    push("organism", f.organism);
    push("tissue_group", f.tissue ?? f.tissue_group);
    push("disease_group", f.disease ?? f.disease_group);
    push("assay_family", f.assay ?? f.assay_family);
    push("cell_type", f.cell_type);
    push("sex_genetic", f.sex_genetic);
    push("ancestry_genetic", f.ancestry_genetic);
    push("cell_type_label", f.cell_type_label);
    push("tissue_type", f.tissue_type);
    push("tumor_sample_type", f.tumor_sample_type);
    push("sample_source", f.sample_source);
    push("suspension_type", f.suspension_type);
    push("cell_line", f.cell_line);
    if (f.min_cells != null && Number.isFinite(Number(f.min_cells))) url.searchParams.set("min_cells", String(Math.floor(Number(f.min_cells))));
    if (f.year_min != null && Number.isFinite(Number(f.year_min))) url.searchParams.set("year_min", String(Math.floor(Number(f.year_min))));
    if (f.year_max != null && Number.isFinite(Number(f.year_max))) url.searchParams.set("year_max", String(Math.floor(Number(f.year_max))));
    if (args.include_low_qc === true) url.searchParams.set("include_low_qc", "1");

    const rules = await loadRules(env.DB, waitUntil);
    const { filters } = normalizeFilters(parseSearchParams(url), rules);
    const ctx: Ctx = { db: env.DB, rules, waitUntil };
    m = await buildManifestFromSearch(ctx, filters, format);
    applied = filters;
  }

  if (!m.returned)
    return toolError("No studies matched, so the manifest would be empty. Loosen the filters or check the accessions.");

  const truncated = m.body.length > MANIFEST_TEXT_CAP;
  const text = [
    `Manifest (${format}) — ${fmt(m.returned)} studies of ${fmt(m.total)} matching, ${fmtBytes(m.total_bytes)} of study files in total. All CC0.`,
    m.total > MAX_MANIFEST_STUDIES ? `Capped at ${fmt(MAX_MANIFEST_STUDIES)} studies.` : null,
    "",
    truncated ? m.body.slice(0, MANIFEST_TEXT_CAP) + "\n… truncated; the full manifest is in structuredContent.manifest." : m.body,
  ]
    .filter((v) => v !== null)
    .join("\n");

  return toolResult(text, {
    format,
    count: m.returned,
    total_matching: m.total,
    total_bytes: m.total_bytes,
    limit: MAX_MANIFEST_STUDIES,
    filename: m.filename,
    content_type: m.content_type,
    applied,
    license: "CC0",
    studies: m.rows.map((r) => r.gse_id),
    manifest: m.body,
  });
}

// ── 5. find_matched_controls ────────────────────────────────────────────────

const HEALTHY_GROUPS = new Set(["Healthy / control"]);

interface CandidateRow {
  gse_id: string;
  title: string | null;
  organism_primary: string | null;
  tissue_groups: string;
  disease_groups: string;
  assay_families: string;
  n_done: number | null;
  n_cells: number | null;
  year: number | null;
  n_in_file: number | null;
  reference_build: string | null;
  bytes: number | null;
}

export async function findMatchedControls(ctx: SampleQcArgs, args: Record<string, unknown>): Promise<ToolResult> {
  const gse = gseArg(args);
  if (!gse) return toolError("`gse_id` must be a GEO series accession like GSE200901.");
  const minSamples = Math.max(1, Math.floor(Number(args.min_samples) || 1));
  const sameAssay = args.same_assay === true;

  const ref = await ctx.db
    .prepare(
      `SELECT m.gse_id, m.organism_primary, m.tissue_groups, m.disease_groups, m.assay_families, m.year,
              b.reference_build
         FROM gse_meta m LEFT JOIN bundle_manifest b ON b.gse_id = m.gse_id
        WHERE m.gse_id = ? AND ${studyServedSql("m.gse_id")}`
    )
    .bind(gse)
    .first<Record<string, unknown>>()
    .catch(() => null);
  if (!ref) return toolError(`${gse} is not in the atlas, so there is nothing to match it against.`);

  const organism = (ref.organism_primary as string | null) ?? null;
  const tissues = safeList(ref.tissue_groups);
  const assays = safeList(ref.assay_families);
  const refBuild = (ref.reference_build as string | null) ?? null;
  const includeUnclassified = args.include_unclassified !== false;
  const rules = await loadRules(ctx.db).catch(() => []);
  const asked = typeof args.tissue === "string" && args.tissue.trim() ? args.tissue.trim() : null;
  const tissueArg = asked ? resolveGroup(rules, "tissue_group", asked) : null;
  if (asked && !tissueArg) return toolError(`"${asked}" is not a tissue group. Use one of search_datasets' tissue groups, e.g. "Liver".`);
  if (!organism) return toolError(`${gse} has no organism recorded, so a matched control cannot be chosen deterministically.`);
  if (!tissueArg && !tissues.length)
    return toolError(
      `${gse} has no tissue group recorded in the catalog, so a matched control cannot be chosen deterministically. Pass \`tissue\` (a search_datasets tissue group, e.g. "Liver") to match on it.`
    );

  const tissue = tissueArg ?? tissues[0];
  const rows = await ctx.db
    .prepare(
      `SELECT m.gse_id, g.title, m.organism_primary, m.tissue_groups, m.disease_groups, m.assay_families,
              m.n_done, m.n_usable_cells AS n_cells, m.year,
              COALESCE(b.n_gsms_in_bundle, g.r2_bundle_n_gsms) AS n_in_file,
              b.reference_build, COALESCE(b.bytes, g.r2_bundle_bytes) AS bytes
         FROM gse_meta m
         JOIN gse g ON g.id = m.gse_id
         LEFT JOIN bundle_manifest b ON b.gse_id = m.gse_id
        WHERE m.gse_id != ?
          AND m.organism_primary = ?
          AND m.has_bundle = 1
          AND COALESCE(m.n_usable_samples, 1) > 0
          AND COALESCE(m.reference_mismatch, 0) = 0
          AND ${studyServedSql("m.gse_id")}
          AND m.tissue_groups LIKE ?
        ORDER BY m.n_done DESC
        LIMIT 400`
    )
    .bind(gse, organism, `%"${tissue}"%`)
    .all<CandidateRow>();

  const ranked = rows.results
    .map((r) => {
      const diseases = safeList(r.disease_groups);
      const rowAssays = safeList(r.assay_families);
      const nInFile = r.n_in_file != null ? Number(r.n_in_file) : r.n_done != null ? Number(r.n_done) : null;
      return { r, diseases, rowAssays, nInFile };
    })
    // a control must state healthy: a study with no disease label, or only "Other / unspecified", may be all patients
    .filter(({ diseases }) => diseases.some((d) => HEALTHY_GROUPS.has(d)))
    .filter(({ nInFile }) => (nInFile ?? 0) >= minSamples)
    .filter(({ rowAssays }) => !sameAssay || rowAssays.some((a) => assays.includes(a)))
    .map((c) => {
      const assayMatch = c.rowAssays.some((a) => assays.includes(a));
      const buildMatch = !!refBuild && c.r.reference_build === refBuild;
      return { ...c, assayMatch, buildMatch, score: (assayMatch ? 2 : 0) + (buildMatch ? 1 : 0) };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.nInFile ?? 0) - (a.nInFile ?? 0) ||
        (Number(b.r.year ?? 0) - Number(a.r.year ?? 0)) ||
        a.r.gse_id.localeCompare(b.r.gse_id)
    )
    .slice(0, 10);

  // Where each candidate's files are: the legacy single file only while it exists, else the s1 manifest.
  const facts = await studyS1Map(ctx.db, ranked.map((c) => c.r.gse_id));
  const candidates = ranked
    .map((c) => {
      const s1 = facts.get(c.r.gse_id) ?? null;
      const why = [
        `same organism (${organismToCommon(organism)})`,
        `tissue ${tissue}`,
        c.assayMatch ? `assay ${c.rowAssays.filter((a) => assays.includes(a)).join("/")}` : `assay ${c.rowAssays.join("/") || "unknown"} (differs)`,
        c.buildMatch ? `same reference ${refBuild}` : c.r.reference_build ? `reference ${c.r.reference_build}` : null,
        `${fmt(c.nInFile)} samples in file`,
        c.diseases.every((d) => HEALTHY_GROUPS.has(d)) ? "healthy / control" : `healthy / control beside ${c.diseases.filter((d) => !HEALTHY_GROUPS.has(d)).join("/")}: take only its healthy samples (healthy_where)`,
      ]
        .filter(Boolean)
        .join(", ");
      return {
        gse_id: c.r.gse_id,
        title: c.r.title,
        organism: organismToCommon(c.r.organism_primary ?? null),
        tissue_groups: safeList(c.r.tissue_groups),
        disease_groups: c.diseases,
        assay_families: c.rowAssays,
        n_samples_in_file: c.nInFile,
        n_samples_catalog: c.r.n_done != null ? Number(c.r.n_done) : null,
        n_cells: c.r.n_cells != null ? Number(c.r.n_cells) : null,
        year: c.r.year != null ? Number(c.r.year) : null,
        reference_build: c.r.reference_build,
        same_assay: c.assayMatch,
        same_reference_build: c.buildMatch,
        bytes: s1 && !s1.legacy_available && s1.bytes != null ? s1.bytes : c.r.bytes != null ? Number(c.r.bytes) : null,
        format: s1 ? s1.format : "singlet-v1",
        download_url: downloadUrl(c.r.gse_id, s1),
        study_url: `${SITE}/study/${c.r.gse_id}`,
        why,
        // the cells to use: the study's samples stated healthy, as a search_cells / build_contrast filter
        healthy_where: { and: [{ field: "study", any: [c.r.gse_id] }, { field: "donor_status", any: ["healthy"] }] },
        loader: `singlet.load("${c.r.gse_id}")`,
      };
    });

  // Same-organism studies the tissue filter could not judge (no tissue group), and those whose GEO text names the tissue.
  const nUnmapped = await countUnmappedStudies(ctx.db, "tissue_groups", [organism]);
  const unmapped = unmappedNote(nUnmapped, "tissue_groups", tissue, [organismToCommon(organism)]);
  const unclassified: UnclassifiedStudy[] =
    includeUnclassified && nUnmapped
      ? await unclassifiedStudies(ctx.db, rules, { col: "tissue_groups", group: tissue, organisms: [organism], exclude: [gse, ...candidates.map((c) => c.gse_id)] })
      : [];
  const unclassifiedLines = (lines: string[]) => {
    if (unmapped) lines.push("", `${unmapped}${includeUnclassified ? "" : " Pass include_unclassified: true to list those whose GEO text names it."}`);
    if (!unclassified.length) return;
    lines.push(`Unclassified candidates (no tissue group in the catalog; their GEO text names ${tissue}; check tissue and disease with get_study before use):`);
    for (const u of unclassified) lines.push(`- ${u.gse_id} — ${u.title ?? "(untitled)"} · matched in ${u.matched_in}: "${u.evidence}"`);
  };
  const coverage = { unmapped_studies: nUnmapped, unmapped_note: unmapped, unclassified_candidates: unclassified };

  const caveats = [
    "Only studies that state healthy or control donors are listed; a study with no disease label may be all patients, so it is not offered as a control.",
    "The disease label is study-level: a study labelled healthy can still contain treated or diseased samples. Use each candidate's healthy_where (its samples stated healthy) with search_cells or as build_contrast's b; build_contrast ranks sample-level controls for cells, with donors and a verdict.",
    "Assay families marked \"10x (version unconfirmed)\" come from GEO text, not from the reads.",
    refBuild
      ? `Studies on a different reference build than ${refBuild} need gene ids re-matched before merging.`
      : "The query study has no reference build recorded, so builds could not be matched.",
    "Batch effects between studies are usually larger than the biology; treat these as candidates, not as drop-in controls.",
  ];

  if (!candidates.length) {
    const lines = [
      `No control candidates for ${gse}: no other ${organismToCommon(organism)} ${tissue} study with a built file${sameAssay ? " on the same assay" : ""} has at least ${minSamples} samples and states healthy or control donors.`,
    ];
    unclassifiedLines(lines);
    return toolResult(lines.join("\n"), { gse_id: gse, organism: organismToCommon(organism), tissue, candidates: [], ...coverage, caveats });
  }

  const lines = [
    `${candidates.length} candidate control stud${candidates.length === 1 ? "y" : "ies"} for ${gse} (${organismToCommon(organism)}, ${tissue}${sameAssay ? `, assay ${assays.join("/")}` : ""}).`,
    "",
  ];
  for (const c of candidates) {
    lines.push(`- ${c.gse_id} — ${c.title ?? "(untitled)"}`);
    lines.push(`  why: ${c.why}`);
    lines.push(`  load: ${c.loader} · ${fmtBytes(c.bytes)} · ${c.study_url}`);
  }
  unclassifiedLines(lines);
  lines.push("");
  lines.push("Caveats:");
  for (const c of caveats) lines.push(`- ${c}`);

  return toolResult(lines.join("\n"), {
    gse_id: gse,
    organism: organismToCommon(organism),
    tissue,
    assays,
    reference_build: refBuild,
    min_samples: minSamples,
    same_assay: sameAssay,
    candidates,
    ...coverage,
    caveats,
  });
}

// ── 6. compare_studies ──────────────────────────────────────────────────────

async function sampleQcFromD1(db: D1Database, gse: string): Promise<SampleQc[]> {
  await ensureSampleQcTable(db).catch(() => undefined);
  const rows = await db
    .prepare(`SELECT ${[...SAMPLE_QC_COLUMNS, ...CAMPAIGN_QC_COLUMNS].join(", ")}, matrix_bytes, usable FROM sample_qc WHERE gse_id = ? AND ${sampleServedSql("sample_qc.gsm_id")} ORDER BY gsm_id`)
    .bind(gse)
    .all<SampleQc>()
    .catch(() => null);
  return (rows?.results ?? []).map(normalizeQc);
}

interface ComparisonRow {
  gse_id: string;
  title: string | null;
  organism: string;
  tissue_groups: string[];
  disease_groups: string[];
  assay_families: string[];
  conditions: string | null;
  n_samples_in_file: number | null;
  n_samples_catalog: number;
  n_samples_geo: number;
  cells_file_qc: number | null;
  reference_build: string | null;
  singlet_version: string | null;
  year: number | null;
  pubmed_ids: string[];
  bytes: number | null;
  median_umi: number | null;
  median_genes: number | null;
  median_uniquely_mapped_pct: number | null;
  qc_source: "file" | "none";
  study_url: string;
}

function comparisonRow(d: StudyDetail, qc: SampleQc[]): ComparisonRow {
  return {
    gse_id: d.series.id,
    title: d.series.title,
    organism: d.series.organism_label,
    tissue_groups: d.meta?.tissue_groups ?? [],
    disease_groups: d.meta?.disease_groups ?? [],
    assay_families: d.meta?.assay_families ?? [],
    conditions: d.conditions_label || null,
    n_samples_in_file: d.series.bundle_n_samples,
    n_samples_catalog: d.series.n_gsm_done,
    n_samples_geo: d.series.n_gsm_total,
    cells_file_qc: qc.length ? qc.reduce((n, s) => n + (s.n_cells_called ?? 0), 0) : null,
    reference_build: d.series.reference_build ?? uniq(qc.map((s) => s.reference_build))[0] ?? null,
    singlet_version: d.series.singlet_version,
    year: d.meta?.year ?? null,
    pubmed_ids: d.series.pubmed_ids,
    bytes: d.series.bundle_bytes,
    median_umi: median(qc.map((s) => s.median_umi ?? NaN)),
    median_genes: median(qc.map((s) => s.median_genes ?? NaN)),
    median_uniquely_mapped_pct: median(qc.map((s) => pct(s.uniquely_mapped_pct) ?? NaN)),
    qc_source: qc.length ? "file" : "none",
    study_url: `${SITE}/study/${d.series.id}`,
  };
}

const COMPARE_FIELDS = [
  "organism",
  "tissue_groups",
  "disease_groups",
  "assay_families",
  "reference_build",
  "singlet_version",
  "year",
] as const;

export async function compareStudies(ctx: SampleQcArgs, args: Record<string, unknown>): Promise<ToolResult> {
  const ids = Array.isArray(args.gse_ids)
    ? [...new Set((args.gse_ids as unknown[]).map((v) => String(v).trim().toUpperCase()))].filter((v) => GSE_RE.test(v))
    : [];
  if (ids.length < 2 || ids.length > 8) return toolError("`gse_ids` must be 2 to 8 GEO series accessions, e.g. [\"GSE296768\", \"GSE200901\"].");

  const studies: ComparisonRow[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const d = await loadStudy(ctx.db, id);
    if (!d) {
      missing.push(id);
      continue;
    }
    // Prefer the memoised QC; otherwise read the file's summaries once (and cache them).
    let qc = await sampleQcFromD1(ctx.db, id);
    if (!qc.length) {
      try {
        qc = (await loadSampleQc(ctx.db, id, { waitUntil: ctx.waitUntil })).samples;
      } catch {
        qc = [];
      }
    }
    studies.push(comparisonRow(d, qc));
  }
  if (studies.length < 2)
    return toolError(`Only ${studies.length} of those accessions are in the atlas${missing.length ? ` (missing: ${missing.join(", ")})` : ""}, so there is nothing to compare.`);

  const differences: { field: string; values: Record<string, unknown> }[] = [];
  for (const field of COMPARE_FIELDS) {
    const values = studies.map((s) => JSON.stringify((s as unknown as Record<string, unknown>)[field] ?? null));
    if (new Set(values).size > 1)
      differences.push({
        field,
        values: Object.fromEntries(studies.map((s) => [s.gse_id, (s as unknown as Record<string, unknown>)[field] ?? null])),
      });
  }

  const lines: string[] = [];
  lines.push(`Comparing ${studies.length} studies.`);
  for (const s of studies) {
    lines.push("");
    lines.push(`${s.gse_id} — ${s.title ?? "(untitled)"}`);
    lines.push(`  ${[s.organism, s.tissue_groups.join("/"), s.disease_groups.join("/"), s.assay_families.join("/"), s.year].filter(Boolean).join(" · ")}`);
    lines.push(`  samples: ${fmt(s.n_samples_in_file)} in the file · ${fmt(s.n_samples_catalog)} processed · ${fmt(s.n_samples_geo)} on GEO`);
    lines.push(`  cells: ${s.cells_file_qc != null ? fmt(s.cells_file_qc) + " called in the file" : "file QC not recorded"}`);
    lines.push(`  QC medians: ${fmt(s.median_umi)} UMI · ${fmt(s.median_genes)} genes · ${s.median_uniquely_mapped_pct ?? "—"}% uniquely mapped`);
    lines.push(`  reference: ${s.reference_build ?? "not recorded"} · pipeline ${s.singlet_version ?? "not recorded"} · file ${fmtBytes(s.bytes)}`);
    if (s.conditions) lines.push(`  conditions: ${s.conditions}`);
    if (s.pubmed_ids.length) lines.push(`  PubMed: ${s.pubmed_ids.join(", ")}`);
  }
  if (differences.length) {
    lines.push("");
    lines.push("They disagree on:");
    for (const d of differences)
      lines.push(`- ${d.field}: ${Object.entries(d.values).map(([k, v]) => `${k} = ${Array.isArray(v) ? v.join("/") || "none" : v ?? "not recorded"}`).join(" · ")}`);
  } else {
    lines.push("");
    lines.push("No differences on organism, tissue, disease, assay, reference build, pipeline version or year.");
  }
  lines.push("");
  lines.push("Cells are cells called in the file: the sum of each sample's summary.json inside the study file.");

  return toolResult(lines.join("\n"), {
    studies,
    differences,
    missing,
    note: "Cells are cells called in the file: the sum of each sample's summary.json inside the study file.",
  });
}

// ── 7. assess_study ─────────────────────────────────────────────────────────

const PURPOSE_CHECKS: { keys: string[]; id: string; label: string }[] = [
  { keys: ["velocity", "spliced", "unspliced"], id: "velocity", label: "RNA velocity" },
  { keys: ["aging", "ageing", " age", "age-"], id: "aging", label: "age as a variable" },
  { keys: ["control", "healthy", "baseline"], id: "control", label: "healthy controls" },
  { keys: ["sex", "male", "female"], id: "sex", label: "sex as a variable" },
  { keys: ["cell type", "celltype", "annotation", "atlas"], id: "cell_type", label: "cell-type labels" },
  { keys: ["disease", "patient", "tumor", "tumour"], id: "disease", label: "disease samples" },
  { keys: ["batch", "integration", "merge"], id: "batch", label: "cross-sample integration" },
];

export async function assessStudy(ctx: SampleQcArgs, args: Record<string, unknown>): Promise<ToolResult> {
  const gse = gseArg(args);
  if (!gse) return toolError("`gse_id` must be a GEO series accession like GSE200901.");
  const purpose = typeof args.purpose === "string" ? args.purpose.trim() : "";

  const d = await loadStudy(ctx.db, gse);
  if (!d) return toolError(`${gse} is not in the atlas. Try search_datasets.`);

  let qc: SampleQc[] = await sampleQcFromD1(ctx.db, gse);
  let index: Awaited<ReturnType<typeof bundleIndexResponse>> | null = null;
  const s1 = d.series.s1;
  try {
    // A study stored in the per-sample layout is described from the catalog, the others from the legacy bundle's central directory.
    const s1State = s1 ? await getS1State(ctx.db, gse) : null;
    index = s1State
      ? await s1BundleIndexResponse(ctx.db, gse, s1State)
      : await bundleIndexResponse(ctx.db, gse, await getBundleIndex(ctx.db, gse, { waitUntil: ctx.waitUntil }), ctx.waitUntil);
    if (!qc.length) qc = (await loadSampleQc(ctx.db, gse, { waitUntil: ctx.waitUntil })).samples;
  } catch {
    index = null;
  }

  // Metadata coverage across samples.
  const keys = new Map<string, number>();
  for (const s of d.samples) for (const k of Object.keys(s.characteristics ?? {})) keys.set(k, (keys.get(k) ?? 0) + 1);
  const has = (re: RegExp) => [...keys.keys()].some((k) => re.test(k));
  const hasSexColumn = d.samples.some((s) => !!s.sex) || has(/sex|gender/i);
  const hasAge = has(/\bage\b|age_|aging|months?|weeks?|old/i);
  const hasDonor = d.samples.some((s) => !!s.donor_id) || has(/donor|subject|patient|individual/i);
  const hasCellType = d.samples.some((s) => !!s.cell_type) || has(/cell.?type/i);

  const missing_metadata: string[] = [];
  if (!hasAge) missing_metadata.push("no age recorded on the samples");
  if (!hasSexColumn) missing_metadata.push("no sex recorded on the samples");
  if (!hasDonor) missing_metadata.push("no donor / subject id, so repeated measures cannot be identified");
  if (!hasCellType) missing_metadata.push("no author cell-type labels (the file ships counts, not annotations)");
  if (!d.series.pubmed_ids.length) missing_metadata.push("no linked PubMed id");
  if (!d.conditions.length) missing_metadata.push("no experimental conditions could be parsed from GEO characteristics");

  const cellsFile = qc.length ? qc.reduce((n, s) => n + (s.n_cells_called ?? 0), 0) : null;
  const lowCells = qc.filter((s) => s.n_cells_called != null && s.n_cells_called < LOW_CELLS).map((s) => s.gsm_id);
  const lowMapping = qc
    .filter((s) => {
      const m = pct(s.uniquely_mapped_pct) ?? pct(s.mapping_rate);
      return m != null && m < LOW_MAPPING_PCT;
    })
    .map((s) => s.gsm_id);

  const reads = qc.map((s) => s.n_input_reads).filter((n): n is number => n != null);
  const readCap =
    reads.length > 1 && new Set(reads).size === 1
      ? `Every sample has exactly ${fmt(reads[0])} input reads — the pipeline caps reads per sample, so absolute read counts are not comparable to the raw FASTQs.`
      : reads.length
        ? `Input reads range from ${fmt(Math.min(...reads))} to ${fmt(Math.max(...reads))} per sample.`
        : "Input read counts are not recorded for this study.";

  const paths = index ? [...index.study_files.map((f) => f.path), ...index.samples.flatMap((s) => s.files.map((f) => f.path))] : [];
  const hasSpliced = paths.some((p) => /spliced|velocy|intron_counts/i.test(p));
  const healthySamples = d.samples.filter((s) => /healthy|control|normal|wild.?type|wt\b/i.test(JSON.stringify(s.characteristics ?? {}) + " " + (s.disease ?? ""))).length;

  const fit: { check: string; ok: boolean; detail: string }[] = [];
  if (purpose) {
    const p = purpose.toLowerCase();
    for (const c of PURPOSE_CHECKS) {
      if (!c.keys.some((k) => p.includes(k))) continue;
      switch (c.id) {
        case "velocity":
          fit.push({
            check: "spliced / unspliced layers",
            // The split has not been benchmarked for velocity, so it is not offered as fit for it.
            ok: false,
            detail: hasSpliced
              ? `The file has spliced and unspliced counts (${paths.filter((x) => /spliced|intron_counts|velocy/i.test(x)).slice(0, 3).join(", ")}), but the split has not been benchmarked for RNA velocity yet (https://singlet.bio/benchmarking).`
              : "The file ships exon counts only — RNA velocity would need reprocessing from the reads.",
          });
          break;
        case "aging":
          fit.push({ check: "age recorded", ok: hasAge, detail: hasAge ? `Age-like characteristics: ${[...keys.keys()].filter((k) => /age|month|week|old/i.test(k)).join(", ")}.` : "No age-like characteristic on any sample." });
          break;
        case "control":
          fit.push({ check: "healthy samples", ok: healthySamples > 0, detail: `${healthySamples} of ${d.samples.length} samples mention healthy / control / wild-type wording.` });
          break;
        case "sex":
          fit.push({ check: "sex recorded", ok: hasSexColumn, detail: hasSexColumn ? "Sex is recorded on the samples." : "Sex is not recorded on the samples." });
          break;
        case "cell_type":
          fit.push({ check: "cell-type labels", ok: hasCellType, detail: hasCellType ? "Author cell-type labels are recorded in the catalog." : "No author annotations — you would cluster and annotate yourself." });
          break;
        case "disease":
          fit.push({ check: "disease groups", ok: (d.meta?.disease_groups ?? []).length > 0, detail: (d.meta?.disease_groups ?? []).join(", ") || "No disease group recorded." });
          break;
        case "batch":
          fit.push({
            check: "one reference build",
            ok: uniq(qc.map((s) => s.reference_build)).length <= 1,
            detail: `Reference build(s) in the file: ${uniq(qc.map((s) => s.reference_build)).join(", ") || d.series.reference_build || "not recorded"}.`,
          });
          break;
      }
    }
    if (!fit.length) fit.push({ check: "purpose", ok: true, detail: `No specific check is defined for "${purpose}"; the report above is the general one.` });
  }

  const conditionLines = d.conditions.slice(0, 8).map((c) => {
    const rec = c as unknown as Record<string, unknown>;
    const key = String(rec.key ?? rec.label ?? "condition");
    const values = Array.isArray(rec.values) ? (rec.values as unknown[]) : [];
    return `${key}: ${values
      .map((v) => {
        const vv = v as Record<string, unknown>;
        return `${vv.value ?? vv.label ?? String(v)}${vv.n_samples != null ? ` (${vv.n_samples})` : ""}`;
      })
      .join(", ")}`;
  });

  const unusable = qc.filter((s) => s.usable === 0).map((s) => s.gsm_id);
  const usableCount = d.series.usable_samples ?? (qc.some((s) => s.usable != null) ? qc.filter((s) => s.usable === 1).length : null);
  const integrity: string[] = [];
  const hasFile = !!d.series.bundle_url || !!s1;
  if (hasFile && usableCount === 0)
    integrity.push("HOLLOW FILE: this file currently contains no usable count data (every sample has an empty matrix or 0 called cells). Do not use it.");
  else if (unusable.length)
    integrity.push(`${unusable.length} of ${qc.length} samples have no count data (empty matrix or 0 called cells) and load as empty: ${unusable.join(", ")}.`);
  if (d.series.reference_mismatch_note) integrity.push(`REFERENCE MISMATCH: ${d.series.reference_mismatch_note}`);

  const structured = {
    gse_id: gse,
    title: d.series.title,
    purpose: purpose || null,
    usable_samples: usableCount,
    unusable_samples: unusable,
    reference_mismatch: d.series.reference_mismatch,
    integrity_flags: integrity,
    file: {
      available: hasFile,
      url: d.series.bundle_url ?? s1?.manifest_url ?? null,
      format: s1 ? "singlet-s1" : "singlet-v1",
      bytes: d.series.bundle_url ? d.series.bundle_bytes : (s1?.bytes ?? d.series.bundle_bytes),
      n_samples_in_file: index?.n_samples ?? d.series.bundle_n_samples,
      reference_build: index?.reference_build ?? d.series.reference_build,
      singlet_version: index?.singlet_version ?? d.series.singlet_version,
      per_sample_files: index?.samples[0]?.files.map((f) => f.path.split("/").pop()) ?? [],
      study_files: index?.study_files.map((f) => f.path) ?? [],
    },
    samples: {
      in_file: index?.n_samples ?? d.series.bundle_n_samples,
      processed: d.series.n_gsm_done,
      on_geo: d.series.n_gsm_total,
      failed: d.series.n_gsm_failed,
    },
    conditions: d.conditions,
    conditions_label: d.conditions_label,
    qc: {
      source: qc.length ? "file" : "none",
      n_samples: qc.length,
      total_cells_called: cellsFile,
      median_umi: median(qc.map((s) => s.median_umi ?? NaN)),
      median_genes: median(qc.map((s) => s.median_genes ?? NaN)),
      median_uniquely_mapped_pct: median(qc.map((s) => pct(s.uniquely_mapped_pct) ?? NaN)),
      low_cell_samples: lowCells,
      low_mapping_samples: lowMapping,
      read_cap_note: readCap,
    },
    missing_metadata,
    fit,
    completeness: d.completeness,
    annotation: d.annotation ? { labels: d.annotation.labels, sample_facts: d.annotation.sample_facts, note: d.annotation.note } : null,
    year: d.meta?.year ?? null,
    pubmed_ids: d.series.pubmed_ids,
    study_url: `${SITE}/study/${gse}`,
    ...LOADERS(gse),
  };

  const lines: string[] = [];
  lines.push(`${gse} — ${d.series.title ?? "(untitled)"}`);
  for (const f of integrity) lines.push(`⚠ ${f}`);
  lines.push(
    `${[d.series.organism_label, d.meta?.tissue_groups.join("/"), d.meta?.disease_groups.join("/"), d.meta?.assay_families.join("/"), d.meta?.year].filter(Boolean).join(" · ")}`
  );
  lines.push(
    `File: ${hasFile ? `${fmtBytes(structured.file.bytes)}, ${fmt(structured.file.n_samples_in_file)} samples${structured.file.reference_build ? `, reference ${structured.file.reference_build}` : ""}` : "file pending (samples processed, file not yet published)"}.`
  );
  if (structured.file.per_sample_files.length) lines.push(`Per sample: ${structured.file.per_sample_files.join(", ")}.`);
  lines.push(`Samples: ${fmt(d.series.n_gsm_done)} processed of ${fmt(d.series.n_gsm_total)} on GEO${d.series.n_gsm_failed ? `, ${fmt(d.series.n_gsm_failed)} failed` : ""}.`);
  for (const n of d.completeness.notes) lines.push(`Completeness: ${n}`);
  if (d.annotation?.note) lines.push(`Annotations: ${d.annotation.note}`);
  if (conditionLines.length) {
    lines.push("Conditions:");
    for (const c of conditionLines) lines.push(`- ${c}`);
  }
  lines.push(
    `QC: ${cellsFile != null ? `${fmt(cellsFile)} cells called across ${qc.length} samples` : "per-sample QC not recorded"} · median ${fmt(structured.qc.median_umi)} UMI, ${fmt(structured.qc.median_genes)} genes · ${structured.qc.median_uniquely_mapped_pct ?? "—"}% uniquely mapped.`
  );
  if (lowCells.length) lines.push(`Low-cell samples (< ${LOW_CELLS}): ${lowCells.join(", ")}.`);
  if (lowMapping.length) lines.push(`Low-mapping samples (< ${LOW_MAPPING_PCT}%): ${lowMapping.join(", ")}.`);
  lines.push(readCap);
  if (missing_metadata.length) {
    lines.push("Missing metadata:");
    for (const m of missing_metadata) lines.push(`- ${m}`);
  }
  if (fit.length) {
    lines.push(`Fit for "${purpose}":`);
    for (const f of fit) lines.push(`- ${f.ok ? "yes" : "no"} — ${f.check}: ${f.detail}`);
  }

  return toolResult(lines.join("\n"), structured);
}
