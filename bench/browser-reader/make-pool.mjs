// Build pool.json for the in-browser reader benchmark: a pool of cells (sample, columns) from the public cell-slice endpoint, plus the
// plan of each sample object (member offsets, chunk starts) from the public cell-index plan blocks. No account or key is used; the
// anonymous endpoints answer. Output is written next to this file and is not committed (see .gitignore in this folder).
//
//   node bench/browser-reader/make-pool.mjs [--cells 215000] [--where '{"field":"cell_type","any":["T cell"]}'] [--out pool.json]
//
// Node 22.6+ strips the types of the imported .ts module (scx.ts has no TS-only syntax).
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeChunk, parseScxHeader } from "../../workers/data/src/scx.ts";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const TARGET = Number(arg("cells", "215000"));
const WHERE = arg("where", '{"field":"cell_type","any":["T cell"]}');
const OUT = resolve(here, arg("out", "pool.json"));
const API = arg("api", "https://singlet.bio/api/cells/slice");
const DATA = "https://data.singlet.bio";
const KEEP = ["exon_counts.1pz", "intron_counts.1pz"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

const t0 = Date.now();
const per = new Map(); // gsm -> columns
let cursor = null;
let version = null;
let pages = 0;
let total = 0;
let apiMs = 0;
while (total < TARGET) {
  const u = new URL(API);
  u.searchParams.set("where", WHERE);
  u.searchParams.set("page_cells", "10000");
  if (cursor) u.searchParams.set("cursor", cursor);
  const t = Date.now();
  const page = await getJson(u);
  apiMs += Date.now() - t;
  pages++;
  version = page.index_version;
  for (const [gsm, cols] of page.cells) {
    const l = per.get(gsm) ?? [];
    for (const c of cols) l.push(c);
    per.set(gsm, l);
    total += cols.length;
  }
  console.log(`page ${pages}: ${per.size} samples, ${total} cells`);
  cursor = page.next_cursor;
  if (!cursor) break;
  await sleep(300);
}

const dir = await getJson(`${DATA}/s1/cidx/v/${version}.json`);
const buf = new Uint8Array(await (await fetch(`${DATA}/${dir.samples.key}`)).arrayBuffer());
const h = parseScxHeader(buf);
const col = {};
h.names.forEach((name, c) => {
  const all = new Uint32Array(h.nRows);
  for (let g = 0; g < h.nGroups; g++) {
    const ch = h.chunks[g][c];
    const n = h.groupRowsN[g];
    const tmp = new Uint32Array(n);
    decodeChunk(ch, n, ch.len ? buf.subarray(ch.off, ch.off + ch.len) : null, tmp);
    all.set(tmp, h.groupFirst[g]);
  }
  col[name] = all;
});
const soOf = new Map();
for (let i = 0; i < col.so.length; i++) soOf.set(col.gsm[i], col.so[i]);

const blocks = new Map(); // block id -> Map(so -> plan sample)
const out = [];
for (const [gsm, cols] of per) {
  const so = soOf.get(Number(gsm.slice(3)));
  if (so === undefined) continue;
  const b = String(Math.floor(so / dir.plan.block_size));
  if (!blocks.has(b)) {
    const doc = await getJson(`${DATA}/${dir.plan.blocks[b]}`);
    blocks.set(b, new Map(doc.samples.map((s) => [s.so, s])));
    await sleep(100);
  }
  const s = blocks.get(b).get(so);
  if (!s) continue;
  const members = {};
  for (const k of KEEP) if (s.members[k]) members[k] = s.members[k];
  if (!members["exon_counts.1pz"]?.first_col) continue;
  cols.sort((a, c) => a - c);
  out.push({ gsm, so, gse: s.gse, key: s.key, organism: s.organism, bytes: s.bytes, n_called: s.n_called, members, cols });
}
const doc = { version, where: WHERE, made: new Date().toISOString(), api_ms: apiMs, pages, cells: out.reduce((n, s) => n + s.cols.length, 0), samples: out };
writeFileSync(OUT, JSON.stringify(doc));
console.log(`wrote ${OUT}: ${out.length} samples, ${doc.cells} cells, index ${version}, ${((Date.now() - t0) / 1000).toFixed(1)} s (slice API ${(apiMs / 1000).toFixed(1)} s over ${pages} pages)`);
