import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { SitePage, Row } from "@/components/site/layout";
import { LiveDot, LiveNumber, useCorpusStats } from "@/components/site/kit";
import { usePageMeta } from "@/hooks/usePageMeta";
import { askCells } from "@/integrations/api/cells";
import { API_BASE } from "@/integrations/api/client";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";

// How search works: the page the home page's "Search every cell in under a second" links to. Every number on it is
// live: the searches below run in the visitor's browser and show the time they took there.

const TRIES = [
  "T cells in lung from people with idiopathic pulmonary fibrosis",
  "classical monocytes in blood from COVID-19",
  "microglia in Alzheimer disease brain",
  "female hepatocytes",
];

function Try({ q }: { q: string }) {
  const { data, isError } = useQuery({
    queryKey: ["fast-search-try", q],
    queryFn: async ({ signal }) => {
      const t0 = performance.now();
      const answer = await askCells({ q, ai: false }, signal);
      return { answer, ms: performance.now() - t0 };
    },
    staleTime: 60_000,
    retry: false,
  });
  return (
    <tr className="border-t site-hair">
      <td className="py-3 pr-4">
        <Link to={`/search?q=${encodeURIComponent(q)}`} className="hover:underline">
          {q}
        </Link>
      </td>
      <td className="py-3 pr-4 text-right tabular">{isError ? "–" : data ? fmtInt(data.answer.totals.cells) : "…"}</td>
      <td className="py-3 pr-4 text-right tabular">{isError ? "–" : data ? fmtInt(data.answer.totals.studies) : "…"}</td>
      <td className="py-3 text-right font-semibold tabular">{isError ? "–" : data ? `${(data.ms / 1000).toFixed(2)} s` : "…"}</td>
    </tr>
  );
}

/** The fields a search can use, from the API itself. */
function useFields(): string[] {
  const { data } = useQuery({
    queryKey: ["cell-fields"],
    queryFn: async ({ signal }) => {
      const r = await fetch(`${API_BASE}/api/cells/fields`, { signal, headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as { fields: { name: string }[] };
      return j.fields.map((f) => f.name);
    },
    staleTime: 3_600_000,
  });
  return data ?? [];
}

const FastSearch = () => {
  usePageMeta({
    title: "How search works",
    description: "Search every cell in singlet.bio by cell type, tissue, disease, donor and assay, in plain English, in under a second. Live timings, the fields you can search by, and three ways in.",
    path: "/fast-search",
  });
  const stats = useCorpusStats();
  const fields = useFields();
  return (
    <SitePage
      eyebrow="How search works"
      title="Search every cell in under a second."
      lede={
        <>
          One question searches all {stats ? <LiveNumber value={fmtCompact(stats.cells_in_files)} /> : "the"} cells in the atlas at once, not one study at a time.
        </>
      }
    >
      <Row id="try" title="Try it" first>
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <LiveDot /> These searches just ran in your browser. Times include the network.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[15px]">
            <thead className="text-[12px] uppercase tracking-[0.08em] text-muted-foreground">
              <tr>
                <th scope="col" className="pb-2 font-medium">Question</th>
                <th scope="col" className="pb-2 pr-4 text-right font-medium">Cells</th>
                <th scope="col" className="pb-2 pr-4 text-right font-medium">Studies</th>
                <th scope="col" className="pb-2 text-right font-medium">Time</th>
              </tr>
            </thead>
            <tbody>
              {TRIES.map((q) => (
                <Try key={q} q={q} />
              ))}
            </tbody>
          </table>
        </div>
      </Row>
      <Row id="why-fast" title="Why it is fast">
        <p className="text-[16px] leading-relaxed">
          The labels of every cell sit in one compact index, served close to you. Once it is warm, a filter over the whole atlas is matched in under a millisecond, so most of
          the time you wait is the network. The counts, the studies and the download all come from that same answer.
        </p>
      </Row>
      <Row id="ask" title="Ask in plain English">
        <p className="text-[16px] leading-relaxed">
          Words are read into ontology terms: Cell Ontology for cell types and MONDO for diseases. Asking for T cells also finds the more specific types under them, such as
          effector memory CD8+ T cells. Two kinds of donor in one question, such as healthy versus fibrotic lung, become groups to compare side by side.
        </p>
      </Row>
      <Row id="fields" title="What you can search by">
        <p className="text-[16px] leading-relaxed">{fields.length ? `${fields.length} fields, on every cell:` : "Every field on every cell:"}</p>
        {fields.length > 0 && (
          <ul className="mt-4 flex flex-wrap gap-2" aria-label="Searchable fields">
            {fields.map((f) => (
              <li key={f} className="rounded-full bg-secondary px-3 py-1 font-mono text-[12.5px]">
                {f}
              </li>
            ))}
          </ul>
        )}
      </Row>
      <Row id="ways" title="Three ways in">
        <ul className="space-y-4 text-[16px] leading-relaxed">
          <li>
            <span className="font-semibold">On the site.</span> Describe the cells on{" "}
            <Link to="/search" className="lp-link">
              Search
            </Link>
            , compare groups and download them as one file.
          </li>
          <li>
            <span className="font-semibold">In your assistant.</span> The connector's search_cells, get_cells_page and export_cells tools run the same search.{" "}
            <Link to="/#get-started" className="lp-link">
              Get started
            </Link>
          </li>
          <li>
            <span className="font-semibold">In Python.</span> singlet.atlas.gather turns a page of search results into an AnnData of counts.{" "}
            <Link to="/docs" className="lp-link">
              Docs <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </li>
        </ul>
      </Row>
    </SitePage>
  );
};

export default FastSearch;
