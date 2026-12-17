import { readFileSync, writeFileSync } from "node:fs";
import { atlasInputs } from "./atlas-inputs";
const { idx, facts, atlas } = atlasInputs(readFileSync(new URL("../../../src/test/fixtures/cell-atlas.bin.gz", import.meta.url)));
const out: string[] = [];
for (const [attr, m] of facts.termSamples) {
  out.push(`## ${attr}`);
  for (const [t, l] of [...m].sort((a, b) => b[1].length - a[1].length)) out.push(`${t}\t${facts.labels[t]}\t${l.length}`);
}
for (const [f, m] of Object.entries(facts.sets)) {
  out.push(`## set ${f}`);
  for (const [k, l] of Object.entries(m).sort((a, b) => b[1].length - a[1].length)) out.push(`${k}\t${facts.set_labels[k] ?? ""}\t${l.length}`);
}
out.push("## cell types");
for (const e of idx.cellTypes) out.push(`${e.id}\t${e.label}`);
out.push("## vocab", JSON.stringify(facts.vocab), JSON.stringify(atlas.vocab));
writeFileSync(process.argv[2], out.join("\n"));
