/**
 * /explore: one study's data, drawn in the browser. Every setting is in the address, so a link reopens the same figure. The tests run
 * here too: the page reads sums per sample and cell type (src/lib/explore/pb1.ts) and never moves single cells.
 */
import { useCallback, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { usePageMeta } from "@/hooks/usePageMeta";
import { fmtInt } from "@/lib/catalog-display";
import { alsoDiffers } from "@/lib/study-grid";
import { splits, useStudy, type Study } from "@/lib/explore/study";
import { plural } from "@/lib/explore/titles";
import { EffectsFigure, GeneFigure, TypeCards, useComparison, whyNot, type Comparison } from "@/components/explore/compare";
import { GeneField, Pill, Seg, type Choice } from "@/components/explore/FigureCard";
import { CellsView, chosenSplit, geneFinder, GenesView, Head, NoExpression, QualityView, TissueView, type ViewProps } from "@/components/explore/views";
import "@/styles/palette.css";
import "@/styles/study.css";
import "@/styles/explore.css";

const VIEWS = ["compare", "genes", "cells", "tissue", "quality"] as const;
type View = (typeof VIEWS)[number];
const EXAMPLES = [
  { gse: "GSE214695", what: "Colon in ulcerative colitis, Crohn's disease and health" },
  { gse: "GSE138867", what: "Blood from smokers and nonsmokers" },
  { gse: "GSE248205", what: "Thyroid slides in autoimmune disease" },
];

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="sp ex"><div className="frame">{children}</div></main>
      <Footer />
    </div>
  );
}

function StudyField({ onOpen, start = "" }: { onOpen: (gse: string) => void; start?: string }) {
  const [q, setQ] = useState(start);
  const id = /GSE\d+/i.exec(q)?.[0].toUpperCase() ?? null;
  return (
    <form className="field" role="search" onSubmit={(e) => { e.preventDefault(); if (id) onOpen(id); }}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="GEO accession, such as GSE214695" aria-label="Study accession" autoComplete="off" spellCheck={false} autoFocus />
      {q.trim() && !id ? <Link className="bt sm" to={`/search?q=${encodeURIComponent(q.trim())}`}>Search studies</Link> : <button type="submit" className="bt sm k" disabled={!id}>Open</button>}
    </form>
  );
}

function Entry({ onOpen, note }: { onOpen: (gse: string) => void; note?: string }) {
  usePageMeta({ title: "Explore a study", description: "Compare groups, look up genes and see cells and slides of a public single-cell study, drawn in your browser.", path: "/explore", noindex: !!note });
  return (
    <Frame>
      <h1>Explore a study</h1>
      <p className="lede">Compare its groups, look up genes, and see its cells and slides. Everything is drawn and tested in your browser.</p>
      {note && <p className="note" role="alert">{note}</p>}
      <StudyField onOpen={onOpen} />
      <ul className="examples">
        {EXAMPLES.map((e) => (
          <li key={e.gse}><Link to={`/explore?study=${e.gse}`}><span className="id">{e.gse}</span>{e.what}</Link></li>
        ))}
      </ul>
      <p className="tiny">Looking for a study? <Link to="/search" className="u">Search the atlas</Link>, then open it here from its page.</p>
    </Frame>
  );
}

function CompareView({ s, get, set, v }: ViewProps & { v: Comparison }) {
  const { c, chosen, now } = v;
  const plot = get("plot") === "volcano" ? "volcano" : "ranked";
  const gene = get("gene") ?? v.lead;
  const also = alsoDiffers(s.grid, c.factor, c.test.gsms, c.reference.gsms);
  const unit = v.units.kind;
  const tested = now?.status === "tested";
  const sides = <><b>{c.test.name}</b> and <b>{c.reference.name}</b></>;
  return (
    <>
      <Head
        big={tested ? fmtInt(now!.hits) : null}
        right={<Seg label="Figure" value={tested ? plot : "ranked"} options={[["ranked", "Ranked"], ["volcano", "Volcano", !tested]]} onPick={(p) => set({ plot: p === "ranked" ? null : p })} />}
      >
        {!chosen ? (
          <>No cell type has enough cells on both sides to compare {sides}.</>
        ) : tested ? (
          <>{now!.hits === 1 ? "gene differs" : "genes differ"} between {sides} in {plural(chosen.label)}, tested across <b>{now!.n[0]} vs {now!.n[1]} {unit}s</b>.</>
        ) : now ? (
          <>Differences between {sides} in {plural(chosen.label)}, as measured. {whyNot(v)}</>
        ) : (
          <>Comparing {sides} in {plural(chosen.label)}.</>
        )}
      </Head>
      {also.map((d) => (
        <p key={d.label} className="note"><b>{d.label} also differs.</b> {c.test.name}: {d.test}. {c.reference.name}: {d.reference}. This study cannot fully separate the two.</p>
      ))}
      <TypeCards v={v} onPick={(id) => set({ cell: id })} />
      <div className="cols wide">
        <EffectsFigure s={s} v={v} plot={plot} gene={gene} onGene={(g) => set({ gene: g })} />
        {gene && <GeneFigure s={s} v={v} gene={gene} onType={(id) => set({ cell: id })} hint="Pick a gene in the other figure to see it here. Pick a row to compare within that cell type." />}
      </div>
    </>
  );
}

function Page({ s, get, set, reset }: ViewProps & { reset: () => void }) {
  const wanted = get("contrast");
  const c = s.contrasts.find((x) => x.id === wanted) ?? s.contrasts[0] ?? null;
  const waiting = s.x === undefined;
  const off: Record<View, string | null> = {
    compare: !c ? "The record names no two groups to compare" : s.x === null ? "Not ready for this study yet" : null,
    genes: s.x === null ? "Not ready for this study yet" : null,
    cells: null,
    tissue: s.spatial ? null : "This study has no slides",
    quality: null,
  };
  const asked = VIEWS.find((x) => x === get("view"));
  const view = asked ?? (!off.compare ? "compare" : s.spatial ? "tissue" : !off.genes ? "genes" : "cells");
  const v = useComparison(s, c, get("cell"), off[view] ? "none" : view === "compare" ? "all" : view === "genes" && get("genes") === "leading" ? "one" : "none");
  const split = chosenSplit(s, get("split"));
  const gene = get("gene");
  const types: Choice[] = v ? v.types.flatMap((t) => [
    { key: t.id, label: t.label, note: t.status === "few" ? "too few cells" : `${t.n[0]} vs ${t.n[1]}`, off: t.status === "few" },
    ...v.finer.filter((f) => s.groups!.h.nodes[f.node].path.includes(t.node) && f.status !== "few").map((f) => ({ key: f.id, label: f.label, note: `${f.n[0]} vs ${f.n[1]}, preview`, under: true })),
  ]) : s.groups ? s.groups.at(1, s.groups.h.samples).map((t) => ({ key: s.groups!.h.nodes[t.node].id, label: s.groups!.h.nodes[t.node].label, note: `${fmtInt(t.cells)} cells` })).filter((t) => t.key) : [];
  const go = (x: View) => set({ view: x, plot: null });
  const p = { s, get, set };
  return (
    <>
      <div className="field">
        <span className="id">{s.gse}</span>
        <span className="t" title={s.title ?? undefined}>{s.title ?? "Untitled study"}</span>
        <span className="m">{fmtInt(s.samples.length)} {s.spatial ? "slides" : "samples"} · {fmtInt(s.cells)} {s.spatial ? "spots" : "cells"}</span>
        <Link to={`/study/${s.gse}`} className="u">Study page</Link>
        <Link to="/explore" className="u">Change</Link>
      </div>
      <div className="bar">
        {c && (view === "compare" || view === "cells") && <Pill name="Comparison" value={`${c.test.name} vs ${c.reference.name}`} current={c.id} choices={s.contrasts.map((x) => ({ key: x.id, label: x.title, note: `${x.test.gsms.length} vs ${x.reference.gsms.length} samples` }))} onPick={(k) => set({ contrast: k, cell: null, gene: null })} find={s.contrasts.length > 8} />}
        {(view === "compare" || view === "genes") && types.length > 0 && <Pill name="Cell type" value={(view === "compare" ? v?.chosen?.label : types.find((t) => t.key === get("cell"))?.label) ?? "chosen for you"} current={view === "compare" ? v?.chosen?.id : get("cell")} choices={types} onPick={(k) => set({ cell: k })} find={types.length > 10} />}
        {(view === "genes" || view === "quality") && splits(s.grid).length > 0 && <Pill name="Split by" value={split?.name ?? "nothing"} current={split?.name ?? "none"} choices={[...splits(s.grid).map((x) => ({ key: x.name, label: x.name, note: `${x.levels.length} groups` })), { key: "none", label: "nothing" }]} onPick={(k) => set({ split: k })} />}
        {((view === "compare" && s.x && !off.compare) || (view === "tissue" && !off.tissue)) && (
          <>
            {gene && <span className="pill on">Gene: <b className="gene">{gene}</b> <button type="button" className="x" aria-label="Clear gene" onClick={() => set({ gene: null })}>×</button></span>}
            <GeneField find={geneFinder(s)} onPick={(g) => set({ gene: g })} label={view === "tissue" ? "Color by a gene" : "Look up a gene"} />
          </>
        )}
        <button type="button" className="u reset" onClick={reset}>Reset</button>
      </div>
      <nav className="tabs" aria-label="Views">
        {VIEWS.map((x) => (
          <button key={x} type="button" aria-current={x === view ? "page" : undefined} disabled={!!off[x]} title={off[x] ?? undefined} onClick={() => go(x)}>{x[0].toUpperCase() + x.slice(1)}</button>
        ))}
      </nav>
      {s.x === null && <NoExpression />}
      {off[view] ? (
        s.x !== null && <p className="note">{off[view]}.</p>
      ) : (view === "compare" || view === "genes") && waiting ? (
        <div className="shim tall" style={{ marginTop: 22 }} aria-busy="true" aria-label="Loading" />
      ) : view === "compare" && v ? (
        <CompareView {...p} v={v} />
      ) : view === "genes" ? (
        <GenesView {...p} v={v} />
      ) : view === "tissue" ? (
        <TissueView {...p} />
      ) : view === "quality" ? (
        <QualityView {...p} />
      ) : (
        <CellsView {...p} c={c} />
      )}
    </>
  );
}

function Opened({ gse, get, set, reset }: Omit<ViewProps, "s"> & { gse: string; reset: () => void; open: (g: string) => void }) {
  const { study, missing, error } = useStudy(gse);
  usePageMeta({ title: study?.title ? `Explore ${gse}: ${study.title}` : `Explore ${gse}`, description: `Compare groups, look up genes and see the cells of ${gse}, drawn in your browser.`, path: `/explore?study=${gse}`, noindex: true });
  if (error) return <Frame><p className="note" role="alert">{missing ? `${gse} is not in the singlet.bio atlas.` : `${gse} could not be loaded right now. Try again in a minute.`} <Link to="/explore" className="u">Open another study</Link></p></Frame>;
  return <Frame>{study ? <Page s={study as Study} get={get} set={set} reset={reset} /> : <div className="shim tall" aria-busy="true" aria-label="Loading study" />}</Frame>;
}

export default function Explore() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("study");
  const gse = raw && /^GSE\d+$/i.test(raw.trim()) ? raw.trim().toUpperCase() : null;
  const get = useCallback((k: string) => params.get(k), [params]);
  const set = useCallback((patch: Record<string, string | null>) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(patch)) if (v === null) next.delete(k); else next.set(k, v);
    return next;
  }, { preventScrollReset: true }), [setParams]);
  const open = (g: string) => setParams({ study: g });
  if (!gse) return <Entry key="entry" onOpen={open} note={raw ? `"${raw.slice(0, 40)}" is not a GEO series accession.` : undefined} />;
  return <Opened key={gse} gse={gse} get={get} set={set} reset={() => open(gse)} open={open} />;
}
