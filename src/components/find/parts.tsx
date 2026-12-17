/** The small pieces of the search page (src/pages/Find.tsx): numbers, the question box, checkboxes, range charts and marks. */
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { ABSENCE } from "@/lib/cube";

export const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

/** A count in at most four characters: 999, 1.2k, 12k, 123k, 1.2M, 12M, 131M, 1.2B. */
export function fmtK(n: number): string {
  const v = Math.round(n);
  if (v < 999.5) return String(v);
  const units = ["k", "M", "B"];
  let x = v / 1000;
  let u = 0;
  while (u < units.length - 1 && x >= 999.5) {
    x /= 1000;
    u++;
  }
  return `${x < 9.95 ? x.toFixed(1).replace(/\.0$/, "") : Math.round(x)}${units[u]}`;
}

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
    // a hidden tab draws no frames, so a number would stop halfway
    if (typeof window !== "undefined" && (document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)) {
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
    // a window behind another draws few frames or none: the number is right after its time either way
    const end = setTimeout(() => {
      cancelAnimationFrame(raf.current);
      from.current = b;
      setShown(b);
    }, ms + 80);
    return () => {
      cancelAnimationFrame(raf.current);
      clearTimeout(end);
    };
  }, [value, ms]);
  return shown;
}

export function Num({ value, className, short }: { value: number; className?: string; short?: boolean }) {
  const v = useTween(value);
  return (
    <span className={className} title={short ? `${fmt(value)} cells` : undefined}>
      {short ? fmtK(v) : fmt(v)}
    </span>
  );
}

/** The quiet link to the docs page about a field. */
export function Q({ to, title }: { to: string; title?: string }) {
  return (
    <Link to={to} className="q" title={title ?? "How this is made"} aria-label={title ?? "How this is made"} onClick={(e) => e.stopPropagation()}>
      ?
    </Link>
  );
}

// ── the prompt ───────────────────────────────────────────────────────────────

/**
 * The singlet.bio mark: a 4 by 4 grid with one green cell. Searching, the green cell walks the grid, looking.
 */
const WALK = [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12];
export function SearchMark({ size = 16, busy, light }: { size?: number; busy?: boolean; light?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className={`smark${busy ? " busy" : ""}${light ? " light" : ""}`}>
      {Array.from({ length: 16 }, (_, i) => (
        <rect key={i} x={(i % 4) * 27} y={Math.floor(i / 4) * 27} width="19" height="19" rx="3" className={i === 6 ? "g" : undefined} style={busy ? { animationDelay: `${(WALK.indexOf(i) * 1.6) / 16 - 1.6}s` } : undefined} />
      ))}
    </svg>
  );
}

/** One box, as in a chat: one line tall, it grows to six as the question does, then scrolls. Enter asks; Shift+Enter starts a new line. */
export function Prompt({ value, onChange, onSubmit, busy, placeholder = "Describe the cells you need" }: { value: string; onChange: (v: string) => void; onSubmit: () => void; busy?: boolean; placeholder?: string }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  useIsoLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    el.style.height = "auto";
    el.style.height = `${Math.max(line, Math.min(el.scrollHeight, line * 6))}px`;
    el.style.overflowY = el.scrollHeight > line * 6 + 1 ? "auto" : "hidden";
  }, [value]);
  const ready = !!value.trim() && !busy;
  return (
    <form
      className={`field${value.includes("\n") || (ta.current?.scrollHeight ?? 0) > 40 ? " multi" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSubmit();
      }}
    >
      <div className="ta">
        <textarea
          ref={ta}
          rows={1}
          value={value}
          aria-label={placeholder}
          placeholder={placeholder}
          className="fx-scroll"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (!busy) onSubmit();
            }
          }}
        />
      </div>
      <button type="submit" className={`send${ready ? " ready" : ""}${busy ? " busy" : ""}`} aria-label={busy ? "Searching" : "Search"} disabled={busy || !value.trim()}>
        {busy ? (
          <SearchMark size={16} busy light />
        ) : (
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>
    </form>
  );
}

// ── checkboxes ───────────────────────────────────────────────────────────────

export function Check({ state }: { state: "on" | "off" | "some" }) {
  return (
    <span className={`cb ${state}`} aria-hidden="true">
      {state === "on" && (
        <svg width="10" height="10" viewBox="0 0 10 10">
          <path d="M2 5.2l2 2 4-4.4" stroke="var(--tick)" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {state === "some" && <i />}
    </span>
  );
}

/** A share of cells in words: "16%", "under 1%", "over 99%". */
export function pctText(share: number): string {
  const v = 100 * share;
  if (v < 0.5) return v > 0 ? "under 1%" : "0%";
  if (v >= 99.5 && share < 1) return "over 99%";
  return `${Math.round(v)}%`;
}

/** The coverage of a field in a few words: "recorded for 16% of cells". Nothing when every cell has a value. */
export function coverText(field: string | undefined, noneCells: number | undefined, atlasCells: number | undefined): string | undefined {
  const a = field ? ABSENCE[field] : undefined;
  if (!a || !atlasCells || noneCells === undefined || noneCells <= 0) return undefined;
  return `${a.cover} ${pctText(Math.max(0, atlasCells - noneCells) / atlasCells)} of cells`;
}

// ── histograms with a range ─────────────────────────────────────────────────

/**
 * A histogram and a two-handle range over its bins. Bars inside the range are green, outside gray. `edges[i]` is the low edge of
 * bin i (and edges[n] the top); the range is given and reported in value units. The handles and their label move while dragged; the
 * range is reported once, when the handle is let go (pointer up, key up), so the page recounts once. `max` fixes the bars' scale
 * (the whole atlas's), so it does not change with the selection; the axis always shows the whole span.
 */
export function RangeHist({ edges, cells, range, onRange, unit, fmtEdge, labels, loading, height = 44, max: fixedMax, onDraft }: { edges: number[]; cells: number[]; range: [number, number] | null; onRange: (r: [number, number] | null) => void; unit?: string; fmtEdge?: (v: number) => string; labels?: string[]; loading?: boolean; height?: number; max?: number; onDraft?: (r: [number, number] | null) => void }) {
  const n = cells.length;
  // a bin is [edges[i], edges[i+1]): the top of a range is just under the next edge (a whole number less one, for counts)
  const top = (i: number) => edges[i + 1] - (labels ? 1e-6 : Number.isInteger(edges[i + 1]) ? 1 : 0);
  const binOf = (v: number) => {
    let i = 0;
    while (i < n - 1 && edges[i + 1] <= v) i++;
    return i;
  };
  const [draft, setDraft] = useState<[number, number] | null>(null);
  const a = draft ? draft[0] : range ? binOf(range[0]) : 0;
  const b = draft ? draft[1] : range ? binOf(range[1]) : n - 1;
  const max = Math.max(1, fixedMax ?? 0, ...(fixedMax ? [] : cells));
  const f = fmtEdge ?? ((v: number) => fmt(v));
  const asRange = (lo: number, hi: number): [number, number] | null => (lo <= 0 && hi >= n - 1 ? null : [edges[lo], Math.max(edges[lo], top(hi))]);
  const move = (lo: number, hi: number) => {
    setDraft([lo, hi]);
    onDraft?.(asRange(lo, hi));
  };
  const commit = () => {
    if (!draft) return;
    const r = asRange(draft[0], draft[1]);
    setDraft(null);
    onDraft?.(null);
    const same = r === null ? range === null : !!range && range[0] === r[0] && range[1] === r[1];
    if (!same) onRange(r);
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
  const binName = (i: number) => labels?.[i] ?? `${f(edges[i])}–${f(edges[i + 1])}${unit ? ` ${unit}` : ""}`;
  const handle = (which: 0 | 1) => ({
    type: "range" as const,
    min: 0,
    max: n - 1,
    value: which ? b : a,
    "aria-label": which ? "To" : "From",
    "aria-valuetext": labels?.[which ? b : a] ?? f(which ? (b + 1 < n ? top(b) : edges[n]) : edges[a]),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const v = Number(e.target.value);
      if (which) move(a, Math.max(v, a));
      else move(Math.min(v, b), b);
    },
    onPointerUp: commit,
    onKeyUp: commit,
    onTouchEnd: commit,
    onBlur: commit,
  });
  return (
    <div>
      <div className="hist" style={{ height }}>
        {cells.map((c, i) => (
          <i key={i} className={c <= 0 ? "z" : i < a || i > b ? "out" : ""} style={{ height: `${c > 0 ? Math.max(2, Math.min(100, (100 * c) / max)) : 0}%` }} title={`${binName(i)}: ${fmt(c)} cells`} />
        ))}
      </div>
      <div className="dual">
        <div className="trk">
          <i style={{ left: `${pa}%`, right: `${100 - pb}%` }} />
        </div>
        <input {...handle(0)} />
        <input {...handle(1)} />
      </div>
      <div className="axis">
        {labels ? (
          <>
            <span>{labels[0]}</span>
            <span>{labels[n - 1]}</span>
          </>
        ) : (
          <>
            <span>{f(edges[0])}</span>
            <span>
              {f(edges[n])}
              {unit ? ` ${unit}` : ""}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

// ── logos ────────────────────────────────────────────────────────────────────

export function Logo({ name, size = 16 }: { name: "claude" | "openai" | "googlegemini" | "cursor" | "python" | "r" | "github"; size?: number }) {
  return <img src={`/logos/brand/${name}.svg`} alt="" width={size} height={size} style={{ display: "block", flex: "none" }} />;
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
