// Refreshes src/generated/home-snapshot.json and home-studies.json: what the home page's two figures after the wheel draw
// (src/lib/home-snapshot.ts), counted and laid out from the atlas the search page loads. Runs in `npm run build`; a failed fetch
// keeps the committed files, so a build never fails here.
//   npm run snapshot:home            (SNAPSHOT_ATLAS_FILE=<decompressed atlas> reads a file instead of the network)
import { readFile, writeFile } from "node:fs/promises";
import { decodeAtlas } from "../src/lib/atlas-decode";
import { makeHomeSnapshot } from "../src/lib/home-snapshot";

const BASE = (process.env.SNAPSHOT_BASE ?? "https://singlet.bio").replace(/\/$/, "");
const FILE = new URL("../src/generated/home-snapshot.json", import.meta.url);
const NAMES = new URL("../src/generated/home-studies.json", import.meta.url);

try {
  let raw: ArrayBuffer;
  if (process.env.SNAPSHOT_ATLAS_FILE) {
    const b = await readFile(process.env.SNAPSHOT_ATLAS_FILE);
    raw = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  } else {
    const res = await fetch(`${BASE}/api/cells/atlas`, { signal: AbortSignal.timeout(60000) });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    raw = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  }
  const { snap, names } = makeHomeSnapshot(decodeAtlas(raw));
  if (snap.field.groups.length < 10 || snap.donors.samples < 100) throw new Error("too little to draw");
  await writeFile(FILE, JSON.stringify(snap) + "\n");
  await writeFile(NAMES, JSON.stringify(names) + "\n");
  console.log(`home snapshot: ${snap.field.n.toLocaleString("en-US")} studies in ${snap.field.groups.length} groups; ${snap.donors.samples.toLocaleString("en-US")} samples by ${snap.donors.ancs.length} ancestries (${snap.index_version})`);
} catch (e) {
  console.warn(`home snapshot: kept the committed files (${(e as Error).message})`);
}
