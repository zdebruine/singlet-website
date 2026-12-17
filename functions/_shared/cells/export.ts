/**
 * Cell export: the cells of a cell search as decoded files behind one plain link (GET /api/cells/export), and the per-cell-type gene
 * summary the MCP tool `export_cells` quotes. The data Worker decodes the cells (`POST data.singlet.bio/s1/cidx/export`,
 * workers/data/src/export.ts) and this route pipes the zip through, with each sample's facts (tissue, disease, stage, ...) added to the
 * cell table.
 *
 *   GET /api/cells/export?where=<JSON>&q=...&include_low_qc=1&genes=CD8A,GZMB&max_cells=2000&modality=counts&cursor=...&format=mtx|summary
 *
 * Which cells: without a cursor, `max_cells` cells sampled across the matching studies and samples (./spread.ts: a floor per study,
 * the rest in proportion to matching cells, fixed seed), and manifest.json's provenance.sampling (the summary's `sampling`) says so,
 * with the cells per study. Its `next` link starts the walk through every matching cell: with a cursor the file is that page of
 * /api/cells/slice (./slice.ts, samples in accession order), and its `next` the page after.
 *
 * `sampling=uniform` (what the site's download asks for, ./uniform.ts): every matching cell equally likely, no floor per study, from at
 * most 10 studies per file; `after` continues the same draw (the previous file's X-Export-Draw-Next), `total_cells` says how many
 * cells the whole download holds and `download_studies` how many studies it draws from (at most 50).
 *
 * Groups: `groups=[{"name": "IPF", "where": {...}}, {"name": "Healthy", "where": {...}}]` (GET JSON or POST body, 1 to
 * MAX_EXPORT_GROUPS) puts a sample of every group into one zip, each spread across the group's own studies: one matrix for all of
 * them, `max_cells` per group (the file's 10,000-cell cap is shared, so each group gives at most 10,000 / groups). manifest.json's
 * provenance.groups says which cells are in which group (`cells`: GSM -> matrix columns), with each group's filter, its matching totals
 * and its cells per study. The site adds a `group` column to obs.tsv.gz from it (src/lib/group-bundle.ts).
 *
 * No account is needed to open a link, up to LIMITS.downloadCells.signedOut cells in the whole download (`total_cells`). With the Pages
 * secret CIDX_INTERNAL_SECRET (the data Worker's), the Worker counts the request against whoever opened it (../usage.ts) rather than
 * against the site, and answers with X-Usage-Percent.
 */
import { siteOrigin } from "../channel";
import { chemistryLabel } from "../chemistry";
import { CORS_HEADERS } from "../cors";
import type { AppEnv, WaitUntil } from "../env";
import type { CellIndex } from "./atlas-index";
import type { Identity } from "../identity";
import { s1Url } from "../s1-urls";
import { chargeLater, SITE_COST_MICROS, trustedHeaders } from "../usage";
import { assertQuestionUnderstood, loadInputs, parseCellRequest, readQuestion, type Inputs, type ParsedRequest } from "./http";
import { parseCellQuestion } from "./nl";
import { canonicalWhere, cellPushdown, joinOf, parseWhere, QueryError, rowScanWhere, runCellQuery, type CellQuery, type CellSearchResult, type Expr } from "./query";
import { DONOR_STATUS, TISSUE_TYPES, TUMOR_SAMPLE_TYPES, type SampleFacts } from "./sample-facts";
import { cellLineOf, CULTURED_CELL } from "./cell-lines";
import { PAGE_CELLS_MAX, slicePage, startCursor, type SlicePage } from "./slice";
import { BALANCED_RULE, SPREAD_RULE, SPREAD_SEED, spreadCells, type SpreadGroupInput, type SpreadResult, type SpreadSample } from "./spread";
import { parseStudies, parseTotal, UNIFORM_RULE, UNIFORM_SEED, uniformCells } from "./uniform";

export const EXPORT_DEFAULT_CELLS = 2000;
export const exportBase = () => `${siteOrigin()}/api/cells/export`;
const MODALITIES = ["counts", "spliced", "unspliced"];

export interface ExportRequest {
  p: ParsedRequest;
  genes: string[] | null;
  maxCells: number;
  modality: string;
  format: "mtx" | "summary";
  /** Named filters exported together (one matrix, a group per cell); null for the usual one filter. */
  groups: ExportGroup[] | null;
  /** "spread" (the default: ./spread.ts) or "uniform" (./uniform.ts: every matching cell equally likely; what the site asks for) */
  sampling: "spread" | "uniform" | "balanced";
  /** uniform: the previous file's X-Export-Draw-Next, to continue the same draw */
  after: string | null;
  /** cells of the whole download this file belongs to (the site's chain of files) */
  total: number | null;
  /** studies the whole download draws from, at most DOWNLOAD_STUDIES */
  studies: number | null;
}

export interface ExportGroup {
  name: string;
  where: Expr;
}

export const MAX_EXPORT_GROUPS = 8;

/** `groups` as given (a JSON string or an array) into named, parsed filters with distinct names. */
export function parseGroups(raw: unknown): ExportGroup[] | null {
  if (raw === undefined || raw === null || raw === "") return null;
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      throw new QueryError("`groups` is a JSON list of {name, where}.");
    }
  }
  if (!Array.isArray(v) || v.length === 0) throw new QueryError("`groups` is a JSON list of {name, where}.");
  if (v.length > MAX_EXPORT_GROUPS) throw new QueryError(`At most ${MAX_EXPORT_GROUPS} groups in one export.`);
  const taken = new Set<string>();
  return v.map((g, i) => {
    const o = (g ?? {}) as { name?: unknown; where?: unknown };
    const where = parseWhere(o.where ?? null);
    if (!where) throw new QueryError(`Group ${i + 1} has no \`where\` filter.`);
    const base = (typeof o.name === "string" ? o.name.replace(/[\t\r\n]+/g, " ").trim().slice(0, 80) : "") || `Group ${i + 1}`;
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    taken.add(name);
    return { name, where };
  });
}

export function parseExportRequest(url: URL, body: Record<string, unknown> | null): ExportRequest {
  const p = parseCellRequest(url, body);
  const get = (k: string): unknown => (body && body[k] !== undefined ? body[k] : (url.searchParams.get(k) ?? undefined));
  const g = get("genes");
  const genes = (Array.isArray(g) ? g.map(String) : typeof g === "string" ? g.split(/[,\s|]+/) : [])
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 2000);
  const mc = Number(get("max_cells"));
  const maxCells = Number.isFinite(mc) && mc >= 1 ? Math.min(PAGE_CELLS_MAX, Math.floor(mc)) : EXPORT_DEFAULT_CELLS;
  const modality = String(get("modality") ?? "counts").toLowerCase();
  if (!MODALITIES.includes(modality)) throw new QueryError(`modality is one of ${MODALITIES.join(", ")} (gene counts only).`);
  const format = String(get("format") ?? "mtx");
  if (format !== "mtx" && format !== "summary") throw new QueryError("format is mtx (a zip of 10x-style files) or summary (JSON).");
  const groups = parseGroups(get("groups"));
  if (groups && format !== "mtx") throw new QueryError("Groups are exported as files (format=mtx).");
  const sampling = String(get("sampling") ?? "spread");
  if (sampling !== "spread" && sampling !== "uniform" && sampling !== "balanced") throw new QueryError("sampling is spread (the default), balanced (the same number of cells from each study) or uniform.");
  if (sampling === "balanced" && (groups || p.cursor)) throw new QueryError("A balanced sample is one filter without a cursor.");
  if (sampling === "uniform" && (groups || p.cursor)) throw new QueryError("A uniform sample is one filter without a cursor (continue it with `after`).");
  const a = get("after");
  const after = sampling === "uniform" && typeof a === "string" && a ? a : null;
  const total = parseTotal(get("total_cells"));
  if (total !== null && maxCells > total) throw new QueryError("max_cells is more than the download's total_cells.");
  const studies = parseStudies(get("download_studies"));
  return { p: { ...p, pageCells: maxCells }, genes: genes.length ? genes : null, maxCells, modality, format, groups, sampling, after, total, studies };
}

/** The link for a filter (canonical where), the same options, and a cursor. */
export function exportLink(where: Expr | null, o: { include_low_qc?: boolean; genes?: string[] | null; maxCells?: number; modality?: string; cursor?: string | null; format?: string }): string {
  const u = new URLSearchParams();
  if (where) u.set("where", canonicalWhere(where));
  if (o.include_low_qc) u.set("include_low_qc", "1");
  if (o.genes?.length) u.set("genes", o.genes.join(","));
  if (o.maxCells && o.maxCells !== EXPORT_DEFAULT_CELLS) u.set("max_cells", String(o.maxCells));
  if (o.modality && o.modality !== "counts") u.set("modality", o.modality);
  if (o.format && o.format !== "mtx") u.set("format", o.format);
  if (o.cursor) u.set("cursor", o.cursor);
  return `${exportBase()}?${u}`;
}

async function hash8(s: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h).slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const TAXON: Record<string, string> = {
  "Homo sapiens": "NCBITaxon:9606",
  "Mus musculus": "NCBITaxon:10090",
  "Rattus norvegicus": "NCBITaxon:10116",
  "Macaca mulatta": "NCBITaxon:9544",
  "Danio rerio": "NCBITaxon:7955",
};
/**
 * Stated ancestry as CELLxGENE's self-reported ethnicity, which takes HANCESTRO's terms for what people say and not its terms for genetic
 * ancestry. "White" and "Caucasian" (HANCESTRO:0005) have no such term that does not also say where somebody lives, so they stay "unknown"
 * there and in words in `ancestry_stated`.
 */
const ETHNICITY: Record<string, [string, string]> = {
  "HANCESTRO:0016": ["HANCESTRO:0568", "African American"],
  "HANCESTRO:0014": ["HANCESTRO:0612", "Hispanic or Latin"],
  "HANCESTRO:0008": ["HANCESTRO:0847", "Asian"],
  "HANCESTRO:0588": ["HANCESTRO:0588", "Jewish Israeli"],
};

/**
 * Per-sample columns for the cell table, from the sample facts (the same terms search_cells filters on), named as in CELLxGENE's schema
 * where it has the column: <name> and <name>_ontology_term_id, several terms joined by " || ", "unknown" and "na" for ethnicity.
 */
export function sampleColumns(facts: SampleFacts, gsms: string[]): Record<string, Record<string, string | number | null>> {
  const want = new Map<number, string>();
  for (const g of gsms) {
    const si = facts.index.get(g);
    if (si !== undefined) want.set(si, g);
  }
  const out: Record<string, Record<string, string | number | null>> = {};
  for (const [si, g] of want) {
    out[g] = {
      organism: facts.vocab.organism[facts.organism[si]] ?? null,
      organism_ontology_term_id: TAXON[facts.vocab.organism[facts.organism[si]]] ?? null,
      // the EFO term below takes its place where the sample has one
      assay: facts.vocab.assay[facts.assay[si]] ?? null,
      assay_stated: facts.vocab.assay[facts.assay[si]] ?? null,
      chemistry: facts.vocab.chemistry[facts.chemistry[si]] ?? null,
      chemistry_label: chemistryLabel(facts.vocab.chemistry[facts.chemistry[si]]) || null,
      age_years: facts.age[si],
      donor_status: facts.donor_status[si] ? DONOR_STATUS[facts.donor_status[si] - 1] : null,
      tissue_type: facts.tissue_type[si] ? TISSUE_TYPES[facts.tissue_type[si] - 1] : null,
      tumor_sample_type: facts.tumor_sample_type[si] ? TUMOR_SAMPLE_TYPES[facts.tumor_sample_type[si] - 1] : null,
      is_primary_data: "True",
    };
  }
  for (const attr of ["tissue", "disease", "development_stage", "cell_line", "assay", "ancestry"]) {
    const terms = facts.termSamples.get(attr) ?? new Map<string, number[]>();
    const per = new Map<number, string[]>();
    for (const [term, list] of terms) for (const si of list) if (want.has(si)) (per.get(si) ?? per.set(si, []).get(si)!).push(term);
    for (const [si, g] of want) {
      const t = (per.get(si) ?? []).sort();
      const labels = t.map((x) => facts.labels[x] ?? x).join(" || ") || null;
      if (attr !== "ancestry") {
        if (labels || attr !== "assay") out[g][attr] = labels;
        out[g][`${attr}_ontology_term_id`] = t.join(" || ") || null;
        continue;
      }
      const none = out[g].tissue_type === "cell line" || out[g].organism !== "Homo sapiens" ? "na" : "unknown";
      const said = t.every((x) => ETHNICITY[x]) ? t.map((x) => ETHNICITY[x]).sort((a, b) => (a[0] < b[0] ? -1 : 1)) : [];
      out[g].ancestry_stated = labels;
      out[g].self_reported_ethnicity = said.map((x) => x[1]).join(" || ") || none;
      out[g].self_reported_ethnicity_ontology_term_id = said.map((x) => x[0]).join(" || ") || none;
    }
  }
  for (const attr of ["donor_id", "suspension_type", "genotype", "time_point", "perturbation_agent", "perturbation_dose", "perturbation_duration"]) {
    const per = new Map<number, string[]>();
    for (const [v, list] of Object.entries(facts.sets?.[attr] ?? {})) for (const si of list) if (want.has(si)) (per.get(si) ?? per.set(si, []).get(si)!).push(attr === "donor_id" ? v : (facts.set_labels?.[v] ?? v));
    for (const [si, g] of want) out[g][attr] = (per.get(si) ?? []).sort().join(" || ") || null;
  }
  return out;
}

/**
 * The cell type of every cell of each cell-line sample among these: its line (name, Cellosaurus id) or "cultured cell" (CL:0000010),
 * as cell search gives them (./cell-lines). The data Worker reads the labeller's calls from the files and puts these in their place.
 */
export function cellLineTypes(facts: SampleFacts, gsms: string[]): Record<string, { label: string; id: string }> {
  const lines = cellLineOf(facts);
  const out: Record<string, { label: string; id: string }> = {};
  for (const g of new Set(gsms)) {
    const si = facts.index.get(g);
    const term = si === undefined ? undefined : lines.get(si);
    if (term) out[g] = { id: term, label: term === CULTURED_CELL ? "cultured cell" : (facts.labels[term] ?? term) };
  }
  return out;
}

export interface PlannedExport {
  where: Expr | null;
  page: SlicePage;
  name: string;
  body: Record<string, unknown>;
  inputs: Inputs;
  /** how the cells were chosen, for a file without a cursor (null for a page of the walk in accession order) */
  sampling: Record<string, unknown> | null;
  /** uniform: the cursor that continues the draw (X-Export-Draw-Next), null when every matching cell was drawn */
  drawNext?: string | null;
}

/**
 * Each filter's matching samples as spreadCells takes them. One file holds one reference, so only the organism with the most matching
 * cells (over every filter) is drawn from.
 */
export function spreadInputs(filters: { where: Expr | null; result: CellSearchResult }[], idx: CellIndex, facts: SampleFacts): { groups: SpreadGroupInput[]; organism: string | null } {
  const join = joinOf(idx, facts);
  const byOrg = new Map<number, number>();
  for (const f of filters) f.result.perSample.forEach((c, si) => c > 0 && byOrg.set(facts.organism[si], (byOrg.get(facts.organism[si]) ?? 0) + c));
  const org = [...byOrg.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
  const groups = filters.map((f) => {
    const push = cellPushdown(f.where, idx, facts);
    const samples: SpreadSample[] = [];
    f.result.perSample.forEach((c, si) => {
      if (c > 0 && facts.organism[si] === org) samples.push({ si, gsm: facts.gsm[si], gse: facts.gse[si], cells: c, budget: push ? c : Math.max(c, join.siCells[si]), size: Math.max(c, join.siCells[si]) });
    });
    return { where: f.where, push, samples };
  });
  return { groups, organism: org === undefined ? null : (facts.vocab.organism[org] ?? null) };
}

/** What a file says about how its cells were chosen (manifest.json provenance.sampling, the summary's `sampling`). */
export function samplingNote(spread: SpreadResult[], organism: string | null, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const studies: Record<string, number> = {};
  for (const g of spread) for (const [gse, n] of Object.entries(g.studies)) studies[gse] = (studies[gse] ?? 0) + n;
  return {
    method: "spread across studies",
    rule: SPREAD_RULE,
    seed: SPREAD_SEED,
    organism,
    studies_in_file: Object.keys(studies).length,
    samples_in_file: new Set(spread.flatMap((g) => g.cells.map((c) => c[0]))).size,
    studies: Object.fromEntries(Object.entries(studies).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))),
    index_requests: spread.reduce((n, g) => n + g.requests, 0),
    ...extra,
  };
}

/** A sampled file's cells in the shape of a slice page (what exportResponse and the MCP tool read). */
function sampledPage(where: Expr | null, q: CellQuery, r: CellSearchResult, idx: CellIndex, cells: [string, number[]][], gse: Record<string, string>, expected: number, next: string | null, filtered: "index" | "here", ms: number): SlicePage {
  const n = cells.reduce((k, [, c]) => k + c.length, 0);
  return {
    query: { where: canonicalWhere(where), include_low_qc: q.include_low_qc },
    page: { samples: cells.length, studies: new Set(cells.map(([g]) => gse[g])).size, cells: n, expected_cells: expected, complete_samples: false },
    progress: { samples_done: cells.length, samples_total: r.totals.samples, cells_total: r.totals.cells },
    cells,
    objects: cells.map(([g, c]) => ({ gsm_id: g, gse_id: gse[g] ?? "", url: "", n_cells: c.length, ranges: [] })),
    bytes: 0,
    requests: 0,
    gather: { url: s1Url("s1/cidx/gather"), body: { version: idx.version, cells } },
    filtered,
    next_cursor: next,
    index_version: idx.version,
    ms: { cells: ms, plan: 0 },
  };
}

/**
 * The cells of a file and the data Worker's export body. Without a cursor the file is a sample spread across the matching studies
 * and samples (./spread.ts); with one it is that page of the walk through every matching cell in accession order (./slice.ts). A
 * sample's `next` is the start of that walk (null when the sample already holds every matching cell).
 */
export async function planExport(env: AppEnv, identity: Identity, waitUntil: WaitUntil, er: ExportRequest, authorization: string | null, viaModel = false, request: Request | null = null, narrow = false): Promise<PlannedExport> {
  const inputs = await loadInputs(env, waitUntil);
  let where = er.p.query.where;
  if (er.p.q) {
    // the link reads its question with the vocabulary only (no model call, so opening a link is free and repeatable)
    const nl = viaModel ? await readQuestion(env, identity, waitUntil, er.p, inputs) : parseCellQuestion(er.p.q, inputs.idx, inputs.facts);
    assertQuestionUnderstood(er.p.q, nl, !!er.p.query.where);
    where = nl.where && where ? { and: [nl.where, where] } : (nl.where ?? where);
  }
  const query: CellQuery = { ...er.p.query, where, offset: 0 };
  const r = runCellQuery(query, inputs.idx, inputs.facts);
  rowScanWhere(where, inputs.idx, inputs.facts, []); // refuses ranges the index cannot apply
  const headers = workerHeaders(env, request, identity);
  let page: SlicePage;
  let sampling: Record<string, unknown> | null = null;
  let drawNext: string | null = null;
  if (er.p.cursor) {
    page = await slicePage(query, r, inputs.idx, inputs.facts, { pageCells: er.maxCells, cursor: er.p.cursor, modalities: null, authorization, headers });
  } else if (er.sampling === "uniform") {
    const t0 = Date.now();
    const sp = spreadInputs([{ where, result: r }], inputs.idx, inputs.facts);
    const g = sp.groups[0];
    const res = await uniformCells(g.samples, er.maxCells, er.after, where, g.push, inputs.idx, inputs.facts, { headers });
    const got = res.cells.reduce((n, [, c]) => n + c.length, 0);
    drawNext = res.next;
    const gse = Object.fromEntries(g.samples.map((s) => [s.gsm, s.gse]));
    page = sampledPage(where, query, r, inputs.idx, res.cells, gse, er.maxCells, null, g.push ? "index" : "here", Date.now() - t0);
    sampling = {
      method: "uniform",
      rule: UNIFORM_RULE,
      seed: UNIFORM_SEED,
      organism: sp.organism,
      cells: got,
      studies_in_file: Object.keys(res.studies).length,
      samples_in_file: res.cells.length,
      studies: Object.fromEntries(Object.entries(res.studies).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))),
      continues: !!er.after,
      ...(er.total ? { download_cells: er.total } : {}),
      ...(er.studies ? { download_studies: er.studies } : {}),
      cells_matching: r.totals.cells,
    };
  } else {
    const t0 = Date.now();
    const sp = spreadInputs([{ where, result: r }], inputs.idx, inputs.facts);
    const [res] = await spreadCells(sp.groups, er.maxCells, inputs.idx, inputs.facts, { headers, narrow, balanced: er.sampling === "balanced" });
    const got = res.cells.reduce((n, [, c]) => n + c.length, 0);
    const next = got >= r.totals.cells ? null : await startCursor(query, inputs.idx);
    const gse = Object.fromEntries(res.plan.samples.map((s) => [s.gsm, s.gse]));
    page = sampledPage(where, query, r, inputs.idx, res.cells, gse, res.plan.quota, next, sp.groups[0].push ? "index" : "here", Date.now() - t0);
    sampling = samplingNote([res], sp.organism, {
      ...(er.sampling === "balanced" ? { method: "balanced across studies", rule: BALANCED_RULE } : {}),
      cells: got,
      studies_matching: r.totals.studies,
      samples_matching: r.totals.samples,
      cells_matching: r.totals.cells,
      next: next ? "`next` starts the walk through every matching cell in accession order, file by file; it holds this file's cells again." : null,
    });
  }
  const name = `singlet_cells_${await hash8(canonicalWhere(where) + "|" + query.include_low_qc + "|" + (er.genes ?? []).join(",") + (er.sampling === "balanced" ? "|balanced" : er.sampling === "uniform" ? "|uniform" : ""))}${er.p.cursor ? `_${await hash8(er.p.cursor)}` : er.after ? `_${await hash8(er.after)}` : ""}`;
  const gsms = page.cells.map((c) => c[0]);
  const body = {
    version: page.index_version,
    cells: page.cells,
    ...(er.genes ? { genes: er.genes } : {}),
    modality: er.modality,
    format: er.format,
    name,
    samples: sampleColumns(inputs.facts, gsms),
    cell_types: cellLineTypes(inputs.facts, gsms),
    provenance: {
      where: where ? JSON.parse(canonicalWhere(where)) : null,
      question: er.p.q,
      include_low_qc: query.include_low_qc,
      cursor: er.p.cursor,
      page: page.page,
      progress: page.progress,
      ...(sampling ? { sampling } : {}),
      link: exportLink(where, { include_low_qc: query.include_low_qc, genes: er.genes, maxCells: er.maxCells, modality: er.modality, cursor: er.p.cursor }),
      next: page.next_cursor ? exportLink(where, { include_low_qc: query.include_low_qc, genes: er.genes, maxCells: er.maxCells, modality: er.modality, cursor: page.next_cursor }) : null,
      facts_built_at: inputs.facts.built_at,
      release_policy: inputs.facts.policy,
    },
  };
  return { where, page, name, body, inputs, sampling, drawNext };
}

/** What the export of one group took: its filter, how many cells match it, and the cells drawn from it. */
export interface GroupPage {
  name: string;
  where: Expr;
  matching: { cells: number; samples: number; studies: number };
  /** [GSM, matrix columns] */
  cells: [string, number[]][];
  /** GSM -> GSE */
  gse: Record<string, string>;
  /** samples the group drew from (its share of the file's samples) */
  samples_drawn?: number;
}

/** Cells each group gives when `groups` share one file. */
export const perGroupCells = (maxCells: number, groups: number): number => Math.max(1, Math.min(maxCells, Math.floor(PAGE_CELLS_MAX / Math.max(1, groups))));

/**
 * The groups' cells as one cell list (a cell in two groups is listed once) and the provenance that says which cells belong to which
 * group, with each group's cells per study. Pure: the planning is in planGroupExport.
 */
export function mergeGroupPages(pages: GroupPage[]): { cells: [string, number[]][]; groups: Record<string, unknown>[]; overlap: number } {
  const all = new Map<string, Set<number>>();
  let listed = 0;
  const groups = pages.map((g) => {
    const cells: Record<string, number[]> = {};
    const studies: Record<string, number> = {};
    let n = 0;
    for (const [gsm, cols] of g.cells) {
      cells[gsm] = [...(cells[gsm] ?? []), ...cols];
      n += cols.length;
      const gse = g.gse[gsm] ?? "";
      studies[gse] = (studies[gse] ?? 0) + cols.length;
      const s = all.get(gsm) ?? all.set(gsm, new Set()).get(gsm)!;
      for (const c of cols) s.add(c);
    }
    listed += n;
    const sorted = Object.fromEntries(Object.entries(studies).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
    return { name: g.name, where: JSON.parse(canonicalWhere(g.where)), matching: g.matching, exported_cells: n, ...(g.samples_drawn !== undefined ? { samples_in_file: g.samples_drawn } : {}), studies: sorted, cells };
  });
  const cells = [...all.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([gsm, s]): [string, number[]] => [gsm, [...s].sort((a, b) => a - b)]);
  const unique = cells.reduce((n, [, c]) => n + c.length, 0);
  return { cells, groups, overlap: listed - unique };
}

/** Every group's cells, each a sample spread across the group's own studies (./spread.ts), merged into one data Worker export body. */
export async function planGroupExport(env: AppEnv, identity: Identity, waitUntil: WaitUntil, er: ExportRequest, authorization: string | null, request: Request | null = null, narrow = false): Promise<PlannedExport> {
  void authorization;
  const inputs = await loadInputs(env, waitUntil);
  const groups = er.groups ?? [];
  const per = perGroupCells(er.maxCells, groups.length);
  const t0 = Date.now();
  const results = groups.map((g) => {
    const query: CellQuery = { ...er.p.query, where: g.where, offset: 0 };
    const r = runCellQuery(query, inputs.idx, inputs.facts);
    rowScanWhere(g.where, inputs.idx, inputs.facts, []);
    return { where: g.where, result: r };
  });
  const sp = spreadInputs(results, inputs.idx, inputs.facts);
  const spread = await spreadCells(sp.groups, per, inputs.idx, inputs.facts, { headers: workerHeaders(env, request, identity), narrow });
  const pages: GroupPage[] = groups.map((g, i) => {
    const t = results[i].result.totals;
    return {
      name: g.name,
      where: g.where,
      matching: { cells: t.cells, samples: t.samples, studies: t.studies },
      cells: spread[i].cells,
      gse: Object.fromEntries(spread[i].plan.samples.map((s) => [s.gsm, s.gse])),
      samples_drawn: spread[i].cells.length,
    };
  });
  const merged = mergeGroupPages(pages);
  const name = `singlet_groups_${await hash8(pages.map((p) => `${p.name}=${canonicalWhere(p.where)}`).join("|") + "|" + er.p.query.include_low_qc + "|" + per + "|" + (er.genes ?? []).join(","))}`;
  const gsms = merged.cells.map((c) => c[0]);
  const gseAll: Record<string, string> = Object.assign({}, ...pages.map((p) => p.gse));
  const sampling = samplingNote(spread, sp.organism);
  const page: SlicePage = {
    ...sampledPage(null, { ...er.p.query, where: null, offset: 0 }, results[0].result, inputs.idx, merged.cells, gseAll, per * groups.length, null, "index", Date.now() - t0),
    progress: { samples_done: gsms.length, samples_total: gsms.length, cells_total: pages.reduce((n, p) => n + p.matching.cells, 0) },
  };
  const body = {
    version: inputs.idx.version,
    cells: merged.cells,
    ...(er.genes ? { genes: er.genes } : {}),
    modality: er.modality,
    format: "mtx",
    name,
    samples: sampleColumns(inputs.facts, gsms),
    cell_types: cellLineTypes(inputs.facts, gsms),
    provenance: {
      groups: merged.groups,
      cells_per_group: per,
      cells_in_two_groups: merged.overlap,
      sampling,
      include_low_qc: er.p.query.include_low_qc,
      facts_built_at: inputs.facts.built_at,
      release_policy: inputs.facts.policy,
      next: null,
    },
  };
  return { where: null, page, name, body, inputs, sampling };
}

/** Headers that tell the data Worker who is asking (see the file comment). */
export function workerHeaders(env: AppEnv, request: Request | null, identity: Identity): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const auth = request?.headers.get("authorization") ?? "";
  if (/^Bearer sk_live_/.test(auth)) return { ...h, authorization: auth };
  return { ...h, ...trustedHeaders(env, identity) };
}

export async function callExport(env: AppEnv, request: Request | null, identity: Identity, body: Record<string, unknown>): Promise<Response> {
  return fetch(s1Url("s1/cidx/export"), { method: "POST", headers: workerHeaders(env, request, identity), body: JSON.stringify(body) });
}

/** Whether a refusal is the data Worker's read budget (not the cell or sample caps, which a narrower spread would not fix). */
export async function overBudget(res: Response): Promise<boolean> {
  const j = (await res.clone().json().catch(() => ({}))) as { error?: string };
  return j.error === "over_budget";
}

const PASS = ["content-type", "content-disposition", "x-export-cells", "x-export-genes", "x-export-nnz", "x-export-ms", "x-usage-percent", "retry-after"];

/** GET /api/cells/export: the zip (or the summary JSON), streamed from the data Worker. */
export async function exportResponse(env: AppEnv, request: Request, waitUntil: WaitUntil, er: ExportRequest, identity: Identity): Promise<Response> {
  if (!er.groups && !er.p.query.where && !er.p.q) throw new QueryError("Give `where` or `q` (the filter of /api/cells), or `groups`.");
  const auth = /^Bearer sk_live_/.test(request.headers.get("authorization") ?? "") ? request.headers.get("authorization") : null;
  const planOnce = (narrow: boolean) => (er.groups ? planGroupExport(env, identity, waitUntil, er, auth, request, narrow) : planExport(env, identity, waitUntil, er, auth, false, request, narrow));
  chargeLater(env, identity, waitUntil, SITE_COST_MICROS.cells);
  let plan = await planOnce(false);
  const h = new Headers(CORS_HEADERS);
  h.set("Cache-Control", "no-store");
  h.set("Access-Control-Expose-Headers", "Content-Disposition, X-Export-Cells, X-Export-Genes, X-Export-Nnz, X-Export-Ms, X-Export-Next, X-Export-Draw-Next, X-Export-Progress, X-Export-Groups, X-Usage-Percent, Link");
  const progress = (p: PlannedExport) => h.set("X-Export-Progress", `${p.page.progress.samples_done}/${p.page.progress.samples_total} samples, ${p.page.progress.cells_total} cells in all`);
  progress(plan);
  if (!plan.page.cells.length) {
    h.set("content-type", "application/json; charset=utf-8");
    return new Response(JSON.stringify({ error: "no_cells", message: "No cells match this filter (or this page is past the last one).", progress: plan.page.progress }), { status: 404, headers: h });
  }
  let res = await callExport(env, request, identity, plan.body);
  if (res.status === 413 && plan.sampling && er.sampling !== "uniform" && (await overBudget(res))) {
    // too much to read for one file (dense cells in many large samples): the same cells from fewer studies and samples, once
    plan = await planOnce(true);
    progress(plan);
    res = await callExport(env, request, identity, plan.body);
  }
  if (er.groups) {
    const gs = (plan.body.provenance as { groups: { name: string; exported_cells: number }[] }).groups;
    h.set("X-Export-Groups", encodeURIComponent(JSON.stringify(gs.map((g) => ({ name: g.name, cells: g.exported_cells })))));
  }
  if (plan.drawNext) h.set("X-Export-Draw-Next", plan.drawNext);
  const next = (plan.body.provenance as { next: string | null }).next;
  if (next) {
    h.set("X-Export-Next", next);
    h.set("Link", `<${next}>; rel="next"`);
  }
  if (er.format === "summary" && res.ok && plan.sampling) {
    // the summary says, like the file's manifest, that its cells are a sample spread across studies
    const j = (await res.json()) as Record<string, unknown>;
    h.set("content-type", "application/json; charset=utf-8");
    return new Response(JSON.stringify({ ...j, sampling: plan.sampling }), { status: 200, headers: h });
  }
  for (const k of PASS) {
    const v = res.headers.get(k);
    if (v) h.set(k, v);
  }
  return new Response(res.body, { status: res.status, headers: h });
}
