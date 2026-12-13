/**
 * The whole atlas in the browser (functions/_shared/cells/atlas-cube.ts): one request, gzip-compressed binary, decoded into the
 * answer cube's form so the search page opens on every cell and counts every choice without a request.
 */
import { API_BASE } from "@/integrations/api/client";
import type { CubeWire } from "./cube";

export interface AtlasStudy {
  gse: string;
  title: string | null;
  year: number | null;
  pmid: string | null;
  authors: string | null;
}

export interface AtlasWire extends Omit<CubeWire, "rows" | "studies"> {
  rows: { s: Uint32Array; ct: Uint16Array; sex: Uint8Array; anc: Uint8Array; n: Uint32Array };
  studies: AtlasStudy[];
  cell_type_anc: string[][];
  built_at: string;
}

/** Decode the atlas cube's bytes (already decompressed). */
export function decodeAtlas(buf: ArrayBuffer): AtlasWire {
  const dv = new DataView(buf);
  const hl = dv.getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))) as Omit<AtlasWire, "rows"> & { n: number };
  const S = header.samples.gsm.length;
  const n = header.n;
  let o = 4 + hl + ((4 - ((4 + hl) % 4)) % 4);
  const per = new Uint32Array(buf, o, S);
  o += 4 * S;
  const cells = new Uint32Array(buf, o, n);
  o += 4 * n;
  // a Uint16Array needs an even offset: o is a multiple of 4 here
  const ct = new Uint16Array(buf, o, n);
  o += 2 * n;
  const sa = new Uint8Array(buf, o, n);
  const s = new Uint32Array(n);
  const sex = new Uint8Array(n);
  const anc = new Uint8Array(n);
  let k = 0;
  for (let i = 0; i < S; i++) for (let j = 0; j < per[i]; j++) s[k++] = i;
  for (let i = 0; i < n; i++) {
    sex[i] = sa[i] >> 6;
    anc[i] = sa[i] & 63;
  }
  return { ...header, rows: { s, ct, sex, anc, n: cells } } as AtlasWire;
}

/** Fetch and decode the atlas (the address redirects to the current build, which the browser may keep). */
export async function loadAtlas(signal?: AbortSignal): Promise<{ atlas: AtlasWire; bytes: number; ms: number }> {
  const t0 = performance.now();
  const res = await fetch(`${API_BASE}/api/cells/atlas`, { signal });
  if (!res.ok || !res.body) throw new Error(`The atlas did not load (HTTP ${res.status}).`);
  const gz = await res.arrayBuffer();
  const raw = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  return { atlas: decodeAtlas(raw), bytes: gz.byteLength, ms: performance.now() - t0 };
}
