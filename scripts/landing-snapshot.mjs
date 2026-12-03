// Refreshes src/generated/landing-snapshot.json: what the home page is prerendered with, so the HTML a visitor (or
// a program) receives already holds real content. The page refetches the live values after it loads.
//
//   node scripts/landing-snapshot.mjs            (runs first in `npm run build`)
//
// Reads only public GET endpoints, and only answers (counts), never cells. A failed fetch keeps the committed file,
// so a build never fails here.
import fs from "node:fs/promises";

const BASE = (process.env.SNAPSHOT_BASE ?? "https://singlet.bio").replace(/\/$/, "");
const FILE = new URL("../src/generated/landing-snapshot.json", import.meta.url);

const get = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
};

// Questions the home page may offer, in order of preference. One is shown only if the atlas answers it now: every
// word understood, and enough cells to be worth a newcomer's first search. The first that qualifies is the example
// in the search box; the next two are offered under it. Add candidates here.
const QUESTIONS = ["microglia in the aging mouse brain", "T cells in human blood", "fibroblasts in human skin", "macrophages in the human lung", "human PBMC in COVID-19"];
// Contrasts already labelled in the atlas: both sides must be answered for a pair to be shown.
const CONTRASTS = [
  { name: "healthy and diseased", a: "healthy T cells in human blood", b: "diseased T cells in human blood" },
  { name: "treated and untreated", a: "treated T cells in human blood", b: "untreated T cells in human blood" },
  { name: "female and male", a: "female T cells in human blood", b: "male T cells in human blood" },
  { name: "adult and child", a: "adult T cells in human blood", b: "pediatric T cells in human blood" },
];
const MIN_CELLS = 10_000;
// What the first screen offers to ask, written the way a person would describe what they need. Each is shown only if
// the search answers it now: every word placed, and either cells to show or two groups to set side by side.
const ASKS = [
  "T cells from the blood of healthy donors and of COVID-19 patients",
  "CD8 T cells in human lung tumors",
  "T cells in blood from donors over the age of 70",
  "macrophages from the human lung",
  "fibroblasts from the skin of healthy human donors",
  "B cells from female donors",
];
const MIN_ASK_CELLS = 1_000;
async function offered(q) {
  const r = await get(`${BASE}/api/cells?q=${encodeURIComponent(q)}&ai=0`);
  if ((r.question?.unparsed ?? []).length || !(r.question?.readings ?? []).length) return null;
  if ((r.totals?.cells ?? 0) >= MIN_ASK_CELLS) return { q, cells: r.totals.cells };
  // "healthy and COVID-19" matches nothing as one set and is read as two groups (src/lib/contrast.ts)
  const without = (re) => (r.relaxations ?? []).find((x) => re.test(x.filter))?.without ?? 0;
  const sides = [without(/^donor_status=/), without(/^disease(_group)?=/)];
  return r.totals?.cells === 0 && sides.every((n) => n >= MIN_ASK_CELLS) ? { q, groups: sides } : null;
}

/** The answer to a question, read with the built-in vocabulary only (no model, nothing charged). */
async function ask(q) {
  const r = await get(`${BASE}/api/cells?q=${encodeURIComponent(q)}&ai=0`);
  const readings = (r.question?.readings ?? []).map((x) => ({ text: x.text, field: x.field, label: x.labels?.[0] ?? x.values?.[0] ?? "" }));
  return { q, cells: r.totals?.cells ?? 0, samples: r.totals?.samples ?? 0, studies: r.totals?.studies ?? 0, readings, understood: (r.question?.unparsed ?? []).length === 0 && readings.length > 0 };
}
const good = (a) => a && a.understood && a.cells >= MIN_CELLS;

// How an answer divides: the fields the search page offers first, each as its named groups and what is left over.
const DIVISIONS = [
  ["cell_type", "Cell type"],
  ["sex", "Sex"],
  ["donor_status", "Donors"],
  ["perturbation", "Treatment"],
];
const UNKNOWN = /^(unknown|not recorded|ambiguous|other \/ unspecified)$/i;
async function divisions(q) {
  const r = await get(`${BASE}/api/cells?q=${encodeURIComponent(q)}&ai=0`);
  const total = r.totals?.cells ?? 0;
  const out = [];
  for (const [field, name] of DIVISIONS) {
    const source = field === "cell_type" ? (r.filters?.find((f) => f.field === "cell_type")?.contributing ?? r.facets?.cell_type) : r.facets?.[field];
    const named = (source ?? []).filter((v) => v.cells > 0 && !UNKNOWN.test(v.label ?? v.value)).slice(0, 5).map((v) => ({ label: v.label ?? v.value, cells: v.cells }));
    if (named.length >= 2 && total > 0) out.push({ field, name, parts: named, rest: Math.max(0, total - named.reduce((n, v) => n + v.cells, 0)) });
  }
  return out;
}

try {
  const [stats, facets, asked, pairs] = await Promise.all([
    get(`${BASE}/api/stats`),
    get(`${BASE}/api/facets?level=gse`),
    Promise.all(QUESTIONS.map((q) => ask(q).catch(() => null))),
    Promise.all(CONTRASTS.map(async (c) => ({ name: c.name, a: await ask(c.a).catch(() => null), b: await ask(c.b).catch(() => null) }))),
  ]);
  if (!(stats.studies_with_files > 0)) throw new Error("stats: no studies_with_files");
  const usable = asked.filter(good);
  if (!usable.length) throw new Error("no example question is answered well enough");
  for (const a of asked.filter(Boolean)) console.log(`  ${JSON.stringify(a.q)}: ${a.cells} cells${good(a) ? "" : " (not shown)"}`);
  const contrasts = pairs.filter((p) => good(p.a) && good(p.b));
  for (const p of pairs) console.log(`  contrast ${p.name}: ${p.a?.cells ?? "?"} / ${p.b?.cells ?? "?"}${contrasts.includes(p) ? "" : " (not shown)"}`);
  const lead = { ...usable[0], divisions: await divisions(usable[0].q).catch(() => []) };
  const asks = (await Promise.all(ASKS.map((q) => offered(q).catch(() => null)))).filter(Boolean);
  for (const q of ASKS) console.log(`  ask ${JSON.stringify(q)}${asks.some((a) => a.q === q) ? "" : " (not shown)"}`);
  const strip = ({ understood: _u, ...rest }) => rest;
  const brief = ({ understood: _u, readings: _r, ...rest }) => rest;
  const snapshot = {
    at: new Date().toISOString(),
    stats,
    facets,
    search: { lead: strip(lead), examples: usable.slice(1, 3).map((a) => a.q), asks: asks.slice(0, 3).map((a) => a.q), contrasts: contrasts.map((p) => ({ name: p.name, a: brief(p.a), b: brief(p.b) })) },
  };
  await fs.writeFile(FILE, JSON.stringify(snapshot, null, 1) + "\n");
  console.log(`landing snapshot: ${stats.studies_with_files} studies, ${stats.cells_in_files} cells, leads with ${JSON.stringify(usable[0].q)}, ${contrasts.length} contrasts`);
} catch (e) {
  console.warn(`landing snapshot not refreshed (${String(e).slice(0, 160)}); keeping the committed file`);
}
