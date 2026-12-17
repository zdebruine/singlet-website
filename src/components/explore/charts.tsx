/**
 * The analysis pages' figures, as SVG drawn from numbers already computed. Every mark and label is inside the SVG, legends included, so a
 * saved figure is the figure on screen. Orange is higher and blue lower; the reference group is open gray, the group under study green.
 */
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { levelPaint } from "@/components/study/figure";
import { fmtInt } from "@/lib/catalog-display";
import { median, type Value } from "@/lib/explore/model";

const lin = (d0: number, d1: number, r0: number, r1: number) => (v: number) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);
const signed = (v: number) => (v > 0 ? `+${v}` : v === 0 ? "0" : `−${-v}`);
export const fmtQ = (q: number) => (Number.isNaN(q) ? "" : q < 0.001 ? q.toExponential(0).replace("e-", "e−").replace("e−0", "e−") : q < 0.01 ? q.toFixed(3) : q.toFixed(2));
export const pct = (v: number) => (v > 0 && v < 0.01 ? "<1%" : `${Math.round(v * 100)}%`);
const clip = (s: string, px: number, size = 6.6) => {
  const n = Math.max(4, Math.floor(px / size));
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
};
const press = (f: () => void) => ({
  role: "button",
  tabIndex: 0,
  onClick: f,
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    f();
  },
  style: { cursor: "pointer" },
});
const Line = ({ x1, y1, x2, y2, c = "var(--grid)", w = 1, dash }: { x1: number; y1: number; x2: number; y2: number; c?: string; w?: number; dash?: string }) => (
  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth={w} strokeDasharray={dash} />
);

/** Overlapping dots step off the lane instead of hiding each other. Keeps the input order. */
export function dodge(xs: number[], d: number, a = 4): number[] {
  const dy = new Array<number>(xs.length).fill(0);
  let [start, run] = [-1e9, 0];
  for (const i of xs.map((_, k) => k).sort((p, q) => xs[p] - xs[q])) {
    if (xs[i] - start < d) run++;
    else [start, run] = [xs[i], 0];
    dy[i] = run === 0 ? 0 : run % 2 ? -a : a;
  }
  return dy;
}

/** Expression colors: pale to dark, the same in every figure. */
const RAMP: [number, number, number][] = [[234, 238, 237], [207, 230, 223], [142, 203, 189], [63, 166, 151], [19, 122, 120], [14, 84, 104], [21, 47, 79]];
const RAMP_DARK: [number, number, number][] = [[35, 49, 46], [31, 74, 72], [31, 111, 105], [42, 154, 140], [98, 194, 168], [169, 226, 185], [234, 251, 211]];
export const STEPS = 32;
export const isDark = () => {
  if (typeof document === "undefined") return false;
  const t = document.documentElement.dataset.theme;
  return t === "dark" || (t !== "light" && typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme:dark)").matches);
};
export function ramp(t: number): string {
  const R = isDark() ? RAMP_DARK : RAMP;
  const x = Math.max(0, Math.min(1, t)) * (R.length - 1);
  const k = Math.min(R.length - 2, Math.floor(x));
  return `rgb(${R[k].map((v, i) => Math.round(v + (R[k + 1][i] - v) * (x - k))).join(",")})`;
}
export function RampBar({ x, y, w, left, right }: { x: number; y: number; w: number; left: string; right: string }) {
  return (
    <g>
      {Array.from({ length: STEPS }, (_, i) => (
        <rect key={i} x={x + (i * w) / STEPS} y={y} width={w / STEPS + 0.6} height={8} fill={ramp(i / (STEPS - 1))} />
      ))}
      <text x={x - 6} y={y + 8} textAnchor="end" className="sm">{left}</text>
      <text x={x + w + 6} y={y + 8} className="sm">{right}</text>
    </g>
  );
}

export interface EffectRow {
  gene: string;
  lfc: number;
  half: number;
  q: number;
}
interface EffectsProps {
  up: EffectRow[];
  down: EffectRow[];
  width: number;
  test: string;
  reference: string;
  selected?: string | null;
  onPick: (g: string) => void;
  label: string;
}
/** Genes in order of change, with 95% intervals; filled marks pass. */
export function RankedEffects({ up, down, width, test, reference, selected, onPick, label }: EffectsProps) {
  const rows = [...[...up].sort((a, b) => b.lfc - a.lfc), ...[...down].sort((a, b) => b.lfc - a.lfc)];
  const tested = rows.some((r) => !Number.isNaN(r.q));
  const narrow = width < 460;
  const [labW, qW, rh, top, gap] = [narrow ? 84 : 122, tested && !narrow ? 56 : 0, 24, 30, up.length && down.length ? 14 : 0];
  const [x0, x1] = [labW + 8, width - qW - 12];
  const m = Math.ceil(Math.max(1, ...rows.map((r) => Math.abs(r.lfc) + Math.min(r.half || 0, 3))) + 0.2);
  const X = lin(-m, m, x0, x1);
  const step = m > 6 ? 4 : m > 3 ? 2 : 1;
  const ticks: number[] = [];
  for (let v = -Math.floor(m / step) * step; v <= m; v += step) ticks.push(v);
  const yb = top + rows.length * rh + gap;
  const side = clip(test, (x1 - x0) / 2 - 72, 5.8);
  return (
    <svg width={width} height={yb + 40} role="img" aria-label={label}>
      {ticks.map((v) => (
        <g key={v}>
          <Line x1={X(v)} y1={top - 4} x2={X(v)} y2={yb} c={v === 0 ? "var(--axis)" : undefined} />
          <text x={X(v)} y={yb + 16} textAnchor="middle" className="sm">{signed(v)}</text>
        </g>
      ))}
      <text x={X(0) + 8} y={14} className="sm" style={{ fill: "var(--up)", fontWeight: 500 }}>{narrow ? "higher →" : `higher in ${side} →`}</text>
      <text x={X(0) - 8} y={14} textAnchor="end" className="sm" style={{ fill: "var(--down)", fontWeight: 500 }}>{narrow ? "← lower" : `← lower in ${side}`}</text>
      {qW > 0 && <text x={width - 2} y={14} textAnchor="end" className="sm">q value</text>}
      {rows.map((r, i) => {
        const y = top + i * rh + (i >= up.length ? gap : 0) + rh / 2;
        const c = r.lfc > 0 ? "var(--up)" : "var(--down)";
        const pass = r.q < 0.05;
        const on = r.gene === selected;
        return (
          <g key={r.gene} {...press(() => onPick(r.gene))} aria-pressed={on} aria-label={`${r.gene}, log2 fold change ${r.lfc.toFixed(2)}${Number.isNaN(r.q) ? "" : `, q ${fmtQ(r.q)}`}`} className="pick">
            <rect x={0} y={y - rh / 2} width={width} height={rh} rx={5} fill={on ? "var(--sel)" : "transparent"} />
            <text x={labW} y={y + 4.5} textAnchor="end" className="lab" style={{ fontStyle: "italic", fontWeight: on ? 600 : 400 }}>{clip(r.gene, labW - 4, narrow ? 7.8 : 7)}</text>
            {!Number.isNaN(r.half) && (
              <line x1={X(Math.max(-m, r.lfc - r.half))} x2={X(Math.min(m, r.lfc + r.half))} y1={y} y2={y} stroke={c} strokeWidth={2} strokeLinecap="round" opacity={pass ? 0.55 : 0.4} />
            )}
            <circle cx={X(r.lfc)} cy={y} r={4.6} fill={pass ? c : "var(--card)"} stroke={c} strokeWidth={1.6} />
            {qW > 0 && <text x={width - 2} y={y + 4} textAnchor="end" className="sm" style={pass ? { fill: "var(--ink)" } : undefined}>{fmtQ(r.q)}</text>}
          </g>
        );
      })}
      <text x={(x0 + x1) / 2} y={yb + 34} textAnchor="middle" className="sm">{clip(`log2 fold change, ${test} / ${reference}`, x1 - x0, 5.6)}</text>
    </svg>
  );
}

interface VolcanoProps {
  genes: (i: number) => string;
  lfc: ArrayLike<number>;
  p: ArrayLike<number>;
  q: ArrayLike<number>;
  width: number;
  height: number;
  test: string;
  reference: string;
  /** rows to name, strongest first */
  labels: number[];
  selected?: string | null;
  onPick: (g: string) => void;
  label: string;
}
const [ML, MR, MT, MB] = [46, 12, 14, 44];
/** Every tested gene. Points are zero-length strokes in three paths, so twenty thousand draw as fast as three. */
export function Volcano({ genes, lfc, p, q, width, height, test, reference, labels, selected, onPick, label }: VolcanoProps) {
  const ref = useRef<SVGSVGElement>(null);
  const [near, setNear] = useState<number | null>(null);
  const { xm, ym, line, X, Y, d } = useMemo(() => {
    const n = lfc.length;
    let [xm, ym, line] = [1, 1, Infinity];
    for (let i = 0; i < n; i++) {
      xm = Math.max(xm, Math.abs(lfc[i]));
      ym = Math.max(ym, -Math.log10(p[i]));
      if (q[i] < 0.05) line = Math.min(line, -Math.log10(p[i]));
    }
    xm = Math.ceil(xm);
    ym = Math.ceil(ym);
    const X = lin(-xm, xm, ML, width - MR);
    const Y = lin(0, ym, height - MB, MT);
    const d = ["", "", ""];
    for (let i = 0; i < n; i++) d[q[i] < 0.05 ? (lfc[i] > 0 ? 1 : 2) : 0] += `M${X(lfc[i]).toFixed(1)} ${Y(-Math.log10(p[i])).toFixed(1)}h0`;
    return { xm, ym, line, X, Y, d };
  }, [lfc, p, q, width, height]);
  const at = (i: number): [number, number] => [X(lfc[i]), Y(-Math.log10(p[i]))];
  const find = (e: { clientX: number; clientY: number }) => {
    const b = ref.current!.getBoundingClientRect();
    const [x, y] = [e.clientX - b.left, e.clientY - b.top];
    let [best, bd] = [-1, 196];
    for (let i = 0; i < lfc.length; i++) {
      const [a, c] = at(i);
      const z = (a - x) ** 2 + (c - y) ** 2;
      if (z < bd) [best, bd] = [i, z];
    }
    return best < 0 ? null : best;
  };
  // names stay clear of each other: a few places around each point, or no name
  const boxes: [number, number, number, number][] = [];
  const named = labels.filter((i) => !/^ENS/.test(genes(i))).flatMap((i) => {
    const [x, y] = at(i);
    const w = genes(i).length * 7.2;
    for (const right of [lfc[i] > 0, lfc[i] <= 0])
      for (const dy of [0, -11, 11, -20]) {
        const [x0, ty] = [right ? x + 8 : x - 8 - w, y + 4 + dy];
        const b: [number, number, number, number] = [x0, ty - 11, x0 + w, ty + 3];
        if (x0 < ML || x0 + w > width - MR || ty < 12 || boxes.some((o) => o[0] < b[2] && b[0] < o[2] && o[1] < b[3] && b[1] < o[3])) continue;
        boxes.push(b, [x - 5, y - 5, x + 5, y + 5]);
        return [{ i, x, y, tx: right ? x + 8 : x - 8, ty, right }];
      }
    return [];
  });
  const xs = xm > 8 ? 4 : xm > 4 ? 2 : 1;
  const ys = ym > 12 ? 4 : 2;
  return (
    <svg
      ref={ref}
      width={width}
      height={height}
      role="img"
      aria-label={label}
      onMouseMove={(e) => setNear(find(e))}
      onMouseLeave={() => setNear(null)}
      onClick={(e) => {
        const i = find(e);
        if (i !== null) onPick(genes(i));
      }}
      style={{ cursor: near === null ? "default" : "pointer" }}
    >
      {Array.from({ length: 2 * Math.floor(xm / xs) + 1 }, (_, i) => (i - Math.floor(xm / xs)) * xs).map((t) => (
        <g key={t}>
          <Line x1={X(t)} y1={MT} x2={X(t)} y2={height - MB} c={t === 0 ? "var(--axis)" : undefined} />
          <text x={X(t)} y={height - MB + 16} textAnchor="middle" className="sm">{signed(t)}</text>
        </g>
      ))}
      {Array.from({ length: Math.floor(ym / ys) + 1 }, (_, i) => i * ys).map((t) => (
        <g key={t}>
          <Line x1={ML} y1={Y(t)} x2={width - MR} y2={Y(t)} />
          <text x={ML - 8} y={Y(t) + 4} textAnchor="end" className="sm">{t}</text>
        </g>
      ))}
      <path d={d[0]} stroke="var(--ns)" strokeWidth={3} strokeLinecap="round" opacity={0.55} fill="none" />
      <path d={d[1]} stroke="var(--up)" strokeWidth={4.2} strokeLinecap="round" opacity={0.8} fill="none" />
      <path d={d[2]} stroke="var(--down)" strokeWidth={4.2} strokeLinecap="round" opacity={0.8} fill="none" />
      {line < Infinity && (
        <g>
          <Line x1={ML} y1={Y(line)} x2={width - MR} y2={Y(line)} c="var(--axis)" dash="3 3" />
          <text x={width - MR - 4} y={Y(line) - 5} textAnchor="end" className="sm">5% false discovery rate</text>
        </g>
      )}
      {named.map(({ i, x, y, tx, ty, right }) => {
        const on = genes(i) === selected;
        return (
          <g key={i}>
            <circle cx={x} cy={y} r={4.2} fill="none" stroke="var(--ink)" strokeWidth={on ? 2 : 1.2} />
            <text x={tx} y={ty} textAnchor={right ? "start" : "end"} className="lab halo" style={{ fontStyle: "italic", fontSize: 12, fontWeight: on ? 600 : 400 }}>{genes(i)}</text>
          </g>
        );
      })}
      {near !== null && (
        <g pointerEvents="none" data-hover="">
          <circle cx={at(near)[0]} cy={at(near)[1]} r={5} fill="none" stroke="var(--ink)" strokeWidth={1.6} />
          <text x={at(near)[0] + (lfc[near] > 0 ? -10 : 10)} y={Math.max(14, at(near)[1] - 9)} textAnchor={lfc[near] > 0 ? "end" : "start"} className="lab halo" style={{ fontSize: 12 }}>
            <tspan fontStyle="italic" fontWeight={600}>{genes(near)}</tspan> {signed(Number(lfc[near].toFixed(1)))}, q {fmtQ(q[near])}
          </text>
        </g>
      )}
      <text x={(ML + width - MR) / 2} y={height - 8} textAnchor="middle" className="sm">{clip(`log2 fold change, ${test} / ${reference}`, width - ML - MR, 5.6)}</text>
      <text transform={`translate(13 ${(MT + height - MB) / 2}) rotate(-90)`} textAnchor="middle" className="sm">−log10 p</text>
    </svg>
  );
}

export interface StripGroup {
  name: string;
  /** place in the factor's levels, for the color; 0 is the reference when `reference` is set */
  level: number;
}
export interface StripRow {
  key: string;
  label: string;
  /** dots per group; null: the unit has no value */
  values: { v: number | null; name: string }[][];
  /** share expressing per group, drawn as a bar */
  share?: (number | null)[];
  right?: { text: string; strong: boolean };
  swatch?: string;
}
type Kind = "log1p" | "share" | "linear" | "log";
const K = (v: number) => (v >= 1e6 ? `${v / 1e6}M` : v >= 1000 ? `${v / 1000}k` : String(v));
interface Scale {
  f: (v: number) => number;
  min: number;
  max: number;
  ticks: [number, string][];
}
function scaleOf(kind: Kind, all: number[]): Scale {
  const hi = Math.max(...all, 0);
  if (kind === "share") return { f: (v) => (v <= 0 ? -1.45 : Math.max(-1.2, Math.log10(v * 100))), min: -1.45, max: 2, ticks: [[0, "0"], [0.001, "0.1%"], [0.01, "1%"], [0.1, "10%"], [1, "100%"]] };
  if (kind === "log1p") {
    const m = Math.max(1, Math.ceil(Math.log10(hi + 1)));
    return { f: (v) => Math.log10(v + 1), min: 0, max: m, ticks: Array.from({ length: m + 1 }, (_, k): [number, string] => [k ? 10 ** k : 0, k ? K(10 ** k) : "0"]) };
  }
  if (kind === "log" && all.length && Math.min(...all) > 0) {
    const lo = Math.min(...all);
    const steps: number[] = [];
    for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const m of [1, 2, 5]) steps.push(m * 10 ** e);
    const a = Math.max(0, steps.findIndex((v) => v > lo) - 1);
    const b = Math.max(a + 1, steps.findIndex((v) => v >= hi));
    const on = steps.slice(a, b + 1);
    const thin = on.length > 6 ? on.filter((v) => Math.abs(Math.log10(v) - Math.round(Math.log10(v))) < 1e-9) : on;
    return { f: Math.log10, min: Math.log10(on[0]), max: Math.log10(on[on.length - 1]), ticks: thin.map((v): [number, string] => [v, K(v)]) };
  }
  const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find((s) => hi / s <= 5) ?? 10 ** Math.ceil(Math.log10(hi / 5));
  const max = Math.max(step, Math.ceil(hi / step) * step);
  return { f: (v) => v, min: 0, max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i): [number, string] => [i * step, String(Number((i * step).toFixed(2)))]) };
}

interface StripsProps {
  rows: StripRow[];
  groups: StripGroup[];
  reference: boolean;
  width: number;
  scale: Kind;
  title?: string;
  unit: string;
  selected?: string | null;
  onPick?: (key: string) => void;
  label: string;
  rightTitle?: string;
  /** each row on a scale of its own */
  perRow?: Kind[];
  empty?: string;
}
/** One dot per unit, a tick at each group's median, one row per cell type or measure. */
export function Strips({ rows, groups, reference, width, scale, title, unit, selected, onPick, label, rightTitle, perRow, empty = "fewer than 10 cells in each" }: StripsProps) {
  const stack = width < 480;
  const bars = rows.some((r) => r.share);
  const labW = stack ? 0 : Math.min(190, 24 + Math.max(...rows.map((r) => r.label.length)) * 6.8);
  const right = bars ? (stack ? 76 : 104) : rows.some((r) => r.right) ? 52 : 0;
  const lane = groups.length > 3 ? 16 : 22;
  const head = stack ? 24 : 0;
  const foot = perRow ? 20 : 0;
  const rh = Math.max(40, groups.length * lane + 18) + head + foot;
  // the legend wraps
  let [lx, ly] = [0, 0];
  const keys = [...groups, null].map((g) => {
    const w = g ? 24 + clip(g.name, 220).length * 6 : 190;
    if (lx && lx + w > width) [lx, ly] = [0, ly + 18];
    const at = { g, x: lx, y: ly };
    lx += w + 8;
    return at;
  });
  const top = ly + 44;
  const [x0, x1] = [labW + 16, width - right - 14];
  const yb = top + rows.length * rh;
  const numbers = (r: StripRow) => r.values.flat().flatMap((v) => (v.v === null ? [] : [v.v]));
  const shared = perRow ? null : scaleOf(scale, rows.flatMap(numbers));
  return (
    <svg width={width} height={yb + (perRow ? 6 : 42)} role="img" aria-label={label}>
      {keys.map(({ g, x, y }, i) => {
        if (!g) return <text key="unit" x={x} y={y + 12} className="sm">{`one dot per ${unit} · tick: median`}</text>;
        const p = levelPaint(g.level, reference);
        return (
          <g key={i}>
            <circle cx={x + 6} cy={y + 8} r={4.6} fill={p.fill} stroke={p.stroke} strokeWidth={1.5} />
            <text x={x + 16} y={y + 12}>{clip(g.name, 220)}</text>
          </g>
        );
      })}
      {rightTitle && <text x={width - 2} y={top - 8} textAnchor="end" className="sm">{rightTitle}</text>}
      {rows.map((r, i) => {
        const y = top + i * rh;
        const on = r.key === selected;
        const s = shared ?? scaleOf(perRow![i], numbers(r));
        const X = (v: number) => lin(s.min, s.max, x0, x1)(s.f(v));
        const body = y + head;
        const bodyH = rh - head - foot;
        const mid = body + bodyH / 2;
        return (
          <g key={r.key} {...(onPick ? { ...press(() => onPick(r.key)), "aria-label": r.label, "aria-pressed": on, className: "pick" } : {})}>
            <rect x={0} y={y + 1} width={width} height={rh - 2} rx={6} fill={on ? "var(--sel)" : "transparent"} />
            {i > 0 && <Line x1={0} y1={y} x2={width} y2={y} />}
            {s.ticks.map(([v, t]) => (
              <g key={t}>
                <Line x1={X(v)} y1={perRow ? body + 6 : body} x2={X(v)} y2={body + bodyH} dash={scale === "share" && v === 0 ? "2 3" : undefined} />
                {perRow && <text x={X(v)} y={body + bodyH + 13} textAnchor="middle" className="sm">{t}</text>}
              </g>
            ))}
            {r.swatch && <rect x={stack ? 2 : labW - 9} y={stack ? y + 9 : mid - 5} width={9} height={9} rx={2} fill={r.swatch} />}
            <text x={stack ? (r.swatch ? 17 : 6) : labW - (r.swatch ? 16 : 0)} y={stack ? y + 18 : mid + 4.5} textAnchor={stack ? "start" : "end"} className="lab" style={{ fontWeight: on ? 600 : 400 }}>
              {stack ? r.label : clip(r.label, labW - (r.swatch ? 16 : 0))}
            </text>
            {groups.map((g, k) => {
              const yy = mid + (k - (groups.length - 1) / 2) * lane;
              const have = (r.values[k] ?? []).flatMap((v) => (v.v === null ? [] : [{ v: v.v, name: v.name }]));
              const p = levelPaint(g.level, reference);
              const xs = have.map((v) => X(v.v));
              const dy = dodge(xs, 7, lane > 18 ? 4 : 2.5);
              const m = X(median(have.map((v) => v.v)));
              const sh = r.share?.[k];
              return (
                <g key={k}>
                  {have.length === 0 ? (
                    <text x={x0 + 4} y={yy + 4} className="sm">{empty}</text>
                  ) : (
                    <>
                      <Line x1={m} x2={m} y1={yy - lane / 2 + 1} y2={yy + lane / 2 - 1} c={p.dark ? p.stroke : "var(--ink2)"} w={1.8} />
                      {have.map((v, j) => (
                        <circle key={v.name} cx={xs[j]} cy={yy + dy[j]} r={have.length > 40 ? 3 : 4.2} fill={p.fill} fillOpacity={p.dark ? 0.85 : 1} stroke={p.stroke} strokeWidth={1.5}>
                          <title>{`${v.name}: ${scale === "share" ? `${(v.v * 100).toFixed(1)}%` : v.v >= 100 ? fmtInt(Math.round(v.v)) : Number(v.v.toPrecision(3))}`}</title>
                        </circle>
                      ))}
                    </>
                  )}
                  {sh != null && (
                    <>
                      <rect x={width - right + 2} y={yy - 3} width={right - 42} height={6} rx={3} fill="var(--grid)" />
                      <rect x={width - right + 2} y={yy - 3} width={Math.max(sh > 0 ? 2 : 0, (right - 42) * sh)} height={6} rx={3} fill={p.dark ? p.stroke : "var(--ctl)"} />
                      <text x={width - 2} y={yy + 4} textAnchor="end" className="sm">{pct(sh)}</text>
                    </>
                  )}
                </g>
              );
            })}
            {r.right && <text x={width - 2} y={mid + 4} textAnchor="end" className="sm" style={r.right.strong ? { fill: "var(--ink)", fontWeight: 600 } : undefined}>{r.right.text}</text>}
          </g>
        );
      })}
      {shared && shared.ticks.map(([v, t]) => (
        <text key={t} x={lin(shared.min, shared.max, x0, x1)(shared.f(v))} y={yb + 16} textAnchor="middle" className="sm">{t}</text>
      ))}
      {shared && title && <text x={(x0 + x1) / 2} y={yb + 34} textAnchor="middle" className="sm">{title}</text>}
    </svg>
  );
}

const Heads = ({ genes, x, y }: { genes: string[]; x: (j: number) => number; y: number }) => (
  <>
    {genes.map((g, j) => (
      <text key={g} transform={`translate(${x(j) + 3} ${y}) rotate(-42)`} className="lab" style={{ fontStyle: "italic" }}>{clip(g, 12, 1)}</text>
    ))}
  </>
);
export const MATRIX_MAX = 14;
const l2 = (v: number) => Math.log2(v + 1);

/** Columns shared by the two gene matrices, so one stands above the other. */
function columns(width: number, n: number, narrowLab: number) {
  const narrow = width < 620;
  const labW = narrow ? narrowLab : 348;
  const cw = Math.max(26, Math.min(56, Math.floor((width - labW - 34) / Math.max(1, n))));
  return { narrow, labW, cw, W: Math.max(width, labW + cw * n + 34), X: (j: number) => labW + 8 + j * cw + cw / 2 };
}

export interface MatrixRow {
  key: string;
  /** on the first row of its block */
  head?: string;
  sub?: string;
  label: string;
  level: number;
  units: number;
  cells: ({ mean: number; share: number } | null)[];
}
/** Genes by cell type and group: color is the mean across units, size the share of cells. `tiles`: color only. */
export function DotMatrix({ genes, rows, width, tiles, reference, unit, label }: { genes: string[]; rows: MatrixRow[]; width: number; tiles: boolean; reference: boolean; unit: string; label: string }) {
  const { narrow, labW, cw, W, X } = columns(width, genes.length, 172);
  const r0 = Math.min(11.5, cw / 2 - 1);
  const [rh, top] = [27, narrow && !tiles ? 152 : 116];
  const [kx, ky] = narrow ? [0, 40] : [290, 0];
  let y = top;
  const at = rows.map((r, i) => {
    if (i && r.head) y += 9;
    const line = i && r.head ? y - 4.5 : null;
    if (narrow && r.head) y += 20;
    y += rh;
    return { cy: y - rh / 2, line };
  });
  return (
    <svg width={W} height={y + 6} role="img" aria-label={label}>
      <text x={0} y={12} className="sm">mean expression, log2 counts per million</text>
      <RampBar x={14} y={22} w={150} left="0" right={String(MATRIX_MAX)} />
      {!tiles && (
        <g>
          <text x={kx} y={ky + 12} className="sm">cells expressing</text>
          {[0.05, 0.25, 0.5, 1].map((f, i) => (
            <g key={f}>
              <circle cx={kx + 12 + i * 56} cy={ky + 28} r={r0 * Math.sqrt(f)} fill="var(--ns)" />
              <text x={kx + 12 + i * 56 + r0 * Math.sqrt(f) + 4} y={ky + 32} className="sm">{f * 100}%</text>
            </g>
          ))}
        </g>
      )}
      <Heads genes={genes} x={X} y={top - 12} />
      <text x={labW - 4} y={top - 10} textAnchor="end" className="sm">{unit}s</text>
      {rows.map((r, i) => {
        const { cy, line } = at[i];
        const p = levelPaint(r.level, reference);
        return (
          <g key={r.key}>
            {line !== null && <Line x1={0} y1={line} x2={labW + 8 + cw * genes.length} y2={line} />}
            {r.head && <text x={0} y={narrow ? cy - rh / 2 - 5 : cy + 4.5} className="lab" style={{ fontWeight: 600 }}>{clip(r.head, narrow ? width - 10 : 196, 7)}</text>}
            {r.sub && !narrow && <text x={0} y={cy + 3} className="sm">{r.sub}</text>}
            <circle cx={narrow ? 6 : 212} cy={cy} r={4} fill={p.fill} stroke={p.stroke} strokeWidth={1.5} />
            <text x={narrow ? 16 : 223} y={cy + 4}>{clip(r.label, narrow ? 126 : 106, 5.7)}</text>
            <text x={labW - 4} y={cy + 4} textAnchor="end" className="sm">{r.units}</text>
            {r.units === 0 ? (
              <text x={labW + 12} y={cy + 4} className="sm">fewer than 10 cells in each {unit}</text>
            ) : (
              r.cells.map((c, j) => {
                if (!c) return null;
                const title = <title>{`${genes[j]}, ${r.label}: mean ${c.mean.toFixed(1)}, ${pct(c.share)} of cells`}</title>;
                return tiles ? (
                  <rect key={j} x={X(j) - cw / 2 + 1} y={cy - rh / 2 + 1} width={cw - 2} height={rh - 2} rx={2} fill={ramp(c.mean / MATRIX_MAX)}>{title}</rect>
                ) : (
                  <circle key={j} cx={X(j)} cy={cy} r={Math.max(0.9, r0 * Math.sqrt(c.share))} fill={ramp(c.mean / MATRIX_MAX)} stroke={c.mean / MATRIX_MAX < 0.25 ? "var(--edge)" : "none"} strokeWidth={0.8}>{title}</circle>
                );
              })
            )}
          </g>
        );
      })}
    </svg>
  );
}

export interface UnitRow {
  key: string;
  group: string;
  level: number;
  name: string;
  note: string;
  cpm: (number | null)[];
}
/** The same genes, one row per unit. */
export function UnitHeatmap({ genes, rows, width, reference, label }: { genes: string[]; rows: UnitRow[]; width: number; reference: boolean; label: string }) {
  const { narrow, labW, cw, W, X } = columns(width, genes.length, 112);
  const rh = rows.length > 60 ? 12 : 21;
  let y = 76;
  const at = rows.map((r, i) => {
    const first = i === 0 || rows[i - 1].group !== r.group;
    if (first && i) y += 10;
    if (first && narrow) y += 20;
    y += rh;
    return { cy: y - rh / 2, first };
  });
  return (
    <svg width={W} height={y + 6} role="img" aria-label={label}>
      <Heads genes={genes} x={X} y={64} />
      {rows.map((r, i) => {
        const { cy, first } = at[i];
        const p = levelPaint(r.level, reference);
        return (
          <g key={r.key}>
            {first && (
              <>
                <circle cx={6} cy={narrow ? cy - rh / 2 - 9 : cy} r={4} fill={p.fill} stroke={p.stroke} strokeWidth={1.5} />
                <text x={17} y={narrow ? cy - rh / 2 - 5 : cy + 4.5} className="lab" style={{ fontWeight: 600 }}>{clip(r.group, narrow ? width - 20 : 152, 6.8)}</text>
              </>
            )}
            {rh > 14 && <text x={narrow ? labW - 4 : 176} y={cy + 4} textAnchor={narrow ? "end" : "start"} className="id">{clip(r.name, 96)}</text>}
            {rh > 14 && !narrow && <text x={labW - 4} y={cy + 4} textAnchor="end" className="sm">{clip(r.note, 98, 5.6)}</text>}
            {r.cpm.map((v, j) => (
              <rect key={j} x={X(j) - cw / 2 + 1} y={cy - rh / 2 + 1} width={cw - 2} height={rh - 2} rx={2} fill={v === null ? "none" : ramp(l2(v) / MATRIX_MAX)} stroke={v === null ? "var(--grid)" : "none"}>
                <title>{`${r.name}, ${genes[j]}: ${v === null ? "fewer than 10 cells" : `${l2(v).toFixed(1)} log2 counts per million`}`}</title>
              </rect>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

interface SpotsProps {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  /** color step of each spot; -1 leaves it out */
  t: ArrayLike<number>;
  r: number;
  width: number;
  /** x0, y0, x1, y1 of the slide */
  box: [number, number, number, number];
  colors: (i: number) => string;
  label: string;
}
/** A slide: spots as zero-length strokes, one path per color step. */
export function Spots({ x, y, t, r, width, box, colors, label }: SpotsProps) {
  const pad = r + 1;
  const [bx0, by0, bx1, by1] = box;
  const k = (width - 8) / (bx1 - bx0 + 2 * pad);
  const height = Math.round((by1 - by0 + 2 * pad) * k + 8);
  const paths = useMemo(() => {
    const d: string[] = [];
    for (let i = 0; i < x.length; i++) {
      if (t[i] < 0) continue;
      d[t[i]] = (d[t[i]] ?? "") + `M${((x[i] - bx0 + pad) * k + 4).toFixed(1)} ${((y[i] - by0 + pad) * k + 4).toFixed(1)}h0`;
    }
    return Array.from(d, (p) => p ?? "");
  }, [x, y, t, k, bx0, by0, pad]);
  return (
    <svg width={width} height={height} role="img" aria-label={label}>
      {paths.map((d, i) => (d ? <path key={i} d={d} stroke={colors(i)} strokeWidth={Math.max(1.2, 2 * r * k)} strokeLinecap="round" fill="none" /> : null))}
    </svg>
  );
}

/** A group's mean and share in one cell type: the mean across units, the share over their cells. */
export const meanOf = (vs: Value[]): { mean: number; share: number; units: number } | null => {
  const on = vs.filter((v) => v.cpm !== null);
  if (!on.length) return null;
  const cells = on.reduce((a, v) => a + v.cells, 0);
  return { units: on.length, mean: on.reduce((a, v) => a + l2(v.cpm!), 0) / on.length, share: on.reduce((a, v) => a + v.share! * v.cells, 0) / cells };
};
