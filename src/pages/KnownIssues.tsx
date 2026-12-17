import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { FeedbackButton } from "@/components/FeedbackDialog";
import { usePageMeta } from "@/hooks/usePageMeta";
import { ATLAS_ASSAYS, ATLAS_SPECIES, SEX_CELL_LINE_TEXT, SEX_CHECK_TEXT } from "@/lib/site-facts";

// Known issues in the files. Owner rule: excluded samples and studies are
// never listed, counted or linked here; the page states the inclusion criteria only. Each issue leads with what it
// means for an analysis and what to do now; the explanation sits under Details.

interface Issue {
  id: string;
  title: string;
  /** One line: what a user of the files will notice. */
  effect: ReactNode;
  /** One line: what to do about it today. */
  action?: ReactNode;
  details: ReactNode;
}

const L = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="text-primary underline underline-offset-2">
    {children}
  </Link>
);

const ISSUES: Issue[] = [
  {
    id: "coverage",
    title: "Coverage: the catalog is still filling",
    effect: `Not every GEO study or sample is here yet. Every sample so far is ${ATLAS_SPECIES}, from ${ATLAS_ASSAYS}. Studies are processed continuously and more are added every day.`,
    action: <>Search to see what is in so far.</>,
    details: (
      <p>
        Samples under the low-QC cut-off (under 20% of reads mapped, a median under 30 genes per cell, or fewer than 20 cells called) are kept but left out of
        counts and search unless you ask for them. Libraries outside transcriptomics, such as antibody, hashtag or chromatin
        libraries, are set aside with a recorded reason.
      </p>
    ),
  },
  {
    id: "annotations",
    title: "Annotations: early accuracy",
    effect: "Compartment and lineage labels are the most reliable; cell type and subtype are previews. Cells of cell-line samples carry the line's name instead of a cell type.",
    action: "Filter on compartment or lineage, and check deeper labels against your own markers.",
    details: (
      <>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <span className="font-medium">Cell type</span>, as Cell Ontology labels. Study and sample search filter on the first three
            levels; every level can be queried per cell through the cell index.
          </li>
          <li>
            <span className="font-medium">Chromosomal sex</span>. {SEX_CHECK_TEXT} {SEX_CELL_LINE_TEXT} Some cells stay "ambiguous", mostly in
            samples that pool donors of both sexes or have few reads per cell.
          </li>
          <li>
            <span className="font-medium">Genetic ancestry</span>, as continental HANCESTRO groups, only for human donors with enough
            genotype coverage. Mixed ancestry is reported as "admixed". No genotypes are published.
          </li>
        </ul>
        <p>
          The labeller was trained on primary tissue, so on a cultured cell line it gives the nearest primary cell type, which is
          often wrong: K-562 cells came out as "transit amplifying cell". Search, sample and study facts, and the MCP tools therefore
          give the cells of a cell-line sample its line as their cell type (Cellosaurus name and id, under "cultured cell"). The cells
          table inside each file keeps the labeller's original call.
        </p>
        <p>
          <L to="/benchmarking#annotations">How accuracy was measured</L>
        </p>
      </>
    ),
  },
  {
    id: "modalities",
    title: "Other modalities: transcriptomics only",
    effect: "Only RNA libraries are processed.",
    details: (
      <ul className="list-disc pl-5 space-y-1">
        <li>Antibody tags (ADT / CITE-seq) and hashtags (HTO).</li>
        <li>Chromatin accessibility (ATAC) and Multiome ATAC.</li>
        <li>Spatial coordinates.</li>
        <li>CRISPR guide capture.</li>
        <li>V(D)J clonotypes. "V(D)J gene usage" in a file is per-cell use of receptor gene segments, not clonotypes.</li>
      </ul>
    ),
  },
  {
    id: "metadata",
    title: "Metadata: some labels are uncurated",
    effect: "Some GEO labels, such as sex, tissue and disease, may be wrong.",
    action: "For sex, compare the GEO value with the per-cell chromosomal sex called from the reads. For a cell line, use its Cellosaurus record.",
    details: (
      <p>
        Sample characteristics come from each sample's own GEO record. Tissue, disease, development stage, cell line and sample type
        are mapped to standard ontologies where the record states them; samples whose record does not state them have no value.
        The rest is copied word for word and is not curated.
      </p>
    ),
  },
  {
    id: "ai-assistants",
    title: "AI assistants: one page of cells per link",
    effect:
      "Claude and other assistants can hand over the cells they find with export_cells: a download link to a zip of gene counts with per-cell labels, up to 10,000 cells from 10 studies per link, with a link to the next page.",
    action: (
      <>
        Open the zip with read_cells in the Python or R package, or the unzipped folder with scanpy (read_10x_mtx) or Seurat (Read10X). For more cells or other layers, load them with the Python or R
        package. See <L to="/docs/mcp">the MCP docs</L>.
      </>
    ),
    details: (
      <p>
        export_cells decodes the matching cells on the server and returns gene counts (spliced plus unspliced, or either alone) with
        each cell's type, sex, ancestry and its sample's facts. Splice junctions and other modalities are not exported this way. With up
        to 20 genes it also answers with each gene's mean and the fraction of cells expressing it, per cell type.
      </p>
    ),
  },
  {
    id: "two-numbers",
    title: "Two numbers for the same thing",
    effect: "A cell or sample count on the website can differ from the QC inside the file.",
    action: "When they differ, the file is the truth.",
    details: <p>A sample GEO lists under two series is in both studies' files, so atlas-wide totals count it twice.</p>,
  },
];

function Tag({ children }: { children: ReactNode }) {
  return <span className="mr-2 text-[11.5px] font-semibold uppercase tracking-wider text-foreground">{children}</span>;
}

const KnownIssues = () => {
  usePageMeta({
    title: "Known issues",
    description: "What is known to be wrong or missing in the singlet.bio files, and what to do about it.",
    path: "/known-issues",
  });
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="flex-1 container-site py-12 md:py-16">
        <div className="max-w-3xl">
          <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tightest text-foreground">Known issues</h1>
          <p className="mt-3 text-[15px] text-muted-foreground">
            What we know is wrong or missing in the files, and what to do about it. Samples are still arriving, so new issues are added
            here once confirmed. Found one? Tell us.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <FeedbackButton category="data" className="btn-primary btn-sm">Report an issue</FeedbackButton>
            <Link to="/benchmarking" className="btn-secondary btn-sm">Benchmarks</Link>
          </div>

          <nav aria-label="Issues" className="mt-8 flex flex-wrap gap-x-4 gap-y-1.5 text-[13.5px]">
            {ISSUES.map((i) => (
              <a key={i.id} href={`#${i.id}`} className="text-muted-foreground hover:text-foreground underline underline-offset-2">
                {i.title.split(":")[0]}
              </a>
            ))}
          </nav>
        </div>

        <ol className="mt-10 max-w-3xl space-y-4">
          {ISSUES.map((i) => (
            <li key={i.id} id={i.id} className="surface p-5 scroll-mt-20">
              <h2 className="text-[18px] leading-snug font-semibold text-foreground">{i.title}</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-foreground">{i.effect}</p>
              <div className="mt-3 space-y-1.5 text-[14px] leading-relaxed text-muted-foreground">
                {i.action && (
                  <p>
                    <Tag>What to do</Tag>
                    {i.action}
                  </p>
                )}
              </div>
              <details className="group mt-3">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                  <ChevronRight size={14} className="transition-transform group-open:rotate-90" aria-hidden="true" />
                  Details
                </summary>
                <div className="mt-2 pl-5 space-y-2 text-[14px] leading-relaxed text-foreground">{i.details}</div>
              </details>
            </li>
          ))}
        </ol>
      </main>
      <Footer />
    </div>
  );
};

export default KnownIssues;
