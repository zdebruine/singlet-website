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
import { GetStarted, LiveNumber } from "@/components/site/kit";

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
 * The first screen. On a laptop or desktop it fills the window exactly, so the next section starts at the fold: the
 * promise, one line on how to use it, two actions and the live counts on the left; Get started (every assistant app,
 * Python and R) on the right, over the logo's tile field. Type sizes follow the window's height as well as its width.
 */
export function Hero({ stats }: { stats?: CorpusStats }) {
  const counts: [string, string][] = stats
    ? [
        [fmtCompact(stats.cells_in_files), "cells"],
        [fmtInt(stats.samples_in_files), "samples"],
        [fmtInt(stats.studies_with_files), "studies"],
      ]
    : [];
  return (
    <section id="get-started" aria-label="singlet.bio" className="site-hero relative overflow-hidden">
      <div className="container-site relative grid items-center gap-10 py-12 lg:h-full lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-14 lg:py-0">
        <div className="relative z-10 max-w-[640px] xl:max-w-[680px]">
          <span className="site-eyebrow">Open single-cell atlas · CC0</span>
          <h1 className="site-h1 site-hero-h1 mt-4">Every public <span className="whitespace-nowrap">single-cell</span> study, reprocessed one way and ready for your AI.</h1>
          <p className="lp-lede site-hero-lede mt-4 max-w-[540px]">Ask for cells in Claude, ChatGPT, Copilot or Gemini, or load any GEO study in one line of Python or R.</p>
          <div className="site-hero-gap flex flex-wrap gap-3">
            <Link to="/search" className="lp-btn-primary">
              Search the atlas <ArrowRight size={17} aria-hidden="true" />
            </Link>
            <a href="#why" className="lp-btn-quiet">
              Why singlet <ArrowDown size={17} aria-hidden="true" />
            </a>
          </div>
          {counts.length > 0 && (
            <dl className="site-hero-gap flex flex-wrap gap-x-10 gap-y-3 border-t pt-5 site-hair">
              {counts.map(([v, k]) => (
                <div key={k}>
                  <dt className="sr-only">{k}</dt>
                  <dd className="m-0">
                    <LiveNumber value={v} className="text-[24px] font-semibold tracking-[-0.02em]" />
                    <span className="block text-[13.5px] text-muted-foreground">{k}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        {/* A fixed-height column with the card at its top, so switching tabs grows the card downward instead of moving it. */}
        <div className="relative lg:flex lg:h-[min(520px,calc(100svh-7rem))] lg:items-start">
          <CellField
            cols={14}
            rows={12}
            size={26}
            gap={8}
            seed={23}
            focus={[0.6, 0.45]}
            reach={1.05}
            density={0.78}
            lit={[
              [11, 1],
              [1, 9],
              [12, 10],
            ]}
            live={0.08}
            className="pointer-events-none absolute -inset-x-10 -inset-y-12 hidden h-[calc(100%+6rem)] w-[calc(100%+5rem)] [mask-image:radial-gradient(closest-side,#000_72%,transparent)] lg:block"
          />
          <div className="site-card relative w-full p-5 sm:p-6">
            <h2 className="text-[17px] font-semibold">Get started</h2>
            <GetStarted className="mt-3" />
          </div>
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
