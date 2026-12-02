import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { apiClient } from "@/integrations/api/client";
import { usePageMeta } from "@/hooks/usePageMeta";
import { SITE_BASE } from "@/lib/channel";
import { Hero, StatBand } from "@/components/landing/Hero";
import { GetStarted } from "@/components/landing/GetStarted";
import { Compare, Coverage, Demo, FAQ, Faq, FinalCta, FormatAndSpeed, Layers, Paths, Pipeline, PlainEnglish, Section, SectionHead, SectionNav } from "@/components/landing/sections";

// The home page: who arrives and what each section must do is in docs/LANDING.md. It is prerendered at build time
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
      description: "Public single-cell RNA-seq studies from GEO, reprocessed from raw reads with one pipeline.",
      potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${SITE_BASE}/browse?q={search_term_string}` }, "query-input": "required name=search_term_string" },
    },
    {
      "@type": "DataCatalog",
      "@id": `${SITE_BASE}/#catalog`,
      name: "singlet.bio atlas",
      url: `${SITE_BASE}/browse`,
      description: "Public GEO single-cell RNA-seq studies reprocessed from every read in SRA with one pipeline: spliced, unspliced and ambiguous counts, splice junctions, poly(A) sites, transposable elements and V(D)J usage, with per-cell labels and quality control.",
      license: "https://creativecommons.org/publicdomain/zero/1.0/",
      isAccessibleForFree: true,
      keywords: ["single-cell RNA-seq", "scRNA-seq", "GEO", "SRA", "AnnData", "SingleCellExperiment", "MCP"],
      publisher: { "@type": "CollegeOrUniversity", name: "Grand Valley State University" },
      subjectOf: { "@type": "DataDownload", encodingFormat: "application/ld+json", contentUrl: `${SITE_BASE}/croissant.json`, name: "Croissant metadata" },
    },
    {
      "@type": "FAQPage",
      mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
  ],
};

const Index = () => {
  usePageMeta({ path: "/", jsonLd: JSON_LD });
  const { hash } = useLocation();

  const { data: stats } = useQuery({ queryKey: ["corpus-stats"], queryFn: () => apiClient.stats(), staleTime: 120_000 });
  const { data: facets } = useQuery({ queryKey: ["facets", "landing"], queryFn: () => apiClient.facets({ level: "gse" }), staleTime: 300_000 });

  // /#get-started (and the old /quickstart, which redirects here) lands on its section.
  useEffect(() => {
    if (!hash) return;
    const id = decodeURIComponent(hash.slice(1)).split("/")[0];
    const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: "start" }), 60);
    return () => clearTimeout(t);
  }, [hash]);

  const tissueCount = (facets?.tissue_group ?? []).filter((o) => o.count > 0 && !/^(Other|Multiple)/.test(o.value)).length;

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar />

      <main className="flex-1">
        {/* What it is, the one search input, and the product in one picture */}
        <Hero stats={stats} />
        <StatBand stats={stats} tissues={tissueCount || undefined} />
        <SectionNav />

        {/* A next step for each kind of visitor */}
        <Paths />

        {/* It is easy */}
        <Demo />

        {/* It covers your biology */}
        <Coverage stats={stats} facets={facets} />

        {/* It holds more than counts */}
        <Layers />

        {/* It is made the same way every time, and checked */}
        <Pipeline stats={stats} />

        {/* It is small and fast */}
        <FormatAndSpeed />

        {/* It reads a question */}
        <PlainEnglish />

        {/* Why it differs from a supplementary file */}
        <Compare />

        {/* Start */}
        <Section id="get-started" label="Get started">
          <SectionHead n={8} center eyebrow="Get started" title="Load singlet into your workspace." lede="Pick your tool." />
          <div className="mt-10">
            <GetStarted />
          </div>
        </Section>

        <Faq />
        <FinalCta stats={stats} />
      </main>

      <Footer />
    </div>
  );
};

export default Index;
