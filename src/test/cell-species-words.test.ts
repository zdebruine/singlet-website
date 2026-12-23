// @vitest-environment node
/**
 * Species words the atlas does not hold are dropped and shown, whole.
 *
 * A two-word name has to be taken in one piece: read a word at a time, "mus musculus" dropped "mus" as the species and left
 * "musculus", which UBERON lists as a synonym of muscle structure, so the question was answered with the muscle cells of a brain
 * question -- none at all -- while the reading said it had understood.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import { parseCellQuestion } from "../../functions/_shared/cells/nl";
import { runCellQuery } from "../../functions/_shared/cells/query";

const { idx, facts } = atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz"));
const read = (q: string) => parseCellQuestion(q, idx, facts);
const cells = (q: string) => runCellQuery({ where: read(q).where, include_low_qc: false, limit: 1, offset: 0 }, idx, facts).totals.cells;
const fields = (q: string) => read(q).readings.map((r) => r.field);

// the fixture's atlas, like the catalog, holds one species: the drop only happens for a species it does not have
const held = facts.vocab.organism;

describe("species words the atlas does not hold", () => {
  it.runIf(!held.includes("Mus musculus"))("reads a two-word name whole, not its second word as a tissue", () => {
    const p = read("mus musculus microglia");
    expect(p.readings.map((r) => r.text)).not.toContain("musculus");
    expect(fields("mus musculus microglia")).not.toContain("tissue");
    expect(p.unparsed).toContain("mus musculus");
    expect(p.notes.join(" ")).toContain('"mus musculus"');
  });

  it.runIf(!held.includes("Mus musculus"))("answers it with the cells of the rest of the question, not none", () => {
    expect(cells("mus musculus microglia")).toBe(cells("microglia"));
    expect(cells("mus musculus microglia")).toBeGreaterThan(0);
  });

  it.runIf(!held.includes("Mus musculus"))("still drops a one-word name and says so", () => {
    const p = read("mouse microglia");
    expect(p.unparsed).toContain("mouse");
    expect(p.notes.join(" ")).toContain("Mus musculus");
    expect(fields("mouse microglia")).toEqual(["cell_type"]);
  });

  it("keeps a species the atlas does hold as a filter", () => {
    const q = `${held[0]?.toLowerCase() ?? "human"} microglia`;
    expect(read(q).readings.some((r) => r.field === "organism")).toBe(true);
  });
});
