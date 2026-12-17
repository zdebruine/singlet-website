/**
 * A study's papers from PubMed, for the study page when the catalog's `publications` row holds only the PubMed id (title, journal and
 * year empty). Read live from PubMed's esummary and kept at the edge: nothing is written to D1.
 */
export const ESUMMARY = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi";
export const PMID_RE = /^\d{1,9}$/;

export interface PaperSummary {
  pmid: string;
  title: string | null;
  journal: string | null;
  year: number | null;
  doi: string | null;
  authors: string | null;
}

type Rec = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** "Valenzi E, Tabib T, … Lafyatis R": the first three and the last author. */
function shortAuthors(list: unknown): string | null {
  const names = (Array.isArray(list) ? list : []).map((a) => str((a as Rec)?.name)).filter((x): x is string => !!x);
  if (!names.length) return null;
  return names.length <= 4 ? names.join(", ") : `${names.slice(0, 3).join(", ")}, … ${names[names.length - 1]}`;
}

/** The papers of an esummary answer (retmode=json), in the order asked; a PubMed id PubMed does not know is left out. */
export function parseEsummary(body: unknown, pmids: string[]): PaperSummary[] {
  const result = ((body as Rec)?.result ?? {}) as Rec;
  const out: PaperSummary[] = [];
  for (const pmid of pmids) {
    const r = result[pmid] as Rec | undefined;
    if (!r || r.error) continue;
    const ids = Array.isArray(r.articleids) ? (r.articleids as Rec[]) : [];
    const doi = str(ids.find((a) => a.idtype === "doi")?.value) ?? str(String(r.elocationid ?? "").replace(/^doi:\s*/i, "")) ?? null;
    const year = /\b(\d{4})\b/.exec(String(r.pubdate ?? r.sortpubdate ?? ""))?.[1];
    out.push({
      pmid,
      // PubMed ends titles with a period; the page does not
      title: str(r.title)?.replace(/\.$/, "") ?? null,
      journal: str(r.fulljournalname) ?? str(r.source),
      year: year ? Number(year) : null,
      doi: doi && /^10\.\S+$/.test(doi) ? doi : null,
      authors: shortAuthors(r.authors),
    });
  }
  return out;
}
