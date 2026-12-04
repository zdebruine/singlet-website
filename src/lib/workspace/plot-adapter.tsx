/**
 * The one place the workspace draws a plot on the page: result specs map onto the plot system's renderer (`@/plot`,
 * spec singlet-plot/1, docs/plot-renderer.md). Documents keep the vector scenes in ./plot.ts, which print in the PDF.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { PlotView as Renderer, fromRows, type PlotSpec as RendererSpec, type Table } from "@/plot";
import type { Artifact, PlotSpec } from "./types";

type Row = Record<string, unknown>;

/** A workspace result spec and its table as a singlet-plot/1 spec and a renderer table. */
export function toRenderer(spec: PlotSpec, artifacts: Artifact[]): { spec: RendererSpec; table: Table } | null {
  const art = artifacts.find((a) => a.name === spec.data) ?? artifacts[0];
  if (!art) return null;
  const base = { $schema: "singlet-plot/1" as const, title: spec.title, provenance: { source: "workspace" } };
  if (spec.template === "volcano") {
    const xf = spec.encoding.x?.field ?? "log2fc";
    const pf = spec.encoding.y?.field ?? "padj";
    const rows: Row[] = art.rows.map((r) => ({ gene: String(r.gene ?? r.gene_id ?? ""), log2fc: Number(r[xf]), neg_log10_padj: -Math.log10(Math.max(Number(r[pf]), 1e-300)) }));
    const padjMax = Number(spec.params.padj_max ?? 0.05);
    return {
      table: fromRows("de", rows, { id: "gene" }),
      spec: {
        ...base,
        template: "volcano",
        data: { table: "de", ids: "gene" },
        encoding: { x: { field: "log2fc", title: spec.encoding.x?.title ?? "log2 fold change" }, y: { field: "neg_log10_padj", title: spec.encoding.y?.title ?? "−log10 adjusted p" }, label: { field: "gene" } },
        options: { groupA: spec.labels?.a ?? "A", groupB: spec.labels?.b ?? "B", fcThreshold: Number(spec.params.lfc_min ?? 1), sigThreshold: -Math.log10(padjMax) },
      } as RendererSpec,
    };
  }
  if (spec.template === "stacked_bar") {
    // composition: one bar per group, segments by the field's values
    const rows: Row[] = art.rows.map((r) => ({ sample: String(r.group), group: String(r.value), fraction: Number(r.share) }));
    return {
      table: fromRows("composition", rows),
      spec: {
        ...base,
        template: "composition",
        data: { table: "composition" },
        encoding: { x: { field: "sample", title: "Group" }, y: { field: "fraction" }, color: { field: "group", title: spec.encoding.color?.title ?? "Value" } },
      } as RendererSpec,
    };
  }
  // top genes of a group set: a dot plot with one row
  const xf = spec.encoding.x?.field ?? "frac_expressing";
  const sf = spec.encoding.size?.field ?? "mean";
  const rows: Row[] = art.rows.slice(0, 30).map((r) => ({ gene: String(r.gene ?? ""), group: "cells", frac_expr: Number(r[xf]), mean_expr: Number(r[sf]) }));
  return {
    table: fromRows("dotplot", rows),
    spec: {
      ...base,
      template: "dotplot",
      data: { table: "dotplot" },
      encoding: { x: { field: "gene", title: "Gene" }, y: { field: "group", title: "" }, color: { field: "mean_expr", title: spec.encoding.size?.title ?? "Mean" }, size: { field: "frac_expr", title: spec.encoding.x?.title ?? "Fraction expressing" } },
    } as RendererSpec,
  };
}

export function PlotView({ spec, artifacts, className, toolbar = true }: { spec: PlotSpec; artifacts: Artifact[]; className?: string; toolbar?: boolean }) {
  const bound = useMemo(() => toRenderer(spec, artifacts), [spec, artifacts]);
  // the renderer sizes to its own box, which grows with the plot inside a flex card; give it the card's width instead
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((e) => setWidth(Math.max(240, Math.floor(e[0].contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!bound) return <p className="text-[13px] text-muted-foreground">No table to plot.</p>;
  return (
    <div ref={host} className={className} style={{ width: "100%", minWidth: 0, overflow: "hidden" }}>
      {width && <Renderer spec={bound.spec} table={bound.table} width={width} toolbar={toolbar} />}
    </div>
  );
}
