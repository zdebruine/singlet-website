import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowRight } from "lucide-react";
import { Composer } from "@/components/Composer";
import { askCells } from "@/integrations/api/cells";
import type { CorpusStats } from "@/integrations/api/types";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { exclusiveGroups } from "@/lib/contrast";
import { searchDestination } from "@/lib/search-routing";
import { HERO_ASKS } from "@/lib/snapshot";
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
 * Under the box. With nothing typed: things to ask, each one click away. While the visitor types: what the atlas holds
 * for the words so far, read with the built-in vocabulary only, so it costs nothing and is back before the next word.
 */
function WhileTyping({ typed }: { typed: string }) {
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
    return (
      <ul className="flex flex-col items-center gap-2 sm:flex-row sm:flex-wrap sm:justify-center" aria-label="Things to ask">
        {HERO_ASKS.map((ask) => (
          <li key={ask} className="max-w-full">
            <Link to={searchDestination(ask) ?? "/search"} className="lp-pill !h-auto min-h-8 max-w-full !whitespace-normal !rounded-[16px] py-1.5 text-left">
              {ask}
            </Link>
          </li>
        ))}
      </ul>
    );
  }
  const understood = !!data && (data.question?.readings.length ?? 0) > 0;
  const groups = data ? exclusiveGroups(data) : null;
  const strong = "font-semibold text-foreground";
  return (
    <p className="text-center text-[15.5px] text-muted-foreground tabular" aria-live="polite">
      {isError ? (
        "The search did not answer. Press Enter to try again."
      ) : !data ? (
        "Reading…"
      ) : groups ? (
        <span className={isFetching ? "opacity-60" : undefined}>
          That is a comparison: {groups.map((g, i) => (
            <span key={g.name}>
              {i > 0 && (i === groups.length - 1 ? " and " : ", ")}
              <span className={strong}>{g.name}</span>
              {g.cells != null && ` (${fmtInt(g.cells)} cells)`}
            </span>
          ))}
          . Press Enter to set it up.
        </span>
      ) : understood && data.totals.cells > 0 ? (
        <span className={isFetching ? "opacity-60" : undefined}>
          <span className={strong}>{fmtInt(data.totals.cells)} cells</span> match so far, from {fmtInt(data.totals.studies)} {data.totals.studies === 1 ? "study" : "studies"}. Keep describing them, or press Enter.
        </span>
      ) : understood ? (
        "Nothing matches all of that together yet. Press Enter to see which part to change."
      ) : (
        "Keep going: name a cell type, a tissue, a disease or the donors."
      )}
    </p>
  );
}

/**
 * The first screen: the promise in large type, the tile field of the logo beside it, and one action that scrolls to
 * the connector (the way in we lead with). Search and the packages follow further down (docs/LANDING.md).
 */
export function Hero({ stats }: { stats?: CorpusStats }) {
  return (
    <section aria-label="singlet.bio" className="relative overflow-hidden">
      <div className="container-site relative grid min-h-[calc(88vh-3.5rem)] items-center gap-8 py-12 supports-[height:100svh]:min-h-[calc(88svh-3.5rem)] lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] lg:gap-10">
        <div className="relative z-10">
          <h1 className="lp-hero-h1 max-w-[840px]">Every public single-cell study, reprocessed one way and ready for your AI.</h1>
          <p className="lp-lede mt-6 max-w-[600px] tabular">
            {stats
              ? `${fmtCompact(stats.cells_in_files)} cells from ${fmtInt(stats.studies_with_files)} GEO studies, rebuilt from the raw reads and labelled by cell type, sex and ancestry. Free and open (CC0).`
              : "Public GEO studies, rebuilt from the raw reads and labelled by cell type, sex and ancestry. Free and open (CC0)."}
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <a href="#connect" className="lp-btn-primary">
              Connect your AI <ArrowDown size={17} aria-hidden="true" />
            </a>
            <Link to="/search" className="lp-btn-quiet">
              Search the atlas <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </div>
        <div className="pointer-events-none relative mx-auto w-full max-w-[420px] lg:max-w-[520px]" aria-hidden="true">
          <CellField
            cols={11}
            rows={11}
            size={30}
            gap={9}
            seed={23}
            focus={[0.55, 0.45]}
            reach={1.1}
            density={0.8}
            lit={[
              [6, 4],
              [3, 6],
              [8, 7],
            ]}
            live={0.1}
            className="aspect-square w-full"
          />
        </div>
      </div>
    </section>
  );
}

/** A box to describe cells in, with what the atlas holds for the words typed so far. Opens the search page. */
export function AskBox() {
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  return (
    <div className="w-full">
      <Composer
        id="home-ask"
        label="Describe the cells you need"
        placeholder="Describe the cells you need: the cell type, the tissue, the disease, who they come from…"
        onSubmit={(text) => navigate(searchDestination(text) ?? "/search")}
        onValueChange={setTyped}
      />
      <div className="mt-5 min-h-[124px] sm:min-h-[76px]">
        <WhileTyping typed={typed} />
      </div>
    </div>
  );
}
