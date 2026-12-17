import { useMemo } from "react";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { useWidth } from "@/hooks/useWidth";
import { gridTitle, type StudyGrid } from "@/lib/study-grid";
import { Figure, fits, levelPaint } from "./figure";
import type { ConditionFilter } from "./ConditionsPanel";

interface Props {
  grid: StudyGrid;
  cells: Record<string, number | null | undefined>;
  /** what the design rests on, for the footer */
  source: string;
  active: ConditionFilter | null;
  onToggle: (f: ConditionFilter) => void;
}

/** The study's design, one column per sample: the groups, what else the record states, and the cells called in each. */
export function DesignGrid({ grid, cells, source, active, onToggle }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { columns, main, rows } = grid;
  const narrow = width < 520;
  const labW = narrow ? 84 : 132;
  const cw = (width - labW) / Math.max(1, columns.length);
  const gap = cw > 24 ? 3 : cw > 8 ? 1.5 : cw > 4 ? 0.5 : 0;
  const x = (i: number) => labW + i * cw;
  const top = useMemo(() => Math.max(1, ...columns.map((g) => cells[g] ?? 0)), [columns, cells]);
  const hasRef = !!main?.levels[0]?.reference;
  const anyCells = columns.some((g) => (cells[g] ?? 0) > 0);
  const missing = grid.missing;

  let y = 4;
  const drawn = rows.map((r, k) => {
    const h = k === 0 && main ? 26 : 24;
    const at = y;
    y += h + 8;
    return { r, at, h, isMain: k === 0 && !!main };
  });
  const barsAt = y;
  if (anyCells) y += 58;
  const ids = cw >= 66 || (narrow && cw >= 28);
  if (ids) y += 14;

  return (
    <Figure
      title={gridTitle(grid)}
      cap={`One column per sample. Rows are what the ${grid.curated ? "GEO record states for each sample" : "submitter wrote for each sample in GEO"}.`}
      meta={source}
    >
      {main && (
        <div className="keys" role="group" aria-label={`Groups by ${main.name}`}>
          {main.levels.map((l, i) => {
            const p = levelPaint(i, hasRef);
            const on = active?.key === main.name && active.value === l.name;
            return (
              <button key={l.name} type="button" className={`key${on ? " on" : ""}`} aria-pressed={on} title={on ? "Show every sample in the table again" : "Show only these samples in the table"} onClick={() => onToggle({ key: main.name, value: l.name, gsms: new Set(l.gsms) })}>
                <i style={{ background: p.fill, borderColor: p.stroke }} aria-hidden="true" />
                {l.name}
                <small>{fmtInt(l.gsms.length)} {l.gsms.length === 1 ? "sample" : "samples"}</small>
              </button>
            );
          })}
        </div>
      )}
      <div ref={ref}>
        <svg width={width} height={y} role="img" aria-label={`${gridTitle(grid)}. ${columns.length} samples.`}>
          {drawn.map(({ r, at, h, isMain }) => (
            <g key={r.label}>
              <text x={0} y={at + h / 2 + 4} className="lab">
                <title>{r.label}</title>
                {r.label.length > (narrow ? 12 : 20) ? `${r.label.slice(0, narrow ? 11 : 19)}…` : r.label}
              </text>
              {r.runs.map((run) => {
                const p = isMain ? levelPaint(run.level, hasRef) : null;
                const w = (run.to - run.from) * cw - 2 * gap;
                const text = run.value === null ? "" : r.constant && fits(`${run.value}, the same in every sample`, w) ? `${run.value}, the same in every sample` : run.value;
                // the main factor draws a box per sample while boxes are wide enough to count
                const each = isMain && cw > 10;
                return (
                  <g key={run.from}>
                    <title>{`${r.label}: ${run.value ?? "not stated"} · ${run.to - run.from} ${run.to - run.from === 1 ? "sample" : "samples"}`}</title>
                    {each ? (
                      columns.slice(run.from, run.to).map((g, j) => (
                        <rect key={g} x={x(run.from + j) + gap} y={at} width={Math.max(0.5, cw - 2 * gap)} height={h} rx={Math.min(5, cw / 5)} fill={p!.fill} stroke={p!.stroke} strokeWidth={1.5} strokeDasharray={run.level < 0 ? "3 3" : undefined} />
                      ))
                    ) : (
                      <rect
                        x={x(run.from) + gap}
                        y={at}
                        width={Math.max(0.5, w)}
                        height={h}
                        rx={Math.min(5, w / 5)}
                        fill={isMain ? p!.fill : run.level < 0 ? "none" : "var(--sel)"}
                        stroke={isMain ? p!.stroke : run.level < 0 ? "var(--hair2)" : "none"}
                        strokeDasharray={run.level < 0 ? "3 3" : undefined}
                      />
                    )}
                    {!isMain && text && fits(text, w) && (
                      <text x={x(run.from) + gap + w / 2} y={at + h / 2 + 4} textAnchor="middle">
                        {text}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          ))}
          {anyCells && (
            <g>
              <text x={0} y={barsAt + 36} className="lab">
                Cells called
              </text>
              {columns.map((g, i) => {
                const n = cells[g] ?? 0;
                const h = (n / top) * 38;
                const w = Math.max(0.5, Math.min(32, cw * 0.62));
                const t = cw >= 46 ? fmtInt(n) : fmtCompact(n);
                return (
                  <g key={g}>
                    <title>{`${g}: ${fmtInt(n)} cells`}</title>
                    <rect x={x(i) + (cw - w) / 2} y={barsAt + 54 - h} width={w} height={h} rx={Math.min(2, w / 4)} fill="var(--ink4)" />
                    {cw >= 30 && (
                      <text x={x(i) + cw / 2} y={barsAt + 50 - h} textAnchor="middle" className="sm">
                        {t}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          )}
          {ids &&
            columns.map((g, i) => (
              <text key={g} x={x(i) + cw / 2} y={y - 3} textAnchor="middle" className="id">
                {cw >= 66 ? g : `…${g.slice(-3)}`}
              </text>
            ))}
        </svg>
      </div>
      {missing.length > 0 && (
        <p className="note">
          <b>Not stated for any sample:</b> {missing.length < 2 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`}.
        </p>
      )}
    </Figure>
  );
}
