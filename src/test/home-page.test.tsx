import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, loading: false }) }));

import Index from "../pages/Index";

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
    expect(ids.indexOf("connect")).toBeLessThan(ids.indexOf("access"));
    expect(ids.indexOf("access")).toBeLessThan(ids.indexOf("search"));
  });

  it("routes every workspace through sign-in, not the no-account endpoint", () => {
    const { container } = renderHome();
    const connect = container.querySelector("#connect")!;
    for (const name of ["Claude", "Codex", "Claude Code", "ChatGPT", "Cursor"]) {
      fireEvent.click([...connect.querySelectorAll("button")].find((b) => b.textContent === name)!);
      expect(connect.textContent, name).toMatch(/Google or GitHub/);
      expect(connect.textContent, name).not.toMatch(/mcp\/public/);
    }
  });

  it("cites the website only, developed by the DeBruine Lab", () => {
    const { container } = renderHome();
    expect(container.textContent).toMatch(/DeBruine Lab at Grand Valley State University/);
    expect(container.textContent).not.toMatch(/preprint|Nature Methods|bioRxiv|Known issues/i);
  });
});
