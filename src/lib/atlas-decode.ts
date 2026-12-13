/**
 * The atlas cube's binary form, decoded (no fetch here, so a build script can use it too). See ./atlas.ts.
 */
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

