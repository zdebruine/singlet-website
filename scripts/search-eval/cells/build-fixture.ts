/**
 * Writes src/test/fixtures/cell-atlas.bin.gz: the atlas the search page loads (GET /api/cells/atlas), trimmed to what reading a
 * question and counting its cells need. The question-reading test (src/test/cell-question-eval.test.ts) and the eval
 * (npm run eval:cells) read it, so neither calls the site or a model.
 *
 *   npm run eval:cells:fixture                       # from https://singlet.bio (one request)
 *   npm run eval:cells:fixture -- --base <preview>   # from a preview, whose atlas may carry newer fields
 *   npm run eval:cells:fixture -- --file atlas.bin   # from a file already fetched (gzip-compressed, as served)
 *
 * Dropped: study titles, PubMed ids and authors, the scan list, and the per-sample QC medians (UMIs, genes, mito, mapping).
 */
import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { decodeAtlas } from "../../../src/lib/atlas-decode";

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const OUT = new URL("../../../src/test/fixtures/cell-atlas.bin.gz", import.meta.url);

async function load(): Promise<Uint8Array> {
  const file = arg("file");
  if (file) return new Uint8Array(await readFile(file));
  const base = (arg("base") ?? "https://singlet.bio").replace(/\/$/, "");
  const res = await fetch(`${base}/api/cells/atlas`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // fetch undoes a Content-Encoding but not the body's own gzip
  return new Uint8Array(await res.arrayBuffer());
}

const gz = await load();
const raw = gunzipSync(gz);
const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
const a = decodeAtlas(buf);
const hl = new DataView(buf).getUint32(0, true);
const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))) as Record<string, unknown> & { samples: Record<string, unknown> };
header.studies = a.studies.map((s) => ({ gse: s.gse, title: null, year: s.year, pmid: null, authors: null }));
header.scan = null;
for (const k of ["umi", "genes", "mito", "mapping"]) delete header.samples[k];
const head = new TextEncoder().encode(JSON.stringify(header));
const pad = (4 - ((4 + head.length) % 4)) % 4;
const rest = new Uint8Array(buf, 4 + hl + ((4 - ((4 + hl) % 4)) % 4));
const out = new Uint8Array(4 + head.length + pad + rest.length);
new DataView(out.buffer).setUint32(0, head.length, true);
out.set(head, 4);
out.set(rest, 4 + head.length + pad);
const z = gzipSync(out, { level: 9 });
await writeFile(OUT, z);
console.log(`cell atlas fixture: ${a.rows.n.length.toLocaleString("en-US")} rows, ${a.samples.gsm.length.toLocaleString("en-US")} samples, index ${a.index_version}; ${(z.length / 1e6).toFixed(2)} MB`);
