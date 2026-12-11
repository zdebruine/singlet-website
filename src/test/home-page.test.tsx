import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, loading: false }) }));

import Index from "../pages/Index";
import FastSearch from "../pages/FastSearch";
import Data from "../pages/Data";
import AiReady from "../pages/AiReady";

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
    for (const to of ["/fast-search", "/data", "/ai-ready"]) expect(container.querySelector(`#why a[href="${to}"]`), to).not.toBeNull();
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

describe("How search works, Data and AI-ready", () => {
  it("render", () => {
    for (const el of [<FastSearch key="f" />, <Data key="d" />, <AiReady key="a" />]) {
      const { container, unmount } = renderPage(el);
      expect(container.querySelector("h1")).not.toBeNull();
      expect(container.textContent).not.toMatch(/research preview|preprint|Nature Methods|Genotypes are never stored/i);
      unmount();
    }
  });
});
