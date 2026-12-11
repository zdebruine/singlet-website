/**
 * Cell export: the cells of a cell search as decoded files behind one plain link (GET /api/cells/export), and the per-cell-type gene
 * summary the MCP tool `export_cells` quotes. The page of cells is the one /api/cells/slice returns for the same filter, page_cells and
 * cursor (./slice.ts); the data Worker decodes it (`POST data.singlet.bio/s1/cidx/export`, workers/data/src/export.ts) and this route
 * pipes the zip through, with each sample's facts (tissue, disease, stage, ...) added to the cell table.
 *
 *   GET /api/cells/export?where=<JSON>&q=...&include_low_qc=1&genes=CD8A,GZMB&max_cells=2000&modality=counts&cursor=...&format=mtx|summary
 *
 * Groups: `groups=[{"name": "IPF", "where": {...}}, {"name": "Healthy", "where": {...}}]` (GET JSON or POST body, 1 to
 * MAX_EXPORT_GROUPS) puts the first page of every group into one zip: one matrix for all of them, `max_cells` per group (the file's
 * 10,000-cell cap is shared, so each group gives at most 10,000 / groups). manifest.json's provenance.groups says which cells are in
 * which group (`cells`: GSM -> matrix columns), with each group's filter, its matching totals and its cells per study. The site
 * adds a `group` column to obs.tsv.gz from it (src/lib/group-bundle.ts).
 *
 * No account is needed to open a link. With the Pages secret CIDX_INTERNAL_SECRET (the data Worker's), the Worker counts the request
 * against whoever opened it (their address, or their account when an MCP client asks) rather than against the site.
 */
import { siteOrigin } from "../channel";
import { CORS_HEADERS } from "../cors";
import type { AppEnv, WaitUntil } from "../env";
import type { Identity } from "../identity";
import { s1Url } from "../s1-urls";
import { assertQuestionUnderstood, loadInputs, parseCellRequest, readQuestion, type Inputs, type ParsedRequest } from "./http";
import { parseCellQuestion } from "./nl";
import { canonicalWhere, parseWhere, QueryError, rowScanWhere, runCellQuery, type CellQuery, type Expr } from "./query";
import { DONOR_STATUS, TISSUE_TYPES, TUMOR_SAMPLE_TYPES, type SampleFacts } from "./sample-facts";
import { cellLineOf, CULTURED_CELL } from "./cell-lines";
import { PAGE_CELLS_MAX, slicePage, type SlicePage } from "./slice";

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
  return { p: { ...p, pageCells: maxCells }, genes: genes.length ? genes : null, maxCells, modality, format, groups };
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

/** Per-sample columns for the cell table, from the sample facts (the same terms search_cells filters on). */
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
      assay: facts.vocab.assay[facts.assay[si]] ?? null,
      chemistry: facts.vocab.chemistry[facts.chemistry[si]] ?? null,
      age_years: facts.age[si],
      donor_status: facts.donor_status[si] ? DONOR_STATUS[facts.donor_status[si] - 1] : null,
      tissue_type: facts.tissue_type[si] ? TISSUE_TYPES[facts.tissue_type[si] - 1] : null,
      tumor_sample_type: facts.tumor_sample_type[si] ? TUMOR_SAMPLE_TYPES[facts.tumor_sample_type[si] - 1] : null,
    };
  }
  for (const attr of ["tissue", "disease", "development_stage", "cell_line"]) {
    const terms = facts.termSamples.get(attr);
    if (!terms) continue;
    const per = new Map<number, string[]>();
    for (const [term, list] of terms) for (const si of list) if (want.has(si)) (per.get(si) ?? per.set(si, []).get(si)!).push(term);
    for (const [si, g] of want) {
      const t = (per.get(si) ?? []).sort();
      out[g][attr] = t.map((x) => facts.labels[x] ?? x).join("; ") || null;
      out[g][`${attr}_ontology_term_id`] = t.join("; ") || null;
    }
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
}

/** The page of cells and the data Worker's export body. */
export async function planExport(env: AppEnv, identity: Identity, waitUntil: WaitUntil, er: ExportRequest, authorization: string | null, viaModel = false, request: Request | null = null): Promise<PlannedExport> {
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
  const page = await slicePage(query, r, inputs.idx, inputs.facts, { pageCells: er.maxCells, cursor: er.p.cursor, modalities: null, authorization, headers: workerHeaders(env, request, identity) });
  const name = `singlet_cells_${await hash8(canonicalWhere(where) + "|" + query.include_low_qc + "|" + (er.genes ?? []).join(","))}${er.p.cursor ? `_${await hash8(er.p.cursor)}` : ""}`;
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
      link: exportLink(where, { include_low_qc: query.include_low_qc, genes: er.genes, maxCells: er.maxCells, modality: er.modality, cursor: er.p.cursor }),
      next: page.next_cursor ? exportLink(where, { include_low_qc: query.include_low_qc, genes: er.genes, maxCells: er.maxCells, modality: er.modality, cursor: page.next_cursor }) : null,
      facts_built_at: inputs.facts.built_at,
      release_policy: inputs.facts.policy,
    },
  };
  return { where, page, name, body, inputs };
}

/** What the export of one group took: its filter, how many cells match it, and the cells of its first page. */
export interface GroupPage {
  name: string;
  where: Expr;
  matching: { cells: number; samples: number; studies: number };
  /** [GSM, matrix columns] as slicePage gives them */
  cells: [string, number[]][];
  /** GSM -> GSE */
  gse: Record<string, string>;
}

/** Pages read per group at most (each is one read of the cell index). */
const GROUP_PAGES = 6;

/** Cells each group gives when `groups` share one file. */
export const perGroupCells = (maxCells: number, groups: number): number => Math.max(1, Math.min(maxCells, Math.floor(PAGE_CELLS_MAX / Math.max(1, groups))));

/**
 * The groups' pages as one cell list (a cell in two groups is listed once) and the provenance that says which cells belong to which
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
    return { name: g.name, where: JSON.parse(canonicalWhere(g.where)), matching: g.matching, exported_cells: n, studies, cells };
  });
  const cells = [...all.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([gsm, s]): [string, number[]] => [gsm, [...s].sort((a, b) => a - b)]);
  const unique = cells.reduce((n, [, c]) => n + c.length, 0);
  return { cells, groups, overlap: listed - unique };
}

/** The first page of each group, merged into one data Worker export body. */
export async function planGroupExport(env: AppEnv, identity: Identity, waitUntil: WaitUntil, er: ExportRequest, authorization: string | null, request: Request | null = null): Promise<PlannedExport> {
  const inputs = await loadInputs(env, waitUntil);
  const groups = er.groups ?? [];
  const per = perGroupCells(er.maxCells, groups.length);
  const pages: GroupPage[] = [];
  let last: SlicePage | null = null;
  for (const g of groups) {
    const query: CellQuery = { ...er.p.query, where: g.where, offset: 0 };
    const r = runCellQuery(query, inputs.idx, inputs.facts);
    rowScanWhere(g.where, inputs.idx, inputs.facts, []);
    // A page stops at whole samples, so a group can take a few pages to reach its share.
    const cells: [string, number[]][] = [];
    const gse: Record<string, string> = {};
    let got = 0;
    let cursor: string | null = null;
    for (let n = 0; n < GROUP_PAGES && got < per; n++) {
      const page = await slicePage(query, r, inputs.idx, inputs.facts, { pageCells: per - got, cursor, modalities: null, authorization, headers: workerHeaders(env, request, identity) });
      last = page;
      for (const [gsm, cols] of page.cells) {
        const take = cols.slice(0, per - got);
        if (!take.length) break;
        cells.push([gsm, take]);
        got += take.length;
      }
      for (const o of page.objects) gse[o.gsm_id] = o.gse_id;
      cursor = page.next_cursor;
      if (!cursor) break;
    }
    pages.push({ name: g.name, where: g.where, matching: { cells: r.totals.cells, samples: r.totals.samples, studies: r.totals.studies }, cells, gse });
  }
  const merged = mergeGroupPages(pages);
  const name = `singlet_groups_${await hash8(pages.map((p) => `${p.name}=${canonicalWhere(p.where)}`).join("|") + "|" + er.p.query.include_low_qc + "|" + per + "|" + (er.genes ?? []).join(","))}`;
  const gsms = merged.cells.map((c) => c[0]);
  const page: SlicePage = {
    ...last!,
    cells: merged.cells,
    page: { ...last!.page, cells: merged.cells.reduce((n, [, c]) => n + c.length, 0) },
    progress: { samples_done: gsms.length, samples_total: gsms.length, cells_total: pages.reduce((n, p) => n + p.matching.cells, 0) },
  };
  const body = {
    version: last!.index_version,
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
      include_low_qc: er.p.query.include_low_qc,
      facts_built_at: inputs.facts.built_at,
      release_policy: inputs.facts.policy,
      next: null,
    },
  };
  return { where: null, page, name, body, inputs };
}

/** Headers that tell the data Worker who is asking (see the file comment). */
export function workerHeaders(env: AppEnv, request: Request | null, identity: Identity): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const auth = request?.headers.get("authorization") ?? "";
  if (/^Bearer sk_live_/.test(auth)) h.authorization = auth;
  else if (env.CIDX_INTERNAL_SECRET) {
    h["x-cidx-internal"] = env.CIDX_INTERNAL_SECRET;
    if (identity.kind !== "anonymous") h["x-cidx-subject"] = `acct:${identity.userId}`;
    else {
      const ip = request?.headers.get("cf-connecting-ip");
      if (ip) h["x-cidx-client-ip"] = ip;
    }
  }
  return h;
}

export async function callExport(env: AppEnv, request: Request | null, identity: Identity, body: Record<string, unknown>): Promise<Response> {
  return fetch(s1Url("s1/cidx/export"), { method: "POST", headers: workerHeaders(env, request, identity), body: JSON.stringify(body) });
}

const PASS = ["content-type", "content-disposition", "x-export-cells", "x-export-genes", "x-export-nnz", "x-export-ms", "retry-after"];

/** GET /api/cells/export: the zip (or the summary JSON), streamed from the data Worker. */
export async function exportResponse(env: AppEnv, request: Request, waitUntil: WaitUntil, er: ExportRequest, identity: Identity): Promise<Response> {
  if (!er.groups && !er.p.query.where && !er.p.q) throw new QueryError("Give `where` or `q` (the filter of /api/cells), or `groups`.");
  const auth = /^Bearer sk_live_/.test(request.headers.get("authorization") ?? "") ? request.headers.get("authorization") : null;
  const plan = er.groups ? await planGroupExport(env, identity, waitUntil, er, auth, request) : await planExport(env, identity, waitUntil, er, auth, false, request);
  const h = new Headers(CORS_HEADERS);
  h.set("Cache-Control", "no-store");
  h.set("Access-Control-Expose-Headers", "Content-Disposition, X-Export-Cells, X-Export-Genes, X-Export-Nnz, X-Export-Ms, X-Export-Next, X-Export-Progress, X-Export-Groups, Link");
  if (er.groups) {
    const gs = (plan.body.provenance as { groups: { name: string; exported_cells: number }[] }).groups;
    h.set("X-Export-Groups", encodeURIComponent(JSON.stringify(gs.map((g) => ({ name: g.name, cells: g.exported_cells })))));
  }
  const next = (plan.body.provenance as { next: string | null }).next;
  if (next) {
    h.set("X-Export-Next", next);
    h.set("Link", `<${next}>; rel="next"`);
  }
  h.set("X-Export-Progress", `${plan.page.progress.samples_done}/${plan.page.progress.samples_total} samples, ${plan.page.progress.cells_total} cells in all`);
  if (!plan.page.cells.length) {
    h.set("content-type", "application/json; charset=utf-8");
    return new Response(JSON.stringify({ error: "no_cells", message: "No cells match this filter (or this page is past the last one).", progress: plan.page.progress }), { status: 404, headers: h });
  }
  const res = await callExport(env, request, identity, plan.body);
  for (const k of PASS) {
    const v = res.headers.get(k);
    if (v) h.set(k, v);
  }
  return new Response(res.body, { status: res.status, headers: h });
}
