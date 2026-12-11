/**
 * The home page below the hero, in the order the owner set on 2026-12-11 (second pass): one big search bar, then three
 * reasons to use singlet (fast search, one pipeline, labels from the reads), each with its numbers and a page to learn
 * more, then how to cite it. Get started (apps, Python, R) is in the hero.
 */
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Composer } from "@/components/Composer";
import { SearchHome } from "@/components/search/SearchHome";
import { searchDestination } from "@/lib/search-routing";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { LiveDot, LiveNumber, useCorpusStats } from "@/components/site/kit";
import { askCells } from "@/integrations/api/cells";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { CITATION, DEMO_QUESTION, DEVELOPED_BY, LABEL_AGREEMENT } from "@/lib/site-facts";
import { cn } from "@/lib/utils";

export function Section({ id, label, band, children, className }: { id: string; label: string; band?: boolean; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-label={label} className={cn("lp-section scroll-mt-14", band && "lp-band", className)}>
      <div className="container-site">{children}</div>
    </section>
  );
}


// ── Search, right under the hero: the same first screen as /search ───────────────────────────────────────────────────

/** The /search first screen (composer, examples, three points), sending the question to /search. */
export function SearchBar() {
  const navigate = useNavigate();
  return (
    <div className="lp-band">
      <SearchHome
        as="h2"
        id="search"
        composer={<Composer id="home-ask" size="large" label="Describe the cells you need" placeholder="Describe the cells you need…" onSubmit={(text) => navigate(searchDestination(text) ?? "/search", { state: { said: text } })} />}
      />
    </div>
  );
}

// ── Why singlet: three things, each with its numbers ─────────────────────────────────────────────────────────────────

function Stat({ value, label, live }: { value: string; label: string; live?: boolean }) {
  return (
    <div>
      <dt className="sr-only">{label}</dt>
      <dd className="m-0">
        {live ? <LiveNumber value={value} className="text-[30px] font-semibold tracking-[-0.02em]" /> : <span className="text-[30px] font-semibold tracking-[-0.02em] tabular">{value}</span>}
        <span className="mt-1 block text-[14px] leading-snug text-muted-foreground">{label}</span>
      </dd>
    </div>
  );
}

function Pillar({ n, id, title, text, stats, more, visual, flip }: { n: string; id: string; title: string; text: string; stats: ReactNode; more: { to: string; label: string }; visual: ReactNode; flip?: boolean }) {
  return (
    <div id={id} className="grid scroll-mt-20 grid-cols-1 items-center gap-10 py-14 md:py-20 lg:grid-cols-2 lg:gap-16 [&+&]:border-t site-hair">
      <div className={cn("min-w-0", flip && "lg:order-2")}>
        <span className="font-mono text-[13px] text-muted-foreground">{n}</span>
        <h3 className="lp-h2 mt-2">{title}</h3>
        <p className="lp-lede mt-3 max-w-[520px]">{text}</p>
        <dl className="mt-8 grid grid-cols-3 gap-6">{stats}</dl>
        <p className="mt-8">
          <Link to={more.to} className="lp-link">
            {more.label} <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </p>
      </div>
      <div className={cn("min-w-0", flip && "lg:order-1")}>{visual}</div>
    </div>
  );
}

/** A real search, run when the section is shown: what it found and how long the answer took, measured in this browser. */
function LiveSearch() {
  const { data, isError } = useQuery({
    queryKey: ["home-live-search"],
    queryFn: async ({ signal }) => {
      const t0 = performance.now();
      const answer = await askCells({ q: DEMO_QUESTION, ai: false }, signal);
      return { answer, ms: performance.now() - t0 };
    },
    staleTime: 60_000,
    retry: false,
  });
  return (
    <div className="site-card p-6">
      <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        <LiveDot /> A live search, just now
      </div>
      <p className="mt-4 rounded-[10px] bg-secondary px-4 py-3 text-[15.5px]">{DEMO_QUESTION}</p>
      <dl className="mt-5 grid grid-cols-3 gap-4 tabular">
        {(
          [
            [data ? fmtInt(data.answer.totals.cells) : "…", "cells"],
            [data ? fmtInt(data.answer.totals.studies) : "…", "studies"],
            [data ? `${(data.ms / 1000).toFixed(2)} s` : "…", "round trip"],
          ] as const
        ).map(([v, k]) => (
          <div key={k}>
            <dt className="text-[13px] text-muted-foreground">{k}</dt>
            <dd className="m-0 text-[22px] font-semibold">{isError ? "–" : v}</dd>
          </div>
        ))}
      </dl>
      <Link to={`/search?q=${encodeURIComponent(DEMO_QUESTION)}`} className="lp-link mt-5 text-[14.5px]">
        Open this search <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </div>
  );
}

/** From a GEO record to analysis-ready cells, the same way for every study. */
function OnePipeline() {
  const steps: [string, string][] = [
    ["GEO study", "The record and its samples"],
    ["Raw reads from SRA", "Every run, never the authors' matrix"],
    ["One pipeline", "One reference per species, barcodes read from the reads"],
    ["Ready to load", "Counts (spliced and unspliced), cells, QC, provenance"],
  ];
  return (
    <ol className="site-card space-y-0 p-6">
      {steps.map(([t, d], i) => (
        <li key={t} className="relative grid grid-cols-[32px_1fr] gap-x-4 pb-6 last:pb-0">
          {i < steps.length - 1 && <span className="absolute bottom-0 left-[15px] top-8 w-px bg-[var(--tile-3)]" aria-hidden="true" />}
          <span className={cn("lp-step-num h-8 w-8 text-[14px]", i === steps.length - 1 && "!bg-[var(--tile-lit)] !text-white")} aria-hidden="true">
            {i + 1}
          </span>
          <div>
            <p className="font-medium">{t}</p>
            <p className="text-[14.5px] text-muted-foreground">{d}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Donor sex as GEO records it, against what singlet calls from the reads. */
function LabelBars() {
  const bars: [string, string, boolean][] = [
    ["Donor sex recorded in GEO", LABEL_AGREEMENT.sexInGeo, false],
    ["Chromosomal sex called by singlet", LABEL_AGREEMENT.sexCalled, true],
  ];
  return (
    <div className="site-card p-6">
      <p className="text-[13px] text-muted-foreground">Share of cells with a sex label</p>
      <ul className="mt-4 space-y-5">
        {bars.map(([k, v, ours]) => (
          <li key={k}>
            <div className="flex items-baseline justify-between text-[14.5px]">
              <span>{k}</span>
              <span className="font-semibold tabular">{v}</span>
            </div>
            <div className="mt-2 h-2.5 rounded-full bg-secondary">
              <div className={cn("h-2.5 rounded-full", ours ? "bg-[var(--tile-lit)]" : "bg-[var(--tile-3)]")} style={{ width: v }} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-6 border-t pt-4 text-[14px] text-muted-foreground site-hair">
        Every cell also carries a Cell Ontology cell type, and human donors a genetic ancestry (HANCESTRO).
      </p>
    </div>
  );
}

export function Why() {
  const stats = useCorpusStats();
  return (
    <section id="why" aria-label="Why singlet" className="scroll-mt-14">
      <div className="container-site">
        <Pillar
          n="01"
          id="fast"
          title="Search every cell in under a second."
          text="Ask by cell type, tissue, disease, donor or assay, in plain English. The answer counts every matching cell across the atlas and hands you the files."
          stats={
            <>
              <Stat value={stats ? fmtCompact(stats.cells_in_files) : "…"} label="cells searchable" live />
              <Stat value="33" label="fields to search by" />
              <Stat value="<0.5 s" label="for a typical answer" />
            </>
          }
          more={{ to: "/fast-search", label: "How search works" }}
          visual={<LiveSearch />}
        />
        <Pillar
          n="02"
          id="uniform"
          flip
          title="Every study, reprocessed the same way."
          text="Every sample starts again from its raw reads, through one pipeline and one reference per species. Cells from different labs compare directly."
          stats={
            <>
              <Stat value={stats ? fmtInt(stats.studies_with_files) : "…"} label="studies" live />
              <Stat value={stats ? fmtInt(stats.samples_in_files) : "…"} label="samples" live />
              <Stat value={stats ? String(stats.species_count) : "…"} label="species" />
            </>
          }
          more={{ to: "/data", label: "How it is made" }}
          visual={<OnePipeline />}
        />
        <Pillar
          n="03"
          id="labels"
          title="Labels your AI can trust."
          text="Cell type, sex and ancestry are called from each cell's own reads, not copied from metadata that is usually missing."
          stats={
            <>
              <Stat value={LABEL_AGREEMENT.sexCalled} label={`of cells with a sex call, vs ${LABEL_AGREEMENT.sexInGeo} in GEO`} />
              <Stat value={LABEL_AGREEMENT.sexWithGeo} label="agreement with GEO where it says" />
              <Stat value="CC0" label="data and labels, free to reuse" />
            </>
          }
          more={{ to: "/ai-ready", label: "Why it is AI-ready" }}
          visual={<LabelBars />}
        />
      </div>
    </section>
  );
}

// ── How to cite ──────────────────────────────────────────────────────────────────────────────────────────────────────

export function Cite() {
  const text = CITATION(new Date().getFullYear());
  const [copied, setCopied] = useState(false);
  return (
    <Section id="cite" label="Cite" className="!pt-0">
      <div className="flex flex-col gap-3 border-t pt-8 text-[14.5px] text-muted-foreground site-hair md:flex-row md:items-baseline md:gap-6">
        <span className="shrink-0 font-medium text-foreground">Cite singlet.bio</span>
        <span className="flex-1">{text}</span>
        <button
          type="button"
          onClick={() => void navigator.clipboard?.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))}
          className="lp-link shrink-0 self-start"
        >
          {copied ? "Copied" : "Copy citation"}
        </button>
      </div>
      <p className="mt-3 text-[13.5px] text-muted-foreground">{DEVELOPED_BY}</p>
    </Section>
  );
}
