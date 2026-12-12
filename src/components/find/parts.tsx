/**
 * The pieces of the search page (src/pages/Find.tsx), drawn after docs/website-beta-proposal/mockups-v7 in singlet-agents.
 * Light green = in your selection, light gray = left out; a bar's darker part is the value's share of the answer, and it slides
 * when that share changes. Rows keep their place while the visitor clicks, so the eye can follow a value.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Value } from "@/lib/cube";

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
export function Prompt({ value, onChange, onSubmit, ai, onAi, big, busy }: { value: string; onChange: (v: string) => void; onSubmit: () => void; ai: boolean; onAi: (v: boolean) => void; big?: boolean; busy?: boolean }) {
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
      <div className="below">
        <span>{busy ? "Reading your question…" : ""}</span>
        <button type="button" className={`aitog${ai ? " on" : ""}`} onClick={() => onAi(!ai)} aria-pressed={ai} title={ai ? "A model reads what the vocabulary cannot place" : "Words are matched to the vocabulary only (no model)"} style={{ background: "none", border: 0 }}>
          <span className="sw" aria-hidden="true" />
          AI search {ai ? "on" : "off"}
        </button>
      </div>
    </div>
  );
}

// ── panels ───────────────────────────────────────────────────────────────────

/** The order rows were first shown in, kept while the visitor clicks (new values go at the end). */
function useStableOrder(values: Value[]): Value[] {
  const order = useRef<Map<number, number>>(new Map());
  return useMemo(() => {
    const m = order.current;
    for (const v of values) if (!m.has(v.key)) m.set(v.key, m.size);
    return [...values].sort((a, b) => m.get(a.key)! - m.get(b.key)!);
  }, [values]);
}

export function Row({ v, total, onToggle, onOnly, indent }: { v: Value; total: number; onToggle: () => void; onOnly?: () => void; indent?: number }) {
  const w = total > 0 ? Math.max(v.cells > 0 ? 0.6 : 0, Math.min(100, (100 * v.cells) / total)) : 0;
  return (
    <div
      className={`r${v.out ? " off" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={!v.out}
      title={v.out ? "Left out: click to put it back" : "In your selection: click to leave it out"}
      style={{ ["--w" as string]: `${w}%`, paddingLeft: indent ? 6 + indent * 12 : undefined }}
      onClick={onToggle}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggle();
        }
      }}
    >
      <span className="l">
        {indent ? <span className="ind">›</span> : null}
        {v.label}
      </span>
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
      <Num className="v" value={v.cells} />
    </div>
  );
}

export function Panel({ title, source, doc, values, total, onToggle, onOnly, show = 8, tree, children }: { title: string; source: string; doc: string; values: Value[]; total: number; onToggle: (k: number) => void; onOnly: (k: number) => void; show?: number; tree?: boolean; children?: ReactNode }) {
  const rows = useStableOrder(values);
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  const head = rows.slice(0, show);
  const rest = rows.slice(show);
  return (
    <div className="p">
      <h3>
        <span>
          {title}
          <Q to={doc} />
        </span>
        <i>{source}</i>
      </h3>
      {children}
      <div className="bars">
        {head.map((v) => (
          <Row key={v.key} v={v} total={total} indent={tree ? v.depth : 0} onToggle={() => onToggle(v.key)} onOnly={rows.length > 1 ? () => onOnly(v.key) : undefined} />
        ))}
      </div>
      {rest.length > 0 && (
        <>
          {open && (
            <div className="bars" style={{ marginTop: 2 }}>
              {rest.map((v) => (
                <Row key={v.key} v={v} total={total} indent={tree ? v.depth : 0} onToggle={() => onToggle(v.key)} onOnly={() => onOnly(v.key)} />
              ))}
            </div>
          )}
          <button type="button" className="more" style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }} onClick={() => setOpen(!open)}>
            {open ? "fewer −" : `${rest.length} more +`}
          </button>
        </>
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
