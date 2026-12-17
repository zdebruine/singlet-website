import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { contrastKind } from "@/lib/study-contrasts";
import { parseDe, readBlock, shownResults, type DeRow, type StudyResults } from "@/lib/study-results";
import { useInView } from "@/hooks/useInView";

const DeFigure = lazy(() => import("./DeFigure"));

const PAGE = 20;
const fmtFc = (v: number) => (Number.isFinite(v) ? (v > 0 ? "+" : "") + v.toFixed(2) : "—");
const fmtP = (v: number | null) => (v == null ? "—" : v < 1e-4 ? v.toExponential(1) : v.toPrecision(2));
const pct = (v: number) => `${Math.round(v * 100)}%`;

interface Props {
  gse: string;
  results: StudyResults;
  /** the contrast to show (a contrast card's "What changed" sets it) */
  contrastId: string | null;
  onContrast: (id: string) => void;
  /** the study is spatial: a "cell" is a spot of several cells */
  spots?: boolean;
}

/**
 * What changed between the two sides of each curated contrast, one lineage at a time: precomputed pseudobulk differential expression
 * (docs/STUDY-RESULTS.md). The table and figure are fetched when the section comes into view (one ranged read of a few hundred KB).
 */
export function WhatChanged({ gse, results, contrastId, onContrast, spots = false }: Props) {
  const [host, seen] = useInView<HTMLElement>();
  const contrasts = useMemo(() => {
    const rank = { biological: 0, descriptive: 1, technical: 2 } as const;
    return results.de.filter((c) => shownResults(c).length > 0).sort((a, b) => rank[contrastKind(a)] - rank[contrastKind(b)] || Number(b.stated) - Number(a.stated) || a.grade.localeCompare(b.grade));
  }, [results]);
  const c = contrasts.find((x) => x.contrast_id === contrastId) ?? contrasts[0];
  const lineages = useMemo(() => (c ? shownResults(c) : []), [c]);
  const [lineage, setLineage] = useState<string | null>(null);
  useEffect(() => setLineage(null), [c?.contrast_id]);
  const r = lineages.find((x) => x.cell_type_id === lineage) ?? lineages[0];

  const block = useQuery({
    queryKey: ["de-block", gse, results.blob.key, r?.block?.off],
    queryFn: ({ signal }) => readBlock(results, r!.block!, fetch, signal).then(parseDe),
    enabled: seen && !!r?.block,
    staleTime: Infinity,
    retry: 1,
  });
  const [filter, setFilter] = useState("");
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setShown(PAGE), [r, filter]);
  const rows = useMemo(() => {
    const all = block.data?.rows ?? [];
    const f = filter.trim().toUpperCase();
    return f ? all.filter((x) => x.gene.toUpperCase().includes(f) || x.gene_id.toUpperCase() === f) : all;
  }, [block.data, filter]);

  if (!c || !r) return null;
  const tested = r.status === "tested";
  const unit = c.unit === "donor" ? "donor" : "sample";
  const nOf = (n: number) => `${fmtInt(n)} ${unit}${n === 1 ? "" : "s"}`;
  const download = () => {
    if (!block.data) return;
    const url = URL.createObjectURL(new Blob([block.data.text], { type: "text/tab-separated-values" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${gse}_${c.contrast_id.replace(/^.*\./, "")}_${r.cell_type.replace(/[^\w]+/g, "-")}_de.tsv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section ref={host} id="what-changed" className="mb-6 scroll-mt-20" aria-labelledby="changed-h">
      <div className="flex items-baseline justify-between gap-3 mb-2 flex-wrap">
        <h2 id="changed-h" className="text-[18px]">What changed</h2>
        <span className="text-[12px] text-muted-foreground">differential expression, computed ahead of time</span>
      </div>
      <div className="surface px-4 py-3 text-[13px]">
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <label className="inline-flex min-w-0 max-w-full items-center gap-2">
            <span className="text-muted-foreground">Comparison</span>
            <select value={c.contrast_id} onChange={(e) => onContrast(e.target.value)} className="h-8 min-w-0 max-w-[min(100%,340px)] rounded border border-border bg-background px-2 text-[13px]">
              {contrasts.map((x) => (
                <option key={x.contrast_id} value={x.contrast_id}>
                  {x.test} vs {x.reference}{contrastKind(x) === "technical" ? " (technical)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex min-w-0 max-w-full items-center gap-2">
            <span className="text-muted-foreground">Lineage</span>
            <select value={r.cell_type_id} onChange={(e) => setLineage(e.target.value)} className="h-8 min-w-0 max-w-[min(100%,300px)] rounded border border-border bg-background px-2 text-[13px]">
              {lineages.map((x) => (
                <option key={x.cell_type_id} value={x.cell_type_id}>
                  {x.cell_type} ({x.n.test} vs {x.n.reference}{x.status === "tested" ? "" : ", effect sizes"})
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="mt-3 text-foreground">
          {tested ? (
            <>
              <span className="font-medium">{r.cell_type}:</span> {nOf(r.n.test)} of {c.test} against {nOf(r.n.reference)} of {c.reference}
              {c.paired ? ", paired by donor" : ""}; {fmtInt(r.genes ?? 0)} genes tested, <span className="font-medium">{fmtInt(r.n_padj_05 ?? 0)}</span> with adjusted p &lt; 0.05.
            </>
          ) : (
            <>
              <span className="font-medium">{r.cell_type}:</span> effect sizes only. {r.reason ? `${r.reason[0].toUpperCase()}${r.reason.slice(1)}` : ""}, so no p values are given and
              no gene is called changed.
            </>
          )}
        </p>
        <p className="mt-0.5 text-[12px] text-muted-foreground tabular">
          {fmtCompact(r.cells.test)} vs {fmtCompact(r.cells.reference)} {spots ? "spots" : "cells"}
          {r.top && (r.top.up.length > 0 || r.top.down.length > 0) && (
            <>
              {r.top.up.length > 0 && <> · higher in {c.test}: {r.top.up.slice(0, 5).join(", ")}</>}
              {r.top.down.length > 0 && <> · higher in {c.reference}: {r.top.down.slice(0, 5).join(", ")}</>}
            </>
          )}
        </p>

        <div className="mt-3 min-h-[120px]">
          {!seen || block.isLoading ? (
            <p className="text-[13px] text-muted-foreground" aria-busy="true">The results load when this section is in view.</p>
          ) : block.error || !block.data ? (
            <p className="text-[13px] text-muted-foreground">The results could not be read.</p>
          ) : (
            <Suspense fallback={<p className="text-[13px] text-muted-foreground" aria-busy="true">Drawing…</p>}>
              <DeFigure rows={block.data.rows} tested={tested} test={c.test} reference={c.reference} title={`${r.cell_type}: ${c.test} vs ${c.reference}`} />
            </Suspense>
          )}
        </div>

        {block.data && (
          <>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-[12.5px]">
                <span className="text-muted-foreground">Find a gene</span>
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="e.g. IL7R" className="h-8 w-36 rounded border border-border bg-background px-2 text-[13px]" />
              </label>
              <button type="button" onClick={download} className="inline-flex items-center gap-1 text-[12.5px] text-primary hover:underline">
                <Download size={13} aria-hidden /> Download all {fmtInt(block.data.rows.length)} genes (TSV)
              </button>
            </div>
            <DeTable rows={rows.slice(0, shown)} tested={tested} test={c.test} reference={c.reference} />
            {rows.length > shown && (
              <button type="button" className="mt-2 text-[12.5px] text-primary hover:underline" onClick={() => setShown((n) => n + PAGE * 5)}>
                Show more ({fmtInt(rows.length - shown)} left)
              </button>
            )}
          </>
        )}
        <p className="mt-3 text-[12px] text-muted-foreground">
          <span className="text-foreground">Method.</span> {tested ? c.method : c.effect_method} Lineages are the cell labeller's second level.
          {spots && " Each spot on a slide holds several cells: its lineage is the spot's main label, and genes of neighboring cells count with it. Every spot the pipeline called is counted, including spots outside the tissue."}
        </p>
      </div>
    </section>
  );
}

function DeTable({ rows, tested, test, reference }: { rows: DeRow[]; tested: boolean; test: string; reference: string }) {
  if (!rows.length) return <p className="mt-2 text-[13px] text-muted-foreground">No gene matches.</p>;
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full min-w-[520px] text-[12.5px] tabular">
        <caption className="sr-only">Genes ranked {tested ? "by adjusted p value" : "by fold change"}</caption>
        <thead className="text-[11px] uppercase tracking-wider text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="py-1 pr-3 text-left font-normal">Gene</th>
            <th scope="col" className="py-1 pr-3 text-right font-normal" title={`log2 of ${test} over ${reference}`}>log2 FC</th>
            {tested && <th scope="col" className="py-1 pr-3 text-right font-normal">Adj. p</th>}
            <th scope="col" className="py-1 pr-3 text-right font-normal" title={`Counts per million in the pseudobulk, mean over units: ${test}`}>CPM {test.length > 14 ? "test" : test}</th>
            <th scope="col" className="py-1 pr-3 text-right font-normal" title={`Counts per million in the pseudobulk, mean over units: ${reference}`}>CPM {reference.length > 14 ? "ref." : reference}</th>
            <th scope="col" className="py-1 text-right font-normal" title="Fraction of cells with at least one count, test / reference">Cells expressing</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.gene_id} className="border-b border-border last:border-b-0">
              <th scope="row" className="py-1 pr-3 text-left font-medium" title={x.gene_id}>{x.gene}</th>
              <td className="py-1 pr-3 text-right">{fmtFc(x.log2fc)}</td>
              {tested && <td className="py-1 pr-3 text-right">{fmtP(x.padj)}</td>}
              <td className="py-1 pr-3 text-right">{x.cpm_test.toFixed(1)}</td>
              <td className="py-1 pr-3 text-right">{x.cpm_reference.toFixed(1)}</td>
              <td className="py-1 text-right">{pct(x.frac_test)} / {pct(x.frac_reference)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
