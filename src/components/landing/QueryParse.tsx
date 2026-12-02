import { Link } from "react-router-dom";
import { ArrowDown, ArrowRight } from "lucide-react";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { searchDestination } from "@/lib/search-routing";
import { LEAD_SEARCH } from "@/lib/snapshot";
import { cn } from "@/lib/utils";

/** Filter values are stored in lower case; show them as a label. */
const label = (v: string) => (v === v.toLowerCase() ? v.charAt(0).toUpperCase() + v.slice(1) : v);

/** A real question as the vocabulary reads it (organism, tissue and cell type come from explicit words). */
export const PARSE_EXAMPLE = {
  q: LEAD_SEARCH.q,
  parts: LEAD_SEARCH.parts.map((p) => ({ ...p, value: label(p.value) })),
};

/** The question with the words that became filters marked. */
function MarkedQuestion() {
  const marks = PARSE_EXAMPLE.parts.map((p) => p.word).sort((a, b) => b.length - a.length);
  const pieces = PARSE_EXAMPLE.q.split(new RegExp(`(${marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`));
  return (
    <>
      {pieces.map((piece, i) =>
        marks.includes(piece) ? (
          <span key={i} className="font-semibold lp-accent underline decoration-[var(--tile-3)] decoration-2 underline-offset-[5px]">
            {piece}
          </span>
        ) : (
          <span key={i}>{piece}</span>
        )
      )}
    </>
  );
}

/** How a question becomes filters, for the home page, the About page and the AI Search page. */
export function QueryParse({ large = false, results = false }: { large?: boolean; results?: boolean }) {
  const { totals, top } = LEAD_SEARCH;
  return (
    <div>
      <p className="mb-4 text-[12.5px] font-medium text-muted-foreground uppercase tracking-wider">How a question becomes filters</p>
      <div className={cn("rounded-[8px] border border-[var(--fig-line)] bg-background px-4", large ? "py-3.5 text-[17px]" : "py-2.5 text-[14px]")}>
        <MarkedQuestion />
      </div>
      <div className="my-3 flex justify-center text-muted-foreground" aria-hidden="true">
        <ArrowDown size={16} />
      </div>
      <ul className={cn("grid gap-2", large ? "grid-cols-2 lg:grid-cols-3" : "grid-cols-2")}>
        {PARSE_EXAMPLE.parts.map((p) => (
          <li key={p.field} className="rounded-[6px] border border-[var(--fig-line)] bg-[var(--fig)] px-3 py-2">
            <span className="block font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{p.field}</span>
            <span className={cn("font-medium", large ? "text-[15px]" : "text-[14px]")}>{p.value}</span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
        <span className="rounded-[5px] bg-[var(--art-fill)] px-2 py-1 text-foreground">vocabulary</span>
        <ArrowRight size={13} aria-hidden="true" />
        <span className="rounded-[5px] border border-dashed border-[var(--border-strong)] px-2 py-1">AI, only for words it cannot place</span>
      </div>

      {results && top.length > 0 && (
        <div className="mt-6 border-t border-[var(--fig-line)] pt-5">
          <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-[14px] font-semibold tabular">
              {fmtInt(totals.studies)} studies, {fmtCompact(totals.cells)} cells
            </span>
            <Link to={searchDestination(PARSE_EXAMPLE.q) ?? "/browse"} className="lp-link text-[13.5px]">
              See them all <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </p>
          <ol className="mt-3 divide-y divide-[var(--fig-line)]">
            {top.map((s) => (
              <li key={s.id}>
                <Link to={`/study/${s.id}`} className="group grid grid-cols-[auto_1fr_auto] items-baseline gap-x-3 py-2.5">
                  <span className="font-mono text-[12.5px] text-muted-foreground">{s.id}</span>
                  <span className="min-w-0 truncate text-[14px] font-medium group-hover:underline underline-offset-4">{s.title}</span>
                  <span className="font-mono text-[12.5px] text-muted-foreground tabular">{fmtCompact(s.n_cells)} cells</span>
                </Link>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
