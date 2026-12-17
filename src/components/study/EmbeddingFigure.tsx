/** The study's precomputed embedding drawn by the site's plot renderer (loaded with its section, not with the page). */
import { PlotView } from "@/plot/PlotView";
import type { PlotSpec } from "@/plot/spec";
import type { Table } from "@/plot/table";

export default function EmbeddingFigure({ table, colorBy, title, subtitle }: { table: Table; colorBy: "lineage" | "sample"; title: string; subtitle: string }) {
  const spec: PlotSpec = {
    $schema: "singlet-plot/1",
    template: "embedding",
    title,
    subtitle,
    data: { table: table.name },
    encoding: { x: { field: "umap_1", title: "UMAP 1" }, y: { field: "umap_2", title: "UMAP 2" }, color: { field: colorBy, title: colorBy === "lineage" ? "Lineage" : "Sample" } },
  };
  return <PlotView spec={spec} table={table} height={420} toolbar={false} />;
}
