// Refreshes what the home page's two figures after the wheel draw (src/lib/home-snapshot.ts):
//   src/generated/home-flow.json        the studies' table, from the atlas the search page loads
//   src/generated/home-design.json      the experiment builder's table of samples, from the same atlas
// Not part of `npm run build`: the build uses the committed files. A build machine can be served an atlas that differs from the one
// browsers get under the same version, and the figure's counts would then differ from the search page's. Run it by hand from a
// machine that sees the site as a browser does, and commit the result. A failed fetch keeps the committed file.
//   npm run snapshot:home     (SNAPSHOT_ATLAS_FILE=<decompressed atlas> reads a file instead)
import { readFile, writeFile } from "node:fs/promises";
import { decodeAtlas } from "../src/lib/atlas-decode";
import { Cube, type CubeWire } from "../src/lib/cube";
import { makeDesign } from "../src/lib/home-design-make";
import { makeStudyFlow } from "../src/lib/home-snapshot";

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
  const atlas = decodeAtlas(raw);
  const flow = makeStudyFlow(atlas);
  if (flow.studies < 100 || flow.levels[0].options.length < 3) throw new Error("too little to draw");
  // a build can be served an atlas older than the one the committed table was made from (a cache that has not caught up): the
  // newer table stays, so the figure never falls behind the search page it hands to (versions begin with their time)
  const held = await readFile(out("home-flow.json"), "utf8").then((t) => String((JSON.parse(t) as { index_version?: string }).index_version ?? ""), () => "");
  if (flow.index_version < held) throw new Error(`the atlas served, ${flow.index_version}, is older than ${held}`);
  await writeFile(out("home-flow.json"), JSON.stringify(flow) + "\n");
  console.log(`home flow: ${flow.studies.toLocaleString("en-US")} studies in ${flow.groups.reduce((n, g) => n + g.length / 2, 0).toLocaleString("en-US")} rows of ${flow.tuples.length.toLocaleString("en-US")} kinds (${flow.index_version})`);
  const design = makeDesign(new Cube(atlas as unknown as CubeWire));
  await writeFile(out("home-design.json"), JSON.stringify(design) + "\n");
  console.log(`home design: ${design.samples.toLocaleString("en-US")} samples in ${design.groups.reduce((n, g) => n + g.length, 0).toLocaleString("en-US")} numbers, ${design.tuples.length.toLocaleString("en-US")} kinds and ${design.patterns.length.toLocaleString("en-US")} mixes`);
} catch (e) {
  console.warn(`home flow: kept the committed file (${(e as Error).message})`);
}
