// @vitest-environment node
/** The model step of a cell question (functions/_shared/cells/nl-model.ts): what the model returns is checked, never trusted. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import { CELL_WORDS_SCHEMA, CELL_WORDS_SYSTEM, cellWordsPrompt, coercePicks, resolvePicks, wordsForModel } from "../../functions/_shared/cells/nl-model";
import { parseCellQuestion } from "../../functions/_shared/cells/nl";
import { withShared } from "../../functions/_shared/cells/nl-compare";

const { idx, facts } = atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz"));

describe("cell questions: the model step", () => {
  it("asks only about words the vocabulary left, and not about species, numbers or expression words", () => {
    expect(wordsForModel(["kids", "mouse", "42", "expressing", "of", "gut"])).toEqual(["kids", "gut"]);
  });

  it("keeps a pick only for a known field and words of the question, and never an id", () => {
    const raw = {
      picks: [
        { word: "kids", field: "development_stage", term: "child", negated: false },
        { word: "kids", field: "made_up_field", term: "child", negated: false },
        { word: "zebra", field: "tissue", term: "lung", negated: false },
        { word: "gut", field: "tissue", term: "UBERON:0000160", negated: false },
      ],
    };
    expect(coercePicks(raw, ["kids", "gut"]).map((p) => `${p.word}:${p.field}:${p.term}`)).toEqual(["kids:development_stage:child"]);
    expect(coercePicks("not json", ["kids"])).toEqual([]);
  });

  it("reads each name through the vocabulary: a term the atlas does not hold, or of another field, reads as nothing", () => {
    const r = resolvePicks(
      [
        { word: "gut", field: "tissue", term: "intestine", negated: false },
        { word: "flurbs", field: "disease", term: "flurbosis of the zorb", negated: false },
        { word: "lungs", field: "disease", term: "lung", negated: false },
      ],
      idx,
      facts,
    );
    expect(r.readings.map((x) => `${x.text}:${x.field}`)).toEqual(["gut:tissue"]);
    expect(r.readings[0].values.every((v) => /^UBERON:/.test(v) && facts.labels[v])).toBe(true);
    expect(r.placed).toEqual(["gut"]);
  });

  it("adds what the model read to both groups of a comparison", () => {
    const nl = parseCellQuestion("COVID-19 vs healthy zorbs", idx, facts);
    expect(nl.unparsed).toContain("zorbs");
    const extra = resolvePicks([{ word: "zorbs", field: "tissue", term: "lung", negated: false }], idx, facts);
    const both = withShared(nl, extra.readings, extra.placed);
    expect(both.unparsed).not.toContain("zorbs");
    for (const g of [both.groups!.a, both.groups!.b]) expect(JSON.stringify(g.where)).toContain("UBERON:0002048");
  });

  it("is a small call: about 300 input tokens", () => {
    const chars = CELL_WORDS_SYSTEM.length + cellWordsPrompt("COVID-19 vs healthy kids from the gut", ["kids", "gut"]).length + JSON.stringify(CELL_WORDS_SCHEMA).length;
    expect(chars / 4).toBeLessThan(500);
  });
});
