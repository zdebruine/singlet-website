/**
 * Where a search submission goes.
 *  - "GSE123"  → the study page
 *  - "GSM123"  → the sample redirect (lands on /study/<gse>#GSM123)
 *  - anything else → /search?q=<text> (the cell search; the study catalog is /browse)
 */
export function searchDestination(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const acc = text.toUpperCase();
  if (/^GSE\d{3,}$/.test(acc)) return `/study/${acc}`;
  if (/^GSM\d{3,}$/.test(acc)) return `/sample/${acc}`;
  return `/search?q=${encodeURIComponent(text)}`;
}

export const EXAMPLE_QUERIES = [
  "microglia in the aging mouse brain",
  "human PBMC, COVID-19, 10x 5'",
  "tumor-infiltrating T cells in melanoma",
  "mouse embryo development",
] as const;
