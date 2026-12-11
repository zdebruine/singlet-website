import { Link } from "react-router-dom";
import { Check, Download } from "lucide-react";
import { SitePage } from "@/components/site/layout";
import { LiveNumber, useCorpusStats } from "@/components/site/kit";
import { usePageMeta } from "@/hooks/usePageMeta";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { GITHUB_ISSUES } from "@/lib/install-snippets";
import { DEVELOPED_BY } from "@/lib/site-facts";

// AI-ready: for funders, consortia and model builders. Laid out as in the approved mockup
// (singlet-agents docs/website-beta-proposal/mockups/04-ai-ready). Program names are only those verified in
// singlet-agents docs/website-beta-proposal/sources.md.

const CRITERIA: [string, string][] = [
  ["FAIRness", "Persistent GEO and SRA identifiers, HTTPS downloads with no account, ontology terms, AnnData and SingleCellExperiment formats, CC0"],
  ["Provenance", "Every sample traces to its SRA runs, reference build and pipeline version"],
  ["Characterization", "Per-sample QC, ontology-mapped sample facts and published agreement of every label"],
  ["Pre-model explainability", "Croissant 1.1 metadata with Responsible AI fields, for the atlas and for every study"],
  ["Ethics", "Public, consented deposits only. Ancestry is a research label, called only where the reads support it"],
  ["Sustainability", `${DEVELOPED_BY.replace(/\.$/, "")}; open code reproduces every file`],
  ["Computability", "One schema across studies; MCP connector, Python and R packages; cell-level search"],
];

const PROGRAMS: [string, string][] = [
  ["DOE Genesis Mission", "Standardized, provenance-tracked biological data from publicly funded research, ready for AI platforms."],
  ["Virtual cell models", "A human, donor-labeled, uniformly processed corpus for training and held-out evaluation."],
  ["NSF NAIRR", "Free, documented data any researcher can reach from an assistant, with no infrastructure to run."],
];

const AiReady = () => {
  usePageMeta({
    title: "AI-ready single-cell data",
    description: "How singlet.bio meets the NIH Bridge2AI AI-readiness criteria: provenance, QC, ontology labels, Croissant metadata and CC0 access for every public single-cell study.",
    path: "/ai-ready",
  });
  const stats = useCorpusStats();
  return (
    <SitePage
      eyebrow="For funders, consortia and model builders"
      title="AI-ready single-cell data, by the published criteria"
      lede="singlet.bio turns public single-cell RNA-seq into one comparable, labeled, documented corpus that models and assistants can use directly."
    >
      <section aria-label="Bridge2AI criteria" className="pt-10">
        <h2 className="site-rowhead">Mapped to the NIH Bridge2AI AI-readiness criteria</h2>
        <div className="site-card mt-5 overflow-hidden">
          <table className="w-full text-left text-[15px]">
            <thead className="bg-[var(--band)] text-[12px] uppercase tracking-[0.08em] text-muted-foreground">
              <tr>
                <th scope="col" className="px-5 py-3 font-medium md:w-[32%]">Criterion</th>
                <th scope="col" className="px-5 py-3 font-medium">How singlet.bio meets it</th>
              </tr>
            </thead>
            <tbody>
              {CRITERIA.map(([k, v]) => (
                <tr key={k} className="border-t site-hair align-top">
                  <th scope="row" className="px-5 py-4 font-semibold">
                    <span className="inline-flex items-center gap-2">
                      <Check size={16} strokeWidth={2.5} className="lp-accent" aria-hidden="true" />
                      {k}
                    </span>
                  </th>
                  <td className="px-5 py-4 leading-relaxed">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label="National programs" className="pt-16">
        <h2 className="site-rowhead">Fit with national programs</h2>
        <ul className="mt-5 grid gap-4 md:grid-cols-3">
          {PROGRAMS.map(([k, v]) => (
            <li key={k} className="site-card border-t-[3px] p-5" style={{ borderTopColor: "var(--tile-lit)" }}>
              <h3 className="text-[16px] font-semibold">{k}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{v}</p>
            </li>
          ))}
        </ul>
      </section>

      {stats && (
        <section aria-label="By the numbers" className="pt-16">
          <h2 className="site-rowhead">By the numbers</h2>
          <dl className="mt-5 flex flex-wrap gap-x-14 gap-y-6">
            {[
              [fmtCompact(stats.cells_in_files), "cells", true],
              [fmtInt(stats.studies_with_files), "studies", true],
              [fmtInt(stats.species_count), "species", false],
              ["3 labels", "per cell: type, sex, ancestry", false],
            ].map(([v, k, live]) => (
              <div key={String(k)}>
                <dd className="m-0 text-[34px] font-semibold tracking-[-0.02em]">{live ? <LiveNumber value={String(v)} /> : <span className="tabular">{v}</span>}</dd>
                <dt className="text-[14px] text-muted-foreground">{k}</dt>
              </div>
            ))}
          </dl>
        </section>
      )}

      <section aria-label="Work with us" className="mt-16 rounded-[16px] bg-[var(--band)] p-7 md:p-10">
        <h2 className="lp-h2">Work with us</h2>
        <p className="lp-lede mt-3 max-w-[620px]">We welcome data partners, compute partners and co-investigators for open single-cell infrastructure.</p>
        <div className="mt-7 flex flex-wrap gap-3">
          <a href="/croissant.json" className="lp-btn-primary">
            <Download size={17} aria-hidden="true" /> Croissant metadata
          </a>
          <Link to="/data#cite" className="lp-btn-quiet bg-background">
            Cite singlet.bio
          </Link>
          <a href={GITHUB_ISSUES} target="_blank" rel="noopener noreferrer" className="lp-btn-quiet bg-background">
            Contact the team
          </a>
        </div>
      </section>
    </SitePage>
  );
};

export default AiReady;
