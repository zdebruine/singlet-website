/**
 * The search page as the one search for cells and studies (docs/LANDING.md, "One search for cells and studies"): study rows
 * with group tags, the natural contrasts an answer offers, the /browse redirect, and the download of several groups as one
 * matrix (functions/_shared/cells/export.ts groups, src/lib/group-bundle.ts).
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
import { BUNDLE_FOLDER, CITATION, groupBundle, gunzip, gzip, type BundleGroup } from "@/lib/group-bundle";
import { readStoredZip, zipParts } from "@/lib/zip";
import { MAX_EXPORT_GROUPS, mergeGroupPages, parseExportRequest, parseGroups, perGroupCells } from "../../functions/_shared/cells/export";
import { ZipWriter } from "../../workers/data/src/zipstream";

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

  it("wrap their long button on a phone instead of widening the page", () => {
    // 390 px: "Compare healthy vs idiopathic pulmonary fibrosis" overflowed by 33 px as one line
    const src = fs.readFileSync("src/pages/Search.tsx", "utf8");
    const button = /<button key=\{c\.label\}[^>]*className="([^"]*)"/.exec(src)![1].split(" ");
    for (const c of ["max-w-full", "!whitespace-normal", "text-left", "!h-auto"]) expect(button).toContain(c);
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

describe("the export of several groups", () => {
  const T = { field: "cell_type", any: ["CL:0000084"] };
  const H = { field: "donor_status", any: ["healthy"] };

  it("reads groups from the query string or the body, with distinct names", () => {
    const url = new URL(`https://singlet.bio/api/cells/export?max_cells=3000&groups=${encodeURIComponent(JSON.stringify([{ name: "A", where: T }, { name: "A", where: H }]))}`);
    const er = parseExportRequest(url, null);
    expect(er.groups!.map((g) => g.name)).toEqual(["A", "A 2"]);
    expect(er.maxCells).toBe(3000);
    expect(er.p.query.where).toBeNull(); // `groups` is not read as a field
    const post = parseExportRequest(new URL("https://singlet.bio/api/cells/export"), { groups: [{ name: " ", where: T }], max_cells: 10 });
    expect(post.groups![0].name).toBe("Group 1");
    expect(parseExportRequest(new URL("https://singlet.bio/api/cells/export?cell_type=T%20cell"), null).groups).toBeNull();
  });

  it("refuses groups it cannot export", () => {
    expect(() => parseGroups("not json")).toThrow(/JSON list/);
    expect(() => parseGroups([{ name: "A" }])).toThrow(/no `where`/);
    expect(() => parseGroups(Array.from({ length: MAX_EXPORT_GROUPS + 1 }, () => ({ where: T })))).toThrow(/At most/);
    expect(() => parseExportRequest(new URL(`https://x/api/cells/export?format=summary&groups=${encodeURIComponent(JSON.stringify([{ where: T }]))}`), null)).toThrow(/format=mtx/);
  });

  it("shares the file's 10,000 cells between the groups", () => {
    expect(perGroupCells(5000, 2)).toBe(5000);
    expect(perGroupCells(5000, 3)).toBe(3333);
    expect(perGroupCells(1000, 6)).toBe(1000);
  });

  it("lists each cell once and says which group each is in, with the cells of each group per study", () => {
    const m = mergeGroupPages([
      { name: "Healthy", where: H, matching: { cells: 50, samples: 2, studies: 2 }, cells: [["GSM2", [3, 1]], ["GSM1", [0]]], gse: { GSM1: "GSE1", GSM2: "GSE2" } },
      { name: "T", where: T, matching: { cells: 80, samples: 1, studies: 1 }, cells: [["GSM1", [0, 5]]], gse: { GSM1: "GSE1" } },
    ]);
    expect(m.cells).toEqual([
      ["GSM1", [0, 5]],
      ["GSM2", [1, 3]],
    ]);
    expect(m.overlap).toBe(1);
    expect(m.groups[0]).toMatchObject({ name: "Healthy", exported_cells: 3, studies: { GSE2: 2, GSE1: 1 }, cells: { GSM2: [3, 1], GSM1: [0] }, matching: { cells: 50 } });
    expect(m.groups[1].where).toEqual({ field: "cell_type", any: ["CL:0000084"] });
  });

  it("becomes one zip: the matrix as sent, a group and a study column per cell, and a README that defines each group", async () => {
    // the data Worker's own zip writer, so the bundle reads what production sends
    const parts: Uint8Array[] = [];
    const zw = new ZipWriter(async (b) => void parts.push(b.slice()));
    const enc = new TextEncoder();
    const groups: BundleGroup[] = [
      { name: "Healthy", where: H, matching: { cells: 50, samples: 2, studies: 2 }, exported_cells: 2, studies: { GSE1: 1, GSE2: 1 }, cells: { GSM1: [0], GSM2: [1] } },
      { name: "IPF", where: T, matching: { cells: 80, samples: 1, studies: 1 }, exported_cells: 1, studies: { GSE1: 1 }, cells: { GSM1: [5] } },
    ];
    const matrix = await gzip(enc.encode("%%MatrixMarket matrix coordinate integer general\n2 3 1\n1 1 4\n"));
    await zw.file("singlet_groups_x/README.txt", enc.encode("worker readme"));
    await zw.file("singlet_groups_x/manifest.json", enc.encode(JSON.stringify({ cells: 3, provenance: { groups } })));
    await zw.file("singlet_groups_x/features.tsv.gz", await gzip(enc.encode("G1\tA\tGene Expression\n")));
    await zw.file("singlet_groups_x/barcodes.tsv.gz", await gzip(enc.encode("GSM1_0\nGSM1_5\nGSM2_1\n")));
    await zw.file("singlet_groups_x/obs.tsv.gz", await gzip(enc.encode("cell\tgsm\tgse\tcolumn\tcell_type\nGSM1_0\tGSM1\tGSE1\t0\tT cell\nGSM1_5\tGSM1\tGSE1\t5\tT cell\nGSM2_1\tGSM2\tGSE2\t1\tB cell\n")));
    await zw.file("singlet_groups_x/matrix.mtx.gz", matrix);
    await zw.finish();
    const zip = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) zip.set(p, (o += p.length) - p.length);

    const b = await groupBundle(zip, new Date("2026-12-11T00:00:00Z"));
    expect(b.cells).toBe(3);
    expect(b.entries.map((e) => e.name)).toEqual(["README.txt", "matrix.mtx.gz", "features.tsv.gz", "barcodes.tsv.gz", "obs.tsv.gz", "groups.tsv", "studies.tsv", "manifest.json"].map((f) => `${BUNDLE_FOLDER}/${f}`));
    const get = (f: string) => b.entries.find((e) => e.name.endsWith(f))!.data;
    expect([...get("matrix.mtx.gz")]).toEqual([...matrix]);
    const obs = new TextDecoder().decode(await gunzip(get("obs.tsv.gz"))).trim().split("\n").map((l) => l.split("\t"));
    expect(obs[0].slice(0, 4)).toEqual(["cell", "group", "study", "gsm"]);
    expect(obs.slice(1).map((r) => r.slice(0, 3))).toEqual([
      ["GSM1_0", "Healthy", "GSE1"],
      ["GSM1_5", "IPF", "GSE1"],
      ["GSM2_1", "Healthy", "GSE2"],
    ]);
    const readme = new TextDecoder().decode(get("README.txt"));
    expect(readme).toContain(CITATION);
    expect(readme).toContain(`Filter: ${JSON.stringify(H)}`);
    expect(readme).toContain("Studies with cells in every group: GSE1");
    expect(readme).toContain("Matching in the atlas: 80 cells, 1 samples, 1 studies");
    expect(new TextDecoder().decode(get("groups.tsv")).split("\n")[1]).toBe(`Healthy\t2\t50\t2\t2\t2\t${JSON.stringify(H)}`);
    expect(new TextDecoder().decode(get("studies.tsv")).trim().split("\n")).toEqual(["study\tgroup\tcells", "GSE1\tHealthy\t1", "GSE2\tHealthy\t1", "GSE1\tIPF\t1"]);
    // and the client's own zip writer packs it back into one readable file
    const packed = zipParts(b.entries);
    const out = new Uint8Array(packed.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of packed) out.set(p, (at += p.length) - p.length);
    expect(readStoredZip(out).length).toBe(8);
  });
});
