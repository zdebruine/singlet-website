/**
 * MCP tools over cell search (./http.ts): search_cells (the /api/cells answer), and get_cells_page and export_cells, which return a plan:
 * the samples and studies that hold the matching cells, an estimated size, the study cap and Python / R code that loads them whole and
 * keeps the matching cells on the user's computer (./local-plan.ts; owner decision 2026-12-19). The server gathers and decodes no cells.
 * The answers carry a short text that quotes the computed numbers.
 */
import type { AppEnv, WaitUntil } from "../env";
import type { Identity } from "../identity";
import { fmt, toolError, toolResult, type ToolResult } from "../mcp-core";
import { cellSearchResponse, fieldsBody, loadInputs, parseCellRequest } from "./http";
import { FIELDS } from "./fields";
import { siteOrigin } from "../channel";
import { parseContrastRequest } from "./contrast";
import { contrastAnswer } from "./contrast-question";
import { localPlanText, planForRequest } from "./local-plan";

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
    title: "Plan: load the matching cells locally",
    description:
      "The samples and studies that hold the cells a search_cells filter matches, with cell counts per sample, an estimated size and the day's study cap, plus ready-to-run Python and R code that loads those samples whole (free) and keeps the matching cells on the user's own computer. The server sends no cells and decodes none. Run the code (or hand it to the user): `import singlet; adata = singlet.load([\"GSM…\", ...])`, then the filter on the cell columns (cell_type_path, sex_chrom, ancestry_hancestro, n_umi_exon, n_feat_exon). Same answer as export_cells.",
    inputSchema: {
      type: "object",
      properties: {
        where: WHERE_PROP,
        question: { type: "string", maxLength: 500 },
        include_low_qc: { type: "boolean", default: false },
        modalities: { type: "array", items: { type: "string" }, description: "counts (default), spliced, unspliced, splice_junctions, vdj." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Plan: load the matching cells locally", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "export_cells",
    title: "Plan: get matching cells with the singlet package",
    description:
      "Hand the user the cells a search_cells filter matches, as a plan: the samples (GSM) and studies (GSE) holding them with cell counts per sample, an estimated download size, the study cap (100 studies a day without an account, 1,000 with a free account) and ready-to-run Python and R code. The code downloads the whole sample files from data.singlet.bio (free) and keeps the matching cells on the user's computer; run it if you can run code (Claude Code, Codex, Cursor), or give it to the user. The server decodes no cells and builds no zip. Python: `pip install -U singlet`, `singlet.load([\"GSM…\"])`; R: `singlet::singlet_load(c(\"GSM…\"))`.",
    inputSchema: {
      type: "object",
      properties: {
        where: WHERE_PROP,
        question: { type: "string", maxLength: 500, description: "Plain English, read with the built-in vocabulary only. AND-ed with `where`." },
        include_low_qc: { type: "boolean", default: false },
        modalities: { type: "array", items: { type: "string" }, description: "counts (default), spliced, unspliced, splice_junctions, vdj." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Plan: get matching cells with the singlet package", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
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
    L.push("", "Next: export_cells with the same filter returns the plan: the samples and studies that hold these cells and Python and R code that loads them whole and keeps the matching cells on the user's computer.");
  }
  if (j.caveats?.length) L.push("", `Caveat: ${j.caveats[0]}`);
  if (j.basis) L.push(`Basis: ${j.basis.served}; cell index ${j.basis.index_version}, facts built ${j.basis.facts_built_at}.`);
  return L.join("\n");
}

/** get_cells_page and export_cells: the plan for the cells a filter matches (no cells are gathered or decoded here). */
export async function cellsPlanTool(env: AppEnv, identity: Identity, waitUntil: WaitUntil, args: Record<string, unknown>): Promise<ToolResult> {
  let p;
  try {
    const a = { ...args };
    // the old export_cells took one `modality`
    if (!a.modalities && typeof a.modality === "string" && a.modality !== "counts") a.modalities = [a.modality];
    p = toParsed(a);
  } catch (e) {
    return toolError(e instanceof Error ? e.message : String(e));
  }
  if (!p.query.where && !p.q) return toolError("Give `where` or `question` (the filter of search_cells).");
  try {
    const ans = await planForRequest(env, identity, waitUntil, p);
    if (!ans) return toolError("No cells match this filter. search_cells shows each filter's count and relaxations.");
    return toolResult(localPlanText(ans), ans.body, undefined, { textHasData: true });
  } catch (e) {
    return toolError(e instanceof Error ? e.message : String(e));
  }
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
