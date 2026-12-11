import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, loading: false }) }));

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

// The home page (owner, 2026-12-11, second pass): a full-window hero with Get started (every app, Python and R), one big
// search bar right under it, then three reasons with their numbers and pages to learn more. No connector or code section.
describe("home page", () => {
  it("renders the promise, then the search bar, then the three reasons", () => {
    const { container } = renderHome();
    expect(container.querySelector("h1")?.textContent).toBe("Every public single-cell study, reprocessed one way and ready for your AI.");
    const ids = [...container.querySelectorAll("main section[id]")].map((s) => s.id);
    expect(ids.slice(0, 3)).toEqual(["get-started", "search", "why"]);
    expect(ids).not.toContain("connect");
    expect(ids).not.toContain("code");
    expect(container.textContent).not.toMatch(/Works with|Every app, step by step|Connect your AI in three steps/);
    for (const to of ["/docs/search", "/docs/processing", "/docs/labels"]) expect(container.querySelector(`#why a[href="${to}"]`), to).not.toBeNull();
  });

  it("gets every app started through sign-in, and Python and R in the same card", () => {
    const { container } = renderHome();
    const tabs = container.querySelector('[aria-label="Get started with"]')!;
    const names = [...tabs.querySelectorAll("button")].map((b) => b.textContent);
    expect(names).toEqual(["Claude", "ChatGPT", "Claude Code", "Codex", "Cursor", "GitHub Copilot", "Gemini CLI", "Python", "R"]);
    const card = tabs.parentElement!;
    for (const name of names.slice(0, 7)) {
      fireEvent.click([...tabs.querySelectorAll("button")].find((b) => b.textContent === name)!);
      expect(card.textContent, name).toMatch(/Google or GitHub/);
      expect(card.textContent, name).not.toMatch(/mcp\/public/);
    }
    fireEvent.click([...tabs.querySelectorAll("button")].find((b) => b.textContent === "Python")!);
    expect(card.textContent).toMatch(/singlet\.load\("GSE136831"\)/);
    fireEvent.click([...tabs.querySelectorAll("button")].find((b) => b.textContent === "R")!);
    expect(card.textContent).toMatch(/singlet::load\("GSE136831"\)/);
  });

  it("cites the website only, developed by the DeBruine Lab", () => {
    const { container } = renderHome();
    expect(container.textContent).toMatch(/DeBruine Lab at Grand Valley State University/);
    expect(container.textContent).not.toMatch(/preprint|Nature Methods|bioRxiv|Known issues|research preview/i);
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
