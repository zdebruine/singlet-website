/**
 * The studies of the selection: a table whose columns the visitor picks and sorts by, each study opening to its samples
 * (./StudySamples.tsx). With a comparison, each study's samples and cells in group A and in group B, and which studies hold both.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3 } from "lucide-react";
import type { Cube, StudyRow } from "@/lib/cube";
import { perStudy, studyAges, studyGenes, studyValues } from "@/lib/study-facts";
import { Badge } from "./Contrasts";
import { StudySamples, type Counted } from "./StudySamples";
import { Check, fmt, fmtK, Num, Q } from "./parts";

// ── columns ─────────────────────────────────────────────────────────────────

interface Column {
  key: string;
  label: string;
  /** shown until the visitor changes it */
  on: boolean;
  /** a field of the atlas, listed as its values */
  field?: string;
  num?: boolean;
  title?: string;
}

const value = (key: string, label: string, on = false): Column => ({ key, label, on, field: key });
const COLUMNS: Column[] = [
  { key: "title", label: "Title", on: true },
  value("organism", "Species"),
  value("tissue", "Tissue", true),
  value("disease", "Disease", true),
  value("assay", "Assay", true),
  value("cell_type", "Cell types"),
  value("sample_source", "Sample source"),
  value("donor_status", "Donor status"),
  value("sex", "Sex"),
  { key: "age", label: "Age", on: false },
  value("ancestry", "Ancestry"),
  value("donor_ancestry", "Ancestry, as stated"),
  value("perturbation_type", "Perturbation"),
  value("perturbation_agent", "Perturbation agent"),
  value("perturbation_dose", "Dose"),
  value("time_point", "Time point"),
  value("genotype", "Genotype"),
  value("cell_line", "Cell line"),
  value("sorted", "Sorted population"),
  value("tumor_sample_type", "Tumor sample"),
  value("suspension_type", "Cells or nuclei"),
  { key: "genes", label: "Genes per cell", on: false, num: true, title: "The samples' median genes per cell, averaged by their cells" },
  { key: "authors", label: "Authors", on: false },
  { key: "journal", label: "Journal", on: false, title: "Where the paper appeared, linked by its DOI" },
  { key: "pmid", label: "PubMed", on: false },
  { key: "also", label: "Also in", on: false, title: "The CELLxGENE collection made from the same paper" },
  { key: "year", label: "Year", on: false, num: true, title: "The year GEO made the study public" },
  { key: "samples", label: "Samples", on: true, num: true },
  { key: "cells", label: "Cells", on: true, num: true },
];
const SORTABLE = [...COLUMNS].sort((a, b) => Number(b.key === "cells") - Number(a.key === "cells"));
const PREFS = "singlet:find:columns";
const USUAL = COLUMNS.filter((c) => c.on).map((c) => c.key);

function readColumns(): string[] {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(PREFS) ?? "null");
    return Array.isArray(v) ? COLUMNS.filter((c) => v.includes(c.key)).map((c) => c.key) : USUAL;
  } catch {
    return USUAL;
  }
}

function ColumnPicker({ shown, setShown }: { shown: string[]; setShown: (xs: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  const flip = (k: string) => setShown(COLUMNS.filter((c) => (c.key === k) !== shown.includes(c.key)).map((c) => c.key));
  return (
    <div className="colp" ref={box}>
      <button type="button" className="bt sm" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
        <Columns3 size={15} aria-hidden="true" /> Columns
      </button>
      {open && (
        <div className="menu" role="group" aria-label="Columns of the table">
          {COLUMNS.map((c) => (
            <label key={c.key}>
              <input type="checkbox" className="ck" checked={shown.includes(c.key)} onChange={() => flip(c.key)} />
              {c.label}
            </label>
          ))}
          <button type="button" className="lnk" disabled={shown.join() === USUAL.join()} onClick={() => setShown(USUAL)}>
            Back to the usual columns
          </button>
        </div>
      )}
    </div>
  );
}

// ── the table ───────────────────────────────────────────────────────────────

const PAGE_SIZES = [25, 50, 100];
type Tab = "both" | "a" | "b" | "all";
const TABS: [Tab, string][] = [
  ["both", "In both groups"],
  ["a", "In A alone"],
  ["b", "In B alone"],
  ["all", "All"],
];

interface Props {
  cube: Cube | null;
  /** the study rows made when the page was built, until the atlas loads */
  snap: { rows: StudyRow[]; total: number };
  /** one set of cells, or a comparison's two groups */
  sets: Counted[];
  out: ReadonlySet<number>;
  onToggle: (i: number) => void;
  layers: Set<string>;
  gated: () => boolean;
}

/** A study's cells split by group: a short bar, A's share then B's, in the groups' colors. */
function Mix({ a, b }: { a: number; b: number }) {
  const t = a + b;
  if (!t) return <span className="mix" title="No cells in either group" />;
  return (
    <span className="mix" title={`A ${fmt(a)} cells · B ${fmt(b)} cells`} role="img" aria-label={`A ${fmt(a)} cells, B ${fmt(b)} cells`}>
      <i className="ma" style={{ width: `${(100 * a) / t}%` }} />
      <i className="mb" style={{ width: `${(100 * b) / t}%` }} />
    </span>
  );
}

export function StudyTable({ cube, snap, sets, out, onToggle, layers, gated }: Props) {
  const pair = sets.length === 2;
  const [cols, setColsState] = useState<string[]>(USUAL);
  // the visitor's columns, after the first paint so the prerendered page and the browser's agree
  useEffect(() => setColsState(readColumns()), []);
  const setCols = (xs: string[]) => {
    setColsState(xs);
    try {
      window.localStorage.setItem(PREFS, JSON.stringify(xs));
    } catch {
      /* no storage: the choice lasts for this visit */
    }
  };
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: "cells", desc: true });
  const [tab, setTab] = useState<Tab>("both");
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const counts = useMemo(() => (cube ? sets.map((s) => perStudy(cube, s.per)) : []), [cube, sets]);
  // every sample in either group: what the descriptive columns read
  const any = useMemo(() => (!cube || !sets.length ? null : sets.length === 1 ? sets[0].per : Float64Array.from(sets[0].per, (n, i) => n + sets[1].per[i])), [cube, sets]);
  const facts = useMemo(() => {
    const memo = new Map<string, unknown>();
    const get = <T,>(key: string, make: () => T): T => {
      if (!memo.has(key)) memo.set(key, make());
      return memo.get(key) as T;
    };
    return {
      values: (field: string) => get(field, () => (cube && any ? studyValues(cube, field, any, sets.length === 1 ? sets[0].choices : undefined) : new Map<number, string[]>())),
      ages: () => get("age", () => (cube && any ? studyAges(cube, any) : new Map<number, { text: string; lo: number }>())),
      genes: () => get("genes", () => (cube && any ? studyGenes(cube, any) : new Map<number, number>())),
    };
  }, [cube, any, sets]);

  const all = useMemo<StudyRow[]>(() => {
    if (!cube || !counts.length) return snap.rows;
    return cube.w.studies.flatMap((s, i) => {
      const cells = counts.reduce((a, c) => a + c.cells[i], 0);
      if (!cells && !out.has(i)) return [];
      const x = s as typeof s & { pmid?: string | null; authors?: string | null };
      return [{ i, gse: s.gse, title: s.title, year: s.year, pmid: x.pmid ?? null, authors: x.authors ?? null, samples: counts.reduce((a, c) => a + c.samples[i], 0), cells, out: out.has(i) }];
    });
  }, [cube, counts, out, snap]);
  const paper = (i: number) => cube?.w.studies[i] as { journal?: string; doi?: string; cellxgene?: string } | undefined;
  const inTab = useMemo(() => {
    const of = (i: number): Tab => (counts[0].cells[i] > 0 ? (counts[1].cells[i] > 0 ? "both" : "a") : "b");
    const n: Record<Tab, number> = { both: 0, a: 0, b: 0, all: all.length };
    if (pair && cube) for (const r of all) n[of(r.i)]++;
    return { n, of };
  }, [all, counts, pair, cube]);
  // studies with both groups are what a comparison is made from; with none, every study is shown
  const at: Tab = !pair ? "all" : inTab.n[tab] ? tab : "all";
  const rows = useMemo(() => {
    const xs = pair && cube && at !== "all" ? all.filter((r) => inTab.of(r.i) === at) : all;
    const val = (r: StudyRow): string | number | null => {
      const k = sort.key;
      if (k === "cells" || k === "samples") return r[k];
      if (/^[ab]\./.test(k)) return pair && cube ? counts[k[0] === "a" ? 0 : 1][k.slice(2) as "cells" | "samples"][r.i] : r.cells;
      if (k === "study") return Number(r.gse.slice(3));
      if (k === "title" || k === "authors") return r[k] || null;
      if (k === "pmid") return r.pmid ? Number(r.pmid) : null;
      if (k === "year") return r.year;
      if (k === "journal") return paper(r.i)?.journal ?? null;
      if (k === "also") return paper(r.i)?.cellxgene ? "CELLxGENE" : null;
      if (k === "age") return facts.ages().get(r.i)?.lo ?? null;
      if (k === "genes") return facts.genes().get(r.i) ?? null;
      return facts.values(k).get(r.i)?.join(", ") || null;
    };
    const keyed = xs.map((r) => ({ r, v: val(r) }));
    // a study with nothing to say in the column goes last, whichever way it is sorted
    keyed.sort((a, b) => {
      if (a.v === null || b.v === null) return Number(a.v === null) - Number(b.v === null) || b.r.cells - a.r.cells;
      const d = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v), "en", { sensitivity: "base", numeric: true });
      return (sort.desc ? -d : d) || b.r.cells - a.r.cells || (a.r.gse < b.r.gse ? -1 : 1);
    });
    return keyed.map((x) => x.r);
  }, [all, at, pair, inTab, sort, counts, cube, facts]);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const pg = Math.min(page, pages - 1);
  const shown = rows.slice(pg * size, (pg + 1) * size);
  useEffect(() => setPage(0), [size, rows.length, sort, at]);
  const flip = (gse: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(gse)) n.delete(gse);
      else n.add(gse);
      return n;
    });

  const visible = COLUMNS.filter((c) => cols.includes(c.key) && !(pair && (c.key === "samples" || c.key === "cells")));
  const ab = pair && cube ? (["a", "b"] as const) : [];
  const th = (key: string, label: ReactNode, o: { num?: boolean; cls?: string; title?: string } = {}) => {
    const on = sort.key === key;
    return (
      <th key={key} className={`${o.num ? "num " : ""}${o.cls ?? `c-${key}`}`} aria-sort={on ? (sort.desc ? "descending" : "ascending") : undefined} title={o.title}>
        <button type="button" onClick={() => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: !!o.num }))} disabled={!cube}>
          {label}
          {on && (sort.desc ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />)}
        </button>
      </th>
    );
  };
  const cell = (c: Column, r: StudyRow): ReactNode => {
    if (c.key === "title") return <span className="tt" title={r.title ?? undefined}>{r.title ?? ""}</span>;
    if (c.key === "samples") return <span title={fmt(r.samples)}>{fmtK(r.samples)}</span>;
    if (c.key === "cells") return <Num value={r.cells} short />;
    if (c.key === "year") return r.year ?? "";
    if (c.key === "authors") return <span title={r.authors ?? undefined}>{r.authors ?? ""}</span>;
    if (c.key === "pmid")
      return r.pmid ? (
        <a className="u" href={`https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
          {r.pmid}
        </a>
      ) : null;
    if (c.key === "journal" || c.key === "also") {
      const p = paper(r.i);
      const [text, href] = c.key === "also" ? [p?.cellxgene && "CELLxGENE", `https://cellxgene.cziscience.com/collections/${p?.cellxgene}`] : [p?.journal, p?.doi ? `https://doi.org/${p.doi}` : null];
      if (!text) return null;
      return href ? (
        <a className="u" href={href} title={text} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
          {text}
        </a>
      ) : (
        text
      );
    }
    if (c.key === "age") return facts.ages().get(r.i)?.text ?? "";
    if (c.key === "genes") return facts.genes().has(r.i) ? fmt(facts.genes().get(r.i)!) : "";
    const vs = facts.values(c.field!).get(r.i) ?? [];
    return vs.length ? (
      <span title={vs.join(", ")}>
        {vs[0]}
        {vs.length > 1 && <i> +{vs.length - 1}</i>}
      </span>
    ) : null;
  };
  const left = rows.filter((r) => r.out).length;
  const total = cube ? rows.length : snap.total;
  return (
    <section className="studies" id="studies" aria-label="Studies">
      <div className="sth">
        {ab.length ? (
          <div className="stabs" role="tablist" aria-label="Which studies">
            {TABS.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={at === k} disabled={!inTab.n[k]} onClick={() => setTab(k)}>
                {l} · {fmt(inTab.n[k])}
              </button>
            ))}
          </div>
        ) : (
          <h2>
            Studies
            {left > 0 && <small> · {fmt(left)} left out</small>}
            <Q to="/docs/processing#made" title="How studies are processed" />
          </h2>
        )}
        <div className="sthr">
          {/* a phone has no column heads to sort by */}
          <select className="srt phsort" aria-label="Sort studies by" disabled={!cube} value={sort.key} onChange={(e) => setSort({ key: e.target.value, desc: /\.cells$/.test(e.target.value) || !!SORTABLE.find((c) => c.key === e.target.value)?.num })}>
            {(ab.length ? [{ key: "a.cells", label: "Cells in A" }, { key: "b.cells", label: "Cells in B" }, ...SORTABLE] : SORTABLE).map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
          <ColumnPicker shown={cols} setShown={setCols} />
        </div>
      </div>
      <div className="tw">
        <table>
          <thead>
            <tr>
              <th className="sck">
                <span className="sr-only">Keep</span>
              </th>
              {th("study", "Study", { cls: "c-study" })}
              {visible.map((c) => th(c.key, c.label, { num: c.num, title: c.title }))}
              {ab.map((k) => (
                <Fragment key={k}>
                  {th(
                    `${k}.samples`,
                    <>
                      <Badge side={k} /> samples
                    </>,
                    { num: true, cls: "c-samples" }
                  )}
                  {th(`${k}.cells`, "cells", { num: true, cls: "c-cells" })}
                </Fragment>
              ))}
              {pair && (
                <th className="c-mix" title="Each study's cells, split by group">
                  A and B
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const isOpen = open.has(r.gse) && !!cube;
              return (
                <Fragment key={r.gse}>
                  <tr className={`${r.out ? "off" : ""}${isOpen ? " exp" : ""}`} onClick={cube ? () => flip(r.gse) : undefined}>
                    <td className="sck">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={!r.out}
                        aria-label={`${r.out ? "Include" : "Leave out"} ${r.gse}`}
                        disabled={!cube}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggle(r.i);
                        }}
                      >
                        <Check state={r.out ? "off" : "on"} />
                      </button>
                    </td>
                    <td className="c-study">
                      <button
                        type="button"
                        className="car"
                        disabled={!cube}
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? "Hide" : "Show"} the samples of ${r.gse}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          flip(r.gse);
                        }}
                      >
                        <ChevronRight size={13} aria-hidden="true" />
                      </button>
                      <a href={`/study/${r.gse}`} onClick={(e) => e.stopPropagation()}>
                        {r.gse}
                      </a>
                    </td>
                    {visible.map((c) => (
                      <td key={c.key} className={`${c.num ? "num " : ""}${c.field || c.key === "authors" || c.key === "age" ? "txt " : ""}c-${c.key}`}>
                        {cell(c, r)}
                      </td>
                    ))}
                    {ab.map((k, i) => (
                      <Fragment key={k}>
                        <td className="num c-samples">{counts[i].samples[r.i] ? fmtK(counts[i].samples[r.i]) : "–"}</td>
                        <td className={`num c-cells s${k}`}>{counts[i].cells[r.i] ? fmtK(counts[i].cells[r.i]) : "–"}</td>
                      </Fragment>
                    ))}
                    {pair && (
                      <td className="c-mix">
                        <Mix a={counts[0].cells[r.i] ?? 0} b={counts[1].cells[r.i] ?? 0} />
                      </td>
                    )}
                  </tr>
                  {isOpen && cube && (
                    <tr className="kidrow">
                      <td colSpan={2 + visible.length + ab.length * 2 + (pair ? 1 : 0)}>
                        <StudySamples gse={r.gse} study={r.i} cube={cube} sets={sets} layers={layers} gated={gated} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {cube && !rows.length && <p className="fnone">No study matches.</p>}
      {rows.length > PAGE_SIZES[0] && (
        <div className="pager">
          <span>
            {fmt(pg * size + 1)} to {fmt(Math.min(rows.length, (pg + 1) * size))} of {fmt(total)}
          </span>
          <button type="button" className="ibtn" disabled={pg === 0} onClick={() => setPage(pg - 1)} aria-label="Previous page">
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <button type="button" className="ibtn" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)} aria-label="Next page">
            <ChevronRight size={15} aria-hidden="true" />
          </button>
          <label className="sz">
            Rows
            <select className="srt" value={size} onChange={(e) => setSize(Number(e.target.value))}>
              {PAGE_SIZES.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
      )}
    </section>
  );
}
