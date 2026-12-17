/** A study as the analysis pages read it: its approved samples, design, comparisons, quality and expression summary. */
import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { apiClient, isApiError } from "@/integrations/api/client";
import type { GsmRow, SampleQc } from "@/integrations/api/types";
import { isProcessed } from "@/lib/catalog-display";
import { contrastRows, type ContrastRowView } from "@/lib/study-contrasts";
import type { CellGroup, Composition } from "@/lib/study-cells";
import { studyGrid, type StudyGrid } from "@/lib/study-grid";
import { Groups, donorOf, planTest, unitsOf, type Effects, type Units } from "./model";
import { openStudy, type GeneGroups, type StudyExpression } from "./pb1";
import { testCellType } from "./run";

export interface Study {
  gse: string;
  title: string | null;
  samples: GsmRow[];
  grid: StudyGrid;
  contrasts: ContrastRowView[];
  qc: Map<string, SampleQc>;
  cells: number;
  spatial: boolean;
  /** null: no expression summary; undefined: not known yet */
  x: StudyExpression | null | undefined;
  groups: Groups | null;
}

/** Comparisons that have samples on both sides; without a curated design, each group of the main factor against the first. */
export function comparisons(rows: ContrastRowView[], grid: StudyGrid): ContrastRowView[] {
  const on = rows.filter((r) => r.test.gsms.length && r.reference.gsms.length);
  if (on.length || grid.curated || !grid.main?.levels[0]?.reference) return on;
  const { name, levels } = grid.main;
  const side = (l: (typeof levels)[number]) => ({ name: l.name, gsms: l.gsms, nStudy: l.gsms.length, donors: null, cells: null });
  return levels.slice(1).map((l, i) => ({
    id: `group${i + 1}`, factor: name, kind: "biological", grade: "C", stated: false, test: side(l), reference: side(levels[0]), title: `${l.name} vs ${levels[0].name}`,
    confounds: [], differs: [], shared: {}, pairing: null, evidence: null, links: { test: "", reference: "", both: "" },
  }));
}

export function useExpression(gse: string, enabled: boolean) {
  return useQuery({ queryKey: ["explore", gse], queryFn: () => openStudy(gse), enabled, staleTime: Infinity, gcTime: 1_800_000, retry: 1 });
}

export function useStudy(gse: string | null): { study: Study | null; loading: boolean; missing: boolean; error: boolean } {
  const id = gse ?? "";
  const on = !!gse;
  const s = useQuery({ queryKey: ["study", id], queryFn: () => apiClient.gse(id), enabled: on, staleTime: 300_000, retry: (n, e) => !(isApiError(e) && e.status === 404) && n < 1 });
  const d = useQuery({ queryKey: ["study-design", id], queryFn: () => apiClient.gseDesign(id), enabled: on, staleTime: 300_000, retry: 1 });
  const q = useQuery({ queryKey: ["bundle-samples", id], queryFn: () => apiClient.bundleSamples(id), enabled: on, staleTime: 300_000, retry: 1 });
  const x = useExpression(id, on);
  const study = useMemo<Study | null>(() => {
    if (!s.data || d.isLoading) return null;
    const empty = new Set(s.data.series.unusable_gsm_ids ?? []);
    const samples = s.data.samples.filter((r) => isProcessed(r.status) && !r.low_qc && !empty.has(r.gsm_id));
    const inFile = new Set(samples.map((r) => r.gsm_id));
    const qc = new Map((q.data?.samples ?? []).filter((r) => inFile.has(r.gsm_id.toUpperCase())).map((r) => [r.gsm_id.toUpperCase(), r]));
    const grid = studyGrid(samples, d.data, s.data.conditions ?? []);
    const rows = d.data && d.data.tier !== "unresolved" ? contrastRows(d.data, inFile) : [];
    const called = samples.map((r) => qc.get(r.gsm_id)?.n_cells_called ?? r.n_cells ?? 0);
    return {
      gse: id, title: s.data.series.title, samples, grid, contrasts: comparisons(rows, grid), qc,
      // the summary counts the cells its figures draw; the catalog's count can be older
      cells: x.data ? x.data.pb.h.groups.cells.reduce((a, b) => a + b, 0) : called.reduce((a, b) => a + b, 0),
      spatial: samples.some((r) => r.assay_family === "Spatial" || /visium/i.test(r.protocol ?? "")),
      x: x.isError ? null : x.data, groups: x.data ? new Groups(x.data.pb.h) : null,
    };
  }, [id, s.data, d.data, d.isLoading, q.data, x.data, x.isError]);
  return { study, loading: on && !study && !s.isError, missing: isApiError(s.error) && s.error.status === 404, error: s.isError };
}

export interface TypePlan {
  node: number;
  id: string;
  label: string;
  depth: number;
  cells: number;
  status: "tested" | "effects" | "few";
  n: [number, number];
}
/** The cell types of a comparison at the lineage level, and the finer calls under them, with what each has cells for. */
export function typePlans(g: Groups, u: Units, depth: number): TypePlan[] {
  return g.at(depth, u.units.flatMap((x) => x.gsms)).map(({ node, cells }) => {
    const p = planTest(g, node, u);
    const n = g.h.nodes[node];
    return { node, id: n.id, label: n.label, depth, cells, status: p.status, n: p.n };
  }).filter((t) => t.id);
}

export interface Test {
  data: Effects | null | undefined;
  error: string | null;
  /** it is running or about to */
  coming: boolean;
}
/** Slabs fetched without being asked for, over the cell types beside the chosen one. */
const AUTO_BYTES = 12_000_000;

/** The chosen cell type's test first, then its neighbors while they are small enough to fetch unasked. */
export function useTests(s: Study, c: ContrastRowView | null, u: Units | null, types: TypePlan[], chosen: TypePlan | null, run_: "all" | "one" | "none"): Map<number, Test> {
  const want = types.filter((t) => t.status !== "few");
  const pb = s.x?.pb ?? null;
  const run = (t: TypePlan) => ({
    queryKey: ["explore-de", s.gse, c?.id, t.node],
    queryFn: () => testCellType(pb!, s.groups!, t.node, u!),
    staleTime: Infinity,
    gcTime: 1_800_000,
    retry: 1,
  });
  const ready = !!(pb && c && u && s.groups) && run_ !== "none";
  const first = useQuery({ ...run(chosen ?? ({ node: -1 } as TypePlan)), enabled: ready && !!chosen && chosen.status !== "few" });
  const others = want.filter((t) => t.node !== chosen?.node);
  const small = ready && run_ === "all" && others.reduce((a, t) => a + (pb!.slabBytes(t.node) ?? 0), 0) <= AUTO_BYTES;
  const rest = useQueries({ queries: others.map((t) => ({ ...run(t), enabled: ready && small && (!!first.data || first.isError || !chosen || chosen.status === "few") })) });
  const say = (e: unknown) => (e ? (e instanceof Error ? e.message : "The test could not run.") : null);
  const out = new Map<number, Test>();
  if (chosen) out.set(chosen.node, { data: first.data, error: say(first.error), coming: ready });
  others.forEach((t, i) => out.set(t.node, { data: rest[i].data, error: say(rest[i].error), coming: small }));
  return out;
}

/** Genes of the study by position, read one block at a time. */
export function useGenes(s: Study, at: number[]): (GeneGroups | undefined)[] {
  return useQueries({ queries: at.map((g) => ({ queryKey: ["explore-gene", s.gse, g], queryFn: () => s.x!.pb.gene(g), enabled: !!s.x && g >= 0, staleTime: Infinity, gcTime: 1_800_000, retry: 1 })) }).map((q) => q.data);
}

export const useUnits = (s: Study, c: ContrastRowView | null) => useMemo(() => (c ? unitsOf(c, s.samples) : null), [c, s.samples]);

/** Cells per sample by lineage, from the expression summary: the same cell types the comparison uses. */
export function compositionFrom(g: Groups, order: string[], shown = 7): Composition {
  const { s, cells } = g.h.groups;
  const at = new Map(order.map((x, i) => [x, i]));
  const of = (groups: number[]) => {
    const by = order.map(() => 0);
    for (const k of groups) {
      const i = at.get(g.h.samples[s[k]]);
      if (i !== undefined) by[i] += cells[k];
    }
    return by;
  };
  const sum = (by: number[]) => by.reduce((a, b) => a + b, 0);
  const add = (xs: number[][]) => order.map((_, i) => xs.reduce((a, x) => a + x[i], 0));
  const lineages = g.h.nodes.flatMap((n, k) => (n.path.length === 2 && n.id ? [{ key: n.id, label: n.label, by: of(g.under[k]) }] : []));
  // cells called no further than the compartment, and cells with no call at all
  const bare = g.h.nodes.flatMap((n, k) => (n.path.length === 1 && n.id ? [{ key: n.id, label: g.h.nodes.some((o) => o.path.length > 1 && o.path[0] === k) ? `${n.label}, no finer call` : n.label, by: of(g.under[k].filter((x) => g.h.groups.n[x] === k)) }] : []));
  const none = add(g.h.nodes.flatMap((n, k) => (n.id ? [] : [of(g.under[k])])));
  const types = [...lineages, ...bare].map((t): CellGroup => ({ ...t, cells: sum(t.by), kind: "type" })).filter((t) => t.cells > 0).sort((a, b) => b.cells - a.cells || a.label.localeCompare(b.label));
  const groups = types.length > shown + 1 ? types.slice(0, shown) : types;
  const tail = types.slice(groups.length);
  const totals = add([...types.map((t) => t.by), none]);
  return {
    samples: order,
    totals,
    cells: sum(totals),
    groups: [
      ...groups,
      ...(tail.length ? [{ key: "rest", label: `${tail.length} smaller types`, cells: tail.reduce((a, t) => a + t.cells, 0), by: add(tail.map((t) => t.by)), kind: "rest" as const }] : []),
      ...(sum(none) ? [{ key: "none", label: "no call", cells: sum(none), by: none, kind: "none" as const }] : []),
    ],
  };
}

export interface Level {
  name: string;
  reference: boolean;
  gsms: string[];
}
export interface Split {
  name: string;
  levels: Level[];
}
const MAX_LEVELS = 6;
/** What the samples can be split by: the main factor, then every other row of the design figure that varies. */
export function splits(grid: StudyGrid): Split[] {
  const out: Split[] = [];
  if (grid.main && grid.main.levels.length <= MAX_LEVELS) out.push(grid.main);
  for (const r of grid.rows) {
    if (r.constant || r.label.toLowerCase() === grid.main?.name.toLowerCase()) continue;
    const by = new Map<string, Level>();
    for (const x of r.runs) if (x.value) by.set(x.value, { name: x.value, reference: false, gsms: [...(by.get(x.value)?.gsms ?? []), ...grid.columns.slice(x.from, x.to)] });
    if (by.size > 1 && by.size <= MAX_LEVELS) out.push({ name: r.label.toLowerCase(), levels: [...by.values()] });
  }
  return out;
}

export interface LevelUnits {
  kind: "donor" | "sample";
  /** units of each level */
  levels: { id: string; gsms: string[] }[][];
}
/** Units of each level of a split: donors when every sample names one (or the study counts one per sample), else samples. */
export function levelUnits(s: Study, levels: Level[]): LevelUnits {
  const at = new Map(s.samples.map((r) => [r.gsm_id, r]));
  const all = levels.flatMap((l) => l.gsms);
  const named = all.length > 0 && all.every((g) => donorOf(at.get(g)!));
  const single = s.contrasts.some((c) => c.test.donors != null && c.reference.donors != null && c.test.donors >= c.test.nStudy && c.reference.donors >= c.reference.nStudy);
  return {
    kind: named || single ? "donor" : "sample",
    levels: levels.map((l) => {
      if (!named) return l.gsms.map((g) => ({ id: g, gsms: [g] }));
      const by = new Map<string, string[]>();
      for (const g of l.gsms) by.set(donorOf(at.get(g)!)!, [...(by.get(donorOf(at.get(g)!)!) ?? []), g]);
      return [...by].map(([id, gsms]) => ({ id, gsms }));
    }),
  };
}
