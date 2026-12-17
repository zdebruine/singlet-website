import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import { acyclicParents } from "../../../functions/_shared/cells/ct-tree";

// The home page's figure: every human cell in the atlas, by one of the labels it standardizes, each in the form that suits it. The
// labels are tags above the figure, all of them shown. Cell type is a wheel: the rings are the search page's cell-type tree (the most
// general types inside, the most specific outside) and every arc is as wide as the cells under it. Labels with many values are ranked
// bars, largest first; age and year are columns in their own order; labels with a few values are one bar split into them. Every count
// is the atlas snapshot made at every build (src/generated/atlas-snapshot.json, loaded once the page is up). Hovering a value reads it
// out; clicking it asks for those cells on /search.

type Val = { key: number; label: string; cells: number; out?: boolean };
type Hist = { lo: number[]; cells: number[]; known: number; unknown: number };
type Snap = { cells: number; cell_types: { label: string; parent: number }[]; ctOwn: number[]; fields: Record<string, Val[]>; age: Hist; year: Hist };

type Form = "wheel" | "bars" | "columns" | "split";
/** Every label the atlas standardizes (the search page's fields that describe cells and donors, with age and year), and the form each is drawn in. */
export const FIGURE_LABELS: { key: string; name: string; form: Form }[] = [
  { key: "cell_type", name: "Cell type", form: "wheel" },
  { key: "tissue", name: "Tissue", form: "bars" },
  { key: "tissue_general", name: "Organ", form: "bars" },
  { key: "disease", name: "Disease", form: "bars" },
  { key: "age", name: "Age", form: "columns" },
  { key: "sex", name: "Sex", form: "split" },
  { key: "ancestry", name: "Ancestry", form: "bars" },
  { key: "donor_ancestry", name: "Ancestry, as stated", form: "bars" },
  { key: "development_stage", name: "Development stage", form: "bars" },
  { key: "donor_status", name: "Donor", form: "split" },
  { key: "perturbation", name: "Perturbation", form: "split" },
  { key: "sorted", name: "Sorted population", form: "bars" },
  { key: "cell_line", name: "Cell line", form: "bars" },
  { key: "tumor_sample_type", name: "Tumor sample", form: "split" },
  { key: "sample_source", name: "Sample source", form: "split" },
  { key: "suspension_type", name: "Cells or nuclei", form: "split" },
  { key: "perturbation_type", name: "Perturbation type", form: "bars" },
  { key: "perturbation_agent", name: "Agent", form: "bars" },
  { key: "perturbation_role", name: "Control kind", form: "split" },
  { key: "perturbation_dose", name: "Dose", form: "bars" },
  { key: "perturbation_duration", name: "Treatment time", form: "bars" },
  { key: "time_point", name: "Time point", form: "bars" },
  { key: "genotype", name: "Genotype", form: "bars" },
  { key: "sampled_site_condition", name: "Sampled site", form: "split" },
  { key: "organism", name: "Species", form: "split" },
  { key: "assay", name: "Assay", form: "bars" },
  { key: "assay_stated", name: "Assay family", form: "bars" },
  { key: "chemistry", name: "Chemistry", form: "bars" },
  { key: "year", name: "Year", form: "columns" },
];

/** Ring radii, in the figure's units (the wheel is 600 across): the hole, then one ring per level of the cell-type tree. */
const RINGS: [number, number][] = [
  [118, 182],
  [184, 230],
  [232, 266],
  [268, 290],
];
const LABEL_R = 300;
/** Cell-type arcs narrower than this (degrees) are not drawn; their cells stay in the arc inside them. */
const MIN_SPAN = 0.3;
/** Types with at least this share of the cells are named around the wheel. */
const NAMED_SHARE = 0.022;
/** Ranked bars: this many values, then the rest on one line. A split bar: at most this many parts, the rest as one. */
const BAR_ROWS = 10;
const SPLIT_PARTS = 5;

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
/** A split bar's parts, in order (dataviz validate_palette: adjacent CVD ΔE 10.6); the rest grey. */
const PALETTE = ["#008f7e", "#d08a1e", "#6c62c6", "#e0674a", "#3f86c9"];
const REST = "#c6cecb";

function tint(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * t);
  return `rgb(${mix(n >> 16)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

export const compactCells = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(Math.round(v)));
const pct = (v: number, of: number) => `${((100 * v) / (of || 1)).toFixed(v / (of || 1) < 0.01 ? 2 : 1)}%`;
const isNone = (label: string) => /^not (recorded|called)$/i.test(label);

type Arc = { i: number; depth: number; a0: number; a1: number; color: string; path: string };
type Named = { i: number; mid: number; color: string };
/** The cell-type wheel. `labels`/`tot` are per type, with everything under it. */
type Wheel = { total: number; labels: string[]; tot: ArrayLike<number>; parent: ArrayLike<number>; arcs: Arc[]; named: Named[] };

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
  return { total, labels: s.cell_types.map((t) => t.label), tot, parent, arcs, named };
}

/** What a click on one value of a label asks the search page. */
function question(key: string, v: string, range?: [number, number]): string {
  switch (key) {
    case "tissue":
    case "tissue_general":
      return `cells from ${v}`;
    case "suspension_type":
      return v === "nucleus" ? "single-nucleus cells" : v === "cell" ? "whole cells" : `cells from ${v} samples`;
    case "perturbation_type":
    case "perturbation_agent":
      return `cells perturbed by ${v}`;
    case "perturbation_role":
      return `${v} control cells`;
    case "disease":
      return v === "normal" ? "cells from healthy donors" : `cells from donors with ${v}`;
    case "sex":
      return v === "ambiguous" ? "cells of ambiguous chromosomal sex" : `${v} cells`;
    case "ancestry":
    case "donor_ancestry":
      return `cells from donors of ${v} ancestry`;
    case "age":
      return !range ? v : range[1] <= 0 ? "fetal cells" : range[1] >= 200 ? `cells from donors aged ${range[0]} and over` : `cells from donors aged ${range[0]} to ${range[1]}`;
    case "year":
      return `cells from studies published in ${v}`;
    case "assay":
    case "assay_stated":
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
    case "organism":
      return `${v} cells`;
    default:
      return `cells from ${v} samples`;
  }
}

type Item = { label: string; cells: number; ask: string | null; color?: string };
/** One label's values: `recorded` is the cells with any value (the share's base), `missing` those with none. */
export type Dist = { key: string; form: Form; recorded: number; missing: number; items: Item[]; rest: { n: number; cells: number } | null; max: number };

/** One label (not cell type) as the values its form draws. */
export function labelDist(s: Snap, key: string): Dist {
  const form = FIGURE_LABELS.find((l) => l.key === key)?.form ?? "bars";
  let items: Item[] = [];
  let missing = 0;
  let recorded = 0;
  if (key === "age") {
    s.age.lo.forEach((lo, k) => {
      const hi = s.age.lo[k + 1];
      const cells = s.age.cells[k] ?? 0;
      if (lo < 0) {
        if (items[0]?.label === "before birth") items[0].cells += cells;
        else items.unshift({ label: "before birth", cells, ask: question("age", "", [lo, 0]) });
      } else items.push({ label: hi === undefined ? `${lo}+` : `${lo}–${hi}`, cells, ask: question("age", "", [lo, hi ?? 200]) });
    });
    [missing, recorded] = [s.age.unknown, s.age.known];
  } else if (key === "year") {
    // every year from the first to the last, the empty ones too, so the axis is time
    items = s.year.lo.map((y, k) => ({ label: String(y), cells: s.year.cells[k] ?? 0, ask: question("year", String(y)) }));
    [missing, recorded] = [s.year.unknown, s.year.known];
  } else {
    for (const v of s.fields[key] ?? []) {
      if (v.out) continue;
      if (isNone(v.label) || v.key < 0 || /^unknown$/i.test(v.label)) missing += v.cells;
      else if (v.cells > 0) items.push({ label: v.label, cells: v.cells, ask: question(key, v.label) });
    }
    items.sort((x, y) => y.cells - x.cells);
    // a sample can hold several terms of a label, so its values can add up to more than the cells with one
    recorded = Math.max(0, s.cells - missing);
  }
  if (form === "columns") {
    while (items.length && !items[0].cells) items.shift();
    while (items.length && !items[items.length - 1].cells) items.pop();
  }
  let rest: Dist["rest"] = null;
  const keep = form === "bars" ? BAR_ROWS : form === "split" ? SPLIT_PARTS : items.length;
  if (items.length > keep) {
    const tail = form === "split" ? items.slice(keep - 1) : items.slice(keep);
    items = items.slice(0, items.length - tail.length);
    rest = { n: tail.length, cells: tail.reduce((t, v) => t + v.cells, 0) };
  }
  if (form === "split") {
    items.forEach((it, k) => (it.color = PALETTE[k]));
    if (rest) items.push({ label: `${rest.n} more`, cells: rest.cells, ask: null, color: REST });
    rest = null;
  }
  return { key, form, recorded, missing, items, rest, max: Math.max(1, ...items.map((v) => v.cells)) };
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

/** Every label as a tag; the chosen one is drawn. Arrow keys move between them. */
function Tags({ value, onChange }: { value: string; onChange: (k: string) => void }) {
  const box = useRef<HTMLDivElement | null>(null);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = FIGURE_LABELS.findIndex((t) => t.key === value);
    const n = FIGURE_LABELS.length;
    const to = e.key === "ArrowRight" ? (at + 1) % n : e.key === "ArrowLeft" ? (at + n - 1) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(FIGURE_LABELS[to].key);
    box.current?.querySelector<HTMLButtonElement>(`[data-k="${FIGURE_LABELS[to].key}"]`)?.focus();
  };
  return (
    <div className="af-tags" role="tablist" aria-label="Show the atlas by" ref={box} onKeyDown={keys}>
      {FIGURE_LABELS.map((l) => (
        <button key={l.key} type="button" role="tab" data-k={l.key} aria-selected={value === l.key} tabIndex={value === l.key ? 0 : -1} className={value === l.key ? "on" : ""} onClick={() => onChange(l.key)}>
          {l.name}
        </button>
      ))}
    </div>
  );
}

export function AtlasFigure({ className = "" }: { className?: string }) {
  const nav = useNavigate();
  const [snap, setSnap] = useState<Snap | null>(null);
  const [key, setKey] = useState("cell_type");
  const [hot, setHot] = useState<number | null>(null);
  const finger = useRef(false);
  useEffect(() => {
    let live = true;
    import("@/generated/atlas-snapshot.json").then((m) => live && setSnap((m.default ?? m) as unknown as Snap));
    return () => {
      live = false;
    };
  }, []);
  const label = FIGURE_LABELS.find((l) => l.key === key) ?? FIGURE_LABELS[0];
  const by = label.name.toLowerCase();
  const wheel = useMemo(() => (snap ? cellTypeWheel(snap) : null), [snap]);
  const names = useMemo(() => (wheel ? placeNames(wheel.named) : []), [wheel]);
  const dist = useMemo(() => (snap && label.form !== "wheel" ? labelDist(snap, key) : null), [snap, key, label.form]);
  const lit = useMemo(() => {
    if (!wheel || hot === null || label.form !== "wheel") return null;
    const on = new Set<number>();
    for (let k = hot; k >= 0; k = wheel.parent[k]) on.add(k);
    const down = (k: number) => {
      on.add(k);
      for (let c = 0; c < wheel.parent.length; c++) if (wheel.parent[c] === k) down(c);
    };
    down(hot);
    return on;
  }, [wheel, hot, label.form]);
  const switchTo = (k: string) => {
    setHot(null);
    setKey(k);
  };
  const askFor = (q: string | null) => q && nav(`/search?q=${encodeURIComponent(q)}`);
  const ctAsk = (i: number) => (wheel && wheel.labels[i] && wheel.labels[i] !== "unknown" ? wheel.labels[i] : null);
  // a mouse reads a value on hover and asks on click; a finger reads on the first tap and asks on the second
  const point = (e: PointerEvent) => (finger.current = e.pointerType === "touch");
  const hover = (i: number) => (e: PointerEvent) => e.pointerType !== "touch" && setHot(i);
  const choose = (i: number, q: string | null) => (e: MouseEvent) => {
    e.preventDefault();
    if (finger.current && hot !== i) setHot(i);
    else askFor(q);
  };
  const href = (q: string | null) => (q ? `/search?q=${encodeURIComponent(q)}` : undefined);
  // the wheel's figure is 1.5 times as wide as it is tall and the wheel (600 units across) fills 0.9 of its height
  const at = (x: number, y: number) => ({ left: `${50 + (x / 300) * 30}%`, top: `${50 + (y / 300) * 45}%` });
  const read = hot !== null && wheel && label.form === "wheel" ? { name: wheel.labels[hot], cells: wheel.tot[hot] } : null;
  const item = hot !== null && dist ? dist.items[hot] : null;
  const none = key === "ancestry" ? "called" : "recorded";

  return (
    <div className={`af ${className}`} onPointerDownCapture={point}>
      <Tags value={key} onChange={switchTo} />
      {label.form === "wheel" ? (
        <div className="cw" onPointerLeave={() => setHot(null)}>
          <svg className="cw-svg" viewBox="-300 -300 600 600" role="img" aria-label={wheel ? `The atlas's ${compactCells(wheel.total)} human cells by cell type` : "The atlas"}>
            {!wheel && <circle r={204} className="cw-wait" />}
            <g>
              {wheel?.arcs.map((arc) => (
                <path
                  key={arc.i}
                  d={arc.path}
                  fill={arc.color}
                  className={`cw-arc cw-d${arc.depth}${lit ? (lit.has(arc.i) ? " on" : " off") : ""}`}
                  onPointerEnter={hover(arc.i)}
                  onClick={() => (hot === arc.i ? askFor(ctAsk(arc.i)) : setHot(arc.i))}
                />
              ))}
              {names.map((m) => {
                const [ex, ey] = polar(RINGS[RINGS.length - 1][1] + 3, m.mid);
                return <polyline key={m.i} className={`cw-lead${lit && !lit.has(m.i) ? " off" : ""}`} points={`${ex},${ey} ${m.x},${m.y} ${m.x + (m.right ? 8 : -8)},${m.y}`} />;
              })}
            </g>
          </svg>
          <div className="cw-mid" aria-live="polite">
            {read ? (
              <>
                <b className="cw-mid-name">{read.name}</b>
                <span className="cw-mid-n">{compactCells(read.cells)} cells</span>
                <span className="cw-mid-share">{pct(read.cells, wheel?.total ?? 1)} of the atlas</span>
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
            <ul className="cw-names" aria-label="The largest groups by cell type">
              {names.map((m) => {
                const q = ctAsk(m.i);
                return (
                  <li key={m.i} className={`${m.right ? "r" : "l"}${lit && !lit.has(m.i) ? " off" : ""}`} style={at(m.x + (m.right ? 12 : -12), m.y)}>
                    <a href={href(q)} onClick={choose(m.i, q)} onPointerEnter={() => setHot(m.i)} onFocus={() => setHot(m.i)} onBlur={() => setHot(null)}>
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
      ) : (
        <div className={`af-box af-is-${label.form}`} key={key} onPointerLeave={() => setHot(null)}>
          <p className="af-read" aria-live="polite">
            {item ? (
              <>
                <b className="af-read-name">{item.label}</b>
                <span>
                  {compactCells(item.cells)} cells · {pct(item.cells, dist?.recorded ?? 1)} of {compactCells(dist?.recorded ?? 0)}
                </span>
              </>
            ) : (
              <>
                <b>{dist ? compactCells(dist.recorded) : "–"}</b>
                <span>
                  cells by {by}
                  {key === "age" ? " in years" : ""}
                  {dist?.missing ? ` · ${compactCells(dist.missing)} not ${none}` : ""}
                </span>
              </>
            )}
          </p>
          {dist && label.form === "bars" && (
            <ol className="af-bars" aria-label={`Cells by ${by}, largest first`}>
              {dist.items.map((it, i) => (
                <li key={it.label} className={hot !== null && hot !== i ? "off" : ""} style={{ "--v": it.cells / dist.max, "--k": i } as CSSProperties}>
                  <a href={href(it.ask)} title={it.label} onClick={choose(i, it.ask)} onPointerEnter={hover(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)}>
                    <span className="af-n">{it.label}</span>
                    <span className="af-bar">
                      <i />
                    </span>
                    <em>{compactCells(it.cells)}</em>
                  </a>
                </li>
              ))}
              {dist.rest && (
                <li className="af-rest">
                  <span className="af-n">{dist.rest.n} more</span>
                  <span className="af-bar" />
                  <em>{compactCells(dist.rest.cells)}</em>
                </li>
              )}
            </ol>
          )}
          {dist && label.form === "columns" && (
            <ol className="af-cols" aria-label={`Cells by ${by}, in order`}>
              {dist.items.map((it, i) => (
                <li key={it.label} className={hot === i ? "on" : hot !== null ? "off" : ""} style={{ "--v": it.cells / dist.max, "--k": i } as CSSProperties}>
                  <a href={it.cells ? href(it.ask) : undefined} onClick={choose(i, it.cells ? it.ask : null)} onPointerEnter={hover(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)}>
                    <span className="af-col">
                      <em>{compactCells(it.cells)}</em>
                      <i />
                    </span>
                    <span className="af-n">{it.label}</span>
                  </a>
                </li>
              ))}
            </ol>
          )}
          {dist && label.form === "split" && (
            <div className="af-split">
              <div className="af-seg" role="img" aria-label={dist.items.map((it) => `${it.label} ${pct(it.cells, dist.recorded)}`).join(", ")}>
                {dist.items.map((it, i) => (
                  <a
                    key={it.label}
                    href={href(it.ask)}
                    tabIndex={-1}
                    aria-hidden="true"
                    className={hot !== null && hot !== i ? "off" : ""}
                    style={{ flexGrow: it.cells, background: it.color, "--k": i } as CSSProperties}
                    onClick={choose(i, it.ask)}
                    onPointerEnter={hover(i)}
                  />
                ))}
              </div>
              <ul className="af-legend">
                {dist.items.map((it, i) => (
                  <li key={it.label} className={hot !== null && hot !== i ? "off" : ""}>
                    <a href={href(it.ask)} className={it.ask ? "" : "rest"} onClick={choose(i, it.ask)} onPointerEnter={hover(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)}>
                      <i style={{ background: it.color }} />
                      <span>{it.label}</span>
                      <em>
                        {compactCells(it.cells)} · {pct(it.cells, dist.recorded)}
                      </em>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
