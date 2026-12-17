/**
 * https://singlet.bio/mcp — Model Context Protocol server (Streamable HTTP).
 *
 * Stateless JSON-RPC 2.0 over POST. No sessions, no server-initiated streams
 * (GET answers 405), every response is plain `application/json`.
 *
 *   initialize                → capabilities + serverInfo + instructions
 *   notifications/initialized → 202
 *   ping                      → {}
 *   tools/list                → the twenty-two tools below (find_cells, slice_cells, resolve_features, search_cells, get_cells_page, export_cells and list_cell_fields are s1-only)
 *   tools/call                → needs a free account: an OAuth access token
 *                               (Authorization: Bearer sat_…, from signing in
 *                               when the client connects; _shared/mcp-oauth) or
 *                               a personal API key (Bearer sk_live_… or
 *                               X-API-Key; /account). Each call is counted per
 *                               account and month, limited to MCP_RATE_PER_MIN
 *                               calls a minute. A search that needs the AI
 *                               reading of the question also spends the owner's
 *                               monthly token allowance (_shared/spend);
 *                               readings the vocabulary can make, and cached
 *                               ones, cost none.
 *
 * With no credential, initialize, tools/call and resources/read answer HTTP 401
 * with `WWW-Authenticate: Bearer resource_metadata=…` — the signal Claude's
 * connectors (and other MCP clients) need to start sign-in; a 200 carrying a
 * tool error never starts it. ping, tools/list, prompts and resources/list stay
 * open. A credential that is wrong, revoked or expired is a 401 for any method.
 *   prompts/list, prompts/get → three guided workflows
 *   resources/list, /read     → singlet://stats, singlet://vocab
 *
 * Protocol versions 2025-11-25, 2025-06-18 and 2025-03-26 (JSON-RPC batches
 * accepted for the latter). A missing MCP-Protocol-Version header means
 * 2025-03-26. initialize negotiates the version in its body, so its header is
 * never a reason to refuse it (Claude's connector check sends its own latest).
 */
import { ensureCatalogColumns } from "./_shared/catalog-refresh";
import { CORS_HEADERS } from "./_shared/cors";
import type { AppEnv } from "./_shared/env";
import { anonSubjectFromIp, checkCredential, clientIp, credentialIdentity, keyMessage, type CredentialCheck, type Identity } from "./_shared/identity";
import { issuerFor, wwwAuthenticate } from "./_shared/mcp-oauth";
import { nlSearch, type NlSearchBody } from "./_shared/nl-search-core";
import { allowanceFor, recordToolCall, withinRate } from "./_shared/spend";
import { logMcpCall } from "./_shared/mcp-calls";
import { requestId } from "./_shared/errors";
import { loadStudy, bundleUrl, GSE_RE, type StudyDetail } from "./_shared/study-core";
import { legacyUrl } from "./_shared/file-facts";
import { computeStats } from "./_shared/stats-core";
import { withdrawalToolArgs, studyServedSql } from "./_shared/withdrawals";
import { relatedStudies } from "./_shared/related-core";
import { computeFacets, type FacetsResponse } from "./_shared/facets-core";
import { metaCached } from "./_shared/cache";
import { computeLayerStats, LAYER_STATS_KEY, LAYER_STATS_MAX_AGE_MS } from "./_shared/layers-core";
import { TISSUE_GROUPS, DISEASE_GROUPS, ASSAY_FAMILIES, loadRules } from "./_shared/vocab";
import { countUnmappedStudies, unclassifiedStudies, unmappedNote, type UnclassifiedStudy } from "./_shared/coverage-gaps";
import { MANIFEST_FORMATS } from "./_shared/manifest-core";
import { emptyFilters, type StudyRow, type SampleRow, type SearchFilters } from "./_shared/search-core";
import { getCohort, saveCohort, ProductError, type ProductCtx } from "./_shared/product";
import { dietEnabled, diet, withDataText } from "./_shared/mcp-core";
import { s1ToolsVisible } from "./_shared/s1-gate";
import { findCells, resolveFeatures, sliceCells, s1DownloadUrl } from "./_shared/mcp-s1";
import { DESIGN_TOOLS, designText, designToolsVisible, findContrasts, getContrast, getDesign, getSampleStatus, studyDesignSummary } from "./_shared/mcp-design";
import { buildContrastTool, CELL_TOOLS, cellFieldsTool, cellsPageTool, exportCellsTool, searchCellsTool } from "./_shared/cells/mcp";
import { combineRev, fileRev, knownRev, unchangedBody } from "./_shared/rev";
import { getS1State, isLegacyAlive } from "./_shared/s1-catalog";
import { configureS1, s1ManifestUrl } from "./_shared/s1-urls";
import { MODALITIES_PROP } from "./_shared/s1-load-modalities";
import {
  ACCOUNT_URL,
  LOADERS,
  SITE,
  assessStudy,
  compareStudies,
  exportManifest,
  findMatchedControls,
  fmt,
  fmtBytes,
  getModalities,
  getPartialDownload,
  getSampleQc,
  listBundleFiles,
  toolError,
  toolResult,
  type ToolResult,
} from "./_shared/mcp-tools";

type Env = AppEnv;

// 1.1.0: results carry their data in structuredContent and a short text (verbose=true restores the full text); studies migrated to s1 are
// answered from the catalog; find_cells, slice_cells and resolve_features; rev / known_rev.
// 1.2.0: get_study pages its samples and returns labels, authors, completeness, Croissant and related studies; search_datasets `facets`;
// get_atlas_stats `layers`. serverInfo carries description, websiteUrl and icons (MCP 2025-11-25; older clients ignore them).
export const SERVER_INFO = {
  name: "singlet-bio",
  title: "singlet.bio atlas",
  version: "1.2.0",
  description: "Public single-cell RNA-seq studies from GEO, reprocessed from raw reads: search, metadata, QC and download links.",
  websiteUrl: "https://singlet.bio",
  icons: [
    { src: "https://singlet.bio/icon-192.png", mimeType: "image/png", sizes: ["192x192"] },
    { src: "https://singlet.bio/icon-512.png", mimeType: "image/png", sizes: ["512x512"] },
    { src: "https://singlet.bio/favicon.svg", mimeType: "image/svg+xml", sizes: ["any"] },
  ],
};
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
const LATEST_PROTOCOL = PROTOCOL_VERSIONS[0];
const MAX_SAMPLES_IN_STUDY = 60;

const INSTRUCTIONS_BASE = `singlet.bio is an open atlas of public single-cell RNA-seq studies from GEO, reprocessed from raw reads with one pipeline. Studies are processed continuously and more are added every day. A study whose deposited reads cannot be processed is left out, and get_study reports completeness for each study. Data is CC0. Each sample has count matrices, a per-cell table, per-sample QC and provenance. A user loads a study with singlet.load("GSE…") in Python (AnnData) or singlet::load("GSE…") in R (SingleCellExperiment, or Seurat with as = "seurat"), or gets its cells as 10x-style matrix files from export_cells, and converts to any other format from there.

Recommended order: search_datasets → assess_study or get_study → get_sample_qc → get_modalities (what is in the file beyond gene counts) → get_download_url (whole study) or get_partial_download (one sample's matrix, by HTTP range) → export_manifest for a cohort. compare_studies and find_matched_controls help pick controls.

What each sample carries: gene counts (spliced and unspliced), splice junctions and exon inclusion computed from them, cell calls and per-cell QC, and per-cell labels — Cell Ontology cell type (levels below lineage are previews), chromosomal sex and genetic ancestry (HANCESTRO; human donors with enough covered sites). Some samples carry further layers; get_modalities lists what each holds. The labels are public cell metadata: search_datasets and export_manifest filter studies by cell_type_label, sex_genetic and ancestry_genetic. Sample facts follow public conventions and come only from each sample's own GEO fields: tissue_type (CELLxGENE: tissue, organoid, primary cell culture, cell line), cell_line (Cellosaurus), tumor_sample_type (GDC: tumor, primary tumor, metastatic, recurrent tumor, adjacent normal), disease (MONDO, or PATO:0000461 normal for an explicitly healthy donor) and donor_status; search_datasets, export_manifest and search_cells filter on them. Call get_modalities before telling a user a modality is available.

Every number and every "why" string is computed, not generated — quote them, don't paraphrase. Catalog cell counts can differ from the file's own QC; the file is the truth. {{access}}`;

/** The access paragraph of the instructions: /mcp needs an account; /mcp/public needs none and serves the read-only tools. */
const ACCESS_ACCOUNT = `Every tool call needs a free singlet.bio account: sign in when your client asks, or send a personal API key from ${ACCOUNT_URL}; calls are counted per account and tool. Downloads themselves (the data.singlet.bio links) never need one. search_datasets reads questions with the built-in vocabulary (no model, no allowance); interpret:"ai" asks the server's model, up to 200 readings a day.`;
const ACCESS_PUBLIC = `No account is needed here. Calls are counted per tool and salted network-address hash, and limited per address. Downloads themselves (the data.singlet.bio links) never need an account. search_datasets reads questions with the built-in vocabulary only (no model; interpret:"ai" is read the same way here): you are the language model, so put what you understood into its structured filters.`;
const PUBLIC_HEAD = `Public endpoint: read-only tools, rate-limited per network address; sign in at ${SITE}/mcp to save cohorts and for the server's model readings.`;


/** Added to the instructions only once some study is served from s1 (see _shared/s1-gate). */
const S1_INSTRUCTIONS = `For a study stored per sample, get_download_url returns the link to its file list (JSON) and the loaders that read the data, list_bundle_files and get_partial_download give byte ranges inside each sample's file, find_cells searches cells by their per-cell statistics and labels, slice_cells gives the byte ranges of just those cells' matrix chunks, and resolve_features turns row numbers into feature names. Across the whole atlas, search_cells counts and locates cells by any metadata and get_cells_page returns them page by page; list_cell_fields is the vocabulary. You are the language model: write search_cells' \`where\` yourself (ontology ids, labels or synonyms); a plain-English \`question\` is read with the built-in vocabulary only. To hand a user the cells themselves, call export_cells with the same filter: it returns a plain download link (no account needed) to a zip of decoded gene counts in the 10x layout with per-cell labels, and with a few \`genes\` also their mean and fraction expressing per cell type, so no code has to run. To turn cells into an AnnData in Python, use the singlet package (1.4.11 or later): \`pip install -U singlet\`, then \`from singlet import atlas; adata = atlas.gather(page["cells"])\` turns a get_cells_page page (or [(GSM, [columns])] from find_cells) into an AnnData of counts.`;
const REV_INSTRUCTIONS = `Answers about a study carry a \`rev\`; send it back as \`known_rev\` to get {unchanged: true} instead of the same answer again.`;
const DIET_INSTRUCTIONS = `Results hold their data in structuredContent with a short text; pass verbose=true for the full text too.`;

export function instructions(s1: boolean, diet: boolean, pub = false): string {
  const extra = [s1 ? S1_INSTRUCTIONS : null, REV_INSTRUCTIONS, diet ? DIET_INSTRUCTIONS : null].filter(Boolean).join(" ");
  const base = INSTRUCTIONS_BASE.replace("{{access}}", pub ? ACCESS_PUBLIC : ACCESS_ACCOUNT);
  return (pub ? `${PUBLIC_HEAD}\n\n` : "") + base.replace("\n\nWhat each sample carries:", `\n\n${extra}\n\nWhat each sample carries:`);
}

// ── JSON-RPC plumbing ───────────────────────────────────────────────────────

type JsonRpcId = string | number | null;
interface JsonRpcRequest {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
}

const rpcResult = (id: JsonRpcId, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: JsonRpcId, code: number, message: string, data?: unknown) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message, ...(data !== undefined ? { data } : {}) },
});

const JSON_HEADERS = { ...CORS_HEADERS, "Cache-Control": "no-store" };
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });

// ── Tool catalogue ──────────────────────────────────────────────────────────


const TOOLS = [
  {
    name: "search_datasets",
    title: "Search single-cell studies",
    description:
      "Find public scRNA-seq studies (or individual samples) in the singlet.bio atlas from a plain-English question, e.g. \"microglia in the aging mouse brain\" or \"human PBMC covid-19 10x\". GEO accessions (GSE…, GSM…) are looked up directly. The question is turned into structured filters (organism, tissue, disease, assay, cell type) which are ANDed and never relaxed silently; when nothing matches, `suggestions` says what dropping one filter would return. Each result carries a deterministic `why` explaining the match, the download URL and one-line Python/R loaders. Needs a free singlet.bio account (sign in when connecting, or an API key from https://singlet.bio/account). By default the server reads `query` with its built-in vocabulary only and runs no model: you are the language model, so put what you understood into the structured filters (organism, tissue, disease, assay, cell_type_label, sex_genetic, ancestry_genetic) and check `Read as` / `Not recognised` in the answer. `interpret: \"ai\"` asks the server's model instead (uses your monthly AI token allowance, shown in `_meta.quota`).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Plain English, keywords, or a GEO accession.", minLength: 1, maxLength: 500 },
        interpret: { type: "string", enum: ["vocabulary", "ai"], default: "vocabulary", description: "vocabulary (default): deterministic reading, no model, no AI allowance; ai: the server's model reads what the vocabulary cannot." },
        level: { type: "string", enum: ["study", "sample"], default: "study", description: "Return studies (GSE, default) or individual samples (GSM)." },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
        page: { type: "integer", minimum: 1, default: 1 },
        organism: { type: "array", items: { type: "string" }, description: "Extra organism filters (common or scientific names), ANDed with the interpretation." },
        tissue: { type: "array", items: { type: "string", enum: TISSUE_GROUPS as unknown as string[] }, description: "Extra canonical tissue groups." },
        disease: { type: "array", items: { type: "string", enum: DISEASE_GROUPS as unknown as string[] }, description: "Extra canonical disease groups." },
        assay: { type: "array", items: { type: "string", enum: ASSAY_FAMILIES as unknown as string[] }, description: "Extra canonical assay families." },
        min_cells: { type: "integer", minimum: 0, description: "Only studies/samples with at least this many cells." },
        sex_genetic: { type: "array", items: { type: "string", enum: ["female", "male"] }, description: "Chromosomal sex called from the cells (XIST vs chrY; 98.1% sample agreement with GEO)." },
        ancestry_genetic: { type: "array", items: { type: "string" }, description: "Genetic ancestry called from the cells (HANCESTRO id or label: European, African, East Asian, South Asian, Hispanic or Latin American, admixed ancestry). Human donors only." },
        cell_type_label: { type: "array", items: { type: "string" }, description: "Cell types called in the cells (Cell Ontology id or label, e.g. CL:0000084 or \"T cell\"; includes subtypes). Unlike the GEO-text cell type, this comes from the expression." },
        tissue_type: { type: "array", items: { type: "string", enum: ["tissue", "organoid", "primary cell culture", "cell line"] }, description: "CELLxGENE tissue_type from the sample's own GEO fields: tissue (xenografts included), organoid, primary cell culture or cell line (stem-cell-derived cultures included)." },
        tumor_sample_type: { type: "array", items: { type: "string", enum: ["tumor", "primary tumor", "metastatic", "recurrent tumor", "adjacent normal"] }, description: "Tumour or adjacent normal tissue (GDC sample_type vocabulary), when the sample's GEO fields say so." },
        sample_source: { type: "array", items: { type: "string", enum: ["tissue", "primary cell culture", "organoid", "cell line", "stem cell line", "xenograft"] }, description: "What the sample is, one field for tissue_type and the older sample kind: tissue, primary cell culture, organoid, cell line, stem cell line or xenograft." },
        suspension_type: { type: "array", items: { type: "string", enum: ["cell", "nucleus", "na"] }, description: "Whole cells or isolated nuclei (na for spatial spots), from the reads' intron share." },
        cell_line: { type: "array", items: { type: "string" }, description: "Cellosaurus cell line: accession (CVCL_0063) or name/synonym (\"HEK293T\")." },
        include_unbuilt: { type: "boolean", default: false, description: "Also return studies whose files are not published yet." },
        include_low_qc: { type: "boolean", default: false, description: "Also count and return samples singlet's QC flagged (few genes detected or few reads mapped). Left out by default; proceed with caution if you include them." },
        facets: { type: "boolean", default: false, description: "Also return `facets`: for the same filters, how many studies (level study) or samples (level sample) have each organism, tissue, disease, assay, cell type, label and sample type, as the search page's filter counts. Up to 25 values a field." },
        include_unclassified: { type: "boolean", default: false, description: "With a tissue filter: also list (separately, flagged \"unclassified\") served studies the catalog has no tissue group for whose GEO title, sample source text or abstract names that tissue. Every answer with a tissue or disease filter already says how many studies have no group and could not match it." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { title: "Search single-cell studies", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_study",
    title: "Get one study",
    description:
      "Everything singlet.bio knows about one GEO series, as its study page shows it: title, abstract, authors, publications, organism, tissue/disease/assay groups, experimental conditions parsed from sample characteristics, cell type, sex and ancestry labels called from the cells, completeness, per-sample metadata with structured facts (60 samples a page), processing status, download URL, Croissant metadata and Python/R loaders. Related studies on request.",
    inputSchema: {
      type: "object",
      properties: {
        gse_id: { type: "string", pattern: "^GSE\\d+$", description: "GEO series accession, e.g. GSE178957." },
        sample_offset: { type: "integer", minimum: 0, default: 0, description: "First sample to list (samples are in accession order, 60 a page); `next_sample_offset` gives the next page." },
        gsm_ids: { type: "array", items: { type: "string", pattern: "^GSM\\d+$" }, maxItems: 200, description: "List only these samples of the study (for one sample's metadata)." },
        include_related: { type: "boolean", default: false, description: "Also return up to 8 related downloadable studies (same publication, or same organism, tissue and disease), as the study page lists them." },
      },
      required: ["gse_id"],
      additionalProperties: false,
    },
    annotations: { title: "Get one study", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_download_url",
    title: "Get the download URL",
    description:
      "A study's public download link (CC0, no account needed), its total size, and the one-line Python/R loaders, which are the way to get the data (AnnData in Python; SingleCellExperiment or Seurat in R). For a study stored per sample the link is a JSON list of its files, not the data itself. `available` is false when the study has no published files.",
    inputSchema: {
      type: "object",
      properties: { gse_id: { type: "string", pattern: "^GSE\\d+$", description: "GEO series accession." } },
      required: ["gse_id"],
      additionalProperties: false,
    },
    annotations: { title: "Get the download URL", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_atlas_stats",
    title: "Atlas size",
    description: "Live atlas size. Headline: studies with a published file, usable samples in those files and cells called in them (studies_with_files, samples_in_files, cells_in_files — the numbers singlet.bio shows). Also catalog metadata, labelled as such: studies tracked, samples processed, cells recorded, species, mean mapping rate and the most common failure reasons.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "Atlas size", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_sample_qc",
    title: "Per-sample QC",
    description:
      "Per-sample quality control read from the study's own files: cells called, median UMI and genes per cell, uniquely mapped %, mitochondrial %, reads-in-cells %, input reads, protocol, reference build and pipeline version — plus study-level totals. Samples with fewer than 500 cells or under 60% uniquely mapped are listed in `warnings`. Not metered.",
    inputSchema: {
      type: "object",
      properties: {
        gse_id: { type: "string", pattern: "^GSE\\d+$", description: "GEO series accession." },
        gsm_ids: { type: "array", items: { type: "string", pattern: "^GSM\\d+$" }, description: "Restrict to these samples." },
      },
      required: ["gse_id"],
      additionalProperties: false,
    },
    annotations: { title: "Per-sample QC", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "list_bundle_files",
    title: "What is inside the file",
    description:
      "List everything inside a study's files: each sample's matrices and QC files with their sizes, plus the study-level files (metadata). For Visium samples a gsm_id call also lists spatial_files (positions, scale factors, tissue images). Use it before get_partial_download. Not metered.",
    inputSchema: {
      type: "object",
      properties: {
        gse_id: { type: "string", pattern: "^GSE\\d+$", description: "GEO series accession." },
        gsm_id: { type: "string", pattern: "^GSM\\d+$", description: "Only this sample's files." },
      },
      required: ["gse_id"],
      additionalProperties: false,
    },
    annotations: { title: "What is inside the file", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_modalities",
    title: "What data types the study has",
    description:
      "What a study's file actually supports beyond gene counts: splice junctions and PSI, genotype-free donor demultiplexing, non-host (microbial/viral) abundance, V(D)J segment usage, cell-cycle scores, Visium spatial positions with tissue images (modality spatial) and per-sample QC. Genotypes, mitochondrial allele data, ambient-RNA and doublet calls are not offered. Returns each modality present, how many samples have it, and the exact Python and R one-liners that read it — plus how to build a conventional combined counts matrix with spliced/unspliced layers. Older bundles predate some outputs, so always check here before promising a user a modality. Not metered.",
    inputSchema: {
      type: "object",
      properties: {
        gse_id: { type: "string", pattern: "^GSE\\d+$", description: "GEO series accession." },
        gsm_id: { type: "string", pattern: "^GSM\\d+$", description: "Only this sample's modalities." },
      },
      required: ["gse_id"],
      additionalProperties: false,
    },
    annotations: { title: "What data types the study has", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_partial_download",
    title: "Fetch one sample's file",
    description:
      "Get the HTTP byte range for one file of one sample inside that sample's file on the data host, so a multi-GB study can be used by downloading only the sample you need. Returns the URL, the Range header, the compression method, compressed and uncompressed sizes, and ready-to-run curl and Python snippets (raw-deflate inflate included). Not metered.",
    inputSchema: {
      type: "object",
      properties: {
        gse_id: { type: "string", pattern: "^GSE\\d+$", description: "GEO series accession." },
        gsm_id: { type: "string", pattern: "^GSM\\d+$", description: "GEO sample accession." },
        file: { type: "string", description: "File name inside the sample folder, e.g. exon_counts.1pz (see list_bundle_files)." },
      },
      required: ["gse_id", "gsm_id"],
      additionalProperties: false,
    },
    annotations: { title: "Fetch one sample's file", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "export_manifest",
    title: "Export a download manifest",
    description:
      "Turn a search, a filter set or an explicit list of accessions (max 2,000 studies) into a download manifest: TSV, JSON, a curl or wget script, or a Python/R snippet that loads every study. Returns the manifest text, the study count and the total bytes. Not metered.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 500, description: "Keyword query (no AI interpretation)." },
        filters: {
          type: "object",
          description: "Canonical filters.",
          properties: {
            organism: { type: "array", items: { type: "string" } },
            tissue: { type: "array", items: { type: "string", enum: TISSUE_GROUPS as unknown as string[] } },
            disease: { type: "array", items: { type: "string", enum: DISEASE_GROUPS as unknown as string[] } },
            assay: { type: "array", items: { type: "string", enum: ASSAY_FAMILIES as unknown as string[] } },
            cell_type: { type: "array", items: { type: "string" } },
            sex_genetic: { type: "array", items: { type: "string", enum: ["female", "male"] } },
            ancestry_genetic: { type: "array", items: { type: "string" } },
            cell_type_label: { type: "array", items: { type: "string" } },
            tissue_type: { type: "array", items: { type: "string", enum: ["tissue", "organoid", "primary cell culture", "cell line"] } },
            tumor_sample_type: { type: "array", items: { type: "string", enum: ["tumor", "primary tumor", "metastatic", "recurrent tumor", "adjacent normal"] } },
            sample_source: { type: "array", items: { type: "string", enum: ["tissue", "primary cell culture", "organoid", "cell line", "stem cell line", "xenograft"] } },
            suspension_type: { type: "array", items: { type: "string", enum: ["cell", "nucleus", "na"] } },
            cell_line: { type: "array", items: { type: "string" } },
            min_cells: { type: "integer", minimum: 0 },
            year_min: { type: "integer" },
            year_max: { type: "integer" },
          },
          additionalProperties: false,
        },
        gse_ids: { type: "array", items: { type: "string", pattern: "^GSE\\d+$" }, description: "Explicit accessions; overrides query and filters." },
        include_low_qc: { type: "boolean", default: false, description: "Also list studies whose only usable samples are flagged low QC. Left out by default." },
        format: { type: "string", enum: MANIFEST_FORMATS as unknown as string[], default: "tsv" },
      },
      required: ["format"],
      additionalProperties: false,
    },
    annotations: { title: "Export a download manifest", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "find_matched_controls",
    title: "Find matched control studies",
    description:
      "Candidate control studies for a given study: same organism and tissue group, no disease label (or a healthy/control one), preferring the same assay family and reference build, ordered by samples in the file then year. Each candidate carries a deterministic `why` and its loader line, plus honest `caveats` about study-level labels and batch effects. The answer says how many same-organism studies have no tissue group (and so could not match), and lists those whose GEO text names the tissue as `unclassified_candidates`. Deterministic (no model call); needs an account like every tool, and uses no AI tokens.",
    inputSchema: {
      type: "object",
      properties: {
        gse_id: { type: "string", pattern: "^GSE\\d+$", description: "The study you want controls for." },
        min_samples: { type: "integer", minimum: 1, default: 1, description: "Minimum samples present in the candidate's file." },
        same_assay: { type: "boolean", default: false, description: "Require an overlapping assay family." },
        tissue: { type: "string", enum: TISSUE_GROUPS as unknown as string[], description: "Tissue group to match. Default: the study's own first tissue group; needed when the catalog has none for it." },
        include_unclassified: { type: "boolean", default: true, description: "Also list, separately and flagged \"unclassified\", same-organism studies with no tissue group whose GEO title, sample source text or abstract names the tissue. They are text matches to verify, not catalog facts." },
      },
      required: ["gse_id"],
      additionalProperties: false,
    },
    annotations: { title: "Find matched control studies", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "compare_studies",
    title: "Compare studies side by side",
    description:
      "Side-by-side comparison of 2–8 studies: organism, tissue/disease/assay groups, conditions, samples (in the file vs in the catalog), cells (file QC vs catalog), reference build, pipeline version, year, PubMed, file size and per-sample QC medians — plus a `differences` list naming every field the studies disagree on, so confounds are explicit. Not metered.",
    inputSchema: {
      type: "object",
      properties: {
        gse_ids: { type: "array", items: { type: "string", pattern: "^GSE\\d+$" }, minItems: 2, maxItems: 8 },
      },
      required: ["gse_ids"],
      additionalProperties: false,
    },
    annotations: { title: "Compare studies side by side", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "assess_study",
    title: "Is this study usable?",
    description:
      "A deterministic usability report for one study (no model call): what the file contains, samples in the file vs on GEO, the per-condition breakdown, QC summary with low-cell and low-mapping samples, reference build, a read-cap note, and what metadata is missing (age, sex, donor, annotations, PubMed). Given `purpose`, it adds concrete fit checks — e.g. \"velocity\" checks for intron-aware layers, \"aging\" checks that an age characteristic exists. No key needed, not metered.",
    inputSchema: {
      type: "object",
      properties: {
        gse_id: { type: "string", pattern: "^GSE\\d+$", description: "GEO series accession." },
        purpose: { type: "string", maxLength: 300, description: "What you want to do with it, in plain English." },
      },
      required: ["gse_id"],
      additionalProperties: false,
    },
    annotations: { title: "Is this study usable?", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_cohort",
    title: "Get a saved cohort",
    description: "Return a version-pinned cohort and its public/private study identifiers. Your account (sign-in or API key) opens your private and workspace cohorts; a shared-link token (sco_…) alone opens a link cohort.",
    inputSchema: { type: "object", properties: { id: { type: "string", format: "uuid" }, token: { type: "string", description: "Optional sco_… shared-link token." } }, required: ["id"], additionalProperties: false },
    annotations: { title: "Get a saved cohort", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "save_cohort",
    title: "Save a cohort",
    description: "Save up to 2,000 public GSE accessions as a private, link-shared or workspace cohort pinned to the current catalogue. Saved to your account.",
    inputSchema: { type: "object", properties: { name: { type: "string", minLength: 1, maxLength: 120 }, notes: { type: "string", maxLength: 20000 }, gse_ids: { type: "array", items: { type: "string", pattern: "^GSE\\d+$" }, minItems: 1, maxItems: 2000 }, visibility: { type: "string", enum: ["private", "link", "workspace"], default: "private" }, workspace_id: { type: "string", format: "uuid" } }, required: ["name", "gse_ids"], additionalProperties: false },
    annotations: { title: "Save a cohort", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

const S1_ONLY = "Only studies already moved to the per-sample format are searched or sliced. Not metered.";

const NEW_TOOLS = [
  {
    name: "find_cells",
    title: "Find cells by their statistics",
    description:
      "Find cells in samples by per-cell statistics and labels. Pick samples (gse_ids, gsm_ids, or a sample_filter, which also takes the samples' labelled sex, ancestry and cell types), then filter their cells (called, UMIs, features, any numeric or text cells-table column; cell_labels: the cell type, chromosomal sex and genetic ancestry called for each cell, answered by the atlas cell index). Returns per sample the matching cells as [start, length] column runs for slice_cells. At most 25 samples and 40 reads of the data host per call; continue with `after`. " + S1_ONLY,
    inputSchema: {
      type: "object",
      properties: {
        gse_ids: { type: "array", items: { type: "string", pattern: "^GSE\\d+$" }, maxItems: 20, description: "Studies to look in." },
        gsm_ids: { type: "array", items: { type: "string", pattern: "^GSM\\d+$" }, maxItems: 50, description: "Samples to look in." },
        sample_filter: {
          type: "object",
          description: "Catalog filters; the group fields take search_datasets' canonical names.",
          properties: {
            organism: { type: "string" },
            tissue_group: { type: "string" },
            disease_group: { type: "string" },
            assay_family: { type: "string" },
            min_called: { type: "integer", minimum: 0, description: "At least this many called cells in the sample." },
            max_called: { type: "integer", minimum: 0 },
            min_median_umi: { type: "number" },
            min_median_genes: { type: "number" },
            include_low_qc: { type: "boolean", default: false },
            sex_genetic: { type: "array", items: { type: "string", enum: ["female", "male"] }, description: "Samples whose labelled cells are of this chromosomal sex." },
            ancestry_genetic: { type: "array", items: { type: "string" }, description: "Samples whose donors were called this genetic ancestry (HANCESTRO id or label)." },
            cell_type_label: { type: "array", items: { type: "string" }, description: "Samples where at least 5% of typed cells are this cell type (CL id or label, subtypes included)." },
          },
          additionalProperties: false,
        },
        cell_filter: {
          type: "object",
          description: "ANDed. umi = exon + intron UMIs; features = the larger of exon and intron genes detected.",
          properties: {
            called_only: { type: "boolean", default: true, description: "Only cells called as real cells." },
            min_umi: { type: "number" },
            max_umi: { type: "number" },
            min_features: { type: "number" },
            max_features: { type: "number" },
            where: {
              type: "array",
              maxItems: 6,
              description: "Conditions on any numeric or text column of the cells table.",
              items: {
                type: "object",
                properties: {
                  column: { type: "string" },
                  op: { type: "string", enum: [">=", "<=", ">", "<", "==", "!=", "in", "not_in", "contains"] },
                  value: {
                    description: "A number for a numeric column; a string or a list of strings (in / not_in / contains) for a text column such as cell_type_label, cell_type_path, sex_chrom or ancestry_hancestro, compared case-insensitively.",
                    anyOf: [{ type: "number" }, { type: "string" }, { type: "array", items: { type: "string" }, maxItems: 100 }],
                  },
                },
                required: ["column", "op", "value"],
                additionalProperties: false,
              },
            },
          },
          additionalProperties: false,
        },
        cell_labels: {
          type: "object",
          description: "Per-cell labels (public cell metadata), read from each sample's cells table (the atlas cell index for older samples): ontology ids or labels, subtypes included. Cell type agreement with authors' own labels, measured once on 16 studies of an earlier release and not yet remeasured on current samples: compartment 0.84, lineage 0.75, cell type 0.43, subtype 0.32 (deeper levels are previews). Cells of a cell-line sample match by their line instead (Cellosaurus id or name, or \"cultured cell\"), never by a primary cell type. ANDed with cell_filter.",
          properties: {
            cell_type: { type: "array", items: { type: "string" }, description: "Cell Ontology ids or labels, e.g. CL:0000084 or \"T cell\"." },
            sex: { type: "array", items: { type: "string", enum: ["female", "male", "ambiguous", "unknown"] } },
            ancestry: { type: "array", items: { type: "string" }, description: "HANCESTRO ids or labels (human donors with enough covered sites)." },
          },
          additionalProperties: false,
        },
        limit_samples: { type: "integer", minimum: 1, maximum: 25, default: 10 },
        max_runs_per_sample: { type: "integer", minimum: 1, maximum: 500, default: 100 },
        after: { type: "string", description: "next_after from the previous call." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Find cells by their statistics", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "slice_cells",
    title: "Byte ranges for some cells",
    description:
      "Byte ranges (HTTP Range on the sample's file) to read only some cells of one sample's count matrices: a prefix a decoder needs once, and the chunk runs covering the cells. Name cells as `runs` ([start, length] pairs, as find_cells returns), `indices` or `range` [start, end); none means every chunk. " + S1_ONLY,
    inputSchema: {
      type: "object",
      properties: {
        gse_id: { type: "string", pattern: "^GSE\\d+$" },
        gsm_id: { type: "string", pattern: "^GSM\\d+$" },
        file: { type: "string", description: "One matrix file, e.g. exon_counts.1pz. Default: exon and intron counts." },
        runs: { type: "array", items: { type: "array", items: { type: "integer", minimum: 0 }, minItems: 2, maxItems: 2 }, maxItems: 2000, description: "[start, length] pairs of matrix columns." },
        indices: { type: "array", items: { type: "integer", minimum: 0 }, maxItems: 50000 },
        range: { type: "array", items: { type: "integer", minimum: 0 }, minItems: 2, maxItems: 2, description: "[start, end) matrix columns." },
        max_ranges: { type: "integer", minimum: 1, maximum: 200, default: 64, description: "Join neighboring chunk runs to stay within this many ranges." },
      },
      required: ["gse_id", "gsm_id"],
      additionalProperties: false,
    },
    annotations: { title: "Byte ranges for some cells", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "resolve_features",
    title: "Row numbers to feature names",
    description:
      "Row numbers of a count matrix to feature names (or whitelist column numbers to barcodes). Give a `pack` id (from get_partial_download or slice_cells), or gse_id, gsm_id and file. Up to 500 numbers. Not metered.",
    inputSchema: {
      type: "object",
      properties: {
        pack: { type: "string", description: "Pack id: 16 to 32 hex characters." },
        gse_id: { type: "string", pattern: "^GSE\\d+$" },
        gsm_id: { type: "string", pattern: "^GSM\\d+$" },
        file: { type: "string", description: "Matrix file, default exon_counts.1pz." },
        axis: { type: "string", enum: ["rows", "cols"], default: "rows" },
        indices: { type: "array", items: { type: "integer", minimum: 0 }, minItems: 1, maxItems: 500 },
      },
      required: ["indices"],
      additionalProperties: false,
    },
    annotations: { title: "Row numbers to feature names", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  ...CELL_TOOLS,
];

const VERBOSE_PROP = { type: "boolean", description: "Also return the full text (the data is always in structuredContent)." };
const KNOWN_REV_PROP = { type: "string", description: "rev of an earlier answer; {unchanged: true} if it is still current." };
/** Inputs that work for every study: the rev of an answer can be sent back. */
const REV_PROPS: Record<string, Record<string, unknown>> = {
  get_study: { known_rev: KNOWN_REV_PROP },
  get_sample_qc: { known_rev: KNOWN_REV_PROP },
  list_bundle_files: { known_rev: KNOWN_REV_PROP },
  get_modalities: { known_rev: KNOWN_REV_PROP },
  get_partial_download: { known_rev: KNOWN_REV_PROP },
};
/** Inputs that only mean something for a study stored per sample; listed with the s1 tools. */
const S1_PROPS: Record<string, Record<string, unknown>> = {
  get_download_url: {
    include_samples: { type: "boolean", description: "per-sample studies: also list each sample's file." },
    modalities: { ...MODALITIES_PROP, description: `per-sample studies: list each sample's file with the byte ranges of only these parts (25 samples a page). ${MODALITIES_PROP.description}` },
    limit: { type: "integer", minimum: 1, maximum: 200 },
    after: { type: "string", description: "next_after of the last page." },
  },
  list_bundle_files: {
    detail: { type: "boolean", description: "per-sample studies: every sample's files, 25 samples a page." },
    modalities: { ...MODALITIES_PROP, description: `per-sample studies: only the files these need, with their bytes. ${MODALITIES_PROP.description}` },
    limit: { type: "integer", minimum: 1, maximum: 500 },
    after: { type: "string", description: "next_after of the last page." },
  },
  get_modalities: {
    modalities: { ...MODALITIES_PROP, description: `per-sample studies: which samples have these, the singlet.load call for them, and with gsm_id that sample's byte ranges. ${MODALITIES_PROP.description}` },
  },
  get_partial_download: {
    modalities: { ...MODALITIES_PROP, description: `per-sample studies: instead of \`file\`, the byte ranges of every part these need. ${MODALITIES_PROP.description}` },
  },
  slice_cells: {
    modalities: { ...MODALITIES_PROP, description: `Instead of \`file\`: the matrices these need. ${MODALITIES_PROP.description}` },
  },
};

/** Every tool definition the server has (tools/list shows a subset by gates); src/test/mcp-parity.test.ts checks them against the site. */
export const ALL_TOOLS = [...TOOLS, ...NEW_TOOLS, ...DESIGN_TOOLS];
const ALL_TOOL_NAMES = new Set(ALL_TOOLS.map((t) => t.name));
/** /mcp/public serves only the tools that read (readOnlyHint): every tool but save_cohort. */
export const PUBLIC_TOOL_NAMES: ReadonlySet<string> = new Set([...TOOLS, ...NEW_TOOLS, ...DESIGN_TOOLS].filter((t) => t.annotations.readOnlyHint).map((t) => t.name));

/**
 * The tools as advertised. The original fourteen always, each with `known_rev` where it applies; `verbose` only when the response diet is on
 * (MCP_DIET=1); the s1 tools and the s1-only inputs only once some study is served from s1 (or S1_TOOLS=1, see _shared/s1-gate).
 * The public endpoint lists the same definitions, read-only ones only.
 */
function toolList(opts: { s1: boolean; diet: boolean; pub?: boolean; design?: boolean }) {
  return [...(opts.s1 ? [...TOOLS, ...NEW_TOOLS] : TOOLS), ...(opts.design ? DESIGN_TOOLS : [])].filter((t) => !opts.pub || PUBLIC_TOOL_NAMES.has(t.name)).map((t) => {
    const extra = { ...(REV_PROPS[t.name] ?? {}), ...(opts.s1 ? (S1_PROPS[t.name] ?? {}) : {}), ...(opts.diet ? { verbose: VERBOSE_PROP } : {}) };
    const tool = opts.pub ? { ...t, description: publicDescription(t.description) } : t;
    return Object.keys(extra).length ? { ...tool, inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, ...extra } } } : tool;
  });
}

/** On /mcp/public no call needs an account, so the descriptions drop the sentences that say one does. */
export function publicDescription(d: string): string {
  return d
    .replace(/ ?Needs a free singlet\.bio account \(sign in when connecting, or an API key from [^)]*\)\./, "")
    .replace("needs an account like every tool, and ", "");
}

/** MCP calls per minute and key (override with MCP_RATE_PER_MIN). */
const DEFAULT_MCP_RATE_PER_MIN = 60;
/** /mcp/public: calls an hour per salted network-address hash (MCP_PUBLIC_RATE_PER_HOUR), and a daily ceiling for all addresses together (MCP_PUBLIC_DAILY_CAP). */
const DEFAULT_PUBLIC_RATE_PER_HOUR = 60;
const DEFAULT_PUBLIC_DAILY_CAP = 5000;
const PUBLIC_ALL_SUBJECT = "anon:*";
/** Requests are small JSON-RPC messages; anything bigger is refused before parsing. */
const MAX_BODY_BYTES = 256 * 1024;
const MAX_BATCH = 10;
/** Only AI-interpreted search spends the AI budgets (daily count and monthly tokens). */
const METERED_TOOLS = new Set(["search_datasets"]);

// ── Prompts ─────────────────────────────────────────────────────────────────

const PROMPTS = [
  {
    name: "assemble_cohort",
    title: "Assemble a cohort",
    description: "Walk from a biological question to a downloadable cohort: search, assess each study, find controls, export a manifest.",
    arguments: [{ name: "question", description: "The biological question, e.g. \"microglia in aged mouse brain vs young\".", required: true }],
  },
  {
    name: "qc_review",
    title: "QC review of one study",
    description: "Read a study and its per-sample QC and write a short, honest QC narrative with warnings.",
    arguments: [{ name: "gse_id", description: "GEO series accession, e.g. GSE200901.", required: true }],
  },
  {
    name: "load_and_summarise",
    title: "Load a study",
    description: "Summarise one study and give the exact commands to load all of it, or just one sample by byte range.",
    arguments: [{ name: "gse_id", description: "GEO series accession, e.g. GSE200901.", required: true }],
  },
];

function promptMessages(name: string, args: Record<string, unknown>): { description: string; messages: unknown[] } | null {
  const question = typeof args.question === "string" ? args.question.trim() : "";
  const gse = typeof args.gse_id === "string" ? args.gse_id.trim().toUpperCase() : "";
  const user = (text: string) => [{ role: "user", content: { type: "text", text } }];
  switch (name) {
    case "assemble_cohort":
      if (!question) return null;
      return {
        description: `Assemble a singlet.bio cohort for: ${question}`,
        messages: user(
          `Use the singlet.bio tools to assemble a cohort for this question: "${question}".

1. search_datasets with the question as written. Report how it was interpreted and how many studies matched.
2. For the 3–5 most promising studies, call assess_study with purpose="${question}" and say plainly which are usable and why not.
3. For each study you keep, call find_matched_controls if the question needs a comparison group, and repeat the assessment on the candidates.
4. Call compare_studies on the final set and list the differences that could confound the comparison.
5. Call export_manifest with the final accessions (format "curl" plus "tsv") and give me both.

Quote the tool numbers and \`why\` strings verbatim — they are computed, not generated. Where the catalog and the file's QC disagree, trust the file and say so.`
        ),
      };
    case "qc_review":
      if (!GSE_RE.test(gse)) return null;
      return {
        description: `QC review of ${gse}`,
        messages: user(
          `Review the quality of ${gse} for me.

1. get_study ${gse} — what the experiment is, its conditions and how many samples were processed.
2. get_sample_qc ${gse} — per-sample cells, UMI, genes, mapping and mitochondrial fraction.

Then write a short QC narrative: overall verdict in one sentence, the numbers that support it, every sample in \`warnings\` named with its problem, and what I should check myself before using it. Use only the returned numbers.`
        ),
      };
    case "load_and_summarise":
      if (!GSE_RE.test(gse)) return null;
      return {
        description: `Load ${gse}`,
        messages: user(
          `Get me set up with ${gse}.

1. get_study ${gse} for the summary and get_download_url for the whole file.
2. list_bundle_files ${gse} so I know what is inside.
3. get_partial_download for the first sample's counts matrix, so I can try one sample without downloading the whole study.

Give me: two sentences on what the study is, the Python and R one-liners, the curl for the whole file with its size, and the range-request commands for the single sample.`
        ),
      };
    default:
      return null;
  }
}

// ── Resources ───────────────────────────────────────────────────────────────

const RESOURCES = [
  {
    uri: "singlet://stats",
    name: "atlas_stats",
    title: "Atlas statistics",
    description: "Live atlas size: studies, usable samples and cells in published files (the headline), plus catalog metadata (samples processed, cells recorded, species, mapping rate).",
    mimeType: "application/json",
  },
  {
    uri: "singlet://vocab",
    name: "vocabulary",
    title: "Canonical filter vocabulary",
    description: "The organism, tissue, disease and assay groups searches can filter on, with study counts — use these exact strings in filters.",
    mimeType: "application/json",
  },
];

async function readResource(env: Env, uri: string) {
  if (uri === "singlet://stats") {
    const s = await computeStats(env.DB);
    return { uri, mimeType: "application/json", text: JSON.stringify({ ...(s ?? {}), as_of: new Date().toISOString() }, null, 2) };
  }
  if (uri === "singlet://vocab") {
    const counts = async (column: string) => {
      const rows = await env.DB.prepare(`SELECT ${column} AS v, COUNT(*) AS n FROM gse_meta WHERE ${column} IS NOT NULL AND ${studyServedSql("gse_meta.gse_id")} GROUP BY ${column}`)
        .all<{ v: string; n: number }>()
        .catch(() => null);
      const out: Record<string, number> = {};
      for (const r of rows?.results ?? []) {
        for (const value of (() => {
          try {
            const parsed = JSON.parse(r.v);
            return Array.isArray(parsed) ? parsed.map(String) : [String(r.v)];
          } catch {
            return [String(r.v)];
          }
        })())
          out[value] = (out[value] ?? 0) + Number(r.n);
      }
      return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]));
    };
    const body = {
      note: "Use these exact strings in the tissue/disease/assay filters. Counts are studies in the atlas.",
      organism: await counts("organism_primary"),
      tissue_group: await counts("tissue_groups"),
      disease_group: await counts("disease_groups"),
      assay_family: await counts("assay_families"),
      canonical: { tissue_group: TISSUE_GROUPS, disease_group: DISEASE_GROUPS, assay_family: ASSAY_FAMILIES },
    };
    return { uri, mimeType: "application/json", text: JSON.stringify(body, null, 2) };
  }
  return null;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * `_meta.quota` goes on every tool result. It speaks in AI tokens: this month's
 * allowance, what is left, when it renews. Never money, never request counts.
 */
async function quotaMeta(env: Env, identity: Identity | null) {
  if (!identity || identity.kind === "anonymous") {
    return { quota: { metered: false, note: "Sign in when your client asks, or create a free API key at " + ACCOUNT_URL + ", to use the tools and get a monthly AI token allowance." } };
  }
  const snap = await allowanceFor(env.DB, env, identity.subject);
  return {
    quota: {
      metered: true,
      unit: snap.allowance.unit,
      used: snap.allowance.used,
      limit: snap.allowance.limit,
      remaining: snap.allowance.remaining,
      resets_at: snap.resets_at,
      note: "Only a search that needs a fresh AI reading uses tokens. " + snap.billing,
    },
  };
}

function withQuota(result: ToolResult, meta: Record<string, unknown>): ToolResult {
  return { ...result, _meta: { ...meta, ...(result._meta ?? {}) } };
}


function strArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === "string" && v.trim()) return [v.trim()];
  return [];
}

function studySummary(r: StudyRow, why: string) {
  return {
    gse_id: r.gse_id,
    title: r.title,
    organism: r.organism_label,
    organisms: r.organisms,
    tissues: r.tissue_groups,
    diseases: r.disease_groups,
    assays: r.assay_families,
    cell_types: r.cell_types_raw.slice(0, 12),
    conditions: r.conditions_label || null,
    n_samples: r.bundle_n_samples ?? r.n_done,
    sample_count_source: r.bundle_n_samples != null ? "file" : "catalog",
    n_samples_total: r.n_total,
    // cells called in the file; never the catalog's raw barcode count
    n_cells: r.file_cells ?? null,
    year: r.year,
    has_bundle: r.has_bundle,
    // The legacy file's URL only while that file exists; a study served from s1 also names its manifest.
    bundle_url: r.has_bundle ? legacyUrl(r.gse_id, r.s1, !!r.bundle_key || !r.s1) : null,
    format: r.s1 ? r.s1.format : "singlet-v1",
    manifest_url: r.s1?.manifest_url ?? null,
    bundle_bytes: r.bundle_bytes,
    bundle_n_samples: r.bundle_n_samples,
    file_cells: r.file_cells,
    reference_build: r.reference_build,
    usable_samples: r.usable_samples ?? null,
    low_qc_samples: r.low_qc_samples ?? null,
    reference_mismatch: r.reference_mismatch ?? false,
    match: r.match,
    why,
    study_url: `${SITE}/study/${r.gse_id}`,
    geo_url: `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${r.gse_id}`,
    ...LOADERS(r.gse_id),
  };
}

function sampleSummary(s: SampleRow) {
  return {
    gsm_id: s.gsm_id,
    gse_id: s.gse_id,
    study_title: s.study_title,
    title: s.title,
    organism: s.organism_label,
    tissue: s.tissue,
    tissue_group: s.tissue_group,
    cell_type: s.cell_type,
    disease: s.disease,
    disease_group: s.disease_group,
    assay: s.assay_family,
    sex: s.sex,
    n_cells: s.n_cells,
    status: s.status,
    characteristics: s.characteristics,
    has_bundle: s.has_bundle,
    bundle_url: s.has_bundle ? legacyUrl(s.gse_id, s.s1) : null,
    manifest_url: s.s1?.manifest_url ?? null,
    study_url: `${SITE}/study/${s.gse_id}`,
  };
}

function describeApplied(applied: NlSearchBody["applied"]): string {
  const parts: string[] = [];
  if (applied.organism.length) parts.push(`organism: ${applied.organism.join(" or ")}`);
  if (applied.tissue_group.length) parts.push(`tissue: ${applied.tissue_group.join(" or ")}`);
  if (applied.disease_group.length) parts.push(`disease: ${applied.disease_group.join(" or ")}`);
  if (applied.assay_family.length) parts.push(`assay: ${applied.assay_family.join(" or ")}`);
  if (applied.cell_type.length) parts.push(`cell type: ${applied.cell_type.join(" or ")}`);
  if (applied.cell_type_label?.length) parts.push(`labelled cell type: ${applied.cell_type_label.join(" or ")}`);
  if (applied.sex_genetic?.length) parts.push(`genetic sex: ${applied.sex_genetic.join(" or ")}`);
  if (applied.ancestry_genetic?.length) parts.push(`genetic ancestry: ${applied.ancestry_genetic.join(" or ")}`);
  if (applied.min_cells != null) parts.push(`at least ${fmt(applied.min_cells)} cells`);
  if (applied.year_min != null || applied.year_max != null) parts.push(`year ${applied.year_min ?? "…"}–${applied.year_max ?? "…"}`);
  if (applied.q) parts.push(`text: "${applied.q}"`);
  return parts.length ? parts.join(" · ") : "no filters";
}

// ── Tool implementations ────────────────────────────────────────────────────

/**
 * What the group filters of a search could not judge: per applied tissue / disease group, the served studies (same organisms) with no
 * group at all, and, when asked and a tissue is filtered, the ones whose GEO text names it (flagged "unclassified", never mixed into results).
 */
async function groupCoverage(env: Env, applied: NlSearchBody["applied"], includeUnclassified: boolean, exclude: string[]) {
  const organisms = applied.organism ?? [];
  const notes: string[] = [];
  const unmapped: Record<string, number | null> = {};
  for (const [col, values] of [["tissue_groups", applied.tissue_group ?? []], ["disease_groups", applied.disease_group ?? []]] as const) {
    if (!values.length) continue;
    const n = await countUnmappedStudies(env.DB, col, organisms);
    unmapped[col] = n;
    const note = unmappedNote(n, col, values.join(" or "), organisms);
    if (note) notes.push(note);
  }
  let unclassified: UnclassifiedStudy[] = [];
  if (includeUnclassified && unmapped.tissue_groups) {
    const rules = await loadRules(env.DB).catch(() => []);
    const seen = new Set(exclude);
    for (const group of (applied.tissue_group ?? []).slice(0, 3)) {
      for (const u of await unclassifiedStudies(env.DB, rules, { col: "tissue_groups", group, organisms, exclude: [...seen], limit: 10 })) {
        seen.add(u.gse_id);
        unclassified.push(u);
      }
    }
    unclassified = unclassified.slice(0, 10);
  } else if (unmapped.tissue_groups) notes.push("Pass include_unclassified: true to also list those whose GEO text names the tissue.");
  return { notes, unmapped, unclassified };
}

const FACET_VALUES = 25;

/** The search page's filter counts for these filters (/api/facets), up to FACET_VALUES values a field; null when they cannot be computed. */
async function facetCounts(env: Env, waitUntil: (p: Promise<unknown>) => void, f: SearchFilters, level: "gse" | "gsm"): Promise<Partial<FacetsResponse> | null> {
  try {
    const rules = await loadRules(env.DB, waitUntil);
    // The search's own filters over an empty set, so a field the reading did not name is empty rather than missing.
    const all = await computeFacets({ db: env.DB, rules, waitUntil }, { ...emptyFilters(), ...f }, level);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(all)) out[k] = Array.isArray(v) ? v.slice(0, FACET_VALUES) : v;
    return out as Partial<FacetsResponse>;
  } catch {
    return null;
  }
}

async function searchDatasets(
  env: Env,
  identity: Identity,
  waitUntil: (p: Promise<unknown>) => void,
  args: Record<string, unknown>,
  hasKey: boolean,
  metaOverride?: Record<string, unknown>
): Promise<ToolResult> {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (!query) return toolError("`query` is required — describe what you are looking for, or give a GEO accession.");

  const url = new URL(`${SITE}/api/nl-search`);
  url.searchParams.set("q", query.slice(0, 500));
  url.searchParams.set("level", args.level === "sample" ? "gsm" : "gse");
  const limit = Math.min(50, Math.max(1, Number(args.limit) || 10));
  url.searchParams.set("limit", String(limit));
  const page = Math.max(1, Number(args.page) || 1);
  url.searchParams.set("page", String(page));
  for (const v of strArray(args.organism)) url.searchParams.append("organism", v);
  for (const v of strArray(args.tissue)) url.searchParams.append("tissue_group", v);
  for (const v of strArray(args.disease)) url.searchParams.append("disease_group", v);
  for (const v of strArray(args.assay)) url.searchParams.append("assay_family", v);
  if (args.min_cells != null && Number.isFinite(Number(args.min_cells))) url.searchParams.set("min_cells", String(Math.max(0, Math.floor(Number(args.min_cells)))));
  for (const k of ["sex_genetic", "ancestry_genetic", "cell_type_label", "tissue_type", "tumor_sample_type", "sample_source", "suspension_type", "cell_line"] as const) for (const v of strArray(args[k])) url.searchParams.append(k, v);
  if (args.include_unbuilt === true) url.searchParams.set("has_bundle", "0");
  if (args.include_low_qc === true) url.searchParams.set("include_low_qc", "1");
  if (args.interpret !== "ai") url.searchParams.set("interpret", "vocab");

  const r = await nlSearch(env, identity, waitUntil, url);
  if (!r.ok) return toolError(r.message, { error: r.error });
  const b = r.body;
  const meta = metaOverride ?? (await quotaMeta(env, identity));
  // The budget is spent: nlSearch already fell back to the vocabulary-only
  // reading, so the caller still gets results — flagged as an error so the
  // assistant relays the sign-in advice rather than pretending the AI reading happened.
  const exhausted = !!b.quota_exceeded;

  const includeUnclassified = args.include_unclassified === true;
  const facets = args.facets === true ? await facetCounts(env, waitUntil, (b.hard_applied ?? b.applied) as SearchFilters, b.level === "gse" ? "gse" : "gsm") : undefined;
  if (b.level === "gse") {
    const rows = (b.data as StudyRow[]).map((row) => studySummary(row, b.why[row.gse_id] ?? row.why));
    const cov = await groupCoverage(env, b.applied, includeUnclassified, rows.map((r) => r.gse_id));
    const lines: string[] = [];
    lines.push(`${fmt(b.total)} matching stud${b.total === 1 ? "y" : "ies"} for "${query}" (page ${b.page}, showing ${rows.length}).`);
    lines.push(`Read as: ${describeApplied(b.applied)}.`);
    for (const n of cov.notes) lines.push(n);
    if (b.dropped.length) lines.push(`Not recognised: ${b.dropped.map((d) => `${d.field} "${d.value}"`).join(", ")}.`);
    if (b.note) lines.push(b.note);
    if (b.quota_exceeded) lines.push("This month's AI allowance is used up; the question was read with the built-in vocabulary only.");
    lines.push("");
    const fullCount = Math.min(rows.length, b.groups?.full ?? rows.length);
    for (const [index, s] of rows.entries()) {
      if (index === 0 && b.groups) lines.push(`Matches everything (${fmt(b.groups.full)}):`);
      if (index === fullCount && (b.groups?.partial ?? 0) > 0) lines.push(`Partial matches, best first (${fmt(b.groups?.partial)}):`);
      lines.push(`- ${s.gse_id} — ${s.title ?? "(untitled)"}`);
      lines.push(`  ${[s.organism, s.tissues.join("/"), s.diseases.join("/"), s.assays.join("/")].filter(Boolean).join(" · ")} · ${fmt(s.n_samples)} samples${s.sample_count_source === "catalog" ? " (catalog)" : " in file"} · ${s.file_cells != null ? fmt(s.file_cells) + " cells in file" : "no cells in a file yet"}${s.year ? " · " + s.year : ""}`);
      if (s.why) lines.push(`  why: ${s.why}`);
      lines.push(`  ${s.has_bundle ? `load: singlet.load("${s.gse_id}")` : "file pending"} · ${s.study_url}`);
    }
    if (b.total === 0 && b.suggestions.length) {
      lines.push("");
      lines.push("Nothing matched every filter. Dropping one filter would give:");
      for (const s of b.suggestions) {
        const what = s.drop ? `drop ${s.drop.field} "${s.drop.value}"` : s.keep ? `keep only ${s.keep.field} "${s.keep.value}"` : "adjust";
        lines.push(`- ${what} → ${fmt(s.total)} studies`);
      }
    }
    if (cov.unclassified.length) {
      lines.push("");
      lines.push(`Unclassified (no tissue group in the catalog; their GEO text names ${(b.applied.tissue_group ?? []).join(" or ")}; verify with get_study before use):`);
      for (const u of cov.unclassified) lines.push(`- ${u.gse_id} — ${u.title ?? "(untitled)"} · matched in ${u.matched_in}: "${u.evidence}"`);
    }
    const result = toolResult(
      lines.join("\n"),
      {
        query,
        level: "study",
        interpreted: b.interpreted,
        applied: b.applied,
        not_recognised: b.dropped,
        total: b.total,
        totals: b.totals,
        page: b.page,
        limit: b.limit,
        results: rows,
         groups: b.groups ?? { full: b.total, partial: 0 },
         hard_applied: b.hard_applied ?? b.applied,
        suggestions: b.suggestions,
        unmapped_studies: cov.unmapped,
        unmapped_notes: cov.notes,
        unclassified: cov.unclassified,
        note: b.note ?? null,
        quota_exceeded: exhausted,
        model: b.model ?? null,
        ...(facets !== undefined ? { facets } : {}),
      },
      meta
    );
    return exhausted ? { ...result, isError: true } : result;
  }

  const rows = (b.data as SampleRow[]).map(sampleSummary);
  const cov = await groupCoverage(env, b.applied, false, []);
  const lines: string[] = [];
  lines.push(`${fmt(b.total)} matching sample${b.total === 1 ? "" : "s"} for "${query}" (page ${b.page}, showing ${rows.length}).`);
  lines.push(`Read as: ${describeApplied(b.applied)}.`);
  for (const n of cov.notes.filter((n) => !n.startsWith("Pass include_unclassified"))) lines.push(n);
  if (b.note) lines.push(b.note);
  lines.push("");
  for (const s of rows) {
    lines.push(`- ${s.gsm_id} (${s.gse_id}) — ${s.title ?? s.study_title ?? ""}`);
    lines.push(`  ${[s.organism, s.tissue ?? s.tissue_group, s.cell_type, s.disease ?? s.disease_group, s.assay].filter(Boolean).join(" · ")} · ${s.n_cells != null ? fmt(s.n_cells) + " cells in file" : "not in a file"} · ${s.status}`);
  }
  lines.push("");
  lines.push("Note: files are per study — load the parent GSE and subset to these samples.");
  const result = toolResult(
    lines.join("\n"),
    { query, level: "sample", interpreted: b.interpreted, applied: b.applied, not_recognised: b.dropped, total: b.total, totals: b.totals, page: b.page, limit: b.limit, results: rows, unmapped_studies: cov.unmapped, unmapped_notes: cov.notes, note: b.note ?? null, quota_exceeded: exhausted, ...(facets !== undefined ? { facets } : {}) },
    meta
  );
  return exhausted ? { ...result, isError: true } : result;
}

function studyText(d: StudyDetail): string {
  const s = d.series;
  const m = d.meta;
  const lines: string[] = [];
  lines.push(`${s.id} — ${s.title ?? "(untitled)"}`);
  lines.push(
    [
      s.organism_label,
      m?.tissue_groups.join("/"),
      m?.disease_groups.join("/"),
      m?.assay_families.join("/"),
      m?.year ? String(m.year) : null,
    ]
      .filter(Boolean)
      .join(" · ")
  );
  lines.push(`${fmt(s.n_gsm_done)} of ${fmt(s.n_gsm_total)} samples processed · ${fmt(s.n_cells)} cells called in the file${s.n_gsm_failed ? ` · ${fmt(s.n_gsm_failed)} failed` : ""}`);
  if (d.conditions_label) lines.push(`Conditions: ${d.conditions_label}`);
  if (m?.cell_types_raw.length) lines.push(`Cell types recorded: ${m.cell_types_raw.slice(0, 15).join(", ")}`);
  lines.push(
    s.bundle_url
      ? `File: ${s.bundle_url}${s.bundle_bytes ? ` (${fmtBytes(s.bundle_bytes)})` : ""}`
      : s.s1
        ? `File list: ${s.s1.manifest_url} (${fmt(s.s1.n_samples)} sample${s.s1.n_samples === 1 ? "" : "s"}${s.s1.bytes ? `, ${fmtBytes(s.s1.bytes)}` : ""})`
        : "File: pending (samples processed, file not yet published)"
  );
  if ((s.bundle_url || s.s1) && s.usable_samples === 0) lines.push("⚠ This file currently contains no usable count data (empty matrices or 0 called cells).");
  else if (s.usable_samples != null && s.assessed_samples != null && s.usable_samples < s.assessed_samples)
    lines.push(`⚠ ${s.assessed_samples - s.usable_samples} of ${s.assessed_samples} samples in the file have no count data: ${s.unusable_gsm_ids.join(", ")}.`);
  for (const n of d.completeness.notes) lines.push(`Completeness: ${n}`);
  if (s.low_qc_samples) lines.push(`⚠ ${s.low_qc_samples} of the samples in this file are flagged low QC (${s.low_qc_gsm_ids.join(", ")}). singlet's QC algorithms detected an issue with them; proceed with caution.`);
  if (s.reference_mismatch_note) lines.push(`⚠ ${s.reference_mismatch_note}`);
  lines.push(`Load: singlet.load("${s.id}")  /  R: load("${s.id}")`);
  lines.push(`${SITE}/study/${s.id}`);
  if (s.abstract) {
    lines.push("");
    lines.push(s.abstract.length > 1500 ? s.abstract.slice(0, 1500) + "…" : s.abstract);
  }
  return lines.join("\n");
}

export interface StudyLabel {
  value: string;
  ontology_id: string | null;
  n_samples: number;
}

/** The labels called from a study's cells (study_label, schema/039), as the study page lists them; empty before the table exists. One indexed read. */
async function studyLabels(db: D1Database, gse: string): Promise<Record<"cell_type" | "sex_genetic" | "ancestry_genetic", StudyLabel[]>> {
  const out: Record<"cell_type" | "sex_genetic" | "ancestry_genetic", StudyLabel[]> = { cell_type: [], sex_genetic: [], ancestry_genetic: [] };
  const rs = await db
    .prepare(`SELECT attr, value, ontology_id, n_samples FROM study_label WHERE gse_id = ? ORDER BY attr, n_samples DESC, value`)
    .bind(gse)
    .all<{ attr: keyof typeof out; value: string; ontology_id: string | null; n_samples: number }>()
    .catch(() => ({ results: [] as { attr: keyof typeof out; value: string; ontology_id: string | null; n_samples: number }[] }));
  for (const r of rs.results ?? []) if (out[r.attr]) out[r.attr].push({ value: r.value, ontology_id: r.ontology_id, n_samples: Number(r.n_samples) });
  return out;
}

function labelText(l: Record<string, StudyLabel[]>): string | null {
  const part = (k: string, name: string, n = 12) => (l[k]?.length ? `${name}: ${l[k].slice(0, n).map((x) => x.value).join(", ")}${l[k].length > n ? ` (+${l[k].length - n})` : ""}` : null);
  const parts = [part("cell_type", "cell types"), part("sex_genetic", "sex"), part("ancestry_genetic", "ancestry")].filter(Boolean);
  return parts.length ? `Called from the cells — ${parts.join("; ")}` : null;
}

async function getStudy(env: Env, args: Record<string, unknown>) {
  const id = typeof args.gse_id === "string" ? args.gse_id.trim().toUpperCase() : "";
  if (!GSE_RE.test(id)) return toolError("`gse_id` must be a GEO series accession like GSE178957.");
  const d = await loadStudy(env.DB, id);
  if (!d) return toolError(`${id} is not in the atlas. It may not be single-cell RNA-seq, or it has not been processed yet. Try search_datasets.`);

  const s1 = await getS1State(env.DB, id);
  const file = await fileRev(env.DB, id, s1?.study.rev ?? null);
  const newest = d.samples.reduce((m, x) => (String(x.last_updated ?? "") > m ? String(x.last_updated) : m), "");
  const rev = await combineRev([file?.rev, d.series.last_updated, newest, d.series.n_gsm_done, d.series.n_cells, d.series.usable_samples, d.series.bundle_bytes]);
  // A page of samples, a sample list or related studies is a different answer under the same rev: never answered as "unchanged".
  const firstPage = !args.sample_offset && !strArray(args.gsm_ids).length && args.include_related !== true;
  if (firstPage && knownRev(args) === rev) return toolResult(`${id} is unchanged since rev ${rev}.`, unchangedBody(id, rev));

  // Samples a page at a time (or the ones asked for), with the structured facts the study page shows for each.
  const wanted = new Set(strArray(args.gsm_ids).map((g) => g.trim().toUpperCase()).filter((g) => /^GSM\d+$/.test(g)));
  const offset = wanted.size ? 0 : Math.max(0, Math.floor(Number(args.sample_offset) || 0));
  const picked = wanted.size ? d.samples.filter((x) => wanted.has(x.gsm_id)) : d.samples.slice(offset, offset + MAX_SAMPLES_IN_STUDY);
  const samples = picked.map((s) => ({
    gsm_id: s.gsm_id,
    title: s.title ?? null,
    organism: s.organism_label,
    tissue: s.tissue ?? null,
    cell_type: s.cell_type ?? null,
    disease: s.disease ?? null,
    sex: s.sex ?? null,
    donor_id: s.donor_id ?? null,
    assay: (s.assay_family as string | null | undefined) ?? (s.protocol as string | null | undefined) ?? null,
    n_cells: s.n_cells,
    status: s.status_text,
    srr_ids: s.srr_ids,
    characteristics: s.characteristics,
    facts: s.facts,
  }));
  const nextOffset = !wanted.size && offset + picked.length < d.samples.length ? offset + picked.length : null;
  const [labels, authors, related] = await Promise.all([
    studyLabels(env.DB, id),
    env.DB.prepare(`SELECT authors, n_authors FROM gse_authors WHERE gse_id = ?`).bind(id).first<{ authors: string | null; n_authors: number | null }>().catch(() => null),
    args.include_related === true ? relatedStudies(env.DB, id).catch(() => null) : Promise.resolve(undefined),
  ]);

  const structured = {
    gse_id: d.series.id,
    rev,
    s1: s1 ? { format: "singlet-s1", rev: s1.study.rev, manifest_url: s1ManifestUrl(id), n_samples: s1.study.n_samples, bytes: s1.study.bytes, legacy_available: isLegacyAlive(s1.migration) } : null,
    title: d.series.title,
    abstract: d.series.abstract,
    organism: d.series.organism_label,
    organisms: d.meta?.organisms ?? [],
    tissues: d.meta?.tissue_groups ?? [],
    diseases: d.meta?.disease_groups ?? [],
    assays: d.meta?.assay_families ?? [],
    tissues_raw: d.meta?.tissues_raw ?? [],
    cell_types: d.meta?.cell_types_raw ?? [],
    year: d.meta?.year ?? null,
    n_samples_processed: d.series.n_gsm_done,
    n_samples_total: d.series.n_gsm_total,
    n_samples_failed: d.series.n_gsm_failed,
    n_cells: d.series.n_cells,
    conditions: d.conditions,
    conditions_label: d.conditions_label,
    has_bundle: !!d.series.bundle_url || !!d.series.s1,
    bundle_url: d.series.bundle_url,
    bundle_bytes: d.series.bundle_bytes,
    usable_samples: d.series.usable_samples,
    samples_in_file_assessed: d.series.assessed_samples,
    unusable_samples: d.series.unusable_gsm_ids,
    reference_mismatch: d.series.reference_mismatch,
    reference_build: d.series.reference_build,
    samples,
    samples_truncated: d.samples.length > samples.length,
    n_samples_listed: d.samples.length,
    sample_offset: offset,
    next_sample_offset: nextOffset,
    authors: authors?.authors ?? null,
    n_authors: authors?.n_authors ?? null,
    labels,
    completeness: d.completeness,
    annotation: d.annotation,
    ...(related !== undefined ? { related: related ?? [] } : {}),
    publications: d.publications,
    pubmed_ids: d.series.pubmed_ids,
    croissant_url: s1 ? `${SITE}/api/croissant/${d.series.id}` : null,
    study_url: `${SITE}/study/${d.series.id}`,
    geo_url: `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${d.series.id}`,
    ...LOADERS(d.series.id),
  };
  // The curated design and sample status, when the design tables exist and hold this study (absent on older databases).
  const extra = await studyDesignSummary(env.DB, id);
  const designLines = designText(extra.design, extra.status_counts);
  const more = [
    authors?.authors ? `Authors: ${authors.authors}` : null,
    labelText(labels),
    nextOffset != null ? `Samples ${fmt(offset + 1)}–${fmt(offset + picked.length)} of ${fmt(d.samples.length)} listed; sample_offset=${nextOffset} gives the next page.` : null,
    related?.length ? `Related: ${related.map((r) => `${r.gse_id} (${r.reason})`).join(", ")}` : null,
  ].filter(Boolean).join("\n");
  const text = [studyText(d), more, designLines].filter(Boolean).join("\n");
  return toolResult(text, extra.design || extra.status_counts ? { ...structured, design: extra.design, status_counts: extra.status_counts } : structured);
}

/** Content-Length of a public object (one HEAD), or null when it cannot be read. */
async function objectBytes(url: string): Promise<number | null> {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const n = Number(res.headers.get("Content-Length"));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

async function getDownloadUrl(env: Env, args: Record<string, unknown>) {
  const id = typeof args.gse_id === "string" ? args.gse_id.trim().toUpperCase() : "";
  if (!GSE_RE.test(id)) return toolError("`gse_id` must be a GEO series accession like GSE178957.");
  const row = await env.DB.prepare(
    `SELECT g.id, g.title, COALESCE((SELECT b.bytes FROM bundle_manifest b WHERE b.gse_id = g.id), g.r2_bundle_bytes) AS bundle_bytes,
            COALESCE(m.has_bundle, 0) AS has_bundle
       FROM gse g LEFT JOIN gse_meta m ON m.gse_id = g.id
      WHERE g.id = ? AND ${studyServedSql("g.id")}`
  )
    .bind(id)
    .first<{ id: string; title: string | null; bundle_bytes: number | null; has_bundle: number }>();
  if (!row) return toolError(`${id} is not in the atlas.`);
  const s1 = await getS1State(env.DB, id);
  if (s1) return s1DownloadUrl({ db: env.DB, waitUntil: () => undefined }, id, row.title, s1, args);
  const available = Number(row.has_bundle) === 1;
  const url = bundleUrl(id);
  // The size of the object as it is served now (the catalog's byte count can predate a repack); the catalog only as a fallback.
  const bytes = available ? ((await objectBytes(url)) ?? row.bundle_bytes) : null;
  const structured = {
    gse_id: id,
    title: row.title,
    available,
    url: available ? url : null,
    bytes,
    license: "CC0-1.0",
    ...LOADERS(id),
    curl: available ? `curl -L -O ${url}` : null,
  };
  const text = available
    ? `${id}: ${url}${bytes ? ` (${fmtBytes(bytes)})` : ""}\nCC0 — no account or key needed to download.\nPython: singlet.load("${id}")   R: load("${id}")`
    : `${id} is in the catalog but has no published files.`;
  return toolResult(text, structured);
}

async function getAtlasStats(env: Env, waitUntil: (p: Promise<unknown>) => void) {
  const s = await computeStats(env.DB);
  if (!s) return toolError("Stats are unavailable right now.");
  // The layers beyond gene counts, from the same 12-hour blob as /api/stats/layers (same key, so the two never disagree).
  const layers = await metaCached(env.DB, waitUntil, LAYER_STATS_KEY, LAYER_STATS_MAX_AGE_MS, () => computeLayerStats(env.DB)).catch(() => null);
  // Headline = the site-wide definition (home page, /about, /api/stats): what
  // is in the published files, usable samples only. Catalog numbers follow,
  // labelled as such.
  const text = [
    `In published files: ${fmt(s.studies_with_files)} studies · ${fmt(s.samples_in_files)} samples that passed QC · ${fmt(s.cells_in_files)} cells called`,
    `QC: ${fmt(s.qc.removed_samples)} failed samples removed and ${fmt(s.qc.low_qc_samples)} flagged low QC (left out of every count and of searches unless include_low_qc is set)`,
    `Catalog metadata: ${fmt(s.series_count)} studies · ${fmt(s.success_samples)} samples processed (of ${fmt(s.total_samples)} ingested) · ${fmt(s.species_count)} species`,
    s.avg_mapping_rate != null ? `Catalog means: mapping rate ${(s.avg_mapping_rate * 100).toFixed(1)}% · median genes per cell ${fmt(s.avg_median_genes)}` : null,
    s.failure_categories.length ? `Most common failure reasons: ${s.failure_categories.slice(0, 5).map((f) => `${f.value} (${fmt(f.count)})`).join(", ")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  return toolResult(text, { ...s, layers, croissant_url: `${SITE}/croissant.json`, as_of: new Date().toISOString() });
}

// ── Dispatcher ──────────────────────────────────────────────────────────────

interface CallContext {
  env: Env;
  request: Request;
  waitUntil: (p: Promise<unknown>) => void;
  auth: CredentialCheck | { ok: false; reason: "missing"; message: string };
  /** Who metered search is charged to: the key's owner, or the anonymous IP subject. */
  identity: Identity;
  /** /mcp/public: no account, read-only tools, vocabulary-only search, limited per address (publicRefusal). */
  pub: boolean;
}

/** _meta.quota on the public endpoint: nothing there is metered in AI tokens. */
function publicMeta(env: Env) {
  const perHour = Number.parseInt(env.MCP_PUBLIC_RATE_PER_HOUR ?? "", 10) || DEFAULT_PUBLIC_RATE_PER_HOUR;
  return { quota: { metered: false, public: true, calls_per_hour: perHour, note: `Public endpoint: read-only tools and vocabulary-only search, ${perHour} calls an hour per network address. Sign in at ${SITE}/mcp (free) to save cohorts and for the server's model readings.` } };
}

/** The public endpoint's limits: per salted address hash per hour, then all addresses together per day. The refusal text, or null. */
async function publicRefusal(ctx: CallContext): Promise<string | null> {
  const perHour = Number.parseInt(ctx.env.MCP_PUBLIC_RATE_PER_HOUR ?? "", 10) || DEFAULT_PUBLIC_RATE_PER_HOUR;
  if (!(await withinRate(ctx.env.DB, ctx.identity.subject, "mcp_public", perHour, 3_600_000))) {
    return `Rate limit: the public endpoint allows ${perHour} calls an hour per network address. Try again next hour, or sign in at ${SITE}/mcp (free).`;
  }
  const perDay = Number.parseInt(ctx.env.MCP_PUBLIC_DAILY_CAP ?? "", 10) || DEFAULT_PUBLIC_DAILY_CAP;
  if (!(await withinRate(ctx.env.DB, PUBLIC_ALL_SUBJECT, "mcp_public_all", perDay, 86_400_000))) {
    return `The public endpoint has reached its daily limit for all visitors. Try again tomorrow, or sign in at ${SITE}/mcp (free).`;
  }
  return null;
}

/** Product actions run in-process; failures come back as tool errors, not JSON-RPC errors. */
async function productTool(ctx: CallContext, meta: Record<string, unknown>, run: (p: ProductCtx) => Promise<unknown>): Promise<ToolResult> {
  const p: ProductCtx = { db: ctx.env.DB, origin: new URL(ctx.request.url).origin };
  try {
    const out = await run(p);
    return withQuota(toolResult(JSON.stringify(out), out), meta);
  } catch (e) {
    if (e instanceof ProductError) return toolError(e.message, { ...meta, error: e.code });
    throw e;
  }
}

async function callTool(ctx: CallContext, params: Record<string, unknown>) {
  const r = await callToolInner(ctx, params);
  if (!("result" in r) || !r.result) return r;
  const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
  return { result: withDataText(diet(r.result, args, ctx.env)) };
}

async function callToolInner(ctx: CallContext, params: Record<string, unknown>) {
  const name = typeof params.name === "string" ? params.name : "";
  let args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
  if (!ALL_TOOL_NAMES.has(name)) return { error: rpcError(null, -32602, `Unknown tool: ${name}`) };
  if (ctx.pub) {
    if (!PUBLIC_TOOL_NAMES.has(name)) {
      return { result: toolError(`${name} is not on the public endpoint: it saves to an account. Connect ${SITE}/mcp and sign in (free) to use it.`, { auth: "sign_in_required", tool: name, endpoint: `${SITE}/mcp` }) };
    }
    const refused = await publicRefusal(ctx);
    if (refused) return { result: toolError(refused, { error: "rate_limited", ...publicMeta(ctx.env) }) };
    await recordToolCall(ctx.env.DB, ctx.identity.subject, name);
    // The vocabulary reads every question here: no model is called for an anonymous caller.
    if (name === "search_datasets") args = { ...args, interpret: "vocabulary" };
    return runTool(ctx, name, args, publicMeta(ctx.env), false, null);
  }

  const hasKey = ctx.auth.ok;
  // A key that was sent but is wrong or revoked is always an error, whatever
  // the tool: silently downgrading it to anonymous would hide the mistake.
  if (!ctx.auth.ok && ctx.auth.reason !== "missing") {
    return { result: toolError(ctx.auth.message, { auth: ctx.auth.reason, account_url: ACCOUNT_URL }) };
  }
  if (!ctx.auth.ok) {
    return {
      result: toolError(
        `${name} needs a personal singlet.bio API key. Sign in at ${ACCOUNT_URL} (free), create a key under "API keys", then send it as \`Authorization: Bearer sk_live_…\` (or \`X-API-Key\`) with requests to ${SITE}/mcp. Calls are counted per key.`,
        { auth: "key_required", tool: name, account_url: ACCOUNT_URL, ...(await quotaMeta(ctx.env, null)) }
      ),
    };
  }
  const perMinute = Number.parseInt(ctx.env.MCP_RATE_PER_MIN ?? "", 10) || DEFAULT_MCP_RATE_PER_MIN;
  if (!(await withinRate(ctx.env.DB, ctx.identity.subject, "mcp", perMinute, 60_000))) {
    return {
      result: toolError(`Rate limit: this key may make ${perMinute} MCP calls a minute. Wait a few seconds and try again.`, {
        error: "rate_limited",
        retry_after_seconds: 60 - Math.floor((Date.now() % 60_000) / 1000),
      }),
    };
  }
  await recordToolCall(ctx.env.DB, ctx.identity.subject, name);
  return runTool(ctx, name, args, await quotaMeta(ctx.env, ctx.identity), hasKey, ctx.auth.userId);
}

/** Runs one tool once access and limits are settled. uid is null on the public endpoint (a link cohort opens with its token alone). */
async function runTool(ctx: CallContext, name: string, args: Record<string, unknown>, meta: Record<string, unknown>, hasKey: boolean, uid: string | null) {
  const db = { db: ctx.env.DB, waitUntil: ctx.waitUntil, data: (ctx.env as { SINGLET_DATA?: R2Bucket }).SINGLET_DATA };
  try {
    // Withdrawals: a withheld study or an excluded sample is answered as not found, and dropped from id lists.
    const alpha = await withdrawalToolArgs(ctx.env.DB, args);
    if (alpha.error) return { result: withQuota(toolError(alpha.error), meta) };
    args = alpha.args;
    switch (name) {
      case "search_datasets":
        return { result: await searchDatasets(ctx.env, ctx.identity, ctx.waitUntil, args, hasKey, ctx.pub ? meta : undefined) };
      case "get_study":
        return { result: withQuota(await getStudy(ctx.env, args), meta) };
      case "get_download_url":
        return { result: withQuota(await getDownloadUrl(ctx.env, args), meta) };
      case "get_atlas_stats":
        return { result: withQuota(await getAtlasStats(ctx.env, ctx.waitUntil), meta) };
      case "get_sample_qc":
        return { result: withQuota(await getSampleQc(db, args), meta) };
      case "list_bundle_files":
        return { result: withQuota(await listBundleFiles(db, args), meta) };
      case "get_modalities":
        return { result: withQuota(await getModalities(db, args), meta) };
      case "get_partial_download":
        return { result: withQuota(await getPartialDownload(db, args), meta) };
      case "export_manifest":
        return { result: withQuota(await exportManifest(ctx.env, ctx.waitUntil, args), meta) };
      case "find_matched_controls":
        return { result: withQuota(await findMatchedControls(db, args), meta) };
      case "compare_studies":
        return { result: withQuota(await compareStudies(db, args), meta) };
      case "assess_study":
        return { result: withQuota(await assessStudy(db, args), meta) };
      case "find_cells":
        return { result: withQuota(await findCells(db, args), meta) };
      case "slice_cells":
        return { result: withQuota(await sliceCells(db, args), meta) };
      case "resolve_features":
        return { result: withQuota(await resolveFeatures(db, args), meta) };
      case "search_cells":
        return { result: withQuota(await searchCellsTool(ctx.env, ctx.identity, ctx.waitUntil, args), meta) };
      case "list_cell_fields":
        return { result: withQuota(await cellFieldsTool(ctx.env, ctx.waitUntil, args), meta) };
      case "build_contrast":
        return { result: withQuota(await buildContrastTool(ctx.env, ctx.waitUntil, args), meta) };
      case "get_cells_page":
        return { result: withQuota(await cellsPageTool(ctx.env, ctx.request, ctx.identity, ctx.waitUntil, args), meta) };
      case "export_cells":
        return { result: withQuota(await exportCellsTool(ctx.env, ctx.identity, ctx.waitUntil, args), meta) };
      case "get_design":
        return { result: withQuota(await getDesign(ctx.env.DB, args), meta) };
      case "find_contrasts":
        return { result: withQuota(await findContrasts(ctx.env.DB, args), meta) };
      case "get_contrast":
        return { result: withQuota(await getContrast(ctx.env.DB, args), meta) };
      case "get_sample_status":
        return { result: withQuota(await getSampleStatus(ctx.env.DB, args), meta) };
      case "get_cohort": {
        // Every tool here already needs a key; a link cohort additionally opens with its share token.
        return { result: await productTool(ctx, meta, (p) => getCohort(p, uid, { id: args.id, token: args.token })) };
      }
      case "save_cohort": {
        if (!uid) return { result: toolError("save_cohort needs an account.", { auth: "sign_in_required" }) };
        const body = { name: args.name, notes: args.notes ?? "", visibility: args.visibility ?? "private", workspace_id: args.workspace_id ?? null, public_gse_ids: args.gse_ids };
        return { result: await productTool(ctx, meta, (p) => saveCohort(p, uid, body)) };
      }
      default:
        return { error: rpcError(null, -32602, `Unknown tool: ${name}`) };
    }
  } catch (e) {
    const id = requestId();
    console.error(`[${id}] mcp tool ${name}:`, e instanceof Error ? (e.stack ?? e.message) : String(e));
    return { result: toolError(`The atlas could not answer right now. Try again in a minute. (request ${id})`) };
  }
}

/** One mcp_calls row per tools/call, written after the response (_shared/mcp-calls.ts); never throws. */
function logCall(ctx: CallContext, params: Record<string, unknown>, r: Awaited<ReturnType<typeof callTool>>, started: number): void {
  try {
    const result = "result" in r ? (r.result as ToolResult | undefined) : undefined;
    const rpcErr = "error" in r && r.error ? (r.error as { error?: { message?: string } }).error : undefined;
    let error: string | null = null;
    if (rpcErr) error = rpcErr.message ?? "error";
    else if (result?.isError) {
      const code = typeof result._meta?.error === "string" ? result._meta.error : typeof result._meta?.auth === "string" ? result._meta.auth : "";
      const text = result.content?.[0]?.text ?? "";
      error = code ? `${code}: ${text}` : text || "error";
    }
    const id = ctx.identity;
    logMcpCall(ctx.env.DB, ctx.waitUntil, {
      at: started,
      subject: id.subject,
      userId: "userId" in id ? id.userId : null,
      endpoint: ctx.pub ? "public" : "mcp",
      clientId: id.kind === "oauth" ? id.clientId : null,
      userAgent: ctx.request.headers.get("User-Agent"),
      method: "tools/call",
      tool: typeof params.name === "string" ? params.name : "",
      args: params.arguments,
      ok: !error,
      error,
      ms: Date.now() - started,
      result,
      session: ctx.request.headers.get("Mcp-Session-Id"),
    });
  } catch {
    /* logging must never break a call */
  }
}

async function handleMessage(ctx: CallContext, msg: JsonRpcRequest): Promise<unknown | undefined> {
  const id = msg.id ?? null;
  const method = msg.method ?? "";
  const params = (msg.params ?? {}) as Record<string, unknown>;
  if (msg.jsonrpc !== "2.0" || typeof method !== "string" || !method) {
    return rpcError(id, -32600, "Invalid JSON-RPC 2.0 request");
  }
  const isNotification = msg.id === undefined;

  switch (method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = (PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : LATEST_PROTOCOL;
      return rpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
        serverInfo: SERVER_INFO,
        instructions: instructions(await s1ToolsVisible(ctx.env), dietEnabled(ctx.env), ctx.pub),
      });
    }
    case "notifications/initialized":
    case "notifications/cancelled":
    case "notifications/roots/list_changed":
      return undefined;
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: toolList({ s1: await s1ToolsVisible(ctx.env), diet: dietEnabled(ctx.env), pub: ctx.pub, design: await designToolsVisible(ctx.env) }) });
    case "tools/call": {
      const started = Date.now();
      const r = await callTool(ctx, params);
      logCall(ctx, params, r, started);
      if ("error" in r && r.error) return { ...r.error, id };
      return rpcResult(id, r.result);
    }
    case "resources/list":
      return rpcResult(id, { resources: RESOURCES });
    case "resources/templates/list":
      return rpcResult(id, { resourceTemplates: [] });
    case "resources/read": {
      // singlet://stats and singlet://vocab run aggregate queries over the catalog, so reading them
      // is a metered tool call like any other: it needs a key and counts against the per-key limit
      // (on the public endpoint, against the per-address limit).
      if (ctx.pub) {
        const refused = await publicRefusal(ctx);
        if (refused) return rpcError(id, -32002, refused);
      } else if (!ctx.auth.ok) return rpcError(id, -32001, `Reading resources needs a singlet.bio account: sign in when your client asks, or create an API key at ${ACCOUNT_URL}.`);
      const perMinute = Number.parseInt(ctx.env.MCP_RATE_PER_MIN ?? "", 10) || DEFAULT_MCP_RATE_PER_MIN;
      if (!ctx.pub && !(await withinRate(ctx.env.DB, ctx.identity.subject, "mcp", perMinute, 60_000))) {
        return rpcError(id, -32002, `Rate limit: ${perMinute} MCP calls a minute per key.`);
      }
      await recordToolCall(ctx.env.DB, ctx.identity.subject, "resources/read");
      const uri = typeof params.uri === "string" ? params.uri : "";
      const contents = await readResource(ctx.env, uri).catch(() => null);
      if (!contents) return rpcError(id, -32602, `Unknown resource: ${uri}`);
      return rpcResult(id, { contents: [contents] });
    }
    case "prompts/list":
      return rpcResult(id, { prompts: PROMPTS });
    case "prompts/get": {
      const name = typeof params.name === "string" ? params.name : "";
      const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, unknown>;
      if (!PROMPTS.some((p) => p.name === name)) return rpcError(id, -32602, `Unknown prompt: ${name}`);
      const built = promptMessages(name, args);
      if (!built) return rpcError(id, -32602, `Missing or invalid arguments for prompt: ${name}`);
      return rpcResult(id, built);
    }
    default:
      if (isNotification) return undefined;
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

async function authFor(env: Env, request: Request, waitUntil: (p: Promise<unknown>) => void): Promise<CallContext["auth"]> {
  // An API key in a header first, then an OAuth access token. A key in the URL (?key=) is not
  // accepted: URLs end up in logs and histories. Clients that can only take a URL sign in instead.
  const check = await checkCredential(env, request, waitUntil);
  return check ?? { ok: false, reason: "missing", message: keyMessage("unknown") };
}

/** Methods that need an account: without a credential they answer 401 so the client starts sign-in. */
const NEEDS_ACCOUNT = new Set(["initialize", "tools/call", "resources/read"]);

/**
 * The POST handler of /mcp, or with `pub` of /mcp/public (functions/mcp/public.ts). The public endpoint never answers 401: it ignores
 * credentials, serves every caller as the salted hash of their network address, lists and runs only the read-only tools, reads search
 * questions with the vocabulary alone and limits calls per address (publicRefusal). /mcp keeps its 401s so connectors start sign-in.
 */
export function mcpPostHandler(opts: { pub: boolean }): PagesFunction<Env> {
  return async ({ env, request, waitUntil }) => {
    configureS1(env);
    await ensureCatalogColumns(env.DB).catch(() => undefined);
    const version = (request.headers.get("MCP-Protocol-Version") ?? "").trim();
    const versionOk = !version || (PROTOCOL_VERSIONS as readonly string[]).includes(version);

    const declared = Number.parseInt(request.headers.get("Content-Length") ?? "", 10);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return json(rpcError(null, -32600, `Request body too large (limit ${MAX_BODY_BYTES} bytes)`), 413);
    }
    let payload: unknown;
    try {
      const text = await request.text();
      if (text.length > MAX_BODY_BYTES) return json(rpcError(null, -32600, `Request body too large (limit ${MAX_BODY_BYTES} bytes)`), 413);
      payload = JSON.parse(text);
    } catch {
      return json(rpcError(null, -32700, "Parse error: body must be JSON"), 400);
    }

    const messages = Array.isArray(payload) ? (payload as JsonRpcRequest[]) : [payload as JsonRpcRequest];
    if (!messages.length) return json(rpcError(null, -32600, "Empty batch"), 400);
    if (messages.length > MAX_BATCH) return json(rpcError(null, -32600, `Batch too large (limit ${MAX_BATCH} messages)`), 400);
    if (!versionOk && !messages.every((m) => m && typeof m === "object" && m.method === "initialize")) {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: `Unsupported MCP-Protocol-Version: ${version}. Supported: ${PROTOCOL_VERSIONS.join(", ")}` } }, 400);
    }

    if (opts.pub) {
      const identity: Identity = { kind: "anonymous", subject: await anonSubjectFromIp(clientIp(request)) };
      const auth = { ok: false as const, reason: "missing" as const, message: "" };
      return reply(payload, messages, { env, request, waitUntil, auth, identity, pub: true }, versionOk, version);
    }

    const issuer = issuerFor(request);
    const auth = await authFor(env, request, waitUntil);
    // A credential that was sent but is wrong, revoked or expired is an HTTP 401 for the
    // whole request, so a client with a stale key sees it at once instead of being served
    // as someone else, and an OAuth client knows to refresh.
    if (!auth.ok && auth.reason !== "missing") {
      return new Response(JSON.stringify(rpcError(null, -32001, auth.message)), {
        status: auth.reason === "unavailable" ? 503 : 401,
        headers: { ...JSON_HEADERS, "WWW-Authenticate": wwwAuthenticate(issuer, "invalid_token") },
      });
    }
    if (!auth.ok && messages.some((m) => m && typeof m === "object" && NEEDS_ACCOUNT.has(String(m.method)))) {
      const message = `Sign in to singlet.bio (free) when your MCP client asks, or send a personal API key from ${ACCOUNT_URL} as \`Authorization: Bearer sk_live_…\`.`;
      return new Response(JSON.stringify(rpcError(null, -32001, message, { auth: "sign_in_required", account_url: ACCOUNT_URL })), {
        status: 401,
        headers: { ...JSON_HEADERS, "WWW-Authenticate": wwwAuthenticate(issuer) },
      });
    }
    const identity: Identity = auth.ok ? credentialIdentity(auth) : { kind: "anonymous", subject: await anonSubjectFromIp(clientIp(request)) };
    return reply(payload, messages, { env, request, waitUntil, auth, identity, pub: false }, versionOk, version);
  };
}

async function reply(payload: unknown, messages: JsonRpcRequest[], ctx: CallContext, versionOk: boolean, version: string): Promise<Response> {
  const replies: unknown[] = [];
  for (const m of messages) {
    const rep = await handleMessage(ctx, m && typeof m === "object" ? m : {});
    if (rep !== undefined) replies.push(rep);
  }

  // Notifications only → 202 with no body.
  if (!replies.length) return new Response(null, { status: 202, headers: JSON_HEADERS });
  const body = Array.isArray(payload) ? replies : replies[0];
  return json(body, 200, { "MCP-Protocol-Version": versionOk ? version || "2025-03-26" : LATEST_PROTOCOL });
}

export const onRequestPost: PagesFunction<Env> = mcpPostHandler({ pub: false });

export function mcpGetHandler(opts: { pub: boolean }): PagesFunction<Env> {
  return async ({ env }) =>
    json(
      {
        name: SERVER_INFO.name,
        transport: "streamable-http",
        endpoint: opts.pub ? `${SITE}/mcp/public` : `${SITE}/mcp`,
        access: opts.pub ? "no account; read-only tools; vocabulary-only search; limited per network address" : "free account (sign-in or API key) for initialize and tools/call",
        protocol_versions: PROTOCOL_VERSIONS,
        tools: toolList({ s1: await s1ToolsVisible(env), diet: false, pub: opts.pub, design: await designToolsVisible(env) }).map((t) => t.name),
        docs: `${SITE}/docs/mcp`,
        note: "POST JSON-RPC 2.0 messages to this URL. Server-initiated streams are not offered.",
      },
      405,
      { Allow: "POST, OPTIONS" }
    );
}

export const onRequestGet: PagesFunction<Env> = mcpGetHandler({ pub: false });

export const onRequestDelete: PagesFunction<Env> = async () => new Response(null, { status: 405, headers: { ...JSON_HEADERS, Allow: "POST, OPTIONS" } });

export const onRequestOptions: PagesFunction<Env> = async () => new Response(null, { status: 204, headers: CORS_HEADERS });
