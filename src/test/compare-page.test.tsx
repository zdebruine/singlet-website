// /compare (pages/Compare.tsx): the kept groups as one comparison, with the contrast builder in it. /search serves Find.tsx, which does
// not read the kept groups, so this is where the comparison panel and /contrasts' "Compare these cells" land.
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Compare from "../pages/Compare";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));

const KEY = "singlet.groups.v1";
const page = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Compare />
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("/compare", () => {
  it("says there are no groups yet and points to the recurring contrasts", () => {
    page();
    expect(screen.getByText("No groups yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Contrasts that recur across studies" })).toHaveAttribute("href", "/contrasts");
  });

  it("shows the kept groups with the contrast builder, without an Open button no page could follow", async () => {
    window.localStorage.setItem(KEY, JSON.stringify([
      { id: "a", name: "Dexamethasone", where: { perturbation_agent: "dexamethasone" }, cells: 300 },
      { id: "b", name: "Vehicle", where: { perturbation_role: "vehicle control" }, cells: 400 },
    ]));
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      return { ok: false, status: 503, json: async () => ({ error: "unavailable", message: "Cell search could not answer right now." }) };
    });
    page();
    expect(await screen.findByRole("textbox", { name: "Name of group 1" })).toHaveValue("Dexamethasone");
    expect(screen.getByRole("region", { name: "Study design" })).toBeInTheDocument();
    expect(await screen.findByText(/Dexamethasone, Vehicle could not be counted right now/)).toBeInTheDocument();
    expect(await screen.findByText(/The design check is not available right now/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Open / })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Vehicle" })).toBeInTheDocument();
    expect(urls.some((u) => u.includes("/api/cells/contrast"))).toBe(true);
  });

  it("is routed, served by the app shell, and is where /contrasts sends a comparison", () => {
    expect(fs.readFileSync("src/App.tsx", "utf8")).toContain('path="/compare"');
    expect(fs.readFileSync("public/_redirects", "utf8")).toMatch(/^\/compare\s+\/spa\s+200$/m);
    // "Compare these cells" opens the contrast on /search; "Check the design" keeps the two sides as groups and opens /compare
    const page = fs.readFileSync("src/pages/RecurringContrasts.tsx", "utf8");
    expect(page).toContain('navigate("/compare")');
    expect(page).toContain("Check the design");
  });
});
