import { Link } from "react-router-dom";
import { DocsTopicPage, TopicSection } from "@/components/site/docs-shell";
import { LabelExplorer } from "@/components/site/LabelExplorer";
import { usePageMeta } from "@/hooks/usePageMeta";

// Every label the atlas assigns and how each is measured: where the home page's "Labels your AI can trust" leads.
// It replaces /ai-ready.

const DocsLabels = () => {
  usePageMeta({
    title: "Labels and how we measure them",
    description: "Every label singlet.bio assigns, from cell type, sex and ancestry to tissue and disease, with how it is made and how it is measured.",
    path: "/docs/labels",
  });
  return (
    <DocsTopicPage crumb="Labels" title="Labels and how we measure them" lede="Pick a label to see what it is, how it is made and how well it holds up.">
      <div className="mb-12">
        <LabelExplorer />
      </div>
      <TopicSection id="reading" title="Reading the numbers">
        <ul>
          <li>Agreement with authors' labels is not accuracy against an independent truth: authors' labels have errors too.</li>
          <li>Cell type and subtype are previews. Filter on compartment or lineage, and check finer labels against your own markers.</li>
          <li>Coverage is the share of cells that carry a value. Sample facts come only from each sample's own GEO record, so a record that does not say leaves it empty.</li>
        </ul>
        <p>
          Full results: <Link to="/benchmarking">Benchmarks</Link>. Machine-readable: <a href="/croissant.json">Croissant metadata</a>.
        </p>
      </TopicSection>
    </DocsTopicPage>
  );
};

export default DocsLabels;
