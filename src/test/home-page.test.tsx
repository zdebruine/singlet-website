import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, loading: false }) }));

import Index from "../pages/Index";
import Start from "../pages/Start";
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

// The home page leads with the connector (owner, 2026-12-11): the promise, a button down to #connect, then Python/R, then search.
describe("home page", () => {
  it("renders the promise and a button to the connector", () => {
    const { container } = renderHome();
    expect(container.querySelector("h1")?.textContent).toBe("Every public single-cell study, reprocessed one way and ready for your AI.");
    expect(container.querySelector('main a[href="#connect"]')).not.toBeNull();
    const ids = [...container.querySelectorAll("main section[id]")].map((s) => s.id);
    expect(ids.indexOf("connect")).toBeGreaterThan(-1);
    expect(ids.indexOf("connect")).toBeLessThan(ids.indexOf("code"));
    expect(ids.indexOf("code")).toBeLessThan(ids.indexOf("search"));
  });

  it("routes every workspace through sign-in, not the no-account endpoint", () => {
    const { container } = renderHome();
    // The hero's app tabs: every app ends in the Google or GitHub sign-in, none offers the no-account endpoint.
    const tabs = container.querySelector('[aria-label="Your AI app"]')!;
    for (const name of ["Claude", "Claude Code", "Codex", "ChatGPT", "Cursor"]) {
      fireEvent.click([...tabs.querySelectorAll("button")].find((b) => b.textContent === name)!);
      const card = tabs.parentElement!;
      expect(card.textContent, name).toMatch(/Google or GitHub/);
      expect(card.textContent, name).not.toMatch(/mcp\/public/);
    }
    expect(container.querySelector("#connect")?.textContent).toMatch(/Sign in with Google or GitHub/);
  });

  it("cites the website only, developed by the DeBruine Lab", () => {
    const { container } = renderHome();
    expect(container.textContent).toMatch(/DeBruine Lab at Grand Valley State University/);
    expect(container.textContent).not.toMatch(/preprint|Nature Methods|bioRxiv|Known issues|research preview/i);
  });
});

describe("Start, Data and AI-ready", () => {
  it("render, with Python first and R one click away", () => {
    const start = renderPage(<Start />);
    expect(start.container.querySelector("h1")?.textContent).toBe("Start in two minutes");
    const lang = start.container.querySelector('[aria-label="Language"]')!;
    expect(lang.querySelector('[aria-selected="true"]')?.textContent).toBe("Python");
    expect(start.container.textContent).toMatch(/singlet\.load\("GSE136831"\)/);
    fireEvent.click([...lang.querySelectorAll("button")].find((b) => b.textContent === "R")!);
    expect(start.container.textContent).toMatch(/singlet::load\("GSE136831"\)/);
    start.unmount();
    for (const el of [<Data key="d" />, <AiReady key="a" />]) {
      const { container, unmount } = renderPage(el);
      expect(container.querySelector("h1")).not.toBeNull();
      expect(container.textContent).not.toMatch(/research preview|preprint|Nature Methods|Genotypes are never stored/i);
      unmount();
    }
  });
});
