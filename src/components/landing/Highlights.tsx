import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { FeedbackButton } from "@/components/FeedbackDialog";
import { cn } from "@/lib/utils";

// Home page pieces: measured speed of the .s1 format, the zoom strip, the rigor links and the calls to action.

/** What the pipeline does to every sample, one short row per topic, as measured on the campaign's own output. */
export const PIPELINE_FACTS: { id: string; topic: string; what: string }[] = [
  { id: "reads", topic: "Reads", what: "Every read of every run, at full quality" },
  { id: "engine", topic: "Engine", what: "GPU engine with an aligner configuration checked against a ground-truth gate" },
  { id: "counting", topic: "Counting", what: "Spliced, unspliced and ambiguous counts, plus exon, intron and multimapping-read counts" },
  { id: "cell-calling", topic: "Cell calling", what: "EmptyDrops-style test with an FDR for every barcode" },
  { id: "annotations", topic: "Labels", what: "Cell type, sex, ancestry and cell-cycle phase, per-cell read QC and donor demultiplexing of pooled samples" },
  { id: "modalities", topic: "Layers", what: "Gene counts, splice junctions, V(D)J usage, poly(A) sites and transposable elements" },
  { id: "qc", topic: "Sample QC", what: "Read QC, saturation curves, rRNA report and microbial read summaries" },
  { id: "delivery", topic: "Delivery", what: "Each sample published as soon as it finishes" },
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

/** Measured on pilot and test sets (Singlet-Bio/singlet docs/s1-performance.md), not atlas-wide. */
export const SPEED_MEASURED = [
  { value: "4.0×", label: "smaller than the previous files", detail: "58 samples from 45 studies" },
  { value: "89×", label: "fewer bytes to fetch one sample", detail: "2.1 MB instead of the whole 187 MB study" },
  { value: "4.3 s", label: "to load a 14-sample study into Python", detail: "over the internet, cold cache; about 6× faster than before" },
];

/** The .s1 format's pilot numbers. */
export function SpeedMeasured() {
  return (
    <div className="max-w-[960px] mx-auto mt-6">
      <ul className="grid gap-3 sm:grid-cols-3">
        {SPEED_MEASURED.map((m) => (
          <li key={m.label} className="surface p-4 text-left">
            <p className="text-[24px] leading-none font-semibold tabular text-foreground">{m.value}</p>
            <p className="mt-2 text-[13px] text-foreground">{m.label}</p>
            <p className="mt-1 text-[12px] text-muted-foreground">{m.detail}</p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-center text-[12.5px] text-muted-foreground">
        Measured on pilot and test sets, not yet atlas-wide.{" "}
        <a href="https://github.com/Singlet-Bio/singlet/blob/main/docs/s1-performance.md" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
          How it was measured
        </a>
      </p>
    </div>
  );
}

/**
 * How much you fetch at each zoom level, from a real study (GSE138867, measured in the .s1 pilot): its manifest, one of its
 * eight sample objects (7.9–10.4 MB), and the chunks that hold just the cells a cell filter selects.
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
      <A to="/benchmarking">Benchmarks</A>
      <span className="mx-2" aria-hidden="true">·</span>
      <A to="/known-issues">Known issues</A>
      <span className="mx-2" aria-hidden="true">·</span>
      <A to="/gpu-engine">The GPU engine</A>
    </>
  );
}

/** The two calls to action: campaign progress and feedback. */
export function Ctas({ className }: { className?: string }) {
  return (
    <div className={className ?? "flex flex-wrap items-center justify-center gap-3"}>
      <Link to="/campaign" className="btn-primary">
        Campaign progress
      </Link>
      <FeedbackButton category="idea" className="btn-secondary">
        Send feedback
      </FeedbackButton>
    </div>
  );
}
