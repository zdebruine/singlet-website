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
import { WAYS } from "../components/find/GetCells";
import { ASK, completion } from "../components/find/Clearing";
import { FILTER_GROUPS } from "../components/find/Filters";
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
    // a tag for every field the search page filters on but the three about the study and file, with age and year; none hidden behind a menu
    const tags = [...container.querySelectorAll('[role="tablist"][aria-label="Show the atlas by"] [role="tab"]')] as HTMLButtonElement[];
    expect(tags.map((t) => t.textContent)).toEqual(FIGURE_LABELS.map((l) => l.name));
    expect(new Set(tags.map((t) => t.textContent))).toEqual(new Set([...FIELDS.filter((f) => !["sample_size", "publication", "also_in"].includes(f.key)).map((f) => f.title), "Age", "Year"]));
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

// The search page: the prompt (read by AI, never said above the filters), one example to try (a different one on each visit, owner
// 2026-12-14), a bar of filters with nothing set, the count with three ways to take the cells, and the studies in a table whose columns
// the visitor picks (owner 2026-12-16).
describe("search page", () => {
  it("opens on the field alone, with no AI toggle, keyword mode or example link", () => {
    localStorage.clear();
    const { container } = renderSearch();
    // one line tall to start; it grows as you type
    const box = container.querySelector('textarea[aria-label^="Describe the cells you need"]');
    expect(box?.getAttribute("rows")).toBe("1");
    expect(container.querySelector(".band.empty .clf.big")).not.toBeNull();
    expect(container.querySelector(".band")?.textContent).toMatch(/do not change until you press Return/);
    expect(container.querySelector(".band a")).toBeNull();
    expect(container.querySelector(".clf")?.textContent).not.toMatch(/\bAI\b/);
    expect(container.textContent).not.toMatch(/research preview|keyword/i);
  });

  it("asks for one or more groups, and lists studies as rows that open the study", () => {
    const { container } = renderSearch();
    expect(container.querySelector("textarea")?.getAttribute("placeholder")).toBe(ASK);
    expect(container.textContent).not.toMatch(/Your description/);
    // no caret that opens a study's samples in place
    expect(container.querySelector(".tw .car, .kidrow")).toBeNull();
    const row = container.querySelector<HTMLTableRowElement>(".tw tbody tr.srow");
    if (row) expect(row.tabIndex).toBe(0);
    // every column head sorts
    for (const th of container.querySelectorAll(".tw thead th:not(.sck)")) expect(th.querySelector("button")).not.toBeNull();
  });

  it("changes nothing while typing: the field only finishes words", () => {
    expect(completion("microglia from the hum", ["human", "Homo sapiens"])).toBe("an");
    expect(completion("T cells from lu", ["lung", "lymph node"])).toBe("ng");
    expect(completion("brain ", ["brain"])).toBe("");
    const { container } = renderSearch();
    const before = container.querySelector(".strip .n")?.textContent;
    fireEvent.change(container.querySelector("textarea")!, { target: { value: "microglia from the brain" } });
    expect(container.querySelector(".strip .n")?.textContent).toBe(before);
    expect(container.querySelector(".readas")).toBeNull();
  });

  it("lists every filter in the rail, grouped, with nothing set and no pills", () => {
    const { container } = renderSearch();
    expect([...container.querySelectorAll(".rail .rg h3")].map((h) => h.textContent)).toEqual(FILTER_GROUPS.map((g) => g.title));
    const names = [...container.querySelectorAll(".rail .rfn")].map((b) => b.textContent);
    expect(names.slice(0, 3)).toEqual(["Species", "Disease", "Donor status"]);
    expect(names).toContain("Cell type");
    expect(container.querySelector(".rail .rf.on")).toBeNull();
    expect(container.querySelector(".pill")).toBeNull();
    expect(container.querySelector(".strip .n")?.textContent).toMatch(/^\d{1,3}(,\d{3}){2,}$/);
    // the values come with the atlas: a filter opened before it says so, in the rail and not over the studies
    fireEvent.click([...container.querySelectorAll(".rail .rfn")].find((b) => b.textContent === "Tissue")!);
    expect(container.querySelector(".rail .rf.open")?.textContent).toMatch(/Loading the values/);
    expect(container.querySelector(".fpop")).toBeNull();
  });

  it("names each way to take the cells as a plain link, and says what it is", () => {
    const { container } = renderSearch();
    const ways = [...container.querySelectorAll(".get .way")].slice(0, 3);
    expect(ways.map((w) => w.textContent)).toEqual(["Download a file", "Analyze with AI", "Load in Python or R"]);
    for (const w of ways) expect(w.getAttribute("title")?.length).toBeGreaterThan(10);
    for (const w of WAYS) {
      expect(w.body.length).toBeGreaterThan(60);
      expect(w.need).toMatch(/^Free/);
    }
  });

  it("lists the studies a page at a time, with columns to pick and sort by", () => {
    localStorage.clear();
    const { container } = renderSearch();
    expect(container.querySelectorAll(".studies tbody tr").length).toBe(25);
    const heads = () => [...container.querySelectorAll(".studies thead th")].map((h) => h.textContent);
    expect(heads()).toEqual(["Keep", "Study", "Title", "Tissue", "Disease", "Assay", "Samples", "Cells"]);
    expect(container.querySelector('.studies th[aria-sort="descending"]')?.textContent).toBe("Cells");
    fireEvent.click([...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Columns")!);
    const boxes = [...container.querySelectorAll(".menu label")];
    expect(boxes.length).toBeGreaterThan(20);
    fireEvent.click(boxes.find((b) => b.textContent === "Year")!.querySelector("input")!);
    expect(heads()).toContain("Year");
    // the choice is kept for the next visit
    expect(JSON.parse(localStorage.getItem("singlet:find:columns")!)).toContain("year");
    localStorage.clear();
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
    expect(await findByText(/The atlas did not load/, undefined, { timeout: 12_000 })).not.toBeNull();
  }, 15_000);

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
    expect(panel()).toMatch(/96\.7%/);
    fireEvent.click(tab("Tissue"));
    expect(panel()).toMatch(/not been benchmarked/);
  });
});
