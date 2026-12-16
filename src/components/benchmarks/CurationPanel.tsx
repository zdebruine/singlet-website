import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { loadIndex } from "@/lib/benchmarks";

/**
 * Curation benchmarks beside the pipeline ones: for each metadata axis, a consistency check between two sources already in the catalog, or the
 * words "not yet measured". Read from public/data/benchmarks/index.json (scripts/benchmarks/build-index.mjs). A consistency check has no agreed
 * pass mark, so the panel counts axes measured and gates passed rather than giving the section one word.
 */
export function CurationPanel() {
  const { data } = useQuery({ queryKey: ["benchmark-index"], queryFn: ({ signal }) => loadIndex(signal), staleTime: 5 * 60_000 });
  const c = data?.curation;
  if (!c) return null;
  return (
    <section id="curation" className="scroll-mt-20 mt-12" aria-labelledby="curation-h">
      <h2 id="curation-h" className="text-[17px] font-semibold text-foreground">Curation</h2>
      <p className="mt-2 max-w-3xl text-[14px] text-muted-foreground">
        How well the labels read from each study's GEO record and from the reads hold up. Each check compares two sources already in the
        catalog, so none needs hand labels. These are consistency checks, not accuracy: both sources can be wrong, and a disagreement does not
        say which one is.
      </p>
      <p className="mt-3 text-[14px] text-foreground">
        {c.n_measured} of {c.n_axes} axes have a measurement · {c.n_gates_pass} of {c.n_gates} gates passed
        <span className="text-muted-foreground"> (a consistency check has no pass mark, so none is set)</span>
      </p>
      <ul className="mt-3 max-w-3xl divide-y divide-border rounded-lg border border-border">
        {c.axes.map((a) => (
          <li key={a.axis} className="px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link to={`/benchmarking/curation-${a.axis}`} className="text-[14px] font-medium text-primary underline underline-offset-2">{a.label}</Link>
              <span className="text-[12.5px] text-muted-foreground">{a.state === "measured" ? "measured" : "not yet measured"}</span>
            </div>
            <p className="mt-1 text-[13px] text-muted-foreground">{a.conclusion}</p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12.5px] text-muted-foreground">
        Documentation per label: <Link to="/docs/labels" className="text-primary underline underline-offset-2">Labels and how we measure them</Link>
      </p>
    </section>
  );
}
