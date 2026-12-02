/**
 * The home page below the hero. One claim per section, each with one figure built from live or measured numbers
 * (docs/LANDING.md). Sections are sized by their content, on alternating bands.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUp, Check, Copy, Plus } from "lucide-react";
import { fmtBytes, fmtInt } from "@/lib/catalog-display";
import { EXAMPLE_GSE, GITHUB_REPO, PY_INSTALL } from "@/lib/install-snippets";
import { MCP_URL } from "@/lib/mcp-snippets";
import { searchDestination } from "@/lib/search-routing";
import { EXAMPLE_STUDY, SNAPSHOT_DATE } from "@/lib/snapshot";
import type { CorpusStats, FacetsResponse } from "@/integrations/api/types";
import { cn } from "@/lib/utils";
import { CellField, StopMark, GlyphJunctions, GlyphNonHost, GlyphPolyA, GlyphSpliced, GlyphTE, GlyphVDJ, IcoAgent, IcoAlign, IcoCells, IcoCode, IcoCount, IcoLabel, IcoProvenance, IcoQc, IcoReads, IcoSearch, ZoomArt } from "./art";
import { FORMAT_NOTE, FormatSizeChart, H5AD_PAIRED, HBars } from "./charts";
import { CellsPerSample } from "./Hero";
import { PIPELINE_FACTS } from "./Highlights";
import { QcFunnel, sampleFunnel } from "./QcFunnel";
import { PARSE_EXAMPLE, QueryParse } from "./QueryParse";

// ── Scaffolding ──────────────────────────────────────────────────────────────────────────────────────────────────────

export function Section({ id, label, tone = "paper", children, className }: { id: string; label: string; tone?: "paper" | "band" | "ink"; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-label={label} className={cn("lp-section relative", tone === "band" && "lp-band", tone === "ink" && "lp-ink overflow-hidden", className)}>
      <div className="container-site relative">{children}</div>
    </section>
  );
}

/** How many numbered sections the page has: the length of the row of cells before each section label. */
const SECTIONS = 9;

/** A headline whose full stop is the lit cell. */
export function Stop({ children }: { children: string }) {
  if (!children.endsWith(".")) return <>{children}</>;
  return (
    <>
      {children.slice(0, -1)}
      <StopMark />
    </>
  );
}

/** The section label: a population of cells with this section's cell lit, then its name. */
function Eyebrow({ n, children }: { n?: number; children: string }) {
  return (
    <p className="lp-eyebrow">
      {n != null && (
        <span className="lp-cells" aria-hidden="true">
          {Array.from({ length: SECTIONS }, (_, i) => (
            <i key={i} data-lit={i === n - 1 ? "" : undefined} />
          ))}
        </span>
      )}
      <span>{children}</span>
    </p>
  );
}

export function SectionHead({ n, eyebrow, title, lede, center, className }: { n?: number; eyebrow: string; title: string; lede?: ReactNode; center?: boolean; className?: string }) {
  return (
    <div className={cn("max-w-[720px]", center && "mx-auto text-center [&_.lp-eyebrow]:justify-center", className)}>
      <Eyebrow n={n}>{eyebrow}</Eyebrow>
      <h2 className="lp-h2 mt-3.5">
        <Stop>{title}</Stop>
      </h2>
      {lede && <p className={cn("lp-lede mt-4", center && "mx-auto")}>{lede}</p>}
    </div>
  );
}

/** Where the page's sections are, kept under the header once the hero has scrolled away. */
const SUBNAV = [
  ["paths", "Ways in"],
  ["demo", "Demo"],
  ["coverage", "Coverage"],
  ["layers", "Layers"],
  ["pipeline", "Method"],
  ["format", "Format"],
  ["search", "Search"],
  ["compare", "Why reprocess"],
  ["get-started", "Get started"],
  ["faq", "Questions"],
] as const;

export function SectionNav() {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    // The section crossing a line a third of the way down the window is the current one; above the first
    // section and below the last, none is.
    const crossing = new Set<string>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) crossing.add(e.target.id);
          else crossing.delete(e.target.id);
        }
        setActive(SUBNAV.find(([id]) => crossing.has(id))?.[0] ?? null);
      },
      { rootMargin: "-34% 0px -65% 0px" }
    );
    for (const [id] of SUBNAV) {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, []);
  // Keep the current link in view when the row scrolls sideways on a phone.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const link = active ? row.current?.querySelector<HTMLElement>(`a[href="#${active}"]`) : null;
    if (link && row.current) row.current.scrollTo({ left: link.offsetLeft - 16, behavior: "auto" });
  }, [active]);
  return (
    <nav aria-label="On this page" className="lp-subnav">
      <div ref={row} className="container-site flex items-center gap-0.5 overflow-x-auto no-scrollbar !px-2 md:!px-5">
        {SUBNAV.map(([id, label]) => (
          <a key={id} href={`#${id}`} aria-current={active === id ? "true" : undefined}>
            {label}
          </a>
        ))}
      </div>
    </nav>
  );
}

/** Mono caption under a figure: what it shows and where the numbers come from. */
function FigCap({ n, children }: { n: number; children: ReactNode }) {
  return (
    <figcaption className="lp-figcap">
      <b>Fig. {n}</b> {children}
    </figcaption>
  );
}

/** A value to copy: an install line or a URL. */
function CopyChip({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };
  return (
    <button type="button" onClick={copy} aria-label={`Copy ${label}: ${value}`} className="group flex w-full items-center justify-between gap-3 rounded-[6px] border border-[var(--fig-line)] bg-background px-3 h-10 font-mono text-[13px] text-left hover:border-[var(--accent-text)] transition-colors">
      <span className="truncate">{value}</span>
      <span className="shrink-0 inline-flex items-center gap-1 font-sans text-[11.5px] text-muted-foreground group-hover:text-foreground">
        {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  );
}

/** Scroll to the one search input on the page and put the cursor in it. */
function focusSearch(e: { preventDefault(): void }) {
  e.preventDefault();
  const input = document.getElementById("hero-search");
  window.scrollTo({ top: 0, behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  input?.focus({ preventScroll: true });
}

// ── 1 · Three ways in ────────────────────────────────────────────────────────────────────────────────────────────────

export function Paths() {
  const card = "lp-fig flex flex-col p-6 md:p-7";
  const tile = "grid place-items-center h-11 w-11 rounded-[8px] bg-[var(--art-fill)] lp-accent";
  return (
    <Section id="paths" label="Three ways in" className="!py-16 md:!py-20">
      <h2 className="sr-only">Three ways in</h2>
      <ul className="grid gap-5 lg:grid-cols-3">
        <li className={card}>
          <span className={tile}><IcoSearch /></span>
          <p className="mt-5 lp-eyebrow">For bench scientists</p>
          <h3 className="mt-2 text-[21px] leading-tight font-semibold tracking-tight">Ask a question about biology.</h3>
          <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted-foreground">Type a tissue, a disease or a cell type. Each result shows its samples, conditions and quality control on one page.</p>
          <div className="mt-auto pt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href="#hero-search" onClick={focusSearch} className="lp-link text-[14.5px]">Search the atlas <ArrowUp size={15} aria-hidden="true" /></a>
            <Link to="/browse" className="lp-link text-[14.5px]">Browse studies <ArrowRight size={15} aria-hidden="true" /></Link>
          </div>
        </li>
        <li className={card}>
          <span className={tile}><IcoCode /></span>
          <p className="mt-5 lp-eyebrow">For computational biologists</p>
          <h3 className="mt-2 text-[21px] leading-tight font-semibold tracking-tight">Load counts in one line.</h3>
          <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted-foreground">AnnData in Python; SingleCellExperiment or Seurat in R. Raw counts with the splicing layers and per-cell labels attached.</p>
          <div className="mt-auto pt-6 space-y-3">
            <CopyChip value={PY_INSTALL} label="the install command" />
            <a href="#get-started/python" className="lp-link text-[14.5px]">Python and R quickstart <ArrowRight size={15} aria-hidden="true" /></a>
          </div>
        </li>
        <li className={card}>
          <span className={tile}><IcoAgent /></span>
          <p className="mt-5 lp-eyebrow">For AI assistants and agents</p>
          <h3 className="mt-2 text-[21px] leading-tight font-semibold tracking-tight">Connect Claude, or call the API.</h3>
          <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted-foreground">An MCP connector for Claude, Cursor and VS Code, a JSON API, Croissant metadata and an llms.txt.</p>
          <div className="mt-auto pt-6 space-y-3">
            <CopyChip value={MCP_URL} label="the connector address" />
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <Link to="/docs/mcp" className="lp-link text-[14.5px]">Set up the connector <ArrowRight size={15} aria-hidden="true" /></Link>
              <a href="/llms.txt" className="lp-link text-[14.5px]">llms.txt</a>
            </div>
          </div>
        </li>
      </ul>
    </Section>
  );
}

// ── 2 · It is easy ───────────────────────────────────────────────────────────────────────────────────────────────────

type DemoTool = "python" | "r" | "claude";
const DEMO_TABS: { id: DemoTool; label: string; file: string; logo: string }[] = [
  { id: "python", label: "Python", file: "notebook.ipynb", logo: "/logos/python.png" },
  { id: "r", label: "R", file: "analysis.R", logo: "/logos/r.png" },
  { id: "claude", label: "Claude", file: "chat", logo: "/logos/claude.png" },
];

/** Under the code: what the call hands back, in the words of the docs. */
const DEMO_RETURNS: Record<DemoTool, [string, string][]> = {
  python: [["Returns", "AnnData"], ["Attached", "Sample metadata from GEO"], ["Needs", "No account, no key"]],
  r: [["Returns", "SingleCellExperiment or Seurat"], ["Attached", "Sample metadata from GEO"], ["Needs", "No account, no key"]],
  claude: [["Works in", "Claude, Cursor, VS Code"], ["Connector", "MCP, sign in once"], ["Returns", "Studies, QC and download links"]],
};

function DemoCode({ tool }: { tool: DemoTool }) {
  if (tool === "python")
    return (
      <pre className="lp-code !text-[14.5px] m-0 whitespace-pre-wrap break-words">
        <span className="p">$ </span>{PY_INSTALL}{"\n\n"}
        <span className="k">import</span> singlet{"\n"}
        adata = singlet.<span className="f">load</span>(<span className="s">"{EXAMPLE_GSE}"</span>){"\n\n"}
        <span className="c"># more like it</span>{"\n"}
        singlet.<span className="f">find</span>(<span className="s">"{PARSE_EXAMPLE.q}"</span>)
      </pre>
    );
  if (tool === "r")
    return (
      <pre className="lp-code !text-[14.5px] m-0 whitespace-pre-wrap break-words">
        <span className="f">library</span>(singlet){"\n"}
        sce &lt;- singlet::<span className="f">load</span>(<span className="s">"{EXAMPLE_GSE}"</span>){"\n\n"}
        <span className="c"># more like it</span>{"\n"}
        singlet::<span className="f">find</span>(<span className="s">"{PARSE_EXAMPLE.q}"</span>)
      </pre>
    );
  return (
    <div className="space-y-3 text-[14px]">
      <p className="rounded-[8px] bg-[var(--ink-band-2)] border border-[var(--ink-band-line)] px-3.5 py-3 leading-relaxed">Find human PBMC COVID-19 studies, check QC, load the best one.</p>
      <ol className="space-y-2 font-mono text-[12.5px] text-[var(--ink-band-muted)]">
        {[
          ["search_datasets", "reads the question, returns matching studies"],
          ["assess_study", "checks samples, conditions and files"],
          ["get_sample_qc", "reads the quality metrics of every sample"],
        ].map(([tool, what]) => (
          <li key={tool} className="flex items-baseline gap-2.5">
            <span className="text-[var(--ink-band-accent)]">→</span>
            <span>
              <span className="text-[var(--ink-band-text)]">{tool}</span> <span className="font-sans text-[13px]">{what}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Tabs for the three tools; beside them, what comes back for the example study as it is served today. */
export function Demo() {
  const [tool, setTool] = useState<DemoTool>("python");
  const s = EXAMPLE_STUDY;
  const tab = DEMO_TABS.find((t) => t.id === tool)!;
  return (
    <Section id="demo" label="Demo" tone="ink">
      <CellField cols={34} rows={12} size={18} gap={7} seed={3} focus={[0.92, 0.1]} reach={0.5} density={0.7} live={0} className="pointer-events-none hidden md:block absolute right-0 top-[-4rem] w-[720px] max-w-none" />
      <SectionHead n={1} eyebrow="See it work" title="Load any study in one line." lede="Python, R or Claude. The same study, one line." />
      <div className="mt-10 grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="flex flex-col rounded-[10px] border border-[var(--ink-band-line)] bg-[var(--ink-band)] overflow-hidden">
          <div role="tablist" aria-label="Choose a tool" className="flex items-center gap-1 border-b border-[var(--ink-band-line)] bg-[var(--ink-band-2)] px-2 pt-2">
            {DEMO_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`demo-tab-${t.id}`}
                aria-selected={tool === t.id}
                aria-controls="demo-panel"
                onClick={() => setTool(t.id)}
                className={cn("inline-flex items-center gap-2 h-10 px-3.5 rounded-t-[6px] text-[14px] font-medium border border-b-0 transition-colors", tool === t.id ? "bg-[var(--ink-band)] border-[var(--ink-band-line)] text-[var(--ink-band-text)]" : "border-transparent text-[var(--ink-band-muted)] hover:text-[var(--ink-band-text)]")}
              >
                <img src={t.logo} alt="" width={16} height={16} className="h-4 w-4 object-contain" />
                {t.label}
              </button>
            ))}
            <span className="ml-auto mr-2 hidden sm:block font-mono text-[11.5px] text-[var(--ink-band-muted)]">{tab.file}</span>
          </div>
          <div id="demo-panel" role="tabpanel" aria-labelledby={`demo-tab-${tool}`} className="flex-1 p-5 md:p-7 min-h-[232px]">
            <DemoCode tool={tool} />
          </div>
          <dl className="grid sm:grid-cols-3 border-t border-[var(--ink-band-line)] bg-[var(--ink-band-2)] text-[13px]">
            {DEMO_RETURNS[tool].map(([k, v], i) => (
              <div key={k} className={cn("px-5 py-3.5", i > 0 && "border-t sm:border-t-0 sm:border-l border-[var(--ink-band-line)]")}>
                <dt className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-[var(--ink-band-muted)]">{k}</dt>
                <dd className="mt-1">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        <figure className="m-0 rounded-[10px] border border-[var(--ink-band-line)] bg-[var(--ink-band-2)] p-5 md:p-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--ink-band-muted)]">What comes back</p>
          <p className="mt-2 font-mono text-[15px] font-medium">{s.id}</p>
          <dl className="mt-4 grid grid-cols-3 gap-4">
            {[
              [fmtInt(s.n_cells), "cells"],
              [fmtInt(s.usable_samples), "samples"],
              [fmtBytes(s.bytes), "on disk"],
            ].map(([v, k]) => (
              <div key={k}>
                <dt className="sr-only">{k}</dt>
                <dd className="font-mono text-[22px] font-medium tabular leading-none">{v}</dd>
                <dd className="mt-1.5 text-[12.5px] text-[var(--ink-band-muted)]">{k}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-5">
            <p className="mb-2 text-[12.5px] text-[var(--ink-band-muted)]">Cells per sample</p>
            <CellsPerSample onInk height={58} />
          </div>
          <p className="mt-5 text-[12.5px] text-[var(--ink-band-muted)]">Count layers in each sample</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {s.manifest.members.filter((m) => !/pool|multimap/.test(m)).map((m) => (
              <li key={m} className="rounded-[4px] border border-[var(--ink-band-line)] px-2 py-0.5 font-mono text-[11.5px]">{m}</li>
            ))}
          </ul>
          <figcaption className="mt-4 font-mono text-[11px] text-[var(--ink-band-muted)]">
            {s.id} as served on {SNAPSHOT_DATE}. <Link to={`/study/${s.id}`} className="lp-link !font-normal underline">Open the study page</Link>
          </figcaption>
        </figure>
      </div>
    </Section>
  );
}

// ── 3 · It covers your biology ───────────────────────────────────────────────────────────────────────────────────────

export function Coverage({ stats, facets }: { stats?: CorpusStats; facets?: FacetsResponse }) {
  const tissues = (facets?.tissue_group ?? []).filter((o) => o.count > 0 && !/^(Other|Multiple)/.test(o.value));
  const cellTypes = (facets?.cell_type_label ?? []).filter((o) => o.count > 0).slice(0, 10);
  return (
    <Section id="coverage" label="Coverage">
      <SectionHead
        n={2}
        eyebrow="Coverage"
        title={`Search ${tissues.length ? fmtInt(tissues.length) : ""} tissues.`}
        lede={stats ? `${fmtInt(stats.studies_with_files)} studies, ${fmtInt(stats.samples_in_files)} samples.` : undefined}
      />
      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <figure className="m-0">
          <div className="lp-fig p-5 md:p-7">
            <h3 className="mb-5 text-[15px] font-semibold">Studies by tissue</h3>
            <HBars data={tissues.slice(0, 10).map((o) => ({ label: o.value, value: o.count, href: `/browse?tissue_group=${encodeURIComponent(o.value)}` }))} labelWidth="w-[118px] sm:w-[160px]" />
          </div>
          <FigCap n={1}>The ten largest tissue groups. Each bar opens its studies. Live count.</FigCap>
        </figure>
        <figure className="m-0">
          <div className="lp-fig p-5 md:p-7">
            <h3 className="mb-5 text-[15px] font-semibold">Studies by cell type found in them</h3>
            <HBars data={cellTypes.map((o) => ({ label: o.value.replace(/-positive, alpha-beta/, "+"), value: o.count, href: searchDestination(o.value) ?? "/browse" }))} labelWidth="w-[118px] sm:w-[160px]" />
          </div>
          <FigCap n={2}>Cell Ontology labels given to cells by the pipeline, counted per study. Live count.</FigCap>
        </figure>
      </div>
    </Section>
  );
}

// ── 4 · It holds more than counts ────────────────────────────────────────────────────────────────────────────────────

const LAYERS: { name: string; what: string; art: ReactNode; note?: string }[] = [
  { name: "Spliced, unspliced and ambiguous counts", what: "Gene counts split by where the read falls, with exon, intron and multimapping-read counts alongside.", art: <GlyphSpliced /> },
  { name: "Splice junctions", what: "Reads crossing each exon-exon junction, per cell.", art: <GlyphJunctions /> },
  { name: "Poly(A) sites", what: "Counts at each polyadenylation site, per cell.", art: <GlyphPolyA /> },
  { name: "Transposable elements", what: "Per-cell counts for transposable element families.", art: <GlyphTE /> },
  { name: "V(D)J gene usage", what: "Per-cell use of T- and B-cell receptor V, D and J gene segments.", art: <GlyphVDJ />, note: "immune cells" },
  { name: "Non-host reads", what: "Per-sample summaries of microbial reads, with the rRNA report.", art: <GlyphNonHost /> },
];
const CELL_LABELS = ["Cell calls", "Cell type", "Chromosomal sex", "Genetic ancestry", "Cell-cycle phase", "Donor"];

export function Layers() {
  return (
    <Section id="layers" label="Layers" tone="band">
      <SectionHead n={3} eyebrow="Layers" title="Gene expression, and the layers behind it." lede="Splicing, poly(A) sites, transposable elements and V(D)J usage, plus per-cell labels." />
      <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {LAYERS.map((l) => (
          <li key={l.name} className="lp-fig overflow-hidden flex sm:flex-col">
            <div className="flex items-center w-[38%] shrink-0 sm:w-auto border-r sm:border-r-0 sm:border-b border-[var(--fig-line)] bg-[var(--band)] px-3 py-3 sm:px-6 sm:pt-5 sm:pb-3">{l.art}</div>
            <div className="min-w-0 p-4 sm:p-5 md:p-6">
              <h3 className="text-[16.5px] font-semibold leading-snug">
                {l.name}
                {l.note && <span className="ml-2 align-middle rounded-[4px] border border-[var(--fig-line)] px-1.5 py-0.5 font-mono text-[10px] font-normal uppercase tracking-wider text-muted-foreground">{l.note}</span>}
              </h3>
              <p className="mt-1.5 text-[14px] leading-relaxed text-muted-foreground">{l.what}</p>
            </div>
          </li>
        ))}
      </ul>
      <dl className="mt-8 flex flex-wrap items-center gap-2 text-[13.5px]">
        <dt className="mr-2 font-mono text-[11.5px] font-medium uppercase tracking-wider text-muted-foreground">Per-cell labels</dt>
        {CELL_LABELS.map((it) => (
          <dd key={it} className="lp-chip !bg-[var(--fig)] border border-[var(--fig-line)]">{it}</dd>
        ))}
        <dd className="ml-auto">
          <Link to="/docs#modalities" className="lp-link text-[14px]">Layers in the docs <ArrowRight size={15} aria-hidden="true" /></Link>
        </dd>
      </dl>
    </Section>
  );
}

// ── 5 · One pipeline, with quality control ───────────────────────────────────────────────────────────────────────────

const STEP_ICON: Record<string, ReactNode> = { reads: <IcoReads />, alignment: <IcoAlign />, counting: <IcoCount />, "cell-calling": <IcoCells />, labels: <IcoLabel />, qc: <IcoQc />, provenance: <IcoProvenance /> };

export function Pipeline({ stats }: { stats?: CorpusStats }) {
  const low = stats?.qc.rules.low_qc;
  return (
    <Section id="pipeline" label="Pipeline">
      <SectionHead n={4} eyebrow="Method" title="One pipeline for every sample." lede="Every sample goes from raw reads to labelled cells through the same steps, and each file records how it was made." />
      <ol className="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:gap-x-0 lg:grid-cols-7">
        {PIPELINE_FACTS.map((r, i) => (
          <li key={r.id} className="relative flex gap-4 lg:block lg:pr-4">
            <div className="flex items-center shrink-0">
              <span className={cn("grid place-items-center h-12 w-12 shrink-0 rounded-[8px] border", i === PIPELINE_FACTS.length - 1 ? "bg-[var(--bar-strong)] border-transparent text-[var(--primary-foreground)]" : "bg-[var(--art-fill)] border-[var(--fig-line)] lp-accent")}>{STEP_ICON[r.id]}</span>
              {i < PIPELINE_FACTS.length - 1 && <span className="hidden lg:block h-px flex-1 ml-2 bg-[var(--border-strong)]" aria-hidden="true" />}
            </div>
            <div className="min-w-0">
              <p className="lg:mt-3 font-mono text-[11px] text-muted-foreground">{String(i + 1).padStart(2, "0")}</p>
              <h3 className="text-[15px] font-semibold">{r.topic}</h3>
              <p className="mt-1 text-[13.5px] leading-snug text-muted-foreground">{r.what}</p>
            </div>
          </li>
        ))}
      </ol>

      <div id="qc" className="mt-14 scroll-mt-20 grid gap-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] items-center">
        <div>
          <h3 className="text-[26px] md:text-[30px] leading-[1.1] font-semibold tracking-tight"><Stop>Quality control on every sample.</Stop></h3>
          <p className="mt-3 text-[16px] leading-relaxed text-muted-foreground">Every sample is measured. Samples below the QC cut-off are flagged and left out of counts and search by default.</p>
          <ul className="mt-5 space-y-2 text-[14.5px]">
            {[
              `At least ${Math.round((low?.min_mapping_rate ?? 0.2) * 100)}% of reads map to the reference`,
              `The median cell has ${low?.min_median_genes ?? 30} or more genes`,
              `At least ${low?.min_cells_called ?? 20} cells are called`,
            ].map((t) => (
              <li key={t} className="flex items-start gap-2.5">
                <Check size={17} strokeWidth={2.2} className="mt-0.5 shrink-0 lp-accent" aria-hidden="true" />
                {t}
              </li>
            ))}
          </ul>
          <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[14.5px]">
            <Link to="/about" className="lp-link">How each sample is processed <ArrowRight size={15} aria-hidden="true" /></Link>
            <Link to="/docs" className="lp-link">Documentation <ArrowRight size={15} aria-hidden="true" /></Link>
          </p>
        </div>
        <figure className="m-0">
          <div className="lp-fig p-5 md:p-7">{stats ? <QcFunnel steps={sampleFunnel(stats.accounting)} /> : <div className="h-48" />}</div>
          <FigCap n={3}>Samples from GEO to a downloadable, approved sample. Live count.</FigCap>
        </figure>
      </div>
    </Section>
  );
}

// ── 6 · It is small and fast ─────────────────────────────────────────────────────────────────────────────────────────

/** The two ends of the published comparison (charts.tsx FORMAT_COMPRESSION): compression against uncompressed. */
const FORMAT_CALLOUTS: [string, string][] = [
  ["9.5×", "compression in singlet's format, against the uncompressed matrix"],
  ["2.7×", "compression in H5AD with gzip, on the same basis"],
];

export function FormatAndSpeed() {
  const m = EXAMPLE_STUDY.manifest;
  const exon = m.first_sample.exon;
  const rows: [string, string, string][] = [
    ["Study manifest", "Lists every sample and the byte range of each part", fmtBytes(m.bytes)],
    ["One sample", "One HTTP range read; no need to download the study", `${fmtBytes(m.sample_bytes_median)} median`],
    ["Just your cells", "The cell index points at the chunks that hold them", exon?.chunks ? `a few of ${fmtInt(exon.chunks)} chunks` : "a few chunks"],
  ];
  return (
    <Section id="format" label="File size and speed" tone="band">
      <SectionHead n={5} eyebrow="Format" title={`${H5AD_PAIRED} smaller than AnnData.`} lede="Size of a count matrix in each format; uncompressed = 100%." />
      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <figure className="m-0 flex flex-col">
          <div className="lp-fig flex-1 flex flex-col p-5 md:p-7">
            <h3 className="text-[19px] font-semibold tracking-tight">One count matrix, six formats.</h3>
            <p className="mt-1.5 mb-6 text-[14px] text-muted-foreground">Shorter is smaller. The singlet bar is the same matrix in a .s1 object.</p>
            <FormatSizeChart />
            <dl className="mt-auto pt-7 grid grid-cols-2 gap-5">
              {FORMAT_CALLOUTS.map(([v, k]) => (
                <div key={k} className="border-t border-[var(--fig-line)] pt-3.5">
                  <dd className="font-mono text-[30px] font-medium tabular leading-none tracking-tight">{v}</dd>
                  <dt className="mt-2 text-[13px] leading-snug text-muted-foreground">{k}</dt>
                </div>
              ))}
            </dl>
          </div>
          <FigCap n={4}>{FORMAT_NOTE} Published benchmark.</FigCap>
        </figure>
        <figure id="speed" className="m-0 scroll-mt-20 flex flex-col">
          <div className="lp-fig flex-1 p-5 md:p-7">
            <h3 className="text-[19px] font-semibold tracking-tight">Fast because of how it is stored.</h3>
            <p className="mt-1.5 text-[14px] text-muted-foreground">Fetch a whole study, one sample, or just the cells you need.</p>
            <ZoomArt samples={m.n_samples} className="mt-5" />
            <ol className="mt-4 divide-y divide-[var(--fig-line)]">
              {rows.map(([what, how, size]) => (
                <li key={what} className="flex items-baseline justify-between gap-4 py-2.5">
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold">{what}</span>
                    <span className="block text-[12.5px] text-muted-foreground">{how}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[13px] tabular">{size}</span>
                </li>
              ))}
            </ol>
          </div>
          <FigCap n={5}>Sizes measured on {EXAMPLE_STUDY.id} ({fmtInt(m.n_samples)} samples, {fmtInt(EXAMPLE_STUDY.n_cells)} cells) on {SNAPSHOT_DATE}.</FigCap>
        </figure>
      </div>
    </Section>
  );
}

// ── 7 · Search ───────────────────────────────────────────────────────────────────────────────────────────────────────

export function PlainEnglish() {
  return (
    <Section id="search" label="Search">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-center">
        <div>
          <SectionHead n={6} eyebrow="Search" title="Search in plain English." lede="Ask the way you would ask a colleague. You see the filters it becomes, and can change them." />
          <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[14.5px]">
            <a href="#hero-search" onClick={focusSearch} className="lp-link">Try a search <ArrowUp size={15} aria-hidden="true" /></a>
            <Link to="/ai-search" className="lp-link">What AI Search adds <ArrowRight size={15} aria-hidden="true" /></Link>
          </p>
        </div>
        <figure className="m-0">
          <div className="lp-fig p-5 md:p-7">
            <QueryParse large results />
          </div>
          <FigCap n={6}>A real question as the built-in vocabulary reads it, and the first studies it finds. Measured {SNAPSHOT_DATE}.</FigCap>
        </figure>
      </div>
    </Section>
  );
}

// ── 8 · What reprocessing adds ───────────────────────────────────────────────────────────────────────────────────────

const COMPARE: [string, string, string][] = [
  ["Starting point", "The authors' processed matrix", "Every raw read deposited in SRA"],
  ["Processing", "Different for each study", "One pipeline, one reference per species"],
  ["Contents", "Usually gene counts", "Spliced, unspliced and ambiguous counts, junctions, poly(A) sites, transposable elements, V(D)J usage"],
  ["Cell calls", "The authors' own filter", "A statistical test with a false discovery rate for every barcode"],
  ["Quality control", "Whatever the paper reports", "Measured for every sample; low-quality samples flagged"],
  ["Format", ".rds, .h5ad, .mtx, .csv and others", "One .s1 object per sample, loaded as AnnData, SingleCellExperiment or Seurat"],
  ["Licence", "Not always stated", "CC0"],
];

const COMPARE_COLS = ["Supplementary file on GEO", "The study on singlet.bio"];
/** On a phone each cell is a block that names its column. */
const CELL_LABEL = "max-md:before:content-[attr(data-label)] max-md:before:block max-md:before:mb-1 max-md:before:font-mono max-md:before:text-[10.5px] max-md:before:uppercase max-md:before:tracking-wider max-md:before:text-muted-foreground";

export function Compare() {
  return (
    <Section id="compare" label="What reprocessing adds" tone="band">
      <SectionHead n={7} eyebrow="Why reprocess" title="The same study, made comparable with every other." lede="A supplementary file on GEO holds what its authors chose to share. singlet.bio starts again from the reads." />
      <div className="mt-10 lp-fig overflow-hidden">
        <table className="w-full text-left text-[14.5px] border-collapse max-md:block">
          <thead className="max-md:sr-only">
            <tr className="border-b border-[var(--fig-line)]">
              <th scope="col" className="w-[22%] px-5 py-3.5 font-mono text-[11.5px] font-medium uppercase tracking-wider text-muted-foreground"><span className="sr-only">Aspect</span></th>
              <th scope="col" className="w-[33%] px-5 py-3.5 font-mono text-[11.5px] font-medium uppercase tracking-wider text-muted-foreground">{COMPARE_COLS[0]}</th>
              <th scope="col" className="px-5 py-3.5 font-mono text-[11.5px] font-medium uppercase tracking-wider lp-accent bg-[var(--art-fill)]">{COMPARE_COLS[1]}</th>
            </tr>
          </thead>
          <tbody className="max-md:block">
            {COMPARE.map(([aspect, before, after]) => (
              <tr key={aspect} className="border-b border-[var(--fig-line)] last:border-b-0 align-top max-md:block max-md:p-4">
                <th scope="row" className="px-5 py-3.5 font-semibold max-md:block max-md:p-0 max-md:text-[16px]">{aspect}</th>
                <td data-label={COMPARE_COLS[0]} className={cn("px-5 py-3.5 text-muted-foreground max-md:block max-md:px-0 max-md:pt-2.5 max-md:pb-0", CELL_LABEL)}>{before}</td>
                <td data-label={COMPARE_COLS[1]} className={cn("px-5 py-3.5 bg-[var(--art-fill)] max-md:block max-md:mt-3 max-md:rounded-[6px] max-md:px-3 max-md:py-2.5", CELL_LABEL)}>
                  <span className="flex items-start gap-2.5">
                    <Check size={17} strokeWidth={2.2} className="mt-0.5 shrink-0 lp-accent" aria-hidden="true" />
                    {after}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ── 10 · Questions ───────────────────────────────────────────────────────────────────────────────────────────────────

export const FAQ: { q: string; a: string; link?: { to: string; label: string } }[] = [
  { q: "Is it free, and do I need an account?", a: "It is free. The data is CC0 and downloads need no account and no key. A free account raises the daily AI search limit and is what the Claude connector signs in with." },
  { q: "Where does the data come from?", a: "From GEO and SRA. Each study is reprocessed from all of its raw reads; the authors' processed matrices are not used. Sample characteristics from GEO are kept word for word.", link: { to: "/about#sources", label: "From GEO to raw reads" } },
  { q: "How is a sample processed?", a: "Spliced alignment to the reference genome of the species with GENCODE annotation, counting with each molecule counted once, statistical cell calling, per-cell labels and quality control. The source runs, reference, annotation and software are recorded in every file.", link: { to: "/about", label: "Follow a sample" } },
  { q: "What is in a file?", a: "Raw counts, nothing normalised or batch-corrected: spliced, unspliced and ambiguous gene counts, splice junctions, poly(A) sites, transposable elements and V(D)J gene usage, with cell calls, per-cell labels, QC and provenance.", link: { to: "/docs#modalities", label: "Layers in the docs" } },
  { q: "Which tools can open it?", a: "Python (AnnData) and R (SingleCellExperiment or Seurat) in one line, and Claude through the MCP connector. A JSON API and Croissant metadata are documented.", link: { to: "/docs", label: "Documentation" } },
  { q: "What is left out?", a: "Genotypes and mitochondrial variants are never released. Samples below the QC cut-off are flagged and left out of counts and search by default.", link: { to: "/about#governance", label: "Governance" } },
  { q: "How do I cite it?", a: "Cite the original GEO study and singlet.bio, with the date you accessed the data.", link: { to: "/about#cite", label: "Citation text" } },
];

export function Faq() {
  return (
    <Section id="faq" label="Questions">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
        <SectionHead n={9} eyebrow="Questions" title="Before you download." lede={<>Something else? <a href={`${GITHUB_REPO}/issues`} target="_blank" rel="noopener noreferrer" className="lp-link">Ask on GitHub</a>.</>} />
        <div className="border-t border-border">
          {FAQ.map((f, i) => (
            <details key={f.q} open={i === 0} className="group border-b border-border">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[17px] font-semibold [&::-webkit-details-marker]:hidden">
                {f.q}
                <span className="grid place-items-center h-7 w-7 shrink-0 rounded-[5px] border border-[var(--border-strong)] text-muted-foreground" aria-hidden="true"><Plus size={15} className="transition-transform group-open:rotate-45" /></span>
              </summary>
              <p className="pb-5 pr-10 text-[15px] leading-relaxed text-muted-foreground">
                {f.a}{" "}
                {f.link && <Link to={f.link.to} className="lp-link">{f.link.label} <ArrowRight size={14} aria-hidden="true" /></Link>}
              </p>
            </details>
          ))}
        </div>
      </div>
    </Section>
  );
}

// ── 11 · Start ───────────────────────────────────────────────────────────────────────────────────────────────────────

export function FinalCta({ stats }: { stats?: CorpusStats }) {
  return (
    <Section id="start" label="Start" tone="ink" className="!pt-20 !pb-40 md:!pt-24 md:!pb-48">
      <CellField cols={52} rows={7} size={20} gap={8} seed={21} focus={[0.5, 1.15]} reach={0.5} density={0.82} lit={[[26, 5]]} live={0.05} className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-[calc(100%+2.25rem)] w-[1456px] max-w-none" />
      <div className="relative mx-auto max-w-[720px] text-center">
        <h2 className="lp-h2"><Stop>Start with a question.</Stop></h2>
        <p className="lp-lede mt-4 mx-auto">
          {stats ? `${fmtInt(stats.studies_with_files)} studies` : "Every study"} reprocessed from raw reads, free to search, load and build on.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <a href="#hero-search" onClick={focusSearch} className="lp-btn-primary">Search the atlas <ArrowUp size={16} aria-hidden="true" /></a>
          <Link to="/browse" className="lp-btn-quiet">Browse studies</Link>
          <Link to="/docs" className="lp-btn-quiet">Read the docs</Link>
        </div>
        <ul className="mt-8 flex flex-wrap justify-center gap-2 text-[13px]">
          {["CC0 data", "No account to download", "Python, R and a Claude connector"].map((t) => (
            <li key={t} className="rounded-[5px] border border-[var(--ink-band-line)] bg-[var(--ink-band)] px-3 py-1 text-[var(--ink-band-muted)]">{t}</li>
          ))}
        </ul>
      </div>
    </Section>
  );
}
