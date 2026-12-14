// Refreshes src/generated/atlas-snapshot.json: the search page's first screen, counted from the atlas the page loads
// (src/lib/atlas-snapshot.ts). Runs in `npm run build`; a failed fetch keeps the committed file, so a build never fails here.
//   npm run snapshot:atlas
import { writeFile } from "node:fs/promises";
import { decodeAtlas } from "../src/lib/atlas-decode";
import { makeSnapshot } from "../src/lib/atlas-snapshot";
import { EXAMPLES, MIN_EXAMPLE_CELLS } from "../src/lib/examples";

const BASE = (process.env.SNAPSHOT_BASE ?? "https://singlet.bio").replace(/\/$/, "");
const FILE = new URL("../src/generated/atlas-snapshot.json", import.meta.url);

/**
 * The examples the atlas answers now (src/lib/examples.ts): read with the vocabulary only (no model, nothing charged), every word
 * understood and at least MIN_EXAMPLE_CELLS cells; an example with a filter of its own is asked by it. One request at a time, at most
 * ten a minute (the cap for anything that calls Cloudflare in a loop: CLAUDE.md). An example whose request fails is left out; when every request fails the list is empty and the page offers them all.
 */
async function checkExamples(): Promise<string[]> {
  const ok: string[] = [];
  for (const e of EXAMPLES) {
    const p = new URLSearchParams({ limit: "1", ai: "0" });
    if (e.where) p.set("where", JSON.stringify(e.where));
    else p.set("q", e.q);
    try {
      const r = (await fetch(`${BASE}/api/cells?${p}`, { signal: AbortSignal.timeout(30000) }).then((x) => x.json())) as { totals?: { cells?: number }; question?: { unparsed?: string[]; readings?: unknown[] } };
      const understood = !!e.where || ((r.question?.unparsed ?? []).length === 0 && (r.question?.readings ?? []).length > 0);
      if (understood && (r.totals?.cells ?? 0) >= MIN_EXAMPLE_CELLS) ok.push(e.q);
      else console.warn(`atlas snapshot: example left out: "${e.q}" (${r.totals?.cells ?? 0} cells${understood ? "" : ", not every word understood"})`);
    } catch (err) {
      console.warn(`atlas snapshot: example not checked: "${e.q}" (${(err as Error).message})`);
    }
    await new Promise((res) => setTimeout(res, 6100));
  }
  return ok;
}

try {
  const res = await fetch(`${BASE}/api/cells/atlas`, { signal: AbortSignal.timeout(60000) });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const raw = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const snap = makeSnapshot(decodeAtlas(raw));
  snap.examples = await checkExamples();
  await writeFile(FILE, JSON.stringify(snap) + "\n");
  console.log(`atlas snapshot: ${snap.cells.toLocaleString("en-US")} cells, ${snap.studies} studies (${snap.index_version}); ${snap.examples.length} of ${EXAMPLES.length} examples answered`);
} catch (e) {
  console.warn(`atlas snapshot: kept the committed file (${(e as Error).message})`);
}
