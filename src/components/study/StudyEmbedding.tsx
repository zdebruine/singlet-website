import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fmtInt } from "@/lib/catalog-display";
import { embeddingTable, readBlock, type StudyResults } from "@/lib/study-results";
import { useInView } from "@/hooks/useInView";

const EmbeddingFigure = lazy(() => import("./EmbeddingFigure"));

/** One precomputed 2-D map of the study's cells, colored by lineage or by sample. Fetches its block (about 100 KB) when in view. */
export function StudyEmbedding({ gse, results }: { gse: string; results: StudyResults }) {
  const [host, seen] = useInView<HTMLElement>();
  const [colorBy, setColorBy] = useState<"lineage" | "sample">("lineage");
  const e = results.embedding;
  const q = useQuery({
    queryKey: ["embedding", gse, results.blob.key],
    queryFn: async ({ signal }) => embeddingTable(results, await readBlock(results, e!.block, fetch, signal)),
    enabled: seen && !!e,
    staleTime: Infinity,
    retry: 1,
  });
  if (!e) return null;
  return (
    <section ref={host} id="cells-map" className="mb-6 scroll-mt-20" aria-labelledby="cells-map-h">
      <div className="flex items-baseline justify-between gap-3 mb-2 flex-wrap">
        <h2 id="cells-map-h" className="text-[18px]">Cells</h2>
        <label className="text-[13px] inline-flex items-center gap-2">
          <span className="text-muted-foreground">Color by</span>
          <select value={colorBy} onChange={(ev) => setColorBy(ev.target.value as "lineage" | "sample")} className="h-8 rounded border border-border bg-background px-2 text-[13px]">
            <option value="lineage">Lineage</option>
            <option value="sample">Sample</option>
          </select>
        </label>
      </div>
      <div className="surface px-2 py-2 min-h-[160px]">
        {!seen || q.isLoading ? (
          <p className="px-2 py-1 text-[13px] text-muted-foreground" aria-busy="true">The map loads when this section is in view.</p>
        ) : q.error || !q.data ? (
          <p className="px-2 py-1 text-[13px] text-muted-foreground">The map could not be read.</p>
        ) : (
          <Suspense fallback={<p className="px-2 py-1 text-[13px] text-muted-foreground" aria-busy="true">Drawing…</p>}>
            <EmbeddingFigure
              table={q.data}
              colorBy={colorBy}
              title={`${fmtInt(e.n)} of ${fmtInt(e.n_total)} cells`}
              subtitle="Lineage from the cell labeller"
            />
          </Suspense>
        )}
      </div>
      <p className="mt-1 text-[12px] text-muted-foreground">{e.method}</p>
    </section>
  );
}
