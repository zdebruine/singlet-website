import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { useInView } from "@/hooks/useInView";
import { useWidth } from "@/hooks/useWidth";
import { ask } from "@/lib/find-api";
import type { CubeWire } from "@/lib/cube";
import { composition, compositionCsv, compositionTitle, type CellGroup } from "@/lib/study-cells";
import type { StudyGrid } from "@/lib/study-grid";
import { Figure, SaveTable } from "./figure";

const FIRST = 30;
const paint = (g: CellGroup, i: number) => (g.kind === "none" ? "var(--cn)" : g.kind === "rest" ? "var(--co)" : `var(--c${i % 8})`);

/** Each sample's cells by lineage, as bars in the order of the design figure. Reads the cells tables once it comes into view. */
export function CellShares({ gse, grid, spots, counted }: { gse: string; grid: StudyGrid; spots: boolean; /** cells the page's header counts */ counted: number }) {
  const [host, seen] = useInView<HTMLElement>("400px");
  const [box, width] = useWidth<HTMLDivElement>();
  const [all, setAll] = useState(false);
  const [by, setBy] = useState<"share" | "cells">("share");
  const { data, isError } = useQuery({
    queryKey: ["study-cells", gse],
    queryFn: async ({ signal }) => {
      const { answer } = await ask({ where: { field: "study", any: [gse] }, ai: false }, signal);
      return answer.cube && "rows" in answer.cube && typeof answer.cube.rows === "object" ? (answer.cube as CubeWire) : null;
    },
    enabled: seen,
    staleTime: 600_000,
    retry: 1,
  });
  const c = useMemo(() => (data ? composition(data, grid.columns) : null), [data, grid.columns]);
  const levelOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of grid.main?.levels ?? []) for (const g of l.gsms) m.set(g, m.has(g) ? `${m.get(g)} + ${l.name}` : l.name);
    return (g: string) => (grid.main ? (m.get(g) ?? "not stated") : null);
  }, [grid]);

  if (isError || data === null || (c && c.cells === 0)) return null;
  const unit = spots ? "spot" : "cell";
  const narrow = width < 520;
  const labW = narrow ? 48 : 92;
  const plot = width - labW - (by === "cells" ? 56 : 10);
  const top = c ? Math.max(1, ...c.totals) : 1;
  const shown = c ? (all ? c.samples : c.samples.slice(0, FIRST)) : [];
  const lines: { y: number; head?: string; i?: number }[] = [];
  let y = 0;
  let last: string | null = null;
  shown.forEach((g, i) => {
    const l = levelOf(g);
    if (l !== null && l !== last) {
      y += i ? 14 : 0;
      lines.push({ y: y + 12, head: l });
      y += 18;
      last = l;
    }
    lines.push({ y, i });
    y += 18;
  });

  return (
    <section ref={host} className="sec" aria-labelledby="cells-h">
      <h2 id="cells-h">Cells in this study</h2>
      <p>
        Types are called from each {unit}'s expression by one labeller across the atlas, shown here at the lineage level.{" "}
        <Link to="/docs/labels#cell-type" className="u">
          How well they agree with authors
        </Link>
      </p>
      {!c ? (
        <div className="shim" aria-busy="true" aria-label="Loading cell types" />
      ) : (
        <Figure
          title={compositionTitle(c)}
          cap={by === "share" ? `Each bar is one sample. Width is the share of that sample's ${unit}s.` : `Each bar is one sample. Width is the number of ${unit}s called.`}
          meta={`${fmtInt(c.cells)} labeled ${unit}s in ${fmtInt(c.samples.length)} ${c.samples.length === 1 ? "sample" : "samples"}${counted > 0 && Math.abs(c.cells - counted) > counted * 0.01 ? `. The catalog counts ${fmtInt(counted)}: the files label ${c.cells > counted ? "more" : "fewer"} ${unit}s than passed the count` : ""}`}
          actions={
            <>
              <span className="seg" role="group" aria-label="Bar width">
                <button type="button" aria-pressed={by === "share"} onClick={() => setBy("share")}>Share</button>
                <button type="button" aria-pressed={by === "cells"} onClick={() => setBy("cells")}>Count</button>
              </span>
              <SaveTable name={`${gse}_cells_by_type.csv`} text={() => compositionCsv(c, levelOf)} />
            </>
          }
        >
          <ul className="legend">
            {c.groups.map((g, i) => (
              <li key={g.key}>
                <i style={{ background: paint(g, i) }} aria-hidden="true" />
                {g.label}
              </li>
            ))}
          </ul>
          <div ref={box}>
            <svg width={width} height={y + 24} role="img" aria-label={`${compositionTitle(c)}. ${c.groups.map((g) => `${g.label} ${Math.round((100 * g.cells) / c.cells)}%`).join(", ")}.`}>
              {lines.map((l) => {
                if (l.head !== undefined)
                  return (
                    <text key={`h${l.y}`} x={labW} y={l.y} className="sm" style={{ fontWeight: 600 }}>
                      {l.head}
                    </text>
                  );
                const i = l.i!;
                const total = c.totals[i];
                const full = by === "share" ? plot : (plot * total) / top;
                let at = labW;
                return (
                  <g key={c.samples[i]}>
                    <text x={labW - 8} y={l.y + 11} textAnchor="end" className="id">
                      {narrow ? `…${c.samples[i].slice(-3)}` : c.samples[i]}
                    </text>
                    {c.groups.map((g, k) => {
                      const w = total ? (full * g.by[i]) / total : 0;
                      const x = at;
                      at += w;
                      return w > 0 ? (
                        <rect key={g.key} x={x} y={l.y} width={Math.max(0.3, w - (w > 3 ? 1 : 0))} height={13} fill={paint(g, k)}>
                          <title>{`${c.samples[i]} · ${g.label}: ${fmtInt(g.by[i])} ${unit}s (${((100 * g.by[i]) / total).toFixed(1)}%)`}</title>
                        </rect>
                      ) : null;
                    })}
                    {by === "cells" && (
                      <text x={at + 6} y={l.y + 11} className="sm">
                        {fmtCompact(total)}
                      </text>
                    )}
                  </g>
                );
              })}
              {by === "share" &&
                [0, 25, 50, 75, 100].map((p) => (
                  <text key={p} x={labW + (plot * p) / 100} y={y + 16} textAnchor={p === 0 ? "start" : p === 100 ? "end" : "middle"} className="sm">
                    {p}%
                  </text>
                ))}
            </svg>
          </div>
          {c.samples.length > FIRST && (
            <button type="button" className="bt sm" onClick={() => setAll((v) => !v)} aria-expanded={all}>
              {all ? "Show fewer" : `Show all ${fmtInt(c.samples.length)} samples`}
            </button>
          )}
        </Figure>
      )}
    </section>
  );
}
