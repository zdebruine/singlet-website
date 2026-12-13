/**
 * Authors of each study for the search page's study table (D1 gse_authors, schema/046). A study with a PubMed id gets its paper's
 * authors (PubMed esummary, 200 papers a request); one without gets its GEO series contributors (the series record, one request
 * each). Only studies with no row yet are looked up, a bounded number per call, so repeated calls finish the backfill and then
 * write nothing (D1 writes cost money: see CLAUDE.md).
 */

const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi";
const GEO = "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi";
const UA = { "user-agent": "singlet.bio study table (https://singlet.bio)" };

/** "Valenzi E, Tabib T, Papazoglou A, … Lafyatis R": the first three and the last of a list of "Surname Initials" names. */
export function shortAuthors(names: string[]): string | null {
  const xs = names.map((s) => s.trim()).filter(Boolean);
  if (!xs.length) return null;
  if (xs.length <= 4) return xs.join(", ");
  return `${xs.slice(0, 3).join(", ")}, … ${xs[xs.length - 1]}`;
}

/** GEO's "First,Middle,Last" contributor as "Last FM". */
export function geoName(s: string): string {
  const [first = "", middle = "", last = ""] = s.split(",").map((x) => x.trim());
  const initials = [first, middle]
    .filter(Boolean)
    .map((x) => x.split(/[\s-]+/).map((p) => p[0]?.toUpperCase() ?? "").join(""))
    .join("");
  return [last || first, last ? initials : ""].filter(Boolean).join(" ");
}

const firstPmid = (j: string | null): string | null => {
  try {
    const a = j ? JSON.parse(j) : null;
    return Array.isArray(a) && a.length ? String(a[0]) : null;
  } catch {
    return null;
  }
};

/** Look up authors for studies that have none yet: at most `maxPapers` via PubMed and `maxSeries` via GEO. Returns rows written. */
export async function fillAuthors(db: D1Database, maxPapers = 200, maxSeries = 30, fetcher: typeof fetch = fetch): Promise<{ papers: number; series: number; left: number }> {
  const todo = await db
    .prepare(
      `SELECT g.id AS gse, g.pubmed_ids AS p1, e.pubmed_ids AS p2 FROM gse g LEFT JOIN geo_enrich e ON e.gse_id = g.id
        WHERE g.id IN (SELECT DISTINCT gse_id FROM s1_study) AND g.id NOT IN (SELECT gse_id FROM gse_authors) ORDER BY g.id`
    )
    .all<{ gse: string; p1: string | null; p2: string | null }>();
  const rows = (todo.results ?? []).map((r) => ({ gse: r.gse, pmid: firstPmid(r.p1) ?? firstPmid(r.p2) }));
  const withPaper = rows.filter((r) => r.pmid).slice(0, maxPapers);
  const without = rows.filter((r) => !r.pmid).slice(0, maxSeries);
  const out: { gse: string; authors: string | null; n: number; pmid: string | null; source: string }[] = [];

  if (withPaper.length) {
    const res = await fetcher(`${EUTILS}?db=pubmed&retmode=json&id=${withPaper.map((r) => r.pmid).join(",")}`, { headers: UA });
    if (res.ok) {
      const j = (await res.json()) as { result?: Record<string, { authors?: { name: string; authtype?: string }[] }> };
      for (const r of withPaper) {
        const a = (j.result?.[r.pmid!]?.authors ?? []).filter((x) => !x.authtype || x.authtype === "Author").map((x) => x.name);
        // a paper PubMed does not know: try GEO next time (no row is written)
        if (j.result?.[r.pmid!]) out.push({ gse: r.gse, authors: shortAuthors(a), n: a.length, pmid: r.pmid, source: "pubmed" });
        else without.push({ gse: r.gse, pmid: r.pmid });
      }
    }
  }
  for (let i = 0; i < without.length; i += 3) {
    const got = await Promise.all(
      without.slice(i, i + 3).map(async (r) => {
        const res = await fetcher(`${GEO}?acc=${r.gse}&targ=self&form=text&view=brief`, { headers: UA }).catch(() => null);
        if (!res?.ok) return null;
        const t = await res.text();
        const names = [...t.matchAll(/^!Series_contributor = (.+)$/gm)].map((m) => geoName(m[1]));
        const pmid = /^!Series_pubmed_id = (\d+)/m.exec(t)?.[1] ?? r.pmid;
        return { gse: r.gse, authors: shortAuthors(names), n: names.length, pmid, source: "geo" };
      })
    );
    for (const g of got) if (g) out.push(g);
    await new Promise((ok) => setTimeout(ok, 400));
  }
  // 5 params a row, at most 100 bound parameters a statement
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < out.length; i += 20) {
    const part = out.slice(i, i + 20);
    stmts.push(
      db
        .prepare(`INSERT OR REPLACE INTO gse_authors (gse_id, authors, n_authors, pmid, source) VALUES ${part.map(() => "(?,?,?,?,?)").join(",")}`)
        .bind(...part.flatMap((r) => [r.gse, r.authors, r.n, r.pmid, r.source]))
    );
  }
  if (stmts.length) await db.batch(stmts);
  return { papers: out.filter((r) => r.source === "pubmed").length, series: out.filter((r) => r.source === "geo").length, left: rows.length - out.length };
}
