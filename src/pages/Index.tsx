import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { apiClient } from "@/integrations/api/client";
import { usePageMeta } from "@/hooks/usePageMeta";
import { SITE_BASE } from "@/lib/channel";
import { AskBox, Hero } from "@/components/landing/Hero";
import { Access, Cite, Connector, Preview, Quality, Scope, SearchHere } from "@/components/landing/sections";

// The home page is a box to describe cells in, and the reasons to use it. Who arrives and what each part must do is in
// docs/LANDING.md; how the data is made is on /about. The page is prerendered at build time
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
      description: "Every public single-cell study, reprocessed one way and ready for your AI. Connect Claude, Codex or ChatGPT, or load studies in Python and R.",
      potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${SITE_BASE}/search?q={search_term_string}` }, "query-input": "required name=search_term_string" },
    },
    {
      "@type": "DataCatalog",
      "@id": `${SITE_BASE}/#catalog`,
      name: "singlet.bio atlas",
      url: `${SITE_BASE}/search`,
      description: "Single cells from public GEO studies, reprocessed from every read in SRA with one pipeline, quality-checked, labelled by cell type, sex and ancestry, and searchable by tissue, disease, age, treatment and assay.",
      license: "https://creativecommons.org/publicdomain/zero/1.0/",
      keywords: ["single-cell RNA-seq", "scRNA-seq", "GEO", "SRA", "AnnData", "SingleCellExperiment", "MCP"],
      publisher: { "@type": "CollegeOrUniversity", name: "Grand Valley State University", department: { "@type": "Organization", name: "DeBruine Lab" } },
      subjectOf: { "@type": "DataDownload", encodingFormat: "application/ld+json", contentUrl: `${SITE_BASE}/croissant.json`, name: "Croissant metadata" },
    },
  ],
};

const Index = () => {
  usePageMeta({ path: "/", jsonLd: JSON_LD });
  const { hash } = useLocation();
  const { data: stats } = useQuery({ queryKey: ["corpus-stats"], queryFn: () => apiClient.stats(), staleTime: 120_000 });

  // /#connect, /#access (and the old /#get-started and /quickstart, which land there) scroll to their section.
  useEffect(() => {
    if (!hash) return;
    const id = decodeURIComponent(hash.slice(1)).split("/")[0];
    const t = setTimeout(() => document.getElementById(id === "get-started" ? "connect" : id)?.scrollIntoView({ block: "start" }), 60);
    return () => clearTimeout(t);
  }, [hash]);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />
      <main className="flex-1">
        <Hero stats={stats} />
        <Connector />
        <Access />
        <SearchHere ask={<AskBox />} />
        <Quality stats={stats} />
        <Scope stats={stats} />
        <Cite />
        <Preview />
      </main>
      <Footer />
    </div>
  );
};

export default Index;
