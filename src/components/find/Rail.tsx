/**
 * The filter rail of the search page: every filter as plain text in the groups of the "All filters" list (./Filters.tsx), each with a
 * pale bar behind its name for the share of cells that have a value. A set filter shows its name in semibold with the value beneath.
 * A filter opens in place, in the rail, so nothing covers the studies. A click on one value applies at once; adding more values, or
 * dragging a range, waits until the filter is closed.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { ABSENCE, AGE_BINS, AGE_TOP, cellHist, logBins, type CellSample, type Choices, type Cube, type Recount } from "@/lib/cube";
import { findNodes, leftOut, modeOf, nodeCells, nodeState, noneKey, pick, picked, sortNodes, type FilterNode, type Mode } from "@/lib/filter-tree";
import { clearFilter, filterText, FILTER_GROUPS, setFilters, titleOf, type Edit } from "./Filters";
import { fmt, fmtK, pctText, RangeHist } from "./parts";

const RANGES = new Set(["year", "umi", "genes"]);

/** The share of all cells with a value in the field, or null when the field holds for every cell by construction. */
export function coverage(cube: Cube, atlas: Recount, k: string): number | null {
  if (RANGES.has(k) || !ABSENCE[k]) return null;
  const none = noneKey(cube, k);
  const n = k === "cell_type" ? (atlas.ctOwn[none] ?? 0) : ((atlas.fields[k] ?? []).find((v) => v.key === none)?.cells ?? 0);
  return atlas.cells ? Math.max(0, atlas.cells - n) / atlas.cells : null;
}

const coverWords = (share: number | null) => (share === null ? "Applies to every cell" : share >= 0.995 ? "Every cell has a value" : `Recorded for ${pctText(share)} of cells`);

/** A field of one set of choices copied into another: what a closed filter commits. */
function withField(c: Choices, from: Choices, field: string): Choices {
  const out = { ...c.out };
  if (from.out[field]?.size) out[field] = from.out[field];
  else delete out[field];
  const x = { ...c, out };
  if (field === "development_stage") return { ...x, age: from.age, noAge: from.noAge };
  if (RANGES.has(field)) return { ...x, [field]: from[field as "year"] };
  return x;
}

export interface RailProps {
  cube: Cube | null;
  atlas: Recount | null;
  rc: Recount | null;
  choices: Choices;
  edit: Edit;
  tree: (field: string) => FilterNode[];
  open: string | null;
  setOpen: (field: string | null) => void;
  heading: ReactNode;
  note?: ReactNode;
  hide?: string[];
  loaded: number;
  failed: boolean;
  quality: { sample: CellSample | null; loading: boolean; ok: boolean; max: number; samples: number };
}

export function Rail({ cube, atlas, rc, choices, edit, tree, open, setOpen, heading, note, hide = [], loaded, failed, quality }: RailProps) {
  // values added beyond the first, and ranges, wait here until their filter closes
  const [draft, setDraft] = useState<{ field: string; c: Choices } | null>(null);
  const commit = useRef<() => void>(() => undefined);
  commit.current = () => {
    if (!draft) return;
    const d = draft;
    edit((c) => withField(c, d.c, d.field));
    setDraft(null);
  };
  useEffect(() => {
    if (draft && draft.field !== open) commit.current();
  }, [open, draft]);
  const set = new Set(setFilters(choices));
  const ready = !!(cube && atlas && rc);
  return (
    <nav
      className="rail"
      aria-label="Filters"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(null);
        }
      }}
    >
      <h2 className="rh">{heading}</h2>
      {note && <p className="rn">{note}</p>}
      {FILTER_GROUPS.map((g) => (
        <section key={g.title} className="rg">
          <h3>{g.title}</h3>
          {g.keys
            .filter((k) => !hide.includes(k))
            .map((k) => {
              const share = cube && atlas ? coverage(cube, atlas, k) : null;
              const on = set.has(k);
              const isOpen = open === k;
              const text = on && cube ? filterText(cube, choices, k, rc ?? undefined) : "";
              return (
                <div key={k} className={`rf${on ? " on" : ""}${isOpen ? " open" : ""}`}>
                  <div className="rfh">
                    <button
                      type="button"
                      className="rfn"
                      aria-expanded={isOpen}
                      title={cube && atlas ? coverWords(share) : undefined}
                      style={cube && atlas ? ({ "--share": `${Math.round(100 * (share ?? 1))}%` } as React.CSSProperties) : undefined}
                      onClick={() => setOpen(isOpen ? null : k)}
                    >
                      <ChevronRight className="chev" size={12} aria-hidden="true" />
                      <span className="rfnt">{titleOf(k)}</span>
                    </button>
                    {on && !isOpen && (
                      <button type="button" className="rfx" aria-label={`Clear ${titleOf(k).toLowerCase()}`} onClick={() => edit((c) => clearFilter(c, k))}>
                        clear
                      </button>
                    )}
                  </div>
                  {on && !isOpen && (
                    <button type="button" className="rfv" title={text} onClick={() => setOpen(k)}>
                      {text}
                    </button>
                  )}
                  {isOpen &&
                    (ready ? (
                      <Body
                        field={k}
                        cube={cube!}
                        atlas={atlas!}
                        rc={rc!}
                        choices={draft?.field === k ? draft.c : choices}
                        pending={draft?.field === k}
                        apply={(f) => edit(f)}
                        stage={(f) => setDraft((d) => ({ field: k, c: f(d?.field === k ? d.c : choices) }))}
                        close={() => setOpen(null)}
                        tree={tree}
                        quality={quality}
                      />
                    ) : (
                      <p className="rnote">{failed ? "The filters need the atlas, which did not load." : `Loading the values · ${Math.round(loaded * 100)}%`}</p>
                    ))}
                </div>
              );
            })}
        </section>
      ))}
    </nav>
  );
}

interface BodyProps {
  field: string;
  cube: Cube;
  atlas: Recount;
  rc: Recount;
  choices: Choices;
  /** something is waiting for the filter to close */
  pending: boolean;
  /** change the choices now */
  apply: Edit;
  /** change the choices when the filter closes */
  stage: Edit;
  close: () => void;
  tree: (field: string) => FilterNode[];
  quality: RailProps["quality"];
}

function Body(p: BodyProps) {
  const { field } = p;
  const waiting = p.pending && (
    <p className="rnote">
      Applies when you close this filter.{" "}
      <button type="button" className="lnk" onClick={p.close}>
        Apply now
      </button>
    </p>
  );
  if (field === "year") return <YearRange {...p} waiting={waiting} />;
  if (field === "umi" || field === "genes") return <QualityRange which={field} {...p} waiting={waiting} />;
  return <Values {...p} waiting={waiting} />;
}

/** Rows shown at a level before "Show all". */
const FEW = 12;

function Values({ field, cube, atlas, rc, choices, pending, apply, stage, tree: treeOf, waiting }: BodyProps & { waiting: ReactNode }) {
  const tree = treeOf(field);
  const out = choices.out[field];
  const [mode, setMode] = useState<Mode>(() => modeOf(cube, field, out) ?? "keep");
  const sel = useMemo(() => picked(cube, field, out, mode), [cube, field, out, mode]);
  const count = useMemo(() => nodeCells(field, rc), [field, rc]);
  // the values opened to show what is under them, and the levels listed in full
  const [exp, setExp] = useState<ReadonlySet<string>>(new Set());
  const [more, setMore] = useState<ReadonlySet<string>>(new Set());
  const toggle = (set: ReadonlySet<string>, id: string) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  };
  const [find, setFind] = useState("");
  const to = (next: ReadonlySet<number>, m: Mode = mode) => (c: Choices) => ({ ...c, out: { ...c.out, [field]: leftOut(cube, field, next, m) } });
  // one value, at once; a second click on the only value clears it
  const one = (n: FilterNode) => {
    if (pending) return stage(to(pick(sel, n)));
    const only = sel.size === n.keys.length && n.keys.every((k) => sel.has(k));
    apply(to(only ? new Set() : new Set(n.keys), only ? mode : "keep"));
    if (!only) setMode("keep");
  };
  const also = (n: FilterNode) => stage(to(pick(sel, n)));
  const flip = () => {
    const m: Mode = mode === "keep" ? "drop" : "keep";
    setMode(m);
    apply(to(sel, m));
  };
  const visibleOf = (xs: FilterNode[]) => sortNodes(xs, "most").filter((n) => count(n) > 0 || nodeState(sel, n) !== "off");
  const shown = visibleOf(tree);
  const hits = find.trim() ? findNodes(tree, find, 30) : [];
  const total = Math.max(1, rc.cells);
  /** One value at its depth in the tree, then, when it is open, the values under it, one step further in. */
  const row = (n: FilterNode, depth: number, sub?: string, deep = true): ReactNode => {
    const st = nodeState(sel, n);
    const cells = count(n);
    const opens = deep && n.kids.length > 0;
    const isOpen = opens && exp.has(n.id);
    const kids = isOpen ? visibleOf(n.kids) : [];
    const listed = more.has(n.id) ? kids : kids.slice(0, FEW);
    return (
      <Fragment key={n.id}>
        <li className={`rval${st !== "off" ? " on" : ""}${mode === "drop" && st !== "off" ? " drop" : ""}${n.none ? " nr" : ""}`} style={{ "--d": depth } as React.CSSProperties}>
          {opens ? (
            <button type="button" className="rvalo" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} what is under ${n.label}`} onClick={() => setExp(toggle(exp, n.id))}>
              <ChevronRight className="chev" size={12} aria-hidden="true" />
            </button>
          ) : (
            <span className="rvalo" aria-hidden="true" />
          )}
          <button type="button" className="rvall" aria-pressed={st === "on"} title={`${n.label} · ${fmt(cells)} cells`} style={{ "--share": `${Math.min(100, (100 * cells) / total)}%` } as React.CSSProperties} onClick={() => one(n)}>
            <span className="rvalt">
              {n.label}
              {sub && <small>{sub}</small>}
            </span>
            <span className="rvalc">{fmtK(cells)}</span>
          </button>
          <button type="button" className="rvala" title={`Add ${n.label} to the values picked`} aria-label={`Also ${n.label}`} onClick={() => also(n)}>
            +
          </button>
        </li>
        {listed.map((k) => row(k, depth + 1))}
        {kids.length > FEW && (
          <li className="rval" style={{ "--d": depth + 1 } as React.CSSProperties}>
            <span className="rvalo" aria-hidden="true" />
            <button type="button" className="lnk rmore" onClick={() => setMore(toggle(more, n.id))}>
              {more.has(n.id) ? "Show fewer" : `Show all ${fmt(kids.length)}`}
            </button>
          </li>
        )}
      </Fragment>
    );
  };
  const age = field === "development_stage";
  return (
    <div className="rb">
      {age && <AgeRange atlas={atlas} rc={rc} choices={choices} stage={stage} />}
      {(tree.length > FEW || tree.some((n) => n.kids.length)) && (
        <input
          className="rfind"
          placeholder={`Find a ${field === "development_stage" ? "stage" : titleOf(field).toLowerCase()}`}
          aria-label={`Find a value of ${titleOf(field).toLowerCase()}`}
          value={find}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits[0]) {
              e.preventDefault();
              one(hits[0].node);
            }
            if (e.key === "Escape" && find) {
              e.preventDefault();
              e.stopPropagation();
              setFind("");
            }
          }}
        />
      )}
      <ul className="rvals">
        {find.trim()
          ? hits.map((h) => row(h.node, 0, h.above.map((a) => a.label).slice(-1)[0], false))
          : (more.has("") ? shown : shown.slice(0, FEW)).map((n) => row(n, 0))}
      </ul>
      {find.trim() && !hits.length && <p className="rnote">None match “{find.trim()}”.</p>}
      {!find.trim() && shown.length > FEW && (
        <button type="button" className="lnk rmore" onClick={() => setMore(toggle(more, ""))}>
          {more.has("") ? "Show fewer" : `Show all ${fmt(shown.length)}`}
        </button>
      )}
      {!tree.length && <p className="rnote">The atlas holds no values for this yet.</p>}
      {sel.size > 0 && !pending && (
        <p className="rnote">
          {mode === "drop" ? "These are left out; cells with nothing stated stay. " : ""}
          <button type="button" className="lnk" onClick={flip}>
            {mode === "keep" ? "Leave these out instead" : "Keep these instead"}
          </button>
        </p>
      )}
      {waiting}
    </div>
  );
}

function AgeRange({ atlas, rc, choices, stage }: { atlas: Recount; rc: Recount; choices: Choices; stage: Edit }) {
  return (
    <div className="rrange">
      <p className="rnote">Drag for an age range. Known for {fmtK(rc.age.known)} of these cells.</p>
      <RangeHist
        edges={[...AGE_BINS.map((b) => b.lo), AGE_TOP]}
        labels={AGE_BINS.map((b) => b.label)}
        cells={rc.age.cells}
        max={Math.max(1, ...atlas.age.cells)}
        range={choices.age}
        onRange={(r) => stage((c) => ({ ...c, age: r, noAge: r ? (c.age ? c.noAge : true) : false }))}
      />
    </div>
  );
}

function YearRange({ rc, atlas, choices, stage, apply, waiting }: BodyProps & { waiting: ReactNode }) {
  const y = rc.year;
  const years = (r: [number, number]): [number, number] => [Math.round(r[0]), Math.floor(r[1] + 1e-6)];
  return (
    <div className="rb rrange">
      <p className="rnote">{choices.year ? (choices.year[0] === choices.year[1] ? choices.year[0] : `${choices.year[0]} to ${choices.year[1]}`) : "The year GEO made the study public."}</p>
      <RangeHist edges={[...y.lo, y.max]} labels={y.lo.map(String)} cells={y.cells} height={48} max={Math.max(1, ...atlas.year.cells)} range={choices.year} onRange={(r) => stage((c) => ({ ...c, year: r ? years(r) : null }))} />
      {choices.year && (
        <button type="button" className="lnk rmore" onClick={() => apply((c) => ({ ...c, year: null }))}>
          Any year
        </button>
      )}
      {waiting}
    </div>
  );
}

const UMI_EDGES = logBins(100, 200000, 30);
const GENE_EDGES = logBins(50, 15000, 30);
const compact = (v: number) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : String(Math.round(v)));

function QualityRange({ which, cube, rc, choices, stage, quality: q, waiting }: BodyProps & { which: "umi" | "genes"; waiting: ReactNode }) {
  const edges = which === "umi" ? UMI_EDGES : GENE_EDGES;
  const hist = useMemo(() => (q.sample ? cellHist(cube, q.sample, rc, { ...choices, umi: null, genes: null }, which, edges) : []), [cube, q.sample, rc, choices, which, edges]);
  if (!q.ok) return <p className="rnote">This filter opens when {fmt(q.max)} samples or fewer are left, because it reads each cell. There are {fmt(q.samples)} now.</p>;
  return (
    <div className="rb rrange">
      <p className="rnote">{which === "umi" ? "Molecules counted in a cell, over all genes." : "Genes with at least one count in a cell."}</p>
      <RangeHist edges={edges} cells={hist} range={choices[which]} onRange={(r) => stage((c) => ({ ...c, [which]: r }))} loading={q.loading || !q.sample} height={48} fmtEdge={compact} />
      {waiting}
    </div>
  );
}
