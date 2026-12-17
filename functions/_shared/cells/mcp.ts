/**
 * MCP tools over cell search (./http.ts): search_cells (the /api/cells answer), get_cells_page (one /api/cells/slice page) and
 * export_cells (a download link to the decoded cells, /api/cells/export, with per-cell-type gene means for a few genes: ./export.ts).
 * The answers are the endpoints' JSON, with a short text that quotes the computed numbers.
 */
import type { AppEnv, WaitUntil } from "../env";
import type { Identity } from "../identity";
import { fmt, fmtBytes, toolError, toolResult, type ToolResult } from "../mcp-core";
import { cellSearchResponse, fieldsBody, loadInputs, parseCellRequest, sliceResponse } from "./http";
import { FIELDS } from "./fields";
import { siteOrigin } from "../channel";
import { parseContrastRequest } from "./contrast";
import { contrastAnswer } from "./contrast-question";
import { callExport, exportBase, exportLink, overBudget, parseExportRequest, planExport } from "./export";

const FIELD_LIST = FIELDS.map((f) => `${f.name} (${f.level}${f.ontology ? `, ${f.ontology.join("/")}` : ""})`).join(", ");

const WHERE_PROP = {
  type: "object",
  description: `Filter. Flat form: {"cell_type": "T cell", "sex": "female", "tissue": ["lung"], "age_years": [18, 65], "not": {"disease": "cancer"}} (fields AND-ed, list values OR-ed, not_<field> negates). Tree form: {"and": [...]}, {"or": [...]}, {"not": {...}}, {"field": "cell_type", "any": ["CL:0000084"], "exact": false}. Ontology values are ids or labels and match every descendant. Fields: ${FIELD_LIST}.`,
};

export const CELL_TOOLS = [
  {
    name: "search_cells",
    title: "Search cells across the atlas",
    description:
      "Count and locate cells across the whole atlas by any supported metadata: per cell (Cell Ontology cell type, chromosomal sex, genetic ancestry, UMIs and genes), per sample (UBERON tissue, MONDO disease, HsapDv/MmusDv stage, age, recorded sex and ancestry, organism, assay, chemistry, donor status, perturbation_status (perturbed / control / none for observational studies; unknown is not control), perturbation_modality, sample kind, CELLxGENE tissue_type (tissue / organoid / primary cell culture / cell line), Cellosaurus cell_line, GDC tumor_sample_type (tumor / metastatic / adjacent normal ...), QC) and per study (GSE, year, publication). AND / OR / NOT; ontology terms match descendants. Give `where` (preferred: you are the language model, so write the filters yourself; values may be ontology ids, labels or synonyms, and unknown values are reported back), or `question` in plain English, which the server reads with its built-in vocabulary only (no model); the readings and any words it could not place are returned so you can turn them into `where`. list_cell_fields gives every field, its coverage and its top values. Answers: cells, studies and samples (most cells first), a breakdown by every other facet, the descendant terms each filter matched, and how to fetch the cells (get_cells_page). Answers from memory in tens of milliseconds, no model. Cell-type labels below lineage level are previews (agreement with authors' own labels, measured once on 16 studies of an earlier release and not yet remeasured on current samples: compartment 0.84, lineage 0.75, cell type 0.43, subtype 0.32).",
    inputSchema: {
      type: "object",
      properties: {
        where: WHERE_PROP,
        question: { type: "string", maxLength: 500, description: "Plain English, e.g. \"female CD8 T cells from lung cancer\". AND-ed with `where`." },
        include_low_qc: { type: "boolean", default: false },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 20, description: "Rows of the study and sample lists." },
        offset: { type: "integer", minimum: 0, default: 0 },
      },
      additionalProperties: false,
    },
    annotations: { title: "Search cells across the atlas", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_cells_page",
    title: "Fetch a page of matching cells",
    description:
      "One page (up to 10,000 cells, 10 studies) of the cells a search_cells filter matches: the cells as [GSM, [columns]], the byte ranges of their matrix chunks in each sample's file (HTTP Range on data.singlet.bio), and a body that streams them all in one POST to data.singlet.bio/s1/cidx/gather. Continue with `cursor`. Python: singlet.atlas.gather(page['cells']).",
    inputSchema: {
      type: "object",
      properties: {
        where: WHERE_PROP,
        question: { type: "string", maxLength: 500 },
        include_low_qc: { type: "boolean", default: false },
        page_cells: { type: "integer", minimum: 1, maximum: 10000, default: 5000 },
        cursor: { type: "string", description: "next_cursor of the previous page." },
        modalities: { type: "array", items: { type: "string" }, description: "counts (default), spliced, unspliced, splice_junctions, vdj." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Fetch a page of matching cells", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "export_cells",
    title: "Export matching cells as a download link",
    description:
      "Hand the user the cells a search_cells filter matches as a file: a plain HTTPS link (opens in a browser without an account) to a zip of matrix.mtx.gz, features.tsv.gz, barcodes.tsv.gz and obs.tsv.gz (10x layout, genes x cells, UMI counts summed to genes; opens with scanpy.read_10x_mtx or Seurat::Read10X) with each cell's type, sex, ancestry and its sample's tissue, disease and stage. The server decodes the cells; no code execution or singlet package is needed. One link holds one file (max_cells, default 2,000, at most 10,000 cells from at most 10 studies). Without `cursor` the file is a sample spread across the matching studies and samples (each study gets a floor, the rest in proportion to its matching cells; fixed seed, so the same call gives the same file), and the answer lists its cells per study. To take every matching cell instead, follow `next_cursor` / `next_link`: they walk all matching cells in accession order, a page per call (the first page holds the sampled cells again). With `genes` (up to 20) the answer also gives, computed now, each gene's mean count, mean counts per 10k and fraction of cells expressing it per cell type, so you can answer expression questions directly. Same `where` / `question` as search_cells.",
    inputSchema: {
      type: "object",
      properties: {
        where: WHERE_PROP,
        question: { type: "string", maxLength: 500, description: "Plain English, read with the built-in vocabulary only. AND-ed with `where`." },
        include_low_qc: { type: "boolean", default: false },
        genes: { type: "array", items: { type: "string" }, maxItems: 2000, description: "Gene symbols or Ensembl ids. Keeps only these genes in the file; with 20 or fewer, the answer carries per-cell-type means." },
        max_cells: { type: "integer", minimum: 1, maximum: 10000, default: 2000, description: "Cells per link (one page)." },
        modality: { type: "string", enum: ["counts", "spliced", "unspliced"], default: "counts", description: "counts = spliced + unspliced." },
        cursor: { type: "string", description: "next_cursor of the previous answer: the next page of the walk through every matching cell (accession order)." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Export matching cells as a download link", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "build_contrast",
    title: "Build a natural contrast from any two filters",
    description:
      "Two groups of cells, each a search_cells filter over any field (tissue, disease, cell type, sample_source, assay, perturbation_agent, design_level, contrast_group, donor_id, ...): where both groups occur in the same study (a within-study contrast, same lab and protocol) and where only one does (between studies). Give `b` too, or leave it out to have the best control used as `b`, or give the contrast in words as `question`. Returns per group cells, samples, donors and studies; `verdict` (supported, level within-study / between-study / none, and the reasons: fewer than 3 donors on a side, no study holding both, a control that does not state healthy or untreated cells); `design` (within, between, mixed or empty); the studies holding both, with filters restricted to them; `controls`, every control group A has, best first (rank; tier 1-7: the study's declared reference arm, its curated design reference, a vehicle or non-targeting control, the same donor's other samples, healthy donors, adjacent normal, a cross-study covariate match), each with `where`, `why`, `states` (what the control says its cells are: healthy donors, untreated or vehicle, the declared reference arm, adjacent normal; null when it says none, and then it is listed last and never suggested), `match` (same_study, tissue, assay, age, sex, each 0-1; ranked by same study first, then tier, then those), `confounds`, cells, samples, donors, studies and its design against A (with `b` given these are the alternatives to it; a control with no cells is listed last); `suggested_control`, the first of them, when `b` was left out; `confounds`, what the comparison as returned is confounded with, as {id, severity, note} with id study, vehicle_exposure, donor_pool or donor_status_unreliable; `donor_pairing`: within_study (donors the authors recorded with samples in both groups, and filters limiting both groups to them) and cross_study, always {available: false, status: \"unavailable\"} because no donor-identity key joins studies; a matched control for between-study groups; the curated contrasts the studies already hold (as ready filters); and what else differs between the groups. Every returned filter can be sent back unchanged: a list longer than 100 values comes split over an `or` of leaves, and a filter that would pass the 48-leaf limit is left out (null, or the control is not listed). Pass the filters to search_cells, get_cells_page, export_cells or back to build_contrast. The Python and R clients call the same endpoint (singlet.contrast / singlet::contrast). No model.",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", description: "The contrast in words instead of filters (\"IPF vs healthy lung fibroblasts\", \"Alzheimer's microglia with age-matched controls\"), read by the same vocabulary reader as search_cells' question, with no model. The reading is returned under `reading` and named in `notes`; words it could not place are listed there." },
        balance: { type: "array", items: { type: "string", enum: ["sex", "age_band", "donor"] }, description: "Even the groups out on these: each field's strata on both sides and filters keeping the strata both hold (`balance`). Read from the question when it says \"balanced by sex\" or \"age-matched\"." },
        a: { ...WHERE_PROP, description: "Group A (the case). " + WHERE_PROP.description },
        b: { ...WHERE_PROP, description: "Group B (the reference). Leave out to have the control of A suggested. Same syntax as a." },
        scope: { type: "string", enum: ["any", "within", "between"], description: "within: only studies holding both groups; between: list single-group studies too (default any)." },
        names: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2, description: "Names of the two groups (default A, B)." },
        include_low_qc: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Studies listed (default 50)." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Build a natural contrast", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "list_cell_fields",
    title: "List the cell-search vocabulary",
    description:
      "Every field search_cells and get_cells_page accept: its level (cell / sample / study), ontology, how much of the served atlas carries a value (coverage) and its most common values. Read it before writing `where` yourself. No model.",
    inputSchema: { type: "object", properties: { fields: { type: "array", items: { type: "string" }, description: "Only these fields (default: all)." } }, additionalProperties: false },
    annotations: { title: "List the cell-search vocabulary", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

function toParsed(args: Record<string, unknown>) {
  const body: Record<string, unknown> = {};
  if (args.where !== undefined) body.where = args.where;
  if (typeof args.question === "string") body.q = args.question;
  for (const k of ["include_low_qc", "limit", "offset", "page_cells", "cursor", "modalities"]) if (args[k] !== undefined) body[k] = args[k];
  // MCP callers bring their own model: `question` is read with the vocabulary only; words it cannot place are returned to the caller
  body.ai = false;
  return parseCellRequest(new URL(`${siteOrigin()}/api/cells`), body);
}

export async function searchCellsTool(env: AppEnv, identity: Identity, waitUntil: WaitUntil, args: Record<string, unknown>): Promise<ToolResult> {
  let p;
  try {
    p = toParsed(args);
  } catch (e) {
    return toolError(e instanceof Error ? e.message : String(e));
  }
  if (!p.query.where && !p.q) return toolError("Give `where` or `question`. GET https://singlet.bio/api/cells/fields lists every field.");
  const res = await cellSearchResponse(env, identity, waitUntil, p);
  const j = (await res.json()) as Record<string, any>;
  if (res.status !== 200) return toolError(j.message ?? "Cell search could not answer.", j);
  return toolResult(searchCellsText(j), j, undefined, { textHasData: true });
}

const ROWS_IN_TEXT = 50;
const FACET_VALUES = 6;
const term = (x: { id?: string | null; value: string; label?: string }) =>
  x.label && x.id && x.label !== x.id ? `${x.label} (${x.id})` : (x.label ?? x.value);

/**
 * The text of a search_cells answer. Many MCP clients (the Anthropic API's MCP connector among them) pass only the text content to the
 * model, so the text carries the answer itself: what was matched and how, the study and sample lists, the facet breakdowns, what the
 * filters cannot see (samples with no value for a sample-level field), the relaxations of an empty answer and the next calls.
 */
export function searchCellsText(j: Record<string, any>): string {
  const L: string[] = [];
  const t = j.totals ?? {};
  L.push(`${fmt(t.cells)} cells in ${fmt(t.samples)} samples of ${fmt(t.studies)} studies match.`);
  if (j.question) {
    const r = (j.question.readings ?? []).map((x: any) => `${x.negated ? "NOT " : ""}${x.field} = ${(x.labels ?? x.values ?? []).join(" or ")} (from "${x.text}")`);
    L.push(`Question read as: ${r.join("; ") || "nothing"}.${j.question.unparsed?.length ? ` Not understood: ${j.question.unparsed.join(", ")}.` : ""}`);
  }
  if (j.filters?.length) {
    L.push("", "Filters (ontology terms include their descendants unless exact):");
    for (const f of j.filters) {
      const vals = (f.values ?? []).map((v: any) => (v.labels?.length ? v.labels.map((l: string, k: number) => `${l} (${v.ids?.[k] ?? v.value})`).join(" / ") : v.value)).join(" or ");
      const contrib = (f.contributing ?? []).slice(0, 5).map((c: any) => `${term(c)} ${fmt(c.cells)}`).join(", ");
      L.push(`- ${f.field} [${f.level}] = ${vals}${f.exact ? " (exact)" : f.terms_covered ? `, ${fmt(f.terms_covered)} terms covered` : ""}${contrib ? `; most cells from: ${contrib}` : ""}`);
    }
  }
  const gaps = (j.unmapped ?? []).filter((u: any) => u.samples > 0);
  if (gaps.length) {
    L.push("", "Coverage gaps (these samples have no value for the field, so they can never match it, and always pass a NOT on it):");
    for (const u of gaps) L.push(`- ${u.field}: ${fmt(u.samples)} served samples (${Math.round(100 * u.samples_share)}%) and ${fmt(u.cells)} cells (${Math.round(100 * u.cells_share)}%) have no ${u.field}.`);
    L.push("  If a study you expect is missing, check it with get_study; GEO text may name a tissue or disease the catalog has not mapped.");
  }
  if (j.row_scan) {
    const rs = j.row_scan;
    L.push("", rs.error ? `Per-cell range filter could not be counted: ${rs.error}` : `Per-cell ranges (row scan): ${fmt(rs.cells)} cells pass them${rs.complete === false ? " (partial scan)" : ""}. ${rs.note ?? ""}`);
  }
  if (j.relaxations?.length) {
    L.push("", "Nothing matches. Each filter alone, and the query without it:");
    for (const r of j.relaxations) L.push(`- ${r.filter}: alone ${fmt(r.alone)} cells; without it ${fmt(r.without)} cells`);
  }
  const studies = (j.studies ?? []) as any[];
  if (studies.length) {
    const off = j.query?.offset ?? 0;
    L.push("", `Studies (${off + 1}-${off + Math.min(studies.length, ROWS_IN_TEXT)} of ${fmt(t.studies)}, most cells first): gse_id, cells, samples`);
    for (const s of studies.slice(0, ROWS_IN_TEXT)) L.push(`${s.gse_id}\t${s.cells}\t${s.samples}`);
  }
  const samples = (j.samples ?? []) as any[];
  if (samples.length) {
    const off = j.query?.offset ?? 0;
    L.push("", `Samples (${off + 1}-${off + Math.min(samples.length, ROWS_IN_TEXT)} of ${fmt(t.samples)}, most cells first): gsm_id, gse_id, cells`);
    for (const s of samples.slice(0, ROWS_IN_TEXT)) L.push(`${s.gsm_id}\t${s.gse_id}\t${s.cells}`);
    if ((j.query?.offset ?? 0) + samples.length < (t.samples ?? 0)) L.push(`More: pass offset=${off + samples.length} (limit up to 200).`);
  }
  const facets = Object.entries(j.facets ?? {}).filter(([, v]) => Array.isArray(v) && v.length) as [string, any[]][];
  if (facets.length) {
    L.push("", `Breakdown of the matching cells by facet (top ${FACET_VALUES}; "unknown" = not recorded):`);
    for (const [name, vals] of facets) {
      const top = vals.slice(0, FACET_VALUES).map((v) => `${term(v)} ${fmt(v.cells)}${v.samples != null ? ` (${fmt(v.samples)} samples)` : ""}`);
      L.push(`- ${name}: ${top.join("; ")}${vals.length > FACET_VALUES ? `; +${vals.length - FACET_VALUES} more` : ""}`);
    }
  }
  if (j.cell_type_lineage?.length) L.push("", `Cell-type lineage of the matching cells: ${j.cell_type_lineage.slice(0, 10).map((v: any) => `${term(v)} ${fmt(v.cells)}`).join("; ")}`);
  if (t.cells) {
    L.push("", `Next: get_cells_page with the same filter returns the cells as [GSM, [columns]] and the byte ranges of their matrix chunks (filtered ${j.slice?.filtered ?? "by the cell index"}). HTTP: ${j.slice?.url ?? ""}`);
  }
  if (j.caveats?.length) L.push("", `Caveat: ${j.caveats[0]}`);
  if (j.basis) L.push(`Basis: ${j.basis.served}; cell index ${j.basis.index_version}, facts built ${j.basis.facts_built_at}.`);
  return L.join("\n");
}

/** The text of a get_cells_page answer: the cells, the byte ranges and the cursor, so a text-only client can fetch and continue. */
export function cellsPageText(j: Record<string, any>): string {
  const L: string[] = [];
  L.push(`${fmt(j.page?.cells)} cells from ${j.page?.samples} samples (${fmt(j.progress?.samples_done)} of ${fmt(j.progress?.samples_total)} samples done): ${fmtBytes(j.bytes)} in ${j.requests} ranged reads.`);
  if (j.next_cursor) L.push(`More: pass cursor="${j.next_cursor}".`);
  const cells = (j.cells ?? []) as [string, number[]][];
  if (cells.length) {
    L.push("", "Cells as [GSM, matrix columns] (a column is the cell's row in the sample's cells table):");
    for (const [g, cols] of cells.slice(0, 40)) L.push(`${g}: ${cols.length} cells, columns ${JSON.stringify(cols.length > 60 ? cols.slice(0, 60) : cols)}${cols.length > 60 ? ` ... (+${cols.length - 60}; all in structuredContent.cells)` : ""}`);
    if (cells.length > 40) L.push(`... ${cells.length - 40} more samples.`);
  }
  if (j.python) L.push("", "Python (fetches every page):", j.python);
  return L.join("\n");
}


export async function cellsPageTool(env: AppEnv, request: Request, identity: Identity, waitUntil: WaitUntil, args: Record<string, unknown>): Promise<ToolResult> {
  let p;
  try {
    p = toParsed(args);
  } catch (e) {
    return toolError(e instanceof Error ? e.message : String(e));
  }
  if (!p.query.where && !p.q) return toolError("Give `where` or `question`.");
  const res = await sliceResponse(env, request, waitUntil, p, identity);
  const j = (await res.json()) as Record<string, any>;
  if (res.status !== 200) return toolError(j.message ?? "Could not page the cells.", j);
  return toolResult(cellsPageText(j), j);
}

export async function cellFieldsTool(env: AppEnv, waitUntil: WaitUntil, args: Record<string, unknown>): Promise<ToolResult> {
  const b = fieldsBody(await loadInputs(env, waitUntil)) as { fields: Record<string, any>[]; unavailable: unknown; syntax: Record<string, string> };
  const want = Array.isArray(args.fields) ? new Set(args.fields.map(String)) : null;
  const fields = want ? b.fields.filter((f) => want.has(f.name)) : b.fields;
  const L: string[] = ["Cell-search fields (ontology fields match a term and every descendant; values are ids, labels or synonyms):"];
  for (const f of fields) {
    const cov = f.coverage ? ` coverage ${f.coverage.samples_share != null ? `${Math.round(100 * f.coverage.samples_share)}% of samples` : ""}${f.coverage.cells_share != null ? `${f.coverage.samples_share != null ? ", " : ""}${Math.round(100 * f.coverage.cells_share)}% of cells` : ""};` : "";
    const top = Array.isArray(f.top_values) ? f.top_values.slice(0, 8).map((v: any) => (v.label && v.id ? `${v.label} (${v.id})` : (v.label ?? v.value))).join(", ") : "";
    L.push(`- ${f.name} [${f.level}${f.ontology ? `, ${f.ontology.join("/")}` : ""}]:${cov} ${f.description ?? ""}${top ? ` Top: ${top}.` : ""}`);
  }
  L.push("", `Syntax: ${b.syntax.flat}`, `Tree form: ${b.syntax.tree}`);
  return toolResult(L.join("\n"), { ...b, fields }, undefined, { textHasData: true });
}

/** Genes up to which export_cells computes the per-cell-type summary inline. */
export const SUMMARY_GENES = 20;

export async function exportCellsTool(env: AppEnv, identity: Identity, waitUntil: WaitUntil, args: Record<string, unknown>): Promise<ToolResult> {
  let er;
  try {
    const body: Record<string, unknown> = {};
    if (args.where !== undefined) body.where = args.where;
    if (typeof args.question === "string") body.q = args.question;
    for (const k of ["include_low_qc", "genes", "max_cells", "modality", "cursor"]) if (args[k] !== undefined) body[k] = args[k];
    body.ai = false;
    er = parseExportRequest(new URL(exportBase()), body);
  } catch (e) {
    return toolError(e instanceof Error ? e.message : String(e));
  }
  if (!er.p.query.where && !er.p.q) return toolError("Give `where` or `question` (the filter of search_cells).");
  let plan;
  try {
    plan = await planExport(env, identity, waitUntil, er, null);
  } catch (e) {
    return toolError(e instanceof Error ? e.message : String(e));
  }
  let pg = plan.page;
  const opts = { include_low_qc: er.p.query.include_low_qc, genes: er.genes, maxCells: er.maxCells, modality: er.modality };
  if (!pg.cells.length)
    return toolError(pg.progress.cells_total ? "This page is past the last one: the export is complete." : "No cells match this filter. search_cells shows each filter's count and relaxations.", { progress: pg.progress });
  // the Worker's plan (cells, bytes, caps) before the link is handed out
  let dry = await callExport(env, null, identity, { ...plan.body, format: "mtx", dry_run: true });
  if (dry.status === 413 && plan.sampling && (await overBudget(dry))) {
    // as the link does when opened (exportResponse): the same cells from fewer studies and samples
    try {
      plan = await planExport(env, identity, waitUntil, er, null, false, null, true);
    } catch (e) {
      return toolError(e instanceof Error ? e.message : String(e));
    }
    pg = plan.page;
    dry = await callExport(env, null, identity, { ...plan.body, format: "mtx", dry_run: true });
  }
  const dj = (await dry.json().catch(() => ({}))) as Record<string, any>;
  if (!dry.ok) return toolError(`The export cannot be built as asked: ${dj.message ?? `HTTP ${dry.status}`}${dry.status === 413 ? " Pass a smaller max_cells." : ""}`, dj);
  const link = exportLink(plan.where, { ...opts, cursor: er.p.cursor });
  const next = pg.next_cursor ? exportLink(plan.where, { ...opts, cursor: pg.next_cursor }) : null;
  let summary: Record<string, any> | null = null;
  let summaryError: string | null = null;
  if (er.genes && er.genes.length <= SUMMARY_GENES) {
    const res = await callExport(env, null, identity, { ...plan.body, format: "summary" });
    const j = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (res.ok) summary = j;
    else summaryError = j.message ?? `HTTP ${res.status}`;
  }
  const out = {
    link,
    format: "zip: matrix.mtx.gz, features.tsv.gz, barcodes.tsv.gz, obs.tsv.gz, manifest.json, README.txt",
    page: pg.page,
    progress: pg.progress,
    next_cursor: pg.next_cursor,
    next_link: next,
    plan: dj.plan ?? null,
    query: { where: plan.where, include_low_qc: er.p.query.include_low_qc, genes: er.genes, max_cells: er.maxCells, modality: er.modality },
    samples: pg.cells.map(([g, c]) => ({ gsm_id: g, gse_id: pg.objects.find((o) => o.gsm_id === g)?.gse_id ?? null, cells: c.length })),
    ...(plan.sampling ? { sampling: plan.sampling } : {}),
    ...(summary ? { summary } : {}),
    ...(summaryError ? { summary_error: summaryError } : {}),
    summary_link: er.genes?.length ? exportLink(plan.where, { ...opts, cursor: er.p.cursor, format: "summary" }) : null,
  };
  return toolResult(exportCellsText(out), out, undefined, { textHasData: true });
}

/** The text of an export_cells answer: the link first, what it holds, how to open it, and the gene summary when one was computed. */
export function exportCellsText(j: Record<string, any>): string {
  const L: string[] = [];
  const pg = j.page ?? {};
  const pr = j.progress ?? {};
  const studies = new Set((j.samples ?? []).map((s: any) => s.gse_id)).size;
  const what = j.query?.genes?.length ? `${j.query.genes.length} requested genes` : "every gene";
  const counts = j.query?.modality && j.query.modality !== "counts" ? `${j.query.modality} UMI counts` : "UMI counts (spliced + unspliced)";
  L.push(`Download (opens in a browser, no account needed): ${j.link}`);
  const sp = j.sampling as { studies?: Record<string, number> } | undefined;
  if (sp) {
    const per = Object.entries(sp.studies ?? {}).map(([g, n]) => `${g} ${fmt(n)}`);
    L.push(
      `It holds ${fmt(pg.cells)} cells sampled across ${fmt(studies)} studies and ${fmt(pg.samples)} samples (${fmt(pr.cells_total)} cells in ${fmt(pr.samples_total)} samples match in all), ${what}, ${counts}. Cells per study: ${per.join(", ") || "none"}. The server builds the zip when the link is opened (seconds to a minute) from ${fmtBytes(j.plan?.bytes)} of the samples' files.`
    );
    if (j.next_link) L.push(`Every matching cell instead, page by page in accession order (the first page holds these cells again): ${j.next_link}`);
  } else {
    L.push(
      `It holds ${fmt(pg.cells)} cells from ${fmt(pg.samples)} samples of ${fmt(studies)} studies (${fmt(pr.cells_total)} cells match in all${j.next_link ? `; this is one page: ${fmt(pr.samples_done)} of ${fmt(pr.samples_total)} samples so far` : ""}), ${what}, ${counts}. The server builds the zip when the link is opened (seconds to a minute) from ${fmtBytes(j.plan?.bytes)} of the samples' files.`
    );
    if (j.next_link) L.push(`Next page: ${j.next_link}`);
  }
  L.push("", `Files: ${j.format}. Python (singlet 1.4.12 or later): adata = singlet.read_cells("<file>.zip"). R: singlet::read_cells("<file>.zip"). scanpy.read_10x_mtx and Seurat::Read10X open the unzipped folder.`);
  const smp = (j.samples ?? []) as any[];
  L.push(`Samples in this ${sp ? "file" : "page"}: ${smp.slice(0, 30).map((s) => `${s.gsm_id} (${s.gse_id}) ${s.cells}`).join(", ")}${smp.length > 30 ? ", ..." : ""}`);
  const s = j.summary;
  if (s) {
    L.push("", `Expression in these ${fmt(s.cells)} cells by cell type (mean UMI count / mean counts per 10k / % of cells expressing):`);
    const genes = (s.genes ?? []) as { id: string; symbol: string }[];
    L.push(["cell type", "cells", ...genes.map((g) => g.symbol || g.id)].join("\t"));
    for (const g of (s.groups ?? []).slice(0, 25)) {
      L.push([g.cell_type, g.cells, ...g.genes.map((x: any) => `${x.mean.toFixed(2)} / ${x.mean_cp10k.toFixed(1)} / ${Math.round(100 * x.frac_expressing)}%`)].join("\t"));
    }
    if ((s.groups ?? []).length > 25) L.push(`... ${s.groups.length - 25} more cell types (structuredContent.summary).`);
    if (s.missing_genes?.length) L.push(`Not found in the reference: ${s.missing_genes.join(", ")}.`);
    L.push("Cell-type labels below lineage level are previews (agreement with authors' own labels, measured once on 16 studies of an earlier release and not yet remeasured on current samples: compartment 0.84, lineage 0.75, cell type 0.43, subtype 0.32).");
  } else if (j.summary_error) L.push("", `The gene summary could not be computed: ${j.summary_error}`);
  else if (j.query?.genes?.length) L.push("", `Per-cell-type means of these genes (JSON): ${j.summary_link}`);
  return L.join("\n");
}

export async function buildContrastTool(env: AppEnv, waitUntil: WaitUntil, args: Record<string, unknown>): Promise<ToolResult> {
  let j: Record<string, any>;
  try {
    const req = parseContrastRequest(new URL(`${siteOrigin()}/api/cells/contrast`), args);
    const inputs = await loadInputs(env, waitUntil);
    if (!req.a && !req.question) throw new Error("Give `a` (a filter) or `question` (the contrast in words).");
    j = contrastAnswer(req, inputs.idx, inputs.facts) as unknown as Record<string, any>;
  } catch (e) {
    return toolError(e instanceof Error ? e.message : String(e));
  }
  return toolResult(contrastText(j), j, undefined, { textHasData: true });
}

/** The text of a build_contrast answer: the numbers quoted as computed, and the filters to call next. */
export function contrastText(j: Record<string, any>): string {
  const L: string[] = [];
  const [a, b] = j.groups;
  const side = (g: any) => `${g.name}: ${fmt(g.cells)} cells in ${fmt(g.samples)} samples${g.donors !== undefined ? ` from ${fmt(g.donors)} recorded donors` : ""} of ${fmt(g.studies)} studies.`;
  L.push(`${side(a)} ${side(b)}`);
  if (j.verdict) L.push(`Verdict: ${j.verdict.supported ? `supported, ${j.verdict.level}` : "the design cannot support this comparison"}.${j.verdict.reasons.length ? ` ${j.verdict.reasons.join(" ")}` : ""}`);
  if (j.suggested_control) L.push(`${b.name} was suggested: ${j.suggested_control.why}. Filter: ${JSON.stringify(j.suggested_control.where)}`);
  const w = j.within_study;
  const design = { within: "Every study holding a group holds both: a within-study contrast.", between: "No study holds both groups: a between-study contrast, so correct for study.", mixed: "Some studies hold both groups.", empty: "One group matches no cells." }[j.design as string];
  L.push("", design ?? "");
  if (w.studies) {
    L.push(`Within study: ${fmt(w.studies)} studies, ${fmt(w.a.cells)} vs ${fmt(w.b.cells)} cells.`);
    for (const r of w.rows.slice(0, 15)) L.push(`- ${r.gse_id}: ${fmt(r.a.cells)} cells in ${r.a.samples} samples vs ${fmt(r.b.cells)} cells in ${r.b.samples} samples`);
    if (w.where) L.push(`Within-study filters: a = ${JSON.stringify(w.where.a)}; b = ${JSON.stringify(w.where.b)}`);
  }
  const bt = j.between_study;
  if (bt.a_only_studies || bt.b_only_studies) L.push(`Only one group: ${fmt(bt.a_only_studies)} studies with ${a.name} only (${fmt(bt.a.cells)} cells), ${fmt(bt.b_only_studies)} with ${b.name} only (${fmt(bt.b.cells)} cells).`);
  if (j.matched_control) L.push(`Matched control: ${j.matched_control.why}. Filter: ${JSON.stringify(j.matched_control.where)}`);
  if (j.confounds?.length) L.push(`Confounded with: ${j.confounds.map((c: any) => `${c.id} (${c.severity})`).join(", ")}.`);
  if (j.controls?.length) {
    L.push("", `Controls for ${a.name}, best first (rank, tier; pass \`where\` as b):`);
    for (const c of j.controls.slice(0, 8)) {
      const conf = c.confounds?.length ? `; confounded with ${c.confounds.map((x: any) => x.id).join(", ")}` : "";
      L.push(`- ${c.rank}. tier ${c.tier} (${c.tier_name}): ${c.why}; ${c.states ? `states ${c.states}` : "states neither healthy nor untreated"}; ${c.match ? `${Math.round(100 * c.match.same_study)}% in ${a.name}'s studies;` : ""} ${fmt(c.cells)} cells in ${fmt(c.samples)} samples, ${fmt(c.donors ?? 0)} donors, ${fmt(c.studies)} studies; ${c.design} against ${a.name}${conf}. where = ${JSON.stringify(c.where)}`);
    }
  }
  for (const p of j.balance ?? []) {
    L.push("", `Balance by ${p.field.replace("_", " ")}: ${p.note}`);
    for (const x of p.strata) L.push(`- ${x.value}: ${a.name} ${fmt(x.a.samples)} samples, ${fmt(x.a.donors)} donors; ${b.name} ${fmt(x.b.samples)} samples, ${fmt(x.b.donors)} donors`);
    if (p.where) L.push(`Filters: a = ${JSON.stringify(p.where.a)}; b = ${JSON.stringify(p.where.b)}`);
  }
  const dp = j.donor_pairing;
  if (dp) {
    L.push("", `Donor pairing within study: ${dp.within_study.note}`);
    if (dp.within_study.where) L.push(`Paired filters: a = ${JSON.stringify(dp.within_study.where.a)}; b = ${JSON.stringify(dp.within_study.where.b)}`);
    L.push(`Donor pairing across studies: ${dp.cross_study.status}. ${dp.cross_study.reason}`);
  }
  if (j.curated?.length) {
    L.push("", "Curated contrasts in these studies (test vs reference; pass `where` as a and b):");
    for (const c of j.curated.slice(0, 10)) L.push(`- ${c.contrast_id}: ${c.label}; ${fmt(c.test.cells)} vs ${fmt(c.reference.cells)} cells. a = ${JSON.stringify(c.where.a)}, b = ${JSON.stringify(c.where.b)}`);
  }
  if (j.differences?.length) {
    L.push("", "Also differs between the groups:");
    for (const d of j.differences) L.push(`- ${d.field}: ${a.name} ${d.a.map((x: any) => `${x.label} ${Math.round(100 * x.share)}%`).join(", ")}; ${b.name} ${d.b.map((x: any) => `${x.label} ${Math.round(100 * x.share)}%`).join(", ")}${d.common ? `. Keep only ${d.common.label} in both to even it out.` : "."}`);
  }
  for (const n of j.notes ?? []) L.push(n);
  return L.join("\n");
}
