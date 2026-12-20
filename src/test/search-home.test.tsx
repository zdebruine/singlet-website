/**
 * The first screen of the search (owner, 2026-12-11), as the home page shows it: a chat-style composer, a few examples,
 * and three points (fast search, uniform reprocessing, AI-ready labels), each leading to its own page.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, openSignIn: () => undefined }) }));
vi.mock("@/integrations/api/client", async (orig) => ({
  ...(await orig<typeof import("@/integrations/api/client")>()),
  apiClient: {
    stats: async () => ({ cells_in_files: 111_234_567, samples_in_files: 16_568, studies_with_files: 2_447, species_count: 17 }),
    search: async () => ({ data: [] }),
  },
}));
import { SearchHome } from "@/components/search/SearchHome";

function renderSearch() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/search"]}>
        <SearchHome composer={<textarea aria-label="Describe the cells you need" />} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("/search with nothing asked", () => {
  it("opens like a chat: one question, a composer and examples", () => {
    renderSearch();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("What cells do you need?");
    expect(screen.getByRole("textbox", { name: "Describe the cells you need" })).toBeTruthy();
    const examples = within(screen.getByRole("list", { name: "Examples" })).getAllByRole("link");
    expect(examples.length).toBeGreaterThanOrEqual(3);
    for (const a of examples) expect(a.getAttribute("href")).toMatch(/^\/search\?/);
  });

  it("shows three points, each with live numbers and a Learn more link to its own page", async () => {
    renderSearch();
    const cards = within(screen.getByRole("list", { name: "About the search" })).getAllByRole("listitem");
    expect(cards.map((c) => c.querySelector("h2")?.textContent)).toEqual(["Fast search", "Uniform reprocessing", "AI-ready labels"]);
    const links = cards.map((c) => within(c).getByRole("link"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/docs/search", "/docs/processing", "/docs/labels"]);
    expect(links.map((a) => a.textContent?.trim())).toEqual(["Learn more", "Learn more", "Learn more"]);
    expect(await screen.findByText(/Search 111M cells/)).toBeTruthy();
    expect(screen.getByText(/2,447 human GEO studies, all from raw reads/)).toBeTruthy();
    expect(cards[2].textContent).toMatch(/94% of cells; GEO states it for 19%/);
  });

  it("uses few words", () => {
    const { container } = renderSearch();
    expect(container.textContent).not.toMatch(/research preview|Things to ask|Say as much as you like/i);
    expect(container.textContent!.split(/\s+/).length).toBeLessThan(140);
  });
});
