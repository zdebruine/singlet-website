// How long does it take to get cells? Asks the live site one plain-English question the way a visitor would, four ways:
//   answer   how many cells match                                   GET /api/cells
//   summary  expression of a few genes across the first cells       GET /api/cells/export?format=summary
//   stream   the cells as stored, the path the Python client uses   GET /api/cells/slice + POST data host /s1/cidx/gather
//   files    the cells decoded into 10x-style files                 GET /api/cells/export
//
//   node scripts/cells/retrieval-bench.mjs [--base https://singlet.bio] [--q "T cells in human blood"] [--stream 40000] [--files 0]
//
// Writes src/generated/retrieval-bench.json, which the home page quotes with its date. Run it by hand, from an
// ordinary connection, when the atlas or the serving path changes. It is not part of the build: a run takes cells
// from the caller's daily allowance (200,000 without an account), so --files is off unless a size is given.
import fs from "node:fs/promises";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : dflt;
};
const BASE = arg("base", "https://singlet.bio").replace(/\/$/, "");
const Q = arg("q", "T cells in human blood");
const STREAM = Number(arg("stream", 40000));
const FILES = Number(arg("files", 0));
const GENES = ["CD8A", "GZMB", "FOXP3", "CCR7", "PDCD1"];
const FILE = new URL("../../src/generated/retrieval-bench.json", import.meta.url);

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)];
const round = (n, d = 1) => +n.toFixed(d);
const qs = `q=${encodeURIComponent(Q)}&ai=0`;

// Answers are cached at the edge for five minutes by their query. Each of the three asks a different page size, so none
// is served from that cache: the time is what a question nobody has just asked takes.
async function answer() {
  const times = [];
  let last;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    last = await (await fetch(`${BASE}/api/cells?${qs}&limit=${17 + i + (Date.now() % 20)}`)).json();
    times.push(performance.now() - t0);
  }
  return { cells: last.totals.cells, samples: last.totals.samples, studies: last.totals.studies, seconds: round(median(times) / 1000, 2) };
}

async function summary() {
  const t0 = performance.now();
  const r = await fetch(`${BASE}/api/cells/export?${qs}&max_cells=5000&genes=${GENES.join(",")}&format=summary`);
  if (!r.ok) throw new Error(`summary ${r.status} ${(await r.text()).slice(0, 160)}`);
  const j = await r.json();
  return { genes: GENES, cells: j.cells, seconds: round((performance.now() - t0) / 1000) };
}

async function stream(want) {
  let cursor = null;
  let cells = 0;
  let bytes = 0;
  let requests = 0;
  const t0 = performance.now();
  while (cells < want) {
    const page = await (await fetch(`${BASE}/api/cells/slice?${qs}&page_cells=10000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`)).json();
    requests += 1;
    if (!page.cells?.length) break;
    const r = await fetch(page.gather.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(page.gather.body) });
    if (!r.ok) throw new Error(`gather ${r.status} ${(await r.text()).slice(0, 200)}`);
    bytes += (await r.arrayBuffer()).byteLength;
    requests += 1;
    cells += page.page.cells;
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return { cells, megabytes: round(bytes / 1e6), seconds: round((performance.now() - t0) / 1000), requests };
}

async function files(want) {
  let url = `${BASE}/api/cells/export?${qs}&max_cells=10000`;
  let cells = 0;
  let bytes = 0;
  let requests = 0;
  const t0 = performance.now();
  while (url && cells < want) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`export ${r.status} ${(await r.text()).slice(0, 200)}`);
    bytes += (await r.arrayBuffer()).byteLength;
    cells += Number(r.headers.get("X-Export-Cells") ?? 0);
    requests += 1;
    url = r.headers.get("X-Export-Next");
  }
  return { cells, megabytes: round(bytes / 1e6), seconds: round((performance.now() - t0) / 1000), requests };
}

const previous = JSON.parse(await fs.readFile(FILE, "utf8").catch(() => "{}"));
const out = { at: new Date().toISOString(), base: BASE, how: "One connection, sequential requests, no account. Written by scripts/cells/retrieval-bench.mjs.", question: Q };
out.answer = await answer();
console.log(`answer: ${out.answer.cells} cells in ${out.answer.studies} studies, ${out.answer.seconds} s`);
out.summary = await summary();
console.log(`summary: ${GENES.length} genes over ${out.summary.cells} cells, ${out.summary.seconds} s`);
out.stream = await stream(STREAM);
console.log(`stream: ${out.stream.cells} cells (${out.stream.megabytes} MB), ${out.stream.seconds} s`);
// The decoded-files pull is large; keep the last measurement, with its own date, unless a size is asked for.
out.files = FILES > 0 ? { ...(await files(FILES)), at: out.at } : previous.files;
if (FILES > 0) console.log(`files: ${out.files.cells} cells (${out.files.megabytes} MB), ${out.files.seconds} s`);
out.cost = previous.cost;
await fs.writeFile(FILE, JSON.stringify(out, null, 1) + "\n");
