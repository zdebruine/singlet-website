import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileText } from "lucide-react";
import { fmtBytes } from "@/lib/catalog-display";
import { loadGene, loadSlide, loadStudySlides } from "@/lib/spatial-data";
import { colorSpots, MEASURE, NO_VALUE, umiColor, type ColorBy } from "@/lib/spatial-color";
import { SpatialSlide } from "./SpatialSlide";

export function Slide({ gse, sample, studySamples, startGene = null }: { gse: string; sample: string; studySamples: Awaited<ReturnType<typeof loadStudySlides>>["samples"]; startGene?: string | null }) {
  const entry = studySamples.find((s) => s.gsm === sample)!;
  const { data, error, isLoading } = useQuery({ queryKey: ["spatial-slide", gse, sample], queryFn: ({ signal }) => loadSlide(entry, fetch, signal), staleTime: 600_000, retry: 1 });
  const [colorBy, setColorBy] = useState<ColorBy>("cell_type");
  const [allSpots, setAllSpots] = useState(false);
  const [wantImage, setWantImage] = useState(false);
  const [geneText, setGeneText] = useState(startGene ?? "");
  const [gene, setGene] = useState<{ name: string; counts: Float64Array } | null>(null);
  const [geneState, setGeneState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const nCalled = useMemo(() => (data ? data.spots.filter((s) => s.col !== null).length : 0), [data]);
  const by: ColorBy = data && colorBy === "cell_type" && !data.hasCellTypes ? "umis" : colorBy === "gene" && !gene ? (data?.hasCellTypes ? "cell_type" : "umis") : colorBy;
  const painted = useMemo(() => (data ? colorSpots(data, by, allSpots, gene) : null), [data, by, allSpots, gene]);
  const sp = entry.spatial;

  const showGene = async (q: string) => {
    if (!q || !data) return;
    setGeneState({ busy: true, error: null });
    try {
      const g = await loadGene(sample, nCalled, q);
      setGene({ name: g.gene, counts: g.counts });
      setColorBy("gene");
      setGeneState({ busy: false, error: null });
    } catch (err) {
      setGeneState({ busy: false, error: err instanceof Error ? err.message : "The gene could not be read." });
    }
  };
  const findGene = (e: React.FormEvent) => {
    e.preventDefault();
    void showGene(geneText.trim());
  };
  // a page that already colors by a gene opens the slide on it
  const ready = !!data;
  useEffect(() => {
    if (!ready || !startGene) return;
    setGeneText(startGene);
    void showGene(startGene);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, startGene]);

  if (isLoading) return <p className="text-[13px] text-muted-foreground" aria-busy="true">Loading {sample}…</p>;
  if (error || !data || !painted) return <p className="text-[13px] text-muted-foreground">The spatial data for {sample} could not be read.</p>;
  const label = by === "cell_type" ? "cell type" : by === "gene" && gene ? `${gene.name} counts` : MEASURE[by].label.toLowerCase();
  const showImage = data.image && (!data.imageDeferred || wantImage) ? data.image.url : null;
  const sel = "h-8 rounded border border-border bg-background px-2 text-[13px]";
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-2 text-[13px]">
        <label className="inline-flex items-center gap-2">
          Color by
          <select value={by} onChange={(e) => setColorBy(e.target.value as ColorBy)} className={sel}>
            <option value="cell_type" disabled={!data.hasCellTypes}>Cell type</option>
            <option value="umis">Total UMIs</option>
            <option value="genes" disabled={!data.spots.some((s) => s.genes !== null)}>Genes detected</option>
            <option value="mito" disabled={!data.spots.some((s) => s.mito !== null)}>Mitochondrial %</option>
            <option value="gene" disabled={!gene}>{gene ? gene.name : "One gene"}</option>
          </select>
        </label>
        <form onSubmit={findGene} className="inline-flex items-center gap-2" role="search" aria-label="Color by one gene">
          <label htmlFor={`gene-${sample}`} className="sr-only">Gene symbol or Ensembl id</label>
          <input
            id={`gene-${sample}`}
            value={geneText}
            onChange={(e) => setGeneText(e.target.value)}
            placeholder="Gene, e.g. TG"
            autoComplete="off"
            spellCheck={false}
            className={`${sel} w-32 font-mono`}
          />
          <button type="submit" disabled={geneState.busy || !geneText.trim()} className="h-8 rounded border border-border bg-background px-2 text-[13px] hover:bg-secondary disabled:opacity-50">
            {geneState.busy ? "Loading…" : "Show"}
          </button>
        </form>
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={allSpots} onChange={(e) => setAllSpots(e.target.checked)} />
          Show all spots
        </label>
        <span className="text-muted-foreground">{painted.points.length.toLocaleString()} spots{allSpots ? "" : " in tissue"}</span>
      </div>
      {geneState.error && <p className="mb-2 text-[12px] text-warning" role="alert">{geneState.error}</p>}
      {data.imageDeferred && data.image && !wantImage && (
        <p className="mb-2 text-[12px] text-muted-foreground">
          This sample has only the full-resolution tissue image.{" "}
          <button type="button" onClick={() => setWantImage(true)} className="text-primary hover:underline">
            Load the tissue image{data.image.bytes ? ` (${fmtBytes(data.image.bytes)})` : ""}
          </button>
        </p>
      )}
      <SpatialSlide points={painted.points} radius={data.spotRadius} imageUrl={showImage} umPerUnit={showImage || !data.image ? data.umPerUnit : null} label={`${sample}: spots colored by ${label}`} />
      {painted.legend.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
          {painted.legend.map((l) => (
            <li key={l.label} className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2.5 rounded-full" style={{ background: l.color }} aria-hidden />
              {l.label}
              {l.n > 0 && <span className="text-muted-foreground tabular">{l.n.toLocaleString()}</span>}
            </li>
          ))}
        </ul>
      )}
      {painted.range && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
          <span className="tabular">{fmtNum(painted.range[0])}</span>
          <span className="h-2 w-40 rounded" style={{ background: `linear-gradient(to right, ${umiColor(0)}, ${umiColor(1)})` }} aria-hidden />
          <span className="tabular">{fmtNum(painted.range[1])}</span> {painted.unit}
          {by !== "mito" && <span>(log scale)</span>}
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2.5 rounded-full" style={{ background: NO_VALUE }} aria-hidden /> no value
          </span>
        </div>
      )}
      {!data.hasCellTypes && <p className="mt-1 text-[12px] text-muted-foreground">Cell type labels are not available for this sample.</p>}
      <p className="mt-2 text-[12px] text-muted-foreground">
        {data.image
          ? "Spot positions and tissue image are the authors' own from GEO."
          : sp.positions === "authors"
            ? "The authors' tissue image is not stored for this sample; spots are drawn on the slide grid."
            : "No tissue image from the authors; spots are drawn on the slide grid."}{" "}
        {sp.positions === "grid" && sp.note}
      </p>
      <SpatialFiles gsm={sample} files={sp.files} />
    </div>
  );
}

const fmtNum = (v: number) => (Number.isInteger(v) ? v.toLocaleString() : v.toFixed(1));

function SpatialFiles({ gsm, files }: { gsm: string; files: { kind: string; name: string; url: string; bytes: number | null; source_url: string | null }[] }) {
  if (!files.length) return <p className="mt-3 text-[12px] text-muted-foreground">No spatial files from the authors for {gsm}.</p>;
  return (
    <ul className="mt-3 divide-y divide-border rounded border border-border text-[13px]">
      {files.map((f) => (
        <li key={f.kind} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
          <a href={f.url} download className="inline-flex items-center gap-1.5 text-primary hover:underline">
            <FileText size={13} aria-hidden />
            {f.name}
          </a>
          <span className="inline-flex items-center gap-3 text-[12px] text-muted-foreground">
            {f.bytes != null && <span className="font-mono tabular">{fmtBytes(f.bytes)}</span>}
            {f.source_url && (
              <a href={f.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                source: GEO <ExternalLink size={11} aria-hidden />
              </a>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The study page's Spatial section. Fetches nothing until it scrolls into view. */
export function SpatialSection({ gse }: { gse: string }) {
  const host = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  const [sample, setSample] = useState<string | null>(null);
  useEffect(() => {
    const el = host.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const { data, isLoading } = useQuery({ queryKey: ["spatial-study", gse], queryFn: ({ signal }) => loadStudySlides(gse, fetch, signal), enabled: seen, staleTime: 600_000, retry: 1 });
  const list = data?.samples ?? [];
  const current = sample ?? list[0]?.gsm ?? null;
  if (data && !list.length) return null;
  return (
    <section ref={host} id="spatial" className="sec" aria-labelledby="spatial-h">
      <div className="flex items-baseline justify-between mb-3 gap-3 flex-wrap">
        <h2 id="spatial-h" className="text-[21px] font-semibold leading-7">On the tissue</h2>
        {list.length > 0 && (
          <label className="text-[13px] inline-flex items-center gap-2">
            Sample
            <select value={current ?? ""} onChange={(e) => setSample(e.target.value)} className="h-8 rounded border border-border bg-background px-2 text-[13px] font-mono">
              {list.map((s) => (
                <option key={s.gsm} value={s.gsm}>{s.gsm}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {!seen || isLoading ? <p className="text-[13px] text-muted-foreground" aria-busy="true">Spatial data loads when this section is in view.</p> : current && <Slide key={current} gse={gse} sample={current} studySamples={list} />}
    </section>
  );
}
