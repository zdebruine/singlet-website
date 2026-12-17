import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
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
import { WhatChanged } from "@/components/study/WhatChanged";
import { StudyEmbedding } from "@/components/study/StudyEmbedding";
import { CodeBlock } from "@/components/CodeBlock";
import { loadStudyResults } from "@/lib/study-results";
import type { PaperSummary } from "../../functions/_shared/publication";
import { apiClient, bundleUrl, isApiError } from "@/integrations/api/client";
import type { GseDetailResponse, GsmRow, PublicationRow } from "@/integrations/api/types";
import { usePageMeta } from "@/hooks/usePageMeta";
import { fmtCompact, fmtInt, fmtPct, isProcessed, organismLabel } from "@/lib/catalog-display";
import { cn } from "@/lib/utils";

const GEO = (acc: string) => `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${acc}`;

/** The catalog's publication row with what PubMed adds where the row is empty (the catalog often holds only the PubMed id). */
export function withPaper(pub: PublicationRow, paper: PaperSummary | undefined): PublicationRow & { authors: string | null } {
  return {
    ...pub,
    title: pub.title ?? paper?.title ?? null,
    journal: pub.journal ?? paper?.journal ?? null,
    year: pub.year ?? paper?.year ?? null,
    doi: pub.doi ?? paper?.doi ?? null,
    authors: paper?.authors ?? null,
  };
}

function PublicationCard({ pub, loading }: { pub: PublicationRow & { authors?: string | null }; loading?: boolean }) {
  const [open, setOpen] = useState(false);
  const where = [pub.journal, pub.year].filter(Boolean).join(" · ");
  return (
    <div className="surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground leading-snug">
            {pub.title ?? (loading ? <span className="text-muted-foreground" aria-busy="true">Looking up PubMed {pub.pmid}…</span> : `PubMed ${pub.pmid}`)}
          </p>
          {pub.authors && <p className="text-xs text-muted-foreground mt-1">{pub.authors}</p>}
          {where && <p className="text-xs text-muted-foreground mt-0.5">{where}</p>}
        </div>
        <div className="flex items-center gap-3 shrink-0 text-xs">
          {pub.doi && (
            <a href={`https://doi.org/${pub.doi}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
              DOI <ExternalLink size={10} />
            </a>
          )}
          <a href={`https://pubmed.ncbi.nlm.nih.gov/${pub.pmid}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-muted-foreground hover:text-primary">
            PubMed <ExternalLink size={10} />
          </a>
        </div>
      </div>
      {pub.abstract && (
        <div className="mt-2">
          <button onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {open ? "Hide abstract" : "Show abstract"}
          </button>
          {open && <p className="text-[13px] text-muted-foreground leading-relaxed mt-2 border-l-2 border-border pl-3">{pub.abstract}</p>}
        </div>
      )}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="container-site flex-1 py-4 md:py-5">{children}</main>
      <Footer />
    </div>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse" aria-busy="true" aria-label="Loading study">
      <div className="h-3 w-40 rounded bg-secondary mb-6" />
      <div className="h-4 w-56 rounded bg-secondary mb-3" />
      <div className="h-7 w-3/4 rounded bg-secondary mb-3" />
      <div className="h-3 w-1/2 rounded bg-secondary mb-8" />
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_380px] gap-8">
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-16 rounded bg-secondary" />
            ))}
          </div>
          <div className="h-32 rounded bg-secondary" />
        </div>
        <div className="h-72 rounded bg-secondary mt-3 lg:mt-0" />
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

  // Precomputed results (differential expression per contrast, the cells map): a small index, absent for most studies so far.
  const { data: results } = useQuery({
    queryKey: ["study-results", gseId],
    queryFn: ({ signal }) => loadStudyResults(gseId, fetch, signal),
    enabled: !!data,
    staleTime: 600_000,
    retry: false,
  });
  const [deContrast, setDeContrast] = useState<string | null>(null);
  const showResults = useCallback((id: string) => {
    setDeContrast(id);
    setTimeout(() => document.getElementById("what-changed")?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  }, []);

  // Papers whose catalog row holds only the PubMed id: their title, journal and year from PubMed (edge-cached, no D1 write).
  const needPaper = !!rawData && (rawData.publications.some((p) => !p.title) || (rawData.publications.length === 0 && rawData.series.pubmed_ids.length > 0));
  const { data: papers, isLoading: papersLoading } = useQuery({
    queryKey: ["study-papers", gseId],
    queryFn: ({ signal }) => apiClient.gsePublication(gseId, signal),
    enabled: needPaper,
    staleTime: 3_600_000,
    retry: false,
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
  const withResults = useMemo(() => new Set((results?.de ?? []).filter((c) => c.results.some((r) => r.block)).map((c) => c.contrast_id)), [results]);

  const fileCells = useMemo(() => {
    const vals = (bundleSamples?.samples ?? []).map((s) => s.n_cells_called).filter((v): v is number => v != null);
    return vals.length ? vals.reduce((a, v) => a + v, 0) : null;
  }, [bundleSamples]);

  // Samples whose input hit the pipeline's 30,000,000-read cap (they were subsampled).
  const { cappedCount, readsKnown } = useMemo(() => {
    const reads = (bundleSamples?.samples ?? []).map((s) => s.n_input_reads).filter((v): v is number => v != null);
    return { cappedCount: reads.filter((v) => v === 30_000_000).length, readsKnown: reads.length };
  }, [bundleSamples]);

  const [abstractOpen, setAbstractOpen] = useState(false);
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
  const paperBy = new Map((papers?.papers ?? []).map((p) => [p.pmid, p]));
  const publications =
    data.publications.length > 0
      ? data.publications.map((p) => withPaper(p, paperBy.get(p.pmid)))
      : (papers?.papers ?? []).map((p) => withPaper({ pmid: p.pmid, title: null, doi: null, abstract: null, year: null, journal: null }, p));
  const {
    processed,
    totalCells,
    avgMR,
    medGenes,
    organisms,
    tissueGroups,
    diseaseGroups,
    assays,
    tissuesRaw,
    cellTypesRaw,
    dateMin,
    dateMax,
    nRuns,
    nWithCharacteristics,
    year,
  } = derived;
  const hasQc = avgMR != null || medGenes != null;

  const facts: { label: string; value: React.ReactNode; title?: string }[] = [
    { label: "Organism", value: organismLabelList(organisms) || "—", title: organisms.join(", ") },
    {
      label: "Tissue",
      value: tissueGroups.length ? tissueGroups.slice(0, 2).join(", ") + (tissueGroups.length > 2 ? ` +${tissueGroups.length - 2}` : "") : "—",
      title: tissuesRaw.length ? `As written on GEO: ${tissuesRaw.join(", ")}` : tissueGroups.join(", "),
    },
    {
      label: "Disease",
      value: diseaseGroups.length ? diseaseGroups.slice(0, 2).join(", ") + (diseaseGroups.length > 2 ? ` +${diseaseGroups.length - 2}` : "") : "—",
      title: diseaseGroups.join(", "),
    },
    { label: "Assay", value: assays.length ? assays.slice(0, 2).join(", ") + (assays.length > 2 ? ` +${assays.length - 2}` : "") : "—", title: assays.join(", ") },
    {
      label: "Samples",
      value: (
        <>
          {fmtInt(processed.length)}
        </>
      ),
      title: "Samples that passed QC",
    },
    // One cell count: cells called in the published file. The catalog's raw barcode count is not shown.
    {
      label: "Cells",
      value: (fileCells ?? totalCells) > 0 ? fmtCompact(fileCells ?? totalCells) : "—",
      title: "Cells called in the study's published files, from their per-sample QC summaries.",
    },

    // QC tiles only for metrics that were actually recorded; a study with none
    // gets one sentence instead (below the grid), never an em-dash tile.
    ...(avgMR != null ? [{ label: "Mapped", value: fmtPct(avgMR), title: "Mean mapping rate across samples" }] : []),
    ...(medGenes != null ? [{ label: "Genes / cell", value: fmtInt(medGenes), title: "Median genes per cell" }] : []),
  ];

  return (
    <Shell>
      {/* Header */}
      {series.reference_mismatch_note && (
        <div role="note" className="mb-4 border border-warning/40 bg-warning/10 text-warning px-4 py-3 text-[13px]" style={{ borderRadius: 3 }}>
          {series.reference_mismatch_note}
        </div>
      )}
      {data?.annotation?.note && (
        <div role="note" className="mb-4 border border-border bg-muted/40 text-muted-foreground px-4 py-3 text-[13px]" style={{ borderRadius: 3 }}>
          {data.annotation.note}
        </div>
      )}
      <header className="mb-3">
        <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[13px]">
          <Link to="/browse" className="text-muted-foreground hover:text-foreground" aria-label="Back to Browse">
            ← Browse
          </Link>
          <span className="font-mono text-[15px] font-semibold text-primary">{gseId}</span>
          {year && <span className="font-mono text-muted-foreground">{year}</span>}
          <a href={GEO(gseId)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-muted-foreground hover:text-primary">
            View on GEO <ExternalLink size={11} />
          </a>
          <CiteDialog gseId={gseId} title={series.title} year={year} pubmedIds={series.pubmed_ids} doi={series.doi} />
          <AddToLibraryMenu gseIds={[gseId]} label="Library" />
          <FeedbackButton category="data" prefill={`About ${gseId}: `} className="inline-flex items-center gap-1 text-muted-foreground hover:text-primary">
            Report a problem
          </FeedbackButton>
          {series.reference_build && (
            <span className="text-muted-foreground">
              Reference: <span className="font-mono">{series.reference_build}</span>
            </span>
          )}
          {series.pubmed_ids.length > 0 && (
            <span className="text-muted-foreground">
              PubMed:{" "}
              {series.pubmed_ids.map((pmid, i) => (
                <span key={pmid}>
                  {i > 0 && ", "}
                  <a
                    href={`https://pubmed.ncbi.nlm.nih.gov/${pmid}/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono hover:text-primary"
                  >
                    {pmid}
                  </a>
                </span>
              ))}
            </span>
          )}
        </div>
        <h1 className="mt-1 text-[20px] md:text-[22px] font-semibold tracking-tight leading-snug max-w-[900px]">{series.title ?? "Untitled study"}</h1>
      </header>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-8 items-start">
        {/* Main column */}
        <div className="min-w-0">

          {/* Facts */}
          <dl className={cn("grid grid-cols-[repeat(auto-fit,minmax(128px,1fr))] gap-1.5", hasQc || processed.length === 0 ? "mb-4" : "mb-2")}>
            {facts.map((f) => (
              <div key={f.label} className="surface px-2.5 py-1.5 min-w-0">
                <dt className="text-[10.5px] uppercase tracking-wider text-muted-foreground">{f.label}</dt>
                <dd className="text-[13px] font-medium text-foreground leading-snug truncate" title={f.title ?? (typeof f.value === "string" ? f.value : undefined)}>
                  {f.value}
                </dd>
              </div>
            ))}
          </dl>
          {!hasQc && !qcByGsm && processed.length > 0 && (
            <p className="mb-6 text-[12.5px] text-muted-foreground">Per-sample QC metrics were not recorded for this study.</p>
          )}

          {/* Load it: the two lines most visitors want, before anything else. On wide screens the panel beside shows them at the same
              height (with the download and curl), so this copy is for narrow screens, where that panel comes after the page. */}
          {(processed.length > 0 || series.s1) && (
            <div className="mb-6 grid gap-2 sm:grid-cols-2 lg:hidden" aria-label="Load this study">
              <CodeBlock compact label="Python" code={`import singlet\nadata = singlet.load("${gseId}")`} />
              <CodeBlock compact label="R" code={`library(singlet)\nsce <- singlet::load("${gseId}")`} />
            </div>
          )}

          {design && <StudyContrasts design={design} inFile={inFile} cellsByGsm={cellsByGsm} withResults={withResults} onShowResults={showResults} />}
          {results && results.de.length > 0 && <WhatChanged gse={gseId} results={results} contrastId={deContrast} onContrast={setDeContrast} spots={isSpatial} />}
          {results?.embedding && <StudyEmbedding gse={gseId} results={results} />}

          {/* Conditions */}
          <section className="mb-6" aria-labelledby="conditions-h">
            <div className="flex items-baseline justify-between gap-3 mb-2">
              <h2 id="conditions-h" className="text-[18px]">Experimental design</h2>
              <span className="text-[12px] text-muted-foreground">
                {design && !showRawConditions ? (
                  "curated from the GEO record"
                ) : (
                  <>
                    read from GEO sample characteristics{nWithCharacteristics < samples.length ? ` (${fmtInt(nWithCharacteristics)} of ${fmtInt(samples.length)} samples annotated)` : ""}
                    {design && (
                      <button type="button" className="ml-2 text-primary hover:underline" onClick={() => { setShowRawConditions(false); setCondition(null); }}>
                        Show curated design
                      </button>
                    )}
                  </>
                )}
              </span>
            </div>
            {design && !showRawConditions ? (
              <DesignPanel
                design={design}
                inFile={inFile}
                active={condition}
                onToggle={toggleCondition}
                onShowRaw={() => { setShowRawConditions(true); setCondition(null); }}
                comparisons={false}
              />
            ) : (
              <ConditionsPanel
                conditions={conditions}
                nWithCharacteristics={nWithCharacteristics}
                nSamples={samples.length}
                active={condition}
                onToggle={toggleCondition}
                onClear={() => setCondition(null)}
              />
            )}
            {(cellTypesRaw.length > 0 || tissuesRaw.length > 1) && (
              <dl className="mt-3 grid gap-2 text-[13px]">
                {tissuesRaw.length > 1 && (
                  <div className="flex gap-3">
                    <dt className="text-muted-foreground shrink-0 w-[92px]">Tissues</dt>
                    <dd className="text-foreground/85">{tissuesRaw.slice(0, 12).join(", ")}{tissuesRaw.length > 12 ? ` +${tissuesRaw.length - 12} more` : ""}</dd>
                  </div>
                )}
                {cellTypesRaw.length > 0 && (
                  <div className="flex gap-3">
                    <dt className="text-muted-foreground shrink-0 w-[92px]">Cell types</dt>
                    <dd className="text-foreground/85">{cellTypesRaw.slice(0, 12).join(", ")}{cellTypesRaw.length > 12 ? ` +${cellTypesRaw.length - 12} more` : ""}</dd>
                  </div>
                )}
              </dl>
            )}
          </section>

          <DataSummary data={data} index={bundleIndex} />

          {/* Abstract */}
          {series.abstract && (
            <section className="mb-6" aria-labelledby="abstract-h">
              <h2 id="abstract-h" className="text-[18px] mb-2">Abstract</h2>
              <div className="surface px-4 py-3">
                <p className={cn("text-[14px] text-foreground/85 leading-relaxed", !abstractOpen && "line-clamp-4")}>{series.abstract}</p>
                {series.abstract.length > 420 && (
                  <button onClick={() => setAbstractOpen(!abstractOpen)} className="mt-2 inline-flex items-center gap-1 text-[13px] text-primary hover:underline">
                    {abstractOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    {abstractOpen ? "Show less" : "Read the full abstract"}
                  </button>
                )}
                <p className="mt-2 text-[11px] text-muted-foreground">From the GEO series record.</p>
              </div>
            </section>
          )}

          {/* What's in the file */}
          <FileTreePanel index={bundleIndex} isLoading={bundleIndexLoading} isError={bundleIndexError} />

          {/* Provenance */}
          <ProvenancePanel index={bundleIndex} nCatalogProcessed={processed.length} />

          {/* Publications */}
          {publications.length > 0 && (
            <section className="mb-6" aria-labelledby="pubs-h">
              <h2 id="pubs-h" className="text-[18px] mb-2">Publication{publications.length !== 1 ? "s" : ""}</h2>
              <div className="space-y-2">
                {publications.map((p) => (
                  <PublicationCard key={p.pmid} pub={p} loading={papersLoading} />
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Aside: load / download + provenance */}
        <aside className="mt-2 lg:mt-0 lg:sticky lg:top-20 space-y-3" aria-labelledby="download-h">
          <h2 id="download-h" className="text-[18px] lg:sr-only">Load or download</h2>
          {/* the .s1 files decide: a sample GEO files under two series is catalogued under one of them only */}
          {processed.length > 0 || series.s1 ? (
            <DownloadPanel accession={gseId} bundleUrl={series.bundle_url} bundleBytes={series.bundle_bytes} s1={series.s1} stacked />
          ) : (
            <div className="surface px-4 py-3 text-sm text-muted-foreground">No samples in this study completed processing, so it has no published files.</div>
          )}
          <dl className="surface px-4 py-3 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12.5px]">
            {[
              // The file's manifest version is the one that matters for merging. The
              // per-sample catalog field (gsm.singlet_version) is the catalog schema
              // number ("v0.9.0"), not a pipeline release, so it is never a fallback.
              series.singlet_version && series.singlet_version !== "unknown"
                ? { label: "Pipeline", value: <span className="font-mono">{series.singlet_version}</span> }
                : hasBundle
                  ? { label: "Pipeline", value: <span className="text-muted-foreground">{series.singlet_version === "unknown" ? "not recorded in the file" : "not recorded"}</span> }
                  : null,
              dateMin ? { label: "Processed", value: <span className="tabular">{dateMin === dateMax || !dateMax ? dateMin : `${dateMin} \u2013 ${dateMax}`}</span> } : null,
              nRuns > 0 ? { label: "Raw reads", value: <span className="tabular">{`${fmtInt(nRuns)} SRA run${nRuns === 1 ? "" : "s"}`}</span> } : null,
              series.last_updated ? { label: "Catalog updated", value: <span className="tabular">{series.last_updated.slice(0, 10)}</span> } : null,
              {
                label: "License",
                value: (
                  <Link to="/data-license" className="text-primary hover:underline">
                    CC0 data · MIT code
                  </Link>
                ),
              },
            ]
              .filter((row) => row !== null)
              .map((row) => (
                <Fragment key={row.label}>
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd className="text-foreground">{row.value}</dd>
                </Fragment>
              ))}
          </dl>
          <p className="text-[12px] text-muted-foreground leading-relaxed px-0.5">
            Reprocessed from raw reads. Studies in the atlas were made by more than one build of the pipeline: compare the
            reference build and pipeline version before merging studies.{" "}
            <Link to="/docs/processing#made" className="text-primary hover:underline">How processing works →</Link>
          </p>
          <p className="text-[12px] text-muted-foreground leading-relaxed px-0.5">
            Every read of every run was used.{" "}
            <Link to="/known-issues" className="text-primary hover:underline">Known issues →</Link>
          </p>
        </aside>
      </div>

      {/* Samples */}
      <section id="samples" className="mt-8 scroll-mt-20" aria-labelledby="samples-h">
        <div className="flex items-baseline justify-between mb-3 gap-3 flex-wrap">
          <h2 id="samples-h" className="text-[18px]">Samples</h2>
          <span className="text-[12px] text-muted-foreground">
            Click a row for its GEO characteristics, QC and raw-read records.
            {cappedCount > 0 && (
              <span title="The pipeline processes at most 30,000,000 reads per sample; deeper samples were subsampled to that cap.">
                {` ${fmtInt(cappedCount)} of ${fmtInt(readsKnown)} samples hit the 30M input-read cap (marked "capped").`}
              </span>
            )}
          </span>
        </div>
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

      {/* Spatial: Visium samples only; loads when scrolled into view */}
      {isSpatial && <SpatialSection gse={gseId} />}

      {/* Related studies */}
      <RelatedStudies related={relatedData?.related ?? []} />
    </Shell>
  );
};

function organismLabelList(organisms: string[]): string {
  return [...new Set(organisms.map(organismLabel).filter(Boolean))].join(", ");
}

export default StudyDetail;
