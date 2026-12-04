/**
 * The gallery's example specs and the loader for their tables (public/plot-gallery/, built by scripts/plot-gallery/build-examples.mjs
 * from real atlas cells). Shared by the gallery page and the performance test, so CI times exactly what the gallery draws.
 */
import type { PlotSpec, PanelsSpec } from "./spec";
import { fromBinary, fromRows, type BinaryManifest, type Table } from "./table";

export interface GalleryData { cells: Table; de: Table; dot: Table; heat: Table; violin: Table; comp: Table; enrich: Table; trajCells: Table; trajLines: Table; source: Record<string, unknown>; contrast: Record<string, unknown> }

type Json = Record<string, unknown> & { rows?: Record<string, unknown>[] };
export function tablesFrom(files: { cellsJson: BinaryManifest & { ids: string[]; source: Record<string, unknown> }; cellsBin: ArrayBuffer; de: Json; dot: Json; heat: Json; violin: Json; comp: Json; enrich: Json; traj: { cells: Record<string, unknown>[]; lines: Record<string, unknown>[] } }): GalleryData {
  return {
    cells: fromBinary("cells", files.cellsJson, files.cellsBin),
    de: fromRows("de_mono", files.de.rows!, { id: "gene" }),
    dot: fromRows("dotplot", files.dot.rows!),
    heat: fromRows("heatmap", files.heat.rows!),
    violin: fromRows("violin", files.violin.rows!, { id: "cell" }),
    comp: fromRows("composition", files.comp.rows!),
    enrich: fromRows("enrichment", files.enrich.rows!.map((r) => ({ ...r, neg_log10_q: -(r.log10_q as number) }))),
    trajCells: fromRows("b_cells", files.traj.cells, { id: "cell" }),
    trajLines: fromRows("trajectory_lines", files.traj.lines),
    source: files.cellsJson.source,
    contrast: (files.de.contrast as Record<string, unknown>) ?? {},
  };
}

export async function loadGallery(base = "/plot-gallery"): Promise<GalleryData> {
  const get = (f: string) => fetch(`${base}/${f}`).then((r) => { if (!r.ok) throw new Error(`${f}: ${r.status}`); return r; });
  const [cellsJson, cellsBin, de, dot, heat, violin, comp, enrich, traj] = await Promise.all([
    get("cells.json").then((r) => r.json()), get("cells.bin").then((r) => r.arrayBuffer()),
    ...["de_mono", "dotplot", "heatmap", "violin", "composition", "enrichment", "trajectory"].map((f) => get(`${f}.json`).then((r) => r.json())),
  ]);
  type Files = Parameters<typeof tablesFrom>[0];
  return tablesFrom({ cellsJson, cellsBin, de, dot, heat, violin, comp, enrich, traj } as Files);
}

const EX = { example: true, source: "GSE165080 (6 samples), singlet.bio atlas" };
const LINEAGE = "lineage";

/** One entry per template, in gallery order. `table` names a key of GalleryData. */
export const GALLERY: { id: string; table: keyof GalleryData; spec: PlotSpec; note: string }[] = [
  {
    id: "embedding-category", table: "cells", note: "Session-fixed colors with centroid labels; ten colored levels at most, the rest fold into Other. Lasso or box-select cells and the selection appears in every linked panel.",
    spec: { $schema: "singlet-plot/1", template: "embedding", title: "Blood cells by lineage", subtitle: "UMAP of 23,336 cells; lineages grouped from atlas cell-type labels", data: { table: "cells" }, encoding: { x: { field: "umap_1", title: "UMAP 1" }, y: { field: "umap_2", title: "UMAP 2" }, color: { field: LINEAGE, title: "Lineage" } }, provenance: EX },
  },
  {
    id: "embedding-fine", table: "cells", note: "49 preview-depth cell types: the ten largest keep colors, the rest share Other and stay searchable.",
    spec: { $schema: "singlet-plot/1", template: "embedding", title: "Atlas cell-type labels", subtitle: "Preview depth; many levels fold into Other", data: { table: "cells" }, encoding: { x: { field: "umap_1", title: "UMAP 1" }, y: { field: "umap_2", title: "UMAP 2" }, color: { field: "cell_type", title: "Cell type" } }, provenance: EX },
  },
  {
    id: "embedding-gene", table: "cells", note: "A gene on the one-hue ramp, highest values drawn on top.",
    spec: { $schema: "singlet-plot/1", template: "embedding", title: "LYZ expression", subtitle: "log-normalized counts", data: { table: "cells" }, encoding: { x: { field: "umap_1", title: "UMAP 1" }, y: { field: "umap_2", title: "UMAP 2" }, color: { field: "LYZ", title: "LYZ", palette: "sequential" } }, provenance: EX },
  },
  {
    id: "geneset-score", table: "cells", note: "A gene-set score on the diverging ramp, centered on zero.",
    spec: { $schema: "singlet-plot/1", template: "embedding", title: "Interferon alpha response score", subtitle: "Mean z-score of the Hallmark gene set per cell", data: { table: "cells" }, encoding: { x: { field: "umap_1", title: "UMAP 1" }, y: { field: "umap_2", title: "UMAP 2" }, color: { field: "ifn_alpha_score", title: "Score (mean z)", palette: "diverging" } }, provenance: EX },
  },
  {
    id: "volcano", table: "de", note: "Top hits labeled without collisions; the view can force labels (here FCGR3A and CD14).",
    spec: { $schema: "singlet-plot/1", template: "volcano", title: "CD14 vs CD16 monocytes", subtitle: "Welch test on log-normalized counts, BH-adjusted", data: { table: "de_mono", ids: "gene" }, encoding: { x: { field: "log2fc", title: "log2 fold change" }, y: { field: "neg_log10_padj", title: "−log10 adjusted p" }, label: { field: "gene" } }, options: { groupA: "CD14", groupB: "CD16", fcThreshold: 1 }, view: { labels: ["FCGR3A", "CD14"] }, provenance: EX },
  },
  {
    id: "ma", table: "de", note: "Same table as the volcano, mean expression against fold change.",
    spec: { $schema: "singlet-plot/1", template: "ma", title: "CD14 vs CD16 monocytes (MA)", data: { table: "de_mono", ids: "gene" }, encoding: { x: { field: "base_mean", title: "Mean log-normalized expression" }, y: { field: "log2fc", title: "log2 fold change" }, label: { field: "gene" }, value: { field: "neg_log10_padj" } }, options: { groupA: "CD14", groupB: "CD16" }, provenance: EX },
  },
  {
    id: "dotplot", table: "dot", note: "Dot area is the fraction expressing; color is mean expression scaled per gene.",
    spec: { $schema: "singlet-plot/1", template: "dotplot", title: "Marker genes by lineage", subtitle: "Top three markers per lineage against all other cells", data: { table: "dotplot" }, encoding: { x: { field: "gene", title: "Gene" }, y: { field: "group", title: "Lineage" }, color: { field: "mean_expr", title: "Mean expression" }, size: { field: "frac_expr", title: "Fraction expressing" } }, provenance: EX },
  },
  {
    id: "heatmap", table: "heat", note: "Row z-scores with average-linkage clustering of genes and lineages.",
    spec: { $schema: "singlet-plot/1", template: "heatmap", title: "Lineage markers, clustered", data: { table: "heatmap" }, encoding: { y: { field: "gene" }, x: { field: "group" }, color: { field: "mean_expr", title: "Mean expression" } }, options: { cluster: "both", scaleRows: "z" }, provenance: EX },
  },
  {
    id: "violin", table: "violin", note: "One top marker per row; up to 600 cells per lineage. Colors match the embedding's lineages.",
    spec: { $schema: "singlet-plot/1", template: "violin", title: "Marker expression per lineage", data: { table: "violin" }, encoding: { x: { field: "group", title: "Lineage" }, y: { field: "expr", title: "log-normalized expression" }, facet: { field: "gene", title: "Gene" } }, options: { colorKey: LINEAGE }, provenance: EX },
  },
  {
    id: "composition", table: "comp", note: "Lineage fractions per sample; same colors as every other lineage panel.",
    spec: { $schema: "singlet-plot/1", template: "composition", title: "Lineage composition per sample", data: { table: "composition" }, encoding: { x: { field: "sample", title: "Sample" }, color: { field: "group", title: "Lineage" }, y: { field: "fraction" } }, options: { colorKey: LINEAGE }, provenance: EX },
  },
  {
    id: "enrichment", table: "enrich", note: "Hypergeometric test of the top 300 genes each way against Hallmark sets; dot size is the overlap.",
    spec: { $schema: "singlet-plot/1", template: "enrichment", title: "Hallmark sets in monocyte DE genes", data: { table: "enrichment" }, encoding: { y: { field: "term" }, x: { field: "neg_log10_q", title: "−log10 adjusted p" }, color: { field: "direction", title: "Genes" }, size: { field: "overlap", title: "overlap" } }, options: { top: 10, style: "lollipop", splitLabel: true }, provenance: EX },
  },
  {
    id: "trajectory", table: "trajCells", note: "An ordering field drawn as a path over the embedding.",
    spec: { $schema: "singlet-plot/1", template: "trajectory", title: "B-lineage cells ordered by their PC1", subtitle: "Rank along the first principal component of B and plasma cells", data: { table: "b_cells" }, encoding: { x: { field: "x", title: "UMAP 1" }, y: { field: "y", title: "UMAP 2" }, order: { field: "pseudotime", title: "PC1 rank" } }, provenance: EX },
  },
  {
    id: "line", table: "trajLines", note: "Binned means with standard-error ribbons and direct end labels.",
    spec: { $schema: "singlet-plot/1", template: "line", title: "Genes most correlated with the PC1 ordering", data: { table: "trajectory_lines" }, encoding: { x: { field: "pseudotime", title: "PC1 rank (0–1)" }, y: { field: "mean_expr", title: "Mean expression" }, color: { field: "gene", title: "Gene" }, error: { field: "sem" } }, provenance: EX },
  },
];

/** A linked multi-panel layout: lasso on either embedding, the selection dims everything else in both. */
export const GALLERY_PANELS: PanelsSpec = {
  $schema: "singlet-plot/1", template: "panels", title: "Linked panels", columns: 2, link: { selection: true, categories: true },
  panels: [GALLERY[0].spec, GALLERY[3].spec],
};
