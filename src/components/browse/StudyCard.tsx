import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Copy, Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { AddToLibraryMenu } from "@/components/library/AddToLibraryMenu";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { isManifestFile, studyFileUrl } from "@/integrations/api/client";
import type { StudyRow } from "@/integrations/api/types";

interface Props {
  row: StudyRow;
  selected: boolean;
  onToggle: (row: StudyRow) => void;
  /** Violet label when the explanation belongs to an interpreted query. */
  ai: boolean;
  why?: string;
  /** True when `why` was written by the model (signed-in explanations), not derived from the filters. */
  aiWhy?: boolean;
}

/** What a study is, in one line: organism, tissues, assay, how much of it there is, and when. */
export function metaLine(r: StudyRow): string[] {
  const parts: string[] = [];
  const named = (values: string[]) => values.filter((v) => !/^(other|unknown)\b/i.test(v));
  const tissues = named(r.tissue_groups);
  const assays = named(r.assay_families);
  if (r.organism_label) parts.push(r.organism_label);
  if (tissues.length) parts.push(tissues.slice(0, 2).join(", ") + (tissues.length > 2 ? " +" + (tissues.length - 2) : ""));
  if (assays.length) parts.push(assays.slice(0, 2).join(", "));
  const n = r.has_bundle && r.usable_samples != null ? r.usable_samples : (r.bundle_n_samples ?? r.n_done);
  parts.push(`${fmtInt(n)} ${n === 1 ? "sample" : "samples"}`);
  parts.push(`${fmtCompact(r.file_cells ?? r.n_cells)} cells`);
  if (r.year) parts.push(String(r.year));
  return parts;
}

function CopyLoadLine({ gseId }: { gseId: string }) {
  const [copied, setCopied] = useState(false);
  const code = `singlet.load("${gseId}")`;
  const copy = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };
  return (
    <button type="button" onClick={copy} className="lp-tool" aria-label={`Copy ${code}`} title={`Copy ${code}`}>
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      <span aria-live="polite">{copied ? "Copied" : "Load line"}</span>
    </button>
  );
}

/**
 * One study in the list: its title, one line of what it is, the start of its abstract and the comparisons it holds. A row
 * is set apart by a hairline, not a box. What can be done with it (copy the line that loads it, save it, download it)
 * sits at the right and shows on hover or focus on a wide screen.
 */
export function StudyCard({ row, selected, onToggle, ai, why, aiWhy }: Props) {
  const conditions = row.conditions.slice(0, 3);
  const explanation = why ?? row.why;
  const orderedFacets = [...row.match.facets].sort((a, b) => {
    const order = ["organism", "tissue_group", "disease_group", "assay_family", "cell_type"];
    return order.indexOf(a.key) - order.indexOf(b.key);
  });
  const evidenceClass = (status: "hit" | "partial" | "miss") =>
    cn("inline-flex h-6 items-center rounded-full px-2.5 text-[12.5px]", status === "miss" ? "text-muted-foreground line-through" : "bg-[var(--bar-track)]", status === "hit" ? "text-foreground" : "text-muted-foreground");

  return (
    <article className={cn("group relative border-b py-5 lp-hair transition-colors", selected && "bg-[var(--band)]")} aria-labelledby={`${row.gse_id}-title`}>
      <div className="flex items-start gap-3.5">
        <input type="checkbox" checked={selected} onChange={() => onToggle(row)} aria-label={`Select ${row.gse_id}`} className="mt-[5px] h-4 w-4 shrink-0 rounded-[3px] accent-[var(--primary)]" />
        <div className="min-w-0 flex-1">
          <h3 id={`${row.gse_id}-title`} className="text-[17px] font-semibold leading-snug text-foreground lg:pr-56">
            <Link to={`/study/${row.gse_id}`} className="py-px underline-offset-4 hover:underline">
              {row.title ?? "Untitled study"}
            </Link>
          </h3>
          <p className="mt-1 text-[14px] text-muted-foreground tabular">
            <Link to={`/study/${row.gse_id}`} className="inline-flex min-h-6 items-center font-mono text-[13px] text-[var(--accent-text)] hover:underline">
              {row.gse_id}
            </Link>
            {metaLine(row).map((p, i) => (
              <span key={i}>
                <span className="mx-1.5" aria-hidden="true">
                  ·
                </span>
                {p}
              </span>
            ))}
          </p>

          {(row.match.facets.length > 0 || row.match.keywords.length > 0) && (
            <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="How it matches">
              {orderedFacets.map((facet) => (
                <li key={`${facet.key}-${facet.label}`} title={facet.detail} className={evidenceClass(facet.status)}>
                  {facet.key === "cell_type" ? `${facet.label} · ${facet.detail}` : facet.status === "hit" ? `${facet.detail} ✓` : facet.status === "partial" ? `${facet.label} · ${facet.detail}` : facet.label}
                </li>
              ))}
              {row.match.keywords.map((keyword) => (
                <li key={keyword.term} title={keyword.detail} className={evidenceClass(keyword.status)}>
                  {keyword.status === "hit" ? `${keyword.term} ✓` : keyword.status === "partial" ? keyword.detail : keyword.term}
                </li>
              ))}
            </ul>
          )}

          {row.abstract && <p className="mt-2 max-w-[860px] text-[14.5px] leading-relaxed text-foreground/80 line-clamp-2">{row.abstract}</p>}

          {conditions.length > 0 && (
            <ul className="mt-2 flex max-w-[860px] flex-wrap gap-x-4 gap-y-1 text-[13.5px] text-muted-foreground" aria-label="Conditions compared">
              {conditions.map((c) => (
                <li key={c.key} className="min-w-0 max-w-full truncate" title={c.values.map((v, i) => `${v} (${c.counts[i]})`).join(" · ")}>
                  <span className="text-foreground/85">{c.key}</span> {c.values.slice(0, 3).join(" vs ")}
                  {c.values.length > 3 ? ` +${c.values.length - 3}` : ""}
                </li>
              ))}
              {row.n_conditions > conditions.length && <li>+{row.n_conditions - conditions.length} more</li>}
            </ul>
          )}

          {explanation && (
            <p className="mt-2.5 max-w-[860px] text-[14px] leading-snug">
              {aiWhy && (
                <span className="ai-badge mr-1.5 align-[1px]" title="Written by the model from this study's metadata">
                  AI
                </span>
              )}
              <span className={cn("font-medium", ai || aiWhy ? "text-ai" : "text-muted-foreground")}>{ai || aiWhy ? "Why it matches:" : "Matches:"}</span> <span className="text-foreground/85">{explanation}</span>
            </p>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 transition-opacity lg:absolute lg:right-0 lg:top-[14px] lg:mt-0 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
            <CopyLoadLine gseId={row.gse_id} />
            <AddToLibraryMenu gseIds={[row.gse_id]} quiet />
            {row.has_bundle ? (
              <a href={studyFileUrl(row.gse_id, row.s1)} className="lp-tool" download title={isManifestFile(row.s1) ? "Download the list of this study's per-sample files" : "Download this study"} aria-label={`Download ${row.gse_id}`}>
                <Download size={15} aria-hidden="true" />
              </a>
            ) : (
              <span className="text-[13.5px] text-muted-foreground">Files pending</span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

export function StudyCardSkeleton() {
  return (
    <div className="animate-pulse border-b py-5 lp-hair" aria-hidden="true">
      <div className="flex gap-3.5">
        <div className="mt-1 h-4 w-4 rounded-[3px] bg-[var(--bar-track)]" />
        <div className="flex-1 space-y-3">
          <div className="h-4 w-3/5 rounded bg-[var(--bar-track)]" />
          <div className="h-3 w-2/5 rounded bg-[var(--bar-track)]" />
          <div className="h-3 w-4/5 rounded bg-[var(--bar-track)]" />
        </div>
      </div>
    </div>
  );
}

export default StudyCard;
