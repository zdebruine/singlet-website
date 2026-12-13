/**
 * One download file from many. The export answers at most 10,000 cells a request (the data Worker builds each file in memory),
 * so a larger download, or one with several layers, comes as parts. This merges them in the browser into a single zip, laid out
 * the way a single export is (10x: matrix.mtx.gz, features.tsv.gz, barcodes.tsv.gz, obs.tsv.gz, manifest.json): one folder when
 * every part shares a layer and a gene list, else a folder per layer (and per species), which read_cells() in Python and R
 * reads as one object. Matrices are rewritten with each part's cells after the last, in one gzip stream.
 */
import { Gunzip, Gzip, gzipSync, unzipSync, Zip, ZipPassThrough } from "fflate";

export interface PartFile {
  blob: Blob;
  layer: string;
}

interface Manifest {
  modality?: string;
  cells?: number;
  nnz?: number;
  genes?: { n?: number; gene_space?: string };
  samples?: unknown[];
  provenance?: { sampling?: { organism?: string | null }; groups?: { name: string; cells?: Record<string, number[]> }[] } & Record<string, unknown>;
  [k: string]: unknown;
}

interface Part {
  i: number;
  layer: string;
  dir: string;
  manifest: Manifest;
  genes: number;
  cells: number;
  nnz: number;
  key: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const NL = 10;
const SP = 32;

/** Every member of a part's zip, by its name inside the part's folder. */
function members(buf: Uint8Array, only?: (name: string) => boolean): { dir: string; files: Record<string, Uint8Array> } {
  const all = unzipSync(buf, only ? { filter: (f) => only(f.name.split("/").pop() ?? "") } : undefined);
  const files: Record<string, Uint8Array> = {};
  let dir = "";
  for (const [name, data] of Object.entries(all)) {
    const k = name.lastIndexOf("/");
    if (k >= 0) dir = name.slice(0, k);
    files[name.slice(k + 1)] = data;
  }
  return { dir, files };
}

/**
 * Gunzip in pieces through `emit`. The export writes its files as several gzip members one after another, which the
 * browsers' own DecompressionStream refuses ("junk after end of compressed data"); fflate reads every member.
 */
function gunzipTo(data: Uint8Array, emit: (chunk: Uint8Array) => void): void {
  const g = new Gunzip((chunk) => emit(chunk));
  const STEP = 1 << 20;
  for (let i = 0; i < data.length; i += STEP) g.push(data.subarray(i, Math.min(data.length, i + STEP)), i + STEP >= data.length);
  if (!data.length) g.push(new Uint8Array(0), true);
}

async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  gunzipTo(data, (c) => parts.push(c));
  const out = new Uint8Array(parts.reduce((a, c) => a + c.length, 0));
  let o = 0;
  for (const c of parts) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  return gzipSync(data, { level: 6 });
}

/**
 * The data lines of a Matrix Market body (comments and the size line dropped), each line's column shifted by `offset`, written
 * through `emit` in chunks. Byte-level, so it keeps up with the decompressor.
 */
export function mtxShifter(offset: number, emit: (b: Uint8Array) => void) {
  let carry: Uint8Array | null = null;
  let header = true; // still in the comments and the size line
  const tmp = new Uint8Array(16);
  const line = (b: Uint8Array, s: number, e: number, out: Uint8Array, o: number): number => {
    // e: index of the newline (exclusive end of the line's text)
    if (header) {
      if (b[s] !== 37 /* % */) header = false; // the size line
      return o;
    }
    if (offset === 0) {
      out.set(b.subarray(s, e + 1), o);
      return o + (e + 1 - s);
    }
    let p = s;
    while (p < e && b[p] !== SP) p++;
    out.set(b.subarray(s, p + 1), o); // the row and its space
    o += p + 1 - s;
    let q = p + 1;
    let col = 0;
    while (q < e && b[q] !== SP) col = col * 10 + (b[q++] - 48);
    let v = col + offset;
    let n = 0;
    do {
      tmp[n++] = 48 + (v % 10);
      v = Math.floor(v / 10);
    } while (v > 0);
    while (n) out[o++] = tmp[--n];
    out.set(b.subarray(q, e + 1), o); // the value and the newline
    return o + (e + 1 - q);
  };
  return {
    push(chunk: Uint8Array) {
      const b = carry ? concat(carry, chunk) : chunk;
      const out = new Uint8Array(b.length * 3 + 16); // a shifted column can grow a short line to more than twice its length
      let o = 0;
      let s = 0;
      for (let i = 0; i < b.length; i++)
        if (b[i] === NL) {
          o = line(b, s, i, out, o);
          s = i + 1;
        }
      carry = s < b.length ? b.slice(s) : null;
      if (o) emit(out.subarray(0, o));
    },
    end() {
      if (carry && carry.length) {
        const b = concat(carry, Uint8Array.of(NL));
        carry = null;
        this.push(b);
      }
    },
  };
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const c = new Uint8Array(a.length + b.length);
  c.set(a);
  c.set(b, a.length);
  return c;
}

/** A table of rows with a header, as one gzip member, the parts' rows in order, columns the union of the parts' headers. */
async function mergeTable(tables: Uint8Array[]): Promise<Uint8Array> {
  const texts = await Promise.all(tables.map(async (t) => dec.decode(await gunzip(t))));
  const heads = texts.map((t) => t.slice(0, t.indexOf("\n")).split("\t"));
  const cols = [...new Set(heads.flat())];
  const out: string[] = [cols.join("\t")];
  texts.forEach((t, k) => {
    const same = heads[k].length === cols.length && heads[k].every((c, i) => c === cols[i]);
    const pos = cols.map((c) => heads[k].indexOf(c));
    for (const row of t.slice(t.indexOf("\n") + 1).split("\n")) {
      if (!row) continue;
      if (same) out.push(row);
      else {
        const v = row.split("\t");
        out.push(pos.map((p) => (p >= 0 ? (v[p] ?? "") : "")).join("\t"));
      }
    }
  });
  return gzip(enc.encode(out.join("\n") + "\n"));
}

/** Lines of the parts as one gzip member (barcodes: no header). */
async function mergeLines(tables: Uint8Array[]): Promise<Uint8Array> {
  const parts = await Promise.all(tables.map(gunzip));
  return gzip(parts.reduce((a, b) => concat(a, b), new Uint8Array(0)));
}

function mergeManifests(ms: Manifest[], cells: number, nnz: number, parts: number): Manifest {
  const first = ms[0];
  const groups = new Map<string, Record<string, number[]>>();
  for (const m of ms)
    for (const g of m.provenance?.groups ?? []) {
      const into = groups.get(g.name) ?? {};
      for (const [gsm, cols] of Object.entries(g.cells ?? {})) into[gsm] = [...(into[gsm] ?? []), ...cols];
      groups.set(g.name, into);
    }
  return {
    ...first,
    cells,
    nnz,
    samples: ms.flatMap((m) => m.samples ?? []),
    provenance: {
      ...(first.provenance ?? {}),
      ...(groups.size ? { groups: [...groups].map(([name, c]) => ({ ...(first.provenance?.groups?.find((g) => g.name === name) ?? {}), name, cells: c })) } : {}),
      merged_from: { parts, note: "Several exports of up to 10,000 cells each, joined in the browser: the cells of each part follow the last." },
    },
  };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/**
 * Merge the parts into one zip named `name` (the folder inside takes the name without .zip). `onProgress` gets the share done.
 */
export async function mergeParts(files: PartFile[], name: string, onProgress?: (done: number) => void): Promise<Blob> {
  // first pass: what each part holds
  const parts: Part[] = [];
  for (let i = 0; i < files.length; i++) {
    const { dir, files: f } = members(new Uint8Array(await files[i].blob.arrayBuffer()), (n) => n === "manifest.json");
    const m = JSON.parse(dec.decode(f["manifest.json"] ?? enc.encode("{}"))) as Manifest;
    const organism = m.provenance?.sampling?.organism ?? "";
    const genes = m.genes?.n ?? 0;
    parts.push({ i, layer: files[i].layer, dir, manifest: m, genes, cells: m.cells ?? 0, nnz: m.nnz ?? 0, key: `${files[i].layer}|${m.genes?.gene_space ?? genes}|${organism}` });
  }
  const groups = new Map<string, Part[]>();
  for (const p of parts) groups.set(p.key, [...(groups.get(p.key) ?? []), p]);
  const organisms = new Set(parts.map((p) => p.manifest.provenance?.sampling?.organism ?? ""));
  const root = name.replace(/\.zip$/, "");
  const totalNnz = parts.reduce((a, p) => a + p.nnz, 0) || 1;
  let doneNnz = 0;

  // the output goes into Blobs every 32 MB, which the browser may keep on disk, so a large file is not all held in memory
  const out: Blob[] = [];
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  const flush = () => {
    if (!pending.length) return;
    out.push(new Blob(pending));
    pending = [];
    pendingBytes = 0;
  };
  let zipErr: Error | null = null;
  const zip = new Zip((err, data) => {
    if (err) zipErr = err;
    else {
      pending.push(data);
      pendingBytes += data.length;
      if (pendingBytes > 32e6) flush();
    }
  });
  const put = (path: string, data: Uint8Array) => {
    const f = new ZipPassThrough(path);
    zip.add(f);
    f.push(data, true);
  };

  for (const [, ps] of groups) {
    const g0 = ps[0];
    const sub = groups.size === 1 ? root : `${root}/${g0.layer}${organisms.size > 1 ? `_${slug(g0.manifest.provenance?.sampling?.organism ?? "other")}` : ""}`;
    const cells = ps.reduce((a, p) => a + p.cells, 0);
    const nnz = ps.reduce((a, p) => a + p.nnz, 0);
    const barcodes: Uint8Array[] = [];
    const obs: Uint8Array[] = [];
    let features: Uint8Array | null = null;
    let readme: Uint8Array | null = null;

    // the matrix: one gzip stream, header first, then each part's lines with its columns after the cells before it
    const mf = new ZipPassThrough(`${sub}/matrix.mtx.gz`);
    zip.add(mf);
    // level 1: twice the speed of the default for a file about 7% larger; the merge is bound by this compression
    const gz = new Gzip({ level: 1 }, (chunk, final) => mf.push(chunk, final));
    gz.push(enc.encode(`%%MatrixMarket matrix coordinate integer general\n%metadata_json: ${JSON.stringify({ software: "singlet.bio export, parts joined in the browser", parts: ps.length })}\n${g0.genes} ${cells} ${nnz}\n`));
    let offset = 0;
    for (const p of ps) {
      const { files: f } = members(new Uint8Array(await files[p.i].blob.arrayBuffer()));
      features ??= f["features.tsv.gz"] ?? null;
      readme ??= f["README.txt"] ?? null;
      if (f["barcodes.tsv.gz"]) barcodes.push(f["barcodes.tsv.gz"]);
      if (f["obs.tsv.gz"]) obs.push(f["obs.tsv.gz"]);
      const sh = mtxShifter(offset, (b) => gz.push(b));
      gunzipTo(f["matrix.mtx.gz"] ?? new Uint8Array(0), (b) => sh.push(b));
      sh.end();
      offset += p.cells;
      doneNnz += p.nnz;
      onProgress?.(doneNnz / totalNnz);
    }
    gz.push(new Uint8Array(0), true);

    if (features) put(`${sub}/features.tsv.gz`, features);
    if (barcodes.length) put(`${sub}/barcodes.tsv.gz`, barcodes.length === 1 ? barcodes[0] : await mergeLines(barcodes));
    if (obs.length) put(`${sub}/obs.tsv.gz`, obs.length === 1 ? obs[0] : await mergeTable(obs));
    put(`${sub}/manifest.json`, enc.encode(JSON.stringify(mergeManifests(ps.map((p) => p.manifest), cells, nnz, ps.length), null, 1)));
    if (readme) put(`${sub}/README.txt`, readme);
  }
  zip.end();
  if (zipErr) throw zipErr;
  flush();
  return new Blob(out, { type: "application/zip" });
}

/** mergeParts in a Web Worker (falls back to this thread where workers are unavailable). */
export function mergeInWorker(files: PartFile[], name: string, onProgress?: (done: number) => void): Promise<Blob> {
  if (typeof Worker === "undefined") return mergeParts(files, name, onProgress);
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./merge-worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ progress?: number; blob?: Blob; error?: string }>) => {
      if (e.data.progress !== undefined) onProgress?.(e.data.progress);
      else {
        w.terminate();
        if (e.data.blob) resolve(e.data.blob);
        else reject(new Error(e.data.error ?? "The files could not be joined."));
      }
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message || "The files could not be joined."));
    };
    w.postMessage({ files, name });
  });
}
