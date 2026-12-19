import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import SNAP from "@/generated/home-snapshot.json";
import { FIELD_BASE, fieldHref, NAMED_DOTS, type FieldSource, type HomeSnapshot, type StudyNames } from "@/lib/home-snapshot";
import { compactCells, useNarrow } from "./Showcase";

// Every study in the atlas as one dot, gathered by the organ most of its cells came from (src/lib/home-snapshot.ts lays them out
// at build). A dot is as wide as its study's cells and takes the color of where its samples came from. Pointing at a group lights
// every study with a sample of that organ, wherever its dot sits, and reads out what a search for the organ finds; the dot under
// the pointer names its study. Selecting the group asks /search for the organ. The color key works the same way.

const field = (SNAP as unknown as HomeSnapshot).field;
const fmt = (n: number) => n.toLocaleString("en-US");
/** What is lit: a group of dots, or a sample source from the color key. */
export type Lit = { group: number } | { source: number };

/** The first dot of each group, and one past the last group's. */
const START = field.groups.reduce<number[]>((at, g) => [...at, at[at.length - 1] + g.n], [0]);
const GROUP_OF = Uint16Array.from({ length: field.n }, (_, i) => START.findIndex((s, g) => i >= s && i < START[g + 1]));
const ALSO = field.also.split(" ").map((s) => [...s].map((c) => c.charCodeAt(0) - FIELD_BASE));
/** The color key, largest first, the samples with no stated source last. */
const KEY = field.sources.map((s, i) => ({ ...s, i })).sort((a, b) => Number(a.token === "-") - Number(b.token === "-") || b.studies - a.studies);

/** Each source's color, by its name: the atlas may list the sources in another order at the next build. */
const TONE = field.sources.map((s) => (s.token === "-" ? "k-none" : `k-${s.token.replace(/\W+/g, "-")}`));

/** The addresses that ask the search page for a group's organ or source, and for a source from the color key. */
export const groupHref = fieldHref;
export const sourceHref = (s: Pick<FieldSource, "token">) => fieldHref({ field: "sample_source", token: s.token });

/** Whether a study's dot is lit: it has a sample of the group's organ or source. */
export function isLit(i: number, lit: Lit): boolean {
  if ("source" in lit) return (field.srcs[i] & (1 << lit.source)) !== 0;
  return GROUP_OF[i] === lit.group || ALSO[i].includes(lit.group);
}

/** The group a point of the figure falls in (-1: none), and the dot of that group nearest the point (-1: none within reach). */
export function hitTest(x: number, y: number): { group: number; dot: number } {
  let group = -1;
  let near = Infinity;
  field.groups.forEach((g, k) => {
    const d = Math.hypot(x - g.x, y - g.y) - g.r;
    if (d < field.pitch * 1.2 && d < near) {
      near = d;
      group = k;
    }
  });
  if (group < 0) return { group, dot: -1 };
  let dot = -1;
  let best = (field.pitch * 1.6) ** 2;
  for (let i = START[group]; i < START[group + 1]; i++) {
    const d = (field.x[i] - x) ** 2 + (field.y[i] - y) ** 2;
    if (d < best) {
      best = d;
      dot = i;
    }
  }
  return { group, dot };
}

/** Every dot, drawn once: what is lit is drawn again over them, so pointing never redraws these. */
const Dots = memo(function Dots({ flip }: { flip: boolean }) {
  return (
    <g className="sd-all">
      {field.x.map((x, i) => (
        <circle key={i} cx={flip ? field.y[i] : x} cy={flip ? x : field.y[i]} r={field.r[i] / 10} className={TONE[field.src[i]]} />
      ))}
    </g>
  );
});

export default function StudyField() {
  const nav = useNavigate();
  const narrow = useNarrow();
  const [lit, setLit] = useState<Lit | null>(null);
  const [dot, setDot] = useState(-1);
  const [names, setNames] = useState<StudyNames | null>(null);
  const asked = useRef(false);
  const finger = useRef(false);
  const before = useRef<Lit | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  // the titles are their own file, fetched the first time the figure is pointed at
  const wake = useCallback(() => {
    if (asked.current) return;
    asked.current = true;
    void import("@/generated/home-studies.json").then((m) => setNames((m.default ?? m) as unknown as StudyNames));
  }, []);
  // a narrow screen turns the figure on its side: what was across runs down
  const [w, h] = narrow ? [field.h, field.w] : [field.w, field.h];
  const at = useCallback((x: number, y: number) => (narrow ? [y, x] : [x, y]), [narrow]);
  // name the largest groups whose names fit: a name is left out when it would lie over one already placed
  const [wide, setWide] = useState(0);
  const frame = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const named = useMemo(() => {
    const scale = (wide || (narrow ? 360 : 1000)) / w;
    const least = narrow ? 36 : NAMED_DOTS;
    const out = new Set<number>();
    const boxes: number[][] = [];
    field.groups.forEach((g, k) => {
      if (g.n < least) return;
      const [u, v] = narrow ? [g.y, g.x + g.r] : [g.x, g.y + g.r];
      const half = g.label.length * 3.3 + 6;
      const box = [u * scale - half, v * scale, u * scale + half, v * scale + 18];
      if (boxes.some((b) => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3])) return;
      out.add(k);
      boxes.push(box);
    });
    return out;
  }, [narrow, wide, w]);
  const on = useMemo(() => {
    if (!lit) return null;
    const out: number[] = [];
    for (let i = 0; i < field.n; i++) if (isLit(i, lit)) out.push(i);
    return out;
  }, [lit]);

  const under = (e: { clientX: number; clientY: number }) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box?.width) return { group: -1, dot: -1 };
    const [u, v] = [((e.clientX - box.left) / box.width) * w, ((e.clientY - box.top) / box.height) * h];
    return narrow ? hitTest(v, u) : hitTest(u, v);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    wake();
    const hit = under(e);
    setDot(hit.dot);
    setLit((c) => (hit.group < 0 ? null : c && "group" in c && c.group === hit.group ? c : { group: hit.group }));
  };
  // a mouse reads a group on hover and asks on click; a finger reads on the first tap and asks on the second
  const click = (e: MouseEvent) => {
    const hit = under(e);
    if (hit.group < 0) {
      setLit(null);
      setDot(-1);
      return;
    }
    const same = !!lit && "group" in lit && lit.group === hit.group;
    if (finger.current && !same) {
      wake();
      setLit({ group: hit.group });
      setDot(hit.dot);
    } else nav(groupHref(field.groups[hit.group]));
  };
  const choose = (next: Lit, href: string) => (e: MouseEvent) => {
    e.preventDefault();
    // a tap also focuses the link, which lights it before the click arrives: judge the tap by what was lit when it began
    const same = JSON.stringify(before.current) === JSON.stringify(next);
    if (finger.current && !same) {
      setLit(next);
      setDot(-1);
    } else nav(href);
  };
  const down = (e: PointerEvent) => {
    finger.current = e.pointerType === "touch";
    before.current = lit;
  };
  /** Light a group or a source from its name: no one dot is under the pointer then. */
  const point = (next: Lit) => {
    setLit(next);
    setDot(-1);
  };
  const clear = () => {
    setLit(null);
    setDot(-1);
  };

  const coarse = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
  const hot = lit && "group" in lit ? field.groups[lit.group] : null;
  const src = lit && "source" in lit ? field.sources[lit.source] : null;
  const read = hot ?? src;
  const pct = (x: number, y: number) => {
    const [u, v] = at(x, y);
    return { left: `${(100 * u) / w}%`, top: `${(100 * v) / h}%` };
  };

  return (
    <div className="sd" onPointerDownCapture={down} onPointerLeave={(e) => e.pointerType !== "touch" && clear()}>
      <div className="sd-top">
        <p className="sd-read" aria-live="polite">
          {read ? (
            <>
              <b>{hot ? hot.label : src!.token === "-" ? "source not stated" : `${src!.label} samples`}</b>
              <span>
                {fmt(read.studies)} {read.studies === 1 ? "study" : "studies"} · {compactCells(read.cells)} cells
              </span>
              {dot >= 0 && names ? (
                <em>
                  {names.gse[dot]}
                  {names.year[dot] ? ` · ${names.year[dot]}` : ""} · {names.title[dot]}
                </em>
              ) : (
                <em>Select to search these studies.</em>
              )}
            </>
          ) : (
            <>
              <b>One dot for each study</b>
              <span>
                {field.groups.filter((g) => g.kind === "organ").length} organs and {field.groups.filter((g) => g.kind === "model").length} kinds of lab-grown sample
              </span>
              <em>{coarse ? "Tap a group to read it. Tap it again to search its studies." : "Point at a group to read it. Select it to search its studies."}</em>
            </>
          )}
        </p>
        <ul className="sd-key" aria-label="Where the samples came from">
          {KEY.map((s) => (
            <li key={s.token} className={lit && !("source" in lit && lit.source === s.i) ? "off" : ""}>
              <a href={sourceHref(s)} onClick={choose({ source: s.i }, sourceHref(s))} onPointerEnter={(e) => e.pointerType !== "touch" && point({ source: s.i })} onFocus={() => point({ source: s.i })} onBlur={clear}>
                <i className={TONE[s.i]} />
                <span>{s.token === "-" ? "source not stated" : s.label}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div className="sd-fig" ref={frame} style={{ aspectRatio: `${w} / ${h}` }}>
        <svg ref={svg} className={`sd-svg${lit ? " lit" : ""}`} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${fmt(field.n)} studies as dots, grouped by the organ they sampled`} onPointerMove={move} onPointerLeave={(e) => e.pointerType !== "touch" && clear()} onClick={click}>
          <Dots flip={narrow} />
          {on && (
            <g className="sd-on">
              {on.map((i) => {
                const [cx, cy] = at(field.x[i], field.y[i]);
                return <circle key={i} cx={cx} cy={cy} r={field.r[i] / 10} className={TONE[field.src[i]]} />;
              })}
            </g>
          )}
          {dot >= 0 && <circle className="sd-dot" cx={at(field.x[dot], field.y[dot])[0]} cy={at(field.x[dot], field.y[dot])[1]} r={field.r[dot] / 10 + 3.5} />}
        </svg>
        <ul className="sd-names" aria-label="The groups of studies">
          {field.groups.map((g, k) => {
            const mine = !!lit && "group" in lit && lit.group === k;
            const show = named.has(k) || mine;
            return (
              <li key={k} className={`${show ? "" : "quiet"}${mine ? " hot" : lit ? " off" : ""}`} style={pct(...(narrow ? ([g.x + g.r, g.y] as const) : ([g.x, g.y + g.r] as const)))}>
                <a href={groupHref(g)} onClick={choose({ group: k }, groupHref(g))} onPointerEnter={(e) => e.pointerType !== "touch" && point({ group: k })} onFocus={() => point({ group: k })} onBlur={clear} aria-label={`${g.label}: ${fmt(g.studies)} studies`}>
                  <span>{g.label}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
