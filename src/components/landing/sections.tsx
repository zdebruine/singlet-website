/**
 * The home page below the hero, in the order the owner set on 2026-12-11: connect your AI (the way in we lead with),
 * then Python and R, then search on the site, then why the data is AI-ready, then how to cite it. Laid out as in the
 * approved mockup (singlet-agents docs/website-beta-proposal/mockups/01-home). How the data is made is on /data.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Copy } from "lucide-react";
import { CodeTabs } from "@/components/site/kit";
import { CITATION, DEMO_QUESTION, DEVELOPED_BY, EXAMPLE_STUDY, LABEL_AGREEMENT } from "@/lib/site-facts";
import { cn } from "@/lib/utils";

export function Section({ id, label, band, children, className }: { id: string; label: string; band?: boolean; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-label={label} className={cn("lp-section scroll-mt-14", band && "lp-band", className)}>
      <div className="container-site">{children}</div>
    </section>
  );
}

function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard?.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))}
      aria-label={`Copy ${label}`}
      className={cn("inline-flex h-8 items-center gap-1.5 rounded-[7px] border bg-background px-2.5 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground site-hair", className)}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {copied ? "Copied" : "Copy prompt"}
    </button>
  );
}

// ── Connect your AI ──────────────────────────────────────────────────────────────────────────────────────────────────

const FLOW: [string, string][] = [
  ["Add the connector", "Paste https://singlet.bio/mcp into your AI app, or run one command."],
  ["Sign in with Google or GitHub", "The first sign-in creates your free singlet.bio account. There is no key to copy."],
  ["Ask for cells", "Your assistant searches the atlas, checks each study and hands you the data."],
];

const PROMPTS = [
  "How many T cells from the lungs of people with idiopathic pulmonary fibrosis does singlet have, and in which studies?",
  "Compare classical monocytes from COVID-19 and healthy blood in singlet. Give me the cells as a file.",
  `Load ${EXAMPLE_STUDY} from singlet and tell me what is in it and which metadata is missing.`,
];

/** The three steps as numbered tiles joined by a line, then things to ask once it is connected. */
export function Connect() {
  return (
    <Section id="connect" label="Connect your AI" band>
      <div className="max-w-[680px]">
        <h2 className="lp-h2">Connect your AI in three steps.</h2>
        <p className="lp-lede mt-3">The singlet.bio connector works in the assistant you already use. Nothing to install for chat apps.</p>
      </div>
      <ol className="mt-10 grid gap-6 md:grid-cols-3 md:gap-0" aria-label="How to connect">
        {FLOW.map(([title, text], i) => (
          <li key={title} className="relative flex gap-4 md:flex-col md:pr-10">
            {i < FLOW.length - 1 && <span className="absolute left-12 right-2 top-5 hidden h-px bg-[var(--tile-3)] md:block" aria-hidden="true" />}
            <span className="lp-step-num relative h-10 w-10 text-[16px]" aria-hidden="true">
              {i + 1}
            </span>
            <div>
              <h3 className="lp-h3">{title}</h3>
              <p className="lp-text mt-1 text-[15px]">{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <h3 className="mt-14 text-[14px] font-medium text-muted-foreground">Then ask</h3>
      <ul className="mt-3 grid gap-4 md:grid-cols-3">
        {PROMPTS.map((p) => (
          <li key={p} className="flex flex-col justify-between gap-5 rounded-[12px] bg-background p-5 text-[15.5px] leading-relaxed">
            <span>{p}</span>
            <CopyButton text={p} label="this prompt" className="self-start" />
          </li>
        ))}
      </ul>
      <p className="mt-8">
        <Link to="/start" className="lp-link">
          Setup for Claude, Claude Code, Codex, ChatGPT, Cursor and more <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </p>
    </Section>
  );
}

// ── Python and R ─────────────────────────────────────────────────────────────────────────────────────────────────────

export function Code() {
  return (
    <Section id="code" label="Python and R">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <div>
          <h2 className="lp-h2">Or load it in code.</h2>
          <p className="lp-lede mt-3">
            One call loads a study as AnnData in Python, or as SingleCellExperiment or Seurat in R. Find studies by description and load them together.
          </p>
          <p className="mt-6">
            <Link to="/docs" className="lp-link">
              Package reference <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </p>
        </div>
        <CodeTabs className="min-w-0" />
      </div>
    </Section>
  );
}

// ── Search on singlet.bio ────────────────────────────────────────────────────────────────────────────────────────────

/** The same atlas without an assistant: the search page, shown as it really answers (a screenshot of singlet.bio/search). */
export function SearchHere({ ask }: { ask: ReactNode }) {
  return (
    <Section id="search" label="Search on singlet.bio" band>
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-center lg:gap-14">
        <div>
          <h2 className="lp-h2">Or search right here.</h2>
          <p className="lp-lede mt-3">Describe the cells in plain English. The search counts them across every study, sets groups side by side and gives you the files.</p>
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
              <img src="/img/home/search-light.webp" width={1600} height={1000} loading="lazy" decoding="async" className="block h-auto w-full" alt={`The singlet.bio search page answering “${DEMO_QUESTION}”: 28,736 cells from 69 samples in 6 studies, with a panel to download them.`} />
            </picture>
          </div>
          <figcaption className="mt-3 text-[13px] text-muted-foreground">A real answer from singlet.bio/search.</figcaption>
        </figure>
      </div>
    </Section>
  );
}

// ── Why it is AI-ready ───────────────────────────────────────────────────────────────────────────────────────────────

export function AiReady() {
  const cards: [string, string][] = [
    ["One pipeline from raw reads.", "Every read of every run, aligned to one reference per species, so studies compare directly."],
    [
      "Labels from the reads.",
      `Cell type, chromosomal sex and genetic ancestry for each cell. GEO records donor sex for ${LABEL_AGREEMENT.sexInGeo} of these cells; singlet calls it for ${LABEL_AGREEMENT.sexCalled}.`,
    ],
    ["Open and documented.", "CC0 data, provenance to every SRA run, QC for every sample and Croissant metadata."],
  ];
  return (
    <Section id="ai-ready" label="Why it is AI-ready">
      <h2 className="lp-h2">Why it is AI-ready</h2>
      <ul className="mt-10 grid gap-10 md:grid-cols-3">
        {cards.map(([t, d]) => (
          <li key={t}>
            <span className="grid h-8 w-8 place-items-center rounded-[8px] bg-[color-mix(in_srgb,var(--tile-lit)_12%,transparent)]" aria-hidden="true">
              <Check size={17} className="lp-accent" strokeWidth={2.4} />
            </span>
            <h3 className="lp-h3 mt-4">{t}</h3>
            <p className="lp-text mt-2">{d}</p>
          </li>
        ))}
      </ul>
      <div className="mt-14 flex flex-col items-start justify-between gap-5 rounded-[14px] border p-6 sm:flex-row sm:items-center sm:p-7 site-hair bg-[color-mix(in_srgb,var(--tile-lit)_7%,var(--background))]">
        <p className="max-w-[720px] text-[17px] leading-relaxed">Built to the NIH Bridge2AI AI-readiness criteria and aligned with the DOE Genesis Mission and virtual cell programs.</p>
        <Link to="/ai-ready" className="lp-btn-quiet shrink-0 bg-background">
          See how <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </Section>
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
