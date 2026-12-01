import { describe, expect, it } from "vitest";
import { bestSteadyState, bindingStageId, measuredRate, type Ceilings } from "../lib/hpc-ceilings";

const table: Ceilings = {
  updated_at: "2026-12-01T11:14:00Z",
  stages: [
    { id: "download", label: "Download", ceiling: 5.5, ceiling_max: 6.9, ref_gbps: 6.5 },
    { id: "h100", label: "H100", ceiling: 3.9, ceiling_max: 4.4, group: "compute" },
    { id: "small_gpu", ceiling: 1.0, group: "compute" },
    { id: "bigmem", ceiling: 0.1, group: "compute" },
    { id: "shipping", ceiling: 6.0 },
  ],
};

describe("best steady state", () => {
  it("sums parallel lanes and takes the smallest stage", () => {
    const b = bestSteadyState(table)!;
    expect(b.low).toBeCloseTo(5.0);
    expect(b.high).toBeCloseTo(5.5);
    expect(b.binding).toBe("compute");
    expect(bindingStageId(table, b)).toBe("h100");
  });
  it("lets the table state the answer", () => {
    const b = bestSteadyState({ ...table, best: { low: 3.9, high: 4.4, binding: "h100" } })!;
    expect([b.low, b.high, b.binding]).toEqual([3.9, 4.4, "h100"]);
  });
  it("is null without stages", () => {
    expect(bestSteadyState(null)).toBeNull();
    expect(bestSteadyState({ updated_at: "x", stages: [] })).toBeNull();
  });
});

describe("measuredRate", () => {
  it("converts download Gbit/s through the reference point", () => {
    expect(measuredRate(table.stages[0], undefined, 3.25)).toBeCloseTo(2.75);
    expect(measuredRate(table.stages[0], undefined, null)).toBeNull();
  });
  it("reads the other stages from the snapshot", () => {
    expect(measuredRate(table.stages[1], { h100: { m1h: 3.25 } }, 1)).toBe(3.25);
    expect(measuredRate(table.stages[1], {}, 1)).toBeNull();
  });
});
