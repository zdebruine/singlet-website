// @vitest-environment node
/**
 * The cells of a download as a sample spread across studies (functions/_shared/cells/spread.ts): the allocation (a floor per study,
 * the rest in proportion, leftovers passed on), the choice of studies and samples, the cell-index requests, and the cut of each
 * sample's returned cells to its share. Pure functions: no index, no network.
 */
import { describe, expect, it } from "vitest";
import {
  apportion,
  chooseStudies,
  keepOrder,
  pickSamples,
  planRequests,
  planSpread,
  spreadLimits,
  REQUEST_CELLS,
  takeCells,
  type PlannedSample,
  type SpreadSample,
} from "../../functions/_shared/cells/spread";
import { mergeGroupPages } from "../../functions/_shared/cells/export";
import { exportCellsText } from "../../functions/_shared/cells/mcp";
import { groupsReadme } from "../../src/lib/group-bundle";

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

/** A study's samples: `cells` per sample, GSMs numbered from `base`. */
function study(gse: string, base: number, cells: number[]): SpreadSample[] {
  return cells.map((c, i) => ({ si: base + i, gsm: `GSM${base + i}`, gse, cells: c, budget: c }));
}

describe("apportion", () => {
  it("gives every item its floor, then the rest in proportion", () => {
    // 1,000 over weights 9,000 / 900 / 100 with a floor of 50: 50 each, then 850 split 9:0.9:0.1
    const q = apportion(1000, [9000, 900, 100], [9000, 900, 100], 50);
    expect(sum(q)).toBe(1000);
    expect(q[2]).toBeGreaterThanOrEqual(50);
    expect(q).toEqual([815, 127, 58]);
    // without the floor the small item would get 10
    expect(apportion(1000, [9000, 900, 100], [9000, 900, 100])).toEqual([900, 90, 10]);
  });

  it("passes what a capped item cannot take to the others, in proportion", () => {
    // the second item holds only 30; its share goes to the first and third (2:1)
    const q = apportion(900, [1, 1, 1], [1000, 30, 1000]);
    expect(q[1]).toBe(30);
    expect(sum(q)).toBe(900);
    expect(Math.abs(q[0] - q[2])).toBeLessThanOrEqual(1);
    // a floor larger than an item's cap gives it everything it has
    expect(apportion(100, [5, 5], [3, 1000], 20)).toEqual([3, 97]);
  });

  it("never gives more than there is, and lowers a floor that does not fit", () => {
    expect(apportion(50, [1, 1], [10, 15])).toEqual([10, 15]);
    expect(apportion(5, [1, 1, 1, 1, 1, 1, 1, 1, 1, 1], new Array(10).fill(100), 3).reduce((a, b) => a + b, 0)).toBe(5);
    expect(apportion(0, [1, 2], [5, 5], 1)).toEqual([0, 0]);
  });

  it("is deterministic: ties go to the earlier item", () => {
    expect(apportion(5, [1, 1], [10, 10])).toEqual([3, 2]);
    expect(apportion(5, [1, 1], [10, 10])).toEqual(apportion(5, [1, 1], [10, 10]));
  });
});

describe("studies and samples", () => {
  it("takes the largest studies, the groups taking turns, a shared study serving both", () => {
    const a = [
      { gse: "GSE1", cells: 100 },
      { gse: "GSE2", cells: 90 },
      { gse: "GSE3", cells: 10 },
    ];
    const b = [
      { gse: "GSE1", cells: 50 },
      { gse: "GSE4", cells: 40 },
      { gse: "GSE5", cells: 30 },
    ];
    expect([...chooseStudies([a, b], 3)]).toEqual(["GSE1", "GSE4", "GSE2"]);
    expect(chooseStudies([a, b], 10).size).toBe(5);
  });

  it("picks the largest sample, then evenly down the ranking", () => {
    expect(pickSamples([10, 9, 8, 7, 6, 5, 4, 3, 2, 1], 3)).toEqual([10, 7, 4]);
    expect(pickSamples([3, 2, 1], 5)).toEqual([3, 2, 1]);
  });
});

describe("planSpread", () => {
  // the shape of the IPF T-cell export: one study far larger than the rest
  const ipf = [...study("GSE136831", 100, [3000, 2500, 2000, 1500, 1000, 688]), ...study("GSE135893", 200, [2752, 1182, 1000, 900, 700, 531]), ...study("GSE253348", 300, [4790]), ...study("GSE159354", 400, [1268, 732, 730, 500, 404]), ...study("GSE156310", 500, [1188, 761]), ...study("GSE159585", 600, [500, 376])];

  it("draws from every study: a floor for each, the rest in proportion to matching cells", () => {
    const [g] = planSpread([ipf], 2000);
    expect(g.quota).toBe(2000);
    expect(g.studies.map((s) => s.gse).sort()).toEqual(["GSE135893", "GSE136831", "GSE156310", "GSE159354", "GSE159585", "GSE253348"]);
    const q = Object.fromEntries(g.studies.map((s) => [s.gse, s.quota]));
    const floor = Math.floor(2000 / (4 * 6));
    for (const s of g.studies) expect(s.quota).toBeGreaterThanOrEqual(floor);
    // the largest study gets the most, the smallest at least its floor, and the order follows matching cells
    expect(q.GSE136831).toBeGreaterThan(q.GSE135893);
    expect(q.GSE135893).toBeGreaterThan(q.GSE159585);
    // in proportion after the floors: 10,688 / 29,002 of the rest, within rounding
    const rest = 2000 - 6 * floor;
    expect(Math.abs(q.GSE136831 - (floor + (rest * 10688) / 29002))).toBeLessThan(2);
    // and each study's share is spread over its drawn samples in proportion to their cells, summing back to the study's
    for (const s of g.studies) expect(sum(g.samples.filter((x) => x.gse === s.gse).map((x) => x.quota))).toBe(s.quota);
    const big = g.samples.filter((x) => x.gse === "GSE136831");
    expect(big[0].quota).toBeGreaterThan(big[big.length - 1].quota);
  });

  it("gives the same plan for the same input", () => {
    expect(planSpread([ipf], 2000)).toEqual(planSpread([ipf], 2000));
    expect(planSpread([[...ipf].reverse()], 2000)).toEqual(planSpread([ipf], 2000));
  });

  it("passes a small study's leftover to the others", () => {
    // GSE9 has 40 matching cells, fewer than its floor (2,000 / 8 = 250): it gives all 40 and the rest goes to the others
    const s = [...study("GSE1", 1, [5000, 5000]), ...study("GSE9", 9, [40])];
    const [g] = planSpread([s], 2000);
    const q = Object.fromEntries(g.studies.map((x) => [x.gse, x.quota]));
    expect(q.GSE9).toBe(40);
    expect(q.GSE1).toBe(1960);
    expect(g.quota).toBe(2000);
    // fewer cells than asked in all: every cell is taken
    const [all] = planSpread([study("GSE9", 9, [40, 30])], 2000);
    expect(all.quota).toBe(70);
  });

  it("caps the studies at the file's limit and the samples at its share of the slots", () => {
    const many: SpreadSample[] = [];
    for (let k = 0; k < 14; k++) many.push(...study(`GSE${100 + k}`, 1000 * (k + 1), new Array(10).fill(100 + k)));
    const [g] = planSpread([many], 5000, { maxSamples: 30 });
    expect(g.studies.length).toBe(10);
    // the ten largest studies (GSE104 .. GSE113)
    expect(g.studies.map((s) => s.gse).sort()[0]).toBe("GSE104");
    expect(g.samples.length).toBeLessThanOrEqual(30);
    for (const s of g.studies) expect(s.chosen).toBeGreaterThanOrEqual(1);
    expect(g.matching).toEqual({ cells: sum(many.map((s) => s.cells)), samples: 140, studies: 14 });
  });

  it("draws from fewer samples when they are large, keeping one per study", () => {
    const big = [...study("GSE1", 1, new Array(8).fill(20_000)), ...study("GSE2", 100, new Array(4).fill(15_000)), ...study("GSE3", 200, [5000])];
    const [all] = planSpread([big], 5000);
    expect(all.samples.length).toBe(13);
    const [few] = planSpread([big], 5000, { maxSampleCells: 100_000 });
    expect(sum(few.samples.map((x) => x.cells))).toBeLessThanOrEqual(100_000);
    expect(few.studies.map((x) => x.chosen)).toEqual([2, 3, 1]);
    // never below one sample per study, however small the allowance
    const [one] = planSpread([big], 5000, { maxSampleCells: 1 });
    expect(one.studies.map((x) => x.chosen)).toEqual([1, 1, 1]);
    expect(one.quota).toBe(5000);
  });

  it("narrows a file the data Worker refused as too large to read: half the studies and samples, the same cells", () => {
    const many = (base: number) => Array.from({ length: 8 }, (_, k) => study(`GSE${base + k}`, (base + k) * 10, [20_000 - k, 15_000])).flat();
    const lim = spreadLimits(true);
    const plans = planSpread([many(100), many(200)], 5000, { maxStudies: lim.maxStudies, maxSamples: lim.maxSamples });
    expect(new Set(plans.flatMap((p) => p.studies.map((s) => s.gse))).size).toBe(lim.maxStudies);
    expect(plans.reduce((n, p) => n + p.samples.length, 0)).toBeLessThanOrEqual(lim.maxSamples);
    expect(plans.map((p) => p.quota)).toEqual([5000, 5000]);
  });

  it("samples each group across its own studies, sharing the file's studies and samples", () => {
    const healthy = [...study("GSE1", 1, [9000, 8000]), ...study("GSE2", 10, [4000]), ...study("GSE3", 20, [500])];
    const ipfLung = [...study("GSE1", 1, [7000, 6000]), ...study("GSE4", 30, [5000, 3000]), ...study("GSE5", 40, [300])];
    const [h, i] = planSpread([healthy, ipfLung], 5000);
    expect(h.quota).toBe(5000);
    expect(i.quota).toBe(5000);
    expect(h.studies.map((s) => s.gse).sort()).toEqual(["GSE1", "GSE2", "GSE3"]);
    expect(i.studies.map((s) => s.gse).sort()).toEqual(["GSE1", "GSE4", "GSE5"]);
    // each group's samples come only from studies that match it
    expect(new Set(i.samples.map((s) => s.gse))).toEqual(new Set(["GSE1", "GSE4", "GSE5"]));
    // and every study of a group gives at least its floor (5,000 / 12)
    for (const g of [h, i]) for (const s of g.studies) expect(s.quota).toBeGreaterThanOrEqual(Math.min(s.capacity, Math.floor(5000 / 12)));
    // at most 10 studies across the groups together
    const many = (base: number) => Array.from({ length: 8 }, (_, k) => study(`GSE${base + k}`, (base + k) * 10, [1000 - k])).flat();
    const plans = planSpread([many(100), many(200)], 5000);
    expect(new Set(plans.flatMap((p) => p.studies.map((s) => s.gse))).size).toBe(10);
    expect(plans.map((p) => p.studies.length)).toEqual([5, 5]);
  });
});

describe("cell-index requests", () => {
  const planned = (gse: string, gsm: number, cells: number, quota: number, budget = cells): PlannedSample => ({ si: gsm, gsm: `GSM${gsm}`, gse, cells, budget, quota });

  it("asks for exactly the group's cells, one request for studies that need the same fraction", () => {
    const r = planRequests([planned("GSE1", 1, 3000, 300), planned("GSE1", 2, 2000, 200), planned("GSE2", 3, 4000, 400)], 4);
    expect(r).toHaveLength(1);
    expect(r[0].n).toBe(900);
    expect(r[0].samples.map((s) => s.gsm)).toEqual(["GSM1", "GSM2", "GSM3"]);
  });

  it("puts a study that needs a much larger fraction (a floor) in its own request, within the allowance", () => {
    const r = planRequests([planned("GSE9", 9, 400, 300), planned("GSE1", 1, 200_000, 2000), planned("GSE1", 2, 150_000, 1500)], 4);
    expect(r.map((x) => x.samples.map((s) => s.gsm))).toEqual([["GSM9"], ["GSM1", "GSM2"]]);
    expect(r.map((x) => x.n)).toEqual([300, 3500]);
    // with one request allowed, everything goes in it, still for the group's total
    const one = planRequests([planned("GSE9", 9, 400, 300), planned("GSE1", 1, 200_000, 2000)], 1);
    expect(one).toHaveLength(1);
    expect(one[0].n).toBe(2300);
  });

  it("asks for more when the filter is applied here (the index draws from every cell)", () => {
    // 1,000 matching cells among 4,000: a share of 100 needs 400 of the sample's cells
    expect(planRequests([planned("GSE1", 1, 1000, 100, 4000)], 2)[0].n).toBe(400);
  });
});

describe("takeCells", () => {
  const s = (gse: string, gsm: number, quota: number): PlannedSample => ({ si: gsm, gsm: `GSM${gsm}`, gse, cells: 10_000, budget: 10_000, quota });
  const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);

  it("keeps each sample's share, the same columns every time, in runs of neighboring columns", () => {
    const got = new Map([
      ["GSM1", range(0, 1000)],
      ["GSM2", range(0, 500)],
    ]);
    const plan = [s("GSE1", 1, 200), s("GSE2", 2, 100)];
    const a = takeCells(plan, got);
    expect(a.get("GSM1")).toHaveLength(200);
    expect(a.get("GSM2")).toHaveLength(100);
    expect(takeCells(plan, new Map([...got].map(([k, v]) => [k, [...v].reverse()])))).toEqual(a);
    expect(keepOrder("GSM1", range(0, 300))).toEqual(keepOrder("GSM1", range(0, 300).reverse()));
  });

  it("keeps whole runs of neighboring columns (the index's chunks), cutting only the last one", () => {
    // ten runs of 35 columns, 100 apart, as the index returns chunks
    const cols = Array.from({ length: 10 }, (_, k) => range(100 * k, 100 * k + 35)).flat();
    const kept = takeCells([s("GSE1", 1, 80)], new Map([["GSM1", cols]])).get("GSM1")!;
    expect(kept).toHaveLength(80);
    const runs = new Set(kept.map((c) => Math.floor(c / 100)));
    expect(runs.size).toBe(3);
    // the runs are in fixed-seed order, not the first columns
    expect(kept).toEqual(takeCells([s("GSE1", 1, 80)], new Map([["GSM1", cols]])).get("GSM1"));
  });

  it("passes a sample's shortfall to its own study first, then to the others", () => {
    const plan = [s("GSE1", 1, 100), s("GSE1", 2, 100), s("GSE2", 3, 100)];
    // GSM1 returned only 40 cells: its study's other sample takes the 60
    const a = takeCells(
      plan,
      new Map([
        ["GSM1", range(0, 40)],
        ["GSM2", range(0, 1000)],
        ["GSM3", range(0, 1000)],
      ])
    );
    expect([a.get("GSM1")!.length, a.get("GSM2")!.length, a.get("GSM3")!.length]).toEqual([40, 160, 100]);
    // when the whole study is short, the other study takes it
    const b = takeCells(
      plan,
      new Map([
        ["GSM1", range(0, 40)],
        ["GSM2", range(0, 50)],
        ["GSM3", range(0, 1000)],
      ])
    );
    expect([b.get("GSM1")!.length, b.get("GSM2")!.length, b.get("GSM3")!.length]).toEqual([40, 50, 210]);
  });
});

describe("disclosure", () => {
  it("lists each group's cells per study and samples in the merged manifest", () => {
    const m = mergeGroupPages([
      { name: "Healthy", where: { field: "disease", any: ["PATO:0000461"] }, matching: { cells: 10, samples: 2, studies: 2 }, cells: [["GSM1", [1, 2]], ["GSM3", [5]]], gse: { GSM1: "GSE1", GSM3: "GSE2" }, samples_drawn: 2 },
      { name: "IPF", where: { field: "disease", any: ["MONDO:0800504"] }, matching: { cells: 5, samples: 1, studies: 1 }, cells: [["GSM1", [2, 3]]], gse: { GSM1: "GSE1" }, samples_drawn: 1 },
    ]);
    expect(m.groups[0]).toMatchObject({ name: "Healthy", exported_cells: 3, samples_in_file: 2, studies: { GSE1: 2, GSE2: 1 } });
    expect(m.overlap).toBe(1);
    expect(m.cells).toEqual([
      ["GSM1", [1, 2, 3]],
      ["GSM3", [5]],
    ]);
  });

  it("says the cells are a sample spread across studies, in the README and the MCP text", () => {
    const readme = groupsReadme(
      [{ name: "IPF", where: {}, matching: { cells: 100, samples: 4, studies: 3 }, exported_cells: 20, studies: { GSE1: 12, GSE2: 8 }, cells: {}, samples_in_file: 3 }],
      { when: new Date("2026-12-11"), cells: 20, overlap: 0, folder: "f", sampling: { rule: "A sample spread across studies: ...", organism: "Homo sapiens" } }
    );
    expect(readme).toContain("a sample spread across the studies that match it");
    expect(readme).toContain("20 cells from 2 studies and 3 samples");
    expect(readme).toContain("GSE1 (12), GSE2 (8)");
    expect(readme).toContain("singlet.read_cells(");
    const text = exportCellsText({
      link: "https://singlet.bio/api/cells/export?where=x",
      page: { cells: 20, samples: 3 },
      progress: { cells_total: 100, samples_total: 4 },
      next_link: "https://singlet.bio/api/cells/export?where=x&cursor=c",
      samples: [
        { gsm_id: "GSM1", gse_id: "GSE1", cells: 12 },
        { gsm_id: "GSM2", gse_id: "GSE2", cells: 8 },
      ],
      sampling: { studies: { GSE1: 12, GSE2: 8 } },
      query: {},
    });
    expect(text).toContain("sampled across 2 studies");
    expect(text).toContain("Cells per study: GSE1 12, GSE2 8");
    expect(text).toContain("accession order");
  });
});
