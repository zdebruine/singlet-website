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

// The home page is the search page itself (owner, 2026-12-13): every cell of the atlas checked to start, the prompt (read by AI,
// never said), five examples to try, every field's checkboxes, and a footer with the credit only (no counts).
describe("home page", () => {
  it("opens on the prompt and five examples, with no AI toggle or keyword mode", () => {
    const { container } = renderHome();
    expect(container.querySelector('textarea[aria-label="Describe the cells you need"]')).not.toBeNull();
    const tries = [...container.querySelectorAll(".said .try a")].map((a) => a.textContent);
    expect(tries).toHaveLength(5);
    expect(tries).toContain("macrophages in idiopathic pulmonary fibrosis");
    expect(container.querySelector(".aitog")).toBeNull();
    expect(container.textContent).not.toMatch(/research preview|preview|\bAI\b|keyword/i);
  });

  it("says when the atlas cannot load", async () => {
    const { findByText } = renderHome();
    expect(await findByText(/The atlas did not load/, undefined, { timeout: 5000 })).not.toBeNull();
  });

  it("credits the DeBruine Lab in a footer without counts", () => {
    const { container } = renderHome();
    const foot = container.querySelector(".foot")?.textContent ?? "";
    expect(foot).toMatch(/DeBruine Lab, Grand Valley State University/);
    expect(foot).not.toMatch(/\d[\d,]* (cells|samples|GEO studies)/);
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
