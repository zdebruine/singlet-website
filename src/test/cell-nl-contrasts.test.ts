// @vitest-environment node
// Questions that make comparisons in the forms people type: a noun left out, several comparisons, a disease named by part of its name.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import { parseCellQuestion } from "../../functions/_shared/cells/nl";
import { contrastsCounted } from "../../functions/_shared/cells/http";

const { idx, facts } = atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz"));
const read = (q: string) => parseCellQuestion(q, idx, facts);
const names = (q: string) => {
  const p = read(q);
  return (p.contrasts ?? (p.groups ? [p.groups] : [])).map((c) => `${c.a.name} | ${c.b.name}`);
};

describe("comparisons as people type them", { timeout: 60_000 }, () => {
  it.each([
    ["CD4 vs CD8 T cells", ["CD4-positive, alpha-beta T cell | CD8-positive, alpha-beta T cell"]],
    ["naive vs memory B cells in blood", ["naive B cell | memory B cell"]],
    ["type 1 vs type 2 diabetes", ["type 1 diabetes mellitus | type 2 diabetes mellitus"]],
    ["lung cancer and COPD vs healthy", ["lung cancer | healthy", "chronic obstructive pulmonary disease | healthy"]],
    ["macrophages in lung cancer vs COPD vs healthy donors", ["lung cancer | healthy", "chronic obstructive pulmonary disease | healthy"]],
    ["CD4 vs CD8 vs NK cells", ["CD4-positive, alpha-beta T cell | natural killer cell", "CD8-positive, alpha-beta T cell | natural killer cell"]],
    ["compare lung, liver and kidney macrophages", ["lung | kidney", "liver | kidney"]],
    ["COPD vs healthy and lung cancer vs healthy", ["chronic obstructive pulmonary disease | healthy", "lung cancer | healthy"]],
    ["COPD vs healthy; male vs female", ["chronic obstructive pulmonary disease | healthy", "male | female"]],
    ["lung cancer or COPD vs healthy", ["lung cancer or chronic obstructive pulmonary disease | healthy"]],
  ])("%s", (q, want) => {
    expect(names(q)).toEqual(want);
    expect(read(q).unparsed).toEqual([]);
  });

  it("holds what one piece names alone for every comparison", () => {
    const p = read("macrophages in lung cancer vs COPD vs healthy donors");
    for (const c of p.contrasts!) for (const g of [c.a, c.b]) expect(JSON.stringify(g.where)).toContain('"field":"cell_type"');
    const counted = contrastsCounted(p.contrasts!, null, { where: null, include_low_qc: false, limit: 1, offset: 0 }, { idx, facts } as never) as unknown as { a: { counts: { cells: number } }; b: { counts: { cells: number } } }[];
    expect(counted).toHaveLength(2);
    expect(counted[0].b.counts).toEqual(counted[1].b.counts);
    expect(counted.every((c) => c.a.counts.cells > 0 && c.b.counts.cells > 0)).toBe(true);
  });

  it("reads separate comparisons one by one, with what the end of the question names on each", () => {
    const p = read("COPD vs healthy and male vs female in lung");
    expect(p.contrasts).toHaveLength(2);
    for (const c of p.contrasts!) for (const g of [c.a, c.b]) expect(JSON.stringify(g.where)).toContain("UBERON:0002048");
    expect(JSON.stringify(p.contrasts![1])).not.toContain("MONDO:0005002");
  });

  it("keeps the comparison it can read when the other has words it cannot place", () => {
    const p = read("smokers vs nonsmokers and COPD vs healthy in lung");
    expect(p.contrasts!.map((c) => `${c.a.name} | ${c.b.name}`)).toEqual(["chronic obstructive pulmonary disease | healthy"]);
    expect(p.unparsed).toEqual(["smokers", "nonsmokers"]);
  });

  it("reads a disease from part of its name", () => {
    const p = read("macrophages in pulmonary fibrosis");
    expect(p.unparsed).toEqual([]);
    expect(p.readings.find((r) => r.field === "disease")?.labels.join()).toMatch(/pulmonary fibrosis/);
  });
});
