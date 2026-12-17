import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { DesignContrastView, StudyDesignView } from "../../functions/_shared/design-view";
import { parseEsummary } from "../../functions/_shared/publication";
import { contrastKind, contrastRows, contrastSides, curatedComparison, CURATED_CONTRAST_RE, strengthText, STRENGTH } from "@/lib/study-contrasts";
import { loadStudyResults, parseDe, readBlock, shownResults, embeddingTable, type StudyResults } from "@/lib/study-results";
import { withPaper } from "@/pages/StudyDetail";

const level = (id: string, label: string, gsms: string[]) => ({ id, label, standard: label, role: "", ontology: [], gsms, n_units: gsms.length });
const contrast = (over: Partial<DesignContrastView>): DesignContrastView => ({
  id: "GSE1.c1", factor_id: "f1", factor: "smoking status", factor_type: "exposure", test: "smoker", reference: "nonsmoker",
  test_level: "l1", reference_level: "l2", symmetric: false, stated: true, grade: "A", replication_unit: "donor", pairing: null,
  n_test: 3, n_reference: 3, donors_test: 3, donors_reference: 3, confounds: [], shared: {}, differs: [], evidence: null, ...over,
});
const design = (comparisons: DesignContrastView[], weaker: DesignContrastView[] = []): StudyDesignView => ({
  study: "GSE1", rev: "r1", tier: "curated", tier_text: "", design_class: "case_control", summary: null,
  factors: [
    { id: "f1", name: "smoking status", type: "exposure", confidence: null, evidence: null, levels: [level("l1", "smoker", ["GSM1", "GSM2", "GSM3"]), level("l2", "nonsmoker", ["GSM4", "GSM5", "GSM6"])] },
    { id: "f2", name: "batch", type: "prep_tech", confidence: null, evidence: null, levels: [level("b1", "run 1", ["GSM1", "GSM4"]), level("b2", "run 2", ["GSM2", "GSM5", "GSM3", "GSM6"])] },
    { id: "f3", name: "region", type: "tissue_site", confidence: null, evidence: null, levels: [level("r1", "cortex", ["GSM1", "GSM2"]), level("r2", "medulla", ["GSM3"]), level("r3", "pelvis", ["GSM4"])] },
  ],
  comparisons, weaker, collapsed: [], held: 0, conflicts: [], abstentions: [], n_units: 6, status_counts: null,
  provenance: { model: null, prompt_version: null, paper_used: false, pubmed: [], method: null },
});

describe("study contrasts", () => {
  const batch = contrast({ id: "GSE1.c2", factor_id: "f2", factor: "batch", factor_type: "prep_tech", test: "run 1", reference: "run 2", test_level: "b1", reference_level: "b2", grade: "B" });
  const region = contrast({ id: "GSE1.c3", factor_id: "f3", factor: "region", factor_type: "tissue_site", test: "cortex", reference: null, test_level: "r1", reference_level: null, grade: "C", stated: false });
  const smoke = contrast({});

  it("puts biological comparisons first and technical ones last", () => {
    const rows = contrastRows(design([batch, region], [smoke]), new Set(["GSM1", "GSM2", "GSM3", "GSM4", "GSM5", "GSM6"]));
    expect(rows.map((r) => [r.id, r.kind])).toEqual([["GSE1.c1", "biological"], ["GSE1.c3", "descriptive"], ["GSE1.c2", "technical"]]);
    expect(contrastKind({ factor: "10x chemistry", factor_type: "other" })).toBe("technical");
  });

  it("counts each side's samples in the file, its cells, and links each side and both", () => {
    const [r] = contrastRows(design([smoke]), new Set(["GSM1", "GSM2", "GSM4", "GSM5", "GSM6"]), { GSM1: 100, GSM2: 50, GSM4: 10, GSM5: null });
    expect(r.title).toBe("smoker vs nonsmoker");
    expect(r.test).toMatchObject({ gsms: ["GSM1", "GSM2"], nStudy: 3, donors: 3, cells: 150 });
    expect(r.reference).toMatchObject({ gsms: ["GSM4", "GSM5", "GSM6"], cells: 10 });
    expect(r.links.test).toBe("/search?f=1&samples=GSM1*GSM2");
    expect(r.links.both).toBe("/search?contrast=GSE1.c1");
  });

  it("uses every other level when the reference is the rest, and drops pooled libraries from both sides", () => {
    const d = design([region]);
    d.factors[2].levels[1].gsms.push("GSM1");
    expect(contrastSides(d, region)).toEqual({ test: ["GSM2"], reference: ["GSM3", "GSM4"] });
    const [r] = contrastRows(d, new Set(["GSM2", "GSM3", "GSM4"]));
    expect(r.reference.name).toBe("the rest");
  });

  it("says why a contrast is not strong in terms of that contrast", () => {
    const all = new Set(["GSM1", "GSM2", "GSM3", "GSM4", "GSM5", "GSM6"]);
    const [derived] = contrastRows(design([contrast({ grade: "B", stated: false, donors_test: null, donors_reference: null })]), all);
    expect(strengthText(derived)).toBe("The authors did not name this comparison.");
    const [small] = contrastRows(design([contrast({ grade: "C", donors_test: 1, donors_reference: 3 })]), all);
    expect(strengthText(small)).toBe("1 donor on the smaller side.");
    const [b] = contrastRows(design([contrast({ grade: "B" })]), all);
    expect(strengthText(b)).toBe(STRENGTH.B.text);
  });

  it("gives the search page the curated comparison by contrast id", () => {
    expect(CURATED_CONTRAST_RE.test("GSE138867.c1")).toBe(true);
    expect(CURATED_CONTRAST_RE.test("disease:copd")).toBe(false);
    const c = curatedComparison(design([smoke]), "GSE1.c1")!;
    expect(c.groups.map((g) => [g.name, g.gsms.length])).toEqual([["smoker", 3], ["nonsmoker", 3]]);
    expect(c.groups[1].where).toEqual({ field: "contrast_group", any: ["GSE1.c1:reference"] });
    expect(curatedComparison(design([smoke]), "GSE1.c9")).toBeNull();
  });
});

const EX = join(__dirname, "../../public/study-results");
const exampleIndex = (gse: string): StudyResults => ({ ...JSON.parse(readFileSync(join(EX, `s1/r/${gse}.json`), "utf8")), base: "/study-results" });
/** Serves the example files the way a host that ignores Range would: the whole file with 200. */
const wholeFile = vi.fn(async (url: string) => new Response(readFileSync(join(EX, url.replace(/^\/study-results\//, "")))));

describe("study results", () => {
  it("reads a tested block and keeps the file's order", async () => {
    const res = exampleIndex("GSE138867");
    expect(res.schema).toBe("singlet-study-results/1");
    const c = res.de[0];
    const shown = shownResults(c);
    expect(shown[0].status).toBe("tested");
    const { rows } = parseDe(await readBlock(res, shown[0].block!, wholeFile as unknown as typeof fetch));
    expect(rows.length).toBe(shown[0].genes);
    expect(rows[0].padj).not.toBeNull();
    expect(rows[0].padj!).toBeLessThanOrEqual(rows[rows.length - 1].padj ?? 1);
    expect(shown[0].top!.up).toContain(rows.find((r) => r.log2fc > 0)!.gene);
  });

  it("reads an effect-only block with no p values, and the embedding", async () => {
    const res = exampleIndex("GSE248205");
    const eo = res.de.flatMap((c) => c.results).find((r) => r.status === "effect_only" && r.block)!;
    expect(eo.reason).toBeTruthy();
    const { rows } = parseDe(await readBlock(res, eo.block!, wholeFile as unknown as typeof fetch));
    expect(rows.every((r) => r.padj === null)).toBe(true);
    const t = embeddingTable(res, await readBlock(res, res.embedding!.block, wholeFile as unknown as typeof fetch))!;
    expect(t).not.toBeNull();
  });

  it("falls back to the site's copy for the example studies only, and refuses an HTML answer", async () => {
    const html = new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
    const f = vi.fn(async (url: string) => (url.startsWith("https://") ? html.clone() : new Response(readFileSync(join(EX, url.replace(/^\/study-results\//, ""))), { headers: { "content-type": "application/json" } })));
    expect((await loadStudyResults("GSE138867", f as unknown as typeof fetch))!.base).toBe("/study-results");
    expect(await loadStudyResults("GSE1", f as unknown as typeof fetch)).toBeNull();
  });
});

describe("publication from PubMed", () => {
  const body = {
    result: {
      uids: ["33163982"],
      "33163982": {
        title: "Single-cell analysis reveals fibroblast heterogeneity.", fulljournalname: "Annals of the Rheumatic Diseases", source: "Ann Rheum Dis",
        pubdate: "2019 Dec", authors: [{ name: "A A" }, { name: "B B" }, { name: "C C" }, { name: "D D" }, { name: "E E" }],
        articleids: [{ idtype: "pubmed", value: "33163982" }, { idtype: "doi", value: "10.1136/annrheumdis-2019-215926" }],
      },
      "1": { error: "cannot get document summary" },
    },
  };
  it("reads title, journal, year, DOI and short authors; leaves out ids PubMed does not know", () => {
    const [p, ...rest] = parseEsummary(body, ["33163982", "1"]);
    expect(rest).toEqual([]);
    expect(p).toEqual({ pmid: "33163982", title: "Single-cell analysis reveals fibroblast heterogeneity", journal: "Annals of the Rheumatic Diseases", year: 2019, doi: "10.1136/annrheumdis-2019-215926", authors: "A A, B B, C C, … E E" });
  });
  it("fills only what the catalog row lacks", () => {
    const pub = { pmid: "33163982", title: null, journal: "Ann Rheum Dis", year: null, doi: null } as unknown as Parameters<typeof withPaper>[0];
    const out = withPaper(pub, parseEsummary(body, ["33163982"])[0]);
    expect(out).toMatchObject({ title: "Single-cell analysis reveals fibroblast heterogeneity", journal: "Ann Rheum Dis", year: 2019 });
  });
});
