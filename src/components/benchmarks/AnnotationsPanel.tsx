import { Link } from "react-router-dom";
import { LABEL_AGREEMENT, SEX_CELL_LINE_TEXT, SEX_CHECK } from "@/lib/site-facts";

/** One number with its label: the stat tile of the annotations panel. */
export function Stat({ value, label, detail }: { value: string; label: string; detail?: string }) {
  return (
    <div className="surface p-4">
      <p className="text-[26px] leading-none font-semibold tabular text-foreground">{value}</p>
      <p className="mt-2 text-[13px] text-foreground">{label}</p>
      {detail && <p className="mt-1 text-[12px] text-muted-foreground">{detail}</p>}
    </div>
  );
}

const ANNOTATION_DOC = "https://github.com/Singlet-Bio/singlet/blob/main/docs/cell_annotation.md";

/** Per-cell labels and their measured accuracy (singlet-bio docs/cell_annotation.md). Shown once the labels are served. */
export function AnnotationsPanel() {
  return (
    <section id="annotations" className="scroll-mt-20 mt-8" aria-labelledby="annotations-h">
      <h3 id="annotations-h" className="text-[17px] font-semibold text-foreground">Annotations</h3>
      <div className="mt-3">
      <p className="max-w-3xl text-[14px] text-muted-foreground">
        Per-cell labels called by the pipeline, compared with the labels authors published and the sex GEO records state. These numbers
        measure agreement: either source can be wrong. Deeper cell types agree less than half the time, so treat them as previews.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat value={LABEL_AGREEMENT.compartment} label="cell-type agreement with author labels, compartment level" detail="16 studies with curated author labels, per study; measured once on an earlier release" />
        <Stat value={LABEL_AGREEMENT.lineage} label="lineage level" detail={`cell type ${LABEL_AGREEMENT.cellType}, subtype ${LABEL_AGREEMENT.subtype}: deeper levels are a preview`} />
        <Stat
          value={SEX_CHECK.agree_pct}
          label="of samples match the sex in GEO"
          detail={`${SEX_CHECK.opposite} of ${SEX_CHECK.samples.toLocaleString("en-US")} samples with a stated sex are called the opposite`}
        />
        <Stat value="22" label="real donors in the ancestry check" detail="with self-reported ancestry; donors simulated from 1000 Genomes corroborate only" />
      </div>
      <ul className="mt-4 max-w-3xl list-disc pl-5 space-y-1 text-[13.5px] text-muted-foreground">
        <li>Cell type: Cell Ontology labels. A cell stops at the deepest level its evidence supports.</li>
        <li>
          Chromosomal sex: some cells stay "ambiguous". {SEX_CELL_LINE_TEXT}{" "}
          <Link to="/benchmarking/curation-sex" className="text-primary underline underline-offset-2">The sex check</Link>
        </li>
        <li>
          Genetic ancestry: continental HANCESTRO groups, only for human donors with enough genotype coverage, a minority of
          studies. Mixed ancestry is reported as "admixed". No genotypes are published.
        </li>
      </ul>
      <p className="mt-3 text-[12px] text-muted-foreground">
        Cell type and ancestry:{" "}
        <a href={ANNOTATION_DOC} target="_blank" rel="noopener noreferrer" className="font-mono text-primary underline underline-offset-2">
          docs/cell_annotation.md
        </a>
      </p>
      </div>
    </section>
  );
}
