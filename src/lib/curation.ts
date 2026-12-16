/**
 * The curation benchmarks: one file per metadata axis at /data/benchmarks/curation-<axis>.json (written by scripts/benchmarks/build-curation.mjs
 * from the live consistency checks). /docs/labels and /benchmarking read these files; no number on either page is typed by hand.
 */
import { useQuery } from "@tanstack/react-query";
import { RESULTS_BASE } from "@/lib/benchmarks";

export type CurationState = "measured" | "not-yet-measured";

export interface CurationCoverage {
  name: string;
  label: string;
  cells: number | null;
  cells_share: number | null;
  samples: number | null;
  samples_share: number | null;
  studies: number | null;
  studies_share: number | null;
}

export interface CurationCheck {
  id: string;
  name: string;
  kind: string;
  independent: boolean;
  partial?: boolean;
  date: string | null;
  n: number;
  n_unit: string;
  value?: number | null;
  summary?: string;
  reading?: string;
  headline?: { gate: string; label: string; cells: number; same_or_finer_cells: number; agreement: number; cultured_share: number }[];
}

export interface CurationAxis {
  axis: string;
  label: string;
  question: string;
  state: CurationState;
  state_label: string;
  provenance: { classes: { class: string; share: number | null }[]; note: string };
  coverage: { as_of: string; index_version: string | null; totals: { cells: number; samples: number; studies: number }; fields: CurationCoverage[] };
  absence: { meaning: string; geo_states?: { value: number; n: number; scope: string; citation: string } };
  how_well: { state: CurationState; reason: string | null; checks: CurationCheck[] };
}

export const CURATION_AXES = [
  "cell-type", "sorted-population", "anatomy", "material", "disease", "tumour-role", "life-stage", "sex", "ancestry", "species",
  "perturbation", "assay", "cells-or-nuclei", "year", "study-design",
] as const;

export function parseCuration(raw: unknown, axis: string): CurationAxis | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.schema !== "singlet.benchmark.capability" || r.capability !== `curation-${axis}`) return null;
  const c = r.curation as CurationAxis | undefined;
  if (!c || c.axis !== axis || !c.coverage || !c.how_well || !c.provenance) return null;
  return c;
}

async function loadAxis(axis: string, signal?: AbortSignal): Promise<CurationAxis | null> {
  try {
    const res = await fetch(`${RESULTS_BASE}/curation-${axis}.json`, { signal });
    return res.ok ? parseCuration(await res.json(), axis) : null;
  } catch {
    return null;
  }
}

/** Every axis's file, by axis; an axis whose file cannot be read is absent. */
export function useCuration(): Record<string, CurationAxis> | undefined {
  const { data } = useQuery({
    queryKey: ["curation-axes"],
    queryFn: async ({ signal }) => {
      const all = await Promise.all(CURATION_AXES.map((a) => loadAxis(a, signal)));
      return Object.fromEntries(all.flatMap((c) => (c ? [[c.axis, c] as const] : [])));
    },
    staleTime: 10 * 60_000,
  });
  return data;
}

export const pct = (v: number | null | undefined, digits = 1) => (v == null ? "n/a" : `${(v * 100).toFixed(digits)}%`);
export const count = (v: number | null | undefined) => (v == null ? "n/a" : v.toLocaleString("en-US"));
