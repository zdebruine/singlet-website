import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { DocsTopicPage, TopicSection } from "@/components/site/docs-shell";
import { useCorpusStats } from "@/components/site/kit";
import { Mono } from "@/components/site/DocCode";
import { usePageMeta } from "@/hooks/usePageMeta";
import { askCells } from "@/integrations/api/cells";
import { useCellFields } from "@/lib/cell-fields";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";
import { LIMITS } from "../../functions/_shared/product-limits";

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
      <td className="num">{show(data ? fmtInt(data.answer.totals.cells) : "")}</td>
      <td className="num">{show(data ? fmtInt(data.answer.totals.studies) : "")}</td>
      <td className="num nw">{show(data ? `${(data.ms / 1000).toFixed(2)} s` : "")}</td>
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
      title="How search works"
      lede={<>One question searches all {stats ? fmtCompact(stats.cells_in_files) : "the"} cells in the atlas at once. Answers come back in under half a second.</>}
    >
      <TopicSection id="try" title="Try it">
        <p className="note">These searches just ran in your browser, and the times include the network.</p>
        <table className="keep">
          <thead>
            <tr>
              <th scope="col">Description</th>
              <th scope="col" className="num">Cells</th>
              <th scope="col" className="num">Studies</th>
              <th scope="col" className="num">Time</th>
            </tr>
          </thead>
          <tbody>
            {TRIES.map((q) => (
              <Try key={q} q={q} />
            ))}
          </tbody>
        </table>
      </TopicSection>

      <TopicSection id="describe" title="Describe the cells">
        <p>
          The search page opens on a single field. Describe the cells you want in your own words, such as "microglia from the human
          brain", and press Return. Nothing on the page changes while you type, because a description can hold a negation, an
          exclusion or a comparison that only makes sense once it is complete. The grey text after the cursor only finishes the
          word you are typing, and Tab or the right arrow takes it.
        </p>
        <p>
          On Return the whole description is read at once, and the line under the field shows how it was read, one term at a time:
          "Read as cell type microglial cell, tissue brain, species Homo sapiens". Select a term to change it in the filters, or its
          × to remove it. To read the description again, edit it and press Return.
        </p>
      </TopicSection>

      <TopicSection id="filters" title="The filters">
        <p>
          Every filter is listed at the left, in five groups: Donor, Cells and sample, Perturbation, Assay and quality, and Study. A pale bar behind each filter's
          name shows the share of the atlas's cells that have a value for it, so you can see how much of the atlas a filter can
          speak for before you use it. A set filter shows its name in bold with the value beneath.
        </p>
        <p>
          A filter opens in place, so nothing covers the studies. Choosing one value applies at once. When you add several values
          or drag a range, the change waits until you close the filter.
        </p>
      </TopicSection>

      <TopicSection id="compare" title="Compare groups">
        <p>
          A description with two kinds of donor, such as healthy versus fibrotic lung, is read as a comparison of group A against
          group B. You can also start one with <strong>Compare with another group</strong>. Each group keeps its letter and its
          color everywhere on the page, and the second group is written as a change to the first: "B is A,
          but sex: male".
        </p>
        <p>
          Select a group's line to edit it in the filters, which then read "Filters for A" or "Filters for B". The line under each
          comparison counts the studies that hold both groups, and lets you swap A and B or remove the comparison. You can keep{" "}
          {LIMITS.contrasts.signedOut} comparisons without an account and {LIMITS.contrasts.signedIn} once signed in.
        </p>
      </TopicSection>

      <TopicSection id="studies" title="The studies">
        <p>
          Under the count of cells, samples and studies, the table lists every study in the selection. Choose its columns with{" "}
          <strong>Columns</strong> and sort by any of them. Select a row to open that study's own page, with its samples, QC and
          downloads; the box at the left of a row leaves that study out of the selection or brings it back. With a comparison, the table shows each
          study's samples and cells in A and in B, and tabs split the studies into those that hold both groups and those that hold
          only one.
        </p>
        <p>
          The <strong>Get cells</strong> button above the filters names the samples that hold the cells and writes the code that keeps them on your
          computer, for Python, R, or an assistant such as Claude Code or Codex. You can load {fmtInt(LIMITS.studiesPerDay.signedOut)} studies a day without an account, and {fmtInt(LIMITS.studiesPerDay.signedIn)} with one.
        </p>
      </TopicSection>

      <TopicSection id="why-fast" title="Why it is fast">
        <p>
          Every cell's labels sit in one compact index, served close to you. A filter over the whole atlas is matched in under a
          millisecond, so most of the wait is the network. The counts, the studies and the download all come from that one answer.
        </p>
      </TopicSection>

      <TopicSection id="ask" title="How a description is read">
        <p>
          Words become ontology terms: Cell Ontology for cell types, MONDO for diseases and UBERON for tissues. Asking for T cells
          also finds the types under them, such as CD8-positive T cells. Two kinds of donor in one description become the two groups
          of a comparison.
        </p>
      </TopicSection>

      <TopicSection id="fields" title="What you can search by">
        <p>{fields ? `${fields.length} fields:` : "The fields:"}</p>
        {fields && (
          <ul aria-label="Searchable fields" className="dx-words">
            {fields.map((f) => (
              <li key={f.name}>{f.name}</li>
            ))}
          </ul>
        )}
        <p>
          How each label is made and measured is on <Link to="/docs/labels">Labels</Link>.
        </p>
      </TopicSection>

      <TopicSection id="sample" title="How getting cells works">
        <p>
          The site sends whole samples, not cells. Every sample's file downloads free, and the Python and R packages keep it in a local cache. Your
          own computer then keeps the matching cells by cell type, sex, ancestry, UMIs or any other per-cell column, so no number of cells is capped. Studies with the most
          matching cells come first, up to {fmtInt(LIMITS.studiesPerDay.signedOut)} studies a day without an account and {fmtInt(LIMITS.studiesPerDay.signedIn)} with one.
        </p>
        <p>
          <Link to="/docs#downloads">The docs</Link> show the code. The size on the button is an estimate from the number of cells in each sample.
        </p>
      </TopicSection>

      <TopicSection id="ways" title="Three ways in">
        <ul>
          <li>
            <strong>On the site.</strong> Describe the cells on <Link to="/search">Search</Link>, compare groups and copy the code that loads them.
          </li>
          <li>
            <strong>In your assistant.</strong> The connector's <Mono>search_cells</Mono> runs the same search, and <Mono>export_cells</Mono> returns the samples and the code that keeps the cells on your computer (<Link to="/docs/mcp#setup">set it up</Link>).
          </li>
          <li>
            <strong>In Python or R.</strong> <Mono>singlet.load</Mono> in Python and <Mono>singlet_load</Mono> in R load whole samples, and <Mono>atlas.count_cells</Mono> counts matching cells first (<Link to="/docs#downloads">docs</Link>).
          </li>
        </ul>
      </TopicSection>
    </DocsTopicPage>
  );
};

export default DocsSearch;
