/**
 * The home page below the first screen: what a visitor cares about (speed, quality, scope) and the three ways to take
 * the cells into their own tools (an AI workspace, Python, R). Each part is a heading, a few sentences and one plain
 * figure. How the data is made is on /about, not here (docs/LANDING.md).
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Copy } from "lucide-react";
import bench from "@/generated/retrieval-bench.json";
import type { CorpusStats } from "@/integrations/api/types";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { EXAMPLE_GSE, PY_INSTALL } from "@/lib/install-snippets";
import { claudeCodeConfigNoKey, cursorConfigNoKey, MCP_URL } from "@/lib/mcp-snippets";
import { searchDestination } from "@/lib/search-routing";
import { tidy } from "@/integrations/api/cells";
import { CONTRASTS, LEAD_SEARCH } from "@/lib/snapshot";
import { cn } from "@/lib/utils";

export function Section({ id, label, band, children, className }: { id: string; label: string; band?: boolean; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-label={label} className={cn("lp-section scroll-mt-14", band && "lp-band", className)}>
      <div className="container-site">{children}</div>
    </section>
  );
}

/** A value to copy: an install line or an address. */
export function CopyLine({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };
  return (
    <button type="button" onClick={copy} aria-label={`Copy ${label}: ${value}`} className="group flex w-full items-center justify-between gap-3 rounded-[8px] bg-[var(--bar-track)] px-3.5 h-11 font-mono text-[13.5px] text-left hover:bg-[var(--tile-3)] transition-colors">
      <span className="truncate">{value}</span>
      <span className="shrink-0 inline-flex items-center gap-1 font-sans text-[12px] text-muted-foreground group-hover:text-foreground">
        {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  );
}

/** Code on its dark ground, with a way to copy it in its corner. Lines are kept short enough to fit a phone. */
function Code({ code, label, wrap, className }: { code: string; label: string; wrap?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={cn("relative", className)}>
      <pre className={cn("lp-codeblock h-full pr-4 pt-10", wrap ? "whitespace-pre-wrap break-all" : "whitespace-pre")} tabIndex={0} aria-label={label}>
        {code}
      </pre>
      <button
        type="button"
        onClick={() => void navigator.clipboard?.writeText(code).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))}
        aria-label={`Copy ${label}`}
        className="absolute right-2 top-1.5 inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-[12.5px] text-[var(--ink-band-text)] opacity-75 transition-opacity hover:opacity-100"
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

const seconds = (s: number): string => (s >= 120 ? `${(s / 60).toFixed(s < 600 ? 1 : 0)} min` : `${s < 10 ? s.toFixed(1) : Math.round(s)} s`);
// The day it was where the measuring was done (Michigan), so a reader there never sees tomorrow's date.
const day = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Detroit" });

// ── Speed ────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Timed {
  ask: string;
  how: string;
  seconds: number;
  at?: string;
  cells?: number;
  studies?: number;
  genes?: string[];
  groups?: { name: string; cells: number }[];
}

/** What a timed request returned, in words. */
function got(r: Timed): string {
  const and = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  switch (r.how) {
    case "compare":
      return `${r.groups?.length === 2 ? "Two" : fmtInt(r.groups?.length ?? 0)} groups set side by side: ${and((r.groups ?? []).map((g) => `${fmtInt(g.cells)} ${g.name} cells`))}`;
    case "python":
      return `${fmtInt(r.cells ?? 0)} cells loaded into Python`;
    case "genes":
      return `${and(r.genes ?? [])} compared by cell type across ${fmtInt(r.cells ?? 0)} of them`;
    case "files":
      return `${fmtInt(r.cells ?? 0)} cells with every gene, downloaded as standard matrix files`;
    default:
      return `${fmtInt(r.cells ?? 0)} cells found in ${fmtInt(r.studies ?? 0)} studies`;
  }
}

/** Requests as a visitor would type them, each with how long it took (scripts/cells/retrieval-bench.mjs). */
export function Speed() {
  const all = bench.requests as Timed[];
  // The slow case is said in a sentence, with its own measurement, rather than given a row; the bulk download as
  // files is the same request as another row and is left to the docs.
  const slow = all.filter((r) => r.how === "python" && r.seconds >= 60).sort((a, b) => b.seconds - a.seconds)[0];
  const rows = all.filter((r) => r.how !== "files" && r !== slow);
  const dates = [...new Set([...rows, ...(slow ? [slow] : [])].map((r) => day(r.at ?? bench.at)))];
  const about = (s: number) => (s < 75 ? "about a minute" : s < 105 ? "about a minute and a half" : `about ${Math.round(s / 60)} minutes`);
  return (
    <Section id="speed" label="Speed" band>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <div>
          <h2 className="lp-h2">Ask in a sentence. The answer is back before you look up.</h2>
          <p className="lp-lede mt-4">
            Each line is something to type into the box, with the time from pressing Enter to having what it asked for. Cells of a common type arrive in seconds.
            {slow && ` A type spread thin across many studies takes longer: ${slow.ask} took ${about(slow.seconds)}.`}
          </p>
        </div>
        <figure className="m-0">
          <ol>
            {rows.map((r, i) => (
              <li key={`${r.how}-${r.ask}`} className={cn("grid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-1 py-4 lp-hair", i > 0 && "border-t")}>
                <Link to={searchDestination(r.ask) ?? "/search"} className="lp-ask justify-self-start text-left text-[17px] font-medium">
                  {r.ask}
                </Link>
                <span className="row-span-2 self-center font-mono text-[22px] font-medium tabular lp-accent">{seconds(r.seconds)}</span>
                <span className="text-[15px] text-muted-foreground tabular">{got(r)}</span>
              </li>
            ))}
          </ol>
          <figcaption className="mt-3 text-[13px] text-muted-foreground">
            Timed on {dates.length > 1 ? `${dates.slice(0, -1).join(", ")} and ${dates[dates.length - 1]}` : dates[0]} from a university connection, without an account.
          </figcaption>
        </figure>
      </div>
    </Section>
  );
}

// ── Quality ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What is true of every cell in the atlas: the checks a cell and its sample pass before it can be found. */
export function Quality({ stats }: { stats?: CorpusStats }) {
  const low = stats?.qc.rules.low_qc;
  const mapping = Math.round((low?.min_mapping_rate ?? 0.2) * 100);
  const genes = low?.min_median_genes ?? 30;
  const called = low?.min_cells_called ?? 20;
  const checks: [string, string][] = [
    ["Rebuilt from the raw reads", "Its study's sequencing reads were taken from the public archive and processed again. Nothing is copied from a study's own processed files."],
    ["One pipeline", "The same alignment and counting steps for every study, so cells from different laboratories can be set side by side."],
    ["One reference per species", "Human cells are aligned to GRCh38 with GENCODE v44. Every species has one fixed genome and annotation."],
    ["Counted the way its library was built", "The barcode and molecule layout is read from the reads themselves, not taken on trust from the record."],
    ["A real cell", "Told apart from an empty droplet by a statistical test, barcode by barcode."],
    ["From a sample whose reads map", `At least ${mapping}% of the sample's reads map to the reference.`],
    ["From a sample with real signal", `The sample's typical cell shows at least ${genes} genes.`],
    ["From a sample with enough cells", `At least ${called} cells were called in it.`],
    ["Species checked", "The sample's reads match the species it is filed under."],
    ["Labelled and traceable", "It carries a cell type, a sex and, where the reads allow, an ancestry, each called the same way in every study, and it traces back to its public sample and study."],
  ];
  return (
    <Section id="quality" label="Quality">
      <div className="max-w-[720px]">
        <h2 className="lp-h2">Every cell clears the same ten checks.</h2>
        <p className="lp-lede mt-4">You never have to ask how a dataset was processed, or filter out the failed samples yourself. A cell can be found here only if all of this is true of it.</p>
      </div>
      <ol className="mt-10 grid gap-x-14 md:grid-cols-2">
        {checks.map(([title, text], i) => (
          <li key={title} className={cn("flex gap-3.5 py-4 lp-hair", i > 0 && "border-t", i === 1 && "md:border-t-0")}>
            <Check size={20} strokeWidth={2.4} className="lp-accent mt-[3px] shrink-0" aria-hidden="true" />
            <p className="text-[16px] leading-relaxed">
              <span className="font-semibold">{title}.</span> <span className="text-muted-foreground">{text}</span>
            </p>
          </li>
        ))}
      </ol>
      <p className="mt-8">
        <Link to="/about#qc" className="lp-link">
          How every sample is processed <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </p>
    </Section>
  );
}

// ── Scope ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const SHADES = [
  "var(--bar-strong)",
  "color-mix(in srgb, var(--bar-strong) 72%, var(--band))",
  "color-mix(in srgb, var(--bar-strong) 50%, var(--band))",
  "color-mix(in srgb, var(--bar-strong) 32%, var(--band))",
  "color-mix(in srgb, var(--bar-strong) 18%, var(--band))",
];

/**
 * What comes back for one question, as the atlas answered it when the page was built: every bar is all of the
 * matching cells, divided the way the search page lets you narrow them. The figure opens that search.
 */
export function AnswerFigure() {
  const divisions = LEAD_SEARCH.divisions ?? [];
  if (!divisions.length) return null;
  const total = LEAD_SEARCH.cells;
  // Each bar is the cells that record the field: most studies say nothing of treatment, and an empty track would
  // read as cells with no labels at all.
  // Cell type and sex are called for every cell, so their bars are of all the cells.
  const known = (d: (typeof divisions)[number]) => (["cell_type", "sex"].includes(d.field) ? total : d.parts.reduce((n, p) => n + p.cells, 0) || 1);
  const pct = (cells: number, of: number) => Math.max(1, Math.round((cells / of) * 100));
  return (
    <figure className="m-0">
      <figcaption className="text-[16px]">
        <Link to={searchDestination(LEAD_SEARCH.q) ?? "/search"} className="lp-ask font-medium">
          {LEAD_SEARCH.q}
        </Link>
        <span className="text-muted-foreground tabular">{` is ${fmtInt(total)} cells. This is how they divide.`}</span>
      </figcaption>
      <dl className="mt-6 space-y-6">
        {divisions.map((d) => (
          <div key={d.field}>
            <dt className="text-[14px] text-muted-foreground">
              {d.name}
              {known(d) / total < 0.9 && ", where the study recorded it"}
            </dt>
            <dd className="mt-2">
              <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-[var(--bar-track)]" role="img" aria-label={d.parts.map((p) => `${tidy(p.label)} ${pct(p.cells, known(d))}%`).join(", ")}>
                {d.parts.map((p, i) => (
                  <span key={p.label} className="lp-grow h-full border-r-2 border-[var(--band)] last:border-r-0" style={{ width: `${(p.cells / known(d)) * 100}%`, background: SHADES[i] ?? SHADES[SHADES.length - 1] }} />
                ))}
              </div>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13.5px] tabular">
                {d.parts.slice(0, 4).map((p, i) => (
                  <li key={p.label} className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: SHADES[i] }} aria-hidden="true" />
                    {tidy(p.label)}
                    <span className="text-muted-foreground">{pct(p.cells, known(d))}%</span>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

const WAYS = ["cell type", "tissue", "disease", "sex", "ancestry", "age", "treatment", "assay"];

export function Scope({ stats }: { stats?: CorpusStats }) {
  return (
    <Section id="scope" label="Scope" band>
      <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
        <div>
          <h2 className="lp-h2 tabular">{`${stats ? `${fmtCompact(stats.cells_in_files)} cells` : "Millions of cells"}, already labelled.`}</h2>
          <p className="lp-lede mt-4">
            Each cell carries its type, sex and ancestry, and everything its study recorded about the donor. Ask by {WAYS.slice(0, -1).join(", ")} or {WAYS[WAYS.length - 1]}, alone or together.
          </p>
          {CONTRASTS.length > 0 && (
            <>
              <h3 className="lp-h3 mt-10">Both sides of a comparison</h3>
              <p className="lp-text mt-1.5">Name two groups in one sentence, or keep one search and then the other. The search sets them side by side and tells you what else differs between them.</p>
              <ul className="mt-3">
                {CONTRASTS.map((c, i) => (
                  <li key={c.name} className={cn("flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3 text-[15.5px] lp-hair", i > 0 && "border-t")}>
                    <Link to={searchDestination(c.a.q) ?? "/search"} className="lp-ask">
                      {c.a.q}
                    </Link>
                    <span className="text-muted-foreground">and</span>
                    <Link to={searchDestination(c.b.q) ?? "/search"} className="lp-ask">
                      {c.b.q}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <AnswerFigure />
      </div>
    </Section>
  );
}

// ── In an AI workspace ───────────────────────────────────────────────────────────────────────────────────────────────

type Workspace = "claude" | "codex" | "claude-code" | "chatgpt" | "cursor";
const WORKSPACES: [Workspace, string][] = [
  ["claude", "Claude"],
  ["codex", "Codex"],
  ["claude-code", "Claude Code"],
  ["chatgpt", "ChatGPT"],
  ["cursor", "Cursor"],
];

const CODEX = `codex mcp add singlet --url ${MCP_URL}
codex mcp login singlet`;

function Steps({ steps }: { steps: ReactNode[] }) {
  return (
    <ol className="space-y-4">
      {steps.map((s, i) => (
        <li key={i} className="grid grid-cols-[28px_1fr] gap-x-3 text-[16px] leading-relaxed">
          <span className="font-mono text-[15px] text-muted-foreground tabular" aria-hidden="true">
            {i + 1}.
          </span>
          <div className="min-w-0">{s}</div>
        </li>
      ))}
    </ol>
  );
}

/** The three steps every workspace shares, drawn as tiles joined by a line. */
function Flow() {
  const steps: [string, string][] = [
    ["Add the connector", "Paste one address into your AI app, or run one command."],
    ["Sign in with Google or GitHub", "The first sign-in creates your free singlet.bio account. There is no key to copy."],
    ["Ask for cells", "Your assistant searches the atlas, checks studies and hands you the data."],
  ];
  return (
    <ol className="grid gap-6 md:grid-cols-3 md:gap-0" aria-label="How to connect">
      {steps.map(([title, text], i) => (
        <li key={title} className="relative flex gap-4 md:flex-col md:gap-4 md:pr-8">
          {i < steps.length - 1 && <span className="absolute hidden md:block left-11 right-0 top-[18px] h-px bg-[var(--tile-3)]" aria-hidden="true" />}
          <span className="lp-step-num relative" aria-hidden="true">
            {i + 1}
          </span>
          <div>
            <h3 className="lp-h3">{title}</h3>
            <p className="lp-text mt-1">{text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** How to add the connector, for the workspace the visitor uses. The steps are the ones on /docs/mcp. */
export function Connector() {
  const [where, setWhere] = useState<Workspace>("claude");
  const address = <CopyLine value={MCP_URL} label="the connector address" />;
  const signIn = "Sign in to singlet.bio with Google or GitHub when the browser opens. New here? That sign-in creates your free account.";
  const steps: Record<Workspace, ReactNode[]> = {
    claude: [
      "In Claude on the web, the desktop app or your phone, open Settings, then Connectors. This is the same for Claude for Science.",
      <>Choose “Add custom connector” and paste this address:<div className="mt-2">{address}</div></>,
      `Press Connect. ${signIn}`,
    ],
    codex: [<>Run these two lines in your terminal:<div className="mt-2"><Code code={CODEX} label="the Codex commands" wrap /></div></>, signIn],
    "claude-code": [<>Run this in your terminal:<div className="mt-2"><Code code={claudeCodeConfigNoKey} label="the Claude Code command" wrap /></div></>, "In Claude Code, type /mcp and choose singlet.", signIn],
    chatgpt: ["Turn on Developer mode, then open Settings, then Connectors, and choose Create.", <>Choose OAuth and paste this address:<div className="mt-2">{address}</div></>, signIn],
    cursor: [<>Put this in <code className="font-mono text-[14px]">~/.cursor/mcp.json</code>:<div className="mt-2"><Code code={cursorConfigNoKey} label="the Cursor configuration" /></div></>, "Open Cursor's settings and turn the singlet server on.", signIn],
  };
  return (
    <Section id="connect" label="Connect your AI" band>
      <div className="max-w-[760px]">
        <h2 className="lp-h2">Connect your AI in under a minute.</h2>
        <p className="lp-lede mt-4">Add the singlet.bio connector to the assistant you already use. Then ask for cells in the conversation you are already having.</p>
      </div>
      <div className="mt-10">
        <Flow />
      </div>
      <div className="mt-12 grid gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-16">
        <div>
          <div role="group" aria-label="Your AI app" className="flex flex-wrap gap-2">
            {WORKSPACES.map(([id, name]) => (
              <button key={id} type="button" className="lp-pill" aria-pressed={where === id} onClick={() => setWhere(id)}>
                {name}
              </button>
            ))}
          </div>
          <div className="mt-6">
            <Steps steps={steps[where]} />
          </div>
          <p className="mt-6 text-[14.5px] leading-relaxed text-muted-foreground">
            <Link to="/docs/mcp" className="lp-link">
              VS Code, other clients and API keys <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </p>
        </div>
        <div>
          <p className="lp-text">Once it is connected, ask something like:</p>
          <ul className="mt-3 space-y-3 text-[16px] leading-relaxed">
            <li className="rounded-[10px] bg-[var(--background)] px-4 py-3">“How many T cells from the lungs of people with idiopathic pulmonary fibrosis does singlet have, and in which studies?”</li>
            <li className="rounded-[10px] bg-[var(--background)] px-4 py-3">“Find T cells from the blood of healthy donors and of COVID-19 patients, and tell me what else differs between the two groups.”</li>
            <li className="rounded-[10px] bg-[var(--background)] px-4 py-3">“Load GSE136831 into Python and plot the cell types.”</li>
          </ul>
        </div>
      </div>
    </Section>
  );
}

// ── Search on singlet.bio ────────────────────────────────────────────────────────────────────────────────────────────

/** The same atlas without an assistant: the search page, shown as it really answers (a screenshot of singlet.bio/search). */
export function SearchHere({ ask }: { ask: ReactNode }) {
  return (
    <Section id="search" label="Search on singlet.bio" band>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:items-center lg:gap-14">
        <div>
          <h2 className="lp-h2">Or ask right here, in plain English.</h2>
          <p className="lp-lede mt-4">The search page reads your sentence, counts the matching cells across every study and gives you the files, the Python and R lines, or a link for your assistant.</p>
          <div className="mt-8">{ask}</div>
        </div>
        <figure className="m-0">
          <div className="lp-shot">
            <div className="lp-shot-bar" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-[var(--tile-3)]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[var(--tile-3)]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[var(--tile-3)]" />
              <span className="ml-3 truncate font-mono text-[12px] text-muted-foreground">singlet.bio/search</span>
            </div>
            <picture>
              <source srcSet="/img/home/search-dark.webp" media="(prefers-color-scheme: dark)" />
              <img src="/img/home/search-light.webp" width={1600} height={1000} loading="lazy" decoding="async" className="block h-auto w-full" alt="The singlet.bio search page answering “T cells in lung from people with idiopathic pulmonary fibrosis”: 28,736 cells from 69 samples in 6 studies, with a panel to download them." />
            </picture>
          </div>
          <figcaption className="mt-3 text-[13px] text-muted-foreground">A real answer from singlet.bio/search, captured December 2026.</figcaption>
        </figure>
      </div>
    </Section>
  );
}

// ── How to cite ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const SITE_CITATION = (year: number) => `DeBruine Lab, Grand Valley State University. singlet.bio: public single-cell RNA-seq studies, reprocessed from raw reads. https://singlet.bio (accessed ${year}).`;

export function Cite() {
  return (
    <Section id="cite" label="Cite">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <div>
          <h2 className="lp-h2">Cite singlet.bio</h2>
          <p className="lp-lede mt-4">Cite the original study and singlet.bio. Developed by the DeBruine Lab at Grand Valley State University.</p>
        </div>
        <div className="self-center">
          <CopyBlock value={SITE_CITATION(new Date().getFullYear())} label="the citation" />
        </div>
      </div>
    </Section>
  );
}

/** A longer value to copy, wrapped. */
function CopyBlock({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <p className="rounded-[10px] bg-[var(--band)] px-4 py-4 pr-24 text-[15px] leading-relaxed">{value}</p>
      <button
        type="button"
        onClick={() => void navigator.clipboard?.writeText(value).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))}
        aria-label={`Copy ${label}`}
        className="absolute right-2 top-2 inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-[12.5px] text-muted-foreground hover:text-foreground"
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

// ── In Python and R ──────────────────────────────────────────────────────────────────────────────────────────────────

const PYTHON = `${PY_INSTALL}

import singlet

# a study, as AnnData
adata = singlet.load("${EXAMPLE_GSE}")

# then any file you need
adata.write_h5ad("study.h5ad")
adata.write_loom("study.loom")
adata.write_zarr("study.zarr")`;

const R = `remotes::install_github(
  "Singlet-Bio/singlet", subdir = "r")

library(singlet)

t_cells <- list(
  cell_type = "T cell",
  tissue = "blood",
  organism = "Homo sapiens")

# SingleCellExperiment, or as = "seurat"
sce <- singlet_fetch_cells(
  t_cells, max_cells = 10000)
saveRDS(sce, "t_cells.rds")`;

/** The packages: the cells arrive as the object a visitor's tools already use, and leave as any file they write. */
export function Access() {
  return (
    <Section id="access" label="Python and R">
      <div className="max-w-[760px]">
        <h2 className="lp-h2">Two lines in Python or R.</h2>
        <p className="lp-lede mt-4">One line loads a study, or the cells of a search, as the object your tools already use: AnnData in Python, SingleCellExperiment or Seurat in R. From there you write whatever file you need.</p>
      </div>
      <div className="mt-10 grid gap-10 lg:grid-cols-2 lg:gap-12">
        <div className="flex min-w-0 flex-col">
          <h3 className="lp-h3">Python</h3>
          <Code code={PYTHON} label="the Python example" className="mt-3 flex-1" />
        </div>
        <div className="flex min-w-0 flex-col">
          <h3 className="lp-h3">R</h3>
          <Code code={R} label="the R example" className="mt-3 flex-1" />
        </div>
      </div>
      <p className="lp-text mt-8 max-w-[760px]">
        Prefer plain files? Every answer on the search page downloads as standard matrix files, which Scanpy and Seurat open as they are, and comes with the Python and R lines that fetch the same cells.{" "}
        <Link to="/docs" className="lp-link">
          The full reference <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </p>
    </Section>
  );
}

// ── Research preview ─────────────────────────────────────────────────────────────────────────────────────────────────

export function Preview() {
  return (
    <Section id="preview" label="Research preview" band>
      <div className="mx-auto max-w-[720px] text-center">
        <h2 className="lp-h2">Ask for your first cells.</h2>
        <p className="lp-lede mt-4">singlet.bio is in research preview and is currently free to use. Search and download without an account, and sign in to keep what you find.</p>
        <p className="mt-7">
          <Link to="/search" className="lp-btn-primary">
            Ask for cells <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </p>
      </div>
    </Section>
  );
}
