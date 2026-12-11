import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { DocsTopicPage, TopicSection } from "@/components/site/docs-shell";
import { LiveDot, useCorpusStats } from "@/components/site/kit";
import { usePageMeta } from "@/hooks/usePageMeta";
import { askCells } from "@/integrations/api/cells";
import { useCellFields } from "@/lib/cell-fields";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";

// How search works: where the home page's "Search every cell in under a second" leads. The searches below run in the
// visitor's browser and show the time they took there (warm round trips measured 0.17 to 0.5 s on 2026-12-11).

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
  const show = (v: string) => (isError ? "–" : data ? v : "…");
  return (
    <tr>
      <td>
        <Link to={`/search?q=${encodeURIComponent(q)}`}>{q}</Link>
      </td>
      <td className="text-right tabular">{show(data ? fmtInt(data.answer.totals.cells) : "")}</td>
      <td className="text-right tabular">{show(data ? fmtInt(data.answer.totals.studies) : "")}</td>
      <td className="text-right font-semibold tabular whitespace-nowrap">{show(data ? `${(data.ms / 1000).toFixed(2)} s` : "")}</td>
    </tr>
  );
}

const DocsSearch = () => {
  usePageMeta({
    title: "How search works",
    description: "Search every cell in singlet.bio by cell type, tissue, disease, donor and assay, in plain English, in under half a second. Live timings and the fields you can search by.",
    path: "/docs/search",
  });
  const stats = useCorpusStats();
  const fields = useCellFields();
  return (
    <DocsTopicPage
      crumb="Search"
      title="How search works"
      lede={<>One question searches all {stats ? fmtCompact(stats.cells_in_files) : "the"} cells in the atlas at once. Answers come back in under half a second.</>}
    >
      <TopicSection id="try" title="Try it">
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <LiveDot /> These searches just ran in your browser. Times include the network.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Question</th>
              <th scope="col" className="!text-right">Cells</th>
              <th scope="col" className="!text-right">Studies</th>
              <th scope="col" className="!text-right">Time</th>
            </tr>
          </thead>
          <tbody>
            {TRIES.map((q) => (
              <Try key={q} q={q} />
            ))}
          </tbody>
        </table>
      </TopicSection>

      <TopicSection id="why-fast" title="Why it is fast">
        <p>
          Every cell's labels sit in one compact index, served close to you. A filter over the whole atlas is matched in under a millisecond, so most of the wait is the network.
          The counts, the studies and the download all come from that one answer.
        </p>
      </TopicSection>

      <TopicSection id="ask" title="Ask in plain English">
        <p>
          Words become ontology terms: Cell Ontology for cell types, MONDO for diseases, UBERON for tissues. Asking for T cells also finds the types under them, such as
          CD8-positive T cells. Two kinds of donor in one question, such as healthy versus fibrotic lung, become groups side by side.
        </p>
      </TopicSection>

      <TopicSection id="fields" title="What you can search by">
        <p>{fields ? `${fields.length} fields:` : "Every field on every cell:"}</p>
        {fields && (
          <ul aria-label="Searchable fields" className="!list-none !pl-0 flex flex-wrap gap-2 !space-y-0">
            {fields.map((f) => (
              <li key={f.name} className="rounded-full bg-secondary px-3 py-1 font-mono text-[12.5px]">
                {f.name}
              </li>
            ))}
          </ul>
        )}
        <p>
          How each label is made and measured: <Link to="/docs/labels">Labels</Link>.
        </p>
      </TopicSection>

      <TopicSection id="ways" title="Three ways in">
        <ul>
          <li>
            <strong>On the site.</strong> Describe the cells on <Link to="/search">Search</Link>, compare groups and download them as one file.
          </li>
          <li>
            <strong>In your assistant.</strong> The connector's search_cells, get_cells_page and export_cells run the same search (<Link to="/docs/mcp">set it up</Link>).
          </li>
          <li>
            <strong>In Python.</strong> singlet.atlas.gather turns a page of results into an AnnData of counts (<Link to="/docs#cells">docs</Link>).
          </li>
        </ul>
      </TopicSection>
    </DocsTopicPage>
  );
};

export default DocsSearch;
