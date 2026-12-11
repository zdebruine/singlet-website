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
import { AppTabs, LiveNumber, WorksWith } from "@/components/site/kit";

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
 * The first screen, laid out as in the approved mockup (singlet-agents docs/website-beta-proposal/mockups/01-home):
 * the promise, one line on how to use it, two actions, and the live counts on the left; the connector setup on the
 * right, over the logo's tile field. "Connect your AI" scrolls to the steps below.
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
    <section aria-label="singlet.bio" className="relative overflow-hidden">
      <div className="container-site relative grid items-center gap-12 pb-16 pt-14 md:pt-20 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-16 lg:pb-24">
        <div className="relative z-10 max-w-[620px]">
          <span className="site-eyebrow">Open single-cell atlas · CC0</span>
          <h1 className="site-h1 mt-5">Every public <span className="whitespace-nowrap">single-cell</span> study, reprocessed one way and ready for your AI.</h1>
          <p className="lp-lede mt-5 max-w-[560px]">Ask for cells in Claude, ChatGPT, Codex or Cursor, or load any GEO study in one line of Python or R.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#connect" className="lp-btn-primary">
              Connect your AI <ArrowDown size={17} aria-hidden="true" />
            </a>
            <Link to="/search" className="lp-btn-quiet">
              Search the atlas <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
          {counts.length > 0 && (
            <dl className="mt-10 flex flex-wrap gap-x-10 gap-y-4 border-t pt-6 site-hair">
              {counts.map(([v, k]) => (
                <div key={k}>
                  <dt className="sr-only">{k}</dt>
                  <dd className="m-0">
                    <LiveNumber value={v} className="text-[26px] font-semibold tracking-[-0.02em]" />
                    <span className="block text-[14px] text-muted-foreground">{k}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {counts.length > 0 && <p className="mt-3 text-[12.5px] text-muted-foreground">Counts update every hour as new studies are reprocessed.</p>}
        </div>
        <div className="relative">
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
          <div className="site-card relative p-6 sm:p-7">
            <h2 className="text-[17px] font-semibold">Start in your assistant</h2>
            <AppTabs className="mt-4" />
            <p className="mt-5 border-t pt-4 text-[14px] site-hair">
              <Link to="/start" className="lp-link">
                Every app, step by step <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </p>
          </div>
        </div>
      </div>
      <div className="container-site pb-6">
        <div className="flex flex-col items-center gap-3 border-t pt-6 site-hair sm:flex-row sm:justify-center sm:gap-6">
          <span className="text-[12px] font-medium uppercase tracking-[0.1em] text-muted-foreground">Works with</span>
          <WorksWith className="justify-center" />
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
