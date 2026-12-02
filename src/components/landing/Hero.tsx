import { Link } from "react-router-dom";
import { ArrowRight, Check, Search } from "lucide-react";
import { SearchBox } from "@/components/SearchBox";
import { fmtBytes, fmtCompact, fmtInt } from "@/lib/catalog-display";
import { searchDestination } from "@/lib/search-routing";
import { EXAMPLE_STUDY, LEAD_SEARCH, MORE_SEARCHES, type StudyRecord } from "@/lib/snapshot";
import type { CorpusStats } from "@/integrations/api/types";
import { cn } from "@/lib/utils";
import { CellField, StopMark } from "./art";
import { PARSE_EXAMPLE } from "./QueryParse";

const TOOLS = [
  { id: "python", label: "Python", logo: "/logos/python.png" },
  { id: "r", label: "R", logo: "/logos/r.png" },
  { id: "claude", label: "Claude", logo: "/logos/claude.png" },
] as const;

/** The condition a sample belongs to, when the study has one design factor (treatment, genotype…). */
export function sampleGroup(study: StudyRecord, characteristics: Record<string, string>): string | null {
  const key = study.conditions[0]?.key;
  return key ? characteristics[key] ?? null : null;
}

/** Cells per sample of the example study: real values, one bar each, shaded by condition. */
export function CellsPerSample({ study = EXAMPLE_STUDY, height = 64, onInk = false }: { study?: StudyRecord; height?: number; onInk?: boolean }) {
  const max = Math.max(1, ...study.samples.map((s) => s.n_cells));
  const all = [...new Set(study.samples.map((s) => sampleGroup(study, s.characteristics)).filter(Boolean))] as string[];
  // Shade by condition only when there are two or three and their names are short enough to read in a legend.
  const groups = all.length >= 2 && all.length <= 3 && all.every((g) => g.length <= 28) ? all : [];
  const tone = (g: string | null) => (groups.indexOf(g ?? "") <= 0 ? (onInk ? "var(--ink-band-accent)" : "var(--bar-strong)") : onInk ? "#3b7f76" : "var(--tile-3)");
  return (
    <figure className="m-0">
      <div className="flex items-end gap-[5px]" style={{ height }} role="img" aria-label={`Cells per sample in ${study.id}: ${study.samples.map((s) => fmtInt(s.n_cells)).join(", ")}.`}>
        {study.samples.map((s) => (
          <span key={s.gsm_id} title={`${s.gsm_id}: ${fmtInt(s.n_cells)} cells`} className="flex-1 min-w-0 rounded-t-[2px]" style={{ height: `${Math.max(6, (s.n_cells / max) * 100)}%`, background: tone(sampleGroup(study, s.characteristics)) }} />
        ))}
      </div>
      <figcaption className={cn("mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px]", onInk ? "text-[var(--ink-band-muted)]" : "text-muted-foreground")}>
        {groups.length > 1 ? (
          groups.map((g) => (
            <span key={g} className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[1px]" style={{ background: tone(g) }} aria-hidden="true" />
              {g}
            </span>
          ))
        ) : (
          <span>cells in each of {study.samples.length} samples</span>
        )}
      </figcaption>
    </figure>
  );
}

function StepTag({ n, children }: { n: string; children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
      <span className="grid place-items-center h-[18px] min-w-[18px] px-1 rounded-[3px] bg-[var(--tile-lit)] text-[10px] text-white">{n}</span>
      {children}
    </span>
  );
}

/** Ask, find, load: the product in one picture, built from a real question and the first study it finds. */
function HeroVisual() {
  const s = LEAD_SEARCH.study;
  const tissue = s.samples[0]?.characteristics.tissue ?? s.samples[0]?.tissue_group;
  return (
    <div className="relative mx-auto w-full max-w-[640px] lg:max-w-none" aria-label="How singlet.bio works: ask a question, find a study, load it" role="img">
      <CellField cols={24} rows={22} size={20} gap={7} seed={11} focus={[0.56, 0.5]} reach={0.62} lit={[[5, 4], [19, 16], [20, 3]]} className="absolute -inset-x-6 -inset-y-6 w-[calc(100%+3rem)] h-[calc(100%+3rem)]" />

      <div className="relative grid gap-4 py-2 sm:py-5 lg:py-3">
        {/* 1 · ask */}
        <div className="lp-fig lp-rise p-4 sm:w-[88%] shadow-[0_18px_40px_-28px_rgba(15,31,29,0.45)]" style={{ ["--d" as string]: "0.05s" }}>
          <StepTag n="1">Ask</StepTag>
          <div className="mt-2.5 flex items-center gap-2.5 rounded-[6px] border border-[var(--fig-line)] bg-background px-3 h-10 text-[14px]">
            <Search size={15} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{PARSE_EXAMPLE.q}</span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {PARSE_EXAMPLE.parts.map((p) => (
              <span key={p.field} className="lp-chip !h-6 !text-[11.5px]">
                <span className="text-muted-foreground">{p.field}</span>
                <span className="font-medium">{p.value}</span>
              </span>
            ))}
          </div>
        </div>

        {/* 2 · find */}
        <div className="lp-fig lp-rise p-4 sm:w-[92%] sm:ml-auto shadow-[0_18px_40px_-28px_rgba(15,31,29,0.45)]" style={{ ["--d" as string]: "0.16s" }}>
          <div className="flex items-center justify-between gap-3">
            <StepTag n="2">Find</StepTag>
            <span className="inline-flex items-center gap-1 text-[11.5px] font-medium lp-accent">
              <Check size={13} strokeWidth={2.4} aria-hidden="true" />
              {s.usable_samples} samples passed QC
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[13px] font-medium">{s.id}</span>
            <span className="lp-chip-line !h-[22px] !text-[11px]">{s.organism_label}</span>
            {tissue && <span className="lp-chip-line !h-[22px] !text-[11px]">{tissue}</span>}
            {s.samples[0]?.assay_family && <span className="lp-chip-line !h-[22px] !text-[11px]">{s.samples[0].assay_family}</span>}
          </div>
          <p className="mt-2 text-[13.5px] leading-snug font-medium line-clamp-2">{s.title.replace(/\s*\[[^\]]+\]\s*$/, "")}</p>
          <div className="mt-3 grid grid-cols-[auto_1fr] items-end gap-5">
            <dl className="grid grid-cols-3 gap-x-5 text-[11.5px] text-muted-foreground">
              {[
                [fmtInt(s.usable_samples), "samples"],
                [fmtInt(s.n_cells), "cells"],
                [fmtBytes(s.bytes), "download"],
              ].map(([v, k]) => (
                <div key={k}>
                  <dt className="sr-only">{k}</dt>
                  <dd className="font-mono text-[15px] font-medium text-foreground tabular">{v}</dd>
                  <dd>{k}</dd>
                </div>
              ))}
            </dl>
            <div className="min-w-0 hidden sm:block">
              <CellsPerSample study={s} height={46} />
            </div>
          </div>
        </div>

        {/* 3 · load */}
        <div className="lp-rise rounded-[8px] border border-[var(--ink-band-line)] bg-[var(--ink-band)] p-4 sm:w-[80%] sm:ml-[6%] shadow-[0_22px_44px_-26px_rgba(15,31,29,0.7)]" style={{ ["--d" as string]: "0.27s" }}>
          <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.1em] text-[var(--ink-band-muted)]">
            <span className="grid place-items-center h-[18px] min-w-[18px] px-1 rounded-[3px] bg-[var(--ink-band-accent)] text-[10px] text-[#062522]">3</span>
            Load
          </span>
          <pre className="lp-code mt-2.5 m-0 whitespace-pre-wrap break-words">
            <span className="k">import</span> singlet{"\n"}
            adata = singlet.<span className="f">load</span>(<span className="s">"{s.id}"</span>){"\n"}
            <span className="c"># AnnData, {fmtInt(s.n_cells)} cells</span>
          </pre>
        </div>
      </div>
    </div>
  );
}

/** The first screen: what it is, the search, and the product in one picture. */
export function Hero({ stats }: { stats?: CorpusStats }) {
  const studies = stats ? fmtInt(stats.studies_with_files) : "";
  return (
    <section aria-label="Search" className="relative overflow-hidden border-b border-border">
      <div className="container-site grid lg:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)] items-center gap-x-14 gap-y-10 pt-9 pb-12 md:pt-12 md:pb-14 lg:py-10 lg:min-h-[676px]">
        <div className="min-w-0">
          <p className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-[6px] border border-[var(--fig-line)] bg-[var(--fig)] px-2.5 py-1 font-mono text-[12px] text-muted-foreground tabular">
            <span className="inline-flex items-center gap-1.5 font-medium lp-accent">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--tile-lit)] lp-cell-live" aria-hidden="true" />
              Open atlas, updated daily
            </span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">Grand Valley State University</span>
            <span aria-hidden="true">·</span>
            <span>CC0 data</span>
          </p>

          <h1 className="mt-5 font-semibold text-foreground" style={{ fontSize: "clamp(38px, 4.9vw, 62px)", lineHeight: 1.02, letterSpacing: "-0.035em", textWrap: "balance" }}>
            AI-ready single-cell data,{" "}
            <span className="lp-accent">
              reprocessed from every read
              <StopMark />
            </span>
          </h1>

          <p className="lp-lede mt-5 max-w-[560px] tabular">
            {studies ? `${studies} public` : "Public"} GEO single-cell studies, aligned and counted from raw reads with one pipeline. Ask in plain English, then load a study in one line of Python or R.
          </p>

          <div className="mt-7 max-w-[600px]">
            <SearchBox variant="hero" placeholder={`Try "${PARSE_EXAMPLE.q}"`} />
            {MORE_SEARCHES.length > 0 && (
              <p className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13.5px] text-muted-foreground">
                <span>Or try</span>
                {MORE_SEARCHES.map((q, i) => (
                  <span key={q} className="inline-flex items-center gap-1.5">
                    {i > 0 && <span aria-hidden="true">·</span>}
                    <Link to={searchDestination(q) ?? "/browse"} className="inline-flex items-center min-h-6 text-foreground underline decoration-[var(--tile-3)] decoration-2 underline-offset-4 hover:decoration-[var(--tile-lit)]">
                      {q}
                    </Link>
                  </span>
                ))}
              </p>
            )}
          </div>

          <p className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2 text-[15px]">
            <Link to="/browse" className="lp-link">
              Browse all {studies} studies
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <a href="#get-started" className="inline-flex items-center gap-2 min-h-6 text-muted-foreground hover:text-foreground">
              <span className="flex items-center -space-x-1" aria-hidden="true">
                {TOOLS.map((t) => (
                  <img key={t.id} src={t.logo} alt="" width={18} height={18} className="h-[18px] w-[18px] rounded-full bg-[var(--fig)] object-contain ring-2 ring-[var(--background)]" />
                ))}
              </span>
              Load it in Python, R or Claude
            </a>
          </p>
        </div>

        <HeroVisual />
      </div>
    </section>
  );
}

/** The corpus in four live numbers. */
export function StatBand({ stats, tissues }: { stats?: CorpusStats; tissues?: number }) {
  const items: [string, string, string][] = [
    [stats ? fmtInt(stats.studies_with_files) : "–", "studies", "downloadable, each from all of its reads"],
    [stats ? fmtInt(stats.samples_in_files) : "–", "samples", "that passed quality control"],
    [stats ? fmtCompact(stats.cells_in_files) : "–", "single cells", "called from droplets"],
    [tissues ? fmtInt(tissues) : "–", "tissue groups", "from blood to brain to gut"],
  ];
  return (
    <section aria-label="The atlas in numbers" className="border-b border-border">
      <dl className="container-site grid grid-cols-2 lg:grid-cols-4">
        {items.map(([value, label, note], i) => (
          <div key={label} className={cn("flex flex-col-reverse justify-end gap-2 py-7 md:py-9 lg:px-8 lg:first:pl-0", i % 2 === 1 && "pl-5 border-l", i > 0 && "lg:border-l", i > 1 && "border-t lg:border-t-0", "border-border")}>
            <dt className="text-[13px] leading-snug text-muted-foreground">
              <span className="block text-[14.5px] font-medium text-foreground">{label}</span>
              {note}
            </dt>
            <dd className="font-mono font-medium tabular" style={{ fontSize: "clamp(30px, 3.4vw, 44px)", lineHeight: 1.05, letterSpacing: "-0.03em" }}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
