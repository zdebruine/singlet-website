import { Link } from "react-router-dom";
import { DocsTopicPage, TopicPart, TopicSection } from "@/components/site/docs-shell";
import { LabelExplorer } from "@/components/site/LabelExplorer";
import { usePageMeta } from "@/hooks/usePageMeta";

// Every label the atlas assigns and how each is gathered: where the home page's "Labels your AI can trust" leads and where every "?"
// of the search page points (src/lib/cube.ts FIELDS doc, src/lib/docs-nav.ts LABEL_GROUPS). It replaces /ai-ready.
// Written from the code: the labeller (Singlet-Bio/singlet python/singlet/celllabels), functions/_shared/sample-type.ts,
// functions/_shared/attr-extract.ts, scripts/metadata-gaps/onto/map-core.ts and functions/_shared/beta-catalog.ts. Where the code
// does not say, the text does not either.

const Mono = ({ children }: { children: React.ReactNode }) => <code className="code-inline">{children}</code>;

/** The difference between the two sample-type fields, said the same way under both. */
const TypeOrKind = () => (
  <p>
    <strong>Tissue type or sample kind?</strong> Both come from the same evidence. Tissue type says what the material was when it was sequenced, in the CELLxGENE
    terms: a xenograft is tissue, a culture derived from stem cells is a cell line. Sample kind says where the cells came from: xenografts and stem-cell-derived material are
    kinds of their own, and tissue and primary cultures are both primary.
  </p>
);

const DocsLabels = () => {
  usePageMeta({
    title: "Labels and how we measure them",
    description: "Every label singlet.bio assigns, from cell type, sex and ancestry to tissue and disease: where it comes from, how it is mapped and what an empty value means.",
    path: "/docs/labels",
  });
  return (
    <DocsTopicPage title="Labels and how we measure them" lede="How each value you can search by is gathered: where it comes from, how it is mapped, and what an empty value means.">
      <TopicSection id="overview" title="At a glance">
        <p>Pick a label to see what it is, how it is made and how well it holds up.</p>
        <LabelExplorer />
      </TopicSection>

      <TopicSection id="from-expression" title="From each cell's reads">
        <p>Called by the pipeline's labeller from each sample's own counts, cell by cell, for human and mouse samples.</p>

        <TopicPart id="cell-type" title="Cell type">
          <p>
            Called from each cell's gene counts (exon and intron molecules, called cells only) by a marker-guided labeller, with no reference dataset. It walks a hierarchy of 513
            Cell Ontology types for human and mouse, each with positive and negative marker genes.
          </p>
          <ul>
            <li>Each marker is scored by its rank within the cell, and scores are smoothed over each cell's 15 nearest neighbours in expression.</li>
            <li>
              From the top, a cell moves into the best-scoring child type only when that child scores at least 0.02 and beats the next by 0.01; otherwise it stays at the parent.
              So a cell can be labelled T cell without a finer type.
            </li>
            <li>
              Words in the sample's GEO record (source, tissue, diagnosis, and the series title when no organ is named) narrow which branches are allowed. Words the labeller
              does not know allow every branch.
            </li>
            <li>
              Four depths: compartment, lineage, cell type and subtype. Searching a type also finds the types under it. Cell type and subtype are previews: check them against
              your own markers.
            </li>
            <li>
              Every cell of a cell-line sample is labelled with its line (Cellosaurus) or, when no line is named, "cultured cell", instead of a type from expression.
            </li>
          </ul>
          <p>
            <strong>Unknown</strong> means the cell stayed at the root or shows fewer than 100 genes. A whole sample has none when its species is not human or mouse or labelling
            did not finish. Agreement with authors' labels: <Link to="/benchmarking#annotations">Benchmarks</Link>.
          </p>
        </TopicPart>

        <TopicPart id="sex" title="Sex">
          <p>Chromosomal sex, from each cell's XIST molecules against those of Y-chromosome genes outside the pseudoautosomal regions:</p>
          <ul>
            <li>Human: RPS4Y1, DDX3Y, UTY, KDM5D, EIF1AY, ZFY, USP9Y, TXLNGY, NLGN4Y, PRKY. Mouse: Ddx3y, Eif2s3y, Uty, Kdm5d.</li>
            <li>
              Each cell's evidence is pooled per donor (per sample when the sample is not split into donors) to estimate the group's male share. A cell is male at a posterior of
              0.9 or more and female at 0.1 or less; otherwise ambiguous. A cell with both XIST and Y signal is ambiguous.
            </li>
            <li>In a group of one sex, cells with neither signal take the group's sex. In a mixed group they stay ambiguous.</li>
          </ul>
          <p>
            <strong>Unknown</strong> means no sex was stored for the cell (species other than human and mouse, or a sample not labelled). Agreement with the sex GEO records:{" "}
            <Link to="/benchmarking/chromosomal-sex">Benchmark</Link>.
          </p>
        </TopicPart>

        <TopicPart id="ancestry" title="Ancestry">
          <p>
            Continental genetic ancestry of each human donor, from inherited variants in its reads. Cells take their donor's call. Genotypes are never published.
          </p>
          <ul>
            <li>Read depths are counted at 1000 Genomes phase 3 single-nucleotide variants with an allele frequency of at least 5%.</li>
            <li>
              A supervised admixture model with fixed super-population allele frequencies (as ADMIXTURE's projection mode) estimates each donor's ancestry proportions by maximum
              likelihood.
            </li>
            <li>
              A classifier trained on 1000 Genomes individuals calls one group (African, American, East Asian, European or South Asian; HANCESTRO) when it is at least 80% sure
              and the donor sits close to reference individuals. Otherwise the donor is admixed.
            </li>
          </ul>
          <p>
            <strong>Not called</strong>: a donor with fewer than 300 covered sites, an overall alternate-read fraction outside 10–60%, signs of several donors pooled in one sample
            (too many sites at intermediate allele fractions), or fewer than half of its sites matching the reference frequencies; and every non-human sample. The atlas stores
            one code for all of these, so the reason is not shown. In the atlas today a sample's cells are either all called or none are. Accuracy on single-cell donors has not
            yet been benchmarked.
          </p>
        </TopicPart>
      </TopicSection>

      <TopicSection id="from-processing" title="From processing">
        <TopicPart id="species" title="Species">
          <p>
            The organism the sample's GEO record names. Every sample of a species is aligned to that species' one reference (
            <Link to="/docs/processing#made">references</Link>). A study whose reference does not cover the organism its record names is not served.
          </p>
        </TopicPart>

        <TopicPart id="assay" title="Assay">
          <p>
            The family of the sample's chemistry, such as 10x 3', 10x 5' or Smart-seq, grouped from the chemistry the pipeline detects (below) by the catalog's grouping rules.
            A sample catalogued before the pipeline's own call was used keeps the family it had then. <strong>Unknown</strong> means the chemistry is in no family.
          </p>
        </TopicPart>

        <TopicPart id="chemistry" title="Chemistry">
          <p>Detected from the reads, not taken from GEO:</p>
          <ul>
            <li>The barcode read's length and the barcode list its reads match tell 10x v2 (26 bases, the 737K list) from v3 (28 bases, the 3M list).</li>
            <li>The template-switch sequence and poly(A) or poly(T) runs in the reads tell 3' from 5' chemistry.</li>
            <li>
              Shown as 10x 3' v3, 10x 5' v2 and so on. The codes in the files and the API stay as they are (<Mono>10xv3</Mono>, <Mono>10xv2-5p</Mono>).
            </li>
          </ul>
        </TopicPart>
      </TopicSection>

      <TopicSection id="from-geo" title="From each sample's GEO record">
        <p>
          Read from the sample's own GEO record: its source name and its characteristics, the key: value pairs the authors filled in. Never from the sample title, the series
          text or other samples of the study, and never inferred from silence. Every value is stored with the text it came from.
        </p>
        <p>
          Values are mapped to ontology terms by an exact label or synonym, or through a reviewed table of written values; a value two terms share stays unmapped. Some rarer
          values were mapped by a model and the mapping reviewed. <strong>Not recorded</strong> means the record does not state the value in a way these rules accept.
        </p>

        <TopicPart id="tissue" title="Tissue">
          <p>
            UBERON. From a characteristic whose key names the tissue (tissue, organ, tissue type and similar). Without one, from the source name when it names exactly one known
            tissue. Words such as tumor, normal or a region code are not read as tissues. For an organoid, the tissue is the one it came from. Searching a tissue also finds the
            tissues that are part of it or a kind of it.
          </p>
        </TopicPart>

        <TopicPart id="tissue-type" title="Tissue type">
          <p>The CELLxGENE schema's tissue type: tissue, organoid, primary cell culture or cell line. The first of these rules that matches decides:</p>
          <ol>
            <li>An organoid word (organoid, assembloid, gastruloid, embryoid body, tumoroid, enteroid, colonoid, blastoid): organoid.</li>
            <li>A xenograft word (xenograft, PDX, CDX): tissue.</li>
            <li>A named cell line grown in an animal and sampled from it (a tumor, injected, implanted, in vivo): tissue.</li>
            <li>A named cell line (Cellosaurus), a culture derived from stem cells, or the words "cell line": cell line.</li>
            <li>Words for a primary culture (primary culture, cultured fibroblasts, in vitro cultured and similar): primary cell culture.</li>
            <li>A tissue, organ or source field naming a tissue, with no word anywhere for culture, in vitro or differentiation: tissue.</li>
          </ol>
          <p>None of these: not recorded.</p>
          <TypeOrKind />
        </TopicPart>

        <TopicPart id="sample-kind" title="Sample kind">
          <p>Where the cells came from: primary, cell line, stem cell, organoid or xenograft. From the same evidence, the first rule that matches:</p>
          <ol>
            <li>A xenograft word: xenograft.</li>
            <li>An organoid word: organoid.</li>
            <li>A named line grown in an animal: no kind.</li>
            <li>A stem cell line (by its Cellosaurus category), or embryonic or induced pluripotent stem cells that were derived or differentiated: stem cell.</li>
            <li>Any other named line, or the words "cell line": cell line.</li>
            <li>Tissue or a primary culture (by the tissue type rules): primary.</li>
          </ol>
          <p>Values set before these rules were written are kept. None of these: not recorded.</p>
          <TypeOrKind />
        </TopicPart>

        <TopicPart id="disease" title="Disease">
          <p>
            MONDO, or "normal" (PATO) for a healthy donor, following CELLxGENE. From characteristics such as disease, diagnosis or disease state; generic keys (condition,
            group, status) count only when the value is a known disease or says healthy.
          </p>
          <ul>
            <li>Healthy only from explicit words such as "healthy donor". A bare "control" or "normal" counts only under a disease key, and only for a human donor.</li>
            <li>Abbreviations (IPF, COPD, AML, …) map only through a curated list, never through a synonym that happens to share the letters.</li>
            <li>Infections that name a disease (COVID-19, HIV, tuberculosis) are diseases. At most three terms per sample; a record that says both healthy and a disease gets none.</li>
          </ul>
        </TopicPart>

        <TopicPart id="donor-status" title="Donor">
          <p>Healthy when the disease term is normal, diseased when it is a MONDO disease. Not recorded when the sample has no disease term.</p>
        </TopicPart>

        <TopicPart id="stage" title="Development stage">
          <p>
            HsapDv for human and MmusDv for mouse, from the record's age and life-stage fields. Life-stage words map to fixed terms; a stated age is placed in the narrowest stage
            that contains it. Human ages in days or weeks are placed only when the record says prenatal or postnatal. Other species are not placed.
          </p>
        </TopicPart>

        <TopicPart id="age" title="Age">
          <p>
            Donor age as written in an age field, converted to years. Years, months, weeks, days and hours are understood, and "5 years 6 months" is combined. A range counts as
            its midpoint. A number with no unit counts as years only for human samples, up to 110. Embryonic and postnatal days and post-conception weeks have no age in years;
            the age chart places those samples by their development stage. The chart's scale is always the whole atlas's.
          </p>
        </TopicPart>

        <TopicPart id="treatment" title="Perturbation">
          <p>
            Treated, genetically perturbed (knockout, transgenic, CRISPR or RNAi) or control, as recorded in the catalog for the sample. A sample with none of these is not a
            perturbation sample, so the panel has no "not recorded".
          </p>
        </TopicPart>

        <TopicPart id="cell-line" title="Cell line">
          <p>
            Cellosaurus. From a "cell line" characteristic (mouse strains and genotypes written there are skipped) or a type field that says "cell line". The name must match
            exactly one Cellosaurus line of the sample's species by its identifier or an exact synonym; an ambiguous name gets none. Only cell-line samples have a value, so the
            panel has no "not recorded".
          </p>
        </TopicPart>

        <TopicPart id="tumor" title="Tumor sample">
          <p>
            The GDC sample types: tumor, primary tumor, metastatic, recurrent tumor or adjacent normal. From the first characteristic such as tissue, sample type or tumor status
            whose whole value is one of these phrases ("pre-metastatic" and "non-metastatic" are not). Not set for cell lines. The cancer itself is the disease term and the
            site the tissue term.
          </p>
        </TopicPart>

        <TopicPart id="sorted" title="Sorted population">
          <p>
            Cell Ontology. The population the authors sorted or enriched, from characteristics such as cell type, sorted population or FACS gate. Values that name no population
            (all cells, live, unsorted) are dropped. Mapped by label or synonym, allowing plurals and common shorthand such as "CD4 T".
          </p>
        </TopicPart>
      </TopicSection>

      <TopicSection id="from-study" title="From the study's GEO record">
        <TopicPart id="year" title="Year">
          <p>
            The year of the series' public date on GEO (the date NCBI's GEO DataSets summary gives), not the date it was submitted. While a year range is set, studies with no
            date are left out.
          </p>
        </TopicPart>
      </TopicSection>

      <TopicSection id="reading" title="Reading the numbers">
        <ul>
          <li>Agreement with authors' labels is not accuracy against an independent truth: authors' labels have errors too.</li>
          <li>Cell type and subtype are previews. Filter on compartment or lineage, and check finer labels against your own markers.</li>
          <li>Coverage is the share of cells that carry a value. Sample facts come only from each sample's own GEO record, so a record that does not say leaves it empty.</li>
        </ul>
        <p>
          Full results: <Link to="/benchmarking">Benchmarks</Link>. Machine-readable: <a href="/croissant.json">Croissant metadata</a>.
        </p>
      </TopicSection>
    </DocsTopicPage>
  );
};

export default DocsLabels;
