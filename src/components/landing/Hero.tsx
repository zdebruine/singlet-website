import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { SearchBox } from "@/components/SearchBox";
import { askCells } from "@/integrations/api/cells";
import type { CorpusStats } from "@/integrations/api/types";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { searchDestination } from "@/lib/search-routing";
import { LEAD_SEARCH, MORE_SEARCHES } from "@/lib/snapshot";
import { CellField } from "./art";

/** The value, a moment after the visitor stops typing. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/**
 * Under the search box: the answer to what is being typed, as it is typed. Read with the built-in vocabulary only,
 * so it costs nothing and comes back in a fraction of a second. With nothing typed it offers questions to try.
 */
function LiveAnswer({ typed }: { typed: string }) {
  const q = useSettled(typed.trim(), 220);
  const { data, isFetching, isError } = useQuery({
    queryKey: ["cells-live", q.toLowerCase()],
    queryFn: ({ signal }) => askCells({ q, ai: false }, signal),
    enabled: q.length >= 3,
    staleTime: 300_000,
    placeholderData: (previous) => previous,
    retry: false,
  });

  if (typed.trim().length < 3) {
    // At rest: the answer to the question shown in the box, as the atlas gave it when the page was built.
    return (
      <div className="text-[15px] text-muted-foreground tabular">
        <p>
          <span className="text-[17px] font-semibold text-foreground">{fmtInt(LEAD_SEARCH.cells)} cells</span> in {fmtInt(LEAD_SEARCH.studies)} studies. Press Enter to open them.
        </p>
        <p className="mt-3 flex flex-col items-center gap-x-2 gap-y-1.5 sm:flex-row sm:flex-wrap sm:justify-center">
          <span>Or ask for</span>
          {MORE_SEARCHES.map((example, i) => (
            <span key={example} className="inline-flex items-center gap-2">
              {i > 0 && <span aria-hidden="true" className="hidden sm:inline">·</span>}
              <Link to={searchDestination(example) ?? "/search"} className="lp-ask">
                {example}
              </Link>
            </span>
          ))}
        </p>
      </div>
    );
  }
  const understood = !!data && (data.question?.readings.length ?? 0) > 0;
  return (
    <p className="text-center text-[15px] text-muted-foreground tabular" aria-live="polite">
      {isError ? (
        "The search did not answer. Press Enter to try again."
      ) : !data ? (
        "Looking…"
      ) : understood && data.totals.cells > 0 ? (
        <span className={isFetching ? "opacity-60" : undefined}>
          <span className="text-[17px] font-semibold text-foreground">{fmtInt(data.totals.cells)} cells</span> in {fmtInt(data.totals.studies)} {data.totals.studies === 1 ? "study" : "studies"}. Press Enter to open them.
        </span>
      ) : (
        "No cells match that yet. Try a cell type, a tissue or a disease."
      )}
    </p>
  );
}

/**
 * The first screen is the product: one question, one box, and the answer while you type.
 */
export function Hero({ stats }: { stats?: CorpusStats }) {
  const [typed, setTyped] = useState("");
  return (
    <section aria-label="Search" className="relative overflow-hidden">
      {/* The cell field sits in the ground of the page, fading out towards the text. */}
      <CellField
        cols={72}
        rows={9}
        size={18}
        gap={8}
        seed={11}
        focus={[0.5, 1.6]}
        reach={0.66}
        density={0.72}
        lit={[[46, 6]]}
        live={0}
        className="pointer-events-none absolute left-1/2 bottom-0 w-[1870px] max-w-none -translate-x-1/2 [mask-image:linear-gradient(to_bottom,transparent,#000_85%)]"
      />
      <div className="container-site relative flex min-h-[600px] flex-col items-center pt-[clamp(72px,13vh,132px)] pb-20 text-center">
        <h1 className="lp-h1">What cells do you need?</h1>
        <p className="lp-lede mt-4 max-w-[640px] tabular">
          {`Search ${stats ? fmtCompact(stats.cells_in_files) : "millions of"} quality-checked single cells from ${stats ? fmtInt(stats.studies_with_files) : "public"} public studies in plain English, and download exactly the ones you ask for.`}
        </p>
        <div className="mt-9 w-full max-w-[720px]">
          <SearchBox variant="hero" placeholder={LEAD_SEARCH.q} emptyQuery={LEAD_SEARCH.q} onValueChange={setTyped} />
          <div className="mt-5 min-h-[136px] sm:min-h-[68px]">
            <LiveAnswer typed={typed} />
          </div>
        </div>
      </div>
    </section>
  );
}
