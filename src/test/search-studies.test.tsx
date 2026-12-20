/**
 * The search page as the one search for cells and studies (docs/LANDING.md, "One search for cells and studies"): study rows
 * with group tags, the natural contrasts an answer offers and the /browse redirect.
 */
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CellAnswer, FacetValue } from "@/integrations/api/cells";
import { clausesOf } from "@/integrations/api/cells";
import { naturalContrasts } from "@/lib/contrast";
import { accessionsIn, answerRows, groupRows, namedMatches, sortRows, withNamed, withoutAccessions } from "@/lib/study-list";
import { browseToSearch } from "@/lib/search-routing";

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, openSignIn: () => undefined }) }));
vi.mock("@/integrations/api/client", async (orig) => ({
  ...(await orig<typeof import("@/integrations/api/client")>()),
  apiClient: {
    search: async () => ({
      data: [
        { gse_id: "GSE1", title: "Lung atlas of fibrosis", organism_label: "Human", tissue_groups: ["Lung / airway"], disease_groups: ["Autoimmune / inflammatory"], assay_families: ["10x 3'"], year: 2020 },
        { gse_id: "GSE2", title: "Healthy lung", organism_label: "Human", tissue_groups: ["Lung / airway"], disease_groups: [], assay_families: [], year: 2021 },
        { gse_id: "GSE3", title: "Fibrotic lung", organism_label: "Human", tissue_groups: [], disease_groups: [], assay_families: [], year: null },
      ],
    }),
  },
}));
import { StudyList } from "@/components/search/StudyList";

const fv = (value: string, cells: number, label?: string): FacetValue => ({ value, cells, label });
const ans = (studies: [string, number, number][], more: Partial<CellAnswer> = {}): CellAnswer => ({
  query: { where: null },
  totals: { cells: studies.reduce((n, s) => n + s[1], 0), samples: 9, studies: studies.length },
  studies: studies.map(([gse_id, cells, samples]) => ({ gse_id, cells, samples })),
  filters: [],
  facets: {},
  ...more,
});

describe("study rows", () => {
  const healthy = ans([["GSE1", 500, 3], ["GSE2", 900, 4]]);
  const ipf = ans([["GSE1", 800, 5], ["GSE3", 300, 2]]);
  const groups = [{ name: "Healthy" }, { name: "IPF" }];

  it("carry one tag for one set of cells", () => {
    const rows = answerRows(ipf);
    expect(rows.map((r) => r.gse)).toEqual(["GSE1", "GSE3"]);
    expect(rows[0].tags).toEqual([{ group: -1, label: "match", cells: 800, samples: 5 }]);
  });

  it("carry one tag per group present, and mark a study holding every group", () => {
    const rows = groupRows(groups, [healthy, ipf]);
    const one = rows.find((r) => r.gse === "GSE1")!;
    expect(one.tags.map((t) => [t.group, t.label, t.cells])).toEqual([
      [0, "Healthy", 500],
      [1, "IPF", 800],
    ]);
    expect(one.complete).toBe(true);
    expect(one.cells).toBe(1300);
    expect(rows.find((r) => r.gse === "GSE2")!.complete).toBe(false);
  });

  it("sort by cells, or put studies with every group first", () => {
    const rows = groupRows(groups, [healthy, ipf]);
    expect(sortRows(rows, "cells").map((r) => r.gse)).toEqual(["GSE1", "GSE2", "GSE3"]);
    const lopsided = groupRows(groups, [ans([["GSE9", 5000, 1], ["GSE1", 10, 1]]), ans([["GSE1", 10, 1]])]);
    expect(sortRows(lopsided, "cells")[0].gse).toBe("GSE9");
    expect(sortRows(lopsided, "within")[0].gse).toBe("GSE1");
  });

  it("put a study found by accession or title first, even with no matching cells", () => {
    const rows = withNamed(answerRows(ipf), [{ gse: "GSE3", how: "title" }, { gse: "GSE7", how: "accession" }]);
    expect(rows.map((r) => [r.gse, r.named])).toEqual([
      ["GSE3", "title"],
      ["GSE7", "accession"],
      ["GSE1", undefined],
    ]);
    expect(sortRows(rows, "cells")[0].gse).toBe("GSE3");
  });

  it("read accessions and title matches from the words", () => {
    expect(accessionsIn("compare GSE136831 and gse135893")).toEqual(["GSE136831", "GSE135893"]);
    expect(withoutAccessions("GSE136831")).toBeNull();
    expect(withoutAccessions("T cells GSE136831")).toBe("T cells");
    const hit = (term: string, hits: string[]) => ({ term, status: hits.length ? "hit" : "miss", hits });
    const rows = [
      { gse_id: "GSE136831", match: { keywords: [hit("ipf", ["title", "abstract"]), hit("cell", ["title"]), hit("atlas", ["title"])] } },
      { gse_id: "GSE235326", match: { keywords: [hit("ipf", []), hit("cell", ["title"]), hit("atlas", ["title"])] } },
    ];
    expect(namedMatches(rows, "IPF cell atlas")).toEqual([{ gse: "GSE136831", how: "title" }]);
    expect(namedMatches(rows, "GSE235326")).toEqual([{ gse: "GSE235326", how: "accession" }]);
  });

  it("render with a legend, a colored tag per group and the within-study mark", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <StudyList rows={groupRows(groups, [healthy, ipf])} groups={groups} studies={3} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Lung atlas of fibrosis")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Groups" })).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["Healthy", "IPF"]);
    const tags = screen.getAllByRole("list", { name: "Matching cells" });
    expect(tags[0].textContent).toBe("Healthy 500IPF 800");
    expect(screen.getByText("Both groups in one study")).toBeTruthy();
    expect(screen.getByText("1 of 3 studies holds every group.")).toBeTruthy();
    expect(screen.getByText("No IPF cells")).toBeTruthy();
    expect(screen.getByRole("link", { name: "GSE1" }).getAttribute("href")).toBe("/study/GSE1");
    // the save that /browse's selection bar offered
    expect(screen.getByRole("button", { name: "Save as a cohort" })).toBeTruthy();
  });
});

describe("natural contrasts", () => {
  it("compare one disease with healthy donors, keeping the rest of the question", () => {
    const where = { and: [{ field: "cell_type", any: ["CL:0000084"] }, { field: "disease", any: ["MONDO:0800504"] }] };
    const a = ans([["GSE1", 10, 1]], { query: { where }, filters: [{ field: "disease", values: [{ value: "MONDO:0800504", labels: ["idiopathic pulmonary fibrosis"] }] }] });
    const [c] = naturalContrasts(a, clausesOf(where)!);
    expect(c.label).toBe("Compare healthy vs idiopathic pulmonary fibrosis");
    expect(c.groups.map((g) => g.name)).toEqual(["Healthy", "Idiopathic pulmonary fibrosis"]);
    expect(clausesOf(c.groups[0].where)).toEqual([
      { field: "cell_type", any: ["CL:0000084"], not: false },
      { field: "donor_status", any: ["healthy"], not: false },
    ]);
    expect(c.groups[0].cells).toBeUndefined();
    expect(c.groups[1].where).toBe(where);
  });

  it("split an answer that holds healthy and diseased donors, and untreated and treated samples", () => {
    const where = { field: "tissue", any: ["UBERON:0002048"] };
    const a = ans([["GSE1", 100, 1]], {
      query: { where },
      facets: {
        donor_status: [fv("unknown", 50), fv("diseased", 30), fv("healthy", 20)],
        disease: [fv("MONDO:0005233", 25, "non-small cell lung carcinoma"), fv("PATO:0000461", 20, "normal")],
        perturbation: [fv("treated", 9), fv("control", 4)],
      },
    });
    const cs = naturalContrasts(a, clausesOf(where)!);
    expect(cs.map((c) => c.label)).toEqual(["Compare healthy vs non-small cell lung carcinoma", "Compare untreated vs treated"]);
    expect(cs[0].groups.map((g) => g.cells)).toEqual([20, 25]);
    expect(cs[1].groups.map((g) => [g.name, g.cells])).toEqual([
      ["Untreated", 4],
      ["Treated", 9],
    ]);
  });

  it("offer nothing when the answer does not split", () => {
    const where = { field: "donor_status", any: ["healthy"] };
    expect(naturalContrasts(ans([["GSE1", 5, 1]], { query: { where } }), clausesOf(where)!)).toEqual([]);
  });
});

describe("/browse", () => {
  it("leads to /search with the same words", () => {
    expect(browseToSearch("")).toBe("/search");
    expect(browseToSearch("?q=IPF%20cell%20atlas")).toBe("/search?q=IPF+cell+atlas");
    expect(browseToSearch("?raw=GSE136831&organism=Homo+sapiens")).toBe("/search?organism=Homo+sapiens&q=GSE136831");
    expect(browseToSearch("?q=lung&raw=the+lung")).toBe("/search?q=lung");
  });
  it("is a redirect in the app, not a page, and is not in the sitemap or the nav", () => {
    const app = fs.readFileSync("src/App.tsx", "utf8");
    expect(app).toMatch(/<Route path="\/browse" element={<BrowseRedirect \/>} \/>/);
    expect(app).not.toMatch(/pages\/Browse/);
    expect(fs.readFileSync("functions/sitemap.xml.ts", "utf8")).not.toMatch(/"\/browse"/);
  });
});
