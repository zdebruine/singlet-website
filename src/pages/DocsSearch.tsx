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
import { BIN_SAMPLES, BALANCED_BIN, BALANCED_MAX, BIN_STUDIES, DOWNLOAD_STUDIES, FILE_CELLS } from "@/lib/uniform";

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
          The <strong>Download</strong> button above the filters, and <strong>Analyze with AI</strong> and{" "}
          <strong>Load in Python or R</strong> above the table, hand you the cells. Downloads need no account up to {fmtInt(LIMITS.downloadCells.signedOut)} cells.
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

      <TopicSection id="sample" title="How a download draws cells">
        <p>
          A download from <Link to="/search">Search</Link> holds as many cells as you ask for, from at most {DOWNLOAD_STUDIES} studies: all of the selection, or a uniform random
          sample of it. A selection of more than {DOWNLOAD_STUDIES} studies draws from {DOWNLOAD_STUDIES} of them, each study picked with the same chance. Every matching cell of
          those studies has the same chance to be drawn, and no study is given a minimum share. A sample or a whole study (the studies table) downloads in full.
        </p>
        <ul>
          <li>
            The chance is the same for every cell: the cells asked for divided by the cells that match. Larger studies give more cells because they have more cells, not because
            they are favored.
          </li>
          <li>
            The cells are read a file at a time. A file holds up to {fmtInt(FILE_CELLS)} cells from at most {BIN_STUDIES} studies and {BIN_SAMPLES} samples of one species, so the
            samples are first put into groups a file can read, studies taking turns. Groups are drawn by systematic sampling with a chance in proportion to their matching cells, which
            keeps each cell's chance the same.
          </li>
          <li>
            Within a group the cell index draws cells in runs of about 35 cells that sit next to each other in the sample, ordered by a hash with a fixed seed. Cells from one run
            come together, so the sample is clustered at that scale.
          </li>
          <li>The seed is fixed: the same selection, asked again, gives the same cells. The files are joined into one in your browser.</li>
          <li>
            Balanced across studies gives each study the same number of cells, or all it has when that is fewer. It draws from at most {BALANCED_MAX} studies of one species and holds
            up to {fmtInt((BALANCED_MAX / BALANCED_BIN) * FILE_CELLS)} cells. A question that says "balanced" or "evenly" picks it, and one that names a number of cells sets the amount.
          </li>
          <li>A study's samples (open its row in the Studies table) download the same way, one sample at a time.</li>
        </ul>
        <p>
          From the API, <Mono>/api/cells/export</Mono> with <Mono>sampling=uniform</Mono> and <Mono>total_cells</Mono> draws the same
          way, one file per request; each answer's <Mono>X-Export-Draw-Next</Mono> header is the <Mono>after</Mono> of the next file.{" "}
          <Mono>sampling=balanced</Mono> gives one file of equal shares from at most {BALANCED_BIN} studies. Without either, the
          export and the connector's <Mono>export_cells</Mono> spread up to 10,000 cells over at most 10 studies, giving each study a
          share first. Every call counts toward the free monthly use (<Link to="/docs/mcp#limits">Limits</Link>), and a
          download of more than {fmtInt(LIMITS.downloadCells.signedOut)} cells needs a free account.
        </p>
      </TopicSection>

      <TopicSection id="ways" title="Three ways in">
        <ul>
          <li>
            <strong>On the site.</strong> Describe the cells on <Link to="/search">Search</Link>, compare groups and download them as one file.
          </li>
          <li>
            <strong>In your assistant.</strong> The connector's <Mono>search_cells</Mono>, <Mono>get_cells_page</Mono> and <Mono>export_cells</Mono> run the same search (<Link to="/docs/mcp#setup">set it up</Link>).
          </li>
          <li>
            <strong>In Python or R.</strong> <Mono>atlas.find_cells</Mono> and <Mono>atlas.gather</Mono> in Python, or <Mono>singlet_fetch_cells</Mono> in R, turn the same filters into an AnnData or a SingleCellExperiment of counts (<Link to="/docs#cells">docs</Link>).
          </li>
        </ul>
      </TopicSection>
    </DocsTopicPage>
  );
};

export default DocsSearch;
