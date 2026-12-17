/**
 * The figure of one differential-expression result (loaded with the section, not with the page): a volcano plot from the site's plot
 * renderer when the result was tested, and a ranked fold-change chart when there are effect sizes only (no p values to plot).
 */
import { useMemo } from "react";
import { PlotView, useThemeMode } from "@/plot/PlotView";
import { themeFor } from "@/plot/theme";
import { fromRows } from "@/plot/table";
import type { PlotSpec } from "@/plot/spec";
import type { DeRow } from "@/lib/study-results";

interface Props {
  rows: DeRow[];
  tested: boolean;
  test: string;
  reference: string;
  title: string;
}

export default function DeFigure({ rows, tested, test, reference, title }: Props) {
  if (tested) return <Volcano rows={rows} test={test} reference={reference} title={title} />;
  return <EffectBars rows={rows} test={test} reference={reference} title={title} />;
}

function Volcano({ rows, test, reference, title }: Omit<Props, "tested">) {
  const table = useMemo(
    () =>
      fromRows(
        "de",
        rows.filter((r) => r.padj != null && Number.isFinite(r.log2fc)).map((r) => ({ gene: r.gene, log2fc: r.log2fc, neg_log10_padj: -Math.log10(Math.max(r.padj as number, 1e-300)) })),
        { id: "gene" }
      ),
    [rows]
  );
  const spec: PlotSpec = {
    $schema: "singlet-plot/1",
    template: "volcano",
    title,
    subtitle: "Each point is a gene; colored genes have adjusted p < 0.05 and at least a twofold change.",
    data: { table: "de", ids: "gene" },
    encoding: { x: { field: "log2fc", title: `log2 fold change (${test} / ${reference})` }, y: { field: "neg_log10_padj", title: "−log10 adjusted p" }, label: { field: "gene" } },
    options: { groupA: test, groupB: reference, fcThreshold: 1 },
  };
  return <PlotView spec={spec} table={table} height={360} toolbar={false} />;
}

/** Top genes each way by log2 fold change among genes at 10 or more counts per million on either side. */
function EffectBars({ rows, test, reference, title }: Omit<Props, "tested">) {
  const theme = themeFor(useThemeMode());
  const picked = useMemo(() => {
    const big = rows.filter((r) => Number.isFinite(r.log2fc) && Math.max(r.cpm_test, r.cpm_reference) >= 10);
    const up = big.filter((r) => r.log2fc > 0).sort((a, b) => b.log2fc - a.log2fc).slice(0, 10);
    const down = big.filter((r) => r.log2fc < 0).sort((a, b) => a.log2fc - b.log2fc).slice(0, 10).reverse();
    return [...up, ...down];
  }, [rows]);
  if (!picked.length) return <p className="text-[13px] text-muted-foreground">No gene reaches 10 counts per million on either side.</p>;
  const max = Math.max(...picked.map((r) => Math.abs(r.log2fc)));
  const W = 560, rowH = 16, top = 40, left = 120, right = 24, H = top + picked.length * rowH + 30;
  const x0 = left + (W - left - right) / 2;
  const sx = (v: number) => x0 + (v / max) * ((W - left - right) / 2);
  const ticks = [-max, -max / 2, 0, max / 2, max].map((v) => Math.round(v * 10) / 10);
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto max-w-[640px]" role="img" aria-label={`${title}: the ${picked.length} genes with the largest fold changes, effect sizes only`}>
        <text x={0} y={14} fontSize={13} fontWeight={600} fill={theme.ink}>{title}</text>
        <text x={0} y={30} fontSize={11} fill={theme.muted}>Effect sizes only: no test, so no gene is marked significant.</text>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={sx(t)} x2={sx(t)} y1={top - 4} y2={H - 26} stroke={t === 0 ? theme.axis : theme.grid} strokeWidth={1} />
            <text x={sx(t)} y={H - 12} fontSize={10} textAnchor="middle" fill={theme.muted}>{t}</text>
          </g>
        ))}
        {picked.map((r, i) => {
          const y = top + i * rowH + rowH / 2;
          const c = r.log2fc > 0 ? theme.up : theme.down;
          return (
            <g key={r.gene_id}>
              <title>{`${r.gene}: log2 fold change ${r.log2fc.toFixed(2)}; ${r.cpm_test.toFixed(1)} vs ${r.cpm_reference.toFixed(1)} counts per million`}</title>
              <text x={left - 6} y={y + 3.5} fontSize={10.5} textAnchor="end" fill={theme.ink}>{r.gene}</text>
              <line x1={sx(0)} x2={sx(r.log2fc)} y1={y} y2={y} stroke={c} strokeWidth={2} />
              <circle cx={sx(r.log2fc)} cy={y} r={4} fill={c} stroke={theme.bg} strokeWidth={1} />
            </g>
          );
        })}
        <text x={x0} y={H} fontSize={10.5} textAnchor="middle" fill={theme.muted}>{`log2 fold change: higher in ${reference} ← → higher in ${test}`}</text>
      </svg>
    </figure>
  );
}
