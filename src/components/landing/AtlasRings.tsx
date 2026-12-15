import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { acyclicParents } from "../../../functions/_shared/cells/ct-tree";
import type { Choices, Cube, Recount } from "@/lib/cube";

// The home page's figure: the atlas by every label we publish, one ring each, the cell-type band outermost (broad types, then finer
// ones). An arc is as wide as its share of the cells; the bare track is the cells the label is not recorded for. The figure opens on
// the counts made at every build (src/generated/atlas-snapshot.json). Clicking a value pins it: the atlas (/api/cells/atlas, the
// search page's, cached for it) loads on the first pointer over the figure, and every other ring recounts for the pinned cells in the
// browser, as the search page counts them. The pins are written out as a question for the box beside the figure.

const NONE = -1;
/** Figure units: the figure is 600 across, centred on 0. */
const HOLE = 76;
const PITCH = 9.4;
/** The angle left open at the top for the ring names (radians); arcs run clockwise from 12 o'clock to the gap. */
const GAP = (30 / 180) * Math.PI;
const SPAN = 2 * Math.PI - GAP;
/** Values smaller than this share of their ring are drawn together as one arc. */
const OTHER_SHARE = 0.005;
const MAX_NAMED = 36;
/** Arcs narrower than this (radians) are not drawn. */
const MIN_ARC = 0.0026;

/** The label rings, innermost first. `field` is the cube's field; age and year are its histograms. */
const LABEL_RINGS: { key: string; name: string }[] = [
  { key: "organism", name: "Species" },
  { key: "sex", name: "Sex" },
  { key: "ancestry", name: "Ancestry" },
  { key: "age", name: "Age" },
  { key: "assay", name: "Assay" },
  { key: "chemistry", name: "Chemistry" },
  { key: "tissue_type", name: "Tissue type" },
  { key: "sample_kind", name: "Sample kind" },
  { key: "donor_status", name: "Donor" },
  { key: "perturbation", name: "Treatment" },
  { key: "tumor_sample_type", name: "Tumor sample" },
  { key: "cell_line", name: "Cell line" },
  { key: "sorted", name: "Sorted population" },
  { key: "development_stage", name: "Stage" },
  { key: "year", name: "Year" },
  { key: "disease", name: "Disease" },
  { key: "tissue", name: "Tissue" },
];
const BAND0 = HOLE + LABEL_RINGS.length * PITCH + 5;
/** The cell-type band: broad types, then two finer levels. */
const CT_RINGS: [number, number][] = [
  [BAND0, BAND0 + 30],
  [BAND0 + 31.5, BAND0 + 47],
  [BAND0 + 48.5, BAND0 + 58],
];

/** The lineages in the atlas's order of size, each a slot of one validated palette (dataviz validate_palette: adjacent CVD ΔE 10.6). */
export const LINEAGES: { label: string; name: string; color: string }[] = [
  { label: "hematopoietic cell", name: "Blood and immune", color: "#008f7e" },
  { label: "epithelial cell", name: "Epithelial", color: "#d08a1e" },
  { label: "neural cell", name: "Neural", color: "#6c62c6" },
  { label: "stromal cell", name: "Stromal", color: "#e0674a" },
  { label: "endothelial cell", name: "Endothelial", color: "#3f86c9" },
  { label: "muscle cell", name: "Muscle", color: "#c4568c" },
  { label: "melanocyte", name: "Melanocyte", color: "#5b8c2a" },
];
const GREY = "#a9b3b0";
const TINT = [0, 0.34, 0.56];
const tint = (hex: string, t: number) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.round(((n >> s) & 255) + (255 - ((n >> s) & 255)) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
};

type Hist = { lo: number[]; cells: number[]; known: number; unknown: number };
type Val = { key: number; label: string; cells: number };
/** What a ring is drawn from: the snapshot's counts or the atlas's recount. */
export interface View {
  cells: number;
  fields: Record<string, Val[]>;
  cellTypes: { label: string; parent: number }[];
  ctTree: ArrayLike<number>;
  age: Hist;
  year: Hist;
}

export interface Seg {
  id: string;
  label: string;
  cells: number;
  a0: number;
  a1: number;
  color?: string;
  other?: number;
}
export interface Ring {
  key: string;
  name: string;
  r0: number;
  r1: number;
  denom: number;
  segs: Seg[];
}

const isNone = (v: Val) => v.key === NONE || /^not (recorded|called)$/i.test(v.label);

/** Age bins as the histogram has them, the ones before birth as one. */
function ageBins(h: Hist): { label: string; cells: number; range: [number, number] }[] {
  const out: { label: string; cells: number; range: [number, number] }[] = [];
  h.lo.forEach((lo, i) => {
    const hi = h.lo[i + 1];
    if (lo < 0) {
      const b = out[0]?.range[1] === 0 ? out[0] : (out[0] = { label: "before birth", cells: 0, range: [lo, 0] });
      b.cells += h.cells[i] ?? 0;
      return;
    }
    out.push({ label: hi === undefined ? `${lo}+ years` : `${lo}–${hi} years`, cells: h.cells[i] ?? 0, range: [lo, hi === undefined ? 200 : hi] });
  });
  return out;
}

const yearBins = (h: Hist) => h.lo.map((y, i) => ({ label: String(y), cells: h.cells[i] ?? 0, range: [y, y] as [number, number] }));

/** The order of every ring's values, from the atlas with nothing pinned: the largest first (age and year in their own order). */
export interface Order {
  named: Record<string, string[]>;
  ct: { label: string; parent: number; size: number }[];
}

export function orderOf(base: View): Order {
  const named: Record<string, string[]> = {};
  for (const r of LABEL_RINGS) {
    if (r.key === "age") named.age = ageBins(base.age).map((b) => b.label);
    else if (r.key === "year") named.year = yearBins(base.year).map((b) => b.label);
    else {
      const vals = (base.fields[r.key] ?? []).filter((v) => !isNone(v)).sort((a, b) => b.cells - a.cells);
      const total = (base.fields[r.key] ?? []).reduce((k, v) => k + v.cells, 0) || 1;
      named[r.key] = vals.filter((v, i) => i < MAX_NAMED && v.cells / total >= OTHER_SHARE).map((v) => v.label);
    }
  }
  const ct = base.cellTypes.map((t, i) => ({ label: t.label, parent: t.parent, size: base.ctTree[i] ?? 0 }));
  return { named, ct };
}

/** Every ring's arcs for a view, in the base order (so arcs grow and shrink in place as pins change). */
export function layoutRings(view: View, order: Order): Ring[] {
  const rings: Ring[] = [];
  LABEL_RINGS.forEach((r, i) => {
    const r0 = HOLE + i * PITCH;
    const r1 = r0 + PITCH - 2.2;
    let vals: { label: string; cells: number }[];
    let denom: number;
    let rest = 0;
    let restN = 0;
    if (r.key === "age" || r.key === "year") {
      const h = r.key === "age" ? view.age : view.year;
      vals = r.key === "age" ? ageBins(h) : yearBins(h);
      denom = h.known + h.unknown;
    } else {
      const all = view.fields[r.key] ?? [];
      denom = all.reduce((k, v) => k + v.cells, 0);
      const named = new Set(order.named[r.key]);
      const by = new Map(all.filter((v) => !isNone(v)).map((v) => [v.label, v.cells]));
      vals = order.named[r.key].map((label) => ({ label, cells: by.get(label) ?? 0 }));
      for (const v of all) if (!isNone(v) && !named.has(v.label) && v.cells > 0) (rest += v.cells), restN++;
    }
    const segs: Seg[] = [];
    let a = 0;
    const scale = denom > 0 ? SPAN / denom : 0;
    for (const v of vals) {
      const w = v.cells * scale;
      segs.push({ id: `${r.key}:${v.label}`, label: v.label, cells: v.cells, a0: a, a1: a + w });
      a += w;
    }
    if (rest > 0) segs.push({ id: `${r.key}:other`, label: `${restN} more`, cells: rest, a0: a, a1: a + rest * scale, other: restN });
    rings.push({ key: r.key, name: r.name, r0, r1, denom, segs });
  });

  // cell types: children inside their parent's arc, three levels out
  const kids = new Map<number, number[]>();
  const parents = acyclicParents(view.cellTypes);
  parents.forEach((p, i) => kids.set(p, [...(kids.get(p) ?? []), i]));
  const baseSize = new Map(order.ct.map((t) => [t.label, t.size]));
  const sorted = (xs: number[]) => [...xs].sort((x, y) => (baseSize.get(view.cellTypes[y].label) ?? 0) - (baseSize.get(view.cellTypes[x].label) ?? 0) || (view.cellTypes[x].label < view.cellTypes[y].label ? -1 : 1));
  const roots = sorted(kids.get(-1) ?? []);
  const denom = roots.reduce((k, i) => k + (view.ctTree[i] ?? 0), 0);
  const scale = denom > 0 ? SPAN / denom : 0;
  const levels: Seg[][] = [[], [], []];
  const place = (i: number, a0: number, depth: number, color: string) => {
    const w = (view.ctTree[i] ?? 0) * scale;
    const t = view.cellTypes[i];
    const c = depth === 0 ? color : tint(color, TINT[depth]);
    if (w >= MIN_ARC) levels[depth].push({ id: `cell_type:${t.label}`, label: t.label, cells: view.ctTree[i] ?? 0, a0, a1: a0 + w, color: c });
    if (depth < 2) {
      let a = a0;
      for (const k of sorted(kids.get(i) ?? [])) {
        place(k, a, depth + 1, color);
        a += (view.ctTree[k] ?? 0) * scale;
      }
    }
  };
  let a = 0;
  for (const r of roots) {
    const lin = LINEAGES.find((l) => l.label === view.cellTypes[r].label);
    place(r, a, 0, lin?.color ?? GREY);
    a += (view.ctTree[r] ?? 0) * scale;
  }
  CT_RINGS.forEach(([r0, r1], d) => rings.push({ key: d === 0 ? "cell_type" : `cell_type_${d}`, name: d === 0 ? "Cell type" : "", r0, r1, denom, segs: levels[d] }));
  return rings;
}

/** An annulus sector, clockwise from 12 o'clock. */
function arcPath(r0: number, r1: number, a0: number, a1: number): string {
  const p = (r: number, a: number) => `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r1, a0)}A${r1} ${r1} 0 ${large} 1 ${p(r1, a1)}L${p(r0, a1)}A${r0} ${r0} 0 ${large} 0 ${p(r0, a0)}Z`;
}

/** The pins as choices for the cube: a ring's checked values, the rest left out (as the search page's boxes). */
export function choicesOf(cube: Cube, base: Recount, pins: Pins, empty: Choices): Choices {
  const c: Choices = { ...empty, out: {} };
  for (const [ring, labels] of Object.entries(pins)) {
    if (!labels.length) continue;
    if (ring === "age" || ring === "year") {
      const bins = ring === "age" ? ageBins(base.age) : yearBins(base.year);
      const b = bins.find((x) => x.label === labels[0]);
      if (!b) continue;
      if (ring === "age") c.age = [b.range[0], b.range[1] - 1e-6];
      else c.year = b.range;
    } else if (ring === "cell_type") {
      const keep = new Set<number>();
      for (const l of labels) {
        const k = cube.w.cell_types.findIndex((t) => t.label === l);
        if (k >= 0) for (const s of cube.subtree(k)) keep.add(s);
      }
      c.out.cell_type = new Set(cube.w.cell_types.map((_, i) => i).filter((i) => !keep.has(i)));
    } else {
      const keep = new Set(labels);
      c.out[ring] = new Set([...(base.fields[ring] ?? []).filter((v) => !keep.has(v.label)).map((v) => v.key), NONE]);
    }
  }
  return c;
}

export type Pins = Record<string, string[]>;

const plural = (s: string) => (/ cell$/.test(s) ? `${s}s` : s);
/** The pins as a question the search reads: "female T cells from lung with idiopathic pulmonary fibrosis, aged 30–40 years". */
export function questionOf(pins: Pins): string {
  const p = (k: string) => pins[k] ?? [];
  const or = (xs: string[]) => xs.join(" or ");
  const head = [or(p("sex").filter((x) => x !== "ambiguous")), p("cell_type").length ? or(p("cell_type").map(plural)) : "cells"].filter(Boolean).join(" ");
  const parts = [head];
  const only = Object.keys(pins).filter((k) => p(k).length);
  if (only.length === 1 && only[0] === "year") return `cells from studies published in ${p("year")[0]}`;
  if (p("tissue").length) parts[0] += ` from ${or(p("tissue"))}`;
  const dis = p("disease");
  if (dis.length) parts[0] += dis.every((d) => d === "normal") ? " from healthy donors" : ` with ${or(dis.filter((d) => d !== "normal"))}`;
  if (p("ancestry").length) parts.push(`of ${or(p("ancestry"))} ancestry`);
  if (p("age").length) parts.push(p("age")[0] === "before birth" ? "fetal" : `aged ${p("age")[0]}`);
  for (const k of ["organism", "assay", "chemistry", "tissue_type", "sample_kind", "donor_status", "perturbation", "tumor_sample_type", "cell_line", "sorted", "development_stage"]) if (p(k).length) parts.push(or(p(k)));
  if (p("year").length) parts.push(`published in ${p("year")[0]}`);
  return parts.join(", ");
}

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
export const compactCells = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : fmt(n));
const pct = (x: number) => (x >= 0.1 ? `${Math.round(x * 100)}%` : x >= 0.001 ? `${(x * 100).toFixed(1)}%` : "<0.1%");

/** Arcs moving from where they were to where they go: clockwise sweep on the first draw, then each arc from its last place. */
function useTween(target: Ring[] | null): Ring[] | null {
  const [shown, setShown] = useState<Ring[] | null>(null);
  const last = useRef<Map<string, [number, number]>>(new Map());
  useEffect(() => {
    if (!target) return;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const from = new Map(last.current);
    const first = from.size === 0;
    const record = (rs: Ring[]) => {
      const m = new Map<string, [number, number]>();
      for (const r of rs) for (const s of r.segs) m.set(s.id, [s.a0, s.a1]);
      last.current = m;
    };
    if (reduce || typeof requestAnimationFrame === "undefined") {
      record(target);
      setShown(target);
      return;
    }
    const D = first ? 1100 : 560;
    const t0 = performance.now();
    let raf = 0;
    const ease = (t: number) => 1 - Math.pow(1 - t, 3);
    const step = (now: number) => {
      const el = now - t0;
      const rs = target.map((r, ri) => {
        const t = ease(Math.min(1, Math.max(0, (el - (first ? ri * 22 : 0)) / D)));
        return { ...r, segs: r.segs.map((s) => {
          const f = from.get(s.id) ?? (first ? [0, 0] : [s.a0, s.a0]);
          return { ...s, a0: f[0] + (s.a0 - f[0]) * t, a1: f[1] + (s.a1 - f[1]) * t };
        }) };
      });
      record(rs);
      setShown(rs);
      if (el < D + (first ? target.length * 22 : 0)) raf = requestAnimationFrame(step);
      else {
        record(target);
        setShown(target);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return shown;
}

const RingG = memo(function RingG({ ring, hot, pinned, dim, onHover, onPick }: { ring: Ring; hot: string | null; pinned: Set<string>; dim: boolean; onHover: (id: string | null) => void; onPick: (ring: string, s: Seg) => void }) {
  const band = !!ring.segs[0]?.color || ring.key.startsWith("cell_type");
  return (
    <g className={`ar-ring${band ? " band" : ""}${dim ? " dim" : ""}`} data-ring={ring.key}>
      {!band && <path className="ar-track" d={arcPath(ring.r0, ring.r1, 0, SPAN - 0.0001)} onPointerEnter={() => onHover(`${ring.key}:@none`)} />}
      {ring.segs.map((s) =>
        s.a1 - s.a0 < MIN_ARC ? null : (
          <path
            key={s.id}
            d={arcPath(ring.r0, ring.r1, s.a0, s.a1)}
            className={`ar-arc${s.other ? " other" : ""}${pinned.has(s.id) ? " pin" : ""}${hot === s.id ? " hot" : ""}`}
            style={s.color ? { fill: s.color } : undefined}
            onPointerEnter={() => onHover(s.id)}
            onClick={() => !s.other && onPick(ring.key.replace(/_\d$/, ""), s)}
          />
        )
      )}
    </g>
  );
});

type Snap = { cells: number; fields: Record<string, Val[]>; cell_types: { label: string; parent: number }[]; ctOwn: number[]; age: Hist; year?: Hist };

/** The snapshot as a view: subtree totals of the cell-type tree from each type's own cells. */
function snapView(s: Snap): View {
  const parents = acyclicParents(s.cell_types);
  const kids = new Map<number, number[]>();
  parents.forEach((p, i) => kids.set(p, [...(kids.get(p) ?? []), i]));
  const tree = Float64Array.from(s.ctOwn);
  const post: number[] = [];
  const walk = (k: number) => {
    for (const c of kids.get(k) ?? []) walk(c);
    if (k >= 0) post.push(k);
  };
  walk(-1);
  for (const k of post) if (parents[k] >= 0) tree[parents[k]] += tree[k];
  return { cells: s.cells, fields: s.fields, cellTypes: s.cell_types, ctTree: tree, age: s.age, year: s.year ?? { lo: [], cells: [], known: 0, unknown: 0 } };
}
const cubeView = (cube: Cube, rc: Recount): View => ({ cells: rc.cells, fields: rc.fields as Record<string, Val[]>, cellTypes: cube.w.cell_types, ctTree: rc.ctTree, age: rc.age, year: rc.year });

export function AtlasRings({ onQuestion }: { onQuestion?: (q: string) => void }) {
  const qc = useQueryClient();
  const [snap, setSnap] = useState<Snap | null>(null);
  const [cube, setCube] = useState<{ cube: Cube; base: Recount; empty: Choices } | null>(null);
  const [want, setWant] = useState(false);
  const [pins, setPins] = useState<Pins>({});
  const [hot, setHot] = useState<string | null>(null);
  const [focusRing, setFocusRing] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    import("@/generated/atlas-snapshot.json").then((m) => live && setSnap((m.default ?? m) as unknown as Snap));
    return () => {
      live = false;
    };
  }, []);
  // the atlas, once the figure is touched: the search page's own query, so it opens at once afterwards
  useEffect(() => {
    if (!want || cube) return;
    let live = true;
    Promise.all([import("@/lib/cube"), import("@/lib/atlas")])
      .then(async ([C, A]) => {
        const got = await qc.fetchQuery({ queryKey: ["atlas"], queryFn: ({ signal }) => A.loadAtlas(signal), staleTime: Infinity, gcTime: Infinity });
        if (!live) return;
        const cb = new C.Cube(got.atlas as unknown as ConstructorParameters<typeof C.Cube>[0]);
        const empty = C.noChoices();
        setCube({ cube: cb, base: cb.recount(empty), empty });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [want, cube, qc]);

  const baseView = useMemo(() => (cube ? cubeView(cube.cube, cube.base) : snap ? snapView(snap) : null), [cube, snap]);
  const order = useMemo(() => (snap ? orderOf(snapView(snap)) : baseView ? orderOf(baseView) : null), [snap, baseView]);
  const pinned = Object.values(pins).some((x) => x.length);
  const view = useMemo(() => {
    if (!cube || !pinned) return baseView;
    return cubeView(cube.cube, cube.cube.recount(choicesOf(cube.cube, cube.base, pins, cube.empty)));
  }, [cube, pins, pinned, baseView]);
  const target = useMemo(() => (view && order ? layoutRings(view, order) : null), [view, order]);
  const rings = useTween(target);

  const pinIds = useMemo(() => new Set(Object.entries(pins).flatMap(([k, ls]) => ls.map((l) => `${k}:${l}`))), [pins]);
  const pick = useCallback((ring: string, s: Seg) => {
    setWant(true);
    setPins((p) => {
      const cur = p[ring] ?? [];
      const single = ring === "age" || ring === "year";
      const next = cur.includes(s.label) ? cur.filter((x) => x !== s.label) : single ? [s.label] : [...cur, s.label];
      const out = { ...p, [ring]: next };
      if (!next.length) delete out[ring];
      return out;
    });
  }, []);
  const asked = useRef("");
  useEffect(() => {
    const q = pinned ? questionOf(pins) : "";
    if (q !== asked.current) {
      asked.current = q;
      onQuestion?.(q);
    }
  }, [pins, pinned, onQuestion]);

  // what the middle reads
  const all = rings ?? [];
  const hotRing = hot ? all.find((r) => hot.startsWith(`${r.key}:`)) : null;
  const hotSeg = hot && hotRing ? hotRing.segs.find((s) => s.id === hot) : null;
  const total = view?.cells ?? snap?.cells ?? 0;
  let mid: { k?: string; name?: string; n?: string; share?: string } = {};
  if (hotRing && hot?.endsWith(":@ring")) {
    const shown = hotRing.segs.reduce((k, s) => k + s.cells, 0);
    mid = { k: "Label", name: hotRing.name, n: `${hotRing.segs.filter((s) => !s.other).length}${hotRing.segs.some((s) => s.other) ? "+" : ""} values`, share: hotRing.key === "cell_type" ? "called for every cell" : `recorded for ${pct(Math.min(1, shown / (hotRing.denom || 1)))} of cells` };
  } else if (hotRing && hot?.endsWith(":@none")) {
    const shown = hotRing.segs.reduce((k, s) => k + s.cells, 0);
    mid = { k: hotRing.name, name: hotRing.key === "ancestry" ? "not called" : "not recorded", n: `${compactCells(Math.max(0, hotRing.denom - shown))} cells`, share: pct(Math.max(0, 1 - shown / (hotRing.denom || 1))) };
  } else if (hotRing && hotSeg) {
    const ringName = hotRing.name || "Cell type";
    mid = { k: ringName, name: hotSeg.other ? `${hotSeg.other} smaller values` : hotSeg.label, n: `${compactCells(hotSeg.cells)} cells`, share: `${pct(hotSeg.cells / (hotRing.denom || 1))} of ${pinned ? "these" : "all"} cells` };
  }
  const pinList = Object.entries(pins).flatMap(([, ls]) => ls);

  // keyboard: a ring name takes focus; arrows walk its values; Enter pins; Escape clears
  const onKey = (ring: Ring) => (e: KeyboardEvent) => {
    const segs = ring.segs.filter((s) => !s.other && s.a1 - s.a0 >= MIN_ARC);
    if (!segs.length) return;
    const i = segs.findIndex((s) => s.id === hot);
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      setHot(segs[(i + 1) % segs.length].id);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      setHot(segs[(i - 1 + segs.length) % segs.length].id);
    } else if ((e.key === "Enter" || e.key === " ") && i >= 0) {
      e.preventDefault();
      pick(ring.key, segs[i]);
    } else if (e.key === "Escape") setPins({});
  };
  const named = all.filter((r) => r.name);
  const at = (x: number, y: number) => ({ left: `${50 + (x / 600) * 100}%`, top: `${50 + (y / 600) * 100}%` });

  return (
    <div className="ar" onPointerEnter={() => setWant(true)} onPointerLeave={() => setHot(null)} onTouchStart={() => setWant(true)}>
      <div className="ar-sq">
        <svg viewBox="-300 -300 600 600" className="ar-svg" role="img" aria-label={`The atlas by every label: ${total ? fmt(total) : "…"} cells, one ring a label`}>
          {!rings && <circle r={(HOLE + BAND0 + 58) / 2} className="ar-wait" style={{ strokeWidth: BAND0 + 58 - HOLE }} />}
          {all.map((r) => (
            <RingG key={r.key} ring={r} hot={hot} pinned={pinIds} dim={!!focusRing && focusRing !== r.key} onHover={setHot} onPick={pick} />
          ))}
        </svg>
        <ul className="ar-names" aria-label="Labels">
          {named.map((r) => {
            const y = -(r.r0 + r.r1) / 2;
            const on = (pins[r.key]?.length ?? 0) > 0;
            return (
              <li key={r.key} style={at(-6, y)} className={`${on ? "on" : ""}${hotRing?.key === r.key ? " hot" : ""}${r.key === "cell_type" ? " ct" : ""}`}>
                <button
                  type="button"
                  onFocus={() => {
                    setWant(true);
                    setFocusRing(r.key);
                  }}
                  onBlur={() => setFocusRing(null)}
                  onKeyDown={onKey(r)}
                  onPointerEnter={() => setHot(`${r.key}:@ring`)}
                  aria-label={`${r.name}: arrow keys read its values, Enter pins one`}
                >
                  {r.name}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="ar-mid" aria-live="polite">
          {mid.name ? (
            <>
              <span className="ar-mid-k">{mid.k}</span>
              <span className="ar-mid-name">{mid.name}</span>
              <span className="ar-mid-n">{mid.n}</span>
              <span className="ar-mid-share">{mid.share}</span>
            </>
          ) : (
            <>
              <span className="ar-mid-total">{total ? compactCells(total) : ""}</span>
              <span className="ar-mid-k">{pinned ? (cube ? "cells" : "counting…") : "human cells"}</span>
              {!pinned ? <span className="ar-mid-hint">{named.length} labels, one ring each</span> : cube && baseView ? <span className="ar-mid-hint">{pct(total / (baseView.cells || 1))} of the atlas</span> : null}
            </>
          )}
        </div>
      </div>
      <div className="ar-foot">
        {pinned ? (
          <p className="ar-pins">
            {pinList.map((l) => (
              <span key={l}>{l}</span>
            ))}
            <button type="button" className="ar-clear" onClick={() => setPins({})}>
              Clear
            </button>
          </p>
        ) : (
          <ul className="ar-legend" aria-label="Cell type colours">
            {LINEAGES.map((l) => (
              <li key={l.label}>
                <i style={{ background: l.color }} />
                {l.name}
              </li>
            ))}
            <li>
              <i style={{ background: GREY }} />
              Other
            </li>
          </ul>
        )}
      </div>
      {/* the same counts as a list, for screen readers */}
      <ul className="sr-only">
        {(target ?? []).filter((r) => r.name).map((r) => (
          <li key={r.key}>
            {r.name}: {r.segs.filter((s) => !s.other).slice(0, 8).map((s) => `${s.label} ${compactCells(s.cells)}`).join(", ")}
          </li>
        ))}
      </ul>
    </div>
  );
}
