/**
 * /browse — the study catalog.
 *
 * One search box. What is typed goes to /api/nl-search, which reads plain English, keywords and accessions; the reading
 * comes back as parts that can be taken away. Narrowing (a field opened from the "Narrow by" line) re-runs the same search
 * with the adjusted filters (URL state) and no second model call. With no text, studies are listed through /api/search.
 * AND across fields, any-of within a field unless "all of them" is chosen, never loosened silently. Cells across studies
 * are /search; this page is for finding a study.
 */
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { cn } from "@/lib/utils";
import { usePageMeta } from "@/hooks/usePageMeta";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { SearchBox } from "@/components/SearchBox";
import { apiClient, isApiError } from "@/integrations/api/client";
import type { AppliedFilters, NlSearchResponse, SampleRow, SearchResponse, Sort, StudyRow } from "@/integrations/api/types";
import { useAuth } from "@/components/auth/AuthProvider";
import { AiQuotaBadge, AiQuotaExceeded } from "@/components/browse/AiQuotaNotice";
import {
  DEFAULT_STATE,
  EXTRA_SORTS,
  PAGE_SIZE,
  SORTS,
  defaultSort,
  appliedToQuery,
  appliedToState,
  browseHref,
  hasExplicitFilters,
  isAiMode,
  parseBrowseState,
  serializeBrowseState,
  stateFromParams,
  stateToApplied,
  toSearchQuery,
  toggleValue,
  withoutFilter,
  type MultiField,
  type BrowseState,
  type View,
} from "@/components/browse/browse-state";
import { Narrow } from "@/components/browse/Narrow";
import { ActiveFiltersRow } from "@/components/browse/ActiveFiltersRow";
import { StudyCard, StudyCardSkeleton } from "@/components/browse/StudyCard";
import { StudyTable, STUDY_COLUMNS } from "@/components/browse/StudyTable";
import { SampleTable, SAMPLE_COLUMNS } from "@/components/browse/SampleTable";
import { ColumnsMenu, useColumnVisibility } from "@/components/browse/columns";
import { SelectionBar } from "@/components/browse/SelectionBar";
import { EmptyState } from "@/components/browse/EmptyState";
import { ExportMenu } from "@/components/browse/ExportMenu";
import { LibrarySection } from "@/components/library/LibrarySection";
import { useLibraries } from "@/components/library/useLibraries";
import { AddToLibraryMenu } from "@/components/library/AddToLibraryMenu";
import { FeedbackButton } from "@/components/FeedbackDialog";
import { useSelection } from "@/components/browse/useSelection";

type Result = SearchResponse | NlSearchResponse;

function isNl(r: Result | undefined): r is NlSearchResponse {
  return !!r && "interpreted" in r;
}

/** A choice between a few ways of showing the list, as words: the one in force is underlined. */
function Choice<T extends string>({ value, options, onChange, ariaLabel }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; ariaLabel: string }) {
  return (
    <div className="inline-flex items-center gap-3.5" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button key={o.value} type="button" className="lp-tool" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const Browse = () => {
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const state = useMemo(() => parseBrowseState(sp), [sp]);
  const aiMode = isAiMode(state);
  const studyCols = useColumnVisibility("singlet:cols:studies", STUDY_COLUMNS);
  const sampleCols = useColumnVisibility("singlet:cols:samples", SAMPLE_COLUMNS);
  const [mine, setMine] = useState(false);
  const { user, openSignIn } = useAuth();
  const { signedIn, libraries } = useLibraries();
  const privateResult = useQuery({
    queryKey: ["private-studies", state.q],
    queryFn: () => apiClient.product.privateStudies(state.q),
    enabled: mine && !!user,
  });
  const privateStudies = (privateResult.data?.studies ?? []) as Array<Record<string, unknown>>;
  const stateKey = serializeBrowseState(state).toString();

  usePageMeta({
    title: state.q ? `${state.raw || state.q} — search` : "Studies",
    description: "Find a public single-cell RNA-seq study by title, accession or keyword, or narrow the list by organism, tissue, disease, assay and cell type.",
    path: "/browse",
    noindex: !!state.q || hasExplicitFilters(state),
  });

  const go = useCallback((next: BrowseState) => navigate(browseHref(next)), [navigate]);

  // ── Search ────────────────────────────────────────────────────────────────
  // The box on this page searches studies. An accession is left to the box, which opens the study or the sample.
  const boxText = state.raw || state.q;
  const onSearch = (raw: string) => {
    const t = raw.trim();
    if (!t) {
      go({ ...DEFAULT_STATE, level: state.level, view: state.view });
      return true;
    }
    if (/^GS[EM]\d{3,}$/i.test(t)) return false;
    // A new question starts clean: the reading (or the visitor, by narrowing) adds filters back.
    // A sort the visitor picked is kept; the default one follows the text (newest → best match).
    const sort = state.sort === defaultSort(state.q) ? defaultSort(t) : state.sort;
    go({ ...DEFAULT_STATE, q: t, level: state.level, view: state.view, sort });
    return true;
  };

  // ── Results ───────────────────────────────────────────────────────────────
  const query = useMemo(() => ({ ...toSearchQuery(state, Math.min(200, state.page * PAGE_SIZE)), page: 1 }), [state]);
  const result = useQuery<Result>({
    queryKey: ["browse", state.q ? (aiMode ? "nl" : "nl-edited") : "list", stateKey],
    queryFn: async ({ signal }) => {
      // Text always goes to the one search endpoint; `interpret: false` marks
      // a search whose filters the visitor has already edited.
      const res = state.q ? await apiClient.nlSearch({ ...query, q: state.q, interpret: aiMode }, signal) : await apiClient.search(query, signal);
      // Guard against an older API deployment (or a proxy pointing at one):
      // fail into the error state instead of crashing on a missing `applied`.
      if (!res || !Array.isArray(res.data) || !res.applied || !res.level) {
        throw new Error("The catalog API returned an unexpected response. It may be mid-deploy — try again in a minute.");
      }
      return res;
    },
    placeholderData: keepPreviousData,
    staleTime: 120_000,
    retry: 1,
  });
  const [showKeywordFallback, setShowKeywordFallback] = useState(false);
  useEffect(() => {
    setShowKeywordFallback(false);
    if (!aiMode || !state.q || !result.isFetching) return;
    const timer = window.setTimeout(() => setShowKeywordFallback(true), 800);
    return () => window.clearTimeout(timer);
  }, [aiMode, state.q, stateKey, result.isFetching]);
  const keywordFallback = useQuery<Result>({
    queryKey: ["browse-keyword-fallback", stateKey],
    queryFn: ({ signal }) => apiClient.nlSearch({ ...query, q: state.q, interpret: false }, signal),
    enabled: showKeywordFallback && aiMode && !!state.q && result.isFetching,
    staleTime: 120_000,
    retry: 0,
  });
  const data = result.data;
  // While a new AI query is in flight, previous data belongs to another question.
  const fresh = data && !result.isPlaceholderData ? data : undefined;
  // Keep the previous page on screen while refreshing — unless it is the other
  // result level, in which case its totals/rows would be mislabelled.
  const fallbackData = keywordFallback.data;
  const shown = fresh ?? (fallbackData && fallbackData.level === state.level ? fallbackData : undefined) ?? (data && data.level === state.level ? data : undefined);

  const applied: AppliedFilters = useMemo(() => fresh?.applied ?? stateToApplied(state), [fresh, state]);
  const appliedQuery = useMemo(() => ({ ...appliedToQuery(applied, state.level), candidate_ids: fresh?.candidate_accessions }), [applied, state.level, fresh?.candidate_accessions]);
  const facetsQuery = useMemo(() => ({ ...appliedToQuery(fresh?.hard_applied ?? applied, state.level), candidate_ids: fresh?.candidate_accessions }), [applied, state.level, fresh?.candidate_accessions, fresh?.hard_applied]);
  const appliedKey = JSON.stringify(facetsQuery);

  const facets = useQuery({
    queryKey: ["facets", appliedKey],
    queryFn: ({ signal }) => apiClient.facets(facetsQuery, signal),
    enabled: !aiMode || !!fresh,
    placeholderData: keepPreviousData,
    staleTime: 300_000,
  });

  // ── Narrowing (the filters become the visitor's own from here on) ────────
  const explicitBase = useCallback((): BrowseState => {
    if (aiMode && fresh) return appliedToState(fresh.applied, state);
    return { ...state, page: 1 };
  }, [aiMode, fresh, state]);

  const onToggle = (field: MultiField, value: string) => go(toggleValue(explicitBase(), field, value));
  const onMode = (field: MultiField, mode: "any" | "all") => {
    const b = explicitBase();
    go({ ...b, match_mode: { ...b.match_mode, [field]: mode } });
  };
  const onAddCellType = (v: string) => {
    const b = explicitBase();
    if (b.cell_type.includes(v)) return;
    go({ ...b, cell_type: [...b.cell_type, v] });
  };
  const onMinCells = (n: number | null) => go({ ...explicitBase(), min_cells: n });
  const onYear = (min: number | null, max: number | null) => go({ ...explicitBase(), year_min: min, year_max: max });
  const onBundle = (only: boolean) => go({ ...explicitBase(), has_bundle: only });
  const onBoolean = (field: "has_pubmed" | "has_conditions", value: boolean | null) => go({ ...explicitBase(), [field]: value });
  const onRemove = (field: string, value: string) => go(withoutFilter(explicitBase(), field, value));
  const onClear = () => go({ ...DEFAULT_STATE, level: state.level, view: state.view });
  const setLevel = (level: "gse" | "gsm") => go({ ...state, level, page: 1 });
  const setView = (view: View) => go({ ...state, view });
  const setSort = (sort: Sort) => go({ ...state, sort, page: 1 });
  const setPage = (page: number) => go({ ...state, page });
  const applySuggestion = (params: string) => go(stateFromParams(params, state));

  // ── Selection ─────────────────────────────────────────────────────────────
  const selection = useSelection();

  const studies = (shown?.level === "gse" ? (shown.data as StudyRow[]) : []) ?? [];
  const samples = (shown?.level === "gsm" ? (shown.data as SampleRow[]) : []) ?? [];
  const totals = shown?.totals;
  const total = shown?.total ?? 0;
  const canLoadMore = !!shown && shown.data.length < shown.total && shown.data.length < 200;
  const nl = isNl(fresh) ? fresh : undefined;
  const showAiRow = aiMode && !!nl?.interpreted;
  const quotaExceeded = !!nl?.quota_exceeded && !!nl.quota;
  const hasActive = !!fresh && (hasExplicitFilters(appliedToState(fresh.applied, state)) || !!fresh.applied.q);
  const loadingInitial = result.isLoading && !shown;
  const readingQuery = aiMode && result.isFetching && !fresh;
  const refreshing = result.isFetching && !!shown;
  const chipsApplied = fresh ? fresh.applied : applied;

  const exportHref = apiClient.exportAccessionsUrl(appliedQuery);

  // ── AI explanations (signed in) ───────────────────────────────────────────
  // One sentence per study from the model, replacing the rule-based "why".
  // Never automatic: each uncached batch spends one unit of the daily budget.
  const [explained, setExplained] = useState<{ key: string; map: Record<string, string> }>({ key: "", map: {} });
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);
  const explanations = explained.key === stateKey ? explained.map : {};
  const pendingExplain = studies.filter((r) => !explanations[r.gse_id]);
  const canExplain = showAiRow && state.level === "gse" && studies.length > 0;

  const explain = async () => {
    if (!user) {
      openSignIn({ reason: "AI explanations are free with an account: one grounded sentence per study on why it does or doesn't answer your question." });
      return;
    }
    if (!pendingExplain.length || explaining) return;
    setExplaining(true);
    setExplainError(null);
    const key = stateKey;
    try {
      for (let i = 0; i < pendingExplain.length; i += 10) {
        const batch = pendingExplain.slice(i, i + 10);
        const r = await apiClient.explain(state.q, batch);
        setExplained((prev) => ({ key, map: { ...(prev.key === key ? prev.map : {}), ...r.explanations } }));
      }
    } catch (e) {
      if (isApiError(e) && e.status === 401) openSignIn();
      setExplainError(e instanceof Error ? e.message : "AI explanations are unavailable right now.");
    } finally {
      setExplaining(false);
    }
  };
  useEffect(() => setExplainError(null), [stateKey]);

  const explainButton = canExplain ? (
    <button
      type="button"
      onClick={explain}
      disabled={explaining || (!!user && pendingExplain.length === 0)}
      className="lp-link h-8 text-[14px] disabled:no-underline disabled:text-muted-foreground"
      title={user ? "One grounded sentence per study, written by the model from its metadata. Costs one AI explanation per 10 studies; repeats are free." : "Sign in (free) to get AI explanations"}
    >
      {explaining ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
      {explaining ? "Explaining…" : !user ? "Sign in for AI explanations" : pendingExplain.length === 0 ? "Explained" : `Explain ${pendingExplain.length === studies.length ? "matches" : `${pendingExplain.length} more`}`}
    </button>
  ) : null;

  const many = state.level === "gse" ? "studies" : "samples";
  const one = state.level === "gse" ? "study" : "sample";
  const basisNote = !totals
    ? undefined
    : totals.basis === "catalog"
      ? "Catalog counts: the samples and cells recorded for the matching results, including studies with no files yet."
      : totals.truncated
        ? "Samples and cells are those in the published files. The search stopped at its 200 best candidates, so there are at least this many studies; narrow the list to see the rest."
        : "Samples and cells are those in the published files, the same count as on the home page.";

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar search={false} />

      <main className="flex-1">
        <div className="container-site pt-8 pb-40 md:pt-12">
          <h1 className="lp-h2">{state.level === "gsm" ? "Samples" : "Studies"}</h1>
          <p className="lp-text mt-2 max-w-[760px]">
            Public single-cell studies, processed the same way and ready to load. Looking for cells across studies instead?{" "}
            <Link to="/search" className="lp-link">
              Search cells
            </Link>
          </p>

          <div className="mt-6 max-w-[820px]">
            <SearchBox key={boxText} variant="hero" initialValue={boxText} placeholder="A title, a keyword or an accession" label="Search studies" onSearch={onSearch} />
          </div>

          {quotaExceeded && nl?.quota && (
            <div className="mt-5 max-w-[820px]">
              <AiQuotaExceeded quota={nl.quota} message={nl.note ?? "Today's free AI searches are used up."} />
            </div>
          )}
          {readingQuery && (
            <p className="mt-5 text-[15px] text-muted-foreground" aria-live="polite">
              Reading your question…
            </p>
          )}

          <ActiveFiltersRow
            applied={chipsApplied}
            ai={showAiRow}
            dropped={fresh?.dropped}
            note={quotaExceeded ? undefined : (fresh?.note ?? (fresh?.any_word ? "No study mentions every word, so these match any of the words instead." : undefined))}
            trailing={
              aiMode && (explainButton || !quotaExceeded) ? (
                <>
                  {explainButton}
                  {!quotaExceeded && <AiQuotaBadge />}
                </>
              ) : undefined
            }
            onRemove={onRemove}
            onClear={onClear}
            className="mt-5"
          />
          {explainError && (
            <p role="alert" className="mt-3 text-[14px] text-warning">
              {explainError}
            </p>
          )}

          <Narrow
            className="mt-5"
            facets={facets.data}
            loading={facets.isFetching && !facets.data}
            level={state.level}
            current={chipsApplied}
            onToggle={onToggle}
            onMode={onMode}
            onAddCellType={onAddCellType}
            onMinCells={onMinCells}
            onYear={onYear}
            onBundle={onBundle}
            onFileSamples={(n) => go({ ...explicitBase(), min_file_samples: n })}
            onFileCells={(n) => go({ ...explicitBase(), min_file_cells: n })}
            onFileSize={(n) => go({ ...explicitBase(), max_file_bytes: n })}
            onBoolean={onBoolean}
            library={signedIn && libraries.length > 0 ? <LibrarySection currentQuery={state.q} /> : undefined}
            trailing={
              user ? (
                <button type="button" className="lp-pill" aria-pressed={mine} onClick={() => setMine((v) => !v)} title="Also search the studies in your private projects">
                  Your private studies
                </button>
              ) : undefined
            }
          />

          {mine && (
            <section className="mt-9" aria-labelledby="private-studies">
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <h2 id="private-studies" className="lp-h3 tabular">
                  Your private studies{privateResult.isLoading ? "" : ` (${fmtInt(privateStudies.length)})`}
                </h2>
                <Link to="/my-data" className="lp-link text-[14.5px]">
                  Manage your data
                </Link>
              </div>
              {privateResult.isLoading ? (
                <p className="lp-text mt-2">Searching your projects…</p>
              ) : privateStudies.length ? (
                <ul className="mt-1">
                  {privateStudies.map((s) => {
                    const project = s.projects as { name?: string } | undefined;
                    return (
                      <li key={String(s.id)} className="border-b py-4 lp-hair">
                        <a href={`/p/${String(s.project_id)}/${encodeURIComponent(String(s.study_id))}`} className="text-[17px] font-semibold underline-offset-4 hover:underline">
                          {String(s.title || "Untitled private study")}
                        </a>
                        <p className="mt-1 text-[14px] text-muted-foreground tabular">
                          <span className="font-mono text-[13px]">{String(s.study_id)}</span> · {project?.name || "Private project"} · {fmtInt(Number(s.n_samples) || 0)} samples · {fmtCompact(Number(s.n_cells) || 0)} cells
                        </p>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="lp-text mt-2">None of your private studies match. Add a file from Your data.</p>
              )}
            </section>
          )}

          <section aria-label="Results" className="mt-9 min-w-0">
            {/* How many, and how to look at them */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b pb-3 lp-hair">
              <p className="text-[17px] tabular" aria-live="polite">
                {loadingInitial ? (
                  <span className="inline-block h-4 w-56 animate-pulse rounded bg-[var(--bar-track)] align-middle" />
                ) : totals ? (
                  <>
                    <span className="font-semibold">
                      {fmtInt(total)}
                      {state.level === "gse" && totals.truncated ? "+" : ""} {total === 1 && !totals.truncated ? one : many}
                    </span>
                    <span className="text-muted-foreground" title={basisNote}>
                      {state.level === "gse" && totals.samples != null && ` · ${fmtInt(totals.samples)} samples`}
                      {state.level === "gsm" && totals.studies != null && ` · ${fmtInt(totals.studies)} studies`}
                      {totals.cells != null && ` · ${fmtCompact(totals.cells)} cells`}
                      {totals.basis === "catalog" && " (catalog counts)"}
                    </span>
                  </>
                ) : (
                  "Studies"
                )}
              </p>

              <div className="ml-auto flex flex-wrap items-center gap-x-6 gap-y-1">
                <Choice
                  ariaLabel="List studies or samples"
                  value={state.level}
                  onChange={setLevel}
                  options={[
                    { value: "gse", label: "Studies" },
                    { value: "gsm", label: "Samples" },
                  ]}
                />
                {state.level === "gse" && <span className="hidden h-4 w-px bg-[var(--hair)] sm:block" aria-hidden="true" />}
                {state.level === "gse" && (
                  <Choice
                    ariaLabel="Layout"
                    value={state.view}
                    onChange={setView}
                    options={[
                      { value: "cards", label: "List" },
                      { value: "table", label: "Table" },
                    ]}
                  />
                )}
                {state.level === "gsm" ? (
                  <ColumnsMenu defs={SAMPLE_COLUMNS} keys={sampleCols.keys} onToggle={sampleCols.toggle} onReset={sampleCols.reset} />
                ) : state.view === "table" ? (
                  <ColumnsMenu defs={STUDY_COLUMNS} keys={studyCols.keys} onToggle={studyCols.toggle} onReset={studyCols.reset} />
                ) : null}
                <label className="inline-flex items-center gap-2 text-[14px] text-muted-foreground">
                  Sort
                  <select value={state.sort} onChange={(e) => setSort(e.target.value as Sort)} className="lp-select">
                    {/* Table column sorts aren't in the menu; show the active one so the control never lies. */}
                    {[...SORTS, ...EXTRA_SORTS.filter((s) => s.value === state.sort)].map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
                {state.level === "gse" && total > 0 && <ExportMenu query={appliedQuery} total={total} accessionsHref={exportHref} />}
              </div>
            </div>

            {/* The list */}
            {result.isError && !shown ? (
              <div className="max-w-[640px] py-8">
                <h2 className="lp-h3">The catalog did not answer</h2>
                <p className="lp-text mt-2">{(result.error as Error)?.message}</p>
                <button type="button" onClick={() => result.refetch()} className="lp-btn-quiet mt-5">
                  Try again
                </button>
              </div>
            ) : loadingInitial ? (
              <div aria-busy="true">
                {Array.from({ length: 5 }).map((_, i) => (
                  <StudyCardSkeleton key={i} />
                ))}
              </div>
            ) : shown && shown.total === 0 ? (
              <EmptyState level={state.level} suggestions={nl?.suggestions ?? []} hasFilters={hasActive} onApply={applySuggestion} onClear={onClear} onSamples={state.level === "gse" ? () => setLevel("gsm") : undefined} />
            ) : (
              <div className={cn("transition-opacity", refreshing && "opacity-60 pointer-events-none")} aria-busy={refreshing || undefined}>
                {state.level === "gsm" ? (
                  <div className="mt-4">
                    <SampleTable rows={samples} columns={sampleCols.visible} />
                  </div>
                ) : state.view === "table" ? (
                  <div className="mt-4">
                    <StudyTable
                      rows={studies}
                      columns={studyCols.visible}
                      selectedIds={selection.ids}
                      onToggle={selection.toggle}
                      onTogglePage={(rows, select) => (select ? selection.addMany(rows) : selection.removeMany(rows.map((r) => r.gse_id)))}
                      sort={state.sort}
                      onSort={setSort}
                      ai={showAiRow}
                      why={Object.keys(explanations).length ? { ...(nl?.why ?? {}), ...explanations } : nl?.why}
                      aiWhyIds={explanations}
                    />
                  </div>
                ) : (
                  <>
                    {studies.length > 1 && (
                      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b py-2.5 text-[14px] text-muted-foreground lp-hair">
                        <label className="inline-flex min-h-8 cursor-pointer items-center gap-3.5">
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded-[3px] accent-[var(--primary)]"
                            checked={studies.every((r) => selection.ids.has(r.gse_id))}
                            onChange={(e) => (e.target.checked ? selection.addMany(studies) : selection.removeMany(studies.map((r) => r.gse_id)))}
                          />
                          Select all on this page
                        </label>
                        {selection.items.length > 0 ? (
                          <AddToLibraryMenu gseIds={selection.items.map((i) => i.gse_id)} label={`Save ${fmtInt(selection.items.length)} to a library`} quiet />
                        ) : (
                          <span>Tick studies to load or download them together.</span>
                        )}
                      </div>
                    )}
                    {state.sort === "relevance" && shown?.groups && shown.groups.full > 0 && <h2 className="pt-6 text-[15px] font-semibold tabular">Matches everything ({fmtInt(shown.groups.full)})</h2>}
                    <div>
                      {studies.map((r, index) => (
                        <Fragment key={r.gse_id}>
                          {state.sort === "relevance" && shown?.groups && index === shown.groups.full && shown.groups.partial > 0 && (
                            <div className="pt-8">
                              <h2 className="text-[15px] font-semibold tabular">Partial matches, best first ({fmtInt(shown.groups.partial)})</h2>
                              <p className="mt-1 text-[14px] text-muted-foreground">{shown.groups.full === 0 ? "No study matches every term; closest first." : "These match some of the terms; closest first."}</p>
                            </div>
                          )}
                          <StudyCard row={r} selected={selection.ids.has(r.gse_id)} onToggle={selection.toggle} ai={showAiRow} why={explanations[r.gse_id] ?? nl?.why?.[r.gse_id]} aiWhy={!!explanations[r.gse_id]} />
                        </Fragment>
                      ))}
                    </div>
                  </>
                )}

                {/* More */}
                {shown && (
                  <nav className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-[14.5px] text-muted-foreground" aria-label="More results">
                    {canLoadMore && (
                      <button type="button" className="lp-btn-quiet" onClick={() => setPage(state.page + 1)}>
                        Show 25 more
                      </button>
                    )}
                    <span className="tabular">
                      Showing {fmtInt(shown.data.length)} of {fmtInt(total)}.
                    </span>
                    <span>
                      More studies are added every day.{" "}
                      <FeedbackButton category="data" prefill={state.q ? `Search "${state.q}": ` : ""} className="lp-link">
                        Missing one? Tell us
                      </FeedbackButton>
                    </span>
                  </nav>
                )}
              </div>
            )}
          </section>
        </div>
      </main>

      <SelectionBar selection={selection} />
      <Footer />
    </div>
  );
};

export default Browse;
