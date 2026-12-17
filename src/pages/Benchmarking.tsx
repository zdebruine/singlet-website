import { Link } from "react-router-dom";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { FeedbackButton } from "@/components/FeedbackDialog";
import { usePageMeta } from "@/hooks/usePageMeta";
import { SEX_CELL_LINE_TEXT } from "@/lib/site-facts";
import { ANNOTATIONS_LIVE } from "@/lib/release";
import { AnnotationsPanel } from "@/components/benchmarks/AnnotationsPanel";
import { CurationPanel } from "@/components/benchmarks/CurationPanel";

/** Per-cell label accuracy and a short pointer to the known limits. The engine results are on /benchmarking/<capability>. */
const Benchmarking = () => {
  usePageMeta({
    title: "Benchmarking",
    description: "Benchmarks for singlet.bio, measured on public data against authors' labels, GEO records and other tools.",
    path: "/benchmarking",
  });

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="flex-1 container-site py-12 md:py-16">
        <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tightest text-foreground">Benchmarking</h1>
        <p className="mt-3 max-w-2xl text-[15px] text-muted-foreground">
          Measured on public data. Most checks compare two sources, such as our labels and the authors', so they show agreement; either source can be wrong.
        </p>

        {ANNOTATIONS_LIVE && <AnnotationsPanel />}

        <CurationPanel />

        <section id="limits" className="mt-12 max-w-3xl rounded-lg border border-border p-5 scroll-mt-20" aria-labelledby="limits-h">
          <h2 id="limits-h" className="text-[17px] font-semibold text-foreground">Known limits</h2>
          <ul className="mt-2 list-disc pl-5 space-y-1 text-[14px] text-muted-foreground">
            <li>Cell-type labels below lineage level are previews. Cells of cell-line samples carry the line's name instead.</li>
            <li>{SEX_CELL_LINE_TEXT}</li>
          </ul>
          <p className="mt-3 text-[14px]">
            <Link to="/known-issues" className="text-primary underline underline-offset-2">All known issues</Link>
            <span className="text-muted-foreground"> · </span>
            <Link to="/gpu-engine" className="text-primary underline underline-offset-2">The GPU engine</Link>
          </p>
        </section>

        <p className="mt-14 text-[13.5px] text-muted-foreground">
          Something here looks wrong, or you want a benchmark we do not run?{" "}
          <FeedbackButton category="idea" className="text-primary underline underline-offset-2">Send feedback</FeedbackButton>
        </p>
      </main>
      <Footer />
    </div>
  );
};

export default Benchmarking;
