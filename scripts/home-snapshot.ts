// Refreshes src/generated/home-snapshot.json: what the home page's two figures after the wheel draw (src/lib/home-snapshot.ts),
// counted from the atlas the search page loads. Runs in `npm run build`; a failed fetch keeps the committed file, so a build
// never fails here.
//   npm run snapshot:home            (SNAPSHOT_ATLAS_FILE=<decompressed atlas> reads a file instead of the network)
import { readFile, writeFile } from "node:fs/promises";
import { decodeAtlas } from "../src/lib/atlas-decode";
import { makeHomeSnapshot, type FlowNode } from "../src/lib/home-snapshot";

const BASE = (process.env.SNAPSHOT_BASE ?? "https://singlet.bio").replace(/\/$/, "");
const FILE = new URL("../src/generated/home-snapshot.json", import.meta.url);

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
  const snap = makeHomeSnapshot(decodeAtlas(raw));
  const bands = (kids: FlowNode[]): number => kids.reduce((n, k) => n + 1 + bands(k[3] ?? []), 0);
  if (snap.flow.kids.length < 3 || snap.donors.samples < 100) throw new Error("too little to draw");
  await writeFile(FILE, JSON.stringify(snap) + "\n");
  console.log(`home snapshot: ${snap.flow.studies.toLocaleString("en-US")} studies in ${bands(snap.flow.kids).toLocaleString("en-US")} bands over ${snap.flow.levels.length} levels; ${snap.donors.samples.toLocaleString("en-US")} samples by ${snap.donors.ancs.length} ancestries (${snap.index_version})`);
} catch (e) {
  console.warn(`home snapshot: kept the committed files (${(e as Error).message})`);
}
