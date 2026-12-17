import { Link } from "react-router-dom";
import { DocsTopicPage, TopicPart, TopicSection } from "@/components/site/docs-shell";
import { LabelExplorer } from "@/components/site/LabelExplorer";
import { AxisBlocks } from "@/components/site/AxisBlocks";
import { usePageMeta } from "@/hooks/usePageMeta";
import { SEX_CELL_LINE_TEXT, SEX_CHECK_TEXT } from "@/lib/site-facts";

// Every label the atlas assigns and how each is gathered: where the home page's "Labels your AI can trust" leads and where every "?"
// of the search page points (src/lib/cube.ts FIELDS doc, src/lib/docs-nav.ts LABEL_GROUPS). It replaces /ai-ready.
// Written from the code: the labeller (Singlet-Bio/singlet python/singlet/celllabels), functions/_shared/sample-type.ts,
// functions/_shared/attr-extract.ts, scripts/metadata-gaps/onto/map-core.ts and functions/_shared/beta-catalog.ts. Where the code
// does not say, the text does not either.

const Mono = ({ children }: { children: React.ReactNode }) => <code className="code-inline">{children}</code>;

/** The difference between the two sample-type fields, said the same way under both. */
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
        <p>Called by the pipeline's labeller from each sample's own counts, cell by cell. The labeler covers human and mouse; every sample in the atlas so far is human.</p>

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
          <AxisBlocks
            axis="cell-type"
            field="cell_type"
            source={"The pipeline's labeller (Singlet-Bio/singlet python/singlet/celllabels), run on each sample's called cells. The sample's GEO source, tissue, diagnosis and series title only narrow which branches are allowed; a cell-line sample takes its line from the record's cell line characteristic."}
            failures={[
              "Every cell of a cell-line sample is labelled with its line or 'cultured cell', whatever the cell is: in samples whose authors sorted pluripotent stem cells, almost no cell is called that type for this reason.",
              "The marker hierarchy has 513 types for human and mouse; a cell stays at the parent type when no child scores 0.02 and beats the next by 0.01.",
              "A cell with fewer than 100 genes is unknown, and a species other than human or mouse has no labels.",
              "Cell type and subtype are previews: the markers separate lineages well and neighbouring subtypes poorly."
            ]}
          />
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
          <p>
            {SEX_CHECK_TEXT} {SEX_CELL_LINE_TEXT}
          </p>
          <AxisBlocks
            axis="sex"
            field="sex"
            source={"The pipeline's labeller: XIST molecules against those of Y-chromosome genes outside the pseudoautosomal regions, per cell, pooled per donor or per sample. The donor sex a record states is a separate field, donor sex, read from the sample's GEO characteristics."}
            failures={[
              SEX_CELL_LINE_TEXT,
              "A pooled sample of donors of both sexes cannot be split without genotypes: its cells stay ambiguous.",
              "A cell with both XIST and Y signal is ambiguous, as is a cell with neither in a mixed group.",
              "A sample whose record states one sex and whose reads are the other is reported as called, not corrected; the record can be wrong, the sample can be swapped, or the call can be.",
              "Species other than human and mouse have no call."
            ]}
          />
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
          <AxisBlocks
            axis="ancestry"
            field="ancestry"
            source={"The pipeline's labeller, from read depths at 1000 Genomes phase 3 variants in each human donor's reads. A donor's ancestry stated in the record is a separate field, donor ancestry, from the sample's GEO characteristics."}
            failures={[
              "A sample of pooled donors shows many sites at intermediate allele fractions and is not called.",
              "A donor with fewer than 300 covered sites is not called; the atlas stores one code for every reason, so the reason is not shown.",
              "Five continental groups only: a donor between groups is called admixed, and finer ancestry is not offered.",
              "No benchmark on single-cell donors yet, and every non-human sample is outside the model."
            ]}
          />
        </TopicPart>
      </TopicSection>

      <TopicSection id="from-processing" title="From processing">
        <TopicPart id="species" title="Species">
          <p>
            The organism the sample's GEO record names. Every sample of a species is aligned to that species' one reference (
            <Link to="/docs/processing#made">references</Link>). A study whose reference does not cover the organism its record names is not served.
          </p>
          <AxisBlocks
            axis="species"
            field="organism"
            source={"The organism named in the sample's GEO record, with ENA's where GEO's is missing. A bare genus is not a species."}
            failures={[
              "A record that names two organisms takes the first that names a known species.",
              "A study whose reference does not cover the organism its record names is not served."
            ]}
          />
        </TopicPart>

        <TopicPart id="assay" title="Assay">
          <p>
            The EFO term of the chemistry the pipeline detects in the reads (below), such as 10x 3' v3 or 10x multiome. Searching 10x 3' also finds every version of it. A
            chemistry with no exact EFO term takes its parent, so 10x 5' v3 is filed as 10x 5'. The search page lists the versions of an assay under it. Assay family
            and chemistry are two more names for the same call, kept as fields of the API so older queries still work.
          </p>
          <AxisBlocks
            axis="assay"
            field="assay"
            source={"The pipeline's chemistry call from each sample's reads (barcode length and list, template-switch sequence, poly(A) or poly(T) runs), mapped to an EFO term. Assay family is the value on the catalog's sample record."}
            failures={[
              "A chemistry with no exact EFO term takes its parent: 10x 5' v3 is filed as 10x 5'.",
              "Assay family is not an independent record of what the authors wrote: the catalog fills it from the sample's protocol, which the pipeline overwrites with the detected chemistry, so the two agree by construction.",
              "A stated family cannot show a version mistake (v2 for v3)."
            ]}
          />
        </TopicPart>

        <TopicPart id="suspension" title="Cells or nuclei">
          <p>
            Whether whole cells or nuclei were sequenced, from the share of reads that fall in introns. Nuclei hold unspliced RNA, so at least half of their reads are intronic
            in 3' chemistries (two in five in 5' chemistries), while whole cells sit well below a third. A sample between the two marks is called from its GEO record when the
            record says nuclei, and is otherwise not called. Multiome samples are nuclei; spatial samples are neither.
          </p>
          <AxisBlocks
            axis="cells-or-nuclei"
            field="suspension_type"
            source={"The share of each sample's reads that fall in introns (sample QC), by chemistry. Where the share is in the middle band, the words in the sample's title, source name and characteristics: nuclei, snRNA, single nucleus, snSeq."}
            failures={[
              "A sample between the cell and nucleus marks whose record does not say nuclei is not called.",
              "A sample whose record says nuclei but whose reads sit in the cell range is not called, never called a cell.",
              "Multiome gene expression is called nuclei by rule, and Visium is 'na'.",
              "Mononuclear and nucleated are not read as nuclei."
            ]}
          />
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
          <AxisBlocks
            axis="assay"
            field="chemistry"
            source={"The pipeline's call from each sample's reads, kept as the code in the files and the API (10xv3, 10xv2-5p)."}
            failures={[
              "Every code maps to one assay term; the same facts appear under Assay and are counted once.",
              "Visium and multiome libraries are detected as their own chemistries (10x-visium, 10x-arc-gex), not as a 3' or 5' version."
            ]}
          />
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
          <AxisBlocks
            axis="anatomy"
            field="tissue"
            source={"The sample's own GEO record: a characteristic whose key names the tissue (tissue, organ, tissue type and similar), or the source name when it names exactly one known tissue. Never the sample title, the series text or other samples of the study."}
            failures={[
              "'cortex' alone is ambiguous (brain, kidney, adrenal, thymus) and is left unmapped on purpose.",
              "PBMC is not anatomy: it is filed as blood for tissue, with the cell type left to the labeller.",
              "A bare 'tumor' or 'biopsy' carries no tissue and maps to nothing.",
              "Organoid, iPSC-derived and cell-line material is Material, not Tissue; an organoid keeps the tissue it came from."
            ]}
          />
        </TopicPart>

        <TopicPart id="organ" title="Organ">
          <p>
            The organ-level UBERON term of the sample's tissue, from one fixed list of organs and systems, so a bronchus, an alveolus and a lung lobe are all filed under lung.
            The most specific term that contains the tissue wins. On the search page organs are the top level of Tissue: open one to see the tissues in it.
          </p>
          <AxisBlocks
            axis="anatomy"
            field="tissue_general"
            source={"Computed from the tissue term and its UBERON ancestors, against one fixed list of organs and systems."}
            failures={[
              "A tissue that sits under none of the listed organs has no organ.",
              "Organ adds no value Tissue lacks: it is a roll-up, not a second reading of the record."
            ]}
          />
        </TopicPart>

        <TopicPart id="sample-source" title="Sample source">
          <p>
            What the material was: tissue, xenograft, primary cell culture, organoid, cell line or stem cell line. One closed list, read from the same evidence by the first rule
            that matches:
          </p>
          <ol>
            <li>An organoid word (organoid, assembloid, gastruloid, embryoid body, tumoroid, enteroid, colonoid, blastoid): organoid.</li>
            <li>A xenograft word (xenograft, PDX, CDX), or a named cell line grown in an animal and sampled from it: xenograft.</li>
            <li>A stem cell line by its Cellosaurus category, or embryonic or induced pluripotent stem cells that were derived or differentiated: stem cell line.</li>
            <li>Any other named cell line (Cellosaurus), or the words "cell line": cell line.</li>
            <li>Words for a primary culture (primary culture, cultured fibroblasts, in vitro cultured and similar): primary cell culture.</li>
            <li>A tissue, organ or source field naming a tissue, with no word anywhere for culture, in vitro or differentiation: tissue.</li>
          </ol>
          <p id="tissue-type">
            The older <Mono>tissue_type</Mono> (the CELLxGENE terms) and <Mono>sample_kind</Mono> are computed from it and still accepted everywhere: a xenograft is tissue
            and a stem cell line is a cell line in the CELLxGENE terms, and tissue and primary cultures are both primary as a sample kind.
          </p>
          <p id="sample-kind">None of the rules: not recorded.</p>
          <AxisBlocks
            axis="material"
            field="sample_source"
            source={"The sample's own GEO source name and characteristics (tissue, cell line, cell type and similar), by the first rule that matches. Never the title."}
            failures={[
              "A named cell line grown in an animal and sampled from it is a xenograft; the same line in a dish is a cell line.",
              "Embryonic or induced pluripotent cells that were derived or differentiated are a stem cell line, not a tissue.",
              "A record with a tissue and any word for culture, in vitro or differentiation is never 'tissue'.",
              "An organoid word anywhere wins: an assembloid or gastruloid is an organoid."
            ]}
          />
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
          <AxisBlocks
            axis="disease"
            field="disease"
            source={"The sample's own GEO characteristics: disease, diagnosis, disease state; generic keys (condition, group, status) only when the value is a known disease or says healthy."}
            failures={[
              "'Control' and 'normal' under a non-disease key do not mean healthy and are not read as such.",
              "An abbreviation such as IPF or AML maps only through the curated list, never through a synonym that shares the letters.",
              "A record that says both healthy and a disease gets no term; at most three terms are kept per sample.",
              "A sample taken next to a tumour can read as healthy: no field records the condition of the site that was sampled."
            ]}
          />
        </TopicPart>

        <TopicPart id="donor-status" title="Donor">
          <p>Healthy when the disease term is normal, diseased when it is a MONDO disease. Not recorded when the sample has no disease term.</p>
          <AxisBlocks
            axis="disease"
            field="donor_status"
            source={"Computed from the sample's disease term: healthy when it is normal, diseased when it is a MONDO disease."}
            failures={[
              "It is a function of Disease and adds no reading of the record.",
              "A sample with no disease term has no donor status, so a missing disease is not evidence of health: most tumour samples have none."
            ]}
          />
        </TopicPart>

        <TopicPart id="stage" title="Development stage">
          <p>
            HsapDv for human and MmusDv for mouse, from the record's age and life-stage fields. Life-stage words map to fixed terms; a stated age is placed in the narrowest stage
            that contains it. A sample with an exact age carries that stage alone, and a search for a broad stage ("adult stage") finds every age in it. The search page lists stages
            in the order of development, under the age chart. Human ages in days or weeks are placed only when the record says prenatal or postnatal. Other species are not placed.
          </p>
          <AxisBlocks
            axis="life-stage"
            field="development_stage"
            source={"The sample's own GEO age and life-stage characteristics."}
            failures={[
              "Human ages in days or weeks are placed only when the record says prenatal or postnatal.",
              "Species other than human and mouse are not placed.",
              "HsapDv's adult stage starts at 15 years, not 18, so a 16-year-old is an adult here.",
              "A stage adds almost no cells beyond Age: the two fields describe the same records."
            ]}
          />
        </TopicPart>

        <TopicPart id="age" title="Age">
          <p>
            Donor age as written in an age field, converted to years. Years, months, weeks, days and hours are understood, and "5 years 6 months" is combined. A range counts as
            its midpoint. A number with no unit counts as years only for human samples, up to 110. Embryonic and postnatal days and post-conception weeks have no age in years;
            the age chart places those samples by their development stage. The chart's scale is always the whole atlas's.
          </p>
          <AxisBlocks
            axis="life-stage"
            field="age_years"
            source={"The sample's own GEO age characteristics, converted to years."}
            failures={[
              "A range is stored as its midpoint, so a study-wide range of 20 to 70 becomes 45 for every sample that carries it.",
              "A number with no unit counts as years only for a human sample up to 110.",
              "Embryonic and postnatal days and post-conception weeks have no age in years."
            ]}
          />
        </TopicPart>

        <TopicPart id="treatment" title="Perturbation">
          <p>
            One row per agent applied to the sample, from the study's curated design and the sample's own GEO fields. Each row has a type from one closed list (small
            molecule, CRISPR knockout, interference or activation, base editing, RNAi, overexpression, germline knockout or knock-in, natural genetic variant, cytokine,
            antibody, infection, vaccine, cell therapy, irradiation, diet, injury or surgery, co-culture, other physical, other), the agent (a ChEBI compound or an Ensembl
            gene where one matches exactly), its dose and time in UO units, and its role: perturbed, or a control (vehicle, untreated, mock, non-targeting or wild type).
          </p>
          <p>
            The panel's treated, genetically perturbed and control are a summary of those rows. A sample with no rows is not a perturbation sample, so that panel has no "not
            recorded".
          </p>
          <AxisBlocks
            axis="perturbation"
            field="perturbation"
            source={"The study's curated design (model-curated) and the sample's own GEO treatment, genotype and agent characteristics."}
            failures={[
              "The authors' words for a control (DMSO_TF, non-targeting, NTC) are mapped to a role, and the original string is not kept, so the mapping cannot be audited.",
              "An agent is a ChEBI compound or an Ensembl gene only on an exact match; the rest keep the written name.",
              "The treated, genetic and control values are projections of one set of rows, so choosing one moves the others.",
              "Curated designs are candidates until confirmed."
            ]}
          />
        </TopicPart>

        <TopicPart id="time-genotype" title="Time point and genotype">
          <p>
            Both as the authors stated them. A time point is a number with its unit; hours that make whole days are written as days, and a number with no unit is left out. What
            it counts from (treatment, infection, differentiation, follow-up) is the study's own, so compare time points within a study.
          </p>
          <p>
            A genotype is kept when the text names one: an allele pair, a variant, a knockout, a karyotype or wild type. Spellings of wild type, knockout and the APOE alleles
            are folded together, and the rest is as written. It comes from GEO text alone. Genotypes read from the sequences are never published.
          </p>
        </TopicPart>

        <TopicPart id="design" title="Study design">
          <p>
            Each curated study's factors, the levels of each factor and the role of each level (test or reference), and the curated contrasts built from them. They let two
            groups be drawn as the authors compared them. Designs are model-curated and marked as candidates until confirmed.
          </p>
          <AxisBlocks
            axis="study-design"
            field="design_factor"
            source={"Curated by a model from the study's GEO series and sample records, and marked as candidates until confirmed."}
            failures={[
              "Designs are model-curated, so a factor or the role of a level can be wrong until a person confirms it.",
              "Curated designs cover about 90% of studies; the share a person has confirmed is not reported."
            ]}
          />
        </TopicPart>

        <TopicPart id="cell-line" title="Cell line">
          <p>
            Cellosaurus. From a "cell line" characteristic (mouse strains and genotypes written there are skipped) or a type field that says "cell line". The name must match
            exactly one Cellosaurus line of the sample's species by its identifier or an exact synonym; an ambiguous name gets none. Only cell-line samples have a value, so the
            panel has no "not recorded".
          </p>
          <AxisBlocks
            axis="material"
            field="cell_line"
            source={"The sample's own GEO 'cell line' characteristic, or a type field that says cell line, matched to Cellosaurus."}
            failures={[
              "Mouse strains and genotypes written under 'cell line' are skipped.",
              "A name shared by two Cellosaurus lines of the sample's species gets none.",
              "Cellosaurus has no is_a hierarchy, so a line cannot be browsed as a tree."
            ]}
          />
        </TopicPart>

        <TopicPart id="tumor" title="Tumor sample">
          <p>
            The GDC sample types: tumor, primary tumor, metastatic, recurrent tumor or adjacent normal. From the first characteristic such as tissue, sample type or tumor status
            whose whole value is one of these phrases ("pre-metastatic" and "non-metastatic" are not). Not set for cell lines. The cancer itself is the disease term and the
            site the tissue term.
          </p>
          <AxisBlocks
            axis="tumour-role"
            field="tumor_sample_type"
            source={"The sample's own GEO characteristics (tissue, sample type, tumor status): the first whose whole value is one of the GDC sample types."}
            failures={[
              "'pre-metastatic' and 'non-metastatic' are not read as metastatic.",
              "Not set for cell lines.",
              "The values are not disjoint: a primary tumour is also a tumour."
            ]}
          />
        </TopicPart>

        <TopicPart id="sorted" title="Sorted population">
          <p>
            Cell Ontology. The population the authors sorted or enriched, from characteristics such as cell type, sorted population or FACS gate. Values that name no population
            (all cells, live, unsorted) are dropped. Mapped by label or synonym, allowing plurals and common shorthand such as "CD4 T".
          </p>
          <AxisBlocks
            axis="sorted-population"
            field="sorted_cell_type"
            source={"The sample's own GEO characteristics (cell type, sorted population, FACS gate), mapped to Cell Ontology by label or synonym."}
            failures={[
              "Values that name no population (all cells, live, unsorted) are dropped.",
              "A gate such as PBMC or bone marrow cells is a mixture, so a sample sorted that way agrees with no single called type.",
              "A sort is never pure: a stated gate and the cells called in it differ by design.",
              "Sorted pluripotent stem cells are called cultured cell by the labeller, so the two sources disagree for all of them."
            ]}
          />
        </TopicPart>
      </TopicSection>

      <TopicSection id="from-study" title="From the study's GEO record">
        <TopicPart id="year" title="Year">
          <p>
            The year of the series' public date on GEO (the date NCBI's GEO DataSets summary gives), not the date it was submitted. While a year range is set, studies with no
            date are left out.
          </p>
          <AxisBlocks
            axis="year"
            field="year"
            source={"The series' public date on GEO as NCBI's GEO DataSets summary gives it."}
            failures={[
              "A series with no date is left out while a year range is set.",
              "It is the public date, not the date of submission."
            ]}
          />
        </TopicPart>
        <TopicPart id="paper" title="Paper, and the same study elsewhere">
          <p>
            The study's paper in PubMed, from the PubMed id in the series' GEO record. A study whose authors never added one has no paper here. Journal and DOI are PubMed's. A study
            is marked as also in CELLxGENE when a collection there cites the same DOI, so a collection with no DOI, or with another paper's, is missed.
          </p>
        </TopicPart>
      </TopicSection>

      <TopicSection id="reading" title="Reading the numbers">
        <ul>
          <li>Agreement with authors' labels is not accuracy against an independent truth: authors' labels have errors too.</li>
          <li>
            Under each label, Method, Coverage and How well are generated from the benchmark files at <Mono>/data/benchmarks/curation-&lt;axis&gt;.json</Mono>. "Not yet measured"
            means no check exists for that label yet. A check is a consistency check, not accuracy: both sources can be wrong.
          </li>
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
