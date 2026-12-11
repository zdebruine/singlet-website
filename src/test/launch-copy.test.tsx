import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null }) }));

import { SiteNotice } from "@/components/SiteNotice";
import { DownloadPanel } from "@/components/DownloadPanel";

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
