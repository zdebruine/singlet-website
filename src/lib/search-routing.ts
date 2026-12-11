/**
 * Where a search submission goes.
 *  - "GSE123"  → the study page
 *  - "GSM123"  → the sample redirect (lands on /study/<gse>#GSM123)
 *  - anything else → /search?q=<text> (cells and studies; /browse redirects there)
 */
export function searchDestination(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const acc = text.toUpperCase();
  if (/^GSE\d{3,}$/.test(acc)) return `/study/${acc}`;
  if (/^GSM\d{3,}$/.test(acc)) return `/sample/${acc}`;
  return `/search?q=${encodeURIComponent(text)}`;
}

/**
 * /browse, the old study catalog, now leads to /search with the same query string. Its text was `q` (or `raw`, the words
 * as typed before they were read); both become `q`. Other parameters are kept, and ignored by /search.
 */
export function browseToSearch(search: string): string {
  const sp = new URLSearchParams(search);
  const raw = sp.get("raw")?.trim();
  if (raw && !sp.get("q")?.trim()) sp.set("q", raw);
  sp.delete("raw");
  const qs = sp.toString();
  return qs ? `/search?${qs}` : "/search";
}
