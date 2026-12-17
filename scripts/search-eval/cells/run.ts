/**
 * Scores cell-question reading against the hand-written set, offline: the atlas fixture stands in for the site, and no model is called.
 *
 *   npm run eval:cells                       # the reading as it is now, by type, dev and held-out apart
 *   npm run eval:cells -- --fail             # and every dev question it gets wrong, with what it read (--held for the held-out ones too)
 *   npm run eval:cells -- --json out.json    # every result, for a before/after diff
 *   npm run eval:cells -- --base before.json # compare with an earlier --json run
 *   npm run eval:cells -- --set fresh        # the questions written after the reader was built (questions-fresh.json)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { atlasInputs } from "./atlas-inputs";
import { scoreAll, summarize, table, type Question, type Result } from "./score";
import { readerFor } from "./readers";
import { runCellQuery } from "../../../functions/_shared/cells/query";

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const has = (k: string) => process.argv.includes(`--${k}`);

const { idx, facts } = atlasInputs(readFileSync(new URL("../../../src/test/fixtures/cell-atlas.bin.gz", import.meta.url)));
const all = (JSON.parse(readFileSync(new URL(arg("set") === "fresh" ? "./questions-fresh.json" : "./questions.json", import.meta.url), "utf8")) as { questions: Question[] }).questions;
const count = (where: Parameters<typeof runCellQuery>[0]["where"]) => runCellQuery({ where, include_low_qc: false, limit: 1, offset: 0 }, idx, facts).totals.cells;
const name = arg("reader") ?? "current";
const rs = scoreAll(all, readerFor(name, idx, facts), count);
console.log(table(rs, name));
const s = summarize(rs);
console.log(`\n${s.right}/${s.n} right; ${s.filter} filters right; ${s.silent} questions drop a word silently; ${s.wrongEmpty} empty where they should not be.`);
if (has("fail"))
  for (const r of rs.filter((x) => !x.right && (x.split === "dev" || has("held") || arg("set") === "fresh")))
    console.log(`\n${r.id} [${r.split}] "${r.q}"${r.filter ? "" : `\n   got  ${r.got}\n   want ${r.want}`}${r.silent.length ? `\n   dropped silently: ${r.silent.join(", ")}` : ""}${r.unused ? "" : "\n   a word that must be shown as not used is not"}${r.extras ? "" : "\n   amount / balance / matching not read"}${r.wrongEmpty ? "\n   finds no cells" : ""}`);
const out = arg("json");
if (out) writeFileSync(out, JSON.stringify(rs, null, 1));
const base = arg("base");
if (base) {
  const before = new Map((JSON.parse(readFileSync(base, "utf8")) as Result[]).map((r) => [r.id, r]));
  const fixed = rs.filter((r) => r.right && !before.get(r.id)?.right).map((r) => r.id);
  const broke = rs.filter((r) => !r.right && before.get(r.id)?.right).map((r) => r.id);
  console.log(`\nagainst ${base}: ${fixed.length} now right, ${broke.length} no longer right${broke.length ? `: ${broke.join(", ")}` : ""}`);
}
