import { describe, expect, it } from "vitest";
import { clausesOf, rangeText, sameWhere, whereOf, type CellAnswer, type FacetValue } from "@/integrations/api/cells";
import { checkGroups, contrastFields, exclusiveGroups, nameFor, namedSeveral, splitBy, withClause } from "@/lib/contrast";
import { describeCells, plural, replyTo, whyEmpty } from "@/lib/reply";
import { crc32, readStoredZip, safeName, zipParts } from "@/lib/zip";
import { greetingFor, GREETINGS } from "@/lib/greetings";
import { pythonFor, rFor } from "@/lib/cell-code";

const fv = (value: string, cells: number, label?: string): FacetValue => ({ value, cells, label });
const T = { field: "cell_type", any: ["CL:0000084"] };
const BLOOD = { field: "tissue", any: ["UBERON:0000178"] };
const COVID = { field: "disease", any: ["MONDO:0100096"] };
const HEALTHY = { field: "donor_status", any: ["healthy"] };

function answer(where: unknown, cells: number, more: Partial<CellAnswer> = {}): CellAnswer {
  return {
    query: { where },
    totals: { cells, samples: 3, studies: (more.studies ?? []).length || 1 },
    studies: [],
    filters: [
      { field: "cell_type", values: [{ value: "CL:0000084", labels: ["T cell"] }], terms_covered: 25, contributing: [fv("CL:0000904", 60, "central memory CD4-positive, alpha-beta T cell"), fv("CL:0000625", 40, "CD8-positive, alpha-beta T cell")] },
      { field: "disease", values: [{ value: "MONDO:0100096", labels: ["COVID-19"] }] },
      { field: "tissue", values: [{ value: "UBERON:0000178", labels: ["blood"] }] },
    ],
    facets: {},
    ...more,
  };
}

describe("filters as clauses", () => {
  it("round-trips values, negations and age ranges", () => {
    const where = { and: [T, { not: BLOOD }, { field: "age_years", min: 70 }] };
    const c = clausesOf(where)!;
    expect(c.map((x) => [x.field, x.not, x.any.length, x.min ?? null])).toEqual([
      ["cell_type", false, 1, null],
      ["tissue", true, 1, null],
      ["age_years", false, 0, 70],
    ]);
    expect(whereOf(c)).toEqual(where);
    expect(clausesOf({ or: [T, BLOOD] })).toBeNull();
  });
  it("says a range in words", () => {
    expect(rangeText({ min: 70 })).toBe("70 and over");
    expect(rangeText({ max: 17.9999 })).toBe("under 18");
    expect(rangeText({ min: 20, max: 40 })).toBe("20 to 40");
    expect(rangeText({ min: 45, max: 45.9999 })).toBe("45");
  });
  it("knows the same filter in another order", () => {
    expect(sameWhere({ and: [T, BLOOD] }, { and: [BLOOD, T] })).toBe(true);
    expect(sameWhere({ and: [T, BLOOD] }, { and: [T, COVID] })).toBe(false);
  });
});

describe("one question, several groups", () => {
  it("reads healthy and a disease as two groups, with the counts the search already has", () => {
    const a = answer({ and: [T, COVID, HEALTHY, BLOOD] }, 0, {
      relaxations: [
        { filter: "disease=MONDO:0100096", alone: 69373, without: 74731 },
        { filter: "donor_status=healthy", alone: 1198602, without: 17097 },
        { filter: "cell_type=CL:0000084", alone: 8140229, without: 0 },
      ],
    });
    const g = exclusiveGroups(a)!;
    expect(g.map((x) => [x.name, x.cells])).toEqual([
      ["COVID-19", 17097],
      ["Healthy", 74731],
    ]);
    expect(sameWhere(g[0].where, { and: [T, BLOOD, COVID] })).toBe(true);
    expect(sameWhere(g[1].where, { and: [T, BLOOD, HEALTHY] })).toBe(true);
    // a question that found cells, or one with no healthy side, is not split
    expect(exclusiveGroups(answer({ and: [T, COVID] }, 10))).toBeNull();
    expect(exclusiveGroups(answer({ and: [T, COVID] }, 0))).toBeNull();
  });
  it("splits on a field, holding everything else the same", () => {
    const clauses = clausesOf({ and: [T, { field: "tissue", any: ["lung", "liver"] }] })!;
    expect(namedSeveral(clauses)?.field).toBe("tissue");
    const g = splitBy(null, clauses, "tissue", [fv("lung", 10, "lung"), fv("liver", 5, "liver")]);
    expect(g.map((x) => x.name)).toEqual(["Lung", "Liver"]);
    expect(sameWhere(g[1].where, { and: [T, { field: "tissue", any: ["liver"] }] })).toBe(true);
  });
  it("names a group by what sets it apart", () => {
    const a = answer({ and: [T, BLOOD, COVID] }, 5);
    expect(nameFor(a, a.query.where)).toBe("T cell, blood, COVID-19");
    expect(nameFor(a, a.query.where, [{ where: { and: [T, BLOOD, HEALTHY] } }])).toBe("COVID-19");
  });
  it("adds a condition to a filter, replacing one on the same field", () => {
    expect(sameWhere(withClause({ and: [T, BLOOD] }, { field: "sex", any: ["female"], not: false }), { and: [T, BLOOD, { field: "sex", any: ["female"] }] })).toBe(true);
    expect(sameWhere(withClause({ and: [T, BLOOD] }, { field: "tissue", any: ["lung"], not: false }), { and: [T, { field: "tissue", any: ["lung"] }] })).toBe(true);
  });
});

describe("checking a comparison", () => {
  const group = (name: string, where: unknown, facets: Record<string, FacetValue[]>, studies: string[]) => ({
    name,
    where,
    answer: answer(where, 1000, { facets, studies: studies.map((gse_id) => ({ gse_id, cells: 10, samples: 1 })), totals: { cells: 1000, samples: 4, studies: studies.length } }),
  });
  it("leaves the compared field alone and reports what else differs", () => {
    const covid = group("COVID-19", { and: [T, COVID] }, { assay: [fv("10x 5'", 950), fv("10x 3'", 50)], sex: [fv("female", 500), fv("male", 500)], disease: [fv("MONDO:0100096", 1000, "COVID-19")] }, ["GSE1"]);
    const healthy = group("Healthy", { and: [T, HEALTHY] }, { assay: [fv("10x 3'", 800), fv("10x 5'", 200)], sex: [fv("female", 520), fv("male", 480)], donor_status: [fv("healthy", 1000)] }, ["GSE2", "GSE3"]);
    // disease, its coarse group and donor status say the same thing at different grain
    expect([...contrastFields([covid, healthy])].sort()).toEqual(["disease", "disease_group", "donor_status"]);
    const found = checkGroups([covid, healthy]);
    expect(found.map((f) => f.kind)).toEqual(["no_shared_study", "differs"]);
    const assay = found[1];
    expect(assay.field).toBe("assay");
    expect(assay.text).toContain("COVID-19 is 95% 10x 5'");
    // 10x 5' is the value best represented in both groups (95% and 20%)
    expect(assay.fix?.clause).toEqual({ field: "assay", any: ["10x 5'"], not: false });
  });
  it("offers the studies that hold every group, and says nothing when the groups are alike", () => {
    const same = { assay: [fv("10x 3'", 900), fv("10x 5'", 100)] };
    const a = group("Female", { and: [T, { field: "sex", any: ["female"] }] }, same, ["GSE1", "GSE2"]);
    const b = group("Male", { and: [T, { field: "sex", any: ["male"] }] }, same, ["GSE2", "GSE3"]);
    const found = checkGroups([a, b]);
    expect(found).toHaveLength(1);
    expect(found[0].fix?.clause).toEqual({ field: "study", any: ["GSE2"], not: false });
    const c = group("Male", b.where, same, ["GSE1", "GSE2"]);
    expect(checkGroups([a, c])).toEqual([]);
  });
  it("does not report the comparison itself under another name", () => {
    // told apart by the coarse tissue group: the finer tissue differs too, and that is the comparison, not a confounder
    const a = group("Blood", { and: [T, { field: "tissue_group", any: ["Blood / PBMC"] }] }, { tissue: [fv("UBERON:0000178", 1000, "blood")] }, ["GSE1"]);
    const b = group("Lung", { and: [T, { field: "tissue_group", any: ["Lung / airway"] }] }, { tissue: [fv("UBERON:0002048", 1000, "lung")] }, ["GSE1"]);
    expect(checkGroups([a, b])).toEqual([]);
  });
  it("does not compare a field most cells do not record", () => {
    const a = group("A", { and: [T, COVID] }, { assay: [fv("10x 5'", 100), fv("Unknown", 900)] }, ["GSE1"]);
    const b = group("B", { and: [T, HEALTHY] }, { assay: [fv("10x 3'", 1000)] }, ["GSE1"]);
    expect(checkGroups([a, b])).toEqual([]);
  });
});

describe("the reply", () => {
  it("says the filter as a phrase", () => {
    const a = answer(null, 1);
    const c = clausesOf({ and: [T, { field: "sex", any: ["female"] }, { field: "organism", any: ["Homo sapiens"] }, BLOOD, COVID, { field: "age_years", min: 70 }, { not: { field: "tissue", any: ["liver"] } }] })!;
    expect(describeCells(a, c)).toBe("female human T cells from blood, in COVID-19, from donors aged 70 and over, not from liver");
    expect(describeCells(a, clausesOf(HEALTHY)!)).toBe("cells from healthy donors");
    expect(plural("monocyte")).toBe("monocytes");
    expect(plural("T cells")).toBe("T cells");
  });
  it("tells what came back and what the atlas cannot see", () => {
    const a = answer({ and: [T, COVID] }, 100, {
      question: { q: "T cells covid zorblax", readings: [], unparsed: ["zorblax", "of"], source: "vocabulary" },
      facets: { sex: [fv("female", 60), fv("male", 40)], assay: [fv("10x 3'", 100)], tissue: [fv("blood", 10), fv("not recorded", 90)] },
      unmapped: [{ field: "disease", cells_share: 0.9355, samples_share: 0.93 }],
    });
    const r = replyTo(a);
    expect(r.read).toBe("I read that as T cells in COVID-19.");
    expect(r.unused).toEqual(["zorblax"]);
    expect(r.facts[0]).toBe("Includes central memory CD4+ T cell, CD8+ T cell.");
    expect(r.facts[1]).toBe("Where recorded: 60% are female.");
    expect(r.facts[2]).toBe("Disease is recorded for 6% of the atlas, so the count may be low.");
  });
  it("explains an empty answer by what each condition costs", () => {
    const a = answer({ and: [T, COVID, { field: "age_years", min: 70 }] }, 0, { relaxations: [{ filter: "age_years=70..", alone: 5, without: 17097 }, { filter: "disease=MONDO:0100096", alone: 3, without: 0 }] });
    expect(whyEmpty(a)).toEqual([{ filter: "age 70 and over", cells: 17097 }]);
  });
});

describe("a bundle of downloads", () => {
  it("writes a zip it can read back, byte for byte", () => {
    const enc = new TextEncoder();
    const entries = [
      { name: "Healthy/matrix.mtx.gz", data: new Uint8Array([31, 139, 8, 0, 1, 2, 3]) },
      { name: "COVID-19/obs.tsv.gz", data: new Uint8Array(1000).map((_, i) => i % 251) },
      { name: "groups.tsv", data: enc.encode("group\tcells\nHealthy\t10\n") },
    ];
    const parts = zipParts(entries);
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((at, p) => (bytes.set(p, at), at + p.length), 0);
    const back = readStoredZip(bytes);
    expect(back.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    for (let i = 0; i < entries.length; i++) expect([...back[i].data]).toEqual([...entries[i].data]);
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(() => readStoredZip(new Uint8Array(40))).toThrow();
    expect(safeName("COVID-19 / over 70")).toBe("COVID-19_over_70");
  });
});

describe("the code a visitor copies", () => {
  const lung = { and: [T, { field: "assay", any: ["10x 3'"] }] };
  it("streams more cells than one file carries with the package, by its public name", () => {
    const code = pythonFor([{ name: "cells", where: lung }], 20000);
    expect(code).toContain("from singlet import atlas");
    expect(code).toContain("singlet 1.4.11 or later");
    expect(code).toContain('"page_cells": min(10000, max_cells - got)');
    expect(code).toContain('atlas.gather(page["cells"])');
    expect(code).toContain("/api/cells/slice");
    expect(code).toMatch(/adata = cells\(\{.*\}, 20000\)\n/);
    expect(code).toContain(`"any":["10x 3'"]`);
    expect(code).not.toMatch(/singlet\.s1\b|X-Export-Next/);
  });
  it("asks Python for up to one file of cells with their labels", () => {
    const code = pythonFor([{ name: "cells", where: lung }], 5000);
    expect(code).toContain("adata = cells(");
    expect(code).toContain(", 5000, ");
    expect(code).toContain('"max_cells": min(max_cells, 10000)');
    expect(code).toContain("X-Export-Next");
    expect(code).toContain("r.status_code == 413");
    // the filter is a Python literal: an apostrophe inside a value stays inside double quotes
    expect(code).toContain(`"any":["10x 3'"]`);
    expect(code).not.toMatch(/\.s1\b|singlet\.s1/);
  });
  it("keeps every group when two have the same name or none", () => {
    const sets = [
      { name: "Healthy", where: T },
      { name: "Healthy", where: BLOOD },
      { name: " ", where: COVID },
    ];
    const py = pythonFor(sets, 5000);
    for (const key of ['"Healthy":', '"Healthy 2":', '"Group 3":']) expect(py).toContain(key);
    const r = rFor(sets, 5000);
    for (const key of ['"Healthy" =', '"Healthy 2" =', '"Group 3" =']) expect(r).toContain(key);
    expect(r).toContain("max_cells = 5000");
    expect(r).toContain('\\"field\\":\\"cell_type\\"');
  });
});

describe("greetings", () => {
  it("has fifty, each short enough for one or two lines, none repeated", () => {
    expect(GREETINGS.length).toBe(50);
    expect(new Set(GREETINGS).size).toBe(50);
    for (const g of GREETINGS) expect(g.length).toBeLessThanOrEqual(52);
  });
  it("uses a first name when there is one", () => {
    expect(greetingFor(0, null)).toBe(GREETINGS[0]);
    for (let i = 0; i < GREETINGS.length; i++) {
      const named = greetingFor(i, "Ada Lovelace");
      expect(named).toContain("Ada");
      expect(named).not.toContain("Lovelace");
      expect(named).not.toMatch(/\s[,.?]/);
    }
    expect(greetingFor(0, "Ada")).toBe("What cells do you need, Ada?");
    expect(greetingFor(123, null)).toBe(GREETINGS[123 % 50]);
  });
});
