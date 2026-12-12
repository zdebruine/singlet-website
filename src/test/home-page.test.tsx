import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, loading: false, openSignIn: () => undefined }) }));
vi.mock("@/components/auth/AccountMenu", () => ({ AccountMenu: () => null }));

import Index from "../pages/Index";
import DocsSearch from "../pages/DocsSearch";
import DocsProcessing from "../pages/DocsProcessing";
import DocsLabels from "../pages/DocsLabels";
import { LABELS } from "@/components/site/LabelExplorer";

function renderPage(el: React.ReactElement) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{el}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderHome() {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Index />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// The home page is the search page's first screen (owner, 2026-12-12, v7 mockups): one line, the prompt with AI search on,
// five examples that span sizes and kinds of question, where to use it from, and the footer credit.
describe("home page", () => {
  it("says what singlet.bio is in one line, then the prompt and the examples", () => {
    const { container } = renderHome();
    expect(container.querySelector(".lede")?.textContent).toBe("Single-cell omics data, uniformly reprocessed");
    expect(container.querySelector('textarea[aria-label="Describe the cells you need"]')).not.toBeNull();
    const rows = [...container.querySelectorAll(".list tbody tr")].map((r) => r.querySelector("td")?.textContent);
    expect(rows).toHaveLength(5);
    expect(rows).toContain("macrophages in idiopathic pulmonary fibrosis");
    expect(container.textContent).not.toMatch(/research preview|preview/i);
  });

  it("has AI search on by default, and it can be turned off", () => {
    window.localStorage.removeItem("singlet:ai-search:v1");
    const { container } = renderHome();
    const tog = container.querySelector(".aitog")!;
    expect(tog.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(tog);
    expect(tog.getAttribute("aria-pressed")).toBe("false");
    expect(window.localStorage.getItem("singlet:ai-search:v1")).toBe("0");
  });

  it("names every way to use it, and credits the DeBruine Lab", () => {
    const { container } = renderHome();
    const from = container.querySelector(".from")!.textContent;
    for (const n of ["Claude", "ChatGPT", "Gemini", "Cursor", "Python", "R", "GitHub"]) expect(from).toContain(n);
    expect(container.querySelector(".foot")?.textContent).toMatch(/DeBruine Lab, Grand Valley State University/);
    expect(container.querySelector(".foot")?.textContent).not.toMatch(/uniformly reprocessed/);
  });
});

describe("the search, processing and labels docs", () => {
  it("render", () => {
    for (const el of [<DocsSearch key="s" />, <DocsProcessing key="p" />, <DocsLabels key="l" />]) {
      const { container, unmount } = renderPage(el);
      expect(container.querySelector("h1")).not.toBeNull();
      expect(container.textContent).not.toMatch(/research preview|preprint|Nature Methods|Genotypes are never stored/i);
      unmount();
    }
  });
});

describe("label explorer", () => {
  it("has a tab for every label, and each tab shows its own panel", () => {
    const { container } = renderPage(<DocsLabels />);
    const tabs = [...container.querySelectorAll('[role="tablist"][aria-label="Labels"] [role="tab"]')] as HTMLElement[];
    expect(tabs.map((t) => t.textContent)).toEqual(LABELS.map((l) => l.name));
    for (const name of ["Compartment", "Lineage", "Cell type", "Subtype", "Sex", "Ancestry", "Cells and QC", "Tissue", "Disease", "Cell line", "Tumor sample"]) {
      expect(tabs.map((t) => t.textContent)).toContain(name);
    }
    const panel = container.querySelector('[role="tabpanel"]')!;
    const seen = new Set<string>();
    for (const t of tabs) {
      fireEvent.click(t);
      expect(t.getAttribute("aria-selected")).toBe("true");
      seen.add(panel.textContent ?? "");
    }
    expect(seen.size).toBe(tabs.length);
    // keyboard: the arrow keys move between labels
    fireEvent.click(tabs[0]);
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
  });

  it("shows only measured numbers, and says where none exists", () => {
    const { container } = renderPage(<DocsLabels />);
    const tab = (name: string) => [...container.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name)!;
    const panel = () => container.querySelector('[role="tabpanel"]')!.textContent ?? "";
    expect(panel()).toMatch(/84%/);
    expect(panel()).toMatch(/earlier release/);
    fireEvent.click(tab("Sex"));
    expect(panel()).toMatch(/98\.1%/);
    fireEvent.click(tab("Tissue"));
    expect(panel()).toMatch(/not been benchmarked/);
  });
});
