// @vitest-environment node
/**
 * The cell-question reader against the hand-written sets (scripts/search-eval/cells), on the atlas fixture, with no model call: the
 * vocabulary reading the site, the MCP tools and the clients all start from. A change that reads fewer questions right, drops a word
 * without showing it, or finds no cells where the hand-written filter finds some fails here. `npm run eval:cells` prints the table.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import { currentReader } from "../../scripts/search-eval/cells/readers";
import { scoreAll, summarize, type Question } from "../../scripts/search-eval/cells/score";
import { runCellQuery } from "../../functions/_shared/cells/query";

const { idx, facts } = atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz"));
const load = (f: string) => (JSON.parse(readFileSync(`scripts/search-eval/cells/${f}`, "utf8")) as { questions: Question[] }).questions;
const count = (where: Parameters<typeof runCellQuery>[0]["where"]) => runCellQuery({ where, include_low_qc: false, limit: 1, offset: 0 }, idx, facts).totals.cells;
const reader = currentReader(idx, facts);
const scored = new Map<string, ReturnType<typeof scoreAll>>();
const results = (f: string) => scored.get(f) ?? scored.set(f, scoreAll(load(f), reader, count)).get(f)!;

// scoring every question against the atlas fixture takes a few seconds, more when the whole suite runs at once
describe("cell questions: the vocabulary reading, scored", { timeout: 60_000 }, () => {
  it("reads the question set right, the held-out part as well as the rest", () => {
    const rs = results("questions.json");
    expect(rs.length).toBeGreaterThanOrEqual(150);
    const dev = summarize(rs.filter((r) => r.split === "dev"));
    const held = summarize(rs.filter((r) => r.split === "held"));
    const wrong = rs.filter((r) => !r.right).map((r) => `${r.id} "${r.q}": got ${r.got}, want ${r.want}`);
    expect(dev.right / dev.n, wrong.join("\n")).toBeGreaterThanOrEqual(0.97);
    expect(held.right / held.n, wrong.join("\n")).toBeGreaterThanOrEqual(0.95);
  });

  it("reads questions written after the reader was built", () => {
    const rs = results("questions-fresh.json");
    const s = summarize(rs);
    expect(s.right / s.n, rs.filter((r) => !r.right).map((r) => r.id).join(", ")).toBeGreaterThanOrEqual(0.88);
  });

  it("uses every word or shows it as not used, and finds cells wherever the written filter does", () => {
    for (const f of ["questions.json", "questions-fresh.json"]) {
      const rs = results(f);
      expect(rs.filter((r) => r.silent.length).map((r) => `${r.id}: ${r.silent.join(", ")}`)).toEqual([]);
      expect(rs.filter((r) => r.wrongEmpty).map((r) => r.id)).toEqual([]);
    }
  });

  it("reads a comparison into two named groups, each a filter", () => {
    const p = currentReader(idx, facts)("AD vs healthy microglia");
    expect(p.groups?.a).toEqual({ and: [{ field: "cell_type", any: ["CL:0000129"] }, { field: "disease", any: ["MONDO:0004975"] }] });
    expect(p.groups?.b).toEqual({ and: [{ field: "cell_type", any: ["CL:0000129"] }, { field: "donor_status", any: ["healthy"] }] });
  });
});
