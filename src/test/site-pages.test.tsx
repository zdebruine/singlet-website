import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("recharts", async (orig) => ({ ...(await orig<typeof import("recharts")>()), ResponsiveContainer: () => null }));

import Benchmarking from "../pages/Benchmarking";
import KnownIssues from "../pages/KnownIssues";
import { ALPHA_STRENGTHS, parseAlpha, parseScbc } from "../lib/alpha-benchmarks";
import { ANNOTATIONS_LIVE, S1_FORMAT_LIVE } from "../lib/release";
import { PIPELINE_FACTS } from "../components/landing/Highlights";
import { CAPABILITIES } from "../lib/benchmark-capabilities";

const read = (p: string) => fs.readFileSync(p, "utf8");
const SCBC = JSON.parse(read("public/data/benchmarks/alpha/scbasecount.json"));

function renderPage(el: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{el}</MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Serves the scBaseCount JSON and, optionally, other files by URL suffix; everything else is the SPA's HTML fallback. */
function stubFetch(files: Record<string, unknown> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/alpha/scbasecount.json")) return new Response(JSON.stringify(SCBC), { status: 200 });
      for (const [suffix, body] of Object.entries(files)) if (url.endsWith(suffix)) return new Response(JSON.stringify(body), { status: 200 });
      return new Response("<!doctype html>", { status: 200 });
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("benchmark files of the previous pipeline", () => {
  it("ships the scBaseCount comparison with the measured headline numbers", () => {
    const d = parseScbc(SCBC)!;
    expect(d).not.toBeNull();
    // Recomputed over the correctly stranded samples only; the table reproduces the median.
    const rec = d.cell_calls.rows.map((r) => r.singlet_recovery).sort((a, b) => a - b);
    expect(d.cell_calls.n).toBe(rec.length);
    expect(d.cell_calls.singlet_median_recovery).toBeCloseTo(rec[(rec.length - 1) / 2], 3);
    expect(d.cell_calls.singlet_median_recovery).toBeCloseTo(0.763, 3);
    expect(d.cell_calls.singlet_precision_range).toEqual([Math.min(...d.cell_calls.rows.map((r) => r.singlet_precision)), 1]);
    expect(d.depth.umi_ratio_median).toBe(0.322);
    expect(d.depth_matched.rows).toHaveLength(8);
    for (const r of d.depth_matched.rows) expect(r.noise_floor - r.depth_matched).toBeLessThanOrEqual(0.04 + 1e-9);
  });

  it("names no sample accession in the Alpha comparison and counts nothing outside Alpha", () => {
    const scbc = read("public/data/benchmarks/alpha/scbasecount.json");
    expect(scbc).not.toMatch(/GS[EM]\d+/);
    expect(scbc).not.toMatch(/shared_samples|singlet_non10x_samples/);
    for (const f of fs.readdirSync("public/data/benchmarks/alpha")) {
      const text = read(`public/data/benchmarks/alpha/${f}`);
      expect(text, f).not.toMatch(/withheld|excluded|exclusion|alpha_samples\.csv/i);
    }
    // The census shows the included atlas only, labelled as of the Alpha release.
    const census = read("public/data/benchmarks/alpha/alpha-census.json");
    expect(census).toMatch(/as of the Alpha release/);
    expect(census).not.toMatch(/54,747|72,386|51,879|249\.7M|305\.5M|239\.6M/);
  });

  it("accepts a summary or a results-contract document and rejects anything else", () => {
    expect(parseAlpha("<!doctype html>", "alpha-census")).toBeNull();
    expect(parseAlpha({ title: "Census" }, "alpha-census")).toBeNull();
    const s = parseAlpha(
      { title: "Census", summary: "All checked.", measured_at: "2026-10-27T00:00:00Z", headline: [{ label: "samples", value: 10 }], tables: [{ title: "t", columns: ["a"], rows: [[1]] }] },
      "alpha-census",
    );
    expect(s && s.kind === "summary" && s.headline[0]).toEqual({ label: "samples", value: "10" });
    expect(s && s.kind === "summary" && s.measuredAt).toBe("2026-10-27");
  });
});

describe("/benchmarking", { timeout: 30_000 }, () => {
  it("shows what the files do well and no failing rules, with a short known-limits note", async () => {
    stubFetch({ "/alpha/alpha-census.json": JSON.parse(read("public/data/benchmarks/alpha/alpha-census.json")) });
    const { container } = renderPage(<Benchmarking />);
    expect(screen.getByText("Cells and genes you can trust")).toBeTruthy();
    for (const s of ALPHA_STRENGTHS) expect(screen.getByText(s.shown)).toBeTruthy();
    expect(await screen.findByText("Gene profiles at equal depth")).toBeTruthy();
    expect(screen.getByText("Known limits")).toBeTruthy();
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/Not yet passing|Why the shortfall|of 22 pages|Coverage — updated/);
    expect(text).not.toMatch(/of each sample's SRA reads used/);
    expect(text).not.toMatch(/Alpha|Beta/);
  });

  it("quotes every strength exactly as its benchmark file measured it", () => {
    for (const s of ALPHA_STRENGTHS) {
      const doc = JSON.parse(read(`public/data/benchmarks/alpha/${s.file}.json`));
      const m = doc.metrics.find((x: { id: string; dataset: string }) => x.id === s.metric && x.dataset === "pooled");
      expect(m, s.metric).toBeTruthy();
      expect(m.singlet.value, s.metric).toBe(s.value);
    }
  });
});

describe("engine benchmark copy", () => {
  it("describes engine features as measured or as goals, with no release label", () => {
    for (const c of CAPABILITIES) {
      expect(c.hero, c.slug).toMatch(/engine|Goal|Being designed/);
      expect(c.hero, c.slug).not.toMatch(/Alpha|Beta/);
    }
  });
});

describe("/known-issues", () => {
  it("covers each issue with what to do, and states inclusion criteria only", () => {
    const { container } = renderPage(<KnownIssues />);
    const text = container.textContent ?? "";
    for (const s of [/more are added every day/, /not clonotypes/, /the file is the\s+truth/, /transit amplifying cell/, /one page of cells per link/]) {
      expect(text).toMatch(s);
    }
    expect(screen.getAllByText("What to do").length).toBeGreaterThanOrEqual(4);
    expect(text).not.toMatch(/Alpha|Beta/);
    // Owner rule: excluded items are never listed, counted or linked.
    expect(text).not.toMatch(/GS[EM]\d+|withheld|excluded/i);
    expect(container.querySelector('a[href^="/study/"]')).toBeNull();
  });
});

describe("pipeline facts", () => {
  it("states one fact per topic, with no release label", () => {
    expect(new Set(PIPELINE_FACTS.map((r) => r.id)).size).toBe(PIPELINE_FACTS.length);
    for (const r of PIPELINE_FACTS) expect(r.what).not.toMatch(/Alpha|Beta/);
  });
});

describe("what the main pages do not say", () => {
  // Owner, 2026-12-03: the storage format is never named ("they get it in the data format of their choice"), and
  // nothing is said about price while the site is in research preview.
  const files = [
    "src/pages/Index.tsx", "src/pages/Search.tsx", "src/pages/DocsProcessing.tsx", "src/pages/DocsSearch.tsx", "src/pages/DocsLabels.tsx", "src/components/site/LabelExplorer.tsx", "src/components/site/kit.tsx", "src/lib/site-facts.ts", "src/pages/Browse.tsx", "src/pages/AiSearch.tsx",
    "src/components/landing/Hero.tsx", "src/components/landing/sections.tsx", "src/components/landing/QueryParse.tsx",
    "src/components/Composer.tsx", "src/components/search/GetCells.tsx", "src/components/search/Comparison.tsx",
    "src/components/Navbar.tsx", "src/components/Footer.tsx", "src/lib/reply.ts", "src/lib/contrast.ts", "src/lib/cell-code.ts", "src/lib/greetings.ts",
    "src/components/search/StudyList.tsx", "src/lib/study-list.ts", "src/lib/group-bundle.ts",
  ];
  const text = (f: string) => read(f).replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
  it("never says research preview on the search page", () => {
    // Owner, 2026-12-11: "Don't mention research preview anywhere."
    for (const f of ["src/pages/Search.tsx", "src/components/search/StudyList.tsx", "src/components/search/GetCells.tsx", "src/components/search/Comparison.tsx", "src/lib/study-list.ts", "src/lib/group-bundle.ts", "src/lib/cell-code.ts", "public/llms.txt"])
      expect(read(f), f).not.toMatch(/research preview/i);
  });
  it("never names the storage format", () => {
    for (const f of files) expect(text(f), f).not.toMatch(/\.s1\b|singlet\.s1|\bpz2\b|sample object|sidecar|\.singlet\b/);
    expect(read("public/llms.txt")).not.toMatch(/\.s1\b|pz2|sample object|sidecar/);
    // code shown to users imports the client by its public name, singlet.atlas
    for (const f of ["src/pages/Docs.tsx", "src/pages/DocsMcp.tsx", "functions/mcp.ts", "functions/_shared/cells/mcp.ts", "functions/_shared/cells/slice.ts"]) expect(text(f), f).not.toMatch(/singlet\.s1\b/);
  });
  it("says nothing about price", () => {
    for (const f of files) expect(text(f), f).not.toMatch(/\$\d+\.\d\d|\bUSD\b|per month|\/month|subscri|billing|pricing|allowance/i);
    // Owner, 2026-12-11: "Don't mention research preview anywhere."
    for (const f of files) expect(text(f), f).not.toMatch(/research preview/i);
  });
});

describe("release gates", () => {
  it("keeps internal processing details off the pages reachable from home", () => {
    const files = [
      "src/pages/Index.tsx", "src/components/landing/Highlights.tsx", "src/components/landing/Modalities.tsx", "src/components/landing/charts.tsx",
      "src/components/landing/Hero.tsx", "src/components/landing/sections.tsx", "src/components/landing/art.tsx", "src/pages/Search.tsx",
      "src/components/Navbar.tsx", "src/components/Footer.tsx", "src/components/SiteNotice.tsx", "src/pages/DocsProcessing.tsx", "src/pages/DocsSearch.tsx", "src/pages/DocsLabels.tsx", "src/components/site/LabelExplorer.tsx", "src/components/site/kit.tsx", "src/lib/site-facts.ts", "src/pages/Browse.tsx",
      "src/components/browse/EmptyState.tsx", "src/components/Composer.tsx", "src/components/search/GetCells.tsx", "src/components/search/Comparison.tsx",
      "src/lib/reply.ts", "src/lib/contrast.ts", "src/lib/cell-code.ts", "src/lib/greetings.ts",
    ];
    for (const f of files) {
      const t = read(f).replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
      expect(t, f).not.toMatch(/GPU|campaign|ground-truth|singlet 1\.\d|previous files|\bpilot\b|SinglePress|Not public yet|known-issues|gpu-engine|ENGINE/);
    }
  });

  it("shows annotations only with the .s1 format", () => {
    expect(ANNOTATIONS_LIVE).toBe(S1_FORMAT_LIVE);
    const { container } = renderPage(<KnownIssues />);
    expect(container.textContent).toMatch(/Cell Ontology labels/);
  });

  it("never names the pilot study", () => {
    for (const f of ["src/components/landing/Highlights.tsx", "src/pages/Index.tsx", "src/pages/KnownIssues.tsx", "src/pages/Benchmarking.tsx", "src/components/benchmarks/AlphaParts.tsx"]) {
      expect(read(f)).not.toMatch(/GSE145370/);
    }
  });
});

describe("site wiring", () => {
  it("routes, redirects, sitemap and llms.txt list the pages", () => {
    const app = read("src/App.tsx");
    for (const p of ["/known-issues", "/benchmarking"]) {
      expect(app).toContain(`path="${p}"`);
      expect(read("functions/sitemap.xml.ts")).toContain(`path: "${p}"`);
      expect(read("public/llms.txt")).toContain(`https://singlet.bio${p}`);
    }
    // Private and unlisted pages: the campaign opens only behind its token; neither is in the sitemap.
    expect(app).toContain('path="/campaign/:token"');
    expect(app).not.toContain('path="/campaign"');
    expect(read("functions/campaign/index.ts")).toMatch(/status: 404/);
    expect(app).toContain('path="/gpu-engine"');
    expect(app).toContain('path="/plot-gallery"');
    for (const p of ["/campaign", "/gpu-engine", "/plot-gallery"]) expect(read("functions/sitemap.xml.ts")).not.toContain(`path: "${p}"`);
    expect(read("public/_redirects")).toMatch(/^\/benchmarks\s+\/benchmarking\s+301$/m);
    expect(read("public/_redirects")).toMatch(/^\/validation\s+\/benchmarking\s+301$/m);
    expect(read("src/pages/Privacy.tsx")).toMatch(/id="feedback"/);
  });

  it("sends the old release pages to their nearest page", () => {
    const app = read("src/App.tsx");
    expect(app).toMatch(/path="\/beta" element=\{<Navigate to="\/" replace \/>\}/);
    expect(app).not.toMatch(/path="\/beta\/(campaign|gpu-engine)"/);
    const redirects = read("public/_redirects");
    expect(redirects).toMatch(/^\/beta\s+\/\s+301$/m);
    expect(redirects).toMatch(/^\/beta\/\*\s+\/\s+301$/m);
    expect(redirects).not.toMatch(/\/campaign|\/gpu-engine/);
    // The redirects come before the SPA fallback, which must stay last.
    expect(redirects.trim().split("\n").pop()).toMatch(/^\/\*\s+\/index\.html\s+200$/);
    // index.html is the prerendered home page, so the app's own routes are sent to the empty shell, by its
    // extension-less name ("/spa.html" as a target makes Pages redirect in a loop), and the guard hides the home
    // page on any other path.
    expect(redirects).toMatch(/^\/study\/\*\s+\/spa\s+200$/m);
    expect(redirects).toMatch(/^\/browse\s+\/spa\s+200$/m);
    expect(redirects).toMatch(/^\/search\s+\/spa\s+200$/m);
    expect(redirects).not.toMatch(/spa\.html\s+200/);
    expect(read("scripts/prerender.mjs")).toMatch(/spa\.html/);
    expect(read("index.html")).toMatch(/<script src="\/route-guard\.js"><\/script>/);
    expect(read("package.json")).toMatch(/"build": "[^"]*scripts\/prerender\.mjs"/);
  });
});
