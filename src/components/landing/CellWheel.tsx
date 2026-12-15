import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { acyclicParents } from "../../../functions/_shared/cells/ct-tree";

// The home page's figure: every human cell in the atlas, by the type called from its expression. The rings are the search page's
// cell-type tree (the most general types inside, the most specific outside) and every arc is as wide as the cells under it, counted
// in the atlas snapshot made at every build (src/generated/atlas-snapshot.json, loaded once the page is up). A gap in an outer ring
// is the cells called only as far as the type inside it. Hovering an arc reads it out in the middle; clicking it asks for those cells.

type Snap = { cells: number; cell_types: { label: string; parent: number }[]; ctOwn: number[] };

/** Ring radii, in the figure's units (the wheel is 600 across): the hole, then one ring per level of the tree. */
const RINGS: [number, number][] = [
  [118, 182],
  [184, 230],
  [232, 266],
  [268, 290],
];
const LABEL_R = 300;
/** Arcs narrower than this (degrees) are not drawn; their cells stay in the arc inside them. */
const MIN_SPAN = 0.3;
/** Types with at least this share of the cells are named around the wheel. */
const NAMED_SHARE = 0.022;

const COLORS: Record<string, string> = {
  "hematopoietic cell": "#0f8a7c",
  "epithelial cell": "#d4922b",
  "cultured cell": "#8b9893",
  fibroblast: "#d8674d",
  "neural cell": "#6c62c6",
  neuron: "#8a80d8",
  "endothelial cell": "#c4568c",
  "muscle cell": "#b0443b",
  "stromal cell": "#a47a4e",
  unknown: "#c5ccc9",
  melanocyte: "#4e5b8e",
  "germ cell": "#4e90c6",
};
const SPARE = ["#5b8f3d", "#3c7da5", "#9a6db0", "#bf893d", "#4f7f74"];
const LIGHTEN = [0, 0.26, 0.44, 0.58];

function tint(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * t);
  return `rgb(${mix(n >> 16)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

export const compactCells = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(Math.round(v)));

type Arc = { i: number; depth: number; a0: number; a1: number; color: string; path: string };
type Named = { i: number; mid: number; color: string };
export type Wheel = { total: number; labels: string[]; tot: Float64Array; parent: Int32Array; arcs: Arc[]; named: Named[] };

const polar = (r: number, a: number) => [r * Math.cos(a), r * Math.sin(a)];
function sector(r0: number, r1: number, a0: number, a1: number): string {
  const big = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = polar(r1, a0);
  const [x1, y1] = polar(r1, a1);
  const [x2, y2] = polar(r0, a1);
  const [x3, y3] = polar(r0, a0);
  const f = (v: number) => v.toFixed(2);
  return `M${f(x0)} ${f(y0)}A${r1} ${r1} 0 ${big} 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${r0} ${r0} 0 ${big} 0 ${f(x3)} ${f(y3)}Z`;
}

/** The wheel of a snapshot: every type's cells (its own and all under it) and the arcs, largest first, clockwise from the top. */
export function makeWheel(s: Snap): Wheel {
  const parent = acyclicParents(s.cell_types);
  const kids = new Map<number, number[]>();
  parent.forEach((p, i) => kids.set(p, [...(kids.get(p) ?? []), i]));
  const tot = Float64Array.from(s.ctOwn);
  const post: number[] = [];
  const walk = (k: number) => {
    for (const c of kids.get(k) ?? []) walk(c);
    if (k >= 0) post.push(k);
  };
  walk(-1);
  for (const k of post) if (parent[k] >= 0) tot[parent[k]] += tot[k];
  const total = (kids.get(-1) ?? []).reduce((a, r) => a + tot[r], 0) || 1;
  const arcs: Arc[] = [];
  const named: Named[] = [];
  let spare = 0;
  const lay = (k: number, depth: number, a0: number, color: string) => {
    const span = (2 * Math.PI * tot[k]) / total;
    if ((span * 180) / Math.PI < MIN_SPAN) return;
    const [r0, r1] = RINGS[depth];
    arcs.push({ i: k, depth, a0, a1: a0 + span, color: tint(color, LIGHTEN[depth]), path: sector(r0, r1, a0, a0 + span) });
    if (depth === 0 && tot[k] / total >= NAMED_SHARE) named.push({ i: k, mid: a0 + span / 2, color });
    if (depth + 1 >= RINGS.length) return;
    let a = a0;
    for (const c of [...(kids.get(k) ?? [])].sort((x, y) => tot[y] - tot[x])) {
      lay(c, depth + 1, a, color);
      a += (2 * Math.PI * tot[c]) / total;
    }
  };
  let a = -Math.PI / 2;
  for (const r of [...(kids.get(-1) ?? [])].sort((x, y) => tot[y] - tot[x])) {
    const label = s.cell_types[r].label;
    lay(r, 0, a, COLORS[label] ?? SPARE[spare++ % SPARE.length]);
    a += (2 * Math.PI * tot[r]) / total;
  }
  return { total, labels: s.cell_types.map((t) => t.label), tot, parent, arcs, named };
}

/** Where the names go: in a column on each side of the wheel, level with their arcs, pushed apart so none overlap (figure units). */
function placeNames(named: Named[], gap = 54, edge = 268): (Named & { x: number; y: number; right: boolean })[] {
  const out = named.map((m) => {
    const [x, y] = polar(LABEL_R, m.mid);
    return { ...m, x: x >= 0 ? LABEL_R : -LABEL_R, y, right: x >= 0 };
  });
  for (const right of [true, false]) {
    const side = out.filter((o) => o.right === right).sort((p, q) => p.y - q.y);
    for (let k = 0; k < side.length; k++) side[k].y = Math.max(side[k].y, k ? side[k - 1].y + gap : -edge);
    const over = side.length ? side[side.length - 1].y - edge : 0;
    if (over > 0) for (const o of side) o.y -= over;
    for (let k = side.length - 2; k >= 0; k--) side[k].y = Math.min(side[k].y, side[k + 1].y - gap);
  }
  return out;
}

export function CellWheel({ className = "" }: { className?: string }) {
  const nav = useNavigate();
  const [snap, setSnap] = useState<Snap | null>(null);
  const [hot, setHot] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    import("@/generated/atlas-snapshot.json").then((m) => live && setSnap((m.default ?? m) as unknown as Snap));
    return () => {
      live = false;
    };
  }, []);
  const wheel = useMemo(() => (snap ? makeWheel(snap) : null), [snap]);
  const names = useMemo(() => (wheel ? placeNames(wheel.named) : []), [wheel]);
  const lit = useMemo(() => {
    if (!wheel || hot === null) return null;
    const on = new Set<number>();
    for (let k = hot; k >= 0; k = wheel.parent[k]) on.add(k);
    const down = (k: number) => {
      on.add(k);
      wheel.parent.forEach((p, c) => p === k && down(c));
    };
    down(hot);
    return on;
  }, [wheel, hot]);
  const ask = (i: number) => {
    const label = wheel?.labels[i];
    if (label && label !== "unknown") nav(`/search?q=${encodeURIComponent(label)}`);
  };
  const read = hot !== null && wheel ? { name: wheel.labels[hot], cells: wheel.tot[hot] } : null;
  // the figure is 1.5 times as wide as it is tall and the wheel (600 units across) fills 0.9 of its height
  const at = (x: number, y: number) => ({ left: `${50 + (x / 300) * 30}%`, top: `${50 + (y / 300) * 45}%` });

  return (
    <div className={`cw ${className}`} onPointerLeave={() => setHot(null)}>
      <svg className="cw-svg" viewBox="-300 -300 600 600" role="img" aria-label={wheel ? `The atlas's ${compactCells(wheel.total)} human cells by cell type` : "The atlas by cell type"}>
        {!wheel && <circle r={204} className="cw-wait" />}
        {wheel?.arcs.map((arc) => (
          <path
            key={arc.i}
            d={arc.path}
            fill={arc.color}
            className={`cw-arc cw-d${arc.depth}${lit ? (lit.has(arc.i) ? " on" : " off") : ""}`}
            onPointerEnter={() => setHot(arc.i)}
            onClick={() => (hot === arc.i ? ask(arc.i) : setHot(arc.i))}
          />
        ))}
        {names.map((m) => {
          const [ex, ey] = polar(RINGS[RINGS.length - 1][1] + 3, m.mid);
          return <polyline key={m.i} className={`cw-lead${lit && !lit.has(m.i) ? " off" : ""}`} points={`${ex},${ey} ${m.x},${m.y} ${m.x + (m.right ? 8 : -8)},${m.y}`} />;
        })}
      </svg>
      <div className="cw-mid" aria-live="polite">
        {read ? (
          <>
            <b className="cw-mid-name">{read.name}</b>
            <span className="cw-mid-n">{compactCells(read.cells)} cells</span>
            <span className="cw-mid-share">{((100 * read.cells) / (wheel?.total ?? 1)).toFixed(read.cells / (wheel?.total ?? 1) < 0.01 ? 2 : 1)}% of the atlas</span>
          </>
        ) : (
          <>
            <b className="cw-mid-total">{wheel ? compactCells(wheel.total) : "–"}</b>
            <span className="cw-mid-n">human cells</span>
            <span className="cw-mid-share">by cell type</span>
          </>
        )}
      </div>
      {wheel && (
        <ul className="cw-names" aria-label="The largest groups of cell types">
          {names.map((m) => (
            <li key={m.i} className={`${m.right ? "r" : "l"}${lit && !lit.has(m.i) ? " off" : ""}`} style={at(m.x + (m.right ? 12 : -12), m.y)}>
              <a href={`/search?q=${encodeURIComponent(wheel.labels[m.i])}`} onClick={(e) => (e.preventDefault(), ask(m.i))} onPointerEnter={() => setHot(m.i)} onFocus={() => setHot(m.i)} onBlur={() => setHot(null)}>
                <i style={{ background: m.color }} />
                <span>{wheel.labels[m.i]}</span>
                <em>{compactCells(wheel.tot[m.i])}</em>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
