/**
 * /plot-gallery: unlisted preview of the workspace plot renderer (src/plot). Every template drawn from real atlas-derived example
 * tables, a linked two-panel layout, and the browser benchmark that measured the render limits (?bench=1 runs it on load).
 * Not in the navbar, the sitemap or llms.txt; noindex.
 */
import { useEffect, useMemo, useState } from "react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { usePageMeta } from "@/hooks/usePageMeta";
import { PlotView } from "@/plot/PlotView";
import { GALLERY, GALLERY_PANELS, loadGallery, type GalleryData } from "@/plot/gallery-specs";
import { LinkBus, type CellSelection } from "@/plot/interact";
import type { SavedTemplate } from "@/plot/spec";
import type { Table } from "@/plot/table";
import { runBenchmark, type BenchResult } from "@/plot/bench";

const PlotGallery = () => {
  usePageMeta({ title: "Plot gallery", description: "Preview of the workspace plot renderer.", path: "/plot-gallery", noindex: true });
  const [data, setData] = useState<GalleryData | null>(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState<CellSelection | null>(null);
  const [saved, setSaved] = useState<SavedTemplate[]>([]);
  const bus = useMemo(() => new LinkBus(), []);
  useEffect(() => { loadGallery().then(setData).catch((e) => setErr(String(e))); }, []);
  useEffect(() => bus.onSelection(setSel), [bus]);
  const src = data?.source as { samples?: string[]; cells?: number; index_version?: string; gene_sets?: string } | undefined;

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="flex-1 container-site py-10">
        <header className="max-w-3xl">
          <p className="text-[12.5px] font-medium uppercase tracking-wider text-primary">Preview</p>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tightest text-foreground">Plot gallery</h1>
          <p className="mt-3 text-[15px] text-muted-foreground">
            Every workspace plot template, drawn by the renderer from one declarative spec. The tables are examples computed from{" "}
            {src?.cells?.toLocaleString() ?? "23,336"} real cells of six blood samples in{" "}
            <a className="text-primary underline" href="/study/GSE165080">GSE165080</a> (atlas index {src?.index_version ?? "…"}); they show the renderer and are not findings.
            Gene sets: {src?.gene_sets ?? "MSigDB Hallmark"}. Hover anything, drag to pan, scroll to zoom, click legend rows to hide levels (shift-click to isolate),
            search a label or gene, lasso cells, and export SVG or PDF at journal widths.
          </p>
        </header>
        {err && <p className="mt-6 error-surface p-4">{err}</p>}
        {!data && !err && <p className="mt-8 text-muted-foreground">Loading example tables…</p>}
        {data && (
          <>
            <section className="mt-10" aria-labelledby="linked-h">
              <h2 id="linked-h" className="text-[20px] font-semibold text-foreground">Linked panels</h2>
              <p className="mt-1 text-[14px] text-muted-foreground max-w-3xl">Lasso cells in either panel: the selection dims everything else in both, and becomes a cell selection the chat can use.</p>
              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {GALLERY_PANELS.panels.map((spec, i) => (
                  <div key={i} className="surface p-3"><PlotView spec={spec} table={data.cells} bus={bus} height={420} onSaveTemplate={(t) => setSaved((s) => [...s, t])} /></div>
                ))}
              </div>
              <div className="mt-2 text-[13px] text-muted-foreground" data-testid="selection">
                {sel ? <>Selection for the chat: <span className="text-foreground">{sel.describe}</span>; first ids {sel.ids.slice(0, 3).join(", ")}…</> : "No cells selected."}
              </div>
            </section>
            <section className="mt-12" aria-labelledby="tpl-h">
              <h2 id="tpl-h" className="text-[20px] font-semibold text-foreground">Templates</h2>
              <div className="mt-4 grid gap-6 lg:grid-cols-2">
                {GALLERY.map((g) => (
                  <figure key={g.id} className="surface p-3" id={g.id}>
                    <PlotView spec={g.spec} table={data[g.table] as Table} bus={g.table === "cells" || g.table === "trajCells" ? bus : undefined} height={430} onSaveTemplate={(t) => setSaved((s) => [...s, t])} />
                    <figcaption className="mt-2 text-[12.5px] text-muted-foreground"><span className="font-mono text-foreground">{g.spec.template}</span> · {g.note}</figcaption>
                  </figure>
                ))}
              </div>
            </section>
            {saved.length > 0 && (
              <section className="mt-10">
                <h2 className="text-[18px] font-semibold text-foreground">Saved templates</h2>
                <p className="mt-1 text-[13px] text-muted-foreground">A thumbs-up keeps the spec with its fields as slots, ready for another table.</p>
                <pre className="mt-3 max-h-72 overflow-auto rounded border border-border bg-muted p-3 text-[11.5px]">{JSON.stringify(saved[saved.length - 1], null, 2)}</pre>
              </section>
            )}
            <Bench />
          </>
        )}
      </main>
      <Footer />
    </div>
  );
};

function Bench() {
  const [res, setRes] = useState<BenchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => { setBusy(true); try { const r = await runBenchmark(); setRes(r); (window as unknown as { __plotBench: BenchResult }).__plotBench = r; } finally { setBusy(false); } };
  useEffect(() => { if (new URLSearchParams(location.search).get("bench") === "1") void run(); }, []);
  return (
    <section className="mt-12" aria-labelledby="bench-h">
      <h2 id="bench-h" className="text-[20px] font-semibold text-foreground">Render limits on this machine</h2>
      <p className="mt-1 text-[14px] text-muted-foreground max-w-3xl">Synthetic benchmark points (not data). Each step pans the view for about a second and counts frames. The renderer's rules come from running this on a 2021 laptop with integrated graphics.</p>
      <button type="button" className="btn-secondary mt-3" onClick={run} disabled={busy}>{busy ? "Measuring…" : "Run benchmark"}</button>
      {res && (
        <div className="mt-4 overflow-x-auto surface">
          <table className="w-full text-[13px] tabular" data-testid="bench">
            <thead><tr className="border-b border-border text-left"><th className="p-2">Layer</th><th className="p-2">Count</th><th className="p-2">Frames per second</th><th className="p-2">Frame ms (median)</th><th className="p-2">Setup ms</th></tr></thead>
            <tbody>{res.rows.map((r) => <tr key={r.layer + r.n} className="border-b border-border last:border-0"><td className="p-2">{r.layer}</td><td className="p-2">{r.n.toLocaleString()}</td><td className="p-2">{r.fps.toFixed(0)}</td><td className="p-2">{r.frameMs.toFixed(1)}</td><td className="p-2">{r.setupMs.toFixed(0)}</td></tr>)}</tbody>
          </table>
          <p className="p-2 text-[12px] text-muted-foreground">{res.env}</p>
        </div>
      )}
    </section>
  );
}

export default PlotGallery;
