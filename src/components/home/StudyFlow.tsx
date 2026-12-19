import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import FLOW from "@/generated/home-flow.json";
import { FLOW_OTHER, flowHref, flowTable, flowView, type FlowBand, type FlowView, type StudyFlow as Flow } from "@/lib/home-snapshot";
import { compactCells, useNarrow } from "./Showcase";

// Every study in the atlas as a flow that is split a step at a time: first by where the samples came from, then by organ, by the
// sex and the ancestry called from the reads, and by disease (src/lib/home-snapshot.ts holds the table and counts the columns).
// Pointing at a band draws the next split flowing out of it. Selecting a band keeps it: what is kept stays until it is selected
// again, and pointing only ever looks past the last column kept. Several bands of a column can be kept at once, and the next
// column is then of all their studies together. The line over the figure names the selection and links to /search for exactly
// those cells; a band of the last column is that link. A band's width is the studies a search finds, so a study with samples of
// two kinds counts in both.

const flow = FLOW as unknown as Flow;
const table = flowTable(flow);
const LEVELS = flow.levels.length;
const fmt = (n: number) => n.toLocaleString("en-US");
const studiesOf = (n: number) => `${fmt(n)} ${n === 1 ? "study" : "studies"}`;

/** Each origin's color, by its name in the address, so a color stays with its origin from one build to the next. */
const TONE: Record<string, string> = { tissue: "k-tissue", organoid: "k-organoid", "stem cell line": "k-stem-cell-line", "cell line": "k-cell-line", xenograft: "k-xenograft", "primary cell culture": "k-primary-cell-culture", "-": "k-none" };
const tone = (key: number) => (key === FLOW_OTHER ? "k-other" : (TONE[flow.levels[0].options[key].tokens[0]] ?? "k-other"));

/**
 * Lengths in proportion to `values` that fill `extent` with `gap` between them, none shorter than `floor` (the longer ones give
 * up the room). Returns each one's start and end.
 */
export function stack(values: number[], extent: number, gap: number, floor: number): [number, number][] {
  const n = values.length;
  if (!n) return [];
  const room = Math.max(0, extent - gap * (n - 1));
  const least = Math.min(floor, room / n);
  const fixed = values.map(() => false);
  let scale = 0;
  for (let turn = 0; turn < n; turn++) {
    const free = room - least * fixed.filter(Boolean).length;
    const sum = values.reduce((p, v, i) => p + (fixed[i] ? 0 : v), 0);
    scale = sum > 0 ? free / sum : 0;
    const short = values.map((v, i) => !fixed[i] && v * scale < least);
    if (!short.some(Boolean)) break;
    short.forEach((x, i) => x && (fixed[i] = true));
  }
  let at = 0;
  return values.map((v, i) => {
    const len = fixed[i] ? least : v * scale;
    const span: [number, number] = [at, at + len];
    at += len + gap;
    return span;
  });
}

/** `span` cut into touching parts in proportion to `values`. */
export function parts(span: [number, number], values: number[]): [number, number][] {
  const sum = values.reduce((p, q) => p + q, 0) || 1;
  let at = span[0];
  return values.map((v) => {
    const part: [number, number] = [at, at + ((span[1] - span[0]) * v) / sum];
    at = part[1];
    return part;
  });
}

/** A ribbon into a band: where it leaves (a band of the column before; -1: the bar of all studies) and where it arrives. */
export interface Ribbon {
  from: number;
  to: number;
  out: [number, number];
  into: [number, number];
}
export interface Laid {
  spans: [number, number][];
  ribbons: Ribbon[];
}
/**
 * Where a view's columns sit across the flow: each band's start and end, and the ribbons into it. A band selected in the column
 * before shares its extent among the bands it reaches, and a band shares its own among the ribbons that reach it.
 */
export function flowLayout(view: FlowView, extent: number, gap: number, floor: number): Laid[] {
  const out: Laid[] = [];
  view.columns.forEach((col, d) => {
    const spans = stack(col.bands.map((b) => b.studies), extent, gap, floor);
    if (d === 0) {
      const from = parts([0, extent], col.bands.map((b) => b.studies));
      return out.push({ spans, ribbons: col.bands.map((_, i) => ({ from: -1, to: i, out: from[i], into: spans[i] })) });
    }
    const links = view.links[d];
    const ribbons: Ribbon[] = links.map((l) => ({ from: l.from, to: l.to, out: [0, 0], into: [0, 0] }));
    const cut = (side: "from" | "to", end: "out" | "into", all: [number, number][]) => {
      for (const k of new Set(links.map((l) => l[side]))) {
        const mine = links.map((l, i) => (l[side] === k ? i : -1)).filter((i) => i >= 0);
        parts(all[k], mine.map((i) => links[i].studies)).forEach((p, j) => (ribbons[mine[j]][end] = p));
      }
    };
    cut("from", "out", out[d - 1].spans);
    cut("to", "into", spans);
    out.push({ spans, ribbons });
  });
  return out;
}

const short = (s: string, chars: number) => (s.length <= chars ? s : `${s.slice(0, Math.max(1, chars - 1)).trimEnd()}…`);
type At = { d: number; key: number };

export default function StudyFlow() {
  const nav = useNavigate();
  const narrow = useNarrow();
  // what is kept: for each level from the first, the bands selected. It changes only when a band, a name in the line above or
  // "Start over" is selected.
  const [sel, setSel] = useState<number[][]>([]);
  // what pointing adds past the last column kept: one band a level, staying until the pointer finds another or leaves the figure
  const [tail, setTail] = useState<number[]>([]);
  // the band under the pointer, for its name
  const [at, setAt] = useState<At | null>(null);
  const [size, setSize] = useState<[number, number]>([1200, 500]);
  const box = useRef<HTMLDivElement | null>(null);
  const finger = useRef(false);
  const before = useRef<At | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => el.clientWidth > 0 && el.clientHeight > 0 && setSize([el.clientWidth, el.clientHeight]);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [narrow]);
  const coarse = useMemo(() => typeof window !== "undefined" && !!window.matchMedia?.("(pointer:coarse)").matches, []);

  // before anything is pointed at or kept, the largest band shows its split, so the figure reads as a flow from the start
  const first = useMemo(() => flowView(table, flow, []).columns[0].bands[0].key, []);
  const idle = !sel.length && !tail.length;
  const chain = useMemo(() => (idle ? [first] : tail), [idle, first, tail]);
  const view = useMemo(() => flowView(table, flow, [...sel, ...chain.map((k) => [k])]), [sel, chain]);
  const settle = (next: number[][]) => flowView(table, flow, next).picks;

  const [W, H] = size;
  // on a wide screen the flow runs left to right and a band's extent is its height; on a narrow one it runs down the page
  const BAR = 12;
  const TOP = narrow ? 18 : 28;
  const ROOT = narrow ? 50 : Math.min(92, W * 0.08);
  const TAIL = narrow ? 22 : Math.min(178, W * 0.16);
  const extent = narrow ? W : H - TOP;
  const step = ((narrow ? H - TOP : W) - BAR - TAIL - ROOT) / (LEVELS - 1);
  const pos = (d: number) => ROOT + d * step;
  const laid = useMemo(() => flowLayout(view, extent, narrow ? 2 : 3, narrow ? 6 : 14), [view, extent, narrow]);
  const r = (v: number) => Math.round(v * 10) / 10;
  const pt = (u: number, v: number) => (narrow ? `${r(v)},${r(u + TOP)}` : `${r(u)},${r(v + TOP)}`);
  const rect = (u: number, len: number, [a, b]: [number, number]) => (narrow ? { x: r(a), y: r(u + TOP), width: r(Math.max(0, b - a)), height: r(len) } : { x: r(u), y: r(a + TOP), width: r(len), height: r(Math.max(0, b - a)) });
  const ribbon = (u0: number, [s0, s1]: [number, number], u1: number, [t0, t1]: [number, number]) => {
    const m = (u0 + u1) / 2;
    return `M${pt(u0, s0)}C${pt(m, s0)} ${pt(m, t0)} ${pt(u1, t0)}L${pt(u1, t1)}C${pt(m, t1)} ${pt(m, s1)} ${pt(u0, s1)}Z`;
  };

  /** The selection a band stands for: what is kept before its column (and pointed at, past the last kept), and the band. */
  const upTo = (d: number, key: number): number[][] => (d < sel.length ? [...sel.slice(0, d), [key]] : [...sel, ...chain.slice(0, d - sel.length).map((k) => [k]), [key]]);
  const hrefOf = (picks: number[][]) => flowHref(flow, { columns: view.columns, picks });
  const point = (d: number, key: number) => {
    setAt({ d, key });
    if (d >= sel.length) setTail([...chain.slice(0, d - sel.length), key]);
  };
  const down = (e: PointerEvent) => {
    finger.current = e.pointerType === "touch";
    before.current = at;
  };
  // a mouse points on hover and selects on click; a finger points on the first tap and selects on the second. Selecting keeps a
  // band, or lets a kept one go; in the last column it is the search.
  const choose = (d: number, key: number) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    if (finger.current && !(before.current && before.current.d === d && before.current.key === key)) return point(d, key);
    if (d === LEVELS - 1) return nav(hrefOf(upTo(d, key)));
    let next: number[][];
    if (d < sel.length) {
      next = sel.map((p) => [...p]);
      next[d] = next[d].includes(key) ? next[d].filter((k) => k !== key) : [...next[d], key];
      if (!next[d].length) next = next.slice(0, d);
    } else next = upTo(d, key);
    setSel(settle(next));
    setTail([]);
  };
  const back = (to: number[][]) => {
    setSel(settle(to));
    setTail([]);
  };

  // each band's name beside it, cut to the room there is; a band whose name is cut or left out says it when pointed at
  const names = view.columns.map((col, d) => {
    const room = (d === LEVELS - 1 ? TAIL : step) - BAR - 14;
    return col.bands.map((b, i) => {
      const len = laid[d].spans[i][1] - laid[d].spans[i][0];
      const chars = narrow ? (len >= b.label.length * 5.9 + 4 ? b.label.length : len >= 34 ? Math.floor(len / 5.9) : 0) : len >= 13 ? Math.floor((room - fmt(b.studies).length * 7 - 8) / 6.5) : 0;
      return chars >= 3 ? short(b.label, chars) : "";
    });
  });
  const tip = (() => {
    if (!at) return null;
    const i = view.columns[at.d]?.bands.findIndex((b) => b.key === at.key) ?? -1;
    if (i < 0) return null;
    const b = view.columns[at.d].bands[i];
    if (names[at.d][i] === b.label && !narrow) return null;
    const count = studiesOf(b.studies);
    const wide = Math.min(W, (b.label.length + count.length + 2) * (narrow ? 6.1 : 6.9) + 16);
    const span = laid[at.d].spans[i];
    const u = pos(at.d);
    // just below the band (to the side of it, on a narrow screen: below), kept inside the figure
    const x = Math.max(0, Math.min(W - wide, narrow ? span[0] : u));
    const y = narrow ? u + TOP + BAR + 3 : span[1] + TOP + 22 > H ? span[0] + TOP - 23 : span[1] + TOP + 3;
    return { x: r(x), y: r(y), wide: r(wide), label: b.label, count };
  })();

  const picked = !idle;
  const crumb = (d: number) => {
    const all = view.picks[d].map((k) => view.columns[d].bands.find((b) => b.key === k)!.label);
    return all.length <= 2 ? all.join(" + ") : `${all[0]} + ${all.length - 1} more`;
  };
  const groupTone = view.picks[0]?.length === 1 ? tone(view.picks[0][0]) : "k-mix";

  return (
    <div
      className="sf"
      onPointerDownCapture={down}
      onPointerLeave={(e) => {
        if (e.pointerType === "touch") return;
        setTail([]);
        setAt(null);
      }}
    >
      <div className="sd-top">
        <p className="sd-read" aria-live="polite">
          {picked ? (
            <>
              <b className="sf-crumbs">
                {view.picks.map((_, d) => (
                  <Fragment key={d}>
                    {d > 0 && <i aria-hidden="true">›</i>}
                    <button type="button" onClick={() => back(view.picks.slice(0, d + 1))} title={`Keep the selection as far as ${flow.levels[d].title}`}>
                      {crumb(d)}
                    </button>
                  </Fragment>
                ))}
              </b>
              <span>
                {studiesOf(view.studies)} · {compactCells(view.cells)} cells
              </span>
              <em>
                <a className="sf-go" href={flowHref(flow, view)} onClick={(e) => (e.metaKey || e.ctrlKey || e.shiftKey ? undefined : (e.preventDefault(), nav(flowHref(flow, view))))}>
                  Search these cells
                </a>
                {sel.length > 0 && (
                  <button type="button" className="sf-over" onClick={() => back([])}>
                    Start over
                  </button>
                )}
              </em>
            </>
          ) : (
            <>
              <b>Studies by {flow.levels[0].title}</b>
              <span>
                then by{" "}
                {flow.levels
                  .slice(1)
                  .map((l) => l.title)
                  .join(", ")
                  .replace(/, ([^,]*)$/, " and $1")}
              </span>
              <em>{coarse ? "Tap a band to split it. Tap it again to keep it." : "Point at a band to split it. Select one or more to keep them."}</em>
            </>
          )}
        </p>
      </div>
      <div className="sf-fig" ref={box}>
        <svg className={`sf-svg${narrow ? " down" : ""}`} width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${fmt(flow.studies)} studies, split by ${flow.levels.map((l) => l.title).join(", ")}`}>
          <defs>
            <linearGradient id="sf-fade-g" x1="0" y1="0" x2={narrow ? 0 : 1} y2={narrow ? 1 : 0}>
              <stop offset="0" stopColor="#fff" stopOpacity="1" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <mask id="sf-fade" maskContentUnits="objectBoundingBox">
              <rect width="1" height="1" fill="url(#sf-fade-g)" />
            </mask>
          </defs>
          <g className="sf-heads" aria-hidden="true">
            {["all studies", ...flow.levels.map((l) => l.title)].map((t, c) => (
              <text key={t} className={c <= view.columns.length ? "on" : ""} x={narrow ? 0 : r(c === 0 ? 0 : pos(c - 1))} y={narrow ? r((c === 0 ? 0 : pos(c - 1)) + TOP - 5) : 11}>
                {t}
              </text>
            ))}
          </g>
          <rect className="sf-root" {...rect(0, BAR, [0, extent])} onClick={() => back([])} />
          {view.columns.map((col, d) => {
            const last = d === view.columns.length - 1;
            const u = pos(d);
            const u0 = d === 0 ? BAR : pos(d - 1) + BAR;
            const room = (d === LEVELS - 1 ? TAIL : step) - BAR - 14;
            // a column with bands selected marks them and quiets the others; at rest the first column marks none
            const on = new Set(d === 0 && !picked ? [] : (view.picks[d] ?? []));
            const mark = (key: number) => (!on.size ? "" : on.has(key) ? " on" : " dim");
            const kept = new Set(sel[d] ?? []);
            return (
              <g key={`${d}:${view.picks.slice(0, d).map((p) => p.join("+")).join(".")}`} className={`sf-col${d > 0 ? ` in ${groupTone}` : ""}`}>
                {laid[d].ribbons.map((rb) => {
                  const b = col.bands[rb.to];
                  const hue = d === 0 ? ` ${tone(b.key)}` : d === 1 ? ` ${tone(view.columns[0].bands[rb.from].key)}` : "";
                  return <path key={`${rb.from}.${rb.to}`} className={`sf-rib${hue}${b.key === 0 ? " none" : ""}${mark(b.key)}`} d={ribbon(u0, rb.out, u, rb.into)} />;
                })}
                {col.bands.map((b: FlowBand, i) => {
                  const span = laid[d].spans[i];
                  const text = names[d][i];
                  const cls = `sf-band${d === 0 ? ` ${tone(b.key)}` : ""}${b.key === 0 ? " none" : ""}${b.key === FLOW_OTHER ? " other" : ""}${mark(b.key)}${kept.has(b.key) ? " kept" : ""}${at && at.d === d && at.key === b.key ? " at" : ""}`;
                  return (
                    <a
                      key={b.key}
                      className={cls}
                      href={hrefOf(upTo(d, b.key))}
                      aria-label={`${flow.levels[d].title}: ${b.label}, ${studiesOf(b.studies)}`}
                      aria-pressed={d < LEVELS - 1 ? kept.has(b.key) : undefined}
                      onClick={choose(d, b.key)}
                      onPointerEnter={(e) => e.pointerType !== "touch" && point(d, b.key)}
                      onPointerLeave={(e) => e.pointerType !== "touch" && setAt(null)}
                      onFocus={() => point(d, b.key)}
                      onBlur={() => setAt(null)}
                    >
                      <rect className="hit" {...(narrow ? rect(u, BAR + 18, span) : rect(u, Math.max(BAR + 8, Math.min(room + BAR + 10, 210)), [span[0], Math.max(span[1], span[0] + 12)]))} />
                      <rect className="bar" {...rect(u, BAR, span)} />
                      {last && d < LEVELS - 1 && <rect className="stub" mask="url(#sf-fade)" {...rect(u + BAR, narrow ? 26 : 44, span)} />}
                      {text &&
                        (narrow ? (
                          <text x={r(span[0])} y={r(u + TOP + BAR + 12)}>
                            {text}
                          </text>
                        ) : (
                          <text x={r(u + BAR + 8)} y={r((span[0] + span[1]) / 2 + TOP)} dominantBaseline="central">
                            {text}
                            <tspan className="n" dx="6">
                              {fmt(b.studies)}
                            </tspan>
                          </text>
                        ))}
                    </a>
                  );
                })}
              </g>
            );
          })}
          {tip && (
            <g className="sf-tip" aria-hidden="true">
              <rect x={tip.x} y={tip.y} width={tip.wide} height={20} />
              <text x={tip.x + 7} y={tip.y + 10} dominantBaseline="central">
                {tip.label}
                <tspan className="n" dx="7">
                  {tip.count}
                </tspan>
              </text>
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
