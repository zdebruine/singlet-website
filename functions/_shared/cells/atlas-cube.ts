/**
 * The whole atlas as one cube, for the search page to count every choice in the browser (`GET /api/cells/atlas`).
 *
 * The answer cube of a question (./cube.ts) holds the summary rows that match it; this one holds every served row of the cell index
 * (1.5 M rows: sample, cell type, sex, ancestry, cells) with the facts of every sample, so the page can open on every cell and a
 * question only sets choices. Rows go out as binary columns, grouped by sample, gzip-compressed by this function (the page
 * decompresses with DecompressionStream), behind a header of JSON:
 *
 *   u32 header bytes | header JSON (UTF-8) | pad to 4 | u32 rows per sample [S] | u32 cells [n] | u16 cell type [n] | u8 sex<<6|ancestry [n]
 *
 * The header is the answer cube's wire (samples, terms, vocab, cell types, sexes, ancestries) without `rows`, plus each cell type's
 * ancestors (the ids a cell-type filter matches it by), the samples' QC tier, and each study's title, year, PubMed id and authors.
 */
import { diseaseTree, type DiseaseNode } from "../disease-groups";
import { tissueGeneral } from "../ontology-fields";
import type { CellIndex } from "./atlas-index";
import { buildCube, type CubeWire } from "./cube";
import { joinOf, type CellSearchResult } from "./query";
import { normLabel, type SampleFacts } from "./sample-facts";

export interface StudyInfo {
  title: string | null;
  pmid: string | null;
  authors: string | null;
  /** of the paper, when PubMed has it (./publications.ts) */
  journal?: string | null;
  doi?: string | null;
  /** the CELLxGENE collection of the same paper */
  cellxgene?: string | null;
}

export interface AtlasHeader extends Omit<CubeWire, "rows" | "studies"> {
  n: number;
  studies: ({ gse: string; year: number | null } & StudyInfo)[];
  /** per cell type (same order as cell_types): every ancestor id it is matched by (the index's levels and the CL closure) */
  cell_type_anc: string[][];
  /**
   * What the page's find box matches besides a label: per term id the synonyms (normalised, never the label itself) of every term the
   * header lists (cell types, and the ids of `terms`), and per term id its ancestors, most general first, with their labels in
   * `anc_labels`, so a hit can show where it sits ("organ > lung") and the page can place a term under a parent.
   */
  term_syn: Record<string, string[]>;
  term_anc: Record<string, string[]>;
  anc_labels: Record<string, string>;
  /** the diseases as a tree of rows (functions/_shared/disease-groups.ts), worked out here because it needs each term's full ancestor list */
  disease_tree: DiseaseNode[];
  /** per tissue term id, the organ it rolls up to (tissue_general, from its full ancestor list; `term_anc` is shortened) */
  tissue_organ: Record<string, string>;
  /** names and synonyms of the Cell Ontology terms that sit above a listed cell type but are not listed themselves, so "Treg" finds its subtypes */
  cell_type_above: Record<string, string[]>;
  built_at: string;
}

/** Raise when the header changes: the atlas is cached as immutable under an address that carries this (functions/api/cells/atlas.ts). */
export const ATLAS_LAYOUT = 4;

const MAX_SYN = 8;
const MAX_SYN_LEN = 48;
const MAX_ANC = 6;

/** Synonyms, ancestors and ancestor labels of the terms an atlas lists (see AtlasHeader). */
export function termExtras(ids: Iterable<string>, facts: SampleFacts, labelOf: (id: string) => string | undefined): Pick<AtlasHeader, "term_syn" | "term_anc" | "anc_labels"> {
  const want = new Set(ids);
  const bySyn = new Map<string, string[]>();
  for (const [syn, tids] of Object.entries(facts.synonyms)) for (const t of tids) if (want.has(t) && syn.length <= MAX_SYN_LEN) (bySyn.get(t) ?? bySyn.set(t, []).get(t)!).push(syn);
  const term_syn: Record<string, string[]> = {};
  const term_anc: Record<string, string[]> = {};
  const anc_labels: Record<string, string> = {};
  const breadth = (a: string) => facts.descendants.get(a)?.size ?? 0;
  for (const t of want) {
    const own = normLabel(labelOf(t) ?? "");
    const syn = (bySyn.get(t) ?? []).filter((x) => x !== own).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).slice(0, MAX_SYN);
    if (syn.length) term_syn[t] = syn;
    // general to specific: an ancestor with more descendants among the terms in use is more general
    const anc = (facts.ancestors[t] ?? []).filter((a) => a !== t && labelOf(a)).sort((a, b) => breadth(b) - breadth(a) || (a < b ? -1 : 1));
    if (anc.length) {
      term_anc[t] = anc.slice(-MAX_ANC);
      for (const a of term_anc[t]) anc_labels[a] = labelOf(a) as string;
    }
  }
  return { term_syn, term_anc, anc_labels };
}

/** Names and synonyms of the cell types' unlisted Cell Ontology ancestors (see AtlasHeader.cell_type_above). */
export function unlistedAbove(listed: (string | null)[], above: string[][], facts: SampleFacts): Record<string, string[]> {
  const has = new Set(listed);
  const want = new Set(above.flat().filter((a) => !has.has(a)));
  const out: Record<string, string[]> = {};
  for (const a of want) if (facts.labels[a]) out[a] = [normLabel(facts.labels[a])];
  for (const [syn, ids] of Object.entries(facts.synonyms))
    for (const t of ids) if (out[t] && syn.length <= MAX_SYN_LEN && out[t].length <= MAX_SYN && !out[t].includes(syn) && !/^cl:\d+$/i.test(syn)) out[t].push(syn);
  return out;
}

/** The atlas cube's bytes (gzip) and its row count. */
export async function buildAtlasCube(idx: CellIndex, facts: SampleFacts, info: (gses: string[]) => Promise<Map<string, StudyInfo>>): Promise<{ body: Uint8Array; rows: number; raw: number }> {
  const join = joinOf(idx, facts);
  const r = { rows: join.rowsAll, rowSi: join.rowSi } as unknown as CellSearchResult;
  let infoMemo = new Map<string, StudyInfo>();
  const titles = async (gses: string[]) => {
    const m = await info(gses);
    infoMemo = m;
    return new Map([...m].filter(([, v]) => v.title).map(([k, v]) => [k, v.title as string]));
  };
  const cube = await buildCube(null, r, idx, facts, titles, Infinity);
  if (!("v" in cube)) throw new Error("atlas cube skipped");
  const { rows, ...rest } = cube;
  const n = rows.n.length;
  const S = cube.samples.gsm.length;

  // group rows by sample (counting sort)
  const per = new Uint32Array(S);
  for (let i = 0; i < n; i++) per[rows.s[i]]++;
  const start = new Uint32Array(S);
  for (let s = 1; s < S; s++) start[s] = start[s - 1] + per[s - 1];
  const cells = new Uint32Array(n);
  const ct = new Uint16Array(n);
  const sa = new Uint8Array(n);
  const at = start.slice();
  for (let i = 0; i < n; i++) {
    const k = at[rows.s[i]]++;
    cells[k] = rows.n[i];
    ct[k] = rows.ct[i];
    if (rows.sex[i] > 3 || rows.anc[i] > 63) throw new Error("sex or ancestry code out of range");
    sa[k] = (rows.sex[i] << 6) | rows.anc[i];
  }

  const ids = cube.cell_types.map((t) => t.id);
  const entryOf = new Map(idx.cellTypes.filter((e) => e.id).map((e) => [e.id as string, e]));
  const cell_type_anc = ids.map((id) => (id ? [...new Set([...(entryOf.get(id)?.anc ?? []), ...(facts.ancestors[id] ?? [])])].filter((a) => a !== id) : []));
  const header: AtlasHeader = {
    ...rest,
    n,
    samples: { ...cube.samples, qc_tier: cube.samples.gsm.map((g) => facts.qc_tier[facts.index.get(g) ?? -1] ?? 0) },
    studies: cube.studies.map((s) => {
      const x = infoMemo.get(s.gse);
      return { ...s, pmid: x?.pmid ?? null, authors: x?.authors ?? null, ...(x?.journal ? { journal: x.journal } : {}), ...(x?.doi ? { doi: x.doi } : {}), ...(x?.cellxgene ? { cellxgene: x.cellxgene } : {}) };
    }),
    cell_type_anc,
    cell_type_above: unlistedAbove(ids, cell_type_anc, facts),
    disease_tree: diseaseTree(cube.terms.disease ?? [], (id) => facts.ancestors[id] ?? []),
    tissue_organ: Object.fromEntries((cube.terms.tissue ?? []).flatMap(([id]) => {
      const g = tissueGeneral(id, facts.ancestors[id] ?? []);
      return g ? [[id, g]] : [];
    })),
    ...termExtras(
      [...ids.filter((x): x is string => !!x), ...Object.values(cube.terms).flatMap((l) => l.map(([id]) => id))],
      facts,
      (id) => idx.terms[id] ?? facts.labels[id]
    ),
    built_at: new Date().toISOString(),
  };
  const head = new TextEncoder().encode(JSON.stringify(header));
  const pad = (4 - ((4 + head.length) % 4)) % 4;
  const raw = new Uint8Array(4 + head.length + pad + 4 * S + 4 * n + 2 * n + n);
  const dv = new DataView(raw.buffer);
  dv.setUint32(0, head.length, true);
  raw.set(head, 4);
  let o = 4 + head.length + pad;
  raw.set(new Uint8Array(per.buffer), o);
  o += 4 * S;
  raw.set(new Uint8Array(cells.buffer), o);
  o += 4 * n;
  raw.set(new Uint8Array(ct.buffer), o);
  o += 2 * n;
  raw.set(sa, o);
  const body = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  return { body, rows: n, raw: raw.length };
}

/** Title, PubMed id and authors of studies, from D1 (gse, geo_enrich, gse_authors), in chunks within the bound-parameter limit. */
export async function studyInfo(db: D1Database, gses: string[]): Promise<Map<string, StudyInfo>> {
  const out = new Map<string, StudyInfo>();
  const first = (j: unknown): string | null => {
    try {
      const a = typeof j === "string" ? JSON.parse(j) : j;
      return Array.isArray(a) && a.length ? String(a[0]) : null;
    } catch {
      return null;
    }
  };
  for (let i = 0; i < gses.length; i += 90) {
    const part = gses.slice(i, i + 90);
    const ph = part.map(() => "?").join(",");
    const r = await db
      .prepare(
        `SELECT g.id AS gse, g.title AS title, g.pubmed_ids AS p1, e.pubmed_ids AS p2, a.authors AS authors, a.pmid AS p3
           FROM gse g LEFT JOIN geo_enrich e ON e.gse_id = g.id LEFT JOIN gse_authors a ON a.gse_id = g.id WHERE g.id IN (${ph})`
      )
      .bind(...part)
      .all<{ gse: string; title: string | null; p1: string | null; p2: string | null; authors: string | null; p3: string | null }>();
    for (const row of r.results ?? []) out.set(row.gse, { title: row.title, pmid: row.p3 || first(row.p1) || first(row.p2), authors: row.authors });
  }
  // the paper shown is the one whose PubMed id is shown
  const [papers, also] = await Promise.all([
    db.prepare(`SELECT pmid, journal, doi FROM publications WHERE journal <> ''`).all<{ pmid: string; journal: string; doi: string | null }>().catch(() => null),
    db.prepare(`SELECT gse_id, atlas_id FROM study_also_in WHERE atlas = 'CELLxGENE'`).all<{ gse_id: string; atlas_id: string }>().catch(() => null),
  ]);
  const byPmid = new Map((papers?.results ?? []).map((p) => [p.pmid, p]));
  const inCellxgene = new Map((also?.results ?? []).map((r) => [r.gse_id, r.atlas_id]));
  for (const [gse, s] of out) {
    const p = s.pmid ? byPmid.get(s.pmid) : undefined;
    Object.assign(s, { journal: p?.journal, doi: p?.doi, cellxgene: inCellxgene.get(gse) });
  }
  return out;
}
