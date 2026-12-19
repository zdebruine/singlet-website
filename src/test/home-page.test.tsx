import { readFileSync } from "node:fs";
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
import { ASSISTANTS as HOME_ASSISTANTS } from "../pages/Home";
import Find, { activeFields } from "../pages/Find";
import { WAYS } from "../components/find/GetCells";
import { ASK, completion } from "../components/find/Clearing";
import { FILTER_GROUPS } from "../components/find/Filters";
import { FIELDS, noChoices, type Cube } from "@/lib/cube";
import { describeFields } from "@/lib/choices";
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

// The home page is four screens (owner, 2026-12-18). The first holds the ways in, in the order they matter: an AI assistant, the
// search page's own field (which changes nothing while you type and hands the description to /search on Return), then Python and
// R. Three figures follow, each drawn from the atlas's own counts when the visitor reaches it. Then the acknowledgements, the
// license and the citation.
describe("home page", () => {
  it("leads with the AI assistant: one heading, the assistants the docs cover, and the connector address", () => {
    const { container } = renderHome();
    expect([...container.querySelectorAll("h1")].map((h) => h.textContent)).toEqual(["Ask your AI assistant for cells."]);
    const apps = [...container.querySelectorAll("#get-started .hm-apps a")] as HTMLAnchorElement[];
    expect(apps.map((a) => a.textContent)).toEqual(HOME_ASSISTANTS.map((a) => a.name));
    // each to its own section of the connector docs
    expect(apps.map((a) => a.getAttribute("href"))).toEqual(["/docs/mcp#claude", "/docs/mcp#chatgpt-codex", "/docs/mcp#cursor", "/docs/mcp#copilot"]);
    for (const a of apps) expect(a.querySelector("svg")).not.toBeNull();
    expect(container.querySelector(".hm-addr")?.textContent).toMatch(/https:\/\/singlet\.bio\/mcp/);
    // the three ways in, in order
    expect([...container.querySelectorAll("#get-started .hm-way-t")].map((t) => t.textContent)).toEqual(["In your AI assistant", "In your browser", "In Python or R", "The atlas today"]);
  });

  it("holds the search page's field, and Return hands the description to the search page", () => {
    const { container, getByTestId } = renderHome();
    expect(container.querySelector(".fx.cl .hm-field .clf")).not.toBeNull();
    const boxes = container.querySelectorAll("textarea");
    expect(boxes).toHaveLength(1);
    const box = boxes[0];
    expect(box.getAttribute("placeholder") ?? box.getAttribute("aria-label")).toContain("Describe the cells you need");
    // nothing to hand over yet
    fireEvent.keyDown(box, { key: "Enter" });
    expect(container.querySelector("[data-testid=landed]")).toBeNull();
    // typing stays on the page
    fireEvent.change(box, { target: { value: "microglia in mouse brain" } });
    expect(container.querySelector("[data-testid=landed]")).toBeNull();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(getByTestId("landed").textContent).toBe("?q=microglia%20in%20mouse%20brain");
  });

  it("has a Search control for screens without a Return key", () => {
    const { container, getByTestId } = renderHome();
    const go = container.querySelector(".hm-field button.hm-go") as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(container.querySelector("textarea")!, { target: { value: "T cells in blood" } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    expect(getByTestId("landed").textContent).toBe("?q=T%20cells%20in%20blood");
  });

  it("gives the Python and R install lines, linked to the docs, and the atlas's numbers", () => {
    const { container } = renderHome();
    const code = container.querySelector(".hm-code")!;
    expect(code.textContent).toContain("pip install singlet");
    expect(code.textContent).toContain('remotes::install_github("Singlet-Bio/singlet", subdir = "r")');
    expect([...code.querySelectorAll("a.u")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Python", "/docs#install"],
      ["R", "/docs#install"],
    ]);
    const stats = [...container.querySelectorAll(".hm-stats > div")].map((d) => [d.querySelector("dt")?.textContent, d.querySelector("dd")?.textContent]);
    expect(stats.map(([t]) => t)).toEqual(["cells", "studies", "samples"]);
    for (const [, n] of stats) expect(n).toMatch(/^\d[\d,.]*M?$/);
    expect(container.textContent).not.toMatch(/counted live/i);
  });

  it("shows three figures, each under one line that says what it shows", async () => {
    const { container } = renderHome();
    const shows = [...container.querySelectorAll("section.hm-show")];
    expect(shows.map((s) => s.id)).toEqual(["cell-types", "conditions", "ages"]);
    for (const s of shows) {
      expect(s.querySelectorAll("h2")).toHaveLength(1);
      expect(s.querySelector("header p")?.textContent?.length).toBeGreaterThan(40);
    }
    await waitFor(() => expect(container.querySelector("#conditions .cn-svg")).not.toBeNull());
    await waitFor(() => expect(container.querySelector("#ages .lp-rows")).not.toBeNull());
    await waitFor(() => expect(container.querySelector("#cell-types .cw")).not.toBeNull());
  });

  it("draws the conditions that share studies, finds them by name, and searches for the one chosen", async () => {
    const { container, getByTestId } = renderHome();
    await waitFor(() => expect(container.querySelector("#conditions .cn-svg")).not.toBeNull());
    const net = container.querySelector("#conditions")!;
    const nodes = [...net.querySelectorAll("a.cn-node")];
    expect(nodes.length).toBeGreaterThan(20);
    expect(net.querySelectorAll(".cn-edges line").length).toBeGreaterThan(20);
    expect(net.querySelectorAll("a.cn-node.healthy")).toHaveLength(1);
    // every circle is a link to a search for that condition
    for (const n of nodes) expect(n.getAttribute("href")).toMatch(/^\/search\?f=1&(disease=[A-Za-z]+_\d+|perturbation_type=)/);
    // the find box lights what matches and dims the rest
    const find = net.querySelector("input.cn-find") as HTMLInputElement;
    fireEvent.change(find, { target: { value: "alzheimer" } });
    const lit = [...net.querySelectorAll("a.cn-node.on")];
    expect(lit.length).toBeGreaterThan(0);
    for (const n of lit) expect(n.getAttribute("aria-label")).toMatch(/alzheimer/i);
    expect(net.querySelectorAll("a.cn-node.off").length).toBe(nodes.length - lit.length);
    expect(net.querySelector(".cn-read")?.textContent).toMatch(/match/);
    // pointing at one reads it out
    fireEvent.focus(lit[0]);
    expect(net.querySelector(".cn-read")?.textContent).toMatch(/cells · [\d,]+ samples · [\d,]+ studies/);
    fireEvent.click(lit[0]);
    expect(getByTestId("landed").textContent).toMatch(/^\?f=1&disease=MONDO_\d+&q=/);
  });

  it("draws the donors' ages by sex, every bar a search for those cells", async () => {
    const { container } = renderHome();
    await waitFor(() => expect(container.querySelector("#ages .lp-rows")).not.toBeNull());
    const rows = [...container.querySelectorAll("#ages .lp-rows li")];
    expect(rows.length).toBeGreaterThan(5);
    // the oldest first
    expect(rows[0].querySelector(".lp-age")?.textContent).toBe("90+");
    for (const r of rows) {
      const bars = [...r.querySelectorAll("a.lp-bar")];
      expect(bars.map((b) => b.className.split(" ")[1])).toEqual(["female", "male"]);
      expect(bars[0].getAttribute("href")).toMatch(/^\/search\?f=1&sex=female&age=\d+_[\d.]+&no_age=0&q=/);
    }
    fireEvent.focus(rows[1].querySelector("a.lp-bar.male")!);
    expect(container.querySelector("#ages .lp-read")?.textContent).toMatch(/^male, 80–89 years/);
  });

  it("thanks who supported the work, in their own marks, and keeps the license and the citation", () => {
    const { container } = renderHome();
    const cite = container.querySelector("#cite")!;
    expect([...cite.querySelectorAll(".hm-orgs a.hm-logo")].map((a) => a.getAttribute("aria-label"))).toEqual(["Anthropic", "ACCESS", "Grand Valley State University", "Chan Zuckerberg Initiative"]);
    for (const img of cite.querySelectorAll(".hm-logo img")) expect(img.getAttribute("src")).toMatch(/^\/logos\/support\/[a-z-]+\.(svg|webp)$/);
    const text = cite.textContent ?? "";
    expect(text).toContain("Supported in part by Anthropic's AI for Science program.");
    // the owner's wording (2026-12-18)
    expect([...cite.querySelectorAll(".hm-orgs li p")].map((p) => p.textContent)).toEqual([
      "Supported in part by Anthropic's AI for Science program.",
      "Supported in part by NSF ACCESS Allocation BIO260157, Purdue University Cluster",
      "Supported in part by the IT Scientific Computing Team",
      "Supported in part by the Chan Zuckerberg Initiative Single-Cell Data Insights program, Cycle 3",
    ]);
    expect(text).toMatch(/CC0/);
    expect(text).toMatch(/DeBruine/);
    expect(cite.querySelector('a[href="/data-license"]')).not.toBeNull();
    expect(container.querySelector("#get-started")).not.toBeNull();
  });

  it("has no tabs, pills or preview labels", () => {
    const { container } = renderHome();
    expect(container.querySelector('main [role="tablist"], main [role="tab"], main .pill, main .site-live')).toBeNull();
    expect(container.textContent).not.toMatch(/research preview|\bbeta\b|\balpha\b|\$\d/i);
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
