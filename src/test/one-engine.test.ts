// @vitest-environment node
/**
 * One question, one answer: the search page, search_cells (/api/cells), build_contrast (/api/cells/contrast, the MCP tool and the Python
 * and R clients' contrast calls) and find_matched_controls read a comparison the same way. Checked on the atlas fixture, with no model.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import { parseCellQuestion } from "../../functions/_shared/cells/nl";
import { groupsCounted, questionBody, readQuestion, type Inputs, type ParsedRequest } from "../../functions/_shared/cells/http";
import { contrastAnswer } from "../../functions/_shared/cells/contrast-question";
import { canonicalWhere, runCellQuery } from "../../functions/_shared/cells/query";
import { Cube, type CubeWire } from "../../src/lib/cube";
import { fromAnswer, merge } from "../../src/lib/contrasts";
import type { FindAnswer } from "../../src/lib/find-api";
import type { AppEnv } from "../../functions/_shared/env";
import type { Identity } from "../../functions/_shared/identity";

const { idx, facts, atlas } = atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz"));
const inputs: Inputs = { idx, facts, ms: { index: 0, facts: 0 }, cold: { index: false, facts: "test" } };
const cube = new Cube(atlas as unknown as CubeWire);
const anon = { kind: "anonymous", subject: "anon:test" } as Identity;
const request = (q: string): ParsedRequest => ({ query: { where: null, include_low_qc: false, limit: 1, offset: 0 }, q, ai: false, pageCells: 1, cursor: null, modalities: null, cube: false });
const key = (e: unknown) => canonicalWhere(e as never);

const QUESTIONS = [
  "AD vs healthy microglia",
  "IPF lung with controls matched on age and sex",
  "COVID-19 compared with healthy PBMCs",
  "male vs female T cells",
  "dexamethasone treated macrophages and their controls",
  "lung tumor versus adjacent normal",
  "multiple sclerosis cases with healthy controls balanced by sex",
  "compare lung and liver macrophages",
];

describe("one engine for a comparison question", { timeout: 60_000 }, () => {
  for (const q of QUESTIONS) {
    it(`reads "${q}" the same everywhere`, async () => {
      const nl = parseCellQuestion(q, idx, facts);
      expect(nl.groups, q).toBeTruthy();
      const want = [key(nl.groups!.a.where), key(nl.groups!.b.where)];

      // search_cells and the page's request: /api/cells reads the question with the same reader (no model with ai=0)
      const read = await readQuestion({} as AppEnv, anon, () => undefined, request(q), inputs);
      expect([key(read.groups!.a.where), key(read.groups!.b.where)]).toEqual(want);
      const groups = groupsCounted(read.groups!, null, request(q).query, inputs);
      const body = questionBody(q, { ...read, groups });

      // build_contrast (API, MCP tool, clients): the same two groups
      const c = contrastAnswer({ a: null, b: null, scope: "any", include_low_qc: false, limit: 5, question: q }, idx, facts);
      expect(c.groups.map((g) => key(g.where))).toEqual(want);
      expect(c.groups.map((g) => g.cells)).toEqual([groups.a.counts!.cells, groups.b.counts!.cells]);
      expect(c.groups.map((g) => g.donors)).toEqual([groups.a.counts!.donors, groups.b.counts!.donors]);

      // the page: the same groups, and the samples it keeps for each are the samples the server counts
      const answer = { query: { where: read.where }, question: body, totals: { cells: 0, samples: 0, studies: 0 }, filters: [] } as unknown as FindAnswer;
      const page = fromAnswer(cube, answer);
      expect(page.contrasts).toHaveLength(1);
      const sides = [page.contrasts[0].a, page.contrasts[0].b];
      for (const [i, g] of [nl.groups!.a, nl.groups!.b].entries()) {
        const per = runCellQuery({ where: g.where, include_low_qc: false, limit: 1, offset: 0 }, idx, facts).perSample;
        const server = new Set<string>();
        per.forEach((n, s) => n > 0 && server.add(facts.gsm[s]));
        const kept = cube.tally(merge(page.shared, sides[i].c)).perSample;
        expect(new Set(cube.w.samples.gsm.filter((_, s) => kept[s] > 0)), `${q}: group ${i ? "b" : "a"}`).toEqual(server);
      }
    });
  }

  it("names healthy controls the same way in find_matched_controls as in the reading", () => {
    // find_matched_controls is study-level (D1): its healthy_where is the cell engine's own control filter for a disease
    const nl = parseCellQuestion("COPD cases and controls", idx, facts);
    expect(JSON.stringify(nl.groups!.b.where)).toContain('{"field":"donor_status","any":["healthy"]}');
    const src = readFileSync("functions/_shared/mcp-tools.ts", "utf8");
    expect(src).toContain('healthy_where: { and: [{ field: "study", any: [c.r.gse_id] }, { field: "donor_status", any: ["healthy"] }] }');
  });

  it("says when adjacent normal cannot be held to the tumour's disease or organ", () => {
    expect(parseCellQuestion("lung adenocarcinoma vs adjacent normal", idx, facts).notes.join(" ")).toMatch(/Adjacent normal is not limited to lung adenocarcinoma/);
    expect(parseCellQuestion("lung tumour versus adjacent normal", idx, facts).notes.join(" ")).toMatch(/Adjacent normal is limited to lung, a tissue/);
    const c = contrastAnswer({ a: null, b: null, scope: "any", include_low_qc: false, limit: 5, question: "lung adenocarcinoma vs adjacent normal" }, idx, facts);
    expect(c.notes.join(" ")).toMatch(/Adjacent normal is not limited/);
  });

  it("counts samples that record no donor as possible donors, and says so", () => {
    const c = contrastAnswer({ a: null, b: null, scope: "any", include_low_qc: false, limit: 5, question: "IPF lung with controls matched on age and sex" }, idx, facts);
    expect(c.verdict.reasons.join(" ")).toMatch(/record no donor and are counted as one donor each|with no donor recorded/);
  });

  it("routes every surface through the same reader", () => {
    const read = (f: string) => readFileSync(f, "utf8");
    expect(read("functions/api/cells/contrast.ts")).toContain("contrastAnswer(");
    expect(read("functions/_shared/cells/mcp.ts")).toContain("contrastAnswer(");
    expect(read("functions/_shared/cells/http.ts")).toMatch(/readQuestion[\s\S]*parseCellQuestion\(p\.q!/);
    expect(read("src/pages/Find.tsx")).toContain("fromAnswer(cube, answer)");
  });
});
