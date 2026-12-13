// Refreshes src/generated/atlas-snapshot.json: the search page's first screen, counted from the atlas the page loads
// (src/lib/atlas-snapshot.ts). Runs in `npm run build`; a failed fetch keeps the committed file, so a build never fails here.
//   npm run snapshot:atlas
import { writeFile } from "node:fs/promises";
import { decodeAtlas } from "../src/lib/atlas-decode";
import { makeSnapshot } from "../src/lib/atlas-snapshot";

const BASE = (process.env.SNAPSHOT_BASE ?? "https://singlet.bio").replace(/\/$/, "");
const FILE = new URL("../src/generated/atlas-snapshot.json", import.meta.url);

try {
  const res = await fetch(`${BASE}/api/cells/atlas`, { signal: AbortSignal.timeout(60000) });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const raw = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const snap = makeSnapshot(decodeAtlas(raw));
  await writeFile(FILE, JSON.stringify(snap) + "\n");
  console.log(`atlas snapshot: ${snap.cells.toLocaleString("en-US")} cells, ${snap.studies} studies (${snap.index_version})`);
} catch (e) {
  console.warn(`atlas snapshot: kept the committed file (${(e as Error).message})`);
}
