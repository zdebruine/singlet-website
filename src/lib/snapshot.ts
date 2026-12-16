/**
 * What the home page is prerendered with (src/generated/landing-snapshot.json, refreshed by
 * scripts/landing-snapshot.mjs at the start of every build): the atlas totals, and the example questions the atlas
 * answers well on the day of the build. Seeding the query cache with the totals means the HTML already holds real
 * content and the first paint needs no request; the queries refetch the live values at once.
 */
import type { QueryClient } from "@tanstack/react-query";
import raw from "@/generated/landing-snapshot.json";
import { normalizeFacets, normalizeStats } from "@/integrations/api/client";

/** A question and what the atlas answered when the page was built. */
export interface AskedQuestion {
  q: string;
  cells: number;
  samples: number;
  studies: number;
}

/** How an answer's cells divide on one field: its largest named groups, and the cells outside them. */
export interface Division {
  field: string;
  name: string;
  parts: { label: string; cells: number }[];
  rest: number;
}

interface Snapshot {
  at: string;
  stats: unknown;
  facets: Record<string, unknown>;
  search: { lead: AskedQuestion & { readings: { text: string; field: string; label: string }[]; divisions?: Division[] }; examples: string[]; asks?: string[]; contrasts: { name: string; a: AskedQuestion; b: AskedQuestion }[] };
}

export const SNAPSHOT = withServedTotals(raw as unknown as Snapshot);

/**
 * The home page's HTML is served with live totals (functions/index.ts), written into <script id="atlas-stats">. The first render
 * uses those, so it matches the text the server sent and hydration finds no difference.
 */
function withServedTotals(s: Snapshot): Snapshot {
  if (typeof document === "undefined") return s;
  try {
    const served = JSON.parse(document.getElementById("atlas-stats")?.textContent ?? "null") as Record<string, unknown> | null;
    if (!served) return s;
    const stats = { ...(s.stats as Record<string, unknown>) };
    for (const k of ["cells_in_files", "samples_in_files", "studies_with_files"]) if (typeof served[k] === "number") stats[k] = served[k];
    return { ...s, stats };
  } catch {
    return s;
  }
}
/** The example in the search box. */
export const LEAD_SEARCH = SNAPSHOT.search.lead;
/** Two more questions the atlas answers well today. */
export const MORE_SEARCHES = SNAPSHOT.search.examples;
/** What the first screen offers to ask: fuller descriptions, each answered by the atlas on the day of the build. */
export const HERO_ASKS: string[] = SNAPSHOT.search.asks?.length ? SNAPSHOT.search.asks : [LEAD_SEARCH.q, ...MORE_SEARCHES];
/** Pairs the atlas has labelled on both sides (healthy and diseased, female and male, ...). */
export const CONTRASTS = SNAPSHOT.search.contrasts ?? [];

/** Put the snapshot in the cache as already-old data: shown at once, refetched on mount. */
export function seedLandingQueries(qc: QueryClient): void {
  const updatedAt = Date.parse(SNAPSHOT.at) || 1;
  if (!qc.getQueryData(["corpus-stats"])) qc.setQueryData(["corpus-stats"], normalizeStats(SNAPSHOT.stats), { updatedAt });
  if (!qc.getQueryData(["facets", "landing"])) qc.setQueryData(["facets", "landing"], normalizeFacets(SNAPSHOT.facets, "gse"), { updatedAt });
}
