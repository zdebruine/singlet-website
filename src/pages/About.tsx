import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, Copy } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { apiClient } from "@/integrations/api/client";
import { usePageMeta } from "@/hooks/usePageMeta";
import { cn } from "@/lib/utils";
import { QueryParse } from "@/components/landing/QueryParse";
import { EXAMPLE_GSE, GITHUB_ISSUES } from "@/lib/install-snippets";

const CHANGELOG_URL = "https://github.com/zdebruine/singlet-website/blob/main/CHANGELOG.md";
const CC0_URL = "https://creativecommons.org/publicdomain/zero/1.0/";

// About singlet: for the lab lead, reviewer or funder. How the data is made, who runs it, how to cite it. The home page
// covers speed, quality, scope and access; this page does not repeat them (docs/LANDING.md).

const REFERENCES = [
  ["Human", "GRCh38 (2024-A)", "GENCODE v44"],
  ["Mouse", "GRCm39 (2024-A)", "GENCODE vM33"],
  ["Rat", "mRatBN7.2", "Ensembl 110"],
  ["Rhesus macaque", "Mmul_10", "Ensembl"],
  ["Zebrafish", "GRCz11", "Ensembl"],
  ["Human and mouse (mixed samples)", "GRCh38 and GRCm39", "As above"],
];

const LAYERS = [
  ["Spliced, unspliced and ambiguous counts", "Gene counts split by where each read falls, with exon, intron and multimapping-read counts alongside."],
  ["Splice junctions", "Reads crossing each exon-exon junction, per cell."],
  ["Poly(A) sites", "Counts at each polyadenylation site, per cell."],
  ["Transposable elements", "Per-cell counts for transposable element families."],
  ["V(D)J gene usage", "Per-cell use of T- and B-cell receptor gene segments, in immune cells."],
  ["Cell labels", "Cell type, sex, ancestry and cell cycle phase, where the data allow."],
];

const CITATION = (year: number) => `<Original authors>. <Title>. GEO accession ${EXAMPLE_GSE} (<year>).
DeBruine Lab, Grand Valley State University. singlet.bio: public single-cell RNA-seq studies, reprocessed from raw reads. https://singlet.bio (accessed ${year}).`;

const ext = { target: "_blank", rel: "noopener noreferrer", className: "lp-link" } as const;

function More({ to, children }: { to: string; children: ReactNode }) {
  return (
    <p className="mt-6">
      <Link to={to} className="lp-link">
        {children} <ArrowRight size={16} aria-hidden="true" />
      </Link>
    </p>
  );
}

/** One step: the heading on the left, what it means for the reader on the right. Set apart by a hairline. */
function Step({ id, title, first, children }: { id: string; title: string; first?: boolean; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={cn("scroll-mt-20 py-12 md:py-16 lp-hair", !first && "border-t")}>
      <div className="grid gap-x-16 gap-y-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <h2 id={`${id}-h`} className="lp-h2">
          {title}
        </h2>
        <div className="min-w-0 max-w-[680px] space-y-4 text-[17px] leading-relaxed text-muted-foreground">{children}</div>
      </div>
    </section>
  );
}

function Citation() {
  const [copied, setCopied] = useState(false);
  const text = CITATION(new Date().getFullYear());
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };
  return (
    <div>
      <pre className="lp-codeblock m-0 whitespace-pre-wrap break-words">{text}</pre>
      <button type="button" onClick={copy} className="lp-tool mt-2">
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {copied ? "Copied" : "Copy the citation"}
      </button>
    </div>
  );
}

const About = () => {
  usePageMeta({
    title: "About singlet",
    description: "How singlet.bio is made, who runs it and how to cite it. Every study is reprocessed from all of its raw reads with one pipeline, checked and labelled, and loads as AnnData, SingleCellExperiment or Seurat.",
    path: "/about",
  });
  const { hash } = useLocation();
  const anchor = decodeURIComponent(hash.slice(1));

  // Old anchors land on the section that now holds them.
  useEffect(() => {
    const target = { status: "sources", references: "processing", use: "file", governance: "who" }[anchor] ?? anchor;
    if (!target) return;
    const t = setTimeout(() => document.getElementById(target)?.scrollIntoView({ block: "start" }), 120);
    return () => clearTimeout(t);
  }, [anchor]);

  const { data: stats } = useQuery({ queryKey: ["corpus-stats"], queryFn: () => apiClient.stats(), staleTime: 120_000 });
  const low = stats?.qc.rules.low_qc;

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="flex-1">
        <header className="pt-14 pb-6 md:pt-24 md:pb-10">
          <div className="container-site">
            <h1 className="lp-h1 max-w-[760px]">Every study, reprocessed from raw reads.</h1>
            <p className="lp-lede mt-5 max-w-[640px]">
              Each sample on singlet.bio is rebuilt from its raw reads with one pipeline, measured and labelled, so cells from different labs can be compared
              and loaded the same way. This page says how, who runs it, and how to cite it.
            </p>
            <p className="mt-4 text-[15px] text-muted-foreground">Developed by the DeBruine Lab at Grand Valley State University.</p>
          </div>
        </header>

        <div className="container-site pb-8">
          <Step id="sources" title="From GEO to raw reads" first>
            <p>
              We start from GEO's own records and every read of every run in SRA, never the authors' processed matrix. Each sample's characteristics are kept
              word for word, so what a study recorded about its donors is what you search on.
            </p>
            <More to="/docs#provenance">Provenance in the docs</More>
          </Step>

          <Step id="protocol" title="Counted the way each library was built">
            <p>
              The barcode and UMI layout is read from the reads themselves, not taken from the study's description. That covers 10x 3′ and 5′, Multiome and
              CITE-seq (RNA library), Drop-seq, inDrop, Seq-Well, BD Rhapsody, CEL-seq2, MARS-seq2, SPLiT-seq, DNBelab C4 and more.
            </p>
            <More to="/browse">Browse studies by assay</More>
          </Step>

          <Step id="processing" title="One reference per species">
            <p>
              Reads are aligned with a splice-aware aligner and counted per gene, exonic and intronic reads separately. Every study of a species uses the same
              reference, and the build is recorded on every cell you load.
            </p>
            <table className="w-full text-left text-[15.5px] tabular">
              <caption className="sr-only">Reference genome and annotation by species</caption>
              <thead>
                <tr className="text-[14px] text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-normal">Species</th>
                  <th scope="col" className="py-2 pr-4 font-normal">Genome</th>
                  <th scope="col" className="py-2 font-normal">Annotation</th>
                </tr>
              </thead>
              <tbody>
                {REFERENCES.map(([species, genome, annotation]) => (
                  <tr key={species} className="border-t lp-hair">
                    <th scope="row" className="py-2.5 pr-4 font-medium text-foreground">{species}</th>
                    <td className="py-2.5 pr-4 text-foreground">{genome}</td>
                    <td className="py-2.5 text-foreground">{annotation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <More to="/docs#provenance">References and versions</More>
          </Step>

          <Step id="layers" title="More than gene expression">
            <p>Each sample carries more than one count matrix, so questions about splicing, polyadenylation or immune repertoires start from the same cells.</p>
            <dl className="space-y-3">
              {LAYERS.map(([name, what]) => (
                <div key={name}>
                  <dt className="font-medium text-foreground">{name}</dt>
                  <dd className="text-[16px]">{what}</dd>
                </div>
              ))}
            </dl>
            <p>Genotypes and mitochondrial variants are never released.</p>
            <More to="/docs#modalities">Layers in the docs</More>
          </Step>

          <Step id="qc" title="Quality control on every sample">
            <p>
              Every sample is measured before it is counted. It is kept when at least {Math.round((low?.min_mapping_rate ?? 0.2) * 100)}% of its reads map, its
              median cell shows {low?.min_median_genes ?? 30} or more genes, and at least {low?.min_cells_called ?? 20} cells are called. Samples below that are left
              out of search and counts.
            </p>
            <More to="/#quality">The ten checks every cell passes</More>
          </Step>

          <Step id="file" title="What you get">
            <p>
              Raw counts with cell calls, QC and provenance attached. Nothing is normalised or batch-corrected, so you choose how. The cells arrive as AnnData in
              Python, as SingleCellExperiment or Seurat in R, or as standard matrix files by download, and a few cells of one sample can be read without
              fetching the rest.
            </p>
            <More to="/docs#singlet-file">What each sample contains</More>
          </Step>

          <Step id="search" title="Search in plain English">
            <p>
              A question becomes exact filters you can see and change. A fixed vocabulary reads it first; only words it cannot place go to a language model.
              Species comes only from words like "mouse", and a disease never implies a tissue.
            </p>
            <div className="pt-2">
              <QueryParse />
            </div>
            <More to="/ai-search">What AI Search adds</More>
          </Step>
        </div>

        <div className="lp-band">
          <div className="container-site">
            <Step id="who" title="Who runs it" first>
              <p>
                Grand Valley State University holds custody of singlet.bio and its data. singlet.bio is in research preview and is currently free to use. An
                advisory board with external members is being formed to guide the release policy.
              </p>
              <p>
                Data are <a href={CC0_URL} {...ext}>CC0</a>, code is MIT (<Link to="/data-license" className="lp-link">licence details</Link>). For a takedown or a
                correction, send feedback from any page or open a <a href={GITHUB_ISSUES} {...ext}>GitHub issue</a>; we act within 30 days. Every change to what
                the site publishes is in the public <a href={CHANGELOG_URL} {...ext}>changelog</a>.
              </p>
            </Step>

            <Step id="cite" title="How to cite">
              <p>Cite the original study and singlet.bio:</p>
              <Citation />
            </Step>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default About;
