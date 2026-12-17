import { readFileSync } from "node:fs";
import { atlasInputs } from "./atlas-inputs";
import { parseCellQuestion } from "../../../functions/_shared/cells/nl";
import { runCellQuery } from "../../../functions/_shared/cells/query";
const { idx, facts } = atlasInputs(readFileSync(new URL("../../../src/test/fixtures/cell-atlas.bin.gz", import.meta.url)));
const all = runCellQuery({ where: null, include_low_qc: false, limit: 1, offset: 0 }, idx, facts);
console.log("all", all.totals);
for (const q of process.argv.slice(2)) {
  const p = parseCellQuestion(q, idx, facts);
  const r = runCellQuery({ where: p.where, include_low_qc: false, limit: 1, offset: 0 }, idx, facts);
  console.log(JSON.stringify(q), "=>", JSON.stringify(p.readings.map((x) => `${x.negated ? "not " : ""}${x.field}=${x.values.join("|")} [${x.labels.join("|")}]${x.min != null || x.max != null ? ` ${x.min}..${x.max}` : ""}`)), "unparsed", JSON.stringify(p.unparsed), "cells", r.totals.cells, "samples", r.totals.samples);
}
