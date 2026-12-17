/**
 * The questions the search page offers under its box ("Try …"). One is picked at random on each visit. `npm run build` asks the
 * atlas each of them (scripts/atlas-snapshot.ts, with the vocabulary only, so what is checked is what the page will show) and keeps in
 * src/generated/atlas-snapshot.json only those whose every word is understood and that return at least MIN_EXAMPLE_CELLS cells; an
 * example with its own `where` is checked by that filter.
 */
export interface Example {
  q: string;
  where?: unknown;
  groups?: SampleGroup[];
  equal?: boolean;
}

/** One side of a comparison: its samples, and the filter that names them when there is a shorter one than the list. */
export interface SampleGroup {
  name: string;
  gsms: string[];
  where?: unknown;
}

export const MIN_EXAMPLE_CELLS = 5_000;

export const EXAMPLES: Example[] = [
  { q: "macrophages in idiopathic pulmonary fibrosis" },
  { q: "blood from donors over 80" },
  { q: "breast tissue from women of African ancestry" },
  { q: "T cells in human lung tumors" },
  { q: "microglia from the human brain" },
  { q: "kidney cells from donors with chronic kidney disease" },
  { q: "hepatocytes from the human liver" },
  { q: "B cells from female donors" },
  { q: "NK cells in blood from COVID-19 patients" },
  { q: "fibroblasts from the skin of healthy donors" },
  { q: "retina cells from adult donors" },
  { q: "blood from donors aged 1 to 10" },
  { q: "heart cells from donors aged 40 to 60" },
  { q: "bone marrow from donors with leukemia" },
  { q: "monocytes from donors of East Asian ancestry" },
  {
    q: "week-21 cortical organoids, PTEN knockout vs wild type",
    where: { field: "sample", any: ["GSM6605592", "GSM6605595", "GSM6605590", "GSM6605593"] },
    groups: [
      { name: "PTEN knockout", gsms: ["GSM6605592", "GSM6605595"] },
      { name: "wild type", gsms: ["GSM6605590", "GSM6605593"] },
    ],
  },
  {
    q: "A375 melanoma before and after dabrafenib + trametinib, equal numbers",
    where: { field: "sample", any: ["GSM5857969", "GSM5857968"] },
    groups: [
      { name: "dabrafenib + trametinib", gsms: ["GSM5857969"] },
      { name: "before treatment", gsms: ["GSM5857968"] },
    ],
    equal: true,
  },
];

/** The examples the atlas answered when the page was built (all of them when the snapshot does not say). */
export function offeredExamples(checked: string[] | undefined): Example[] {
  if (!checked?.length) return EXAMPLES;
  const ok = new Set(checked);
  const xs = EXAMPLES.filter((e) => ok.has(e.q));
  return xs.length ? xs : EXAMPLES;
}

/** An example at random, never the one shown last (`last`), when there is another. `r` in [0, 1). */
export function pickExample(list: Example[], last: string | null, r: number): Example {
  const pool = list.length > 1 ? list.filter((e) => e.q !== last) : list;
  return pool[Math.min(pool.length - 1, Math.floor(r * pool.length))];
}
