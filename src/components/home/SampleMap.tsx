import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import SNAP from "@/generated/home-snapshot.json";
import { donorHref, type DonorPick, type DonorTree, type HomeSnapshot } from "@/lib/home-snapshot";
import { compactCells, share, useNarrow } from "./Showcase";

// Every sample in the atlas, as nested tiles whose areas are samples (src/lib/home-snapshot.ts counts them at build): a block for
// each ancestry called from the reads, split by the sex called from them, and each of those split by the organ the record states.
// A sample counts under the ancestry and sex of most of its cells. Pointing at a tile lights it and reads it out; selecting it
// asks /search for cells of that ancestry, sex and organ. The names over the blocks and the key ask for an ancestry or a sex alone.

const donors = (SNAP as unknown as HomeSnapshot).donors as DonorTree;
const fmt = (n: number) => n.toLocaleString("en-US");
/** What is lit: an ancestry, a sex, an organ (a place in `organs`; -1 the small ones together), or any of them together. */
export type Lit = DonorPick;

/** Each ancestry's color, by its name in the address, so a color stays with its ancestry from one build to the next. */
const HUE: Record<string, string> = { HANCESTRO_0005: "--c0", HANCESTRO_0009: "--c2", HANCESTRO_0306: "--c4", HANCESTRO_0010: "--c5", HANCESTRO_0014: "--c6", HANCESTRO_0006: "--c1", "-": "--co" };
const hue = (a: number) => `var(${HUE[donors.ancs[a].tokens[0]] ?? "--c3"})`;
const ancName = (a: number) => (donors.ancs[a].tokens[0] === "-" ? "ancestry not called" : donors.ancs[a].label);
const sexName = (s: number) => (donors.sexes[s].label === "not called" ? "sex not called" : donors.sexes[s].label);
const organName = (o: number) => (o < 0 ? "other organs" : donors.organs[o].label);

/** The address that asks the search page for an ancestry, a sex and an organ, or any of them. */
export const sampleHref = (lit: Lit) => donorHref(donors, lit);

const matches = (t: DonorTree["tiles"][number], { a, s, o }: Lit) => (a === undefined || t[0] === a) && (s === undefined || t[1] === s) && (o === undefined || t[2] === o);

/** The samples drawn for a choice, and the cells a search for it finds (null for the small organs together, which no one search finds). */
export function sampleCount(lit: Lit): { samples: number; cells: number | null } {
  const samples = donors.tiles.reduce((n, t) => n + (matches(t, lit) ? t[3] : 0), 0);
  if (lit.o !== undefined) return { samples, cells: lit.o < 0 ? null : donors.tiles.reduce((n, t) => n + (matches(t, lit) ? t[4] : 0), 0) };
  let cells = 0;
  donors.cells.forEach((row, a) => row.forEach((n, s) => (cells += (lit.a === undefined || lit.a === a) && (lit.s === undefined || lit.s === s) ? n : 0)));
  return { samples, cells };
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/**
 * A squarified treemap: `values` (largest first) laid into `box` as rectangles whose areas are in proportion to them, each row
 * kept as near to squares as it can be. Returns one rectangle per value, in order.
 */
export function squarify(values: number[], box: Box): Box[] {
  const total = values.reduce((p, q) => p + q, 0);
  const out: Box[] = values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
  if (!(total > 0) || box.w <= 0 || box.h <= 0) return out;
  const scale = (box.w * box.h) / total;
  let { x, y, w, h } = box;
  let i = 0;
  // the worst aspect of a row of areas laid along a side
  const worst = (sum: number, lo: number, hi: number, side: number) => Math.max((side * side * hi) / (sum * sum), (sum * sum) / (side * side * lo));
  while (i < values.length) {
    const side = Math.min(w, h);
    let j = i;
    let sum = 0;
    let lo = Infinity;
    let hi = 0;
    for (; j < values.length; j++) {
      const v = Math.max(values[j] * scale, 1e-9);
      if (j > i && worst(sum + v, Math.min(lo, v), Math.max(hi, v), side) > worst(sum, lo, hi, side)) break;
      sum += v;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const thick = sum / side;
    let run = 0;
    for (let k = i; k < j; k++) {
      const len = (Math.max(values[k] * scale, 1e-9) / sum) * side;
      out[k] = w >= h ? { x, y: y + run, w: thick, h: len } : { x: x + run, y, w: len, h: thick };
      run += len;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    i = j;
  }
  return out;
}

export interface Tile extends Box {
  a: number;
  s: number;
  o: number;
  n: number;
}
export interface Block extends Box {
  a: number;
  n: number;
  /** room kept over the block's tiles for its name (0: none) */
  head: number;
  tiles: Tile[];
}
const inset = (b: Box, by: number): Box => ({ x: b.x + by / 2, y: b.y + by / 2, w: Math.max(0, b.w - by), h: Math.max(0, b.h - by) });

/** The whole figure for a frame `w` by `h`: a block per ancestry, a part of it per sex, a tile per organ. */
export function sampleMap(d: DonorTree, w: number, h: number): Block[] {
  const perAnc = d.ancs.map((_, a) => d.tiles.reduce((n, t) => n + (t[0] === a ? t[3] : 0), 0));
  const order = d.ancs.map((_, a) => a).sort((p, q) => perAnc[q] - perAnc[p] || p - q);
  return squarify(order.map((a) => perAnc[a]), { x: 0, y: 0, w, h }).map((raw, k) => {
    const a = order[k];
    const b = inset(raw, 8);
    const head = b.w >= 70 && b.h >= 56 ? 22 : 0;
    const inner = { x: b.x, y: b.y + head, w: b.w, h: Math.max(0, b.h - head) };
    const sexes = [0, 1, 2].map((s) => ({ s, n: d.tiles.reduce((n, t) => n + (t[0] === a && t[1] === s ? t[3] : 0), 0) })).filter((x) => x.n > 0).sort((p, q) => q.n - p.n);
    const tiles: Tile[] = [];
    squarify(sexes.map((x) => x.n), inner).forEach((sb, i) => {
      const mine = d.tiles.filter((t) => t[0] === a && t[1] === sexes[i].s).sort((p, q) => q[3] - p[3]);
      squarify(mine.map((t) => t[3]), inset(sb, 3)).forEach((r, j) => tiles.push({ ...inset(r, 1), a, s: sexes[i].s, o: mine[j][2], n: mine[j][3] }));
    });
    return { ...b, a, n: perAnc[a], head, tiles };
  });
}

export default function SampleMap() {
  const nav = useNavigate();
  const narrow = useNarrow();
  const [lit, setLit] = useState<Lit | null>(null);
  const [size, setSize] = useState<[number, number]>([1200, 500]);
  const box = useRef<HTMLDivElement | null>(null);
  const finger = useRef(false);
  const before = useRef<Lit | null>(null);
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
  const blocks = useMemo(() => sampleMap(donors, size[0], size[1]), [size]);

  // a mouse reads a tile on hover and asks on click; a finger reads on the first tap and asks on the second
  const same = (x: Lit | null, y: Lit) => !!x && x.a === y.a && x.s === y.s && x.o === y.o;
  // (a tap also focuses the tile, which lights it before the click arrives, so the tap is judged by what was lit when it began)
  const choose = (next: Lit) => (e: MouseEvent) => {
    e.preventDefault();
    if (finger.current && !same(before.current, next)) setLit(next);
    else nav(sampleHref(next));
  };
  const down = (e: PointerEvent) => {
    finger.current = e.pointerType === "touch";
    before.current = lit;
  };
  const point = (next: Lit) => ({
    onPointerEnter: (e: { pointerType: string }) => e.pointerType !== "touch" && setLit(next),
    onFocus: () => setLit(next),
    onBlur: () => setLit(null),
  });
  const count = lit ? sampleCount(lit) : null;
  const uncalled = donors.tiles.reduce((n, t) => n + (donors.ancs[t[0]].tokens[0] === "-" ? t[3] : 0), 0);
  const px = (b: Box): CSSProperties => ({ left: b.x, top: b.y, width: b.w, height: b.h });

  return (
    <div className="sm" onPointerDownCapture={down} onPointerLeave={(e) => e.pointerType !== "touch" && setLit(null)}>
      <div className="sd-top">
        <p className="sd-read" aria-live="polite">
          {lit && count ? (
            <>
              <b>{[lit.a !== undefined ? ancName(lit.a) : null, lit.s !== undefined ? sexName(lit.s) : null, lit.o !== undefined ? organName(lit.o) : null].filter(Boolean).join(" · ")}</b>
              <span>
                {fmt(count.samples)} {count.samples === 1 ? "sample" : "samples"}
                {count.cells !== null ? ` · ${compactCells(count.cells)} cells` : ""}
              </span>
              <em>{lit.o !== undefined && lit.o < 0 ? "Organs with few samples here. Select to search this ancestry and sex." : "Select to search these cells."}</em>
            </>
          ) : (
            <>
              <b>Samples by ancestry, sex and organ</b>
              <span>ancestry called for {share(donors.samples - uncalled, donors.samples)} of them</span>
              <em>
                The studies themselves state an ancestry for {share(donors.stated.ancestry, donors.samples)} of samples and a sex for {share(donors.stated.sex, donors.samples)}.
              </em>
            </>
          )}
        </p>
        <ul className="sd-key sm-key" aria-label="Sex, called from the reads">
          {donors.sexes.map((x, s) => (
            <li key={x.label} className={lit && lit.s !== undefined && lit.s !== s ? "off" : ""}>
              <a href={sampleHref({ s })} onClick={choose({ s })} {...point({ s })}>
                <i className={`x${s}`} />
                <span>{sexName(s)}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div className="sm-fig" ref={box} role="group" aria-label={`${fmt(donors.samples)} samples by called ancestry, called sex and organ`}>
        {blocks.map((b) => (
          <div key={b.a} className="sm-block" style={{ "--k": hue(b.a) } as CSSProperties}>
            {b.head > 0 && (
              <a className={`sm-name${lit && lit.a !== undefined && lit.a !== b.a ? " off" : ""}`} style={{ left: b.x + 2, top: b.y, width: b.w - 4, height: b.head }} href={sampleHref({ a: b.a })} onClick={choose({ a: b.a })} {...point({ a: b.a })}>
                <span>{ancName(b.a)}</span>
                <em>{fmt(b.n)}</em>
              </a>
            )}
            {b.tiles.map((t) => {
              const me = { a: t.a, s: t.s, o: t.o };
              const on = !lit || ((lit.a === undefined || lit.a === t.a) && (lit.s === undefined || lit.s === t.s) && (lit.o === undefined || lit.o === t.o));
              return (
                <a key={`${t.s}.${t.o}`} className={`sm-tile x${t.s}${on ? "" : " off"}`} style={px(t)} href={sampleHref(me)} onClick={choose(me)} {...point(me)} aria-label={`${ancName(t.a)}, ${sexName(t.s)}, ${organName(t.o)}: ${fmt(t.n)} samples`}>
                  {t.w >= 46 && t.h >= 17 && <span>{t.o === 0 ? (t.w >= 150 && t.h >= 34 ? `${sexName(t.s)}, organ not stated` : sexName(t.s)) : organName(t.o)}</span>}
                </a>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
