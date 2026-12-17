/**
 * The filter bar of the search page: a pill for each filter, a panel under the pill with its values (side-by-side columns where the
 * values have groups, a grid where they do not), and a panel of every filter. Boxes start empty: picking a value keeps only that value,
 * picking more adds to it. The same pills and panels set the groups of a comparison (./Contrasts.tsx).
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { describeFields } from "@/lib/choices";
import { ABSENCE, AGE_BINS, AGE_TOP, ageText, cellHist, FIELDS, logBins, noChoices, type CellSample, type Choices, type Cube, type Recount } from "@/lib/cube";
import { findNodes, leftOut, modeOf, nodeCells, nodeState, noneKey, openPath, pick, picked, RANKED, sortNodes, type FilterNode, type Mode } from "@/lib/filter-tree";
import { SORTS, type SortBy } from "@/lib/levels";
import { Check, coverText, fmt, fmtK, Num, pctText, Q, RangeHist } from "./parts";

export type Edit = (f: (c: Choices) => Choices) => void;

// ── the filters ─────────────────────────────────────────────────────────────

/** Names that say more than the field's own, where the field stands on its own in a bar. */
const TITLES: Record<string, string> = {
  development_stage: "Age and stage",
  donor_status: "Donor status",
  perturbation: "Perturbed or control",
  perturbation_type: "Perturbation type",
  perturbation_agent: "Perturbation agent",
  perturbation_role: "Kind of control",
  year: "Year",
  umi: "UMIs per cell",
  genes: "Genes per cell",
  studies: "Studies",
  keep: "Samples",
  age: "Age",
};
/** Shorter names for the bar, where every pill competes for one line. */
const SHORT: Record<string, string> = { development_stage: "Age", perturbation: "Perturbation" };
export const barTitle = (key: string): string => SHORT[key] ?? titleOf(key);
export const titleOf = (key: string): string => TITLES[key] ?? FIELDS.find((f) => f.key === key)?.title ?? key;

/** Every filter, by what it describes. Organ, assay family and chemistry are levels of Tissue and Assay, so they show when something set them. */
export const FILTER_GROUPS: { title: string; keys: string[] }[] = [
  { title: "Donor", keys: ["organism", "disease", "donor_status", "sex", "development_stage", "ancestry", "donor_ancestry"] },
  { title: "Cells and sample", keys: ["cell_type", "tissue", "sample_source", "sorted", "cell_line", "tumor_sample_type", "sampled_site_condition"] },
  { title: "Perturbation", keys: ["perturbation", "perturbation_type", "perturbation_agent", "perturbation_role", "perturbation_dose", "perturbation_duration", "time_point", "genotype"] },
  { title: "Assay and quality", keys: ["assay", "suspension_type", "genes", "umi", "sample_size"] },
  { title: "Study", keys: ["year", "publication", "also_in"] },
];
/** The filters that always have a pill, the ones asked for most first. */
export const BAR = ["cell_type", "tissue", "disease", "organism", "assay", "sex", "development_stage", "sample_source", "perturbation"];
const ALL = FILTER_GROUPS.flatMap((g) => g.keys);

/** The filter that holds a field: ages sit with the stages. */
export const filterOf = (field: string): string => (field === "age" ? "development_stage" : field);

/** The filters with something set, in the bar's order. */
export function setFilters(c: Choices): string[] {
  const on = new Set<string>();
  for (const [f, s] of Object.entries(c.out)) if (s.size) on.add(f);
  if (c.age || c.noAge) on.add("development_stage");
  for (const k of ["year", "umi", "genes", "keep"] as const) if (c[k]) on.add(k);
  if (c.studies.size) on.add("studies");
  const order = [...BAR, ...ALL];
  return [...on].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
}

/** A filter back to any. */
export function clearFilter(c: Choices, key: string): Choices {
  const out = { ...c.out };
  delete out[key];
  const x = { ...c, out };
  if (key === "development_stage") return { ...x, age: null, noAge: false };
  if (key === "studies") return { ...x, studies: new Set() };
  if (key === "year" || key === "umi" || key === "genes" || key === "keep") return { ...x, [key]: null };
  return x;
}

const span = ([a, b]: [number, number]) => (b >= 1e8 ? `${fmt(a)} and over` : `${fmt(a)} to ${fmt(b)}`);

/** What a filter is set to, in a few words; empty when it is not set. */
export function filterText(cube: Cube, c: Choices, key: string, rc?: Recount): string {
  if (key === "umi" || key === "genes") return c[key] ? span(c[key]!) : "";
  const words = describeFields(cube, c, 2, rc).filter((w) => filterOf(w.key) === key);
  if (words.length && key !== "development_stage" && key !== "keep" && key !== "studies" && key !== "year" && modeOf(cube, key, c.out[key]) === "drop" && !words[0].text.startsWith("not ")) {
    const out = describeFields(cube, { ...c, out: { [key]: leftOut(cube, key, c.out[key], "keep") }, age: null, year: null, keep: null, studies: new Set() }, 2, rc);
    if (out[0]) return `not ${out[0].text}`;
  }
  return words.map((w) => w.text).join(", ");
}

// ── pills ───────────────────────────────────────────────────────────────────

export function Pill({ id, title, text, open, tone, onOpen, onClear, label }: { id: string; title: string; text?: string; open?: boolean; tone?: "a" | "b"; onOpen: () => void; onClear?: () => void; /** the whole text, when the title is not enough */ label?: string }) {
  return (
    <span className={`pill${text ? " on" : ""}${open ? " open" : ""}${tone === "b" ? " pb" : ""}`} data-pill={id}>
      <button type="button" className="pt" aria-haspopup="dialog" aria-expanded={!!open} title={text ? `${title}: ${text}` : undefined} onClick={onOpen}>
        {text ? (
          <>
            {title}: <b>{text}</b>
          </>
        ) : (
          <>
            {label ?? title} <ChevronDown size={14} aria-hidden="true" />
          </>
        )}
      </button>
      {text && onClear && (
        <button type="button" className="px" aria-label={`Clear ${title.toLowerCase()}`} onClick={onClear}>
          <X size={13} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

// ── the panel under a pill ──────────────────────────────────────────────────

const phone = () => typeof window !== "undefined" && !!window.matchMedia?.("(max-width:760px)").matches;

/** A panel under the pill it belongs to, inside `frame`. On a phone it fills the screen. Escape or a click outside closes it. */
export function Popover({ anchor, frame, width, label, onClose, children }: { anchor: string; frame: RefObject<HTMLElement>; width: number; label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const f = frame.current;
      const p = f?.querySelector<HTMLElement>(`[data-pill="${anchor}"]`);
      if (!f || !p) return;
      const fr = f.getBoundingClientRect();
      const pr = p.getBoundingClientRect();
      const w = Math.min(width, fr.width);
      setAt({ width: w, left: Math.max(0, Math.min(pr.left - fr.left, fr.width - w)), top: pr.bottom - fr.top + 8 });
    };
    place();
    window.addEventListener("resize", place);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (frame.current) ro?.observe(frame.current);
    return () => {
      window.removeEventListener("resize", place);
      ro?.disconnect();
    };
  }, [anchor, frame, width]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!phone()) box.current?.querySelector<HTMLElement>("input.pf, [role=checkbox]")?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      close.current();
      frame.current?.querySelector<HTMLElement>(`[data-pill="${anchor}"] .pt`)?.focus();
    };
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      // a click that redraws the panel takes its own target out of the page: that is not a click outside
      if (!t.isConnected || box.current?.contains(t) || t.closest("[data-pill]")) return;
      close.current();
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down);
    };
  }, [anchor, frame]);
  return (
    <div ref={box} className="fpop" role="dialog" aria-label={label} style={at ? { left: at.left, top: at.top, width: at.width } : { visibility: "hidden" }}>
      {children}
    </div>
  );
}

export interface PanelProps {
  cube: Cube;
  /** the whole atlas, nothing chosen */
  atlas: Recount;
  /** the counts with the choices as they are */
  rc: Recount;
  /** the choices this panel sets: the bar's, or one group's of a comparison */
  choices: Choices;
  edit: Edit;
  tree: (field: string) => FilterNode[];
  onClose: () => void;
  onBack?: () => void;
  /** filters this panel cannot set (one group of a comparison cannot have its own range of UMIs or genes) */
  hide?: string[];
  quality: { sample: CellSample | null; loading: boolean; ok: boolean; max: number; samples: number };
}

/** One filter's panel. */
export function FilterPanel({ field, ...p }: PanelProps & { field: string }) {
  const body =
    field === "year" ? (
      <YearBody {...p} />
    ) : field === "umi" || field === "genes" ? (
      <QualityBody which={field} {...p} />
    ) : (
      <ValuesBody key={field} field={field} {...p} />
    );
  return body;
}

/** How wide a filter's panel is. */
export const panelWidth = (field: string, tree: FilterNode[]): number => {
  if (field === "more") return 1400;
  if (field === "year" || field === "umi" || field === "genes") return 460;
  const n = tree.length;
  return tree.some((x) => x.kids.length) ? 920 : n > 24 ? 820 : n > 10 ? 620 : 380;
};

function Head({ title, onBack, onClose, children }: { title: string; onBack?: () => void; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="fph">
      <div className="fpt">
        {onBack && (
          <button type="button" className="ibtn" onClick={onBack} aria-label="All filters">
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
        )}
        <h2>{title}</h2>
        <button type="button" className="ibtn x" onClick={onClose} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {children}
    </div>
  );
}

function Foot({ note, cells, onClear, onClose, children }: { note?: ReactNode; cells: number; onClear?: () => void; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="fpf">
      <span className="note">{note}</span>
      {children}
      {onClear && (
        <button type="button" className="lnk" onClick={onClear}>
          Clear
        </button>
      )}
      <button type="button" className="bt k" onClick={onClose}>
        {onClear ? (
          <span>
            Show <Num value={cells} /> cells
          </span>
        ) : (
          "Done"
        )}
      </button>
    </div>
  );
}

/** Arrow keys move between the boxes of a list. */
function arrows(e: React.KeyboardEvent<HTMLElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const here = (e.target as HTMLElement).closest<HTMLElement>(".fcol, .fgrid");
  if (!here || !(e.target as HTMLElement).matches("[role=checkbox]")) return;
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    const cols = [...e.currentTarget.querySelectorAll<HTMLElement>(".fcol")];
    const i = cols.indexOf(here);
    if (i < 0) return;
    if (e.key === "ArrowRight") (e.target as HTMLElement).closest(".fr")?.querySelector<HTMLElement>(".fo")?.click();
    const to = e.key === "ArrowRight" ? i + 1 : i - 1;
    e.preventDefault();
    const root = e.currentTarget;
    requestAnimationFrame(() => {
      const c = root.querySelectorAll<HTMLElement>(".fcol")[to];
      (c?.querySelector<HTMLElement>(".fr.at [role=checkbox]") ?? c?.querySelector<HTMLElement>("[role=checkbox]"))?.focus();
    });
    return;
  }
  const all = [...here.querySelectorAll<HTMLElement>("[role=checkbox]")];
  const i = all.indexOf(e.target as HTMLElement);
  e.preventDefault();
  all[e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
}

function NodeRow({ n, cells, state, drop, at, sub, onPick, onOpen }: { n: FilterNode; cells: number; state: "on" | "off" | "some"; drop: boolean; at?: boolean; sub?: string; onPick: () => void; onOpen?: () => void }) {
  return (
    <div className={`fr${state === "off" ? "" : " on"}${drop ? " drop" : ""}${at ? " at" : ""}${cells > 0 ? "" : " z"}${n.none ? " nr" : ""}`}>
      <button type="button" role="checkbox" aria-checked={state === "on" ? true : state === "some" ? "mixed" : false} className="fk" title={`${n.label} · ${fmt(cells)} cells${n.curie && /^[A-Za-z][\w]*:/.test(n.curie) ? ` · ${n.curie}` : ""}`} onClick={onPick}>
        <Check state={state} />
        <span className="fl">
          {n.label}
          {sub && <small>{sub}</small>}
        </span>
        <span className="fn">{fmtK(cells)}</span>
      </button>
      {onOpen ? (
        <button type="button" className="fo" tabIndex={-1} aria-expanded={!!at} aria-label={`Show what is under ${n.label}`} onClick={onOpen}>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      ) : (
        <span className="fo" aria-hidden="true" />
      )}
    </div>
  );
}

/** Rows drawn at once in a long flat list; the find box reaches the rest. */
const MAX_FLAT = 240;

function ValuesBody({ field, cube, atlas, rc, choices, edit, tree: treeOf, onClose, onBack }: PanelProps & { field: string }) {
  const tree = treeOf(field);
  const id = useId();
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<SortBy>("most");
  const [zeros, setZeros] = useState(false);
  const out = choices.out[field];
  // the way a panel reads is kept while it is open, so the boxes do not turn over under a click
  const [mode, setMode] = useState<Mode>(() => modeOf(cube, field, out) ?? "keep");
  const sel = useMemo(() => picked(cube, field, out, mode), [cube, field, out, mode]);
  const [path, setPath] = useState<string[]>(() => openPath(tree, sel));
  const count = useMemo(() => nodeCells(field, rc), [field, rc]);
  const set = (next: ReadonlySet<number>, m: Mode = mode) => edit((c) => ({ ...c, out: { ...c.out, [field]: leftOut(cube, field, next, m) } }));
  const flip = () => {
    const m: Mode = mode === "keep" ? "drop" : "keep";
    setMode(m);
    set(sel, m);
  };
  const grouped = tree.some((n) => n.kids.length);
  const ranked = RANKED.has(field);
  const cols = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = cols.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollTo?.({ left: el.scrollWidth, behavior: "smooth" });
  }, [path.length]);

  const columns: { nodes: FilterNode[]; title: string | null; depth: number }[] = [];
  if (grouped) {
    let level: FilterNode[] = tree;
    let title: string | null = null;
    for (let d = 0; ; d++) {
      columns.push({ nodes: level, title, depth: d });
      const next: FilterNode | undefined = level.find((n) => n.id === path[d] && n.kids.length);
      if (!next) break;
      level = next.kids;
      title = next.label;
    }
  }
  const row = (n: FilterNode, depth: number, sub?: string) => (
    <NodeRow
      key={n.id}
      n={n}
      cells={count(n)}
      state={nodeState(sel, n)}
      drop={mode === "drop"}
      at={path[depth] === n.id}
      sub={sub}
      onPick={() => {
        set(pick(sel, n));
        if (n.kids.length && !sub && !phone()) setPath([...path.slice(0, depth), n.id]);
      }}
      onOpen={n.kids.length && !sub ? () => setPath([...path.slice(0, depth), n.id]) : undefined}
    />
  );
  const shown = (ns: FilterNode[]) => sortNodes(ns, sort).filter((n) => zeros || count(n) > 0 || nodeState(sel, n) !== "off");
  const list = (ns: FilterNode[], depth: number) => {
    const xs = shown(ns);
    const away = ns.length - sortNodes(ns, sort).filter((n) => count(n) > 0 || nodeState(sel, n) !== "off").length;
    const cut = grouped ? xs : xs.slice(0, MAX_FLAT);
    return (
      <>
        {cut.map((n) => row(n, depth))}
        {xs.length > cut.length && <p className="fnone">{fmt(xs.length - cut.length)} more: use the find box.</p>}
        {away > 0 && (
          <button type="button" className="fz" aria-expanded={zeros} onClick={() => setZeros((z) => !z)}>
            {zeros ? "Hide" : "Show"} {fmt(away)} with no cells here
          </button>
        )}
        {!ns.length && <p className="fnone">The atlas holds no values for this yet.</p>}
      </>
    );
  };
  const hits = useMemo(() => (find.trim() ? findNodes(tree, find) : []), [tree, find]);
  const title = titleOf(field);
  const noun = field === "development_stage" ? "stage" : title.toLowerCase();
  const spec = FIELDS.find((f) => f.key === field);
  const long = grouped || tree.length > 10;
  const none = tree.find((n) => n.none) ?? null;
  const nk = noneKey(cube, field);
  const missing = none ? none.atlas : field === "cell_type" ? (atlas.ctOwn[nk] ?? 0) : 0;
  const cover = coverText(field, missing, atlas.cells);
  return (
    <>
      <Head title={title} onBack={onBack} onClose={onClose}>
        {field === "development_stage" && <AgeChart rc={rc} atlas={atlas} choices={choices} edit={edit} />}
        {long && (
          <div className="ftools">
            <label className="pfw">
              <Search size={15} aria-hidden="true" />
              <input
                className="pf"
                placeholder={`Find a ${noun}, synonym or id`}
                aria-label={`Find a ${noun}`}
                value={find}
                onChange={(e) => setFind(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && hits[0]) {
                    e.preventDefault();
                    set(pick(sel, hits[0].node));
                  }
                  if (e.key === "Escape" && find) {
                    e.preventDefault();
                    setFind("");
                  }
                }}
              />
            </label>
            {!ranked && (
              <select className="srt" aria-label={`Order of ${title.toLowerCase()}`} value={sort} onChange={(e) => setSort(e.target.value as SortBy)}>
                {SORTS.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        {sel.size > 0 && mode === "drop" && <p className="fmode">These are left out. Everything else stays, with the cells where it is not stated.</p>}
      </Head>
      <div className="fbody" id={id} onKeyDown={arrows}>
        {find.trim() ? (
          <div className={`fgrid${hits.length > 8 ? " wide" : ""}`} role="group" aria-label="Found">
            {hits.map((h) => row(h.node, -1, [h.via && h.via.toLowerCase() !== h.node.label.toLowerCase() ? `matches “${h.via}”` : "", h.above.map((a) => a.label).slice(-2).join(" › ") || (h.node.kids.length ? `all ${h.node.keys.length} values` : "")].filter(Boolean).join(" · ") || " "))}
            {!hits.length && <p className="fnone">None match “{find.trim()}”.</p>}
          </div>
        ) : grouped ? (
          <div className="fcols" ref={cols}>
            {columns.map((c, i) => (
              <div key={i} className={`fcol${i === columns.length - 1 ? " last" : ""}`} role="group" aria-label={c.title ?? title}>
                {c.title && (
                  <button type="button" className="fback" onClick={() => setPath(path.slice(0, i - 1))}>
                    <ChevronLeft size={15} aria-hidden="true" /> {c.title}
                  </button>
                )}
                {list(c.nodes, c.depth)}
              </div>
            ))}
            {columns.length === 1 && <p className="fhelp">Open a row with › to see what is in it.</p>}
          </div>
        ) : (
          <div className={`fgrid${tree.length > 10 ? " wide" : ""}`} role="group" aria-label={title}>
            {list(tree, 0)}
          </div>
        )}
      </div>
      <Foot
        cells={rc.cells}
        onClose={onClose}
        onClear={out?.size || (field === "development_stage" && (choices.age || choices.noAge)) ? () => edit((c) => clearFilter(c, field)) : undefined}
        note={
          <>
            {cover ? `${cover[0].toUpperCase()}${cover.slice(1)}` : "Known for every cell"}
            {spec ? `, ${spec.source}` : ""}
            {spec && <Q to={spec.doc} title={`How ${title.toLowerCase()} is recorded`} />}
          </>
        }
      >
        {sel.size > 0 && (
          <button type="button" className="lnk" onClick={flip}>
            {mode === "keep" ? "Leave these out instead" : "Keep these instead"}
          </button>
        )}
      </Foot>
    </>
  );
}

/** Donor age as a chart to drag a range over, conception to old age, above the stages. */
function AgeChart({ rc, atlas, choices, edit }: { rc: Recount; atlas: Recount; choices: Choices; edit: Edit }) {
  const [draft, setDraft] = useState<[number, number] | null>(null);
  const shown = draft ?? choices.age;
  return (
    <div className="agechart" role="group" aria-label="Age">
      <p className="sub">
        {shown ? <b>{ageText(shown)}</b> : <>Drag to set an age range, from conception to old age. Known for {fmtK(rc.age.known)} of these cells.</>}
        {(choices.age || choices.noAge) && (
          <label>
            <input type="checkbox" className="ck" checked={!choices.noAge} onChange={() => edit((c) => ({ ...c, noAge: !c.noAge }))} /> also keep cells with no age stated ({fmtK(rc.age.unknown)})
          </label>
        )}
      </p>
      <RangeHist
        edges={[...AGE_BINS.map((b) => b.lo), AGE_TOP]}
        labels={AGE_BINS.map((b) => b.label)}
        cells={rc.age.cells}
        max={Math.max(1, ...atlas.age.cells)}
        range={choices.age}
        onDraft={setDraft}
        // an age range asks for donors of that age: samples with none stated are left out unless asked for
        onRange={(r) => edit((c) => ({ ...c, age: r, noAge: r ? (c.age ? c.noAge : true) : false }))}
      />
    </div>
  );
}

function YearBody({ rc, atlas, choices, edit, onClose, onBack }: PanelProps) {
  const [draft, setDraft] = useState<[number, number] | null>(null);
  const y = rc.year;
  const years = (r: [number, number]): [number, number] => [Math.round(r[0]), Math.floor(r[1] + 1e-6)];
  const shown = draft ? years(draft) : choices.year;
  return (
    <>
      <Head title="Year" onBack={onBack} onClose={onClose} />
      <div className="fbody pad">
        <p className="sub">{shown ? <b>{shown[0] === shown[1] ? shown[0] : `${shown[0]} to ${shown[1]}`}</b> : <>The year GEO made the study public.</>}</p>
        <RangeHist edges={[...y.lo, y.max]} labels={y.lo.map(String)} cells={y.cells} height={64} max={Math.max(1, ...atlas.year.cells)} range={choices.year} onDraft={setDraft} onRange={(r) => edit((c) => ({ ...c, year: r ? years(r) : null }))} />
      </div>
      <Foot cells={rc.cells} onClose={onClose} onClear={choices.year ? () => edit((c) => ({ ...c, year: null })) : undefined} note={<>From GEO<Q to="/docs/labels#year" title="How the year is recorded" /></>} />
    </>
  );
}

const UMI_EDGES = logBins(100, 200000, 30);
const GENE_EDGES = logBins(50, 15000, 30);
const compact = (v: number) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : String(Math.round(v)));

/** UMIs or genes per cell, over a sample of the selection's cells. */
function QualityBody({ which, cube, rc, choices, edit, onClose, onBack, quality: q }: PanelProps & { which: "umi" | "genes" }) {
  const edges = which === "umi" ? UMI_EDGES : GENE_EDGES;
  const range = choices[which];
  const hist = useMemo(() => (q.sample ? cellHist(cube, q.sample, rc, { ...choices, umi: null, genes: null }, which, edges) : []), [cube, q.sample, rc, choices, which, edges]);
  return (
    <>
      <Head title={titleOf(which)} onBack={onBack} onClose={onClose} />
      <div className="fbody pad">
        {q.ok ? (
          <>
            <p className="sub">{range ? <b>{span(range)}</b> : which === "umi" ? "Molecules counted in a cell, over all genes." : "Genes with at least one count in a cell."}</p>
            <RangeHist edges={edges} cells={hist} range={range} onRange={(r) => edit((c) => ({ ...c, [which]: r }))} loading={q.loading || !q.sample} height={64} fmtEdge={compact} />
          </>
        ) : (
          <p className="sub">
            This filter opens when {fmt(q.max)} samples or fewer are left, because it reads each cell. There are {fmt(q.samples)} now.
          </p>
        )}
      </div>
      <Foot cells={rc.cells} onClose={onClose} onClear={range ? () => edit((c) => ({ ...c, [which]: null })) : undefined} note={cube.qcBasis === "exact" ? "Counted exactly" : cube.qcBasis === "estimate" ? "Estimated, exact count on its way" : q.sample ? `Drawn from ${fmt(q.sample.s.length)} sampled cells` : ""} />
    </>
  );
}

// ── every filter ────────────────────────────────────────────────────────────

/** Every filter in four groups, with a box that searches the values of all of them. */
export function AllFilters({ cube, atlas, rc, choices, edit, tree, onClose, onField, hide = [], note }: PanelProps & { onField: (field: string) => void; note?: string }) {
  const [find, setFind] = useState("");
  const f = find.trim();
  const found = useMemo(() => {
    if (f.length < 2) return [];
    return ALL.filter((k) => k !== "year" && k !== "umi" && k !== "genes")
      .flatMap((k) => findNodes(tree(k), f, 12).map((h) => ({ field: k, ...h })))
      .sort((a, b) => Math.floor(a.rank) - Math.floor(b.rank) || b.node.atlas - a.node.atlas)
      .slice(0, 40);
  }, [f, tree]);
  const cover = (k: string): string => {
    if (k === "year" || k === "umi" || k === "genes") return "any";
    const n = k === "cell_type" ? (atlas.ctOwn[noneKey(cube, k)] ?? 0) : ((atlas.fields[k] ?? []).find((v) => v.key === noneKey(cube, k))?.cells ?? 0);
    return n > 0.005 * atlas.cells && ABSENCE[k] ? `${pctText((atlas.cells - n) / atlas.cells)} of cells` : "any";
  };
  const also = setFilters(choices).filter((k) => !ALL.includes(k));
  return (
    <>
      <Head title="All filters" onClose={onClose}>
        <div className="ftools">
          <label className="pfw">
            <Search size={15} aria-hidden="true" />
            <input className="pf" placeholder="Search every filter, such as “female”, “10x 5'” or “HeLa”" aria-label="Search every filter" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === "Escape" && find && (e.preventDefault(), setFind(""))} />
          </label>
        </div>
      </Head>
      <div className="fbody" onKeyDown={arrows}>
        {f.length >= 2 ? (
          <div className="fgrid wide" role="group" aria-label="Found">
            {found.map((h) => {
              const mode = modeOf(cube, h.field, choices.out[h.field]) ?? "keep";
              const sel = picked(cube, h.field, choices.out[h.field], mode);
              return (
                <NodeRow
                  key={`${h.field}/${h.node.id}`}
                  n={h.node}
                  cells={nodeCells(h.field, rc)(h.node)}
                  state={nodeState(sel, h.node)}
                  drop={mode === "drop"}
                  sub={[titleOf(h.field), ...h.above.slice(-1).map((a) => a.label)].join(" › ")}
                  onPick={() => edit((c) => ({ ...c, out: { ...c.out, [h.field]: leftOut(cube, h.field, pick(sel, h.node), mode) } }))}
                />
              );
            })}
            {!found.length && <p className="fnone">No filter has a value like “{f}”.</p>}
          </div>
        ) : (
          <div className="fall">
            {FILTER_GROUPS.map((g, gi) => (
              <section key={g.title}>
                <h3>{g.title}</h3>
                {[...g.keys.filter((k) => !hide.includes(k)), ...(gi === 3 ? also.filter((k) => k !== "keep" && k !== "studies") : [])].map((k) => {
                  const text = filterText(cube, choices, k, rc);
                  return (
                    <button key={k} type="button" className={text ? "on" : ""} onClick={() => onField(k)}>
                      <span>{titleOf(k)}</span>
                      <i title={text || undefined}>{text || cover(k)}</i>
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
        )}
      </div>
      <Foot cells={rc.cells} onClose={onClose} onClear={setFilters(choices).length ? () => edit(noChoices) : undefined} note={note ?? "A share, such as 16% of cells, is how many cells have the value stated."} />
    </>
  );
}
