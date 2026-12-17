/**
 * The pieces of the search page (src/pages/Find.tsx). Every value is a checkbox row: checked rows have a green bar (their cells in
 * the current selection), unchecked rows a gray one (the cells they would add back). Rows keep their place (the atlas's order,
 * src/lib/levels.ts) whatever is checked; bars and numbers run to their new values.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { ABSENCE, NONE, type Recount, type Value } from "@/lib/cube";
import type { TreeSource } from "@/lib/atlas-snapshot";
import { levelRows, PANEL_ROWS, sortLevels, SORTS, type Level, type LevelRow, type SortBy } from "@/lib/levels";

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
          <path d="M2 5.2l2 2 4-4.4" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {state === "some" && <i />}
    </span>
  );
}

/** An id worth showing on hover: an ontology curie or a Cellosaurus accession, not a key of a closed list. */
const isOntologyId = (id: string | null | undefined): id is string => !!id && (/^[A-Za-z][A-Za-z0-9]*:\S+$/.test(id) || /^CVCL_/.test(id));

const faint = { color: "var(--ink3)", fontSize: 11, lineHeight: "14px" } as const;

export function Row({ label, cells, total, state, onToggle, depth = 0, caret, open, onOpen, absent, sub, also, id, onLocate, k, flash }: { label: string; cells: number; total: number; state: "on" | "off" | "some"; onToggle: () => void; depth?: number; caret?: boolean; open?: boolean; onOpen?: () => void; /** the row for what is missing: quiet, and its bar against every cell */ absent?: boolean; /** a line under the label: where the value sits, or what it matched by */ sub?: string; /** listed under more than one parent: the other parent */ also?: string; /** the ontology id, on hover only */ id?: string | null; /** a find hit: show it in the list */ onLocate?: () => void; k?: string | number; flash?: boolean }) {
  const w = total > 0 ? Math.max(cells > 0 ? 0.6 : 0, Math.min(100, (100 * cells) / total)) : 0;
  const style: Record<string, string | number> = { ["--w"]: `${w}%`, ["--d"]: depth };
  if (sub) Object.assign(style, { height: "auto", minHeight: 22, paddingTop: 2, paddingBottom: 2 });
  if (flash) style.outline = "2px solid var(--vio)";
  return (
    <div
      className={`r ${state}${cells > 0 ? "" : " z"}${absent ? " nr" : ""}`}
      role="checkbox"
      tabIndex={0}
      aria-checked={state === "on" ? true : state === "off" ? false : "mixed"}
      title={`${label} · ${fmt(cells)} cells${isOntologyId(id) ? ` · ${id}` : ""}${sub ? ` · ${sub}` : ""}`}
      data-k={k}
      style={style}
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
          aria-label={caret ? (open ? "Hide what is under it" : "Show what is under it") : undefined}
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
      <span className="l">
        {label}
        {also && <span style={faint}> · also under {also}</span>}
        {sub && <span style={{ ...faint, display: "block", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</span>}
      </span>
      {onLocate && (
        <span
          role="button"
          tabIndex={0}
          title="Show it in the list"
          aria-label={`Show ${label} in the list`}
          style={{ ...faint, cursor: "pointer", textDecoration: "underline", whiteSpace: "nowrap" }}
          onClick={(e) => {
            e.stopPropagation();
            onLocate();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onLocate();
            }
          }}
        >
          show
        </span>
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
      <button type="button" aria-expanded={fold.open} onClick={fold.onToggle}>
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

/** A box of `rows` rows (fewer when the field has fewer values) that scrolls inside: its height never changes with the counts. */
function Fixed({ rows, tree, children }: { rows: number; tree?: boolean; children: ReactNode }) {
  return (
    <div className={`bars fix fx-scroll${tree ? " tree" : ""}`} style={{ ["--rows" as string]: Math.max(1, rows) }}>
      {children}
    </div>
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

/** Headings of a flat list: its values under a few named groups, in an order fixed by the page, not by the cells. */
export interface Headings {
  order: string[];
  of: (l: Level) => string;
}
/** A group of values listed under one, checkable, with its own count (a sample counted once whatever it carries). */
export interface PanelGroup {
  id: string | null;
  label: string;
  keys: number[];
  /** the group it sits in, as an index in the list; a group holds its own groups' keys too */
  parent?: number;
}

/**
 * A field's values as checkbox rows: every value of the atlas (`levels`), in an order fixed by the atlas or the chosen sort, in a box
 * of PANEL_ROWS rows that scrolls. The counts (`values`, the current recount) change in place; a value with none shows 0, dimmed.
 *
 * Bars run against the cells that have a value in the field (the selection less its "not recorded" row), so a field recorded for 16%
 * of cells fills its bars; the "not recorded" row is always listed, last, and its bar runs against every cell. The find box matches
 * labels, ids and synonyms. With `groups` the values sit under checkable groups (the organs of tissue, the stages of development); with
 * `headings` under plain headings (disease). With `rank` the panel keeps that one order, groups as given, and offers no sort.
 */
export function Panel({ title, field, source, doc, levels, values, total, atlasTotal, onToggle, onAll, onSet, hideNone, fold, groups, groupCells, groupCellsIn, headings, rank, noun, set, children }: { title: string; field?: string; source: string; doc: string; levels: Level[]; values: Value[]; total: number; atlasTotal?: number; onToggle: (k: number) => void; onAll: (on: boolean) => void; onSet?: (keys: number[], keep: boolean) => void; hideNone?: boolean; fold?: Fold; groups?: PanelGroup[]; groupCells?: ArrayLike<number>; groupCellsIn?: ArrayLike<number>; headings?: Headings; rank?: (l: Level) => number; /** what one value is called, when the title does not say ("stage") */ noun?: string; /** what else is set in the panel (the age range above the stages), for the folded line */ set?: string; children?: ReactNode }) {
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<SortBy>("most");
  const [openG, setOpenG] = useState<Set<number>>(new Set());
  const [at, locateAt, box] = useLocate();
  const ranked = useMemo(() => (rows: LevelRow[]) => (rank ? [...rows].sort((a, b) => Number(a.key === NONE) - Number(b.key === NONE) || rank(a) - rank(b) || 0) : rows), [rank]);
  const every = useMemo(() => ranked(levelRows(levels, values, sort, { hideNone })), [levels, values, sort, hideNone, ranked]);
  const finding = !!find.trim();
  const rows = useMemo(() => (finding ? ranked(levelRows(levels, values, sort, { hideNone, find })) : every), [every, levels, values, sort, hideNone, find, finding, ranked]);
  const many = every.length > PANEL_ROWS;
  const st = allState(every);
  const on = every.filter((v) => !v.out);
  const boxes = setSummary([...on].sort((a, b) => b.cells - a.cells).map((v) => v.label), every.length);
  const summary = set ? (st === "on" ? set : `${set} · ${boxes}`) : boxes;
  const none = every.find((v) => v.key === NONE);
  const cover = coverText(field, levels.find((l) => l.key === NONE)?.atlas, atlasTotal);
  const head = <PanelHead title={title} source={source} doc={doc} all={st} onAll={every.length ? () => onAll(st !== "on") : undefined} fold={fold} summary={summary} cover={cover} />;
  if (fold && !fold.open) return <div className="p folded">{head}</div>;

  // bars against the cells that have a value here; an unchecked "not recorded" is already out of the total
  const recorded = none && !none.out ? Math.max(0, total - none.cells) : total;
  const denom = Math.max(recorded, ...every.filter((v) => v.key !== NONE).map((v) => v.cells));
  const keyOf = (k: number) => String(k);
  const nested = !!groups?.some((g) => g.parent !== undefined);
  const groupOf = new Map<number, number[]>();
  groups?.forEach((g, gi) => g.keys.forEach((k) => groupOf.set(k, [...(groupOf.get(k) ?? []), gi])));
  const locate = (k: number) => {
    setFind("");
    const gs = groupOf.get(k);
    // open the group it is drawn in and every group above that
    const open = new Set<number>();
    for (let g = gs?.length ? gs[gs.length - 1] : undefined; g !== undefined; g = groups?.[g].parent) open.add(g);
    if (!nested && gs?.length) open.add(gs[0]);
    setOpenG((s) => new Set([...s, ...open]));
    locateAt(keyOf(k));
  };
  const line = (v: (typeof every)[number], depth = 0, also?: string, hit = false, note?: string) => (
    <Row
      key={`${depth}:${v.key}`}
      k={keyOf(v.key)}
      label={note ? `${v.label} · ${note}` : v.label}
      cells={v.cells}
      total={v.key === NONE ? total : denom}
      state={v.out ? "off" : "on"}
      absent={v.key === NONE}
      depth={depth}
      also={also}
      id={v.id}
      sub={hit ? hitLine(v, groups && groupOf.get(v.key)?.length && !nested ? groups[groupOf.get(v.key)![0]].label : undefined) : undefined}
      flash={at === keyOf(v.key)}
      onLocate={hit && v.key !== NONE && (many || groups || headings) ? () => locate(v.key) : undefined}
      onToggle={() => onToggle(v.key)}
    />
  );
  const body: ReactNode[] = [];
  if (finding) rows.forEach((v) => body.push(line(v, 0, undefined, true)));
  else if (groups?.length) {
    const byKey = new Map(every.map((v) => [v.key, v]));
    const sum = (g: PanelGroup) => g.keys.reduce((a, k) => a + (byKey.get(k)?.atlas ?? 0), 0);
    const top = groups.map((g, gi) => gi).filter((gi) => groups[gi].parent === undefined);
    const order = rank ? top : top.sort((a, b) => (sort === "az" ? groups[a].label.localeCompare(groups[b].label) : sort === "za" ? groups[b].label.localeCompare(groups[a].label) : sort === "fewest" ? sum(groups[a]) - sum(groups[b]) : sum(groups[b]) - sum(groups[a])));
    const place = new Map(every.map((v, i) => [v.key, i]));
    const first = (g: PanelGroup) => Math.min(...g.keys.map((k) => place.get(k) ?? Infinity));
    const draw = (gi: number, depth: number) => {
      const g = groups[gi];
      const members = every.filter((v) => g.keys.includes(v.key));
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
      // its own groups and the values in none of them, in the panel's order; a value stated only as broadly as the group comes first
      const kids = groups.map((x, i) => i).filter((i) => groups[i].parent === gi);
      const inKid = new Set(kids.flatMap((i) => groups[i].keys));
      const items = [...kids.map((i) => ({ at: first(groups[i]), go: () => draw(i, depth + 1) })), ...members.filter((v) => !inKid.has(v.key)).map((v) => ({ at: v.id && v.id === g.id ? -1 : place.get(v.key)!, go: () => leaf(v) }))];
      const leaf = (v: LevelRow) => {
        const gs = groupOf.get(v.key) ?? [];
        body.push(line(v, depth + 1, !nested && gs.length > 1 && gs[0] !== gi ? groups[gs[0]].label : undefined, false, nested && v.id === g.id ? "no exact age" : undefined));
      };
      items.sort((a, b) => a.at - b.at).forEach((x) => x.go());
    };
    for (const gi of order) draw(gi, 0);
    // values under no group, then what is missing
    every.filter((v) => v.key !== NONE && !groupOf.has(v.key)).forEach((v) => body.push(line(v)));
    if (none) body.push(line(none));
  } else if (headings) {
    const named = every.filter((v) => v.key !== NONE);
    for (const h of headings.order) {
      const members = named.filter((v) => headings.of(v) === h);
      if (!members.length) continue;
      body.push(
        <div key={`h:${h}`} style={{ ...faint, textTransform: "uppercase", letterSpacing: ".04em", padding: "6px 4px 2px" }}>
          {h}
        </div>
      );
      members.forEach((v) => body.push(line(v)));
    }
    if (none) body.push(line(none));
  } else rows.forEach((v) => body.push(line(v)));
  return (
    <div className={`p${fold ? " unfolded" : ""}`}>
      {head}
      {children}
      {(many || groups || headings) && <Tools title={noun ?? title} find={find} setFind={setFind} sort={sort} setSort={rank ? undefined : setSort} onEnter={finding && rows[0] && rows[0].key !== NONE ? () => locate(rows[0].key) : undefined} />}
      <div ref={box}>
        <Fixed rows={Math.min(PANEL_ROWS, Math.max(1, every.length))}>
          {body}
          {!every.length && <p className="none">No values</p>}
          {every.length > 0 && finding && !rows.length && <p className="none">None match “{find.trim()}”</p>}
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
export function TreePanel({ cube, rc, atlasTree, atlasOwn, cover, total, onSet, opened, setOpened, fold }: { cube: TreeSource; rc: Recount; atlasTree: ArrayLike<number>; atlasOwn?: ArrayLike<number>; cover?: string; total: number; onSet: (keys: number[], keep: boolean) => void; opened: Set<number>; setOpened: (f: (s: Set<number>) => Set<number>) => void; fold?: Fold }) {
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<SortBy>("most");
  const [at, locateAt, box] = useLocate();
  const x = cube as TreeSource & TreeExtras;
  const out = useMemo(() => new Set((rc.fields.cell_type ?? []).filter((v) => v.out).map((v) => v.key)), [rc]);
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
  if (f) for (const h of hits) lines.push({ k: h.key, depth: 0, parent: -2 });
  else {
    const seen = new Set<string>();
    const emit = (k: number, depth: number, parent: number) => {
      // a call listed under two parents is drawn under each, but a loop is drawn once
      const key = `${parent}/${k}`;
      if (seen.has(key) || depth > 24) return;
      seen.add(key);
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
    locateAt(String(k));
  };
  return (
    <div className={`p${fold ? " unfolded" : ""}`}>
      {head}
      <Tools title="Cell type" find={find} setFind={setFind} sort={sort} setSort={setSort} onEnter={f && hits[0] ? () => locate(hits[0].key) : undefined} />
      <div ref={box}>
        <Fixed rows={PANEL_ROWS} tree>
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
                onToggle={() => onSet(cube.subtree(k), st !== "on")}
              />
            );
          })}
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
