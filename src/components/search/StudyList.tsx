import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth/AuthProvider";
import { apiClient, isApiError } from "@/integrations/api/client";
import type { StudyRow } from "@/integrations/api/types";
import { fmtInt } from "@/lib/catalog-display";
import { groupColor } from "@/lib/groups";
import { sortRows, type StudyHit, type StudySort } from "@/lib/study-list";
import { cn } from "@/lib/utils";

const PAGE = 20;
const plural = (n: number, one: string, many = `${one}s`) => `${fmtInt(n)} ${n === 1 ? one : many}`;
const known = (xs: string[] | undefined) => (xs ?? []).filter((x) => x && !/^(other|unknown|other \/ unspecified)$/i.test(x));

/** A group's color, as the --tag variable the tag and dot read. */
export const tagStyle = (group: number): React.CSSProperties => (group >= 0 ? ({ "--tag": groupColor(group) } as React.CSSProperties) : {});

/** What matched in a study: "10,422 cells match", or one tag per group. */
export function StudyTags({ hit }: { hit: StudyHit }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Matching cells">
      {hit.tags.map((t) => (
        <li key={t.group} className="lp-tag tabular" style={tagStyle(t.group)} title={`${plural(t.cells, "cell")} in ${plural(t.samples, "sample")}`}>
          <span className="lp-dot" aria-hidden="true" />
          {t.group < 0 ? (
            <span>
              <span className="font-semibold">{fmtInt(t.cells)}</span> {t.cells === 1 ? "cell matches" : "cells match"}
            </span>
          ) : (
            <span>
              <span className="font-medium">{t.label}</span> <span className="font-semibold">{fmtInt(t.cells)}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Save the listed studies as a cohort (/c/<id>): a named, private list of accessions with the question that found them,
 * which the connector's get_cohort and the cohort page read. Signing in comes first.
 */
export function SaveCohort({ ids, query, filters }: { ids: string[]; query?: string | null; filters?: Record<string, unknown> }) {
  const { user, openSignIn } = useAuth();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const start = () => {
    if (!user) return openSignIn();
    setName(query ? query.slice(0, 120) : `${plural(ids.length, "study", "studies")}`);
    setNaming(true);
  };
  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    setNote("");
    try {
      const r = await apiClient.product.saveCohort({ name: name.trim(), notes: "Saved from search", visibility: "private", public_gse_ids: ids.slice(0, 2000), query: query ?? undefined, filters: filters ?? {}, catalog_version: "2026.09" });
      const id = (r.cohort as { id?: string } | undefined)?.id;
      setNaming(false);
      if (id) window.location.assign(`/c/${id}`);
      else setNote("Saved.");
    } catch (e) {
      setNote(isApiError(e) ? e.message : "The cohort could not be saved.");
    } finally {
      setBusy(false);
    }
  };
  if (!ids.length) return null;
  return naming ? (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => (e.preventDefault(), void save())}>
      <label htmlFor="cohort-name" className="sr-only">
        Name of the cohort
      </label>
      <input id="cohort-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus className="h-9 w-[260px] max-w-full rounded-[8px] bg-[var(--bar-track)] px-3 text-[14px] text-foreground focus:outline-none focus:ring-2 focus:ring-[var(--ring)]" />
      <button type="submit" disabled={busy || !name.trim()} className="lp-btn-quiet !h-9 !px-4 !text-[14px]">
        {busy ? "Saving…" : `Save ${plural(ids.length, "study", "studies")}`}
      </button>
      <button type="button" className="lp-tool" onClick={() => setNaming(false)}>
        Cancel
      </button>
      {note && <span role="status">{note}</span>}
    </form>
  ) : (
    <span className="inline-flex items-center gap-3">
      <button type="button" className="lp-tool" onClick={start} title="A named list of these studies, kept in your account and readable by the connector">
        Save as a cohort
      </button>
      {note && <span role="status">{note}</span>}
    </span>
  );
}

/** The groups' colors and names, above the list. */
export function Legend({ groups }: { groups: { name: string }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13.5px]" aria-label="Groups">
      {groups.map((g, i) => (
        <li key={`${g.name}-${i}`} className="inline-flex items-center gap-1.5" style={tagStyle(i)}>
          <span className="lp-dot" aria-hidden="true" />
          {g.name || `Group ${i + 1}`}
        </li>
      ))}
    </ul>
  );
}

/**
 * The body of the search page: the studies the cells come from, ranked by how many match, each with what matched inside it.
 * With groups, a study holding every group is marked as a comparison inside one study, and can be put first or shown alone.
 */
export function StudyList({
  rows,
  groups,
  studies,
  truncated,
  onKeepShared,
  heading = "Studies",
  query,
  filters,
}: {
  rows: StudyHit[];
  /** the kept groups, when the list is theirs */
  groups?: { name: string }[];
  /** how many studies hold matching cells (the list may be shorter) */
  studies: number;
  truncated?: boolean;
  /** keep only the studies that hold every group, in every group */
  onKeepShared?: (gses: string[]) => void;
  heading?: string;
  /** what found these studies, kept with a saved cohort */
  query?: string | null;
  filters?: Record<string, unknown>;
}) {
  const several = (groups?.length ?? 0) > 1;
  const [sort, setSort] = useState<StudySort>(several ? "within" : "cells");
  const [onlyShared, setOnlyShared] = useState(false);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => {
    setSort(several ? "within" : "cells");
    setOnlyShared(false);
    setShown(PAGE);
  }, [several, rows.length]);

  const shared = useMemo(() => rows.filter((r) => r.complete && !r.named).map((r) => r.gse), [rows]);
  const sorted = useMemo(() => sortRows(onlyShared ? rows.filter((r) => r.complete || r.named) : rows, sort), [rows, sort, onlyShared]);
  const visible = sorted.slice(0, shown);
  const ids = visible.map((r) => r.gse);
  const { data: meta, isPending } = useQuery({
    queryKey: ["study-rows", ids.join(" ")],
    queryFn: ({ signal }) => apiClient.search<StudyRow>({ q: ids.join(" "), level: "gse", limit: Math.max(ids.length, 1) }, signal),
    enabled: ids.length > 0,
    staleTime: 600_000,
  });
  const about = (id: string) => meta?.data.find((r) => r.gse_id === id);

  return (
    <section aria-labelledby="studies" className="mt-10">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b pb-3 lp-hair">
        <div className="min-w-0">
          <h2 id="studies" className="lp-h3">
            {heading} <span className="font-normal text-muted-foreground tabular">{fmtInt(studies)}</span>
          </h2>
          {groups && groups.length > 0 && (
            <div className="mt-2">
              <Legend groups={groups} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {several && (
            <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-[14px] text-muted-foreground hover:text-foreground">
              <input type="checkbox" checked={onlyShared} onChange={(e) => (setOnlyShared(e.target.checked), setShown(PAGE))} className="h-4 w-4 accent-[var(--bar-strong)]" />
              Only studies with every group
            </label>
          )}
          <span role="group" aria-label="Sort studies" className="inline-flex items-center gap-3.5">
            <button type="button" className="lp-tool" aria-pressed={sort === "cells"} onClick={() => setSort("cells")}>
              Most cells
            </button>
            {several && (
              <button type="button" className="lp-tool" aria-pressed={sort === "within"} onClick={() => setSort("within")}>
                Every group first
              </button>
            )}
          </span>
        </div>
      </div>

      {several && (
        <p className="mt-3 max-w-[760px] text-[14.5px] leading-relaxed text-muted-foreground">
          {shared.length > 0 ? (
            <>
              <span className="font-medium text-foreground">
                {shared.length} of {plural(rows.filter((r) => !r.named || r.tags.length).length, "study", "studies")} {shared.length === 1 ? "holds" : "hold"} every group.
              </span>{" "}
              Inside one study the groups were collected and sequenced the same way, so the comparison is not confounded by the laboratory.
              {onKeepShared && shared.length <= 60 && (
                <>
                  {" "}
                  <button type="button" className="lp-link" onClick={() => onKeepShared(shared)}>
                    Keep only {shared.length === 1 ? "that study" : "those studies"} in every group
                  </button>
                </>
              )}
            </>
          ) : (
            "No study holds every group, so each group comes from different laboratories. Correct for study in the analysis, or look for a comparison made inside one study."
          )}
        </p>
      )}

      <ol className="mt-1">
        {visible.map((r) => {
          const s = about(r.gse);
          const facts = s ? [s.organism_label, ...known(s.tissue_groups).slice(0, 2), ...known(s.disease_groups).slice(0, 2), ...known(s.assay_families).slice(0, 1), s.year ? String(s.year) : ""].filter(Boolean) : [];
          const missing = several && !r.complete && r.tags.length > 0 ? groups!.filter((_, i) => !r.tags.some((t) => t.group === i)).map((g) => g.name) : [];
          return (
            <li key={r.gse} className={cn("relative border-b py-4 lp-hair", r.complete && "pl-4")}>
              {r.complete && <span aria-hidden="true" className="absolute inset-y-3 left-0 w-[3px] rounded-full bg-[var(--bar-strong)]" />}
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <Link to={`/study/${r.gse}`} className="min-w-0 flex-1 basis-[420px] text-[16px] font-semibold leading-snug underline-offset-4 hover:underline">
                  {s?.title ?? (isPending ? <span className="inline-block h-4 w-2/3 animate-pulse rounded bg-[var(--bar-track)] align-middle" /> : r.gse)}
                </Link>
                {r.named && <span className="text-[13px] text-muted-foreground">{r.named === "accession" ? "Accession match" : "Title match"}</span>}
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13.5px] text-muted-foreground">
                <Link to={`/study/${r.gse}`} className="font-mono text-[13px] lp-accent underline-offset-4 hover:underline">
                  {r.gse}
                </Link>
                {facts.map((f, i) => (
                  <span key={`${f}-${i}`} className="before:mr-2 before:content-['·']">
                    {f}
                  </span>
                ))}
              </p>
              {(r.tags.length > 0 || r.complete || missing.length > 0) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <StudyTags hit={r} />
                  {r.tags.length === 1 && r.tags[0].group < 0 && <span className="text-[13px] text-muted-foreground tabular">in {plural(r.tags[0].samples, "sample")}</span>}
                  {r.complete && <span className="text-[13px] font-medium lp-accent">{groups!.length === 2 ? "Both groups in one study" : "Every group in one study"}</span>}
                  {missing.length > 0 && <span className="text-[13px] text-muted-foreground">No {missing.join(" or ")} cells</span>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {sorted.length === 0 && <p className="mt-4 text-[15px] text-muted-foreground">No study holds every group.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px] text-muted-foreground tabular">
        {sorted.length > shown && (
          <button type="button" className="lp-btn-quiet !h-9 !px-4 !text-[14px]" onClick={() => setShown(shown + PAGE)}>
            Show {Math.min(PAGE, sorted.length - shown)} more
          </button>
        )}
        <SaveCohort ids={sorted.map((r) => r.gse)} query={query} filters={filters} />
        <span>
          {fmtInt(Math.min(shown, sorted.length))} of {fmtInt(sorted.length)} shown
          {truncated ? `; the ${fmtInt(sorted.length)} with the most matching cells are listed` : ""}
        </span>
      </div>
    </section>
  );
}

export default StudyList;
