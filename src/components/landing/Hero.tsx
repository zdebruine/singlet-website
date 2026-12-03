import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { Composer } from "@/components/Composer";
import { useAuth } from "@/components/auth/AuthProvider";
import { askCells } from "@/integrations/api/cells";
import type { CorpusStats } from "@/integrations/api/types";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { exclusiveGroups } from "@/lib/contrast";
import { firstName, greetingFor, GREETINGS, NAME_KEY, SEEN_KEY } from "@/lib/greetings";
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
 * The first screen is the product, and fills the window: a greeting, a box to describe cells in, and what the atlas
 * holds for the words typed so far.
 */
export function Hero({ stats }: { stats?: CorpusStats }) {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [typed, setTyped] = useState("");
  // The page is built with the first greeting. A returning visitor gets another, picked once when the page opens;
  // public/route-guard.js keeps the block out of sight until then, so no greeting is seen changing.
  const [greeting, setGreeting] = useState(GREETINGS[0]);
  const pick = useRef(0);
  useEffect(() => {
    let name: string | null = null;
    try {
      name = window.localStorage.getItem(NAME_KEY);
      if (window.localStorage.getItem(SEEN_KEY)) pick.current = Math.floor(Math.random() * GREETINGS.length);
      window.localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* no storage: the first greeting */
    }
    setGreeting(greetingFor(pick.current, name));
    document.documentElement.removeAttribute("data-greet");
  }, []);
  useEffect(() => {
    if (loading) return;
    const first = firstName(user?.displayName);
    try {
      if (first) window.localStorage.setItem(NAME_KEY, first);
      else window.localStorage.removeItem(NAME_KEY);
    } catch {
      /* no storage */
    }
    setGreeting(greetingFor(pick.current, first));
  }, [user, loading]);

  return (
    <section aria-label="Ask for cells" className="relative overflow-hidden">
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
        lit={[]}
        live={0}
        className="pointer-events-none absolute left-1/2 bottom-0 w-[1870px] max-w-none -translate-x-1/2 [mask-image:linear-gradient(to_bottom,transparent,#000_85%)]"
      />
      <div className="container-site relative flex min-h-[calc(100vh-3.5rem)] flex-col items-center justify-center pb-[max(88px,11vh)] pt-10 text-center supports-[height:100svh]:min-h-[calc(100svh-3.5rem)]">
        <div className="lp-greet flex w-full flex-col items-center">
          <h1 className="lp-h1 max-w-[900px]">{greeting}</h1>
          <p className="lp-lede mt-4 max-w-[660px] tabular">
            {`Describe them in your own words. singlet.bio finds them among ${stats ? fmtCompact(stats.cells_in_files) : "millions of"} quality-checked cells from ${stats ? fmtInt(stats.studies_with_files) : "public"} public studies and hands you exactly those.`}
          </p>
          <div className="mt-8 w-full max-w-[760px]">
            <Composer
              id="hero-ask"
              label="Describe the cells you need"
              placeholder="Describe the cells you need: the cell type, the tissue, the disease, who they come from…"
              onSubmit={(text) => navigate(searchDestination(text) ?? "/search")}
              onValueChange={setTyped}
              below={<span className="hidden sm:inline">Say as much as you like. The more you describe, the closer the match.</span>}
            />
            <div className="mt-5 min-h-[124px] sm:min-h-[76px]">
              <WhileTyping typed={typed} />
            </div>
          </div>
        </div>
        <a href="#speed" className="absolute bottom-4 left-1/2 inline-flex min-h-10 -translate-x-1/2 flex-col items-center justify-end gap-0.5 whitespace-nowrap text-[13.5px] text-muted-foreground hover:text-foreground">
          In research preview and free to use
          <ChevronDown size={18} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
