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
/** A figure is fetched when its section mounts; under a full test run that can take a few seconds. */
const FIGURE_WAIT = { timeout: 10000 };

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
    // no labels beside the rows (owner, 2026-12-18): the assistants, the field, then the languages, one under another
    expect(container.querySelector(".hm-way-t")).toBeNull();
    expect([...container.querySelectorAll("#get-started .hm-hero-in > *")].map((e) => e.className)).toEqual(["hm-ai", "hm-field", "hm-code"]);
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

  it("gives the Python and R install lines under their logos, linked to the docs", () => {
    const { container } = renderHome();
    const rows = [...container.querySelectorAll(".hm-code li")];
    expect(rows.map((r) => [r.querySelector("a")?.textContent, r.querySelector("a")?.getAttribute("href"), r.querySelector("a img")?.getAttribute("src"), r.querySelector("code")?.textContent])).toEqual([
      ["Python", "/docs#install", "/logos/python.png", "pip install singlet"],
      ["R", "/docs#install", "/logos/r.png", 'remotes::install_github("Singlet-Bio/singlet", subdir = "r")'],
    ]);
    expect(container.textContent).not.toMatch(/counted live/i);
  });

  it("gives each of the atlas's three numbers its own section, as that section's headline", async () => {
    const { container } = renderHome();
    const shows = [...container.querySelectorAll("section.hm-show")];
    expect(shows.map((s) => [s.id, s.querySelector(".hm-num span")?.textContent])).toEqual([
      ["cell-types", "cells"],
      ["studies", "studies"],
      ["design", "samples"],
    ]);
    for (const s of shows) {
      expect(s.querySelector(".hm-num b")?.textContent).toMatch(/^\d[\d,.]*M?$/);
      expect(s.querySelectorAll("h2")).toHaveLength(1);
      expect(s.querySelector("header div p")).toBeNull();
    }
    // the first screen no longer holds them
    expect(container.querySelector("#get-started .hm-stats")).toBeNull();
    await waitFor(() => expect(container.querySelector("#studies .sf-svg")).not.toBeNull(), FIGURE_WAIT);
    await waitFor(() => expect(container.querySelector("#design .xb-sheet")).not.toBeNull(), FIGURE_WAIT);
    await waitFor(() => expect(container.querySelector("#cell-types .cw")).not.toBeNull(), FIGURE_WAIT);
    // the two figures after the wheel have no controls: nothing to check, type or submit
    expect(container.querySelector("#studies input, #design input")).toBeNull();
    expect(container.querySelector("#studies button")).toBeNull();
  });

  it("splits the studies a step at a time, keeps what is selected whatever is pointed at, and hands the selection to the search page", async () => {
    const { container, getByTestId } = renderHome();
    await waitFor(() => expect(container.querySelector("#studies .sf-svg")).not.toBeNull(), FIGURE_WAIT);
    const sec = container.querySelector("#studies")!;
    // the headline stays the atlas's own number whatever is pointed at
    expect(sec.querySelector(".hm-num span")?.textContent).toBe("studies");
    const bands = () => [...sec.querySelectorAll("a.sf-band")] as unknown as HTMLAnchorElement[];
    const band = (label: string) => bands().find((a) => (a.getAttribute("aria-label") ?? "").startsWith(`${label}, `))!;
    const count = (label: string) => Number(band(label).getAttribute("aria-label")!.match(/, ([\d,]+) stud/)![1].replace(/,/g, ""));
    const read = () => sec.querySelector(".sd-read")?.textContent ?? "";
    const go = () => sec.querySelector(".sf-go")?.getAttribute("href");
    // at rest: the origins, and the largest one's organs flowing out of it; nothing is kept, and no selection is read out
    expect(band("origin: tissue")).toBeTruthy();
    expect(band("organ: brain")).toBeTruthy();
    expect(band("origin: origin not stated").getAttribute("class")).toContain("none");
    expect(sec.querySelector("a.sf-band.kept, a.sf-band.dim, .sf-go")).toBeNull();
    expect(read()).toMatch(/^Studies by originthen by organ, sex, ancestry and disease/);
    for (const a of bands()) expect(a.getAttribute("href")).toMatch(/^\/search\?f=1&(not\.)?sample_source=[^&]+(&(not\.)?tissue_general=[^&]+)?$/);
    // pointing at a band draws its split and reads it out, with the search for it; nothing is kept by pointing
    const tissueBrain = count("organ: brain");
    fireEvent.focus(band("origin: organoid"));
    expect(read()).toMatch(/^organoid[\d,]+ studies · [\d.]+M cellsSearch these cells$/);
    expect(count("organ: brain")).toBeLessThan(tissueBrain);
    expect(go()).toBe("/search?f=1&sample_source=organoid");
    expect(sec.querySelector("a.sf-band.kept")).toBeNull();
    // selecting keeps a band; a second band of the same column joins it, and the next column is of both together
    fireEvent.click(band("origin: tissue"));
    expect(band("origin: tissue").getAttribute("class")).toContain("kept");
    expect(count("organ: brain")).toBe(tissueBrain);
    fireEvent.click(band("origin: organoid"));
    expect(sec.querySelectorAll("a.sf-band.kept")).toHaveLength(2);
    expect(count("organ: brain")).toBeGreaterThan(tissueBrain);
    expect(read()).toMatch(/^tissue \+ organoid[\d,]+ studies · [\d.]+M cellsSearch these cellsStart over$/);
    expect(go()).toBe("/search?f=1&sample_source=tissue*organoid");
    // what is kept does not move when another band of a kept column is pointed at
    const both = count("organ: brain");
    fireEvent.focus(band("origin: cell line"));
    expect(sec.querySelectorAll("a.sf-band.kept")).toHaveLength(2);
    expect(count("organ: brain")).toBe(both);
    expect(read()).toMatch(/^tissue \+ organoid/);
    // pointing looks past the last column kept, and selecting there keeps the next level
    fireEvent.focus(band("organ: brain"));
    expect(read()).toMatch(/^tissue \+ organoid›brain/);
    expect(band("sex: female")).toBeTruthy();
    fireEvent.click(band("organ: brain"));
    fireEvent.click(band("sex: female"));
    expect(sec.querySelectorAll("a.sf-band.kept")).toHaveLength(4);
    expect(go()).toBe("/search?f=1&sample_source=tissue*organoid&tissue_general=UBERON_0000955&sex=female");
    // selecting a kept band again lets it go, and the levels after it follow what is left
    fireEvent.click(band("origin: organoid"));
    expect(read()).toMatch(/^tissue›brain›female/);
    expect(go()).toBe("/search?f=1&sample_source=tissue&tissue_general=UBERON_0000955&sex=female");
    // the names in the line lead back
    fireEvent.click([...sec.querySelectorAll(".sf-crumbs button")].find((b) => b.textContent === "brain")!);
    expect(read()).toMatch(/^tissue›brain\d+ studies/);
    expect(sec.querySelectorAll("a.sf-band.kept")).toHaveLength(2);
    fireEvent.click([...sec.querySelectorAll(".sd-read button")].find((b) => b.textContent === "Start over")!);
    expect(sec.querySelector("a.sf-band.kept")).toBeNull();
    // a band of the last column is the search, for everything kept and the band
    for (const label of ["origin: tissue", "organ: brain", "sex: female", "ancestry: European"]) fireEvent.click(band(label));
    fireEvent.click(band("disease: healthy"));
    expect(getByTestId("landed").textContent).toBe("?f=1&sample_source=tissue&tissue_general=UBERON_0000955&sex=female&ancestry=HANCESTRO_0005&disease=PATO_0000461");
  }, 30000);

  it("says a band's name under it when the name beside it is cut or left out", async () => {
    const { container } = renderHome();
    await waitFor(() => expect(container.querySelector("#studies .sf-svg")).not.toBeNull(), FIGURE_WAIT);
    const sec = container.querySelector("#studies")!;
    const band = (label: string) => ([...sec.querySelectorAll("a.sf-band")] as unknown as HTMLAnchorElement[]).find((a) => (a.getAttribute("aria-label") ?? "").startsWith(`${label}, `))!;
    expect(sec.querySelector(".sf-tip")).toBeNull();
    // a name written in full needs no second saying
    fireEvent.focus(band("origin: tissue"));
    expect(sec.querySelector(".sf-tip")).toBeNull();
    for (const label of ["origin: tissue", "organ: brain", "sex: female", "ancestry: European"]) fireEvent.click(band(label));
    const cut = ([...sec.querySelectorAll("a.sf-band")] as unknown as HTMLAnchorElement[]).find((a) => /^disease: /.test(a.getAttribute("aria-label") ?? "") && /…/.test(a.querySelector("text")?.textContent ?? ""))!;
    expect(cut).toBeTruthy();
    fireEvent.focus(cut);
    const full = cut.getAttribute("aria-label")!.replace(/^disease: /, "").replace(/, (\d+ stud\w+)$/, "$1");
    expect(sec.querySelector(".sf-tip")?.textContent).toBe(full);
    fireEvent.blur(cut);
    expect(sec.querySelector(".sf-tip")).toBeNull();
  }, 30000);

  it("sets up an experiment by selecting: a baseline, arms that change one variable, their sample sizes, and the search for the groups", async () => {
    const { container, getByTestId } = renderHome();
    await waitFor(() => expect(container.querySelector("#design .xb-sheet")).not.toBeNull(), FIGURE_WAIT);
    const sec = container.querySelector("#design")!;
    expect(sec.querySelector(".hm-num span")?.textContent).toBe("samples");
    const read = () => sec.querySelector(".sd-read")?.textContent ?? "";
    const go = () => decodeURIComponent(sec.querySelector(".xb-go")?.getAttribute("href") ?? "");
    const heads = () => [...sec.querySelectorAll(".xb-sheet thead th")].map((th) => th.textContent?.replace("×", "").trim());
    const row = (title: string) => [...sec.querySelectorAll(".xb-sheet tbody tr")].find((tr) => tr.querySelector("th")?.textContent === title)!;
    const cells = (title: string) => [...row(title).querySelectorAll("td")].map((td) => td.textContent);
    const foot = (k: string) => [...sec.querySelectorAll(`.xb-sheet tfoot tr.xb-${k} td`)].map((td) => td.textContent).filter(Boolean);
    const press = (el: Element | null | undefined) => fireEvent.click(el!);
    const inList = (label: string) => [...sec.querySelectorAll(".xb-list button")].find((b) => b.querySelector(".xb-name")?.textContent === label) as HTMLButtonElement;
    const text = (label: string, within: Element = sec) => [...within.querySelectorAll("button")].find((b) => b.textContent === label)!;
    // at rest: an example, healthy lung tissue against idiopathic pulmonary fibrosis, read as a sheet
    expect(read()).toMatch(/^lung · tissue · healthyagainst idiopathic pulmonary fibrosisSearch these groupsStart your own$/);
    expect(heads()).toEqual(["varying disease", "Baseline", "Arm 1", ""]);
    expect([...sec.querySelectorAll(".xb-sheet tbody th")].map((th) => th.textContent)).toEqual(["organ", "origin", "disease", "sex", "ancestry", "treatment", "cells or nuclei", "assay"]);
    expect(cells("organ")).toEqual(["lung", "lung", "vary"]);
    expect(cells("disease")).toEqual(["healthy", "idiopathic pulmonary fibrosis", "vary"]);
    expect(cells("sex")).toEqual(["any", "any", "vary"]);
    // what varies is marked, what is held is repeated quietly
    expect(row("disease").getAttribute("class")).toContain("varied");
    expect(row("disease").querySelector("td.changed")).not.toBeNull();
    expect(row("organ").querySelector("td.same")).not.toBeNull();
    // every group says its samples, cells and studies, and none is empty
    for (const k of ["samples", "cells", "studies"]) expect(foot(k)).toHaveLength(2);
    for (const n of foot("samples")) expect(Number(n!.replace(/,/g, ""))).toBeGreaterThan(0);
    expect(sec.querySelector(".xb-notes td.xb-arm")?.textContent).toMatch(/^\d+ stud(y has|ies have) both$/);
    expect(go()).toBe("/search?f=1&tissue_general=UBERON_0002048&sample_source=tissue&disease=PATO_0000461&c1.a.disease=MONDO_0800504&c1.b.disease=PATO_0000461");
    // the list beside it: the other diseases of healthy lung tissue's kind, each with its samples; the baseline and the arm are marked
    expect(sec.querySelector(".xb-pick-h")?.textContent).toMatch(/^Vary diseaseselect a value to add another arm$/);
    expect(inList("healthy").disabled).toBe(true);
    expect(inList("healthy").closest("li")?.getAttribute("class")).toContain("base");
    expect(inList("idiopathic pulmonary fibrosis").closest("li")?.getAttribute("class")).toContain("arm");
    expect(inList("idiopathic pulmonary fibrosis").querySelector(".xb-n b")?.textContent).toBe(foot("samples")[1]);
    // a second arm: one more value of the same variable
    const second = [...sec.querySelectorAll(".xb-list li:not(.base):not(.arm):not(.none) button")][0] as HTMLButtonElement;
    const name = second.querySelector(".xb-name")!.textContent!;
    const size = second.querySelector(".xb-n b")!.textContent;
    press(second);
    expect(heads()).toEqual(["varying disease", "Baseline", "Arm 1", "Arm 2", ""]);
    expect(cells("disease")).toEqual(["healthy", "idiopathic pulmonary fibrosis", name, "vary"]);
    expect(foot("samples")[2]).toBe(size);
    expect(go()).toMatch(/&c1\.a\.disease=MONDO_0800504&c1\.b\.disease=PATO_0000461&c2\.a\.disease=[^&]+&c2\.b\.disease=PATO_0000461$/);
    // two arms are the most: the other values wait
    expect(sec.querySelector(".xb-pick-h")?.textContent).toMatch(/2 arms at most/);
    expect((sec.querySelector(".xb-list li:not(.base):not(.arm) button") as HTMLButtonElement).disabled).toBe(true);
    // an arm is removed at its head, or by selecting its value again
    press(sec.querySelector('.xb-x[aria-label="Remove arm 2"]'));
    expect(heads()).toHaveLength(4);
    // an arm can change another variable instead: sex, with the baseline's sex any
    press(text("vary", row("sex")));
    expect(sec.querySelector(".xb-pick-h b")?.textContent).toBe("Vary sex");
    press(inList("female"));
    expect(cells("sex")).toEqual(["any", "any", "female", "vary"]);
    expect(heads()[0]).toBe("varying disease and sex");
    expect(go()).toMatch(/&c2\.a\.sex=female&c2\.b\.any=1$/);
    expect([...sec.querySelectorAll(".xb-notes td.xb-arm")][1].textContent).toBe("the baseline includes it");
    press(inList("female"));
    expect(heads()).toHaveLength(4);
    // the baseline is changed by selecting its cell, then a value: every count follows
    const before = foot("samples")[0];
    press(row("sex").querySelector("td.xb-base button"));
    expect(sec.querySelector(".xb-pick-h b")?.textContent).toBe("Baseline sex");
    press(inList("male"));
    expect(cells("sex")).toEqual(["male", "male", "vary"]);
    expect(Number(foot("samples")[0]!.replace(/,/g, ""))).toBeLessThan(Number(before!.replace(/,/g, "")));
    expect(go()).toContain("&sex=male&c1.a.disease=");
    expect(read()).toMatch(/^lung · tissue · healthy · male/);
    // starting over: a prompt, and each variable's most common values to begin from
    press(text("Start your own"));
    expect(read()).toMatch(/^Choose a baselinethe group every arm is compared withSelect a value for any variable\.Use the example$/);
    expect(sec.querySelector(".xb-sheet tfoot")).toBeNull();
    expect(sec.querySelector(".xb-go")).toBeNull();
    expect([...row("organ").querySelectorAll(".xb-tops button")].map((b) => b.textContent)).toEqual(["blood", "brain", "bone marrow", "lung", "more"]);
    press(text("brain", row("organ")));
    expect(cells("organ")).toEqual(["brain", "vary"]);
    expect(read()).toMatch(/^brain[\d,]+ samples · vary one variable to add an armSearch these cellsUse the exampleStart your own$/);
    expect(go()).toBe("/search?f=1&tissue_general=UBERON_0000955");
    press(text("vary", row("cells or nuclei")));
    press(inList("nuclei"));
    expect(go()).toBe("/search?f=1&tissue_general=UBERON_0000955&c1.a.suspension_type=nucleus&c1.b.any=1");
    press(sec.querySelector(".xb-go"));
    expect(getByTestId("landed").textContent).toBe("?f=1&tissue_general=UBERON_0000955&c1.a.suspension_type=nucleus&c1.b.any=1");
  }, 30000);

  it("lists the newest posts under their pictures, with the title Blog", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: unknown) => (String(u).includes("/api/blog/latest") ? new Response(JSON.stringify({ posts: [{ title: "A post", dek: "What it says.", date: "2026-12-01", slug: "a-post" }] })) : new Response("{}", { status: 503 }))));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    seedLandingQueries(qc);
    const { container } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/"]}>
          <Index />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(container.querySelector(".hm-blog li")).not.toBeNull(), FIGURE_WAIT);
    const blog = container.querySelector(".hm-blog")!;
    expect(blog.querySelector("h2")?.textContent).toBe("Blog");
    expect(blog.querySelector("li a")?.getAttribute("href")).toBe("/blog/a-post/");
    expect(blog.querySelector("li img")?.getAttribute("src")).toBe("/blog/a-post/og.png");
    expect(blog.querySelector("li b")?.textContent).toBe("A post");
  });

  it("leaves Explore out of the navbar, and keeps its route and the study page's link to it", () => {
    const nav = readFileSync("src/components/Navbar.tsx", "utf8");
    expect(nav).not.toMatch(/\/explore|Explore/);
    expect(readFileSync("src/App.tsx", "utf8")).toMatch(/path="\/explore"/);
    expect(readFileSync("src/pages/StudyDetail.tsx", "utf8")).toMatch(/to=\{`\/explore\?study=/);
  });

  it("thanks who supported the work, in their own marks, and keeps the license and the citation", () => {
    const { container } = renderHome();
    const cite = container.querySelector("#cite")!;
    expect([...cite.querySelectorAll(".hm-orgs a.hm-logo")].map((a) => a.getAttribute("aria-label"))).toEqual(["Anthropic", "ACCESS", "Grand Valley State University", "Chan Zuckerberg Initiative"]);
    for (const img of cite.querySelectorAll(".hm-logo img")) expect(img.getAttribute("src")).toMatch(/^\/logos\/support\/[a-z-]+\.(svg|webp)$/);
    const text = cite.textContent ?? "";
    expect(text).toContain("Anthropic's AI for Science program");
    // the owner's wording (2026-12-18)
    expect([...cite.querySelectorAll(".hm-orgs li p")].map((p) => p.textContent)).toEqual([
      "Anthropic's AI for Science program",
      "NSF ACCESS Allocation BIO260157, Purdue University Cluster",
      "the IT Scientific Computing Team",
      "the Chan Zuckerberg Initiative Single-Cell Data Insights program, Cycle 3",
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
    // the placeholder is the only cue: no heading, atlas total or typing advice around the field
    expect(container.querySelector(".band")?.textContent?.trim()).toBe("");
    expect(container.textContent).not.toMatch(/Spelling help only|Write exclusions and conditions|Describe the cells you are looking for|public studies/);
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

  it("makes the download the one primary button, and names the other ways with what each gives", () => {
    const { container } = renderSearch();
    // the download leads the left column, above the filters, and again in the bar a phone shows
    const dl = container.querySelector<HTMLButtonElement>(".lcol .dlw .dl");
    expect(dl?.textContent).toMatch(/^Download/);
    expect(dl?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(container.querySelector(".lcol .dlw + .railtoggle")).not.toBeNull();
    expect(container.querySelector(".phoneget .dl")?.textContent).toMatch(/^Download/);
    // the other ways: a name, a line saying what you get, and a mark for what a click does
    const acts = [...container.querySelectorAll(".acts .ac")];
    expect(acts.map((a) => a.querySelector("b")?.textContent)).toEqual(["Analyze with AI", "Load in Python or R", "Compare with another group"]);
    for (const a of acts) {
      expect(a.querySelector("small")?.textContent?.length).toBeGreaterThan(10);
      expect(a.querySelector(".aci svg, .aci img")).not.toBeNull();
      expect(a.querySelector("svg.acg")).not.toBeNull();
    }
    expect(acts.slice(0, 2).every((a) => a.getAttribute("aria-haspopup") === "dialog")).toBe(true);
    expect(container.querySelector(".acts")?.textContent).not.toMatch(/Download/);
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
