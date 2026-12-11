import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowRight, Check, Copy } from "lucide-react";
import { SitePage, Row } from "@/components/site/layout";
import { LiveNumber, useCorpusStats } from "@/components/site/kit";
import { usePageMeta } from "@/hooks/usePageMeta";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { GITHUB_ISSUES } from "@/lib/install-snippets";
import { CITATION, DEVELOPED_BY, LABEL_AGREEMENT } from "@/lib/site-facts";

// What is in singlet.bio: the reference for a reviewer, a lab lead or a model builder. It replaces the old About page
// (owner, 2026-12-11: "the vast majority of the About page can go"). Laid out as in the approved mockup
// (singlet-agents docs/website-beta-proposal/mockups/03-data).

const LAYERS: [string, string][] = [
  ["Counts", "Gene counts, spliced and unspliced, from every read of every run"],
  ["Cells", "Cell calls and per-cell QC: molecules, genes and mitochondrial fraction"],
  ["Cell labels", "Cell Ontology cell type, chromosomal sex and genetic ancestry (HANCESTRO)"],
  ["Sample facts", "Tissue (UBERON), disease (MONDO), developmental stage, tissue type, cell line (Cellosaurus) and tumor sample type (GDC), from each sample's own GEO record"],
  ["Provenance", "GEO and SRA accessions, reference build, annotation and pipeline version"],
];

const REFERENCES: [string, string, string][] = [
  ["Human", "GRCh38 (2024-A)", "GENCODE v44"],
  ["Mouse", "GRCm39 (2024-A)", "GENCODE vM33"],
  ["Rat", "mRatBN7.2", "Ensembl 110"],
  ["Rhesus macaque", "Mmul_10", "Ensembl"],
  ["Zebrafish", "GRCz11", "Ensembl"],
];

const CC0_URL = "https://creativecommons.org/publicdomain/zero/1.0/";

function Cite() {
  const text = CITATION(new Date().getFullYear());
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="rounded-[10px] bg-[var(--band)] px-4 py-3.5 text-[15px] leading-relaxed">{text}</p>
      <button
        type="button"
        onClick={() => void navigator.clipboard?.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))}
        className="lp-link mt-2"
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {copied ? "Copied" : "Copy the citation"}
      </button>
    </div>
  );
}

const Data = () => {
  usePageMeta({
    title: "What is in singlet.bio",
    description: "How singlet.bio is made: every public GEO single-cell study reprocessed from raw reads with one pipeline, labeled by cell type, sex and ancestry, with QC and provenance for every sample.",
    path: "/data",
  });
  const stats = useCorpusStats();
  const low = stats?.qc?.rules?.low_qc;
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const t = setTimeout(() => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" }), 60);
    return () => clearTimeout(t);
  }, [hash]);

  return (
    <SitePage
      title="What is in singlet.bio"
      lede={
        stats ? (
          <p>
            <LiveNumber value={fmtCompact(stats.cells_in_files)} /> cells from <LiveNumber value={fmtInt(stats.samples_in_files)} /> samples in{" "}
            <LiveNumber value={fmtInt(stats.studies_with_files)} /> GEO studies, across {fmtInt(stats.species_count)} species. New studies are reprocessed around the clock and the
            counts update every hour.
          </p>
        ) : (
          <p>Public GEO single-cell studies, reprocessed from raw reads. New studies are reprocessed around the clock.</p>
        )
      }
    >
      <Row id="layers" title="Every sample carries" first>
        <table className="w-full text-left text-[15.5px]">
          <thead>
            <tr className="text-[12px] uppercase tracking-[0.08em] text-muted-foreground">
              <th scope="col" className="w-[30%] pb-3 font-medium">Layer</th>
              <th scope="col" className="pb-3 font-medium">What it is</th>
            </tr>
          </thead>
          <tbody>
            {LAYERS.map(([k, v]) => (
              <tr key={k} className="border-t site-hair align-top">
                <th scope="row" className="py-3.5 pr-4 font-semibold">{k}</th>
                <td className="py-3.5 leading-relaxed">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 text-[14.5px] text-muted-foreground">Some studies carry more, such as splice junctions or protein counts. Each study's page lists what it holds.</p>
      </Row>

      <Row id="made" title="How it is made">
        <p className="text-[16px] leading-relaxed">
          One pipeline, from the raw reads deposited in SRA, never the authors' processed matrix. The barcode and molecule layout is read from the reads, not taken from the
          record, which covers 10x 3′ and 5′, Multiome, CITE-seq, Drop-seq, Seq-Well, BD Rhapsody, SPLiT-seq and more. Every study of a species uses one reference:
        </p>
        <table className="mt-5 w-full text-left text-[15px] tabular">
          <thead>
            <tr className="text-[12px] uppercase tracking-[0.08em] text-muted-foreground">
              <th scope="col" className="pb-2 font-medium">Species</th>
              <th scope="col" className="pb-2 font-medium">Genome</th>
              <th scope="col" className="pb-2 font-medium">Annotation</th>
            </tr>
          </thead>
          <tbody>
            {REFERENCES.map(([s, g, a]) => (
              <tr key={s} className="border-t site-hair">
                <th scope="row" className="py-2.5 pr-4 font-medium">{s}</th>
                <td className="py-2.5 pr-4">{g}</td>
                <td className="py-2.5">{a}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">Nothing is normalized or batch-corrected, so you choose how. Sample facts come only from each sample's own GEO fields.</p>
      </Row>

      <Row id="qc" title="Quality rules">
        <p className="text-[16px] leading-relaxed">
          A sample is served when at least {Math.round((low?.min_mapping_rate ?? 0.2) * 100)}% of its reads map, its typical cell shows at least {low?.min_median_genes ?? 30} genes,
          and at least {low?.min_cells_called ?? 20} cells are called. Cells are told apart from empty droplets by a statistical test, barcode by barcode, and each sample's reads
          must match the species it is filed under.
        </p>
      </Row>

      <Row id="labels" title="How far to trust the labels">
        <ul className="grid gap-4 md:grid-cols-3">
          {[
            ["Sex", `Called from the reads for ${LABEL_AGREEMENT.sexCalled} of cells, where GEO records donor sex for ${LABEL_AGREEMENT.sexInGeo}. Agrees with GEO's recorded sex for ${LABEL_AGREEMENT.sexWithGeo} of samples.`],
            ["Cell type", `Compartment and lineage labels (T cell, B cell, myeloid) are reliable: agreement with authors' labels was ${LABEL_AGREEMENT.compartment} and ${LABEL_AGREEMENT.lineage}. Finer subtypes are previews.`],
            ["Ancestry", "Continental groups (HANCESTRO), called only for human donors with enough covered sites. Mixed ancestry is reported as admixed."],
          ].map(([k, v]) => (
            <li key={k} className="site-card p-5">
              <h3 className="text-[12.5px] font-semibold uppercase tracking-[0.08em] lp-accent">{k}</h3>
              <p className="mt-2 text-[15px] leading-relaxed">{v}</p>
            </li>
          ))}
        </ul>
      </Row>

      <Row id="who" title="Who runs it">
        <p className="text-[16px] leading-relaxed">
          {DEVELOPED_BY} Data are <a href={CC0_URL} target="_blank" rel="noopener noreferrer" className="lp-link">CC0</a>, code is MIT (
          <Link to="/data-license" className="lp-link">license details</Link>). For a correction or a takedown, open a{" "}
          <a href={GITHUB_ISSUES} target="_blank" rel="noopener noreferrer" className="lp-link">GitHub issue</a> or send feedback from any page; we act within 30 days.
        </p>
      </Row>

      <Row id="cite" title="How to cite">
        <p className="mb-3 text-[16px]">Cite the original study and singlet.bio:</p>
        <Cite />
        <p className="mt-6">
          <Link to="/ai-ready" className="lp-link">
            How singlet.bio meets the AI-readiness criteria <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </p>
      </Row>
    </SitePage>
  );
};

export default Data;
