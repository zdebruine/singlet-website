import { Link } from "react-router-dom";
import { DocsTopicPage, TopicSection } from "@/components/site/docs-shell";
import { useCorpusStats } from "@/components/site/kit";
import { usePageMeta } from "@/hooks/usePageMeta";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { GITHUB_ISSUES } from "@/lib/install-snippets";
import { ATLAS_ASSAYS, ATLAS_SPECIES, DEVELOPED_BY } from "@/lib/site-facts";

// Uniform reprocessing: where the home page's "one pipeline" leads. It replaces /data.

const STEPS: [string, string][] = [
  ["GEO study", "The record and its samples."],
  ["Raw reads from SRA", "Every run of every sample, never the authors' processed matrix."],
  ["One pipeline", "Barcode layout read from the reads; one reference for every study."],
  ["Ready to load", "Counts, cells, labels, QC and provenance, in Python, R or 10x files."],
];

/** What every sample carries, and the further layers some carry (src/lib/find-api.ts FILE_LAYERS; get_modalities lists them per sample). */
const LAYERS: [string, string][] = [
  ["Counts", "Gene counts from every read of every run, split into spliced and unspliced molecules, which load() adds together and keeps as two layers"],
  ["Splice junctions", "Reads per splice junction and cell, with exon inclusion (percent spliced in) computed from them"],
  ["Cells", "Two cell calls, a knee call (the default) and an EmptyDrops-style call with its false discovery rate, and per-cell QC: molecules, genes, mitochondrial reads and saturation"],
  ["Cell type", "A Cell Ontology term for every called cell, at four depths from compartment to subtype; the depths below lineage are previews"],
  ["Sex", "Chromosomal sex called from each cell's own reads: XIST against Y-chromosome genes"],
  ["Ancestry", "Continental genetic ancestry of each human donor (HANCESTRO), where enough sites are covered; genotypes are never published"],
  ["Sample facts", "Tissue (UBERON), disease (MONDO, or PATO normal for a healthy donor), donor status, development stage (HsapDv), sample source, cell line (Cellosaurus) and tumor sample type (GDC), each from the sample's own GEO record"],
  ["Provenance", "GEO and SRA accessions, reference build, annotation and pipeline version"],
];

/** The references that samples in files were mapped to (sample_qc.reference_build). Add a row when a study of another species is published. */
const REFERENCES: [string, string, string][] = [["Human", "GRCh38 (2024-A)", "GENCODE v44"]];

const CC0_URL = "https://creativecommons.org/publicdomain/zero/1.0/";

const DocsProcessing = () => {
  usePageMeta({
    title: "How the data is processed",
    description: "How public human single-cell studies from GEO are reprocessed from raw SRA reads with one pipeline and one reference, with QC and provenance for every sample.",
    path: "/docs/processing",
  });
  const stats = useCorpusStats();
  const low = stats?.qc?.rules?.low_qc;
  return (
    <DocsTopicPage
      title="How the data is processed"
      lede={
        stats ? (
          <>
            {fmtInt(stats.studies_with_files)} {ATLAS_SPECIES} GEO studies, {fmtInt(stats.samples_in_files)} samples and {fmtCompact(stats.cells_in_files)} cells, all reprocessed the same way.
            New studies are added every day.
          </>
        ) : (
          "Human studies from GEO, all reprocessed the same way from raw reads. New studies are added every day."
        )
      }
    >
      <TopicSection id="made" title="From GEO to ready to load">
        <ol className="dx-steps">
          {STEPS.map(([t, d]) => (
            <li key={t}>
              <b>{t}</b>
              <span>{d}</span>
            </li>
          ))}
        </ol>
        <p>
          The barcode and molecule layout is read from the reads. The atlas holds {ATLAS_ASSAYS} libraries; for Multiome and Visium, that is the gene expression
          part. Every study so far is human and uses one reference:
        </p>
        <table className="keep">
          <thead>
            <tr>
              <th scope="col">Species</th>
              <th scope="col">Genome</th>
              <th scope="col">Annotation</th>
            </tr>
          </thead>
          <tbody>
            {REFERENCES.map(([s, g, a]) => (
              <tr key={s}>
                <th scope="row">{s}</th>
                <td>{g}</td>
                <td>{a}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Nothing is normalized or batch-corrected, so you choose how.</p>
      </TopicSection>

      <TopicSection id="layers" title="What each sample carries">
        <table>
          <tbody>
            {LAYERS.map(([k, v]) => (
              <tr key={k}>
                <th scope="row" className="nw">{k}</th>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Some samples carry more: ambiguous and multimapped counts, poly(A) sites for 3′ chemistries, transposable elements, V(D)J
          segment usage, and per-sample reports of QC and non-host reads. Each study's page lists what its samples hold, and so does
          the connector's <code>get_modalities</code>. How each label is made and measured is on <Link to="/docs/labels">Labels</Link>.
        </p>
      </TopicSection>

      <TopicSection id="qc" title="Quality rules">
        <p>
          A sample is served when at least {Math.round((low?.min_mapping_rate ?? 0.2) * 100)}% of its reads map, its median cell shows at least {low?.min_median_genes ?? 30} genes
          and at least {low?.min_cells_called ?? 20} cells are called. A study is served only when its reference covers the organism its GEO record names.
        </p>
        <p>
          Each sample carries two cell calls: a knee call on molecules per barcode (the default) and an EmptyDrops-style test against the ambient pool, with its false discovery
          rate. Each cell carries its molecules (exon and intron), the genes it shows (exon) and its mitochondrial reads. On <Link to="/search">Search</Link>, the quality
          filters keep cells by their molecules and genes.
        </p>
      </TopicSection>

      <TopicSection id="who" title="Who runs it">
        <p>
          {DEVELOPED_BY} Data are <a href={CC0_URL} target="_blank" rel="noopener noreferrer">CC0</a>, code is MIT (<Link to="/data-license">license</Link>). For a correction or
          a takedown, open a <a href={GITHUB_ISSUES} target="_blank" rel="noopener noreferrer">GitHub issue</a>; we act within 30 days. <Link to="/#cite">How to cite</Link>.
        </p>
      </TopicSection>
    </DocsTopicPage>
  );
};

export default DocsProcessing;
