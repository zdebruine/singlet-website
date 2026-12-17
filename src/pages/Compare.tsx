import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Comparison } from "@/components/search/Comparison";
import { usePageMeta } from "@/hooks/usePageMeta";
import { askCells, type Clause } from "@/integrations/api/cells";
import { withClause } from "@/lib/contrast";
import { useGroups } from "@/lib/groups";

/**
 * /compare: the groups a visitor has kept (lib/groups.ts, in this browser), as one comparison. The panel names and removes groups,
 * says what else differs between them, builds the contrast (controls, donor pairing, curated contrasts: ContrastDesign) and downloads
 * the same number of cells from each. Groups arrive from /contrasts or from a control or contrast the panel offers.
 */
export default function Compare() {
  usePageMeta({
    title: "Compare groups of cells",
    description: "Groups of cells kept in this browser, compared: where they meet by study, the controls each has, and what else differs between them.",
    path: "/compare",
    noindex: true,
  });
  const { groups, add, remove, rename, update, replaceAll, clear } = useGroups();
  const answers = useQueries({
    queries: groups.map((g) => ({
      queryKey: ["cells", null, JSON.stringify(g.where)],
      queryFn: ({ signal }: { signal: AbortSignal }) => askCells({ where: g.where, limit: 200 }, signal),
      staleTime: 300_000,
      retry: false,
    })),
  });
  // keep each group's count current, as the search page did
  const counted = answers.map((r) => r.data?.totals.cells ?? "").join(",");
  useEffect(() => {
    groups.forEach((g, i) => {
      const n = answers[i]?.data?.totals.cells;
      if (n !== undefined && n !== g.cells) update(g.id, { cells: n });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counted]);
  const failed = groups.filter((_, i) => answers[i]?.isError);
  const setGroups = (drafts: { name: string; where: unknown }[]) => {
    clear();
    add(drafts);
  };
  const matchAll = (clause: Clause) => replaceAll(groups.map((g) => ({ ...g, where: withClause(g.where, clause) })));

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="flex-1 container-site py-12 md:py-16">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tightest text-foreground">Compare groups of cells</h1>
          <p className="mt-3 text-[15px] text-muted-foreground">
            The groups kept in this browser. See where they meet by study, the controls the first group has, and what else differs between them, then download the same number of cells from each.
          </p>
          {groups.length === 0 ? (
            <div className="mt-8 surface p-5 text-[15px]">
              <p>No groups yet.</p>
              <p className="mt-2 text-muted-foreground">
                Start from a comparison several studies make on{" "}
                <Link to="/contrasts" className="text-primary underline underline-offset-2">
                  Contrasts that recur across studies
                </Link>
                .
              </p>
            </div>
          ) : (
            <div className="mt-8">
              {failed.length > 0 && (
                <p role="alert" className="mb-3 text-[14px] text-muted-foreground">
                  {failed.map((g) => g.name).join(", ")} could not be counted right now.{" "}
                  <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => answers.forEach((r) => r.isError && r.refetch())}>
                    Try again
                  </button>
                </p>
              )}
              <Comparison groups={groups} answers={answers.map((r) => r.data)} onRename={rename} onRemove={remove} onMatch={matchAll} onClear={clear} onAdd={(d) => add([d])} onSet={setGroups} />
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
