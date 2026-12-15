import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { seedLandingQueries } from "@/lib/snapshot";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, loading: false, openSignIn: () => undefined }) }));
vi.mock("@/components/auth/AccountMenu", () => ({ AccountMenu: () => null }));

import Index from "../pages/Index";
import Find from "../pages/Find";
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

function renderAt(el: React.ReactElement) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{el}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const renderSearch = () => renderAt(<Find />);

/** Where a link or the question box went: /search shows its own query string. */
function Landed() {
  const { search } = useLocation();
  return <p data-testid="landed">{search}</p>;
}

function renderHome() {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seedLandingQueries(qc);
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<Index />} />
          <Route path="/search" element={<Landed />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// The home page (UX proposal, 2026-12-15): one line of promise, one box, three questions to try, the atlas's human cells by cell
// type; four numbers; where the cells go, with the assistants' and languages' marks; the citation. A question lands on /search.
describe("home page", () => {
  it("opens on one heading and one box, and a question lands on the search page", () => {
    const { container, getByTestId } = renderHome();
    expect([...container.querySelectorAll("h1")].map((h) => h.textContent)).toEqual(["Ask for cells."]);
    const box = container.querySelector("textarea#ask") as HTMLTextAreaElement;
    expect(box).not.toBeNull();
    expect(container.querySelector("button[type=submit]")?.hasAttribute("disabled")).toBe(true);
    fireEvent.change(box, { target: { value: "microglia in mouse brain" } });
    fireEvent.submit(box.closest("form")!);
    expect(getByTestId("landed").textContent).toBe("?q=microglia%20in%20mouse%20brain");
  });

  it("offers three questions to try, each a search", () => {
    const { container } = renderHome();
    const tries = [...container.querySelectorAll("a.hp-try-q")] as HTMLAnchorElement[];
    expect(tries).toHaveLength(3);
    for (const a of tries) expect(a.getAttribute("href")).toMatch(/^\/search\?q=/);
  });

  it("draws the atlas's cells by cell type, every type a search", async () => {
    const { container } = renderHome();
    await waitFor(() => expect(container.querySelectorAll(".cw-arc").length).toBeGreaterThan(50));
    const names = [...container.querySelectorAll(".cw-names a")] as HTMLAnchorElement[];
    expect(names.map((a) => a.querySelector("span")?.textContent)).toContain("hematopoietic cell");
    for (const a of names) expect(a.getAttribute("href")).toMatch(/^\/search\?q=/);
    expect(container.querySelector(".cw-mid")?.textContent).toMatch(/^\d+(\.\d)?Mhuman cells/);
    // hovering a type reads out its cells
    fireEvent.pointerEnter(names[0]);
    expect(container.querySelector(".cw-mid")?.textContent).toMatch(/cells.*% of the atlas/);
  });

  it("shows the atlas's numbers, live, and few words", () => {
    const { container } = renderHome();
    const stats = [...container.querySelectorAll(".hp-stats-row > div")].map((d) => [d.querySelector("dt")?.textContent, d.querySelector("dd")?.textContent]);
    expect(stats.map(([t]) => t)).toEqual(["cells", "studies", "samples", "pipeline, for every study"]);
    for (const [, n] of stats) expect(n).toMatch(/^\d[\d,.]*M?$/);
    const words = (container.querySelector("main")?.textContent ?? "").split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThan(300);
  });

  it("names where the cells go, with the assistants and languages", () => {
    const { container } = renderHome();
    const names = [...container.querySelectorAll(".hp-logos li span")].map((s) => s.textContent);
    for (const n of ["Claude", "ChatGPT", "Gemini", "Cursor", "Python", "R"]) expect(names).toContain(n);
    expect(container.querySelector("#get-started")?.textContent).toMatch(/https:\/\/singlet\.bio\/mcp/);
    expect(container.querySelector("#get-started")?.textContent).toMatch(/pip install singlet/);
  });

  it("keeps the anchors the navbar and footer link to, and says how to cite it", () => {
    const { container } = renderHome();
    expect(container.querySelector("#get-started")).not.toBeNull();
    const cite = container.querySelector("#cite")?.textContent ?? "";
    expect(cite).toMatch(/DeBruine/);
    expect(cite).toMatch(/singlet\.bio/);
    expect(container.textContent).not.toMatch(/research preview|keyword|\$\d/i);
  });
});

// The search page is the atlas explorer: every cell checked to start, the prompt (read by AI, never said above the panels), one
// example to try (a different one on each visit, owner 2026-12-14), the six fields most questions use drawn at once from the
// build's counts with the rest one click away, and a footer with the licenses and the credit only (no counts).
describe("search page", () => {
  it("opens on the prompt and one example, with no AI toggle or keyword mode", () => {
    localStorage.clear();
    const { container } = renderSearch();
    expect(container.querySelector('textarea[aria-label="Describe the cells you need"]')).not.toBeNull();
    const tries = [...container.querySelectorAll(".said .try a")].map((a) => a.textContent);
    expect(tries).toHaveLength(1);
    // the next visit offers another example
    const again = renderSearch().container.querySelector(".said .try a")?.textContent;
    expect(again).not.toBe(tries[0]);
    expect(container.querySelector(".aitog")).toBeNull();
    expect(container.querySelector(".top")?.textContent).not.toMatch(/research preview|preview|\bAI\b|keyword/i);
    expect(container.textContent).not.toMatch(/research preview|keyword/i);
  });

  it("folds every field to a line that says what is set, cell type open, the rest on request", () => {
    const { container } = renderSearch();
    const heads = () => [...container.querySelectorAll(".side .p h3.fh button")] as HTMLButtonElement[];
    const head = (t: string) => heads().find((h) => h.querySelector(".ft")?.textContent === t);
    for (const t of ["Cell type", "Tissue", "Disease", "Species", "Sex", "Age"]) expect(head(t)).toBeDefined();
    expect(head("Ancestry")).toBeUndefined();
    expect(container.querySelector(".headline .n")?.textContent).toMatch(/^\d{1,3}(,\d{3}){2,}$/);
    // cell type opens first, drawn from the build's counts; the others say "any" until something is set
    expect(head("Cell type")!.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelectorAll(".bars .r").length).toBeGreaterThan(5);
    expect(head("Tissue")!.getAttribute("aria-expanded")).toBe("false");
    expect(head("Tissue")!.querySelector(".fs")?.textContent).toBe("any");
    const before = container.querySelectorAll(".bars .r").length;
    fireEvent.click(head("Tissue")!);
    expect(head("Tissue")!.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelectorAll(".bars .r").length).toBeGreaterThan(before);
    // counts in at most four characters, the exact number on hover
    for (const v of container.querySelectorAll(".bars .r .v")) expect((v.textContent ?? "").length).toBeLessThanOrEqual(4);
    // studies a page at a time
    expect(container.querySelectorAll(".studies tbody tr").length).toBe(25);
    expect(container.textContent).not.toMatch(/\bonly\b/);
    const more = container.querySelector("button.morefields") as HTMLButtonElement;
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(head("Ancestry")).toBeDefined();
  });

  it("offers three ways to get the cells, each saying who it suits; the chosen one says what it gives and needs", () => {
    const { container } = renderSearch();
    const ways = [...container.querySelectorAll(".get .way")];
    expect(ways.map((w) => w.querySelector(".wt")?.textContent)).toEqual(["Download a file", "Ask your AI assistant", "Load in Python or R"]);
    for (const w of ways) expect(w.querySelector(".wb")?.textContent).toMatch(/^Best for /);
    const intro = container.querySelectorAll(".get .wayi");
    expect(intro).toHaveLength(1);
    expect(intro[0].textContent?.length).toBeGreaterThan(30);
    expect(intro[0].querySelector(".wn")?.textContent).toMatch(/Free/);
  });

  it("says when the atlas cannot load", async () => {
    const { findByText } = renderSearch();
    expect(await findByText(/The atlas did not load/, undefined, { timeout: 5000 })).not.toBeNull();
  });

  it("credits the DeBruine Lab in a footer without counts", () => {
    const { container } = renderSearch();
    const foot = container.querySelector(".foot")?.textContent ?? "";
    expect(foot).toMatch(/Data CC0/);
    expect(foot).toMatch(/Code MIT/);
    expect(foot).toMatch(/developed and maintained by the DeBruine Lab, Grand Valley State University/);
    expect(foot).toMatch(/Cite/);
    expect(foot).toMatch(/GitHub/);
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
