import { readdirSync, readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null }) }));

import { SiteNotice } from "@/components/SiteNotice";
import { DownloadPanel } from "@/components/DownloadPanel";
import { SEX_CELL_LINES, SEX_CHECK } from "../../functions/_shared/atlas-scope";

const read = (p: string) => readFileSync(p, "utf8");

beforeEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    /* none */
  }
});
afterEach(() => vi.restoreAllMocks());

describe("site notice", { timeout: 20_000 }, () => {
  it("shows the notice with a feedback button and no internal links, and remembers a dismissal", () => {
    const { unmount } = render(<MemoryRouter><SiteNotice /></MemoryRouter>);
    expect(screen.getByRole("button", { name: "send feedback" })).toBeInTheDocument();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Dismiss/ }));
    expect(screen.queryByText(/Studies are processed continuously/)).not.toBeInTheDocument();
    unmount();
    render(<MemoryRouter><SiteNotice /></MemoryRouter>);
    expect(screen.queryByText(/Studies are processed continuously/)).not.toBeInTheDocument();
  });

  it("still renders and dismisses when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<MemoryRouter><SiteNotice /></MemoryRouter>);
    expect(screen.getByText(/Studies are processed continuously/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Dismiss/ }));
    expect(screen.queryByText(/Studies are processed continuously/)).not.toBeInTheDocument();
  });
});

describe("launch copy", { timeout: 20_000 }, () => {
  it("makes no claim the data cannot back on the home and About pages", () => {
    const pages = read("src/pages/Index.tsx") + ["src/pages/DocsProcessing.tsx", "src/pages/DocsSearch.tsx", "src/pages/DocsLabels.tsx", "src/components/site/LabelExplorer.tsx", "src/components/site/kit.tsx", "src/lib/site-facts.ts"].map(read).join("\n") + read("src/components/landing/Modalities.tsx");
    for (const claim of [/Only high-quality samples/, /Every modality, one file/, /in every study file/, /four modalities/, /3,198 datasets/, /ready for RNA velocity/, /Mitochondrial variants/]) {
      expect(pages).not.toMatch(claim);
    }
  });

  it("states the scope, the sex check and the license as the data does", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
    const site = [...files("src/pages"), ...files("src/components"), ...files("src/lib"), "src/hooks/usePageMeta.ts", "index.html", "public/llms.txt", "brand/gen.py"];
    const api = ["functions/mcp.ts", "functions/_shared/cells/http.ts", "functions/_shared/croissant.ts", "workers/data/src/export.ts"];
    const bench = readdirSync("public/data/benchmarks").filter((f) => /^(curation-|index\.json)/.test(f)).map((f) => `public/data/benchmarks/${f}`);
    const wrong: [RegExp, string[]][] = [
      // the atlas is a part of GEO: never all of it
      [/every public (GEO |scRNA|<span|single)|every read of public|all public single-cell/i, [...site, ...api]],
      // assays with no sample in files
      [/Drop-seq|Seq-Well|BD Rhapsody|SPLiT-seq/, ["src/pages/DocsProcessing.tsx", "public/llms.txt", ...api]],
      // the 157-sample check, replaced by the 4,292-sample one
      [/98\.1\s?%|153 of 156/, [...site, ...api]],
      [/validated label|independent labels|gates passed/i, [...site, ...api]],
      [/no attribution required|citation is not required/i, [...site, ...api]],
      // plan and gap ids belong in the planning documents
      [/\bgaps? G\d+|plan section/, [...site, ...bench]],
    ];
    for (const [claim, where] of wrong) for (const f of where) expect(read(f), `${f} says ${claim}`).not.toMatch(claim);
    expect(read("src/pages/DocsProcessing.tsx")).toContain("{ATLAS_ASSAYS}");
  });

  it("takes the sex agreement from the published check, and says it fails on female cell lines", () => {
    const check = JSON.parse(read("public/data/benchmarks/curation-sex.json")).curation.how_well.checks.find((c: { id: string }) => c.id === "sex_stated_vs_called");
    expect(check.n).toBe(SEX_CHECK.samples);
    expect(Math.round(check.value * check.n)).toBe(SEX_CHECK.opposite);
    expect(SEX_CHECK.opposite_pct).toBe(`${(100 * check.value).toFixed(1)}%`);
    expect(SEX_CHECK.agree_pct).toBe(`${(100 * (1 - check.value)).toFixed(1)}%`);
    expect(SEX_CELL_LINES.female_called_male / SEX_CELL_LINES.female_samples).toBeCloseTo(0.5, 1); // "about half"
    for (const f of ["src/components/benchmarks/AnnotationsPanel.tsx", "src/pages/Benchmarking.tsx", "src/pages/DocsLabels.tsx", "src/pages/KnownIssues.tsx", "functions/_shared/cells/http.ts"]) {
      expect(read(f), f).toContain("SEX_CELL_LINE_TEXT");
    }
  });

  it("cites singlet.bio with no release label", () => {
    const text = ["src/pages/DocsProcessing.tsx", "src/pages/DocsSearch.tsx", "src/pages/DocsLabels.tsx", "src/components/site/LabelExplorer.tsx", "src/components/site/kit.tsx", "src/lib/site-facts.ts"].map(read).join("\n") + read("src/pages/DataLicense.tsx");
    expect(text).not.toMatch(/Release 2026-Q3|release <singlet_version>|Research Alpha|Research Beta/);
    expect(text).toMatch(/DeBruine, Z\. J\. singlet\.bio: .*https:\/\/singlet\.bio \(/);
    expect(text).not.toMatch(/preprint|Nature Methods|bioRxiv/i);
  });

  it("documents the MCP field the server returns, and that tool calls need an account", () => {
    const docs = read("src/pages/DocsMcp.tsx");
    expect(docs).not.toMatch(/Needs a key\?|no account needed to start/);
    expect(docs).toMatch(/sign_in_required/);
    expect(docs).toMatch(/_meta\.quota/);
    // functions/mcp.ts puts the allowance under `quota` (quotaMeta); its own text must say the same.
    expect(read("functions/mcp.ts")).not.toMatch(/_meta\.allowance/);
    expect(read("functions/mcp.ts")).toMatch(/return \{\s*quota: \{/);
  });

  it("keeps the public HPC page out of the app; /HPC-dashboard is the owner-only page behind an admin check", () => {
    const app = read("src/App.tsx");
    expect(app).not.toMatch(/import HpcDashboard/);
    expect(app).toMatch(/path="\/hpc-dashboard" element=\{<HpcOps \/>\}/);
    expect(read("functions/api/admin/hpc.ts")).toMatch(/isAnalyticsAdmin\(/);
  });

  it("ships a static llms.txt", () => {
    const txt = read("public/llms.txt");
    expect(txt).toMatch(/^# singlet\.bio/);
    expect(txt).not.toMatch(/Research Alpha|Research Beta|beta\.singlet\.bio/);
    expect(txt).not.toMatch(/\/campaign|GPU/);
    expect(txt).toMatch(/https:\/\/singlet\.bio\/mcp/);
    expect(txt).toMatch(/CC0/);
    expect(txt).not.toMatch(/<html/i);
  });

  it("renders no developer comment as text on a study page", () => {
    const { container } = render(
      <MemoryRouter>
        <DownloadPanel accession="GSE1" bundleUrl="https://data.singlet.bio/data/GSE1/GSE1.singlet" bundleBytes={5000} />
      </MemoryRouter>
    );
    expect(container.textContent).not.toMatch(/min-w-0 lets/);
  });
});
