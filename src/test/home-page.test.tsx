import { readFileSync } from "node:fs";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { seedLandingQueries } from "@/lib/snapshot";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, loading: false, openSignIn: () => undefined }) }));
vi.mock("@/components/auth/AccountMenu", () => ({ AccountMenu: () => null }));

import Index from "../pages/Index";
import Find, { activeFields } from "../pages/Find";
import { FIELDS, noChoices, type Cube } from "@/lib/cube";
import { describeFields } from "@/lib/choices";
import { FIGURE_LABELS } from "@/components/landing/AtlasFigure";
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

// The home page (UX review, 2026-12-15, round 6): two screens. One line of promise, one box, three questions to try, beside the atlas
// by cell type (a wheel) or by any other label it standardizes (all tagged), each in its own form; then three numbers, where the cells
// go, with the assistants' and languages' marks, and the citation. A question, or a click on a value, lands on /search.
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

  it("tags every standardized label and draws each in its own form; hovering reads a value out, a click asks for it", async () => {
    // reduced motion draws the figure in place at once; the sweep would race waitFor on a slow runner
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...mm(q), matches: q.includes("prefers-reduced-motion") })) as typeof window.matchMedia;
    onTestFinished(() => { window.matchMedia = mm; });
    const { container, getByTestId } = renderHome();
    expect(container.querySelector(".hp-eyebrow")).toBeNull();
    // cell type: the wheel of its tree
    await waitFor(() => expect(container.querySelectorAll(".cw-arc").length).toBeGreaterThan(100));
    expect(container.querySelector(".cw-mid")?.textContent).toMatch(/^\d+(\.\d)?Mhuman cellsby cell type$/);
    // a tag for every field the search page filters on, with age and year; none hidden behind a menu
    const tags = [...container.querySelectorAll('[role="tablist"][aria-label="Show the atlas by"] [role="tab"]')] as HTMLButtonElement[];
    expect(tags.map((t) => t.textContent)).toEqual(FIGURE_LABELS.map((l) => l.name));
    expect(new Set(tags.map((t) => t.textContent))).toEqual(new Set([...FIELDS.map((f) => f.title), "Age", "Year"]));
    const tag = (name: string) => tags.find((t) => t.textContent === name)!;
    // many values: ranked bars, the rest on one line
    fireEvent.click(tag("Tissue"));
    expect(tag("Tissue").getAttribute("aria-selected")).toBe("true");
    const read = () => container.querySelector(".af-read")?.textContent;
    expect(read()).toMatch(/^[\d.]+Mcells by tissue · [\d.]+M not recorded$/);
    const bars = [...container.querySelectorAll(".af-bars a")] as HTMLAnchorElement[];
    expect(bars.length).toBe(10);
    expect(bars[0].querySelector(".af-n")?.textContent).toBe("blood");
    expect(container.querySelector(".af-bars .af-rest")?.textContent).toMatch(/^\d+ more/);
    fireEvent.pointerEnter(bars[0]);
    expect(read()).toMatch(/^blood[\d.]+M cells · [\d.]+% of [\d.]+M$/);
    // values in order: columns
    fireEvent.click(tag("Age"));
    expect(container.querySelectorAll(".af-cols li").length).toBeGreaterThanOrEqual(10);
    expect(container.querySelector(".af-cols .af-n")?.textContent).toBe("before birth");
    // a few values: one bar split into them
    fireEvent.click(tag("Sex"));
    expect([...container.querySelectorAll(".af-legend span")].map((x) => x.textContent)).toEqual(["male", "female", "ambiguous"]);
    expect(container.querySelectorAll(".af-seg a")).toHaveLength(3);
    // a click asks the search page
    fireEvent.click(tag("Tissue"));
    fireEvent.click(container.querySelector(".af-bars a")!);
    expect(getByTestId("landed").textContent).toBe("?q=cells%20from%20blood");
  });

  it("shows the atlas's numbers, live, and few words", () => {
    const { container } = renderHome();
    const stats = [...container.querySelectorAll(".hp-stats-row > div")].map((d) => [d.querySelector("dt")?.textContent, d.querySelector("dd")?.textContent]);
    expect(stats.map(([t]) => t)).toEqual(["cells", "studies", "samples"]);
    for (const [, n] of stats) expect(n).toMatch(/^\d[\d,.]*M?$/);
    // the words a visitor reads (the figure's list for screen readers aside)
    const main = container.querySelector("main")!.cloneNode(true) as HTMLElement;
    main.querySelectorAll(".sr-only").forEach((e) => e.remove());
    const words = (main.textContent ?? "").split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThan(300);
  });

  it("names where the cells go, with the assistants and languages", () => {
    const { container } = renderHome();
    const names = [...container.querySelectorAll('ul[aria-label="Works with"] li')].map((s) => s.textContent);
    expect(container.querySelectorAll(".hp-way-marks svg").length).toBeGreaterThanOrEqual(7);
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
// example to try (a different one on each visit, owner 2026-12-14), every field listed and folded, cell type open from the build's
// counts, a search's fields first and open (owner 2026-12-15), and a footer with the licenses and the credit only (no counts).
describe("search page", () => {
  it("opens on the prompt and one example, with no AI toggle or keyword mode", () => {
    localStorage.clear();
    const { container } = renderSearch();
    // a chat box: two lines tall to start (it grows as you type)
    expect(container.querySelector('textarea[aria-label="Describe the cells you need"]')?.getAttribute("rows")).toBe("2");
    const tries = [...container.querySelectorAll(".said .try a")].map((a) => a.textContent);
    expect(tries).toHaveLength(1);
    // the next visit offers another example
    const again = renderSearch().container.querySelector(".said .try a")?.textContent;
    expect(again).not.toBe(tries[0]);
    expect(container.querySelector(".aitog")).toBeNull();
    expect(container.querySelector(".top")?.textContent).not.toMatch(/research preview|preview|\bAI\b|keyword/i);
    expect(container.textContent).not.toMatch(/research preview|keyword/i);
  });

  it("lists every field folded to a line that says what is set, cell type open, with no way to hide fields", () => {
    const { container } = renderSearch();
    const heads = () => [...container.querySelectorAll(".side .p h3.fh button")] as HTMLButtonElement[];
    const head = (t: string) => heads().find((h) => h.querySelector(".ft")?.textContent === t);
    for (const t of ["Cell type", "Tissue", "Disease", "Species", "Sex", "Age and stage", "Ancestry", "Donor", "Assay", "Year"]) expect(head(t), t).toBeDefined();
    // organs are the top level of Tissue, versions sit under their assay, and age is the chart over the stages
    for (const t of ["Organ", "Age", "Development stage", "Assay family", "Chemistry"]) expect(head(t), t).toBeUndefined();
    expect(heads().length).toBe(19);
    expect(heads()[0].querySelector(".ft")?.textContent).toBe("Cell type");
    expect(heads().filter((h) => h.getAttribute("aria-expanded") === "true")).toHaveLength(1);
    expect(container.querySelector("button.morefields")).toBeNull();
    expect(container.querySelector(".headline .n")?.textContent).toMatch(/^\d{1,3}(,\d{3}){2,}$/);
    // cell type opens first, drawn from the build's counts; the others say "any" until something is set
    expect(head("Cell type")!.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelectorAll(".bars .r").length).toBeGreaterThan(5);
    expect(head("Tissue")!.getAttribute("aria-expanded")).toBe("false");
    // unset fields still announce it, and add their coverage after it
    expect(head("Tissue")!.querySelector(".fs")?.textContent).toMatch(/^any( \u00b7 recorded for .+ of cells)?$/);
    const before = container.querySelectorAll(".bars .r").length;
    fireEvent.click(head("Tissue")!);
    expect(head("Tissue")!.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelectorAll(".bars .r").length).toBeGreaterThan(before);
    // counts in at most four characters, the exact number on hover
    for (const v of container.querySelectorAll(".bars .r .v")) expect((v.textContent ?? "").length).toBeLessThanOrEqual(4);
    // studies a page at a time
    expect(container.querySelectorAll(".studies tbody tr").length).toBe(25);
    expect(container.textContent).not.toMatch(/\bonly\b/);
  });

  it("offers three ways to get the cells, each a title and its logos; the chosen one says what it gives and needs", () => {
    const { container } = renderSearch();
    const ways = [...container.querySelectorAll(".get .way")];
    expect(ways.map((w) => w.querySelector(".wt .long")?.textContent)).toEqual(["Download a file", "Ask your AI assistant", "Load in Python or R"]);
    // the narrow panel beside the studies uses the short names
    expect(ways.map((w) => w.querySelector(".wt .short")?.textContent)).toEqual(["Download", "AI assistant", "Python or R"]);
    expect(container.querySelector(".get .way .wb")).toBeNull();
    expect(container.textContent).not.toMatch(/Best for/);
    expect(ways.map((w) => w.querySelectorAll(".wi img").length)).toEqual([0, 4, 2]);
    const intro = container.querySelectorAll(".get .wayi");
    expect(intro).toHaveLength(1);
    expect(intro[0].textContent?.length).toBeGreaterThan(30);
    expect(intro[0].querySelector(".wn")?.textContent).toMatch(/Free/);
  });

  it("puts the count straight over the studies, with a bar that jumps to each part on a phone", () => {
    const { container } = renderSearch();
    expect(container.querySelector(".studies h3")).toBeNull();
    expect(container.querySelector(".studies th.acc")?.textContent).toMatch(/^Study/);
    const jump = [...container.querySelectorAll('nav.jump[aria-label="On this page"] button')].map((b) => b.textContent);
    expect(jump).toHaveLength(3);
    expect(jump[0]).toBe("Fields");
    expect(jump[1]).toMatch(/^Studies · [\d,]+$/);
    expect(jump[2]).toBe("Get cells");
  });

  it("says what a search set, field by field, for its chips", () => {
    const cube = { w: { sexes: ["male", "female", "ambiguous"], cell_types: [], ancestries: [], terms: {}, vocab: {} }, ctParent: [], nStudies: 40, groupsOf: () => [], id: () => null, label: (_f: string, k: number) => ["male", "female", "ambiguous"][k] } as unknown as Cube;
    const c = noChoices();
    c.out.sex = new Set([0, 2]);
    c.year = [2019, 2022];
    c.studies = new Set([3]);
    expect(describeFields(cube, c)).toEqual([
      { key: "sex", title: "Sex", text: "female" },
      { key: "year", title: "Year", text: "2019–2022" },
      { key: "studies", title: "Studies", text: "39 of 40" },
    ]);
  });

  it("knows which fields a search set, in the column's order", () => {
    const c = noChoices();
    expect(activeFields(c)).toEqual([]);
    c.out.disease = new Set([1]);
    c.out.cell_type = new Set([2]);
    c.year = [2019, 2022];
    c.age = [20, 60];
    expect(activeFields(c)).toEqual(["cell_type", "disease", "age", "year"]);
  });

  it("says when the atlas cannot load", async () => {
    const { findByText } = renderSearch();
    expect(await findByText(/The atlas did not load/, undefined, { timeout: 5000 })).not.toBeNull();
  });

  it("is a page of the site: one heading, its header and footer, and a link past them", () => {
    const { container } = renderSearch();
    expect([...container.querySelectorAll("h1")].map((h) => h.textContent)).toEqual(["Search cells"]);
    expect(container.querySelector('a[href="#found"]')).not.toBeNull();
    expect(container.querySelector("#found")).not.toBeNull();
    const src = readFileSync("src/pages/Find.tsx", "utf8");
    expect(src).toMatch(/<Navbar \/>/);
    expect(src).toMatch(/<Footer \/>/);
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
