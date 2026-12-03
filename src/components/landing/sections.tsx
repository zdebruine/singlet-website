/**
 * The home page below the search box: four things a visitor cares about (speed, quality, scope, access), each a
 * heading, a few sentences and one plain figure, and what it costs. How the data is made is on /about, not here
 * (docs/LANDING.md).
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Copy } from "lucide-react";
import bench from "@/generated/retrieval-bench.json";
import { cellsForCost, FREE_ACCOUNT_COST_USD, FREE_VISITOR_COST_USD, PRICE_PER_MILLION_CELLS_USD, SUBSCRIPTION_USD_PER_MONTH } from "../../../functions/_shared/billing-model";
import type { CorpusStats } from "@/integrations/api/types";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { PY_INSTALL } from "@/lib/install-snippets";
import { MCP_URL } from "@/lib/mcp-snippets";
import { searchDestination } from "@/lib/search-routing";
import { tidy } from "@/integrations/api/cells";
import { CONTRASTS, LEAD_SEARCH } from "@/lib/snapshot";
import { cn } from "@/lib/utils";

/** Whether the page says what heavy use costs. Turn off until the allowances are enforced (docs/BILLING.md). */
export const PRICING_SHOWN = true;

export function Section({ id, label, band, children, className }: { id: string; label: string; band?: boolean; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-label={label} className={cn("lp-section", band && "lp-band", className)}>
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

const seconds = (s: number): string => (s >= 90 ? `${Math.round(s / 60)} min` : `${s < 10 ? s.toFixed(1) : Math.round(s)} s`);
const day = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const benchDate = day(bench.at);
// The largest pull is not repeated on every run, so it can carry an earlier date.
const filesDate = day(bench.files.at ?? bench.at);

// ── Speed ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One question, asked four ways, with how long each took (scripts/cells/retrieval-bench.mjs). */
export function Speed() {
  const rows: { ask: string; got: string; took: number }[] = [
    { ask: bench.question, got: `${fmtInt(bench.answer.cells)} cells found in ${fmtInt(bench.answer.studies)} studies`, took: bench.answer.seconds },
    { ask: `Is ${bench.summary.genes[1]} expressed in them?`, got: `${bench.summary.genes.length} genes compared by cell type across ${fmtInt(bench.summary.cells)} cells`, took: bench.summary.seconds },
    { ask: `Send me ${fmtInt(Math.round(bench.stream.cells / 10000) * 10000)} of them`, got: `${fmtInt(bench.stream.cells)} cells loaded into Python`, took: bench.stream.seconds },
    { ask: `${fmtInt(Math.round(bench.files.cells / 50000) * 50000)} of them, every gene, as files`, got: `${fmtInt(bench.files.cells)} cells in standard matrix files`, took: bench.files.seconds },
  ];
  return (
    <Section id="speed" label="Speed" band>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <div>
          <h2 className="lp-h2">How many cells do you want?</h2>
          <p className="lp-lede mt-4">The answer arrives while you are still typing. The cells follow in seconds, whether you asked for a handful to test an idea or enough to train on.</p>
        </div>
        <figure className="m-0">
          <ol>
            {rows.map((r, i) => (
              <li key={r.ask} className={cn("grid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-0.5 py-4 lp-hair", i > 0 && "border-t")}>
                <span className="text-[17px] font-medium">“{r.ask}”</span>
                <span className="row-span-2 self-center font-mono text-[22px] font-medium tabular lp-accent">{seconds(r.took)}</span>
                <span className="text-[15px] text-muted-foreground tabular">{r.got}</span>
              </li>
            ))}
          </ol>
          <figcaption className="mt-3 text-[13px] text-muted-foreground">Timed on {benchDate}{filesDate !== benchDate ? ` (the last row on ${filesDate})` : ""} from a university connection, without an account.</figcaption>
        </figure>
      </div>
    </Section>
  );
}

// ── Quality ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function Quality({ stats }: { stats?: CorpusStats }) {
  const low = stats?.qc.rules.low_qc;
  const checks = [
    ["Rebuilt from raw reads", "Every study is realigned and counted with one pipeline, so cells from different labs can be compared."],
    ["Measured, then kept or left out", `A sample stays only if at least ${Math.round((low?.min_mapping_rate ?? 0.2) * 100)}% of its reads map and its typical cell shows ${low?.min_median_genes ?? 30} genes or more.`],
    ["Real cells only", "Empty droplets are separated from cells by a statistical test, barcode by barcode."],
  ];
  return (
    <Section id="quality" label="Quality">
      <div className="max-w-[720px]">
        <h2 className="lp-h2">Every cell has passed quality control.</h2>
        <p className="lp-lede mt-4">You never have to wonder how a dataset was processed, or filter out the bad samples yourself. That work is done before you search.</p>
      </div>
      <ul className="mt-10 grid gap-x-12 gap-y-8 md:grid-cols-3">
        {checks.map(([title, text]) => (
          <li key={title}>
            <Check size={22} strokeWidth={2.2} className="lp-accent" aria-hidden="true" />
            <h3 className="lp-h3 mt-3">{title}</h3>
            <p className="lp-text mt-1.5">{text}</p>
          </li>
        ))}
      </ul>
      <p className="mt-10">
        <Link to="/about" className="lp-link">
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
 * What comes back for the question in the search box, as the atlas answered it when the page was built: every bar
 * is all of the matching cells, divided the way the search page lets you narrow them. The figure opens that search.
 */
export function AnswerFigure() {
  const divisions = LEAD_SEARCH.divisions ?? [];
  if (!divisions.length) return null;
  const total = LEAD_SEARCH.cells;
  const pct = (cells: number) => Math.max(1, Math.round((cells / total) * 100));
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
            <dt className="text-[14px] text-muted-foreground">{d.name}</dt>
            <dd className="mt-2">
              <div className="flex h-3.5 w-full overflow-hidden rounded-full bg-[var(--bar-track)]" role="img" aria-label={d.parts.map((p) => `${tidy(p.label)} ${pct(p.cells)}%`).join(", ")}>
                {d.parts.map((p, i) => (
                  <span key={p.label} className="lp-grow h-full border-r-2 border-[var(--band)] last:border-r-0" style={{ width: `${(p.cells / total) * 100}%`, background: SHADES[i] ?? SHADES[SHADES.length - 1] }} />
                ))}
              </div>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13.5px] tabular">
                {d.parts.slice(0, 4).map((p, i) => (
                  <li key={p.label} className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: SHADES[i] }} aria-hidden="true" />
                    {tidy(p.label)}
                    <span className="text-muted-foreground">{pct(p.cells)}%</span>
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
              <h3 className="lp-h3 mt-10">Both sides of a comparison, one question each</h3>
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

// ── Access ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export function Access() {
  return (
    <Section id="access" label="Access">
      <div className="max-w-[720px]">
        <h2 className="lp-h2">Take them anywhere.</h2>
        <p className="lp-lede mt-4">The cells arrive in whatever your work already uses. There is no format to learn.</p>
      </div>
      <ul className="mt-10 grid gap-x-12 gap-y-10 md:grid-cols-3">
        <li>
          <h3 className="lp-h3">Download</h3>
          <p className="lp-text mt-1.5">Choose how many cells and which genes. You get standard matrix files that Scanpy and Seurat open as they are.</p>
          <p className="mt-4">
            <Link to="/search" className="lp-link">
              Open the search <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </p>
        </li>
        <li>
          <h3 className="lp-h3">Python and R</h3>
          <p className="lp-text mt-1.5">Every answer comes with the few lines that load it: AnnData in Python, SingleCellExperiment or Seurat in R.</p>
          <div className="mt-4">
            <CopyLine value={PY_INSTALL} label="the install command" />
          </div>
        </li>
        <li>
          <h3 className="lp-h3">Claude</h3>
          <p className="lp-text mt-1.5">Add the connector once, then ask for cells in the middle of a conversation. Cursor and VS Code work the same way.</p>
          <div className="mt-4">
            <CopyLine value={MCP_URL} label="the connector address" />
          </div>
        </li>
      </ul>
    </Section>
  );
}

// ── What it costs ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Round a cell count to something sayable: 637,000 -> "600,000", 6,377,000 -> "6 million". */
const about = (cells: number): string => {
  if (cells >= 1e6) return `${Math.round(cells / 1e6)} million`;
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, cells)));
  return fmtInt(Math.floor(cells / unit) * unit);
};

export function Pricing() {
  if (!PRICING_SHOWN) return null;
  const tiers = [
    ["No account", `About ${about(cellsForCost(FREE_VISITOR_COST_USD))} cells a month`, "Search as much as you like and download straight away."],
    ["Free account", `About ${about(cellsForCost(FREE_ACCOUNT_COST_USD))} cells a month`, "Sign in with Google or GitHub when you need more."],
    [`$${SUBSCRIPTION_USD_PER_MONTH} a month`, "As many as you need", `For heavy use. Beyond the free allowance, cells are about $${PRICE_PER_MILLION_CELLS_USD.toFixed(2)} a million, and only if you turn usage billing on.`],
  ];
  return (
    <Section id="pricing" label="What it costs" band>
      <div className="max-w-[720px]">
        <h2 className="lp-h2">Free to start.</h2>
        <p className="lp-lede mt-4">Searching is always free. Downloads are free until you are taking a lot of cells, and the data itself is public domain.</p>
      </div>
      <ul className="mt-10 grid gap-x-12 gap-y-8 md:grid-cols-3">
        {tiers.map(([name, amount, text]) => (
          <li key={name}>
            <p className="text-[15px] text-muted-foreground">{name}</p>
            <p className="mt-1 text-[21px] font-semibold tracking-tight">{amount}</p>
            <p className="lp-text mt-2">{text}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}
