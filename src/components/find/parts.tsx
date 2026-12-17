/**
 * The pieces of the search page (src/pages/Find.tsx). Every value is a checkbox row: checked rows have a green bar (their cells in
 * the current selection), unchecked rows a gray one (the cells they would add back). Rows keep their place (the atlas's order,
 * src/lib/levels.ts) whatever is checked; bars and numbers run to their new values.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { ABSENCE, NONE, type Recount, type Value } from "@/lib/cube";
import type { TreeSource } from "@/lib/atlas-snapshot";
import { levelRows, matchLevel, PANEL_ROWS, sortLevels, SORTS, wholeGroups, type Level, type LevelRow, type SortBy } from "@/lib/levels";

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

/** One box, as in a chat: two lines tall, it grows to eight as the question does, then scrolls. Enter asks; Shift+Enter starts a new line. */
export function Prompt({ value, onChange, onSubmit, busy, placeholder = "Describe the cells you need" }: { value: string; onChange: (v: string) => void; onSubmit: () => void; busy?: boolean; placeholder?: string }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  useIsoLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    el.style.height = "auto";
    el.style.height = `${Math.max(line * 2, Math.min(el.scrollHeight, line * 8))}px`;
    el.style.overflowY = el.scrollHeight > line * 8 + 1 ? "auto" : "hidden";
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
          rows={2}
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

// ── panels ───────────────────────────────────────────────────────────────────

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

/** An id worth showing on hover: an ontology curie or a Cellosaurus accession, not a key of a closed list. */
const isOntologyId = (id: string | null | undefined): id is string => !!id && (/^[A-Za-z][A-Za-z0-9]*:\S+$/.test(id) || /^CVCL_/.test(id));

const faint = { color: "var(--ink3)", fontSize: 11, lineHeight: "14px" } as const;

/**
 * One value: a checkbox with its count, and a caret when there are values under it.
 * The whole line toggles on a click. For the keyboard each list is one tab stop (see Fixed): arrows move, Space checks, Right and
 * Left open and close, and Tab goes on to the row's own buttons.
 */
export function Row({ label, cells, total, state, onToggle, depth = 0, caret, open, onOpen, absent, sub, also, id, onLocate, k, flash }: { label: string; cells: number; total: number; state: "on" | "off" | "some"; onToggle: () => void; depth?: number; caret?: boolean; open?: boolean; onOpen?: () => void; /** the row for what is missing: quiet, and its bar against every cell */ absent?: boolean; /** a line under the label: where the value sits, or what it matched by */ sub?: string; /** listed under more than one parent: the other parent */ also?: string; /** the ontology id, on hover only */ id?: string | null; /** a find hit: show it in the list */ onLocate?: () => void; k?: string | number; flash?: boolean }) {
  const w = total > 0 ? Math.max(cells > 0 ? 0.6 : 0, Math.min(100, (100 * cells) / total)) : 0;
  const style: Record<string, string | number> = { ["--w"]: `${w}%`, ["--d"]: depth };
  if (sub) Object.assign(style, { height: "auto", minHeight: 22, paddingTop: 2, paddingBottom: 2 });
  if (flash) style.outline = "2px solid var(--vio)";
  const act = (f: () => void) => (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    f();
  };
  return (
    <div className={`r ${state}${cells > 0 ? "" : " z"}${absent ? " nr" : ""}`} title={`${label} · ${fmt(cells)} cells${isOntologyId(id) ? ` · ${id}` : ""}${sub ? ` · ${sub}` : ""}`} data-k={k} style={style} onClick={onToggle}>
      {caret ? (
        <button type="button" className="car" tabIndex={-1} aria-expanded={!!open} aria-label={`${open ? "Hide" : "Show"} what is under ${label}`} onClick={act(() => onOpen?.())}>
          {open ? "▾" : "▸"}
        </button>
      ) : depth > 0 || caret !== undefined ? (
        <span className="car leaf" aria-hidden="true" />
      ) : null}
      <span
        className="rk"
        role="checkbox"
        tabIndex={0}
        aria-checked={state === "on" ? true : state === "off" ? false : "mixed"}
        aria-label={`${label}, ${fmt(cells)} cells${caret ? (open ? ", open" : ", has more under it") : ""}`}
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
        <Check state={state} />
        <span className="l">
          {label}
          {also && <span style={faint}> · also under {also}</span>}
          {sub && <span style={{ ...faint, display: "block", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</span>}
        </span>
      </span>
      {onLocate && (
        <button type="button" className="o loc" aria-label={`Show ${label} in the list`} onClick={act(onLocate)}>
          show
        </button>
      )}
      <Num className="v" value={cells} short />
    </div>
  );
}

/** A field that folds to one line: its name and what is set in it. */
export type Fold = { open: boolean; onToggle: () => void };

/** What a field is set to, in a few words: "any", or the first values checked and how many more. */
export function setSummary(labels: string[], total: number): string {
  if (labels.length === total) return "any";
  if (!labels.length) return "none";
  return labels.length <= 2 ? labels.join(", ") : `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
}

/** A share of cells in words: "16%", "under 1%", "over 99%". */
export function pctText(share: number): string {
  const v = 100 * share;
  if (v < 0.5) return v > 0 ? "under 1%" : "0%";
  if (v >= 99.5 && share < 1) return "over 99%";
  return `${Math.round(v)}%`;
}

/** The coverage of a field on its folded line: "recorded for 16% of cells". Nothing when every cell has a value. */
export function coverText(field: string | undefined, noneCells: number | undefined, atlasCells: number | undefined): string | undefined {
  const a = field ? ABSENCE[field] : undefined;
  if (!a || !atlasCells || noneCells === undefined || noneCells <= 0) return undefined;
  return `${a.cover} ${pctText(Math.max(0, atlasCells - noneCells) / atlasCells)} of cells`;
}

/** The line a folded field shows: a caret, its name, and what is set in it (green when the field narrows the cells); with nothing set, "any" and how many cells have it. */
export function FoldHead({ title, summary, fold, cover }: { title: string; summary: string; fold: Fold; cover?: string }) {
  const set = summary !== "any";
  // with nothing set the line keeps saying so and adds the coverage: the coverage alone reads as a filter
  const text = set || !cover ? summary : `${summary} \u00b7 ${cover}`;
  return (
    <h3 className="fh">
      <button type="button" aria-expanded={fold.open} aria-label={`${title}: ${text}`} onClick={fold.onToggle}>
        <svg className="chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M3.5 2l3 3-3 3" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="ft">{title}</span>
        <span className={`fs${set ? " set" : ""}`} title={text}>
          {text}
        </span>
      </button>
    </h3>
  );
}

/** A panel's title, with a box that checks every value, or unchecks them all so you can check only the ones you want. */
function PanelHead({ title, source, doc, all, onAll, fold, summary, cover }: { title: string; source: string; doc: string; all?: "on" | "off" | "some"; onAll?: () => void; fold?: Fold; summary?: string; cover?: string }) {
  if (fold)
    return (
      <>
        <FoldHead title={title} summary={summary ?? "any"} fold={fold} cover={cover} />
        {fold.open && (
          <div className="fsub">
            {onAll && (
              <span
                className="all"
                role="checkbox"
                tabIndex={0}
                aria-checked={all === "on" ? true : all === "off" ? false : "mixed"}
                onClick={onAll}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onAll();
                  }
                }}
              >
                <Check state={all ?? "on"} />
                {all === "on" ? "Uncheck all" : "Check all"}
              </span>
            )}
            <i>
              {source}
              <Q to={doc} title={`How ${title.toLowerCase()} is recorded`} />
            </i>
          </div>
        )}
      </>
    );
  return (
    <h3>
      <span
        className={onAll ? "all" : undefined}
        role={onAll ? "checkbox" : undefined}
        tabIndex={onAll ? 0 : undefined}
        aria-checked={all === "on" ? true : all === "off" ? false : "mixed"}
        title={onAll ? (all === "on" ? `Uncheck every ${title.toLowerCase()}` : `Check every ${title.toLowerCase()}`) : undefined}
        onClick={onAll}
        onKeyDown={(e) => {
          if (onAll && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            onAll();
          }
        }}
      >
        {onAll && <Check state={all ?? "on"} />}
        {title}
      </span>
      {/* beside the all-box, not in it: a link inside a checkbox is a control inside a control */}
      <Q to={doc} title={`How ${title.toLowerCase()} is recorded`} />
      <i>{source}</i>
    </h3>
  );
}

const allState = (vs: { out: boolean }[]): "on" | "off" | "some" => (vs.every((v) => !v.out) ? "on" : vs.every((v) => v.out) ? "off" : "some");

/**
 * A box of `rows` rows (fewer when the field has fewer values) that scrolls inside: its height never changes with the counts. The list
 * is one tab stop: Tab lands on the row last visited, and the up and down arrows, Home and End move between rows.
 */
function Fixed({ rows, tree, label, children }: { rows: number; tree?: boolean; label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const boxes = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="checkbox"]') ?? [])];
  const stop = (at?: HTMLElement) => {
    const all = boxes();
    const keep = at ?? all.find((x) => x.dataset.at) ?? all[0];
    for (const x of all) {
      x.tabIndex = x === keep ? 0 : -1;
      if (x === keep && at) x.dataset.at = "1";
      else if (x !== keep) delete x.dataset.at;
    }
  };
  useEffect(() => stop());
  return (
    <div
      ref={box}
      role="group"
      aria-label={label}
      className={`bars fix fx-scroll${tree ? " tree" : ""}`}
      style={{ ["--rows" as string]: Math.max(1, rows) }}
      onFocus={(e) => (e.target as HTMLElement).getAttribute("role") === "checkbox" && stop(e.target as HTMLElement)}
      onKeyDown={(e) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
        const all = boxes();
        const i = all.indexOf(e.target as HTMLElement);
        if (i < 0) return;
        e.preventDefault();
        all[e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
      }}
    >
      {children}
    </div>
  );
}

/** The last line of a list: the values with no cells in the selection, put away until asked for. */
function Empties({ n, shown, onToggle }: { n: number; shown: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="empties" aria-expanded={shown} onClick={onToggle}>
      {shown ? "Hide" : "Show"} {fmt(n)} with no cells in this selection
    </button>
  );
}

/** The find box and the sort, for a field with more values than its box shows. Enter shows the first hit. */
function Tools({ title, find, setFind, sort, setSort, onEnter }: { title: string; find: string; setFind: (s: string) => void; sort: SortBy; setSort?: (s: SortBy) => void; onEnter?: () => void }) {
  return (
    <div className="tools">
      <input
        className="pf"
        placeholder={`Find a ${title.toLowerCase()}, synonym or id`}
        value={find}
        onChange={(e) => setFind(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && onEnter) {
            e.preventDefault();
            onEnter();
          }
          if (e.key === "Escape") setFind("");
        }}
        aria-label={`Find a ${title.toLowerCase()}`}
      />
      {setSort && (
        <select className="srt" value={sort} onChange={(e) => setSort(e.target.value as SortBy)} aria-label={`Sort ${title.toLowerCase()}`}>
          {SORTS.map((x) => (
            <option key={x.key} value={x.key}>
              {x.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** A value's line under a find hit: what it matched by (when not its label) and where it sits. */
const hitLine = (r: { via?: string; path?: string[]; label: string }, extra?: string): string | undefined => {
  const where = [...(extra ? [extra] : []), ...(r.path ?? [])].slice(-3).join(" › ");
  const via = r.via && r.via.toLowerCase() !== r.label.toLowerCase() ? `matches “${r.via}”` : "";
  return [via, where].filter(Boolean).join(" · ") || undefined;
};

/** Scroll a value's row into view and light it for a moment (a find hit that was shown in the list). */
function useLocate(): [string | null, (k: string) => void, RefObject<HTMLDivElement>] {
  const [at, setAt] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (at === null) return;
    const el = box.current?.querySelector(`[data-k="${CSS.escape(at)}"]`);
    el?.scrollIntoView({ block: "nearest" });
    const t = setTimeout(() => setAt(null), 1800);
    return () => clearTimeout(t);
  }, [at]);
  return [at, setAt, box as RefObject<HTMLDivElement>];
}

/** A group of values listed under one, checkable, with its own count (a sample counted once whatever it carries). */
export interface PanelGroup {
  id: string | null;
  label: string;
  keys: number[];
  /** the group it sits in, as an index in the list; a group holds its own groups' keys too */
  parent?: number;
}

/** The rows checked in full, most cells first: a group whose every value is checked, else what is checked under it. */
function checkedRows(groups: PanelGroup[] | undefined, on: LevelRow[]): { label: string; cells: number }[] {
  const kept = new Map(on.map((v) => [v.key, v]));
  const whole = wholeGroups(groups, new Set(kept.keys()));
  return [...whole.groups.map((g) => ({ label: g.label, cells: g.keys.reduce((a, k) => a + kept.get(k)!.cells, 0) })), ...whole.rest.map((k) => kept.get(k)!)].sort((a, b) => b.cells - a.cells);
}

/**
 * A field's values as checkbox rows, in an order fixed by the atlas or the chosen sort, in a box of PANEL_ROWS rows that scrolls. The
 * counts (`values`, the current recount) change in place. A value with no cells in the selection is put away behind a last line that
 * brings it back; an unchecked value always stays.
 *
 * Bars run against the cells that have a value in the field (the selection less its "not recorded" row), so a field recorded for 16%
 * of cells fills its bars; the "not recorded" row is always listed, last, and its bar runs against every cell. The find box matches
 * labels, ids and synonyms, and a hit checked while the field is at "any" is checked alone: someone who looked a value up wants it. With
 * `groups` the values sit in a tree of checkable groups (organs, diseases, stages, assays); a value that is a group itself is listed
 * first in it under the name `broad` gives. With `rank` the panel keeps that one order and offers no sort. `out` is what is
 * unchecked now, when the counts are still on their way.
 */
export function Panel({ title, field, source, doc, levels, values, out, total, atlasTotal, onToggle, onAll, onSet, onOnly, fold, groups, groupCells, groupCellsIn, broad, rank, noun, set, children }: { title: string; field?: string; source: string; doc: string; levels: Level[]; values: Value[]; out?: ReadonlySet<number>; total: number; atlasTotal?: number; onToggle: (k: number) => void; onAll: (on: boolean) => void; onSet?: (keys: number[], keep: boolean) => void; onOnly?: (keys: number[]) => void; fold?: Fold; groups?: PanelGroup[]; groupCells?: ArrayLike<number>; groupCellsIn?: ArrayLike<number>; /** the name of a value stated only as broadly as its group ("lung, part not stated") */ broad?: (label: string) => string; rank?: (l: Level) => number; /** what one value is called, when the title does not say ("stage") */ noun?: string; /** what else is set in the panel (the age range above the stages), for the folded line */ set?: string; children?: ReactNode }) {
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<SortBy>("most");
  const [openG, setOpenG] = useState<Set<number>>(new Set());
  const [zeros, setZeros] = useState(false);
  const [at, locateAt, box] = useLocate();
  const now = useMemo(() => (out ? values.map((v) => (v.out === out.has(v.key) ? v : { ...v, out: out.has(v.key) })) : values), [values, out]);
  const ranked = useMemo(() => (rows: LevelRow[]) => (rank ? [...rows].sort((a, b) => Number(a.key === NONE) - Number(b.key === NONE) || rank(a) - rank(b) || 0) : rows), [rank]);
  const every = useMemo(() => ranked(levelRows(levels, now, sort)), [levels, now, sort, ranked]);
  const finding = !!find.trim();
  const rows = useMemo(() => (finding ? ranked(levelRows(levels, now, sort, { find })) : every), [every, levels, now, sort, find, finding, ranked]);
  const many = every.length > PANEL_ROWS;
  const st = allState(every);
  const on = every.filter((v) => !v.out);
  const boxes = st === "on" ? "any" : setSummary(checkedRows(groups, on).map((v) => v.label), -1);
  const summary = set ? (st === "on" ? set : `${set} · ${boxes}`) : boxes;
  const none = every.find((v) => v.key === NONE);
  const cover = coverText(field, levels.find((l) => l.key === NONE)?.atlas, atlasTotal);
  const head = <PanelHead title={title} source={source} doc={doc} all={st} onAll={every.length ? () => onAll(st !== "on") : undefined} fold={fold} summary={summary} cover={cover} />;
  if (fold && !fold.open) return <div className="p folded">{head}</div>;

  // bars against the cells that have a value here; an unchecked "not recorded" is already out of the total
  const recorded = none && !none.out ? Math.max(0, total - none.cells) : total;
  const denom = Math.max(recorded, ...every.filter((v) => v.key !== NONE).map((v) => v.cells));
  const keyOf = (k: number) => String(k);
  const groupOf = new Map<number, number[]>();
  groups?.forEach((g, gi) => g.keys.forEach((k) => groupOf.set(k, [...(groupOf.get(k) ?? []), gi])));
  const empty = (v: LevelRow) => v.cells <= 0 && !v.out && v.key !== NONE;
  const away = every.filter(empty);
  const listed = zeros || away.length === every.length ? every : every.filter((v) => !empty(v));
  const locate = (k: number) => {
    setFind("");
    if (away.some((v) => v.key === k)) setZeros(true);
    // open the group it is drawn in (the last that holds it) and every group above that
    const gs = groupOf.get(k);
    const open = new Set<number>();
    for (let g = gs?.length ? gs[gs.length - 1] : undefined; g !== undefined; g = groups?.[g].parent) open.add(g);
    setOpenG((s) => new Set([...s, ...open]));
    locateAt(keyOf(k));
  };
  const line = (v: LevelRow, depth = 0, hit = false, name?: string) => (
    <Row
      key={`${depth}:${v.key}`}
      k={keyOf(v.key)}
      label={name ?? v.label}
      cells={v.cells}
      total={v.key === NONE ? total : denom}
      state={v.out ? "off" : "on"}
      absent={v.key === NONE}
      depth={depth}
      // a value beside groups keeps its box in line with theirs
      caret={groups?.length && !hit && depth === 0 ? false : undefined}
      id={v.id}
      sub={hit ? hitLine(v) : undefined}
      flash={at === keyOf(v.key)}
      onLocate={hit && v.key !== NONE && (many || groups) ? () => locate(v.key) : undefined}
      onToggle={() => (hit && st === "on" && onOnly ? onOnly([v.key]) : onToggle(v.key))}
    />
  );
  const body: ReactNode[] = [];
  // a find: the groups it names before the values it names ("liver" is the whole organ, then samples that say no more than liver)
  let first: (() => void) | undefined = finding && rows[0] && rows[0].key !== NONE ? () => locate(rows[0].key) : undefined;
  if (finding) {
    const byKey = new Map(every.map((v) => [v.key, v]));
    const byId = new Map(every.flatMap((v) => (v.id ? [[v.id, v] as const] : [])));
    const named = (groups ?? [])
      .flatMap((g, gi) => {
        const members = g.keys.flatMap((k) => byKey.get(k) ?? []);
        const m = members.length > 1 && matchLevel({ key: -1, atlas: 0, label: g.label, id: g.id, syn: g.id ? byId.get(g.id)?.syn : undefined }, find);
        return m ? [{ gi, g, members, m }] : [];
      })
      .sort((a, b) => Math.floor(a.m.rank) - Math.floor(b.m.rank));
    const ids = new Set(named.flatMap((x) => (x.g.id ? [x.g.id] : [])));
    const items = [
      ...named.map(({ gi, g, members, m }) => {
        const gst = allState(members);
        const show = () => {
          setFind("");
          const open: number[] = [];
          for (let p = g.parent; p !== undefined; p = groups?.[p].parent) open.push(p);
          setOpenG((s) => new Set([...s, ...open, gi]));
          locateAt(`g${gi}`);
        };
        const above: string[] = [];
        for (let p = g.parent; p !== undefined; p = groups?.[p].parent) above.unshift(groups![p].label);
        return {
          rank: Math.floor(m.rank),
          show,
          row: (
            <Row
              key={`g${gi}`}
              k={`g${gi}`}
              label={g.label}
              cells={gst === "off" ? (groupCells?.[gi] ?? 0) : (groupCellsIn?.[gi] ?? 0)}
              total={denom}
              state={gst}
              id={g.id}
              sub={hitLine({ via: m.via, path: above, label: g.label }) || `all ${members.length} values`}
              onLocate={show}
              onToggle={() => (st === "on" && onOnly ? onOnly(g.keys) : onSet?.(g.keys, gst !== "on"))}
            />
          ),
        };
      }),
      ...rows.map((v) => ({ rank: Math.floor(matchLevel(v, find)?.rank ?? Infinity), show: () => locate(v.key), row: line(v, 0, true, v.id && ids.has(v.id) ? broad?.(v.label) : undefined) })),
    ];
    // stages keep their own order after the groups
    if (!rank) items.sort((a, b) => (a.rank === b.rank ? 0 : a.rank - b.rank));
    items.forEach((x) => body.push(x.row));
    if (named.length) first = items[0].show;
  } else if (groups?.length) {
    const byKey = new Map(listed.map((v) => [v.key, v]));
    const place = new Map(every.map((v, i) => [v.key, i]));
    type Item = { label: string; atlas: number; at: number; go: () => void };
    const inOrder = (a: Item, b: Item) => (rank ? a.at - b.at : sort === "az" ? a.label.localeCompare(b.label) : sort === "za" ? b.label.localeCompare(a.label) : sort === "fewest" ? a.atlas - b.atlas : b.atlas - a.atlas) || a.at - b.at;
    const groupItem = (gi: number, depth: number): Item | null => {
      const g = groups[gi];
      const members = g.keys.flatMap((k) => byKey.get(k) ?? []);
      return members.length ? { label: g.label, atlas: members.reduce((a, v) => a + v.atlas, 0), at: Math.min(...g.keys.map((k) => place.get(k) ?? Infinity)), go: () => draw(gi, members, depth) } : null;
    };
    const valueItem = (v: LevelRow, depth: number): Item => ({ label: v.label, atlas: v.atlas, at: place.get(v.key)!, go: () => body.push(line(v, depth)) });
    const draw = (gi: number, members: LevelRow[], depth: number) => {
      const g = groups[gi];
      const gst = allState(members);
      const isOpen = openG.has(gi);
      body.push(
        <Row
          key={`g${gi}`}
          k={`g${gi}`}
          label={g.label}
          cells={gst === "off" ? (groupCells?.[gi] ?? 0) : (groupCellsIn?.[gi] ?? 0)}
          total={denom}
          state={gst}
          depth={depth}
          caret
          open={isOpen}
          id={g.id}
          onOpen={() => setOpenG((s) => (s.has(gi) ? new Set([...s].filter((x) => x !== gi)) : new Set([...s, gi])))}
          onToggle={() => onSet?.(g.keys, gst !== "on")}
        />
      );
      if (!isOpen) return;
      // a value stated only as broadly as the group comes first, then its groups and the values in none of them, in the panel's order
      const kids = groups.map((x, i) => i).filter((i) => groups[i].parent === gi);
      const inKid = new Set(kids.flatMap((i) => groups[i].keys));
      const own = members.filter((v) => !inKid.has(v.key));
      own.filter((v) => v.id && v.id === g.id).forEach((v) => body.push(line(v, depth + 1, false, broad?.(v.label))));
      [...kids.flatMap((i) => groupItem(i, depth + 1) ?? []), ...own.filter((v) => !v.id || v.id !== g.id).map((v) => valueItem(v, depth + 1))].sort(inOrder).forEach((x) => x.go());
    };
    const top = groups.flatMap((g, gi) => (g.parent === undefined ? (groupItem(gi, 0) ?? []) : []));
    const loose = listed.filter((v) => v.key !== NONE && !groupOf.has(v.key)).map((v) => valueItem(v, 0));
    [...top, ...loose].sort(inOrder).forEach((x) => x.go());
    if (none) body.push(line(none));
  } else listed.forEach((v) => body.push(line(v)));
  return (
    <div className={`p${fold ? " unfolded" : ""}`}>
      {head}
      {children}
      {(many || groups) && <Tools title={noun ?? title} find={find} setFind={setFind} sort={sort} setSort={rank ? undefined : setSort} onEnter={first} />}
      <div ref={box}>
        <Fixed rows={Math.min(PANEL_ROWS, Math.max(1, every.length))} label={title}>
          {body}
          {!finding && away.length > 0 && away.length < every.length && <Empties n={away.length} shown={zeros} onToggle={() => setZeros((z) => !z)} />}
          {!every.length && <p className="none">No values</p>}
          {every.length > 0 && finding && !body.length && <p className="none">None match “{find.trim()}”</p>}
        </Fixed>
      </div>
    </div>
  );
}

/** The parts of a cube the cell-type tree reads beyond the snapshot's: the parents a call is also listed under, and what the find matches. */
type TreeExtras = {
  ctAlsoKids?: Map<number, number[]>;
  ctDesc?: Int32Array[];
  termInfo?: (field: string, key: number) => { id: string | null; syn: string[]; path: string[] } | null;
};

/**
 * Cell types as a tree: a call, and the calls under it when it is opened (only a call with calls under it has a caret). Checking a
 * call checks everything under it; a call with some of its types checked shows a dash. Counts are the checked cells under a call,
 * or, when none is checked, the cells it would add back. Calls keep the atlas's order (most cells first, or as sorted) whatever the
 * selection, in a box that scrolls; a call with no cells in the selection shows 0.
 *
 * A call with no cells of its own (an intermediate the labeller names but no cell is called) is not a row: its calls come up to its
 * parent. A call under two parents is listed under both, the second time marked "also under" the first, and every count above them
 * counts its cells once. The find box matches names, synonyms and ids; a hit shows the calls above it, and "show" (or Enter) opens
 * the tree at that call.
 */
export function TreePanel({ cube, rc, atlasTree, atlasOwn, cover, total, checkedOut, onSet, onOnly, opened, setOpened, fold }: { cube: TreeSource; rc: Recount; /** what is unchecked now, when the counts are still on their way */ checkedOut?: ReadonlySet<number>; onOnly?: (keys: number[]) => void; atlasTree: ArrayLike<number>; atlasOwn?: ArrayLike<number>; cover?: string; total: number; onSet: (keys: number[], keep: boolean) => void; opened: Set<number>; setOpened: (f: (s: Set<number>) => Set<number>) => void; fold?: Fold }) {
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<SortBy>("most");
  const [at, locateAt, box] = useLocate();
  const x = cube as TreeSource & TreeExtras;
  const [zeros, setZeros] = useState(false);
  const out = useMemo(() => checkedOut ?? new Set((rc.fields.cell_type ?? []).filter((v) => v.out).map((v) => v.key)), [rc, checkedOut]);
  const info = useMemo(() => {
    const n = cube.w.cell_types.length;
    const inC = new Float64Array(n);
    const allC = new Float64Array(n);
    const nOn = new Int32Array(n);
    const nAll = new Int32Array(n);
    if (x.ctDesc?.length === n) {
      // every call under each call once, whichever parent lists it
      for (let k = 0; k < n; k++)
        for (const d of x.ctDesc[k]) {
          allC[k] += rc.ctOwn[d];
          nAll[k]++;
          if (!out.has(d)) {
            inC[k] += rc.ctOwn[d];
            nOn[k]++;
          }
        }
    } else {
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
    }
    return { inC, allC, nOn, nAll };
  }, [cube, x.ctDesc, rc, out]);
  const state = (k: number): "on" | "off" | "some" => (info.nOn[k] === 0 ? "off" : info.nOn[k] === info.nAll[k] ? "on" : "some");
  const shown = (k: number) => (state(k) === "off" ? info.allC[k] : info.inC[k]);
  // the atlas's calls only (a call with no cells anywhere is no choice), in the atlas's order; an empty intermediate hands up its calls
  const kidsOf = useCallback(
    (k: number): number[] => {
      const direct = [...(cube.ctKids.get(k) ?? []), ...(x.ctAlsoKids?.get(k) ?? [])].filter((c) => (atlasTree[c] ?? 0) > 0);
      const lifted = direct.flatMap((c) => (atlasOwn && !(atlasOwn[c] > 0) && c !== k ? kidsOf(c) : [c]));
      return sortLevels(
        [...new Set(lifted)].map((c) => ({ key: c, label: cube.w.cell_types[c].label, atlas: atlasTree[c] ?? 0 })),
        sort
      ).map((y) => y.key);
    },
    [cube, x.ctAlsoKids, atlasTree, atlasOwn, sort]
  );
  const f = find.trim();
  const lines: { k: number; depth: number; parent: number }[] = [];
  const hits = useMemo(() => {
    if (!f) return [];
    const levels: Level[] = cube.w.cell_types.map((t, k) => {
      const i = x.termInfo?.("cell_type", k);
      return { key: k, label: t.label, atlas: atlasTree[k] ?? 0, id: i?.id ?? null, syn: i?.syn, path: i?.path };
    });
    return levelRows(
      levels.filter((l) => l.atlas > 0),
      [],
      sort,
      { find: f }
    );
  }, [cube, x, atlasTree, sort, f]);
  // calls with no cells in the selection are put away, with everything under them, unless something there is unchecked
  let away = 0;
  if (f) for (const h of hits) lines.push({ k: h.key, depth: 0, parent: -2 });
  else {
    const empty = (k: number) => !(info.allC[k] > 0) && state(k) === "on";
    const anyCells = kidsOf(-1).some((k) => !empty(k));
    const seen = new Set<string>();
    const emit = (k: number, depth: number, parent: number) => {
      // a call listed under two parents is drawn under each, but a loop is drawn once
      const key = `${parent}/${k}`;
      if (seen.has(key) || depth > 24) return;
      seen.add(key);
      if (anyCells && empty(k)) {
        away++;
        if (!zeros) return;
      }
      lines.push({ k, depth, parent });
      if (opened.has(k)) for (const c of kidsOf(k)) emit(c, depth + 1, k);
    };
    for (const r of kidsOf(-1)) emit(r, 0, -1);
  }
  const nAll = cube.w.cell_types.length;
  const all = out.size === 0 ? "on" : out.size >= nAll ? "off" : "some";
  let summary = all === "on" ? "any" : all === "off" ? "none" : "some";
  if (fold && all === "some") {
    const tops: number[] = [];
    const walk = (k: number, depth = 0) => {
      if (depth > 24) return;
      for (const c of kidsOf(k)) {
        const st = state(c);
        if (st === "on") tops.push(c);
        else if (st === "some") walk(c, depth + 1);
      }
    };
    walk(-1);
    if (tops.length) summary = setSummary([...new Set(tops)].sort((a, b) => info.inC[b] - info.inC[a]).map((k) => cube.w.cell_types[k].label), -1);
  }
  const head = <PanelHead title="Cell type" source="from expression" doc="/docs/labels#cell-type" all={all} onAll={() => onSet(cube.w.cell_types.map((_, i) => i), all !== "on")} fold={fold} summary={summary} cover={cover} />;
  if (fold && !fold.open) return <div className="p folded">{head}</div>;
  // open the tree at a call: every call above it, by the parent it is shown under
  const locate = (k: number) => {
    setFind("");
    setOpened((s) => {
      const n = new Set(s);
      for (let p = cube.ctParent[k], i = 0; p >= 0 && i < 24; p = cube.ctParent[p], i++) n.add(p);
      return n;
    });
    if (!(info.allC[k] > 0)) setZeros(true);
    locateAt(String(k));
  };
  return (
    <div className={`p${fold ? " unfolded" : ""}`}>
      {head}
      <Tools title="Cell type" find={find} setFind={setFind} sort={sort} setSort={setSort} onEnter={f && hits[0] ? () => locate(hits[0].key) : undefined} />
      <div ref={box}>
        <Fixed rows={PANEL_ROWS} tree label="Cell type">
          {lines.map(({ k, depth, parent }, li) => {
            const kids = !f && kidsOf(k).length > 0;
            const st = state(k);
            const hit = f ? hits[li] : undefined;
            const primary = cube.ctParent[k];
            return (
              <Row
                key={`${parent}/${k}`}
                k={String(k)}
                label={cube.w.cell_types[k].label}
                cells={shown(k)}
                total={total}
                state={st}
                depth={depth}
                caret={f ? undefined : kids}
                open={opened.has(k)}
                id={(cube.w.cell_types[k] as { id?: string | null }).id}
                sub={hit ? hitLine(hit) : undefined}
                also={!f && parent >= 0 && primary >= 0 && primary !== parent ? cube.w.cell_types[primary].label : undefined}
                flash={at === String(k)}
                onLocate={hit ? () => locate(k) : undefined}
                onOpen={() =>
                  setOpened((s) => {
                    const n = new Set(s);
                    if (n.has(k)) n.delete(k);
                    else n.add(k);
                    return n;
                  })
                }
                onToggle={() => (hit && out.size === 0 && onOnly ? onOnly(cube.subtree(k)) : onSet(cube.subtree(k), st !== "on"))}
              />
            );
          })}
          {!f && away > 0 && <Empties n={away} shown={zeros} onToggle={() => setZeros((z) => !z)} />}
          {f && !lines.length && <p className="none">None match “{find.trim()}”</p>}
        </Fixed>
      </div>
    </div>
  );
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
