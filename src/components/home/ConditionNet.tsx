import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { NET_H as H, NET_PAD as PAD, NET_W as W, netRadius } from "@/lib/home-snapshot";
import { useNarrow } from "./Showcase";
import { allKept, Checks, COND, count, DIMS, keepAll, linkParams, N, N_STUDIES, snap, STUDY, type DimKey, type Kept } from "./table";

// The diseases and kinds of perturbation in the atlas, joined where two of them appear in the same study, as a way to choose
// cells. Each circle stays where the build put it (src/lib/home-snapshot.ts): pointing at one or choosing it changes only what
// is lit. Choosing circles builds a selection, the lists beside the figure narrow it by sex, ancestry and sample source, the
// studies that hold such samples are counted from the table of samples (./table.tsx), and one link hands the selection to /search.

const net = snap.net;
const KEYS: DimKey[] = ["sex", "anc", "src"];
const NAMED = 20;
const NARROW_NAMED = 9;
const fmt = (n: number) => n.toLocaleString("en-US");
const IS_PERT = net.nodes.map((n) => n.kind === "perturbation");

/** The address that asks the search page for the chosen conditions under the controls. */
export function selectionHref(picked: Iterable<number>, kept: Kept): string {
  const p = linkParams(kept, KEYS);
  const ids = [...picked].sort((a, b) => a - b);
  const d = ids.filter((i) => !IS_PERT[i]).map((i) => net.nodes[i].id.replace(":", "_"));
  const t = ids.filter((i) => IS_PERT[i]).map((i) => net.nodes[i].id);
  if (d.length) p.set("disease", d.join("*"));
  if (t.length) p.set("perturbation_type", t.join("*"));
  return `/search?${p}`;
}

export default function ConditionNet({ onCount }: { onCount: (n: number | null) => void }) {
  const narrow = useNarrow();
  const [kept, setKept] = useState<Kept>(keepAll);
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const [hot, setHot] = useState<number | null>(null);
  const [find, setFind] = useState("");

  // where everything is drawn: fixed for a screen shape, whatever is chosen
  const view = useMemo(() => {
    const maxCells = Math.max(1, ...net.nodes.map((n) => n.cells));
    const [w, h] = narrow ? [H, W] : [W, H];
    const nodes = net.nodes.map((n, i) => {
      const [u, v] = narrow ? [n.y, n.x] : [n.x, n.y];
      return { ...n, i, cx: PAD + u * (w - 2 * PAD), cy: PAD + v * (h - 2 * PAD), r: netRadius(n.cells, maxCells) * (narrow ? 1.25 : 1) };
    });
    const near = new Map<number, number[]>();
    for (const [a, b] of net.edges) {
      near.set(a, [...(near.get(a) ?? []), b]);
      near.set(b, [...(near.get(b) ?? []), a]);
    }
    // name the largest conditions whose names fit: a name is left out when it would cover a circle or a name already placed
    const named = new Set<number>();
    const boxes: number[][] = [];
    const [charW, lineH, drop] = narrow ? [19, 44, 34] : [11.5, 26, 24];
    const hits = (a: number[], b: number[]) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    for (const n of [...nodes].sort((a, b) => b.cells - a.cells)) {
      if (named.size >= (narrow ? NARROW_NAMED : NAMED)) break;
      const half = (n.label.length * charW) / 2;
      const box = [n.cx - half, n.cy + n.r + drop - lineH + 6, n.cx + half, n.cy + n.r + drop + 6];
      if (box[0] < 0 || box[2] > w || boxes.some((b) => hits(box, b))) continue;
      if (nodes.some((m) => m.i !== n.i && hits(box, [m.cx - m.r, m.cy - m.r, m.cx + m.r, m.cy + m.r]))) continue;
      named.add(n.i);
      boxes.push(box);
    }
    return { w, h, nodes, near, named };
  }, [narrow]);

  // the studies each condition has under the lists, and the studies of the whole selection
  const tally = useMemo(() => {
    const base = count(kept, KEYS);
    const seen = new Uint8Array(N_STUDIES * net.nodes.length);
    const per = new Array<number>(net.nodes.length).fill(0);
    for (let i = 0; i < N; i++)
      if (base.inSel[i])
        for (const k of COND[i]) {
          const at = STUDY[i] * net.nodes.length + k;
          if (!seen[at]) {
            seen[at] = 1;
            per[k]++;
          }
        }
    const dis = [...picked].filter((k) => !IS_PERT[k]);
    const pert = [...picked].filter((k) => IS_PERT[k]);
    const has = (i: number, ks: number[]) => !ks.length || ks.some((k) => COND[i].includes(k));
    const studies = new Uint8Array(N_STUDIES);
    let n = 0;
    let samples = 0;
    for (let i = 0; i < N; i++)
      if (base.inSel[i] && has(i, dis) && has(i, pert)) {
        samples++;
        if (!studies[STUDY[i]]) {
          studies[STUDY[i]] = 1;
          n++;
        }
      }
    return { per, n, samples, lists: base.per };
  }, [kept, picked]);
  const whole = allKept(kept, KEYS) && !picked.size;
  useEffect(() => onCount(whole ? null : tally.n), [whole, tally.n, onCount]);

  const needle = find.trim().toLowerCase();
  const found = useMemo(() => (needle ? new Set(view.nodes.filter((n) => n.label.toLowerCase().includes(needle)).map((n) => n.i)) : null), [needle, view]);
  const around = hot !== null ? new Set([hot, ...(view.near.get(hot) ?? [])]) : null;
  const lit = around ?? found ?? (picked.size ? picked : null);
  const toggle = (i: number) =>
    setPicked((c) => {
      const next = new Set(c);
      if (!next.delete(i)) next.add(i);
      return next;
    });
  const set = (k: DimKey) => (next: boolean[]) => setKept((c) => ({ ...c, [k]: next }));
  const chosen = [...picked].sort((a, b) => tally.per[b] - tally.per[a]);

  return (
    <div className="cn">
      <div className="cn-fig">
        <p className="cn-read" aria-live="polite">
          {hot !== null ? (
            <>
              <b>{view.nodes[hot].label}</b>
              {fmt(tally.per[hot])} {tally.per[hot] === 1 ? "study" : "studies"} under the lists · {picked.has(hot) ? "select to remove" : "select to add"}
            </>
          ) : found ? (
            found.size ? `${found.size} of ${view.nodes.length} match. Press Return to add the largest.` : "Nothing in the figure matches."
          ) : (
            "Select circles to build a selection. A line joins two conditions that share a study."
          )}
        </p>
        <svg className="cn-svg" viewBox={`0 0 ${view.w} ${view.h}`} role="group" aria-label="Diseases and perturbations that appear in the same studies" onPointerLeave={() => setHot(null)}>
          <g className="cn-edges" aria-hidden="true">
            {net.edges.map(([a, b, n]) => {
              const on = hot !== null ? a === hot || b === hot : lit ? lit.has(a) && lit.has(b) : null;
              const hub = net.nodes[a].kind === "healthy" || net.nodes[b].kind === "healthy";
              return <line key={`${a}-${b}`} x1={view.nodes[a].cx} y1={view.nodes[a].cy} x2={view.nodes[b].cx} y2={view.nodes[b].cy} strokeWidth={1 + 1.4 * Math.log2(n)} className={`${hub ? "hub" : ""}${on === null ? "" : on ? " on" : " off"}`} />;
            })}
          </g>
          {view.nodes.map((n) => {
            const state = !tally.per[n.i] ? " none" : lit ? (lit.has(n.i) ? " on" : " off") : "";
            const name = view.named.has(n.i) || n.i === hot || picked.has(n.i) || !!found?.has(n.i) || (around?.has(n.i) && around.size <= 9);
            return (
              <g
                key={n.i}
                role="checkbox"
                tabIndex={0}
                aria-checked={picked.has(n.i)}
                aria-label={`${n.label}: ${fmt(tally.per[n.i])} studies`}
                className={`cn-node ${n.kind}${state}${n.i === hot ? " hot" : ""}${picked.has(n.i) ? " picked" : ""}`}
                onClick={() => toggle(n.i)}
                onKeyDown={(e) => {
                  if (e.key !== " " && e.key !== "Enter") return;
                  e.preventDefault();
                  toggle(n.i);
                }}
                onPointerEnter={(e) => e.pointerType !== "touch" && setHot(n.i)}
                onFocus={() => setHot(n.i)}
                onBlur={() => setHot(null)}
              >
                <circle cx={n.cx} cy={n.cy} r={n.r} />
                {name && (
                  <text x={n.cx} y={n.cy + n.r + (narrow ? 34 : 24)} textAnchor="middle">
                    {n.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <ul className="cn-key" aria-hidden="true">
          <li className="healthy">healthy donors</li>
          <li className="disease">disease</li>
          <li className="perturbation">perturbation</li>
          <li className="picked">in your selection</li>
        </ul>
      </div>
      <div className="cn-side">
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
            if (e.key !== "Enter" || !found?.size) return;
            const best = view.nodes.filter((n) => found.has(n.i) && !picked.has(n.i)).sort((a, b) => b.cells - a.cells)[0];
            if (best) toggle(best.i);
            setFind("");
          }}
        />
        <div className="cn-sel">
          <p className="sf-t">Your selection</p>
          {chosen.length ? (
            <ul>
              {chosen.map((i) => (
                <li key={i}>
                  <span>{net.nodes[i].label}</span>
                  <button type="button" className="lnk" aria-label={`Remove ${net.nodes[i].label}`} onClick={() => toggle(i)}>
                    remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cn-empty">Every condition. Select circles to choose some.</p>
          )}
          <p className="hm-act">
            {tally.n > 0 ? (
              <Link to={selectionHref(picked, kept)} className="hm-do">
                Search these cells
              </Link>
            ) : (
              <span className="hm-do off">No study has all of these</span>
            )}
            {!whole && (
              <button
                type="button"
                className="lnk"
                onClick={() => {
                  setPicked(new Set());
                  setKept(keepAll());
                }}
              >
                Clear
              </button>
            )}
          </p>
          {!whole && (
            <p className="cn-n">
              {fmt(tally.samples)} samples in {fmt(tally.n)} {tally.n === 1 ? "study" : "studies"}
            </p>
          )}
        </div>
        <div className="cn-lists">
          {KEYS.map((k) => (
            <Checks key={k} dim={DIMS[k]} kept={kept[k]} counts={tally.lists[k]} unit="samples" onChange={set(k)} />
          ))}
        </div>
      </div>
    </div>
  );
}
