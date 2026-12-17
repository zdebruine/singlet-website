/**
 * Title, journal, DOI and year of the studies' papers, from PubMed's esummary (D1 `publications`, which GEO's record fills with the PubMed
 * id alone), and the CELLxGENE collection made from the same paper (its public collection list, matched by DOI; D1 study_also_in,
 * schema/049). Only papers with no journal yet are looked up, a bounded number per call, so repeated calls finish and then write nothing
 * (D1 writes cost money: see CLAUDE.md).
 */
const ESUMMARY = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi";
const COLLECTIONS = "https://api.cellxgene.cziscience.com/curation/v1/collections";
const UA = { "user-agent": "singlet.bio study table (https://singlet.bio)" };

export interface Paper {
  pmid: string;
  title: string | null;
  doi: string | null;
  journal: string | null;
  year: number | null;
}

type Rec = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
export const normDoi = (s: string | null | undefined): string => (s ?? "").trim().toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, "");

/** The papers of an esummary answer (retmode=json); an id PubMed does not know is left out. */
export function parsePapers(body: unknown, pmids: string[]): Paper[] {
  const result = ((body as Rec)?.result ?? {}) as Rec;
  return pmids.flatMap((pmid) => {
    const r = result[pmid] as Rec | undefined;
    if (!r || r.error) return [];
    const ids = Array.isArray(r.articleids) ? (r.articleids as Rec[]) : [];
    const doi = normDoi(str(ids.find((a) => a.idtype === "doi")?.value) ?? str(r.elocationid));
    const year = /\b(\d{4})\b/.exec(String(r.pubdate ?? r.sortpubdate ?? ""))?.[1];
    // PubMed ends titles with a period; a page does not
    return [{ pmid, title: str(r.title)?.replace(/\.$/, "") ?? null, doi: /^10\.\S+$/.test(doi) ? doi : null, journal: str(r.source) ?? str(r.fulljournalname), year: year ? Number(year) : null }];
  });
}

/** DOI -> CELLxGENE collection id. */
export function collectionsByDoi(body: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of Array.isArray(body) ? (body as Rec[]) : []) {
    const doi = normDoi(str(c.doi));
    const id = str(c.collection_id);
    if (doi && id) out.set(doi, id);
  }
  return out;
}

/** Look up papers with nothing but a PubMed id: at most `max` in one request. Returns the rows written and left. */
export async function fillPublications(db: D1Database, max = 200, fetcher: typeof fetch = fetch): Promise<{ written: number; left: number }> {
  // papers the study lookup found (./authors.ts) that GEO's record did not list
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO publications (pmid) SELECT DISTINCT a.pmid FROM gse_authors a WHERE a.pmid <> '' AND a.pmid NOT IN (SELECT pmid FROM publications)`),
    db.prepare(`INSERT OR IGNORE INTO gse_publication (gse_id, pmid) SELECT a.gse_id, a.pmid FROM gse_authors a JOIN gse g ON g.id = a.gse_id WHERE a.pmid <> '' AND NOT EXISTS (SELECT 1 FROM gse_publication p WHERE p.gse_id = a.gse_id AND p.pmid = a.pmid)`),
  ]);
  const todo = (await db.prepare(`SELECT pmid FROM publications WHERE journal IS NULL ORDER BY pmid`).all<{ pmid: string }>()).results ?? [];
  if (!todo.length) return { written: 0, left: 0 };
  const pmids = todo.slice(0, max).map((r) => r.pmid);
  const res = await fetcher(`${ESUMMARY}?db=pubmed&retmode=json&id=${pmids.join(",")}`, { headers: UA });
  if (!res.ok) return { written: 0, left: todo.length };
  const papers = parsePapers(await res.json(), pmids);
  const known = new Set(papers.map((p) => p.pmid));
  const stmts = papers.map((p) => db.prepare(`UPDATE publications SET title = ?, doi = ?, journal = ?, year = ? WHERE pmid = ?`).bind(p.title, p.doi, p.journal ?? "", p.year, p.pmid));
  // an id PubMed does not know gets an empty journal, or it would be asked for on every call
  for (const pmid of pmids) if (!known.has(pmid)) stmts.push(db.prepare(`UPDATE publications SET journal = '' WHERE pmid = ?`).bind(pmid));
  const cxg = await fetcher(COLLECTIONS, { headers: UA })
    .then(async (r) => (r.ok ? collectionsByDoi(await r.json()) : new Map<string, string>()))
    .catch(() => new Map<string, string>());
  for (const p of papers) {
    const id = p.doi && cxg.get(p.doi);
    if (id) stmts.push(db.prepare(`INSERT OR IGNORE INTO study_also_in (gse_id, atlas, atlas_id) SELECT gse_id, 'CELLxGENE', ? FROM gse_publication WHERE pmid = ?`).bind(id, p.pmid));
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return { written: pmids.length, left: todo.length - pmids.length };
}
