/**
 * The docs' pages and their sections, in sidebar order: the one list the docs frame's sidebar, the pages' section ids and the
 * link test (src/test/docs-links.test.tsx) read. A section's id is its anchor on the page.
 */

export interface DocSection {
  id: string;
  label: string;
  /** Anchors inside the section, listed under it in the sidebar. */
  sub?: readonly { id: string; label: string }[];
}

export interface DocPage {
  to: string;
  label: string;
  sections: readonly DocSection[];
}

/** /docs shows one of these at a time; the hash picks it. */
export const START_SECTIONS = [
  { id: "start", label: "Get started" },
  { id: "install", label: "Install" },
  { id: "load", label: "Load a study" },
  { id: "downloads", label: "Get cells: whole samples" },
  { id: "cells", label: "Find cells and load them" },
  { id: "cohorts", label: "Load a saved cohort" },
  { id: "formats", label: "Write the format you need" },
  { id: "search", label: "Search from code" },
  { id: "singlet-file", label: "What each sample carries" },
  { id: "partial-download", label: "Download part of a study" },
  { id: "bulk-manifests", label: "Bulk downloads and manifests" },
  { id: "api-keys", label: "API keys" },
  { id: "provenance", label: "Provenance and citation" },
  { id: "comparison", label: "How singlet compares" },
  { id: "python", label: "Python reference" },
  { id: "r", label: "R reference" },
  { id: "pipeline", label: "Run the pipeline (advanced)" },
] as const;

/** The labels page: one section per field the search page offers, grouped by where the value comes from. */
export const LABEL_GROUPS = [
  {
    id: "from-expression",
    label: "From each cell's reads",
    sub: [
      { id: "cell-type", label: "Cell type" },
      { id: "sex", label: "Sex" },
      { id: "ancestry", label: "Ancestry" },
    ],
  },
  {
    id: "from-processing",
    label: "From processing",
    sub: [
      { id: "species", label: "Species" },
      { id: "assay", label: "Assay" },
      { id: "chemistry", label: "Chemistry" },
      { id: "suspension", label: "Cells or nuclei" },
    ],
  },
  {
    id: "from-geo",
    label: "From each sample's GEO record",
    sub: [
      { id: "tissue", label: "Tissue" },
      { id: "organ", label: "Organ" },
      { id: "sample-source", label: "Sample source" },
      { id: "disease", label: "Disease" },
      { id: "donor-status", label: "Donor" },
      { id: "stage", label: "Development stage" },
      { id: "age", label: "Age" },
      { id: "treatment", label: "Perturbation" },
      { id: "time-genotype", label: "Time point and genotype" },
      { id: "design", label: "Study design" },
      { id: "cell-line", label: "Cell line" },
      { id: "tumor", label: "Tumor sample" },
      { id: "sorted", label: "Sorted population" },
    ],
  },
  { id: "from-study", label: "From the study's GEO record", sub: [{ id: "year", label: "Year" }, { id: "paper", label: "Paper" }] },
] as const;

export const DOCS_NAV: readonly DocPage[] = [
  { to: "/docs", label: "Start here", sections: START_SECTIONS },
  {
    to: "/docs/mcp",
    label: "AI assistants (MCP)",
    sections: [
      {
        id: "setup",
        label: "Set it up",
        // one anchor per assistant: the home page's assistant logos link to these
        sub: [
          { id: "claude", label: "Claude" },
          { id: "chatgpt-codex", label: "ChatGPT and Codex" },
          { id: "cursor", label: "Cursor" },
          { id: "copilot", label: "Copilot in VS Code" },
          { id: "api-key", label: "With an API key" },
        ],
      },
      { id: "ask", label: "What you can ask" },
      { id: "tools", label: "Tool reference" },
      { id: "limits", label: "Limits" },
      { id: "troubleshooting", label: "If something goes wrong" },
      { id: "support", label: "Support" },
    ],
  },
  {
    to: "/docs/search",
    label: "How search works",
    sections: [
      { id: "try", label: "Try it" },
      { id: "describe", label: "Describe the cells" },
      { id: "filters", label: "The filters" },
      { id: "compare", label: "Compare groups" },
      { id: "studies", label: "The studies" },
      { id: "why-fast", label: "Why it is fast" },
      { id: "ask", label: "How a description is read" },
      { id: "fields", label: "What you can search by" },
      { id: "sample", label: "How a download draws cells" },
      { id: "ways", label: "Three ways in" },
    ],
  },
  {
    to: "/docs/processing",
    label: "How the data is processed",
    sections: [
      { id: "made", label: "From GEO to ready to load" },
      { id: "layers", label: "What each sample carries" },
      { id: "qc", label: "Quality rules" },
      { id: "who", label: "Who runs it" },
    ],
  },
  {
    to: "/docs/labels",
    label: "Labels and how we measure them",
    sections: [{ id: "overview", label: "At a glance" }, ...LABEL_GROUPS, { id: "reading", label: "Reading the numbers" }],
  },
];

/** Every anchor of a page, sections and the anchors inside them. */
export function pageAnchors(to: string): string[] {
  const page = DOCS_NAV.find((p) => p.to === to);
  return page ? page.sections.flatMap((s) => [s.id, ...(s.sub ?? []).map((x) => x.id)]) : [];
}
