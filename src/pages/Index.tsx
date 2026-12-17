import { usePageMeta } from "@/hooks/usePageMeta";
import { SITE_BASE } from "@/lib/channel";
import LandingProposal from "./LandingProposal";

// The home page is a box to describe cells in, and the reasons to use it. Who arrives and what each part must do is in
// docs/LANDING.md; how the data is made is on /data. The page is prerendered at build time
// (scripts/prerender.mjs) from the snapshot in src/lib/snapshot.ts, then refreshed with live numbers in the browser.

/** What the page is, for search engines and AI assistants (schema.org). */
const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_BASE}/#website`,
      url: `${SITE_BASE}/`,
      name: "singlet.bio",
      description: "Public human single-cell studies from GEO, reprocessed with one pipeline. Connect Claude, Codex or ChatGPT, or load studies in Python and R.",
      potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${SITE_BASE}/search?q={search_term_string}` }, "query-input": "required name=search_term_string" },
    },
    {
      "@type": "DataCatalog",
      "@id": `${SITE_BASE}/#catalog`,
      name: "singlet.bio atlas",
      url: `${SITE_BASE}/search`,
      description: "Human single cells from public GEO studies, reprocessed from every read in SRA with one pipeline, quality-checked, labelled by cell type, sex and ancestry, and searchable by tissue, disease, age, treatment and assay.",
      license: "https://creativecommons.org/publicdomain/zero/1.0/",
      keywords: ["single-cell RNA-seq", "scRNA-seq", "GEO", "SRA", "AnnData", "SingleCellExperiment", "MCP"],
      publisher: { "@type": "CollegeOrUniversity", name: "Grand Valley State University", department: { "@type": "Organization", name: "DeBruine Lab" } },
      subjectOf: { "@type": "DataDownload", encodingFormat: "application/ld+json", contentUrl: `${SITE_BASE}/croissant.json`, name: "Croissant metadata" },
    },
  ],
};

const Index = () => {
  usePageMeta({ path: "/", jsonLd: JSON_LD });
  return <LandingProposal />; // MOCKUP: the calm home page; the explorer stays at /search
};

export default Index;
