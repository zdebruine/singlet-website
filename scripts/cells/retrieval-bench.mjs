// How long does it take to get cells? Asks the site what a visitor would type into the box, and times each request from
// pressing Enter to having what it asked for:
//   find     how many cells match                                  GET /api/cells
//   compare  one sentence that names two groups, set side by side  GET /api/cells, then each group
//   python   the cells in hand, the way the packages read them     GET /api/cells/slice + POST data host gather
//   genes    a few genes compared across the first cells           GET /api/cells/export?format=summary
//   files    the cells decoded into 10x-style files                GET /api/cells/export  (only with --files)
//
//   node scripts/cells/retrieval-bench.mjs [--base https://singlet.bio] [--rows 1,4] [--files]
//
// --rows times only those requests (1 is the first below); the others keep their last measurement and its date.
//
// Writes src/generated/retrieval-bench.json, which the home page shows with the date of each row. Run it by hand, from
// an ordinary connection, when the atlas or the serving path changes. It is not part of the build: a run takes cells
// from the caller's daily allowance, so the large files request is kept from its last run unless --files is given.
import fs from "node:fs/promises";

const flag = (name) => process.argv.includes(`--${name}`);
const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : dflt;
};
const BASE = arg("base", "https://singlet.bio").replace(/\/$/, "");
const FILE = new URL("../../src/generated/retrieval-bench.json", import.meta.url);

// What is asked, as it would be typed. A number of cells in the sentence is how many are taken.
// A common cell type and one spread thin across many studies are both here, so the page shows the range.
const REQUESTS = [
  { ask: "T cells from the blood of healthy donors and of COVID-19 patients", how: "compare" },
  { ask: "monocytes from PBMCs of women under 40", how: "find" },
  { ask: "CD8 T cells in human lung tumors", how: "genes", genes: ["CD8A", "GZMB", "PDCD1"] },
  { ask: "40,000 T cells from human blood", how: "python" },
  { ask: "20,000 macrophages from the human lung", how: "python" },
  { ask: "100,000 T cells from human blood", how: "files" },
];
const ONLY = arg("rows", "").split(",").map(Number).filter(Boolean);

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)];
const round = (n, d = 1) => +n.toFixed(d);
const secondsSince = (t0, d = 1) => round((performance.now() - t0) / 1000, d);
const getJson = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url.slice(0, 120)} ${(await r.text()).slice(0, 160)}`);
  return r.json();
};

// Answers are cached at the edge for five minutes by their query. A page size nobody has just asked for keeps the
// request out of that cache: the time is what a new question takes.
let fresh = Date.now() % 50;
const answerUrl = (params) => `${BASE}/api/cells?${params}&ai=0&limit=${21 + (fresh++ % 400)}`;
const byQuestion = (ask) => `q=${encodeURIComponent(ask)}`;
const byFilter = (where) => `where=${encodeURIComponent(JSON.stringify(where))}`;

/** Every word must be placed, or the row would show a sentence the search does not fully read. */
function understood(a, ask) {
  const left = (a.question?.unparsed ?? []).filter((w) => w.length > 2);
  if (left.length || !(a.question?.readings ?? []).length) throw new Error(`${JSON.stringify(ask)} is not fully read on ${BASE}: ${JSON.stringify(left)}`);
  return a;
}

async function find(ask) {
  const times = [];
  let a;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    a = understood(await getJson(answerUrl(byQuestion(ask))), ask);
    times.push(performance.now() - t0);
  }
  return { cells: a.totals.cells, studies: a.totals.studies, seconds: round(median(times) / 1000, 2) };
}

/** The two halves of "healthy and <disease>", the way src/lib/contrast.ts splits them, each asked in turn. */
async function compare(ask) {
  const t0 = performance.now();
  const a = understood(await getJson(answerUrl(byQuestion(ask))), ask);
  const leaves = a.query.where?.and ?? [a.query.where];
  const healthy = leaves.find((l) => l.field === "donor_status");
  const disease = leaves.find((l) => l.field === "disease" || l.field === "disease_group");
  if (a.totals.cells !== 0 || !healthy || !disease) throw new Error(`${JSON.stringify(ask)} did not read as two groups`);
  const rest = leaves.filter((l) => l !== healthy && l !== disease);
  const label = a.filters.find((f) => f.field === disease.field)?.values?.[0]?.labels?.[0] ?? "disease";
  const groups = [];
  for (const [name, leaf] of [[label, disease], ["healthy", healthy]]) {
    const g = await getJson(answerUrl(byFilter({ and: [...rest, leaf] })));
    groups.push({ name, cells: g.totals.cells });
  }
  return { groups, seconds: secondsSince(t0, 2) };
}

async function python(ask) {
  const t0 = performance.now();
  const a = understood(await getJson(answerUrl(byQuestion(ask))), ask);
  const want = a.question.amount ?? 10000;
  const filter = byFilter(a.query.where);
  let cursor = null;
  let cells = 0;
  let bytes = 0;
  while (cells < want) {
    const page = await getJson(`${BASE}/api/cells/slice?${filter}&page_cells=${Math.min(10000, want - cells)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    if (!page.cells?.length) break;
    const r = await fetch(page.gather.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(page.gather.body) });
    if (!r.ok) throw new Error(`gather ${r.status} ${(await r.text()).slice(0, 200)}`);
    bytes += (await r.arrayBuffer()).byteLength;
    cells += page.page.cells;
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return { cells, megabytes: round(bytes / 1e6), seconds: secondsSince(t0) };
}

async function genes(ask, list) {
  const t0 = performance.now();
  const a = understood(await getJson(answerUrl(byQuestion(ask))), ask);
  const j = await getJson(`${BASE}/api/cells/export?${byFilter(a.query.where)}&max_cells=5000&genes=${list.join(",")}&format=summary`);
  return { genes: list, cells: j.cells, seconds: secondsSince(t0) };
}

async function files(ask) {
  const t0 = performance.now();
  const a = understood(await getJson(answerUrl(byQuestion(ask))), ask);
  const want = a.question.amount ?? 10000;
  let url = `${BASE}/api/cells/export?${byFilter(a.query.where)}&max_cells=10000`;
  let cells = 0;
  let bytes = 0;
  while (url && cells < want) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`export ${r.status} ${(await r.text()).slice(0, 200)}`);
    bytes += (await r.arrayBuffer()).byteLength;
    cells += Number(r.headers.get("X-Export-Cells") ?? 0);
    url = r.headers.get("X-Export-Next");
  }
  return { cells, megabytes: round(bytes / 1e6), seconds: secondsSince(t0) };
}

const previous = JSON.parse(await fs.readFile(FILE, "utf8").catch(() => "{}"));
const at = new Date().toISOString();
const requests = [];
for (const [i, r] of REQUESTS.entries()) {
  const kept = (previous.requests ?? []).find((p) => p.how === r.how && p.ask === r.ask);
  // The decoded-files pull is large: its last measurement is kept, with its own date, unless asked for.
  if ((r.how === "files" && !flag("files")) || (ONLY.length && !ONLY.includes(i + 1))) {
    if (kept) requests.push(kept);
    continue;
  }
  try {
    const run = { find, compare, python, genes: (ask) => genes(ask, r.genes), files }[r.how];
    const row = { ask: r.ask, how: r.how, ...(await run(r.ask)), at };
    requests.push(row);
    console.log(`${r.how}: ${JSON.stringify(r.ask)} -> ${row.seconds} s ${JSON.stringify({ cells: row.cells, groups: row.groups })}`);
  } catch (e) {
    // A request that fails keeps its last measurement; one never measured is left off the page.
    console.warn(`${r.how}: ${String(e).slice(0, 240)}${kept ? " (kept the last measurement)" : " (not shown)"}`);
    if (kept) requests.push(kept);
  }
}
if (!requests.length) throw new Error("nothing was measured");
const out = { at, base: BASE, how: "One connection, sequential requests, no account. Written by scripts/cells/retrieval-bench.mjs.", requests, cost: previous.cost };
await fs.writeFile(FILE, JSON.stringify(out, null, 1) + "\n");
