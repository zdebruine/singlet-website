import { useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import SNAP from "@/generated/home-snapshot.json";
import { NET_H as H, NET_PAD as PAD, NET_W as W, netRadius, type HomeSnapshot, type NetNode } from "@/lib/home-snapshot";
import { compactCells, useNarrow } from "./Showcase";

// The diseases and kinds of perturbation in the atlas, joined where two of them appear in the same study: the comparisons the data
// already holds. Counted and laid out at build (src/lib/home-snapshot.ts) from the atlas the search page loads. The find box lights
// the names that match, hovering reads a condition out with what it shares studies with, and a click asks /search for it.

const net = (SNAP as unknown as HomeSnapshot).net;
// The figure's units are the layout's (1600 by 1000); a narrow screen turns it on its side.
/** Conditions always named; the rest are named when pointed at or found. A narrow screen draws and names fewer. */
const NAMED = 22;
const NARROW_NODES = 36;
const NARROW_NAMED = 10;

const fmt = (n: number) => n.toLocaleString("en-US");

/** The address that asks the search page for one condition, by the name the API gives it. */
export function conditionHref(n: Pick<NetNode, "id" | "label" | "kind">): string {
  const p = new URLSearchParams({ f: "1" });
  if (n.kind === "perturbation") p.set("perturbation_type", n.id);
  else p.set("disease", n.id.replace(":", "_"));
  p.set("q", n.kind === "healthy" ? "cells from healthy donors" : n.kind === "perturbation" ? `cells perturbed by ${n.label}` : `cells from donors with ${n.label}`);
  return `/search?${p}`;
}

export default function ConditionNet() {
  const nav = useNavigate();
  const narrow = useNarrow();
  const [hot, setHot] = useState<number | null>(null);
  const [find, setFind] = useState("");
  const finger = useRef(false);

  const view = useMemo(() => {
    const maxCells = Math.max(1, ...net.nodes.map((n) => n.cells));
    const byCells = net.nodes.map((_, i) => i).sort((a, b) => net.nodes[b].cells - net.nodes[a].cells);
    const shown = new Set(narrow ? net.nodes.map((_, i) => i).sort((a, b) => net.nodes[b].studies - net.nodes[a].studies).slice(0, NARROW_NODES) : net.nodes.map((_, i) => i));
    const [w, h] = narrow ? [H, W] : [W, H];
    const nodes = net.nodes.map((n, i) => {
      const [u, v] = narrow ? [n.y, n.x] : [n.x, n.y];
      return { ...n, i, cx: PAD + u * (w - 2 * PAD), cy: PAD + v * (h - 2 * PAD), r: netRadius(n.cells, maxCells) * (narrow ? 1.25 : 1) };
    });
    const edges = net.edges.filter(([a, b]) => shown.has(a) && shown.has(b));
    const near = new Map<number, [number, number][]>();
    for (const [a, b, n] of edges) {
      near.set(a, [...(near.get(a) ?? []), [b, n]]);
      near.set(b, [...(near.get(b) ?? []), [a, n]]);
    }
    // name the largest conditions whose names fit: a name is left out when it would cover a circle or a name already placed
    const named = new Set<number>();
    const boxes: [number, number, number, number][] = [];
    const [charW, lineH, drop] = narrow ? [19, 44, 34] : [11.5, 26, 24];
    const hits = (a: [number, number, number, number], b: [number, number, number, number]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    for (const i of byCells.filter((k) => shown.has(k))) {
      if (named.size >= (narrow ? NARROW_NAMED : NAMED)) break;
      const n = nodes[i];
      const half = (n.label.length * charW) / 2;
      const box: [number, number, number, number] = [n.cx - half, n.cy + n.r + drop - lineH + 6, n.cx + half, n.cy + n.r + drop + 6];
      if (box[0] < 0 || box[2] > w) continue;
      if (boxes.some((b) => hits(box, b))) continue;
      if (nodes.some((m) => m.i !== i && shown.has(m.i) && hits(box, [m.cx - m.r, m.cy - m.r, m.cx + m.r, m.cy + m.r]))) continue;
      named.add(i);
      boxes.push(box);
    }
    return { w, h, nodes: nodes.filter((n) => shown.has(n.i)), all: nodes, edges, near, named };
  }, [narrow]);

  const needle = find.trim().toLowerCase();
  const found = useMemo(() => (needle ? new Set(view.nodes.filter((n) => n.label.toLowerCase().includes(needle)).map((n) => n.i)) : null), [needle, view]);
  const around = hot !== null ? new Set([hot, ...(view.near.get(hot) ?? []).map(([j]) => j)]) : null;
  const lit = around ?? found;
  const hotNode = hot !== null ? view.all[hot] : null;
  const top = hot !== null ? [...(view.near.get(hot) ?? [])].sort((a, b) => b[1] - a[1]) : [];

  const point = (e: PointerEvent) => (finger.current = e.pointerType === "touch");
  const hover = (i: number) => (e: PointerEvent) => e.pointerType !== "touch" && setHot(i);
  const choose = (i: number) => (e: MouseEvent) => {
    e.preventDefault();
    if (finger.current && hot !== i) setHot(i);
    else nav(conditionHref(view.all[i]));
  };

  return (
    <div className="cn" onPointerDownCapture={point}>
      <div className="cn-top">
        <input
          type="search"
          className="cn-find"
          value={find}
          placeholder="Find a disease or perturbation"
          aria-label="Find a disease or perturbation in the figure"
          onChange={(e) => {
            setFind(e.target.value);
            setHot(null);
          }}
          onKeyDown={(e) => {
            // Return opens the search for the only match, or the largest of several
            if (e.key !== "Enter" || !found?.size) return;
            const best = view.nodes.filter((n) => found.has(n.i)).sort((a, b) => b.cells - a.cells)[0];
            nav(conditionHref(best));
          }}
        />
        <p className="cn-read" aria-live="polite">
          {hotNode ? (
            <>
              <b>{hotNode.label}</b>
              <span>
                {compactCells(hotNode.cells)} cells · {fmt(hotNode.samples)} samples · {fmt(hotNode.studies)} studies
              </span>
              {top.length > 0 && (
                <span className="cn-with">
                  Shares studies with{" "}
                  {top
                    .slice(0, 3)
                    .map(([j, n]) => `${view.all[j].label} (${n})`)
                    .join(", ")}
                  {top.length > 3 ? ` and ${top.length - 3} more` : ""}
                </span>
              )}
            </>
          ) : found ? (
            <span>{found.size ? `${found.size} of ${view.nodes.length} match. Press Return to search the largest.` : "Nothing in the figure matches."}</span>
          ) : (
            <span>
              {view.nodes.length} conditions, {view.edges.length} pairs that share a study
            </span>
          )}
        </p>
      </div>
      <svg className="cn-svg" viewBox={`0 0 ${view.w} ${view.h}`} role="group" aria-label="Diseases and perturbations that appear in the same studies" onPointerLeave={() => setHot(null)}>
        <g className="cn-edges" aria-hidden="true">
          {view.edges.map(([a, b, n]) => {
            const on = hot !== null ? a === hot || b === hot : found ? found.has(a) && found.has(b) : null;
            const hub = view.all[a].kind === "healthy" || view.all[b].kind === "healthy";
            return <line key={`${a}-${b}`} x1={view.all[a].cx} y1={view.all[a].cy} x2={view.all[b].cx} y2={view.all[b].cy} strokeWidth={1 + 1.4 * Math.log2(n)} className={`${hub ? "hub" : ""}${on === null ? "" : on ? " on" : " off"}`} />;
          })}
        </g>
        {view.nodes.map((n) => {
          const state = lit ? (lit.has(n.i) ? " on" : " off") : "";
          const name = view.named.has(n.i) || n.i === hot || !!found?.has(n.i) || (around?.has(n.i) && around.size <= 9);
          return (
            <a key={n.i} href={conditionHref(n)} className={`cn-node ${n.kind}${state}${n.i === hot ? " hot" : ""}`} aria-label={`${n.label}: ${compactCells(n.cells)} cells in ${n.studies} studies`} onClick={choose(n.i)} onPointerEnter={hover(n.i)} onFocus={() => setHot(n.i)} onBlur={() => setHot(null)}>
              <circle cx={n.cx} cy={n.cy} r={n.r} />
              {name && (
                <text x={n.cx} y={n.cy + n.r + (narrow ? 34 : 24)} textAnchor="middle">
                  {n.label}
                </text>
              )}
            </a>
          );
        })}
      </svg>
      <ul className="cn-key" aria-hidden="true">
        <li className="healthy">healthy donors</li>
        <li className="disease">disease</li>
        <li className="perturbation">perturbation</li>
      </ul>
    </div>
  );
}
