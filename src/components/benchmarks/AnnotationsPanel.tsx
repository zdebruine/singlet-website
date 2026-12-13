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
        Per-cell labels from Singlet's validated labeller. Accuracy is measured on real data with independent labels; the evidence
        is small, so read these as early numbers.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat value="0.84" label="cell-type agreement with author labels, compartment level" detail="16 studies with curated author labels, per study; measured once on an earlier release" />
        <Stat value="0.75" label="lineage level" detail="cell type 0.43, subtype 0.32: deeper levels are a preview" />
        <Stat value="98.1%" label="of samples agree with GEO sex metadata" detail="153 of 156 called, of 157 samples; the 3 disagreements were GEO errors" />
        <Stat value="22" label="real donors in the ancestry check" detail="with self-reported ancestry; donors simulated from 1000 Genomes corroborate only" />
      </div>
      <ul className="mt-4 max-w-3xl list-disc pl-5 space-y-1 text-[13.5px] text-muted-foreground">
        <li>Cell type: Cell Ontology labels. A cell stops at the deepest level its evidence supports.</li>
        <li>Chromosomal sex: human and mouse. Some cells stay "ambiguous".</li>
        <li>
          Genetic ancestry: continental HANCESTRO groups, only for human donors with enough genotype coverage, a minority of
          studies. Mixed ancestry is reported as "admixed". No genotypes are published.
        </li>
      </ul>
      <p className="mt-3 text-[12px] text-muted-foreground">
        Source:{" "}
        <a href={ANNOTATION_DOC} target="_blank" rel="noopener noreferrer" className="font-mono text-primary underline underline-offset-2">
          docs/cell_annotation.md
        </a>
      </p>
      </div>
    </section>
  );
}
