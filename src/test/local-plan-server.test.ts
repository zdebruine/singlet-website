/**
 * The cell tools hand out a plan, not cells (owner decision 2026-12-19): the samples and studies that hold the matching cells, the
 * day's study cap, and the code that keeps the cells on the user's computer (functions/_shared/cells/local-plan.ts).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import { cellFilterOf, localPlanFor } from "../../functions/_shared/cells/local-plan";
import { parseWhere, runCellQuery } from "../../functions/_shared/cells/query";
import { LIMITS } from "../../functions/_shared/product-limits";

const { idx, facts } = atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz"));
const anon = { kind: "anonymous", subject: "anon:test" } as never;
const user = { kind: "session", subject: "user:1", userId: "u1" } as never;
const run = (where: unknown) => {
  const w = parseWhere(where);
  return { w, result: runCellQuery({ where: w, include_low_qc: false, limit: 20, offset: 0 }, idx, facts) };
};

describe("cellFilterOf", () => {
  it("turns cell type, sex and UMI ranges into the code's filter, and leaves sample fields to the sample list", () => {
    const w = parseWhere({ cell_type: "T cell", sex: "female", tissue: "lung", n_umi: [1000, 5000] });
    const { filter, notes } = cellFilterOf(w, idx, facts);
    expect(filter.typesIn.map((t) => t.id)).toEqual(["CL:0000084"]);
    expect(filter.typesNone).toBe(false);
    expect(filter.sex).toEqual({ values: ["female"], none: false });
    expect(filter.umi).toEqual([1000, 5000]);
    expect(notes).toEqual([]);
  });

  it("returns what the code cannot express as a note", () => {
    const w = parseWhere({ or: [{ field: "cell_type", any: ["T cell"] }, { field: "sex", any: ["male"] }] });
    const { filter, notes } = cellFilterOf(w, idx, facts);
    expect(filter.typesIn).toEqual([]);
    expect(notes[0]).toMatch(/OR or NOT around cell-level fields/);
  });
});

describe("localPlanFor", () => {
  const { w, result } = run({ cell_type: "T cell", tissue: "lung" });

  it("names the samples and studies with their cells, an estimated size, and the code", () => {
    const a = localPlanFor({ where: w, result, idx, facts, identity: anon });
    expect(a.plan.cells).toBeGreaterThan(0);
    expect(a.plan.samples.length).toBeGreaterThan(0);
    expect(a.body.plan).toMatchObject({ matching_cells: a.plan.cells, study_cap: LIMITS.studiesPerDay.signedOut });
    expect(a.python).toContain("singlet.load(SAMPLES)");
    expect(a.python).toContain('"CL:0000084"');
    expect(a.r).toContain("singlet::singlet_load(samples)");
    // sample-level fields are settled by the sample list: no code for the tissue
    expect(a.python).not.toContain("UBERON");
    expect(a.assistant_prompt).toContain("singlet");
  });


  it("gives a signed-in caller the larger cap", () => {
    expect(localPlanFor({ where: w, result, idx, facts, identity: user }).plan.cap).toBe(LIMITS.studiesPerDay.signedIn);
    expect(localPlanFor({ where: w, result, idx, facts, identity: anon }).plan.cap).toBe(LIMITS.studiesPerDay.signedOut);
  });

  it("counts each sample's cells as the search does", () => {
    const a = localPlanFor({ where: w, result, idx, facts, identity: user });
    const rows = (a.body.plan as { samples: { gsm_id: string; cells: number }[] }).samples;
    expect(rows.reduce((n, s) => n + s.cells, 0)).toBe(Math.round(result.totals.cells));
  });
});

describe("the tools' own words", () => {
  it("tell assistants to run the package locally and promise no zip or decoded cells", async () => {
    const { CELL_TOOLS } = await import("../../functions/_shared/cells/mcp");
    const { instructions } = await import("../../functions/mcp");
    for (const n of ["export_cells", "get_cells_page"]) {
      const d = CELL_TOOLS.find((t) => t.name === n)!.description;
      expect(d, n).toMatch(/singlet\.load/);
      expect(d, n).not.toMatch(/download link|zip of|byte ranges/i);
    }
    expect(instructions(true, false)).toMatch(/does not gather or decode cells/);
    expect(instructions(true, false)).not.toMatch(/atlas\.gather|returns a plain download link/);
  });
});
