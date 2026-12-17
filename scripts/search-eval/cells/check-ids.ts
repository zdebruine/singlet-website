import { readFileSync } from "node:fs";
import { atlasInputs } from "./atlas-inputs";
const { facts, idx } = atlasInputs(readFileSync(new URL("../../../src/test/fixtures/cell-atlas.bin.gz", import.meta.url)));
const qs = JSON.parse(readFileSync(new URL("./questions.json", import.meta.url), "utf8")).questions;
const leaves = (x: any): string[] => [...(x.where ?? []), ...(x.or ?? []).flat(), ...(x.groups ? [...x.groups.a, ...x.groups.b] : [])];
const sets = new Set(Object.values(facts.sets).flatMap((m) => Object.keys(m)));
for (const q of qs) for (const l of leaves(q)) {
  const m = /^!?([a-z_]+)(>=|=)(.*)$/.exec(l)!;
  if (m[1] === "age_years") continue;
  for (const v of m[3].split("|")) {
    const ok = facts.labels[v] || idx.terms[v] || sets.has(v) || facts.descendants.has(v) || ["female", "male", "healthy", "diseased", "tissue"].includes(v);
    if (!ok) console.log("MISSING", q.id, m[1], v);
    else if (/^(CL|UBERON|MONDO|HsapDv|HANCESTRO|CHEBI|PR|ENSG)/.test(v)) {
      const d = facts.descendants.get(v);
      if (/^(UBERON|MONDO|HsapDv)/.test(v) && !d) console.log("NO-DESC", q.id, v, facts.labels[v]);
    }
  }
}
console.log(qs.length, "questions;", Object.entries(qs.reduce((m: any, q: any) => ((m[q.type] = (m[q.type] ?? 0) + 1), m), {})).map(([k, v]) => `${k} ${v}`).join(", "));
