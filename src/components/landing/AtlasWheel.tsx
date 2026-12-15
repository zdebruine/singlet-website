import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { acyclicParents } from "../../../functions/_shared/cells/ct-tree";

// The home page's figure: every human cell in the atlas, by one label at a time. Cell type opens it: the rings are the search page's
// cell-type tree (the most general types inside, the most specific outside) and every arc is as wide as the cells under it. Any other
// label is one ring of its values, largest first (age and year in their own order), over the cells it is recorded for. Every count is
// the atlas snapshot made at every build (src/generated/atlas-snapshot.json, loaded once the page is up). Hovering an arc reads it out
// in the middle; clicking it asks for those cells.

type Val = { key: number; label: string; cells: number; out?: boolean };
type Hist = { lo: number[]; cells: number[]; known: number; unknown: number };
type Snap = { cells: number; cell_types: { label: string; parent: number }[]; ctOwn: number[]; fields: Record<string, Val[]>; age: Hist; year: Hist };

/** The labels the figure can show: the first eight as tabs, the rest under More. */
export const WHEEL_LABELS: { key: string; name: string; more?: boolean }[] = [
  { key: "cell_type", name: "Cell type" },
  { key: "tissue", name: "Tissue" },
  { key: "disease", name: "Disease" },
  { key: "age", name: "Age" },
  { key: "sex", name: "Sex" },
  { key: "ancestry", name: "Ancestry" },
  { key: "assay", name: "Assay" },
  { key: "year", name: "Year" },
  { key: "development_stage", name: "Stage", more: true },
  { key: "chemistry", name: "Chemistry", more: true },
  { key: "sample_kind", name: "Sample kind", more: true },
  { key: "tissue_type", name: "Tissue type", more: true },
  { key: "donor_status", name: "Donor", more: true },
  { key: "perturbation", name: "Treatment", more: true },
  { key: "sorted", name: "Sorted population", more: true },
  { key: "cell_line", name: "Cell line", more: true },
  { key: "tumor_sample_type", name: "Tumor sample", more: true },
];

/** Ring radii, in the figure's units (the wheel is 600 across): the hole, then one ring per level of the cell-type tree. */
const RINGS: [number, number][] = [
  [118, 182],
  [184, 230],
  [232, 266],
  [268, 290],
];
/** One label's values: one ring, as deep as the tree's first two. */
const FLAT: [number, number] = [118, 236];
const LABEL_R = 300;
/** Cell-type arcs narrower than this (degrees) are not drawn; their cells stay in the arc inside them. */
const MIN_SPAN = 0.3;
/** A label's values smaller than this share, or past the first MAX_OWN, are drawn together as one arc. */
const OWN_SHARE = 0.004;
const MAX_OWN = 24;
/** Values with at least this share of the cells drawn are named around the wheel. */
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
/** A label's largest values, in order (dataviz validate_palette: adjacent CVD ΔE 10.6); the rest are grey. */
const PALETTE = ["#008f7e", "#d08a1e", "#6c62c6", "#e0674a", "#3f86c9", "#c4568c", "#5b8c2a"];
const GREYS = ["#b4bdba", "#c6cecb"];
const REST = "#dde3e1";

function tint(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * t);
  return `rgb(${mix(n >> 16)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}
/** One hue, light to dark, for the labels with an order of their own. */
function ramp(k: number, n: number): string {
  const t = n > 1 ? k / (n - 1) : 1;
  const [a, b] = [
    [196, 232, 225],
    [9, 92, 82],
  ];
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",")})`;
}

export const compactCells = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(Math.round(v)));
const isNone = (label: string) => /^not (recorded|called)$/i.test(label);

type Arc = { i: number; depth: number; a0: number; a1: number; color: string; path: string };
type Named = { i: number; mid: number; color: string };
/** One label's wheel. `labels`/`tot` are per value (for cell type, per type, with everything under it); `query` is what a click asks. */
export type Wheel = { key: string; total: number; missing: number; labels: string[]; tot: ArrayLike<number>; parent: ArrayLike<number>; arcs: Arc[]; named: Named[]; ask: (i: number) => string | null };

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

/** The cell-type wheel: every type's cells (its own and all under it) and the arcs, largest first, clockwise from the top. */
function cellTypeWheel(s: Snap): Wheel {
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
  const labels = s.cell_types.map((t) => t.label);
  return { key: "cell_type", total, missing: 0, labels, tot, parent, arcs, named, ask: (i) => (labels[i] && labels[i] !== "unknown" ? labels[i] : null) };
}

/** What a click on one value of a label asks the search page. */
function question(key: string, v: string, range?: [number, number]): string {
  switch (key) {
    case "tissue":
      return `cells from ${v}`;
    case "disease":
      return v === "normal" ? "cells from healthy donors" : `cells from donors with ${v}`;
    case "sex":
      return v === "ambiguous" ? "cells of ambiguous chromosomal sex" : `${v} cells`;
    case "ancestry":
      return `cells from donors of ${v} ancestry`;
    case "age":
      return !range ? v : range[1] <= 0 ? "fetal cells" : range[1] >= 200 ? `cells from donors aged ${range[0]} and over` : `cells from donors aged ${range[0]} to ${range[1]}`;
    case "year":
      return `cells from studies published in ${v}`;
    case "assay":
    case "chemistry":
      return `cells sequenced with ${v}`;
    case "development_stage":
      return `cells at the ${v}`;
    case "donor_status":
      return `cells from ${v} donors`;
    case "sorted":
      return `cells sorted as ${v}`;
    case "cell_line":
      return `cells from the ${v} cell line`;
    default:
      return `cells from ${v} samples`;
  }
}

/** One label's values as one ring: categorical values largest first, the smallest drawn together; age and year in order. */
function labelWheel(s: Snap, key: string): Wheel {
  type V = { label: string; cells: number; range?: [number, number] };
  let vals: V[];
  let missing = 0;
  const ordered = key === "age" || key === "year";
  if (key === "age") {
    vals = [];
    s.age.lo.forEach((lo, k) => {
      const hi = s.age.lo[k + 1];
      if (lo < 0) {
        if (vals[0]?.label === "before birth") vals[0].cells += s.age.cells[k] ?? 0;
        else vals.unshift({ label: "before birth", cells: s.age.cells[k] ?? 0, range: [lo, 0] });
      } else vals.push({ label: hi === undefined ? `${lo}+ years` : `${lo}–${hi} years`, cells: s.age.cells[k] ?? 0, range: [lo, hi ?? 200] });
    });
    missing = s.age.unknown;
  } else if (key === "year") {
    vals = s.year.lo.map((y, k) => ({ label: String(y), cells: s.year.cells[k] ?? 0 }));
    missing = s.year.unknown;
  } else {
    vals = [];
    for (const v of s.fields[key] ?? []) {
      if (v.out) continue;
      if (isNone(v.label) || v.key < 0) missing += v.cells;
      else vals.push({ label: v.label, cells: v.cells });
    }
    vals.sort((x, y) => y.cells - x.cells);
  }
  vals = vals.filter((v) => v.cells > 0);
  const total = vals.reduce((t, v) => t + v.cells, 0) || 1;
  const arcs: Arc[] = [];
  const named: Named[] = [];
  const labels = vals.map((v) => v.label);
  const tot = vals.map((v) => v.cells);
  let a = -Math.PI / 2;
  let rest = -1;
  vals.forEach((v, k) => {
    const span = (2 * Math.PI * v.cells) / total;
    if (!ordered && (v.cells / total < OWN_SHARE || k >= MAX_OWN)) {
      // the smallest values, together
      if (rest < 0) {
        rest = labels.length;
        labels.push(`${vals.length - k} more`);
        tot.push(0);
      }
      tot[rest] += v.cells;
      return;
    }
    const color = ordered ? ramp(k, vals.length) : k < PALETTE.length ? PALETTE[k] : GREYS[k % 2];
    arcs.push({ i: k, depth: 0, a0: a, a1: a + span, color, path: sector(FLAT[0], FLAT[1], a, a + span) });
    if (v.cells / total >= NAMED_SHARE) named.push({ i: k, mid: a + span / 2, color });
    a += span;
  });
  if (rest >= 0 && a < (3 * Math.PI) / 2 - 1e-6) {
    arcs.push({ i: rest, depth: 0, a0: a, a1: (3 * Math.PI) / 2, color: REST, path: sector(FLAT[0], FLAT[1], a, (3 * Math.PI) / 2) });
    if (tot[rest] / total >= NAMED_SHARE) named.push({ i: rest, mid: (a + (3 * Math.PI) / 2) / 2, color: REST });
  }
  return {
    key,
    total,
    missing,
    labels,
    tot,
    parent: labels.map(() => -1),
    arcs,
    named,
    ask: (i) => (i < vals.length ? question(key, vals[i].label, vals[i].range) : null),
  };
}

export function makeWheel(s: Snap, key = "cell_type"): Wheel {
  return key === "cell_type" ? cellTypeWheel(s) : labelWheel(s, key);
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

/** The labels to switch between: eight tabs, and the rest in a menu under More. */
function Switch({ value, onChange }: { value: string; onChange: (k: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const tabs = WHEEL_LABELS.filter((l) => !l.more);
  const more = WHEEL_LABELS.filter((l) => l.more);
  const inMore = more.find((l) => l.key === value);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") return setOpen(false);
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const at = tabs.findIndex((t) => t.key === value);
    const next = tabs[(at + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    onChange(next.key);
    box.current?.querySelector<HTMLButtonElement>(`[data-k="${next.key}"]`)?.focus();
  };
  return (
    <div className="aw-switch" ref={box} onKeyDown={keys}>
      <div role="tablist" aria-label="Show the atlas by">
        {tabs.map((l) => (
          <button key={l.key} type="button" role="tab" data-k={l.key} aria-selected={value === l.key} tabIndex={value === l.key || (inMore && l.key === "cell_type") ? 0 : -1} className={value === l.key ? "on" : ""} onClick={() => onChange(l.key)}>
            {l.name}
          </button>
        ))}
      </div>
      <div className="aw-more">
        <button type="button" aria-haspopup="true" aria-expanded={open} className={inMore ? "on" : ""} onClick={() => setOpen((o) => !o)}>
          {inMore ? inMore.name : "More"}
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>
        {open && (
          <ul className="aw-menu">
            {more.map((l) => (
              <li key={l.key}>
                <button
                  type="button"
                  className={value === l.key ? "on" : ""}
                  onClick={() => {
                    onChange(l.key);
                    setOpen(false);
                  }}
                >
                  {l.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const noun = (key: string) => {
  const l = WHEEL_LABELS.find((x) => x.key === key)?.name.toLowerCase() ?? key;
  return key === "ancestry" ? "ancestry called" : `${/^[aeiou]/.test(l) ? "an" : "a"} ${l} recorded`;
};

export function AtlasWheel({ className = "" }: { className?: string }) {
  const nav = useNavigate();
  const [snap, setSnap] = useState<Snap | null>(null);
  const [key, setKey] = useState("cell_type");
  const [hot, setHot] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    import("@/generated/atlas-snapshot.json").then((m) => live && setSnap((m.default ?? m) as unknown as Snap));
    return () => {
      live = false;
    };
  }, []);
  const wheel = useMemo(() => (snap ? makeWheel(snap, key) : null), [snap, key]);
  const names = useMemo(() => (wheel ? placeNames(wheel.named) : []), [wheel]);
  const lit = useMemo(() => {
    if (!wheel || hot === null) return null;
    const on = new Set<number>();
    for (let k = hot; k >= 0; k = wheel.parent[k]) on.add(k);
    const down = (k: number) => {
      on.add(k);
      for (let c = 0; c < wheel.parent.length; c++) if (wheel.parent[c] === k) down(c);
    };
    if (wheel.key === "cell_type") down(hot);
    return on;
  }, [wheel, hot]);
  const switchTo = (k: string) => {
    setHot(null);
    setKey(k);
  };
  const ask = (i: number) => {
    const q = wheel?.ask(i);
    if (q) nav(`/search?q=${encodeURIComponent(q)}`);
  };
  const read = hot !== null && wheel ? { name: wheel.labels[hot], cells: wheel.tot[hot] } : null;
  const by = WHEEL_LABELS.find((l) => l.key === key)?.name.toLowerCase() ?? "";
  // the figure is 1.5 times as wide as it is tall and the wheel (600 units across) fills 0.9 of its height
  const at = (x: number, y: number) => ({ left: `${50 + (x / 300) * 30}%`, top: `${50 + (y / 300) * 45}%` });
  const outer = key === "cell_type" ? RINGS[RINGS.length - 1][1] : FLAT[1];

  return (
    <div className={`aw ${className}`}>
      <Switch value={key} onChange={switchTo} />
      <div className="cw" onPointerLeave={() => setHot(null)}>
        <svg className="cw-svg" viewBox="-300 -300 600 600" role="img" aria-label={wheel ? `The atlas's ${compactCells(wheel.total)} human cells by ${by}` : "The atlas"}>
          {!wheel && <circle r={204} className="cw-wait" />}
          <g key={key}>
            {wheel?.arcs.map((arc) => (
              <path
                key={arc.i}
                d={arc.path}
                fill={arc.color}
                className={`cw-arc cw-d${arc.depth}${lit ? (lit.has(arc.i) ? " on" : " off") : ""}`}
                // a mouse reads a value on hover and asks on click; a finger reads on the first tap and asks on the second
                onPointerEnter={(e) => e.pointerType !== "touch" && setHot(arc.i)}
                onClick={() => (hot === arc.i ? ask(arc.i) : setHot(arc.i))}
              />
            ))}
            {names.map((m) => {
              const [ex, ey] = polar(outer + 3, m.mid);
              return <polyline key={m.i} className={`cw-lead${lit && !lit.has(m.i) ? " off" : ""}`} points={`${ex},${ey} ${m.x},${m.y} ${m.x + (m.right ? 8 : -8)},${m.y}`} />;
            })}
          </g>
        </svg>
        <div className="cw-mid" aria-live="polite">
          {read ? (
            <>
              <b className="cw-mid-name">{read.name}</b>
              <span className="cw-mid-n">{compactCells(read.cells)} cells</span>
              <span className="cw-mid-share">
                {((100 * read.cells) / (wheel?.total ?? 1)).toFixed(read.cells / (wheel?.total ?? 1) < 0.01 ? 2 : 1)}% {key === "cell_type" ? "of the atlas" : `of ${compactCells(wheel?.total ?? 0)}`}
              </span>
            </>
          ) : (
            <>
              <b className="cw-mid-total">{wheel ? compactCells(wheel.total) : "–"}</b>
              <span className="cw-mid-n">{key === "cell_type" || !wheel?.missing ? "human cells" : `cells with ${noun(key)}`}</span>
              <span className="cw-mid-share">{key === "cell_type" || !wheel?.missing ? `by ${by}` : `${compactCells(wheel.missing)} not ${key === "ancestry" ? "called" : "recorded"}`}</span>
            </>
          )}
        </div>
        {wheel && (
          <ul className="cw-names" key={key} aria-label={`The largest groups by ${by}`}>
            {names.map((m) => {
              const q = wheel.ask(m.i);
              return (
                <li key={m.i} className={`${m.right ? "r" : "l"}${lit && !lit.has(m.i) ? " off" : ""}`} style={at(m.x + (m.right ? 12 : -12), m.y)}>
                  <a href={q ? `/search?q=${encodeURIComponent(q)}` : undefined} className={q ? "" : "rest"} onClick={(e) => (e.preventDefault(), ask(m.i))} onPointerEnter={() => setHot(m.i)} onFocus={() => setHot(m.i)} onBlur={() => setHot(null)}>
                    <i style={{ background: m.color }} />
                    <span>{wheel.labels[m.i]}</span>
                    <em>{compactCells(wheel.tot[m.i])}</em>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
