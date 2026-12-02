/**
 * The numbers the home page is prerendered with (src/generated/landing-snapshot.json, refreshed by
 * scripts/landing-snapshot.mjs at the start of every build). Seeding the query cache with them means the HTML
 * already holds real content and the first paint needs no request; the queries refetch the live values at once.
 */
import type { QueryClient } from "@tanstack/react-query";
import raw from "@/generated/landing-snapshot.json";
import { normalizeFacets, normalizeStats } from "@/integrations/api/client";

export interface ExampleSample {
  gsm_id: string;
  title: string | null;
  n_cells: number;
  median_genes: number | null;
  assay_family: string | null;
  tissue_group: string | null;
  characteristics: Record<string, string>;
}

export interface MatrixMember {
  bytes: number;
  chunks: number | null;
}

/** One real study, as served: what the cards show. */
export interface StudyRecord {
  id: string;
  title: string;
  organism_label: string;
  n_cells: number;
  usable_samples: number;
  bytes: number | null;
  reference_build: string | null;
  singlet_version: string | null;
  conditions: { key: string; values: string[]; counts: number[] }[];
  samples: ExampleSample[];
}

/** The example study of the docs, with the sizes measured in its manifest (the demo and the zoom figure). */
export interface ExampleStudy extends StudyRecord {
  manifest: {
    bytes: number;
    n_samples: number;
    sample_bytes_median: number;
    sample_bytes_min: number;
    sample_bytes_max: number;
    first_sample: { gsm: string; bytes: number; n_called: number; cells_table_bytes: number | null; exon: MatrixMember | null; intron: MatrixMember | null; junctions: MatrixMember | null };
    members: string[];
  };
}

/** The example question the page leads with: one the live search answers well when the page is built. */
export interface SearchExample {
  q: string;
  /** The words that become filters, as the built-in vocabulary read them. */
  parts: { word: string; field: string; value: string }[];
  totals: { studies: number; samples: number; cells: number };
  top: { id: string; title: string; organism_label: string; tissue: string | null; n_cells: number; usable_samples: number | null; year: number | null }[];
  /** The first of them, in full. */
  study: StudyRecord;
}

interface Snapshot {
  at: string;
  search: { lead: SearchExample; examples: string[] };
  stats: unknown;
  facets: Record<string, unknown>;
  example: ExampleStudy;
}

export const SNAPSHOT = raw as unknown as Snapshot;
export const EXAMPLE_STUDY = SNAPSHOT.example;
export const LEAD_SEARCH = SNAPSHOT.search.lead;
/** Two more questions the atlas answers well today. */
export const MORE_SEARCHES = SNAPSHOT.search.examples;
/** "2 December 2026": when the snapshot's sizes were measured. */
export const SNAPSHOT_DATE = new Date(SNAPSHOT.at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Facet counts the typed client does not carry (per-cell labels), straight from the snapshot. */
export function snapshotFacet(key: string): { value: string; count: number; label?: string }[] {
  const v = SNAPSHOT.facets?.[key];
  return Array.isArray(v) ? (v as { value: string; count: number; label?: string }[]).filter((o) => o && typeof o.value === "string" && o.count > 0) : [];
}

/** Put the snapshot in the cache as already-old data: shown at once, refetched on mount. */
export function seedLandingQueries(qc: QueryClient): void {
  const updatedAt = Date.parse(SNAPSHOT.at) || 1;
  if (!qc.getQueryData(["corpus-stats"])) qc.setQueryData(["corpus-stats"], normalizeStats(SNAPSHOT.stats), { updatedAt });
  if (!qc.getQueryData(["facets", "landing"])) qc.setQueryData(["facets", "landing"], normalizeFacets(SNAPSHOT.facets, "gse"), { updatedAt });
}
