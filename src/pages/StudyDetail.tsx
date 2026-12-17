import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { DownloadPanel } from "@/components/DownloadPanel";
import { ConditionsPanel, type ConditionFilter } from "@/components/study/ConditionsPanel";
import { DesignPanel } from "@/components/study/DesignPanel";
import { StudySamplesTable } from "@/components/study/StudySamplesTable";
import { AddToLibraryMenu } from "@/components/library/AddToLibraryMenu";
import { FeedbackButton } from "@/components/FeedbackDialog";
import { CiteDialog } from "@/components/study/CiteDialog";
import { DataSummary } from "@/components/study/DataSummary";
import { FileTreePanel } from "@/components/study/FileTreePanel";
import { ProvenancePanel } from "@/components/study/ProvenancePanel";
import { SpatialSection } from "@/components/study/SpatialSection";
import { RelatedStudies } from "@/components/study/RelatedStudies";
import { StudyContrasts } from "@/components/study/StudyContrasts";
import { AssistantCard } from "@/components/study/AssistantCard";
import { StudyExpression } from "@/components/study/StudyExpression";
import { CellShares } from "@/components/study/CellShares";
import { DesignGrid } from "@/components/study/DesignGrid";
import { contrastRows } from "@/lib/study-contrasts";
import { studyGrid } from "@/lib/study-grid";
import { studyAsks } from "@/lib/study-prompts";
import "@/styles/palette.css";
import "@/styles/study.css";
import { apiClient, bundleUrl, isApiError } from "@/integrations/api/client";
import type { GseDetailResponse, GsmRow, PublicationRow } from "@/integrations/api/types";
import { usePageMeta } from "@/hooks/usePageMeta";
import { fmtCompact, fmtInt, isProcessed, organismLabel } from "@/lib/catalog-display";

const GEO = (acc: string) => `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${acc}`;

function Papers({ pubs }: { pubs: PublicationRow[] }) {
  return (
    <>
      {pubs.map((p) => (
        <p key={p.pmid} className="paper">
          {(p.title ?? "").replace(/\.$/, "")}.{" "}
          {[p.journal, p.year].filter(Boolean).join(", ")}
          {(p.journal || p.year) && " · "}
          <a href={p.doi ? `https://doi.org/${p.doi}` : `https://pubmed.ncbi.nlm.nih.gov/${p.pmid}/`} target="_blank" rel="noopener noreferrer" className="u">
            {p.doi ? "Read the paper" : `PubMed ${p.pmid}`}
          </a>
        </p>
      ))}
    </>
  );
}

/** A part of the record kept closed until it is asked for. */
function Fold({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <details className="fold">
      <summary>
        {title}
        {hint && <small>{hint}</small>}
      </summary>
      <div>{children}</div>
    </details>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="sp">
        <div className="frame">{children}</div>
      </main>
      <Footer />
    </div>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse" aria-busy="true" aria-label="Loading study">
      <div className="h-3 w-40 rounded bg-secondary mb-5" />
      <div className="h-8 w-3/4 rounded bg-secondary mb-3" />
      <div className="h-4 w-1/2 rounded bg-secondary" />
      <div className="two">
        <div className="h-96 rounded-xl bg-secondary" />
        <div className="h-56 rounded-xl bg-secondary" />
      </div>
    </div>
  );
}

const StudyDetail = () => {
  const { gse } = useParams<{ gse: string }>();
  const gseId = (gse ?? "").toUpperCase();
  const { hash } = useLocation();
  const highlightGsm = hash ? decodeURIComponent(hash.slice(1)).toUpperCase() : null;

  const { data: rawData, isLoading, error } = useQuery({
    queryKey: ["study", gseId],
    queryFn: () => apiClient.gse(gseId),
    enabled: /^GSE\d+$/.test(gseId),
    staleTime: 300_000,
    // A 404 is an answer, not a failure: do not retry it.
    retry: (count, err) => !(isApiError(err) && err.status === 404) && count < 1,
  });
  // The site shows approved samples only: processed, not flagged low QC, with count data in the file.
  // Failed and low-QC samples are triaged on the backend and never listed here.
  const data = useMemo(() => {
    if (!rawData) return rawData;
    const empty = new Set(rawData.series.unusable_gsm_ids ?? []);
    return { ...rawData, samples: rawData.samples.filter((s) => isProcessed(s.status) && !s.low_qc && !empty.has(s.gsm_id)) };
  }, [rawData]);

  // The curated design (the endpoint answers 404 for studies without one, which the client maps to null).
  const { data: design } = useQuery({
    queryKey: ["study-design", gseId],
    queryFn: () => apiClient.gseDesign(gseId),
    enabled: !!data,
    staleTime: 300_000,
    retry: 1,
  });
  const [showRawConditions, setShowRawConditions] = useState(false);

  const { data: bundleIndex, isLoading: bundleIndexLoading, isError: bundleIndexError } = useQuery({
    queryKey: ["bundle-index", gseId],
    queryFn: () => apiClient.bundleIndex(gseId),
    enabled: !!data,
    staleTime: 300_000,
    retry: 1,
  });

  const { data: bundleSamples } = useQuery({
    queryKey: ["bundle-samples", gseId],
    queryFn: () => apiClient.bundleSamples(gseId),
    enabled: !!data,
    staleTime: 300_000,
    retry: 1,
  });

  const { data: relatedData } = useQuery({
    queryKey: ["related", gseId],
    queryFn: () => apiClient.related(gseId),
    enabled: !!data,
    staleTime: 300_000,
    retry: 1,
  });

  const qcByGsm = useMemo(() => {
    if (!bundleSamples) return undefined;
    const map: Record<string, (typeof bundleSamples.samples)[number]> = {};
    for (const s of bundleSamples.samples) map[s.gsm_id.toUpperCase()] = s;
    return map;
  }, [bundleSamples]);

  // Cells actually called in the published file (null when no file QC is known).
  const cellsByGsm = useMemo(() => {
    if (!bundleSamples) return undefined;
    const m: Record<string, number | null> = {};
    for (const s of bundleSamples.samples) m[s.gsm_id.toUpperCase()] = s.n_cells_called ?? null;
    return m;
  }, [bundleSamples]);
  const inFile = useMemo(() => new Set((data?.samples ?? []).map((s) => s.gsm_id)), [data]);
  const isSpatial = (data?.samples ?? []).some((s) => s.assay_family === "Spatial" || /visium/i.test(s.protocol ?? ""));

  const fileCells = useMemo(() => {
    const vals = (bundleSamples?.samples ?? []).map((s) => s.n_cells_called).filter((v): v is number => v != null);
    return vals.length ? vals.reduce((a, v) => a + v, 0) : null;
  }, [bundleSamples]);

  // Samples whose input hit the pipeline's 30,000,000-read cap (they were subsampled).
  const { cappedCount, readsKnown } = useMemo(() => {
    const reads = (bundleSamples?.samples ?? []).map((s) => s.n_input_reads).filter((v): v is number => v != null);
    return { cappedCount: reads.filter((v) => v === 30_000_000).length, readsKnown: reads.length };
  }, [bundleSamples]);

  const [condition, setCondition] = useState<ConditionFilter | null>(null);

  const toggleCondition = useCallback((f: ConditionFilter) => {
    setCondition((prev) => (prev && prev.key === f.key && prev.value === f.value ? null : f));
    // Bring the (now filtered) samples table into view.
    setTimeout(() => document.getElementById("samples")?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  }, []);

  // Scroll to #GSM… once the table has rendered (the table auto-expands it).
  useEffect(() => {
    if (!highlightGsm || !data) return;
    const t = setTimeout(() => {
      document.getElementById(highlightGsm)?.scrollIntoView({ block: "center" });
    }, 120);
    return () => clearTimeout(t);
  }, [highlightGsm, data]);

  const grid = useMemo(() => (data ? studyGrid(data.samples, design, data.conditions ?? []) : null), [data, design]);
  const rows = useMemo(() => (design && design.tier !== "unresolved" ? contrastRows(design, inFile, cellsByGsm) : []), [design, inFile, cellsByGsm]);

  const derived = useMemo(() => {
    if (!data) return null;
    const { samples, meta, series } = data as GseDetailResponse;
    const processed = samples.filter((s) => isProcessed(s.status));
    const countable = processed.filter((s) => !s.suspect_cells);
    const totalCells = countable.reduce((a, s) => a + (s.n_cells ?? 0), 0);
    const flagged = processed.length - countable.length;
    const withMR = processed.filter((s) => s.mapping_rate != null);
    const avgMR = withMR.length ? withMR.reduce((a, s) => a + (s.mapping_rate ?? 0), 0) / withMR.length : null;
    const withGenes = processed.filter((s) => s.median_genes != null);
    const medGenes = withGenes.length
      ? (() => {
          const v = withGenes.map((s) => s.median_genes as number).sort((a, b) => a - b);
          return v[Math.floor(v.length / 2)];
        })()
      : null;
    const uniq = (pick: (s: GsmRow) => string | null | undefined) => [...new Set(samples.map(pick).filter(Boolean) as string[])];
    const organisms = meta?.organisms?.length ? meta.organisms : uniq((s) => s.organism_primary ?? s.organism);
    const tissueGroups = meta?.tissue_groups?.length ? meta.tissue_groups : uniq((s) => s.tissue_group);
    const diseaseGroups = meta?.disease_groups?.length ? meta.disease_groups : uniq((s) => s.disease_group);
    const assays = meta?.assay_families?.length ? meta.assay_families : uniq((s) => s.assay_family ?? s.protocol);
    const tissuesRaw = meta?.tissues_raw?.length ? meta.tissues_raw : uniq((s) => s.tissue);
    const cellTypesRaw = meta?.cell_types_raw?.length ? meta.cell_types_raw : uniq((s) => s.cell_type);
    const dates = samples.map((s) => s.pipeline_date).filter(Boolean).sort() as string[];
    const nRuns = samples.reduce((a, s) => a + (s.srr_ids?.length ?? 0), 0);
    const nWithCharacteristics = samples.filter((s) => s.characteristics && Object.keys(s.characteristics).length > 0).length;
    const year = meta?.year ?? (series.submitted_date ? new Date(series.submitted_date).getFullYear() : null);
    return {
      processed,
      totalCells,
      flagged,
      avgMR,
      medGenes,
      organisms,
      tissueGroups,
      diseaseGroups,
      assays,
      tissuesRaw,
      cellTypesRaw,
      dateMin: dates[0] ?? null,
      dateMax: dates[dates.length - 1] ?? null,
      nRuns,
      nWithCharacteristics,
      year,
    };
  }, [data]);

  const series = data?.series;
  // A file to download: the single .singlet file, or, once that is retired, the s1 manifest (series.bundle_url is null then).
  const hasBundle = !!series?.bundle_url || !!series?.s1;
  const description = series?.title
    ? `${series.title}. ${derived ? `${organismLabelList(derived.organisms)} · ${fmtInt(derived.processed.length)} processed samples · ${fmtCompact(derived.totalCells)} cells.` : ""} Load it in one line with singlet.`
    : `Reprocessed single-cell data for ${gseId}.`;

  usePageMeta({
    title: series?.title ? `${gseId} — ${series.title}` : gseId,
    description: description.slice(0, 158),
    path: `/study/${gseId}`,
    noindex: !!error,
    // Croissant (ML dataset) metadata for studies served in the .s1 format: functions/api/croissant/[id].ts
    describedBy: series?.s1 ? `/api/croissant/${gseId}` : null,
    jsonLd:
      series && derived
        ? {
            "@context": "https://schema.org",
            "@type": "Dataset",
            name: series.title ? `${gseId}: ${series.title}` : gseId,
            description: series.abstract ?? description,
            identifier: gseId,
            url: `https://singlet.bio/study/${gseId}`,
            sameAs: GEO(gseId),
            isBasedOn: GEO(gseId),
            license: "https://creativecommons.org/publicdomain/zero/1.0/",
            isAccessibleForFree: true,
            keywords: [...derived.organisms.map(organismLabel), ...derived.tissueGroups, ...derived.diseaseGroups, ...derived.assays].filter(Boolean),
            includedInDataCatalog: { "@type": "DataCatalog", name: "singlet.bio", url: "https://singlet.bio" },
            ...(derived.year ? { datePublished: String(derived.year) } : {}),
            ...(hasBundle
              ? {
                  distribution: [
                    {
                      "@type": "DataDownload",
                      encodingFormat: series.bundle_url ? "application/x-singlet" : "application/json",
                      contentUrl: series.bundle_url ?? series.s1?.manifest_url ?? bundleUrl(gseId),
                      ...(series.bundle_bytes != null ? { contentSize: `${series.bundle_bytes} B` } : {}),
                    },
                  ],
                }
              : {}),
          }
        : null,
  });

  if (isLoading) {
    return (
      <Shell>
        <Skeleton />
      </Shell>
    );
  }

  if (error || !data || !derived || !series) {
    // A clean 404 (or an id that is not a GSE accession) means the study is not in the atlas;
    // anything else is a failed request, which says so instead.
    const unreachable = !!error && !(isApiError(error) && error.status === 404);
    // The server says so when a study is out only while its data is reprocessed.
    const reprocessing = isApiError(error) && error.status === 404 && error.message.includes("withdrawn for reprocessing") ? error.message : null;
    return (
      <Shell>
        <div className="py-12 text-center">
          <h1 className="text-2xl mb-2">{reprocessing ? "Being reprocessed" : unreachable ? "Study unavailable" : "No such study"}</h1>
          <p className="text-muted-foreground mb-5">
            <span className="font-mono">{gseId || "This accession"}</span>
            {reprocessing ? `: ${reprocessing}` : unreachable ? " could not be loaded right now — the catalog may be unreachable. Try again in a minute." : " is not in the singlet.bio atlas."}
          </p>
          <div className="flex justify-center gap-3">
            <Link to="/browse" className="btn-secondary btn-sm">Browse the atlas</Link>
            {/^GSE\d+$/.test(gseId) && (
              <a href={GEO(gseId)} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm">
                Look up on GEO <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>
      </Shell>
    );
  }

  const { samples, conditions } = data as GseDetailResponse;
  const { processed, totalCells, organisms, tissueGroups, diseaseGroups, assays, tissuesRaw, cellTypesRaw, dateMin, dateMax, nRuns, nWithCharacteristics, year } = derived;
  const cells = fileCells ?? totalCells;
  const few = (xs: string[], n = 2) => (xs.length > n ? `${xs.slice(0, n).join(", ")} and ${xs.length - n} more` : xs.join(", "));
  const named = (xs: string[]) => xs.filter((x) => !/^(other|unknown|unspecified)\b/i.test(x));
  const diseases = named(diseaseGroups);
  const tissues = named(tissueGroups);
  const platforms = named(assays);
  const tested = rows.find((r) => r.kind === "biological" && r.test.gsms.length > 0 && r.reference.gsms.length > 0) ?? null;
  const asks = studyAsks({ gse: gseId, title: series.title, organism: organismLabelList(organisms), tissue: few(tissues), samples: processed.length }, tested);
  const source =
    grid?.curated && design
      ? design.tier === "confirmed"
        ? "Curated from the GEO record and checked"
        : "Read from the GEO record by a language model, not yet checked against the paper"
      : `From the GEO record as deposited${nWithCharacteristics < samples.length ? `, ${fmtInt(nWithCharacteristics)} of ${fmtInt(samples.length)} samples described` : ""}`;
  const made = [series.reference_build, series.singlet_version && series.singlet_version !== "unknown" ? `pipeline ${series.singlet_version}` : null].filter((x): x is string => !!x);

  return (
    <Shell>
      {series.reference_mismatch_note && <p role="note" className="note" style={{ margin: "0 0 16px" }}>{series.reference_mismatch_note}</p>}
      {data.annotation?.note && <p role="note" className="note" style={{ margin: "0 0 16px" }}>{data.annotation.note}</p>}
      <header>
        <div className="crumb">
          <Link to="/search" className="u">Search</Link>
          <span className="id">{gseId}</span>
          <a href={GEO(gseId)} target="_blank" rel="noopener noreferrer" className="u">GEO record</a>
          {series.pubmed_ids.map((pmid) => (
            <a key={pmid} href={`https://pubmed.ncbi.nlm.nih.gov/${pmid}/`} target="_blank" rel="noopener noreferrer" className="u">
              PubMed {pmid}
            </a>
          ))}
          <span className="more">
            <Link to={`/explore?study=${gseId}`} className="u">Open in the explorer</Link>
            <CiteDialog gseId={gseId} title={series.title} year={year} pubmedIds={series.pubmed_ids} doi={series.doi} />
            <AddToLibraryMenu gseIds={[gseId]} label="Library" />
            <FeedbackButton category="data" prefill={`About ${gseId}: `} className="inline-flex items-center gap-1 hover:text-foreground">
              Report a problem
            </FeedbackButton>
          </span>
        </div>
        <h1>{series.title ?? "Untitled study"}</h1>
        <p className="facts">
          {organisms.length > 0 && <span><b>{organismLabelList(organisms)}</b></span>}
          {tissues.length > 0 && <span title={tissuesRaw.length ? `As written on GEO: ${tissuesRaw.join(", ")}` : undefined}>{few(tissues)}</span>}
          {diseases.length > 0 && <span>{few(diseases)}</span>}
          {platforms.length > 0 && <span>{few(platforms)}</span>}
          <span title="Samples that passed quality control"><b>{fmtInt(processed.length)}</b> {processed.length === 1 ? "sample" : "samples"}</span>
          {cells > 0 && <span title="Cells called in the study's published files"><b>{fmtInt(cells)}</b> {isSpatial ? "spots" : "cells"}</span>}
          {year && <span>{year}</span>}
        </p>
        <Papers pubs={data.publications.filter((p) => p.title)} />
      </header>

      <div className="two">
        <div className="min-w-0">
          {grid && (
            <section className="sec" aria-labelledby="compared-h">
              <h2 id="compared-h">{grid.main ? "What was compared" : "The samples"}</h2>
              {design?.summary && <p>{design.summary}</p>}
              <DesignGrid grid={grid} cells={cellsByGsm ?? Object.fromEntries(samples.map((s) => [s.gsm_id, s.n_cells]))} source={source} active={condition} onToggle={toggleCondition} />
              {design && <StudyContrasts grid={grid} design={design} inFile={inFile} cellsByGsm={cellsByGsm} />}
            </section>
          )}

          {/* what differs between the groups, and one gene at a time: only for studies with an expression summary */}
          {processed.length > 1 && <StudyExpression gse={gseId} />}

          {/* Visium samples only; loads when scrolled into view */}
          {isSpatial && <SpatialSection gse={gseId} />}

          {grid && processed.length > 0 && <CellShares gse={gseId} grid={grid} spots={isSpatial} counted={cells} />}
        </div>

        <aside className="side" aria-label="Get this study">
          {/* the .s1 files decide: a sample GEO files under two series is catalogued under one of them only */}
          {processed.length > 0 || series.s1 ? (
            <DownloadPanel accession={gseId} bundleUrl={series.bundle_url} bundleBytes={series.bundle_bytes} s1={series.s1} made={made} />
          ) : (
            <section className="sc">No samples in this study completed processing, so it has no published files.</section>
          )}
          {processed.length > 0 && <AssistantCard asks={asks} />}
        </aside>
      </div>

      <section id="samples" className="sec" aria-labelledby="samples-h">
        <h2 id="samples-h">Quality and samples</h2>
        <p>
          Every sample here passed quality control. Open a row for what GEO says about it, its quality measures and its raw reads.
          {cappedCount > 0 && (
            <span title="The pipeline processes at most 30,000,000 reads per sample; deeper samples were subsampled to that cap.">
              {` ${fmtInt(cappedCount)} of ${fmtInt(readsKnown)} samples hit the cap of 30 million input reads (marked "capped").`}
            </span>
          )}
        </p>
        <StudySamplesTable
          gseId={gseId}
          studyTitle={series.title}
          samples={samples}
          highlightGsm={highlightGsm}
          condition={condition}
          onClearCondition={() => setCondition(null)}
          qcByGsm={qcByGsm}
        />
      </section>

      <section className="sec" aria-labelledby="record-h">
        <h2 id="record-h" style={{ marginBottom: 12 }}>The record</h2>
        {series.abstract && (
          <Fold title="Abstract" hint="from GEO">
            <p className="text-[14px] leading-relaxed max-w-[85ch] whitespace-pre-line">{series.abstract}</p>
            {data.publications.filter((p) => p.abstract && p.abstract !== series.abstract).map((p) => (
              <p key={p.pmid} className="mt-3 text-[14px] leading-relaxed max-w-[85ch]"><b>{p.title ?? `PubMed ${p.pmid}`}.</b> {p.abstract}</p>
            ))}
          </Fold>
        )}
        <Fold title="How the samples are described" hint={design ? "groups, evidence and notes" : "as deposited in GEO"}>
          {design && (
            <div className="seg" role="group" aria-label="Source" style={{ marginBottom: 12 }}>
              <button type="button" aria-pressed={!showRawConditions} onClick={() => { setShowRawConditions(false); setCondition(null); }}>Curated</button>
              <button type="button" aria-pressed={showRawConditions} onClick={() => { setShowRawConditions(true); setCondition(null); }}>As deposited</button>
            </div>
          )}
          {design && !showRawConditions ? (
            <DesignPanel design={design} inFile={inFile} active={condition} onToggle={toggleCondition} onShowRaw={() => { setShowRawConditions(true); setCondition(null); }} comparisons={false} />
          ) : (
            <ConditionsPanel conditions={conditions} nWithCharacteristics={nWithCharacteristics} nSamples={samples.length} active={condition} onToggle={toggleCondition} onClear={() => setCondition(null)} />
          )}
          {(cellTypesRaw.length > 0 || tissuesRaw.length > 1) && (
            <dl className="mt-3 grid grid-cols-[92px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
              {tissuesRaw.length > 1 && <><dt className="text-muted-foreground">Tissues</dt><dd>{few(tissuesRaw, 12)}</dd></>}
              {cellTypesRaw.length > 0 && <><dt className="text-muted-foreground">Cell types</dt><dd>{few(cellTypesRaw, 12)}</dd></>}
            </dl>
          )}
          <div className="mt-5"><DataSummary data={data} index={bundleIndex} /></div>
        </Fold>
        <Fold title="What the files hold" hint={series.bundle_bytes != null ? `${fmtInt(processed.length)} samples` : undefined}>
          <FileTreePanel index={bundleIndex} isLoading={bundleIndexLoading} isError={bundleIndexError} />
        </Fold>
        <Fold title="How it was processed" hint={made.join(", ")}>
          <ProvenancePanel index={bundleIndex} nCatalogProcessed={processed.length} />
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px]">
            {[
              dateMin ? { label: "Processed", value: dateMin === dateMax || !dateMax ? dateMin : `${dateMin} \u2013 ${dateMax}` } : null,
              nRuns > 0 ? { label: "Raw reads", value: `${fmtInt(nRuns)} SRA run${nRuns === 1 ? "" : "s"}` } : null,
              series.last_updated ? { label: "Catalog updated", value: series.last_updated.slice(0, 10) } : null,
            ]
              .filter((r) => r !== null)
              .map((r) => (
                <Fragment key={r.label}>
                  <dt className="text-muted-foreground">{r.label}</dt>
                  <dd className="tabular">{r.value}</dd>
                </Fragment>
              ))}
          </dl>
          <p className="mt-3 text-[13px] text-muted-foreground max-w-[80ch]">
            Reprocessed from raw reads. Studies in the atlas were made by more than one build of the pipeline, so compare the reference build and
            pipeline version before merging studies. <Link to="/docs/processing#made" className="u">How processing works</Link> ·{" "}
            <Link to="/known-issues" className="u">Known issues</Link>
          </p>
        </Fold>
      </section>

      <RelatedStudies related={relatedData?.related ?? []} />
    </Shell>
  );
};

function organismLabelList(organisms: string[]): string {
  return [...new Set(organisms.map(organismLabel).filter(Boolean))].join(", ");
}

export default StudyDetail;
