import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Tags, Workflow, Zap } from "lucide-react";
import { useCorpusStats } from "@/components/site/kit";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { searchDestination } from "@/lib/search-routing";
import { DEMO_QUESTION, LABEL_AGREEMENT } from "@/lib/site-facts";
import { HERO_ASKS } from "@/lib/snapshot";

/** A few questions that differ in kind: a disease in a tissue, a comparison, a tumor, an age. */
export const EXAMPLE_ASKS = [...new Set([DEMO_QUESTION, ...HERO_ASKS])].slice(0, 4);

/** The three points under the composer, each a door to the page that makes it in full. */
export function searchPoints(stats: ReturnType<typeof useCorpusStats>): { title: string; line: string; to: string; icon: typeof Zap }[] {
  return [
    {
      title: "Fast search",
      // measured on singlet.bio/search: round trips of 0.17 to 0.5 s on 2026-12-11 (warm), and each answer shows its own time
      line: stats ? `Search ${fmtCompact(stats.cells_in_files)} cells. Answers in under half a second.` : "Answers in under half a second.",
      to: "/docs/search",
      icon: Zap,
    },
    {
      title: "Uniform reprocessing",
      line: stats ? `${fmtInt(stats.studies_with_files)} GEO studies in ${fmtInt(stats.species_count)} species, all from raw reads with one pipeline.` : "Every study reprocessed from raw reads with one pipeline.",
      to: "/docs/processing",
      icon: Workflow,
    },
    {
      title: "AI-ready labels",
      line: `Cell type, ancestry and sex for each cell. Sex is called for ${LABEL_AGREEMENT.sexCalled} of cells; GEO states it for ${LABEL_AGREEMENT.sexInGeo}.`,
      to: "/docs/labels",
      icon: Tags,
    },
  ];
}

/**
 * /search before anything is asked: one question, the way an assistant opens. A large composer, a few questions to
 * start from, and three short points that each lead to their own page.
 */
export function SearchHome({ composer, below, as: Heading = "h1", id }: { composer: ReactNode; below?: ReactNode; as?: "h1" | "h2"; id?: string }) {
  const stats = useCorpusStats();
  return (
    <>
      <section id={id} className="sc-home container-site scroll-mt-14" aria-labelledby="search-title">
        <div className="mx-auto w-full max-w-[760px]">
          <Heading id="search-title" className="sc-home-title text-center">
            What cells do you need?
          </Heading>
          <div className="mt-7">{composer}</div>
          <ul className="mt-4 flex flex-wrap justify-center gap-2" aria-label="Examples">
            {EXAMPLE_ASKS.map((q) => (
              <li key={q} className="max-w-full">
                <Link to={searchDestination(q) ?? "/search"} state={{ said: q }} className="sc-chip">
                  {q}
                </Link>
              </li>
            ))}
          </ul>
          <ul className="mt-12 grid gap-3 sm:grid-cols-3" aria-label="About the search">
            {searchPoints(stats).map((p) => (
              <li key={p.to} className="sc-card">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold">
                  <p.icon size={16} strokeWidth={2.2} className="lp-accent shrink-0" aria-hidden="true" />
                  {p.title}
                </h2>
                <p className="mt-1.5 flex-1 text-[13.5px] leading-snug text-muted-foreground tabular">{p.line}</p>
                <Link to={p.to} className="sc-card-link" aria-label={`Learn more: ${p.title}`}>
                  Learn more <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
      {below}
    </>
  );
}

export default SearchHome;
