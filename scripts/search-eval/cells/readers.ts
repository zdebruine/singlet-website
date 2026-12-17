/**
 * The readers the eval scores (./run.ts, src/test/cell-question-eval.test.ts).
 *
 * baseline: the vocabulary reading as it was on 2026-12-17 (`parseCellQuestion` of fix/disease-groupings), adapted to a Readout: one
 * filter, the words of its readings used, the words it could not place shown, the amount, and the comparison words when a disease and
 * healthy donors were both read. The site then sent the words it could not place to the model; that step is not measured here.
 *
 * current: `parseCellQuestion` of this branch, vocabulary only (no model call): its filter or two groups, its used and unparsed words,
 * amount, balance and matching.
 */
import type { CellIndex } from "../../../functions/_shared/cells/atlas-index";
import { parseCellQuestion, readAmount } from "./nl-baseline";
import { parseCellQuestion as readNow } from "../../../functions/_shared/cells/nl";
import type { SampleFacts } from "../../../functions/_shared/cells/sample-facts";
import type { Readout, Reader } from "./score";

export function baselineReader(idx: CellIndex, facts: SampleFacts): Reader {
  return (q: string): Readout => {
    const p = parseCellQuestion(q, idx, facts);
    const used = p.readings.map((r) => r.text);
    // the amount's own words ("50,000 cells") are taken out of the question: they were read
    if (p.amount) {
      const rest = new Set(readAmount(q).rest.toLowerCase().split(/\s+/));
      used.push(...q.toLowerCase().split(/\s+/).filter((w) => !rest.has(w)));
    }
    // a disease and healthy donors read as one filter that keeps both: the comparison words were used
    if (p.readings.some((r) => r.field === "disease" && r.values.includes("PATO:0000461"))) used.push("versus vs vs. compared against normal");
    return { where: p.where, unused: p.unparsed, used, amount: p.amount ?? null };
  };
}

export function currentReader(idx: CellIndex, facts: SampleFacts): Reader {
  return (q: string): Readout => {
    const p = readNow(q, idx, facts);
    return {
      where: p.where,
      groups: p.groups ? { a: p.groups.a.where, b: p.groups.b.where } : null,
      unused: p.unparsed,
      used: [...p.readings.map((r) => r.text), ...p.used],
      amount: p.amount ?? null,
      balance: p.balance ?? null,
      match: !!p.match,
    };
  };
}

export function readerFor(name: string, idx: CellIndex, facts: SampleFacts): Reader {
  if (name === "baseline") return baselineReader(idx, facts);
  if (name === "current") return currentReader(idx, facts);
  throw new Error(`no reader ${name}`);
}
