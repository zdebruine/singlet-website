/**
 * What a visitor can read or do on singlet.bio, and the MCP tool that does the same (docs/MCP-PARITY.md is the readable copy).
 *
 * `src/test/mcp-parity.test.ts` lists every public page route in src/App.tsx and every route file under functions/api, and fails when one is
 * in neither table below: a new public capability needs a tool, or a stated reason why the connector does not offer it. It also fails when a
 * tool named here is not on the server. Data only: nothing imports this at run time.
 */

export interface Capability {
  /** Short name, as in docs/MCP-PARITY.md. */
  id: string;
  /** What the visitor reads or does. */
  what: string;
  /** Page routes (as in src/App.tsx) and API routes (as the file path under functions/, without .ts) that serve it. */
  site: string[];
  /** The tools that give an assistant the same thing. */
  tools: string[];
  /** The tool arguments or result fields that carry it, when not obvious. */
  how?: string;
}

export type ExemptReason = "account" | "docs" | "operations" | "analysis" | "private" | "internal";

export interface Exempt {
  site: string[];
  reason: ExemptReason;
  note: string;
}

export const CAPABILITIES: Capability[] = [
  {
    id: "atlas-totals",
    what: "Headline totals (studies, samples, cells in published files) and the layers beyond gene counts",
    site: ["/", "/api/stats", "/api/stats/layers"],
    tools: ["get_atlas_stats"],
    how: "`layers` holds the per-layer study counts of /api/stats/layers",
  },
  {
    id: "study-search",
    what: "Find studies or samples from a question or filters, with why each matched",
    site: ["/search", "/ai-search", "/browse", "/api/search", "/api/nl-search", "/api/gse/index", "/api/gsm/index", "/api/explain"],
    tools: ["search_datasets"],
    how: "level study or sample; `why` per result (deterministic, where /api/explain asks a model)",
  },
  {
    id: "facet-counts",
    what: "Counts of studies per organism, tissue, disease, assay, cell type, label and sample type for the current filters",
    site: ["/api/facets"],
    tools: ["search_datasets"],
    how: "`facets: true`",
  },
  {
    id: "cell-search",
    what: "Count and locate cells by any metadata, with a breakdown by every field",
    site: ["/cells", "/api/cells/index", "/api/cells/atlas"],
    tools: ["search_cells", "get_cells_page", "list_cell_fields"],
  },
  { id: "cell-fields", what: "The cell metadata vocabulary", site: ["/api/cells/fields"], tools: ["list_cell_fields"] },
  { id: "cell-export", what: "The samples that hold matching cells, with Python and R code that filters them on the user's computer (the route answers 410 with the same plan)", site: ["/api/cells/export"], tools: ["export_cells"] },
  { id: "cell-slice", what: "Code that keeps selected cells of one sample on the user's computer; find_cells counts and locates them", site: ["/api/cells/slice"], tools: ["slice_cells", "find_cells"] },
  { id: "contrast", what: "Build a comparison between two groups of cells", site: ["/api/cells/contrast"], tools: ["build_contrast"] },
  {
    id: "study-page",
    what: "One study: title, abstract, authors, publications, organism, tissue, disease, assay, conditions, completeness, labels called from the cells, file and loaders",
    site: ["/study/:gse", "/series/:gseId", "/api/gse/[id]"],
    tools: ["get_study"],
    how: "`authors`, `labels`, `completeness`, `croissant_url` in the result",
  },
  {
    id: "study-samples",
    what: "Every sample of a study with its GEO characteristics, structured facts (tissue type, cell line, disease) and cells",
    site: ["/study/:gse", "/sample/:gsmId", "/api/gsm/[id]"],
    tools: ["get_study", "get_sample_status"],
    how: "get_study `sample_offset` pages past the first 60; `gsm_ids` picks samples",
  },
  { id: "related", what: "Related studies (same paper, or same organism, tissue and disease)", site: ["/api/gse/[id]/related"], tools: ["get_study", "find_matched_controls"], how: "get_study `include_related: true`" },
  { id: "design", what: "A study's curated design and its contrasts", site: ["/api/gse/[id]/design"], tools: ["get_design", "get_contrast"] },
  { id: "recurring-contrasts", what: "Contrasts that recur across studies", site: ["/contrasts"], tools: ["find_contrasts"] },
  {
    id: "explore",
    what: "One study drawn in the browser: genes that differ between its groups, a gene across cell types, cells per sample, slides and quality",
    site: ["/explore"],
    tools: ["get_contrast", "build_contrast", "export_cells", "search_cells", "get_sample_qc"],
    how: "the page tests in the visitor's browser; an assistant gets the groups, the counts (with `genes`, means and shares per cell type) and the quality behind the same figures, and runs the test itself",
  },
  { id: "sample-qc", what: "Per-sample QC and the gates each sample crossed", site: ["/api/bundle/[gse]/[action]"], tools: ["get_sample_qc", "assess_study"] },
  {
    id: "download",
    what: "A study's download link, what is in its files, one file of one sample by byte range, and what layers it holds",
    site: ["/api/bundle/[gse]/[action]", "/api/manifest"],
    tools: ["get_download_url", "list_bundle_files", "get_partial_download", "get_modalities", "resolve_features"],
  },
  {
    id: "cohort-manifest",
    what: "A download manifest for many studies (TSV, JSON, curl, wget, Python, R)",
    site: ["/api/cohort/manifest", "/api/cohort/resolve", "/api/manifest", "/api/croissant/studies.csv"],
    tools: ["export_manifest"],
  },
  {
    id: "croissant",
    what: "Croissant (ML dataset) metadata for the atlas, a study, a sample and a reference feature pack",
    site: ["/api/croissant/index", "/api/croissant/[id]", "/api/croissant/[id]/[gsm]", "/api/croissant/[id]/samples.csv", "/api/croissant/features/[pack]"],
    tools: ["get_study", "get_atlas_stats", "resolve_features"],
    how: "`croissant_url` in get_study (per study) and get_atlas_stats (the atlas); the features of a pack through resolve_features",
  },
  { id: "compare", what: "Compare studies side by side and find matched controls", site: ["/search"], tools: ["compare_studies", "find_matched_controls"] },
  { id: "cohort", what: "Open a saved cohort, and save one", site: ["/c/:id"], tools: ["get_cohort", "save_cohort"] },
];

export const EXEMPT: Exempt[] = [
  {
    site: ["/data", "/about", "/docs", "/docs/mcp", "/docs/search", "/docs/processing", "/docs/labels", "/known-issues", "/benchmarking", "/benchmarking/:capability", "/specs/splice-patterns", "/data-license", "/terms", "/privacy", "/brand", "/gpu-engine", "/plot-gallery", "/api/blog/latest"],
    reason: "docs",
    note: "Reading matter, not data. The server's instructions and tool descriptions carry what an assistant needs; the pages are public HTML.",
  },
  {
    site: ["/account", "/auth/callback", "/api/auth/me", "/api/auth/logout", "/api/keys", "/api/account/usage", "/api/connections", "/api/library"],
    reason: "account",
    note: "Sign-in, API keys, connected apps and the signed-in person's study folders are managed on the site. Usage is in each result's `_meta.quota`; the connector saves sets of studies as cohorts (save_cohort).",
  },
  {
    site: ["/api/usage", "/analyze", "/analyze/connect", "/api/workspace/[[path]]"],
    reason: "analysis",
    note: "The analysis workspace runs jobs on the person's own compute. The connector serves data and metadata, not analysis.",
  },
  {
    site: ["/api/product", "/api/projects/[id]", "/api/projects/[id]/[study]", "/api/projects/[id]/upload/[action]", "/api/projects/files/[id]"],
    reason: "private",
    note: "Private uploads and projects (off the site since 2026-12-14). Cohorts are covered by get_cohort and save_cohort.",
  },
  {
    site: ["/admin/analytics", "/admin/mcp", "/hpc-dashboard", "/campaign/:token", "/api/admin/analytics", "/api/admin/blog", "/api/admin/hpc", "/api/admin/mcp-calls", "/api/hpc/[[path]]", "/api/beta/progress", "/api/beta-signup"],
    reason: "operations",
    note: "Owner and operations pages.",
  },
  {
    site: ["/api/feedback", "/api/v", "/api/cells/authors", "/api/[[path]]", "/api/ingest/[table]", "/api/ingest/beta-catalog", "/api/ingest/export", "/api/ingest/annotations-check", "/api/ingest/hpc-ops", "/api/ingest/hpc", "/api/ingest/s1-delete", "/api/ingest/s1-design", "/api/ingest/s1-object", "/api/ingest/s1-publish", "/api/ingest/s1-status", "/api/ingest/s1-study", "/api/ingest/search-index", "/api/ingest/v2-study"],
    reason: "internal",
    note: "Feedback form, analytics beacon, catalog maintenance and ingest, and the API's 404 for unknown paths.",
  },
];
