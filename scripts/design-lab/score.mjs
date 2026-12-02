// Design lab: combine the judges' score files into one scoreboard.
//   node scripts/design-lab/score.mjs --run baseline [--panel id1,id2,...]
// Reads design-lab-out/<run>/judgments/*.json ({ judge, sites: [{ id, scores: {...}, strengths, weaknesses }] })
// Writes design-lab-out/<run>/scoreboard.json and prints a table.
//
// Judges who saw different sets of sites are put on one scale through the sites they share (the anchors):
// each judge's scores are shifted so that their mean over the anchors equals the all-judge mean over the anchors.
import fs from "node:fs/promises";
import path from "node:path";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : dflt;
};
const RUN = arg("run", "baseline");
const PANEL = arg("panel", "")?.split(",").filter(Boolean);
const DIR = path.resolve(arg("out", "design-lab-out"), RUN);

export const FAMILIES = {
  visual: { weight: 0.3, measures: ["first_impression", "visual_craft", "imagery", "brand"] },
  clarity: { weight: 0.3, measures: ["value_prop", "action_clarity", "trust", "content"] },
  usability: { weight: 0.2, measures: ["navigation", "mobile", "accessibility", "performance"] },
  agent: { weight: 0.2, measures: ["machine_readable_content", "agent_affordances"] },
};
const MEASURES = Object.values(FAMILIES).flatMap((f) => f.measures);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const overall = (s) => Object.values(FAMILIES).reduce((n, f) => n + f.weight * mean(f.measures.map((m) => s[m])), 0);

const files = (await fs.readdir(path.join(DIR, "judgments")).catch(() => [])).filter((f) => f.endsWith(".json"));
const judges = [];
for (const f of files) {
  const j = JSON.parse(await fs.readFile(path.join(DIR, "judgments", f), "utf8"));
  judges.push({ name: j.judge ?? f.replace(/\.json$/, ""), sites: j.sites.filter((s) => MEASURES.every((m) => Number.isFinite(s.scores?.[m]))) });
}
if (!judges.length) {
  console.error("no judgments found");
  process.exit(1);
}

// Anchors: sites every judge scored.
const seen = judges.map((j) => new Set(j.sites.map((s) => s.id)));
const anchors = [...seen[0]].filter((id) => seen.every((s) => s.has(id)));
const sameSet = seen.every((s) => s.size === anchors.length);
const shift = Object.fromEntries(judges.map((j) => [j.name, Object.fromEntries(MEASURES.map((m) => [m, 0]))]));
if (!sameSet && anchors.length) {
  for (const m of MEASURES) {
    const per = judges.map((j) => mean(j.sites.filter((s) => anchors.includes(s.id)).map((s) => s.scores[m])));
    const all = mean(per);
    judges.forEach((j, i) => (shift[j.name][m] = all - per[i]));
  }
}

const sites = {};
for (const j of judges) {
  for (const s of j.sites) {
    const e = (sites[s.id] ??= { id: s.id, n: 0, scores: Object.fromEntries(MEASURES.map((m) => [m, []])), strengths: [], weaknesses: [] });
    e.n += 1;
    for (const m of MEASURES) e.scores[m].push(Math.min(10, Math.max(1, s.scores[m] + shift[j.name][m])));
    e.strengths.push(...(s.strengths ?? []));
    e.weaknesses.push(...(s.weaknesses ?? []));
  }
}
let rows = Object.values(sites).map((e) => {
  const avg = Object.fromEntries(MEASURES.map((m) => [m, +mean(e.scores[m]).toFixed(2)]));
  const spread = +mean(MEASURES.map((m) => Math.max(...e.scores[m]) - Math.min(...e.scores[m]))).toFixed(2);
  const fam = Object.fromEntries(Object.entries(FAMILIES).map(([k, f]) => [k, +mean(f.measures.map((m) => avg[m])).toFixed(2)]));
  return { id: e.id, judges: e.n, overall: +overall(avg).toFixed(2), families: fam, scores: avg, judgeSpread: spread, strengths: e.strengths, weaknesses: e.weaknesses };
});
if (PANEL?.length) rows = rows.filter((r) => PANEL.includes(r.id));
rows.sort((a, b) => b.overall - a.overall);
rows.forEach((r, i) => (r.rank = i + 1));
// Rank of every site on every measure (1 = best; ties share the better rank).
for (const m of MEASURES) {
  const sorted = [...rows].sort((a, b) => b.scores[m] - a.scores[m]);
  for (const r of rows) r[`rank_${m}`] = sorted.findIndex((x) => x.scores[m] === r.scores[m]) + 1;
}
for (const r of rows) r.measuresLed = MEASURES.filter((m) => r[`rank_${m}`] === 1).length;

await fs.writeFile(path.join(DIR, "scoreboard.json"), JSON.stringify({ run: RUN, judges: judges.map((j) => j.name), anchors: sameSet ? "all" : anchors, measures: MEASURES, families: FAMILIES, rows }, null, 2));
const pad = (s, n) => String(s).padEnd(n);
console.log(`run ${RUN}: ${judges.length} judges, ${rows.length} sites${sameSet ? "" : `, scales joined on ${anchors.join(", ")}`}`);
console.log(pad("#", 3) + pad("site", 14) + pad("overall", 9) + pad("visual", 8) + pad("clarity", 9) + pad("usab.", 7) + pad("agent", 7) + pad("led", 5) + "spread");
for (const r of rows) console.log(pad(r.rank, 3) + pad(r.id, 14) + pad(r.overall.toFixed(2), 9) + pad(r.families.visual.toFixed(1), 8) + pad(r.families.clarity.toFixed(1), 9) + pad(r.families.usability.toFixed(1), 7) + pad(r.families.agent.toFixed(1), 7) + pad(r.measuresLed, 5) + r.judgeSpread);
const subj = rows.find((r) => r.id === arg("subject", "singlet"));
if (subj) {
  console.log(`\n${subj.id}: rank ${subj.rank} of ${rows.length}; per measure (score, rank):`);
  console.log(MEASURES.map((m) => `  ${pad(m, 26)} ${pad(subj.scores[m].toFixed(1), 5)} #${subj[`rank_${m}`]}   best ${Math.max(...rows.map((r) => r.scores[m])).toFixed(1)} (${rows.find((r) => r[`rank_${m}`] === 1).id})`).join("\n"));
}
