import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import SNAP from "@/generated/home-snapshot.json";
import { FLOW_OTHER, flowHref, flowLabel, flowPath, type FlowNode, type HomeSnapshot, type StudyFlow as Flow } from "@/lib/home-snapshot";
import { compactCells, useNarrow } from "./Showcase";

// Every study in the atlas as a flow that is split a step at a time (src/lib/home-snapshot.ts counts it at build): first by where
// the samples came from, then by organ, by the sex and the ancestry called from the reads, and by disease. Pointing at a band
// draws the next split flowing out of it; selecting the band keeps it, and the split after that can be pointed at in turn. The
// line over the figure names the path and links to /search for exactly those cells; a band that splits no further is that link.
// A band's width is the studies a search for its path finds, so a study with samples of two kinds counts in both.

const flow = (SNAP as unknown as HomeSnapshot).flow as Flow;
const fmt = (n: number) => n.toLocaleString("en-US");
const same = (a: number[] | null, b: number[]) => !!a && a.length === b.length && a.every((x, i) => x === b[i]);

/** Each origin's color, by its name in the address, so a color stays with its origin from one build to the next. */
const TONE: Record<string, string> = { tissue: "k-tissue", organoid: "k-organoid", "stem cell line": "k-stem-cell-line", "cell line": "k-cell-line", xenograft: "k-xenograft", "primary cell culture": "k-primary-cell-culture", "-": "k-none" };
const tone = (node: FlowNode) => (node[0] === FLOW_OTHER ? "k-other" : (TONE[flow.levels[0].options[node[0]].tokens[0]] ?? "k-other"));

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

export interface Column {
  /** the level its bands split by (a place in the flow's levels) */
  d: number;
  kids: FlowNode[];
  /** each band's start and end across the flow */
  spans: [number, number][];
  /** where each band's ribbon leaves the band it splits (the whole figure, for the first column) */
  from: [number, number][];
}
/** The columns drawn for a path: the first split, then the split of each band on the path that has one. */
export function flowColumns(f: Flow, path: number[], extent: number, gap: number, floor: number): Column[] {
  const column = (d: number, kids: FlowNode[], out: [number, number]): Column => {
    const sizes = kids.map((k) => k[1]);
    return { d, kids, spans: stack(sizes, extent, gap, floor), from: parts(out, sizes) };
  };
  const cols = [column(0, f.kids, [0, extent])];
  flowPath(f, path).forEach((node, d) => {
    if (node[3] && cols.length === d + 1) cols.push(column(d + 1, node[3], cols[d].spans[path[d]]));
  });
  return cols;
}

const short = (s: string, chars: number) => (s.length <= chars ? s : `${s.slice(0, Math.max(1, chars - 1)).trimEnd()}…`);

export default function StudyFlow() {
  const nav = useNavigate();
  const narrow = useNarrow();
  // the path kept by selecting, and the one under the pointer, which stays until the pointer finds another band or leaves the figure
  const [path, setPath] = useState<number[]>([]);
  const [hover, setHover] = useState<number[] | null>(null);
  const [size, setSize] = useState<[number, number]>([1200, 500]);
  const box = useRef<HTMLDivElement | null>(null);
  const finger = useRef(false);
  const before = useRef<number[] | null>(null);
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
  const idle = !hover && !path.length;
  const shown = hover ?? (idle ? [0] : path);
  const [W, H] = size;
  const levels = flow.levels.length;
  // on a wide screen the flow runs left to right and a band's extent is its height; on a narrow one it runs down the page
  const BAR = 12;
  const TOP = narrow ? 18 : 28;
  const ROOT = narrow ? 50 : 92;
  const TAIL = narrow ? 22 : Math.min(178, W * 0.16);
  const extent = narrow ? W : H - TOP;
  const step = ((narrow ? H - TOP : W) - BAR - TAIL - ROOT) / (levels - 1);
  const pos = (d: number) => ROOT + d * step;
  const cols = useMemo(() => flowColumns(flow, shown, extent, narrow ? 3 : 5, narrow ? 7 : 14), [shown, extent, narrow]);
  const r = (v: number) => Math.round(v * 10) / 10;
  const pt = (u: number, v: number) => (narrow ? `${r(v)},${r(u + TOP)}` : `${r(u)},${r(v + TOP)}`);
  const rect = (u: number, len: number, [a, b]: [number, number]) => (narrow ? { x: r(a), y: r(u + TOP), width: r(Math.max(0, b - a)), height: r(len) } : { x: r(u), y: r(a + TOP), width: r(len), height: r(Math.max(0, b - a)) });
  const ribbon = (u0: number, [s0, s1]: [number, number], u1: number, [t0, t1]: [number, number]) => {
    const m = (u0 + u1) / 2;
    return `M${pt(u0, s0)}C${pt(m, s0)} ${pt(m, t0)} ${pt(u1, t0)}L${pt(u1, t1)}C${pt(m, t1)} ${pt(m, s1)} ${pt(u0, s1)}Z`;
  };

  const nodes = flowPath(flow, shown);
  const tip = idle ? undefined : nodes[nodes.length - 1];
  // a column with a band on the path marks it and quiets the others; at rest the first column marks none
  const mark = (d: number, i: number) => (d === cols.length - 1 || idle ? "" : i === shown[d] ? " on" : " dim");
  const names = nodes.map((n, d) => flowLabel(flow, d, n));
  const say = (p: number[]) => flowPath(flow, p).map((n, d) => flowLabel(flow, d, n)).join(", ");
  const down = (e: PointerEvent) => {
    finger.current = e.pointerType === "touch";
    before.current = hover;
  };
  // a mouse splits a band on hover and keeps it on click; a finger splits on the first tap and keeps on the second. A band that
  // splits no further is searched instead. Selecting the last band kept lets it go.
  const choose = (p: number[], leaf: boolean) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    if (finger.current && !same(before.current, p) && !same(path, p)) return setHover(p);
    if (leaf) return nav(flowHref(flow, p));
    setPath(same(path, p) ? p.slice(0, -1) : p);
    setHover(finger.current ? null : p);
  };
  const back = (to: number[]) => {
    setPath(to);
    setHover(null);
  };

  return (
    <div className="sf" onPointerDownCapture={down} onPointerLeave={(e) => e.pointerType !== "touch" && setHover(null)}>
      <div className="sd-top">
        <p className="sd-read" aria-live="polite">
          {tip ? (
            <>
              <b className="sf-crumbs">
                {names.map((name, d) => (
                  <Fragment key={d}>
                    {d > 0 && <i aria-hidden="true">›</i>}
                    <button type="button" onClick={() => back(shown.slice(0, d + 1))} title={`Keep the path as far as ${name}`}>
                      {name}
                    </button>
                  </Fragment>
                ))}
              </b>
              <span>
                {fmt(tip[1])} {tip[1] === 1 ? "study" : "studies"} · {compactCells(tip[2])} cells
              </span>
              <em>
                <a className="sf-go" href={flowHref(flow, shown)} onClick={(e) => (e.metaKey || e.ctrlKey || e.shiftKey ? undefined : (e.preventDefault(), nav(flowHref(flow, shown))))}>
                  Search these cells
                </a>
                {path.length > 0 && (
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
              <em>{coarse ? "Tap a band to split it. Tap it again to keep it." : "Point at a band to split it. Select it to keep it."}</em>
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
              <text key={t} className={c <= cols.length ? "on" : ""} x={narrow ? 0 : r(c === 0 ? 0 : pos(c - 1))} y={narrow ? r((c === 0 ? 0 : pos(c - 1)) + TOP - 5) : 11}>
                {t}
              </text>
            ))}
          </g>
          <rect className="sf-root" {...rect(0, BAR, [0, extent])} onClick={() => back([])} />
          {cols.map((col) => {
            const d = col.d;
            const last = d === cols.length - 1;
            const u = pos(d);
            const before0 = d === 0 ? BAR : pos(d - 1) + BAR;
            const room = (d === levels - 1 ? TAIL : step) - BAR - 14;
            return (
              <g key={`${d}:${shown.slice(0, d).join(".")}`} className={`sf-col${d > 0 ? ` in ${tone(nodes[0])}` : ""}`}>
                {col.kids.map((k, i) => (
                  <path key={i} className={`sf-rib${d === 0 ? ` ${tone(k)}` : ""}${k[0] === 0 ? " none" : ""}${mark(d, i)}`} d={ribbon(before0, col.from[i], u, col.spans[i])} />
                ))}
                {col.kids.map((k, i) => {
                  const p = [...shown.slice(0, d), i];
                  const span = col.spans[i];
                  const len = span[1] - span[0];
                  const name = flowLabel(flow, d, k);
                  const count = fmt(k[1]);
                  const cls = `sf-band${d === 0 ? ` ${tone(k)}` : ""}${k[0] === 0 ? " none" : ""}${k[0] === FLOW_OTHER ? " other" : ""}${mark(d, i)}${d < path.length && same(path.slice(0, d + 1), p) ? " kept" : ""}`;
                  const text = narrow ? (len >= name.length * 5.9 + 4 ? name : len >= 34 ? short(name, Math.floor(len / 5.9)) : "") : len >= 13 ? short(name, Math.floor((room - count.length * 7 - 8) / 6.5)) : "";
                  return (
                    <a
                      key={i}
                      className={cls}
                      href={flowHref(flow, p)}
                      aria-label={`${say(p)}: ${count} ${k[1] === 1 ? "study" : "studies"}`}
                      onClick={choose(p, !k[3])}
                      onPointerEnter={(e) => e.pointerType !== "touch" && setHover(p)}
                      onFocus={() => (d >= path.length || same(path.slice(0, d + 1), p)) && setHover(p)}
                    >
                      <rect className="hit" {...(narrow ? rect(u, BAR + 18, span) : rect(u, Math.min(room + BAR + 10, 210), [span[0], Math.max(span[1], span[0] + 12)]))} />
                      <rect className="bar" {...rect(u, BAR, span)} />
                      {last && k[3] && <rect className="stub" mask="url(#sf-fade)" {...rect(u + BAR, narrow ? 26 : 44, span)} />}
                      {text &&
                        (narrow ? (
                          <text x={r(span[0])} y={r(u + TOP + BAR + 12)}>
                            {text}
                          </text>
                        ) : (
                          <text x={r(u + BAR + 8)} y={r((span[0] + span[1]) / 2 + TOP)} dominantBaseline="central">
                            {text}
                            <tspan className="n" dx="6">
                              {count}
                            </tspan>
                          </text>
                        ))}
                    </a>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
