// Refreshes what the home page's two figures after the wheel draw (src/lib/home-snapshot.ts):
//   src/generated/home-flow.json        the studies' table, from the atlas the search page loads
//   src/generated/home-contrasts.json   the comparisons more than one study makes, from /api/cells/contrast?recurring=1
// Not part of `npm run build`: the build uses the committed files. A build machine can be served an atlas that differs from the one
// browsers get under the same version, and the figure's counts would then differ from the search page's. Run it by hand from a
// machine that sees the site as a browser does, and commit the result. A failed fetch keeps the committed file.
//   npm run snapshot:home     (SNAPSHOT_ATLAS_FILE=<decompressed atlas> and SNAPSHOT_CONTRASTS_FILE=<the answer, as JSON> read files instead)
import { readFile, writeFile } from "node:fs/promises";
import { decodeAtlas } from "../src/lib/atlas-decode";
import { makeHomeContrasts, makeStudyFlow } from "../src/lib/home-snapshot";

const BASE = (process.env.SNAPSHOT_BASE ?? "https://singlet.bio").replace(/\/$/, "");
const out = (name: string) => new URL(`../src/generated/${name}`, import.meta.url);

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
  const flow = makeStudyFlow(decodeAtlas(raw));
  if (flow.studies < 100 || flow.levels[0].options.length < 3) throw new Error("too little to draw");
  // a build can be served an atlas older than the one the committed table was made from (a cache that has not caught up): the
  // newer table stays, so the figure never falls behind the search page it hands to (versions begin with their time)
  const held = await readFile(out("home-flow.json"), "utf8").then((t) => String((JSON.parse(t) as { index_version?: string }).index_version ?? ""), () => "");
  if (flow.index_version < held) throw new Error(`the atlas served, ${flow.index_version}, is older than ${held}`);
  await writeFile(out("home-flow.json"), JSON.stringify(flow) + "\n");
  console.log(`home flow: ${flow.studies.toLocaleString("en-US")} studies in ${flow.groups.reduce((n, g) => n + g.length / 2, 0).toLocaleString("en-US")} rows of ${flow.tuples.length.toLocaleString("en-US")} kinds (${flow.index_version})`);
} catch (e) {
  console.warn(`home flow: kept the committed file (${(e as Error).message})`);
}

try {
  let answer: unknown;
  if (process.env.SNAPSHOT_CONTRASTS_FILE) answer = JSON.parse(await readFile(process.env.SNAPSHOT_CONTRASTS_FILE, "utf8"));
  else {
    const res = await fetch(`${BASE}/api/cells/contrast?recurring=1&min_studies=2&limit=200`, { signal: AbortSignal.timeout(60000), headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    answer = await res.json();
  }
  const contrasts = makeHomeContrasts(answer);
  if (contrasts.rows.length < 8 || !contrasts.total) throw new Error("too little to draw");
  await writeFile(out("home-contrasts.json"), JSON.stringify(contrasts) + "\n");
  console.log(`home contrasts: ${contrasts.rows.length} drawn of ${contrasts.recurring.toLocaleString("en-US")} recurring; ${contrasts.total.toLocaleString("en-US")} curated in ${contrasts.studies.toLocaleString("en-US")} studies`);
} catch (e) {
  console.warn(`home contrasts: kept the committed file (${(e as Error).message})`);
}
