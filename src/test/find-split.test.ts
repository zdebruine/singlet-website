import { describe, expect, it } from "vitest";
import { FindError, fitParts, MAX_FILE_VALUES, overBudget, splitPart, type Part } from "../lib/find-api";

const refusal = (bytes: number) => new FindError("over", 413, { error: "over_budget", plan: { bytes, limits: { bytes: 64 } } });

describe("a download part too big to read at once", () => {
  it("reads how far over budget a refusal is, and nothing else as one", () => {
    expect(overBudget(refusal(128))).toBe(2);
    expect(overBudget(new FindError("x", 413, { error: "too_many_cells" }))).toBe(0);
    expect(overBudget(new FindError("x", 400))).toBe(0);
  });
  it("splits its samples in two halves by cells, keeping every sample once", () => {
    const p: Part = { where: null, maxCells: 100, base: { field: "tissue", any: ["lung"] }, samples: [{ gsm: "A", cells: 60 }, { gsm: "B", cells: 10 }, { gsm: "C", cells: 30 }] };
    const [a, b] = splitPart(p, 2);
    expect(a.samples!.map((x) => x.gsm)).toEqual(["A"]);
    expect(b.samples!.map((x) => x.gsm)).toEqual(["B", "C"]);
    expect(a.maxCells + b.maxCells).toBe(100);
    expect(b.where).toEqual({ and: [p.base, { field: "sample", any: ["B", "C"] }] });
  });
  it("asks one sample for fewer cells, in proportion to the overrun", () => {
    const [a] = splitPart({ where: null, maxCells: 10000, base: null, samples: [{ gsm: "A", cells: 10000 }] }, 1.6);
    expect(a.maxCells).toBeLessThan(10000 / 1.6);
    expect(a.maxCells).toBeGreaterThan(5000);
  });
  it("splits a group download into a file per group, then asks a group for fewer cells", () => {
    const groups = [{ name: "KO", where: 1 }, { name: "WT", where: 2 }];
    const ps = splitPart({ where: 0, maxCells: 4897, groups }, 1.3);
    expect(ps.map((p) => p.groups!.map((g) => g.name))).toEqual([["KO"], ["WT"]]);
    expect(ps.every((p) => p.maxCells === 4897)).toBe(true);
    expect(splitPart(ps[0], 1.3)[0].maxCells).toBeLessThan(4897 / 1.3);
  });
  it("splits dense groups up front, so the export never refuses a file for its values", () => {
    // a cell line: 4,897 cells a group at ~6,000 genes a cell is ~59 M values in one file
    const groups = [{ name: "treated", where: 1, gsms: ["T"] }, { name: "before", where: 2, gsms: ["B"] }];
    const parts = fitParts([{ where: 0, maxCells: 4897, groups }], () => 6000, () => 8000);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (const p of parts) expect(p.maxCells * 6000 * 1.4).toBeLessThanOrEqual(MAX_FILE_VALUES);
    const eq = fitParts([{ where: 0, maxCells: 4897, groups }], (g) => (g === "T" ? 6000 : 3000), () => 8000, true);
    expect(new Set(eq.map((p) => p.maxCells)).size).toBe(1);
    expect(fitParts([{ where: 0, maxCells: 1000, groups }], () => 6000, () => 8000)).toHaveLength(1);
    expect(overBudget(new FindError("x", 413, { error: "too_many_values" }))).toBe(2);
  });
  it("gives up on a part it cannot split", () => {
    expect(splitPart({ where: null, maxCells: 10 }, 2)).toEqual([]);
  });
});
