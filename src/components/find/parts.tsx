/**
 * The pieces of the search page (src/pages/Find.tsx). Every value is a checkbox row: checked rows have a green bar (their cells in
 * the current selection), unchecked rows a gray one (the cells they would add back). Checked rows sit above unchecked ones, each
 * group by cells; rows glide to their new place when a click moves them, and bars and numbers run to their new values.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Cube, Recount, Value } from "@/lib/cube";

export const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

/** useLayoutEffect in the browser, nothing when prerendering. */
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** A number that runs to its new value instead of jumping. */
export function useTween(value: number, ms = 320): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  const raf = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    const b = value;
    if (a === b) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      from.current = b;
      setShown(b);
      return;
    }
    cancelAnimationFrame(raf.current);
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - (1 - k) ** 3;
      const v = a + (b - a) * e;
      from.current = v;
      setShown(v);
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [value, ms]);
  return shown;
}

export function Num({ value, className }: { value: number; className?: string }) {
  const v = useTween(value);
  return <span className={className}>{fmt(v)}</span>;
}

/** The quiet link to the docs page about a field. */
export function Q({ to, title }: { to: string; title?: string }) {
  return (
    <Link to={to} className="q" title={title ?? "How this is made"} aria-label={title ?? "How this is made"}>
      ?
    </Link>
  );
}

// ── the prompt ───────────────────────────────────────────────────────────────

/** One field: it grows from one line to four, then scrolls. Enter asks; Shift+Enter starts a new line. */
export function Prompt({ value, onChange, onSubmit, big, busy }: { value: string; onChange: (v: string) => void; onSubmit: () => void; big?: boolean; busy?: boolean }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  useIsoLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 28;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, line * 4)}px`;
    el.style.overflowY = el.scrollHeight > line * 4 + 1 ? "auto" : "hidden";
  }, [value]);
  return (
    <div>
      <form
        className={`field${value.includes("\n") || (ta.current?.scrollHeight ?? 0) > 40 ? " multi" : ""}`}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <div className="ta">
          <textarea
            ref={ta}
            rows={1}
            value={value}
            aria-label="Describe the cells you need"
            placeholder="Describe the cells you need"
            className="fx-scroll"
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSubmit();
              }
            }}
            style={big ? { fontSize: 22, lineHeight: "30px" } : undefined}
          />
        </div>
        <button type="submit" className="send" aria-label="Search" disabled={busy} style={{ border: 0, cursor: "pointer", opacity: busy ? 0.5 : 1 }}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </form>
      {busy && <div className="below">Reading your question…</div>}
    </div>
  );
}

// ── panels ───────────────────────────────────────────────────────────────────

/** Rows glide from where they were to where they are when the order changes (FLIP), keyed by `data-k`. */
function useGlide(dep: unknown) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<Map<string, number>>(new Map());
  useIsoLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const now = new Map<string, number>();
    const rows = el.querySelectorAll<HTMLElement>("[data-k]");
    rows.forEach((r) => now.set(r.dataset.k!, r.offsetTop));
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!reduce)
      rows.forEach((r) => {
        const was = last.current.get(r.dataset.k!);
        const dy = was === undefined ? 0 : was - now.get(r.dataset.k!)!;
        if (!dy) return;
        r.style.transition = "none";
        r.style.transform = `translateY(${dy}px)`;
        requestAnimationFrame(() => {
          r.style.transition = "transform .32s cubic-bezier(.2,.7,.2,1)";
          r.style.transform = "";
        });
      });
    last.current = now;
  }, [dep]);
  return box;
}

/** Checked values first, then unchecked, each by cells. */
export const checkedFirst = <T extends { out: boolean; cells: number }>(a: T, b: T) => Number(a.out) - Number(b.out) || b.cells - a.cells;

export function Check({ state }: { state: "on" | "off" | "some" }) {
  return (
    <span className={`cb ${state}`} aria-hidden="true">
      {state === "on" && (
        <svg width="10" height="10" viewBox="0 0 10 10">
          <path d="M2 5.2l2 2 4-4.4" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {state === "some" && <i />}
    </span>
  );
}

export function Row({ label, cells, total, state, onToggle, onOnly, depth = 0, caret, open, onOpen, title }: { label: string; cells: number; total: number; state: "on" | "off" | "some"; onToggle: () => void; onOnly?: () => void; depth?: number; caret?: boolean; open?: boolean; onOpen?: () => void; title?: string }) {
  const w = total > 0 ? Math.max(cells > 0 ? 0.6 : 0, Math.min(100, (100 * cells) / total)) : 0;
  return (
    <div
      className={`r ${state}`}
      role="checkbox"
      tabIndex={0}
      aria-checked={state === "on" ? true : state === "off" ? false : "mixed"}
      title={title}
      style={{ ["--w" as string]: `${w}%`, ["--d" as string]: depth }}
      onClick={onToggle}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggle();
        }
        if (caret && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
          e.preventDefault();
          if ((e.key === "ArrowRight") !== !!open) onOpen?.();
        }
      }}
    >
      {depth > 0 || caret !== undefined ? (
        <span
          className={`car${caret ? "" : " leaf"}`}
          role={caret ? "button" : undefined}
          aria-label={caret ? (open ? "Hide the types under it" : "Show the types under it") : undefined}
          onClick={(e) => {
            if (!caret) return;
            e.stopPropagation();
            onOpen?.();
          }}
        >
          {caret ? (open ? "▾" : "▸") : ""}
        </span>
      ) : null}
      <Check state={state} />
      <span className="l">{label}</span>
      {onOnly && (
        <a
          className="o"
          role="button"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            onOnly();
          }}
        >
          only
        </a>
      )}
      <Num className="v" value={cells} />
    </div>
  );
}

function PanelHead({ title, source, doc }: { title: string; source: string; doc: string }) {
  return (
    <h3>
      <span>
        {title}
        <Q to={doc} />
      </span>
      <i>{source}</i>
    </h3>
  );
}

/** A field's values as checkbox rows: the first `show`, the rest on request (with a box to find one when there are many). */
export function Panel({ title, source, doc, values, total, onToggle, onOnly, show = 5, children }: { title: string; source: string; doc: string; values: Value[]; total: number; onToggle: (k: number) => void; onOnly: (k: number) => void; show?: number; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const rows = useMemo(() => [...values].sort(checkedFirst), [values]);
  const order = rows.map((v) => v.key).join(",");
  const box = useGlide(order);
  const f = find.trim().toLowerCase();
  const list = open ? (f ? rows.filter((v) => v.label.toLowerCase().includes(f)) : rows) : rows.slice(0, show);
  const rest = rows.length - show;
  return (
    <div className="p">
      <PanelHead title={title} source={source} doc={doc} />
      {children}
      {open && rows.length > 12 && <input className="pf" placeholder={`Find a ${title.toLowerCase()}`} value={find} onChange={(e) => setFind(e.target.value)} aria-label={`Find a ${title.toLowerCase()}`} />}
      <div className="bars" ref={box}>
        {list.map((v) => (
          <div key={v.key} data-k={v.key}>
            <Row label={v.label} cells={v.cells} total={total} state={v.out ? "off" : "on"} onToggle={() => onToggle(v.key)} onOnly={rows.length > 1 ? () => onOnly(v.key) : undefined} />
          </div>
        ))}
        {!rows.length && <p className="none">No cells</p>}
      </div>
      {rest > 0 && (
        <button type="button" className="more" onClick={() => (setOpen(!open), setFind(""))}>
          {open ? "fewer −" : `${rest} more +`}
        </button>
      )}
    </div>
  );
}

/**
 * Cell types as a tree: a call, and the calls under it when it is opened (only a call with calls under it has a caret). Checking a
 * call checks everything under it; a call with some of its types checked shows a dash. Counts are the checked cells under a call,
 * or, when none is checked, the cells it would add back.
 */
export function TreePanel({ cube, rc, total, onSet, onOnly, show = 10, opened, setOpened }: { cube: Cube; rc: Recount; total: number; onSet: (keys: number[], keep: boolean) => void; onOnly: (k: number) => void; show?: number; opened: Set<number>; setOpened: (f: (s: Set<number>) => Set<number>) => void }) {
  const [more, setMore] = useState(false);
  const out = useMemo(() => new Set((rc.fields.cell_type ?? []).filter((v) => v.out).map((v) => v.key)), [rc]);
  const info = useMemo(() => {
    const n = cube.w.cell_types.length;
    const inC = new Float64Array(n);
    const allC = new Float64Array(n);
    const nOn = new Int32Array(n);
    const nAll = new Int32Array(n);
    const post: number[] = [];
    const walk = (k: number) => {
      for (const c of cube.ctKids.get(k) ?? []) walk(c);
      if (k >= 0) post.push(k);
    };
    walk(-1);
    for (const k of post) {
      allC[k] += rc.ctOwn[k];
      nAll[k] += 1;
      if (!out.has(k)) {
        inC[k] += rc.ctOwn[k];
        nOn[k] += 1;
      }
      const p = cube.ctParent[k];
      if (p >= 0) {
        allC[p] += allC[k];
        inC[p] += inC[k];
        nOn[p] += nOn[k];
        nAll[p] += nAll[k];
      }
    }
    return { inC, allC, nOn, nAll };
  }, [cube, rc, out]);
  const state = (k: number): "on" | "off" | "some" => (info.nOn[k] === 0 ? "off" : info.nOn[k] === info.nAll[k] ? "on" : "some");
  const shown = (k: number) => (state(k) === "off" ? info.allC[k] : info.inC[k]);
  const kidsOf = (k: number) =>
    (cube.ctKids.get(k) ?? [])
      .filter((c) => info.allC[c] > 0 || state(c) !== "off")
      .map((c) => ({ key: c, out: state(c) === "off", cells: shown(c) }))
      .sort(checkedFirst)
      .map((x) => x.key);
  const lines: { k: number; depth: number }[] = [];
  const roots = kidsOf(-1);
  const emit = (k: number, depth: number) => {
    lines.push({ k, depth });
    if (opened.has(k)) for (const c of kidsOf(k)) emit(c, depth + 1);
  };
  for (const r of more ? roots : roots.slice(0, show)) emit(r, 0);
  const order = lines.map((l) => l.k).join(",");
  const box = useGlide(order);
  return (
    <div className="p">
      <PanelHead title="Cell type" source="from expression" doc="/docs/labels#cell-type" />
      <div className="bars tree" ref={box}>
        {lines.map(({ k, depth }) => {
          const kids = kidsOf(k).length > 0;
          const st = state(k);
          return (
            <div key={k} data-k={k}>
              <Row
                label={cube.w.cell_types[k].label}
                cells={shown(k)}
                total={total}
                state={st}
                depth={depth}
                caret={kids}
                open={opened.has(k)}
                onOpen={() =>
                  setOpened((s) => {
                    const n = new Set(s);
                    if (n.has(k)) n.delete(k);
                    else n.add(k);
                    return n;
                  })
                }
                onToggle={() => onSet(cube.subtree(k), st !== "on")}
                onOnly={() => onOnly(k)}
                title={kids ? undefined : "No cell types under this one"}
              />
            </div>
          );
        })}
      </div>
      {roots.length > show && (
        <button type="button" className="more" onClick={() => setMore(!more)}>
          {more ? "fewer −" : `${roots.length - show} more +`}
        </button>
      )}
    </div>
  );
}

// ── histograms with a range ─────────────────────────────────────────────────

/**
 * A histogram and a two-handle range over its bins. Bars inside the range are green, outside gray. `edges[i]` is the low edge of
 * bin i (and edges[n] the top); the range is given and reported in value units.
 */
export function RangeHist({ edges, cells, range, onRange, unit, fmtEdge, loading, height = 44 }: { edges: number[]; cells: number[]; range: [number, number] | null; onRange: (r: [number, number] | null) => void; unit?: string; fmtEdge?: (v: number) => string; loading?: boolean; height?: number }) {
  const n = cells.length;
  const binOf = (v: number) => {
    let i = 0;
    while (i < n - 1 && edges[i + 1] <= v) i++;
    return i;
  };
  const a = range ? binOf(range[0]) : 0;
  const b = range ? binOf(range[1]) : n - 1;
  const max = Math.max(1, ...cells);
  const f = fmtEdge ?? ((v: number) => fmt(v));
  const set = (lo: number, hi: number) => {
    if (lo <= 0 && hi >= n - 1) onRange(null);
    else onRange([edges[lo], Math.max(edges[lo], edges[hi + 1] - (Number.isInteger(edges[hi + 1]) ? 1 : 0))]);
  };
  if (loading)
    return (
      <div>
        <div className="hist shim" style={{ height }} />
        <div className="axis">
          <span>…</span>
        </div>
      </div>
    );
  if (!n) return null;
  const pa = (100 * a) / n;
  const pb = (100 * (b + 1)) / n;
  return (
    <div>
      <div className="hist" style={{ height }}>
        {cells.map((c, i) => (
          <i key={i} className={c <= 0 ? "z" : i < a || i > b ? "out" : ""} style={{ height: `${c > 0 ? Math.max(2, (100 * c) / max) : 0}%` }} title={`${f(edges[i])}–${f(edges[i + 1])}${unit ? ` ${unit}` : ""}: ${fmt(c)} cells`} />
        ))}
      </div>
      <div className="dual">
        <div className="trk">
          <i style={{ left: `${pa}%`, right: `${100 - pb}%` }} />
        </div>
        <input type="range" min={0} max={n - 1} value={a} aria-label="From" onChange={(e) => set(Math.min(Number(e.target.value), b), b)} />
        <input type="range" min={0} max={n - 1} value={b} aria-label="To" onChange={(e) => set(a, Math.max(Number(e.target.value), a))} />
      </div>
      <div className="axis">
        <span>{f(edges[a])}</span>
        <span>
          {f(edges[b + 1] - (Number.isInteger(edges[b + 1]) && b + 1 < n ? 1 : 0))}
          {unit ? ` ${unit}` : ""}
        </span>
      </div>
    </div>
  );
}

// ── logos ────────────────────────────────────────────────────────────────────

export function Logo({ name, size = 16 }: { name: "claude" | "openai" | "googlegemini" | "cursor" | "python" | "r" | "github"; size?: number }) {
  return <img src={`/logos/brand/${name}.svg`} alt="" width={size} height={size} style={{ display: "block", flex: "none" }} />;
}

export function Mark() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      {[0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={1 + c * 6.5} y={1 + r * 6.5} width="5" height="5" rx="1" fill={r === 1 && c === 0 ? "#0e6b5b" : "#c9cdcf"} />))}
    </svg>
  );
}

export function Copy({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <a
      className="cp"
      role="button"
      title="Copy"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setOk(true);
          setTimeout(() => setOk(false), 1200);
        });
      }}
    >
      {ok ? "copied" : (
        <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M11 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      )}
    </a>
  );
}
