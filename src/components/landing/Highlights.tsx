import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { FeedbackButton } from "@/components/FeedbackDialog";
import { cn } from "@/lib/utils";

// Home page pieces: the pipeline table, the zoom strip, the pipeline links and the call to action.

/** The pipeline, step by step, as it runs on every sample. */
export const PIPELINE_FACTS: { id: string; topic: string; what: string }[] = [
  { id: "reads", topic: "Reads", what: "Every read of every sequencing run deposited for the sample" },
  { id: "alignment", topic: "Alignment", what: "Spliced alignment to the reference genome of the species, with GENCODE gene annotation" },
  { id: "counting", topic: "Counting", what: "Spliced, unspliced and ambiguous counts per gene, each molecule counted once" },
  { id: "cell-calling", topic: "Cell calling", what: "Cells separated from empty droplets by a statistical test with a false discovery rate for every barcode" },
  { id: "labels", topic: "Labels", what: "Cell type, chromosomal sex, genetic ancestry, cell-cycle phase and donor of pooled samples" },
  { id: "qc", topic: "Quality control", what: "Read, mapping and cell metrics for every sample, with low-quality samples flagged" },
  { id: "provenance", topic: "Provenance", what: "Source runs, reference, annotation and software recorded in every file, with study metadata from GEO" },
];

/** Topic and what the pipeline does, one row each. */
export function PipelineTable({ rows = PIPELINE_FACTS, className }: { rows?: typeof PIPELINE_FACTS; className?: string }) {
  return (
    <div className={cn("surface overflow-hidden", className)}>
      <ul>
        {rows.map((r) => (
          <li key={r.id} className="grid grid-cols-[1fr] sm:grid-cols-[120px_1fr] items-baseline gap-x-4 gap-y-0.5 px-5 py-3 border-b border-border/60 last:border-b-0 text-[14px]">
            <span className="text-[12.5px] font-medium uppercase tracking-wider text-muted-foreground">{r.topic}</span>
            <span className="text-foreground">{r.what}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const A = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="text-primary underline underline-offset-2">
    {children}
  </Link>
);

/**
 * How much you fetch at each zoom level, from a real study (GSE138867): its manifest, one of its eight sample objects
 * (7.9–10.4 MB), and the chunks that hold just the cells a cell filter selects.
 */
const ZOOM = [
  { size: "70 KB", what: "Study manifest", how: "Lists every sample and the byte range of each part", w: "100%" },
  { size: "≈9 MB", what: "One sample", how: "One HTTP range read; no need to download the study", w: "72%" },
  { size: "a few chunks", what: "Just your cells", how: "The cell index points at the chunks that hold them", w: "44%" },
];

/** Study → sample → cells: what a request fetches at each level. */
export function ZoomStrip() {
  return (
    <ol className="max-w-[760px] mx-auto space-y-2">
      {ZOOM.map((z, i) => (
        <li key={z.what}>
          <div className="flex justify-center">
            <div
              className={cn("rounded-[6px] px-4 py-3 flex items-baseline justify-between gap-4 min-w-[260px] max-w-full", i === ZOOM.length - 1 ? "bg-primary text-primary-foreground" : "bg-[var(--teal-100)] text-foreground")}
              style={{ width: z.w }}
            >
              <span className="min-w-0">
                <span className="block text-[14.5px] font-semibold">{z.what}</span>
                <span className={cn("block text-[12.5px]", i === ZOOM.length - 1 ? "text-primary-foreground/85" : "text-muted-foreground")}>{z.how}</span>
              </span>
              <span className="shrink-0 font-mono text-[13px] tabular">{z.size}</span>
            </div>
          </div>
        </li>
      ))}
      <li className="pt-1 text-center text-[12.5px] text-muted-foreground">
        Sizes measured on GSE138867, 8 samples, 47K cells.
      </li>
    </ol>
  );
}

export function RigorFooter() {
  return (
    <>
      <A to="/docs/processing#made">How each sample is processed</A>
      <span className="mx-2" aria-hidden="true">·</span>
      <A to="/docs">Documentation</A>
    </>
  );
}

/** The call to action under the hero and the pipeline: feedback. */
export function Ctas({ className }: { className?: string }) {
  return (
    <div className={className ?? "flex flex-wrap items-center justify-center gap-3"}>
      <FeedbackButton category="idea" className="btn-secondary">
        Send feedback
      </FeedbackButton>
    </div>
  );
}
