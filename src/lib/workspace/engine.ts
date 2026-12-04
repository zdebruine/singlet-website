/**
 * The browser compute target's kernels, until the wasm build of the tool library lands: draw cells for a group, read their
 * decoded gene counts from the public atlas, sum them per sample and test genes between two groups. Pure functions over bytes and
 * arrays, so they run on the main thread, in a Web Worker (./worker.ts) and under vitest alike.
 *
 * Data path: /api/cells/slice gives the (sample, cell columns) of a filter; this file keeps at most N cells per sample and per group;
 * `POST data.singlet.bio/s1/cidx/export` with those cells returns a zip of 10x-style files (counts = spliced + unspliced, the AnnData X
 * of singlet's atlas.gather). No account is needed; a signed-in caller's key raises the daily allowance.
 */
import { readStoredZip } from "@/lib/zip";

export const DATA_ORIGIN = "https://data.singlet.bio";

export interface DrawnCells {
  index_version: string;
  cells: [string, number[]][];
  n: number;
  /** cells the filter matched in the pages read */
  matched: number;
}

/** At most `perSample` cells of each sample (evenly spaced), then trimmed round-robin to `max` cells, so many samples contribute. */
export function subsample(cells: [string, number[]][], perSample: number, max: number): [string, number[]][] {
  const take = cells.map(([g, cols]) => {
    if (cols.length <= perSample) return [g, cols.slice()] as [string, number[]];
    const step = cols.length / perSample;
    const out: number[] = [];
    for (let k = 0; k < perSample; k++) out.push(cols[Math.floor(k * step)]);
    return [g, out] as [string, number[]];
  });
  let total = take.reduce((n, [, c]) => n + c.length, 0);
  // trim the largest samples first, one cell at a time per round, until the group fits
  while (total > max) {
    let big = 0;
    for (let i = 1; i < take.length; i++) if (take[i][1].length > take[big][1].length) big = i;
    const cols = take[big][1];
    const drop = Math.max(1, Math.min(cols.length - 1, total - max, Math.ceil(cols.length / 10)));
    const step = cols.length / (cols.length - drop);
    const kept: number[] = [];
    for (let k = 0; k < cols.length - drop; k++) kept.push(cols[Math.floor(k * step)]);
    take[big][1] = kept;
    total -= drop;
    if (cols.length <= 1) break;
  }
  return take.filter(([, c]) => c.length > 0);
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** The cells of one group: one or two slice pages, subsampled. */
export async function drawCells(base: string, where: unknown, o: { perSample: number; max: number }, f: Fetcher = fetch, signal?: AbortSignal): Promise<DrawnCells> {
  let cursor: string | null = null;
  let version = "";
  const all: [string, number[]][] = [];
  let matched = 0;
  for (let page = 0; page < 3; page++) {
    // a POST from this origin carries the visitor's sign-in, so a signed-in visitor's allowance applies
    const body: Record<string, unknown> = { where, page_cells: 10000 };
    if (cursor) body.cursor = cursor;
    const r = await f(`${base}/api/cells/slice`, { method: "POST", signal, credentials: "same-origin", headers: { Accept: "application/json", "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = (await r.json().catch(() => null)) as { cells?: [string, number[]][]; next_cursor?: string | null; index_version?: string; message?: string } | null;
    if (!r.ok || !j?.cells) {
      const m = j?.message ?? `The cell search answered ${r.status}.`;
      throw new Error(/allowance/i.test(m) ? `${m} Signing in raises the daily allowance.` : m);
    }
    version = j.index_version ?? version;
    for (const c of j.cells) {
      all.push(c);
      matched += c[1].length;
    }
    cursor = j.next_cursor ?? null;
    // enough samples to spread the group over: stop reading pages
    if (!cursor || all.length >= Math.ceil(o.max / o.perSample) + 2) break;
  }
  const cells = subsample(all, o.perSample, o.max);
  return { index_version: version, cells, n: cells.reduce((n, [, c]) => n + c.length, 0), matched };
}

// ── reading the export ──────────────────────────────────────────────────────

async function inflateMember(data: Uint8Array): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(data);
      c.close();
    },
  });
  const stream = source.pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Gunzip, including files of several gzip members back to back (the data host writes the matrix header and body as separate
 * members). The browser's DecompressionStream stops at the first member's end, so members are found by their header bytes and
 * inflated one by one; a header pattern inside compressed data is skipped by trying the next one.
 */
export async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  try {
    return await inflateMember(data);
  } catch (first) {
    const starts: number[] = [];
    for (let i = 1; i + 3 < data.length; i++) if (data[i] === 0x1f && data[i + 1] === 0x8b && data[i + 2] === 8 && data[i + 3] < 32) starts.push(i);
    if (!starts.length) throw first;
    const parts: Uint8Array[] = [];
    let from = 0;
    while (from < data.length) {
      let done = false;
      for (const end of [...starts.filter((x) => x > from), data.length]) {
        try {
          parts.push(await inflateMember(data.subarray(from, end)));
          from = end;
          done = true;
          break;
        } catch {
          /* not a member boundary: try the next one */
        }
      }
      if (!done) throw new Error("A gzip file in the export could not be read.");
    }
    const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
    let o = 0;
    for (const x of parts) {
      out.set(x, o);
      o += x.length;
    }
    return out;
  }
}

export interface CountMatrix {
  genes: { id: string; symbol: string }[];
  /** one entry per cell: its sample (GSM) */
  cellSample: string[];
  /** CSC by cell: gene indices and counts */
  colptr: Uint32Array;
  row: Uint32Array;
  val: Float32Array;
}

const lines = (bytes: Uint8Array): string[] => new TextDecoder().decode(bytes).split("\n").filter((l) => l.length > 0);

/** MatrixMarket coordinate (genes x cells, 1-based), parsed byte by byte without building strings per entry. */
export function parseMtx(bytes: Uint8Array, nCellsHint?: number): { nRows: number; nCols: number; colptr: Uint32Array; row: Uint32Array; val: Float32Array } {
  let p = 0;
  const n = bytes.length;
  // skip header and comment lines
  while (p < n && bytes[p] === 37 /* % */) {
    while (p < n && bytes[p] !== 10) p++;
    p++;
  }
  const readInt = (): number => {
    while (p < n && (bytes[p] < 48 || bytes[p] > 57)) p++;
    let x = 0;
    while (p < n && bytes[p] >= 48 && bytes[p] <= 57) x = x * 10 + (bytes[p++] - 48);
    return x;
  };
  const readNum = (): number => {
    while (p < n && (bytes[p] < 48 || bytes[p] > 57) && bytes[p] !== 46) p++;
    let x = 0;
    while (p < n && bytes[p] >= 48 && bytes[p] <= 57) x = x * 10 + (bytes[p++] - 48);
    if (bytes[p] === 46) {
      p++;
      let f = 0.1;
      while (p < n && bytes[p] >= 48 && bytes[p] <= 57) {
        x += (bytes[p++] - 48) * f;
        f /= 10;
      }
    }
    return x;
  };
  const nRows = readInt();
  const nCols = readInt();
  const nnz = readInt();
  void nCellsHint;
  const ri = new Uint32Array(nnz);
  const ci = new Uint32Array(nnz);
  const vv = new Float32Array(nnz);
  const count = new Uint32Array(nCols + 1);
  for (let k = 0; k < nnz; k++) {
    ri[k] = readInt() - 1;
    const c = readInt() - 1;
    ci[k] = c;
    vv[k] = readNum();
    count[c + 1]++;
  }
  for (let c = 0; c < nCols; c++) count[c + 1] += count[c];
  const colptr = count.slice();
  const fill = count.slice(0, nCols);
  const row = new Uint32Array(nnz);
  const val = new Float32Array(nnz);
  for (let k = 0; k < nnz; k++) {
    const d = fill[ci[k]]++;
    row[d] = ri[k];
    val[d] = vv[k];
  }
  return { nRows, nCols, colptr, row, val };
}

/** The export zip as a count matrix with each cell's sample. */
export async function readExport(zip: Uint8Array): Promise<CountMatrix> {
  const entries = readStoredZip(zip);
  const get = (suffix: string) => {
    const e = entries.find((x) => x.name.endsWith(suffix));
    if (!e) throw new Error(`The export has no ${suffix}.`);
    return e.data;
  };
  const [mtx, feats, bcs] = await Promise.all([gunzip(get("matrix.mtx.gz")), gunzip(get("features.tsv.gz")), gunzip(get("barcodes.tsv.gz"))]);
  const genes = lines(feats).map((l) => {
    const [id, symbol] = l.split("\t");
    return { id, symbol: symbol || id };
  });
  const cellSample = lines(bcs).map((b) => b.slice(0, b.lastIndexOf("_")));
  const m = parseMtx(mtx);
  if (m.nRows !== genes.length || m.nCols !== cellSample.length) throw new Error("The export's matrix does not match its gene and cell lists.");
  return { genes, cellSample, colptr: m.colptr, row: m.row, val: m.val };
}

/** Decoded counts of explicit cells, from the data host. A request too large to decode at once (413) is split in two. */
export async function exportCells(version: string, cells: [string, number[]][], f: Fetcher = fetch, signal?: AbortSignal, authorization?: string): Promise<CountMatrix[]> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (authorization) headers.authorization = authorization;
  const body = JSON.stringify({ version, cells, format: "mtx", modality: "counts" });
  // a dropped connection on a slow download is retried once; the export is the same for the same cells
  const once = async () => {
    const res = await f(`${DATA_ORIGIN}/s1/cidx/export`, { method: "POST", headers, body, signal });
    return { res, bytes: res.ok ? new Uint8Array(await res.arrayBuffer()) : null };
  };
  let got: { res: Response; bytes: Uint8Array | null };
  try {
    got = await once();
  } catch (e) {
    if (signal?.aborted) throw e;
    try {
      got = await once();
    } catch (e2) {
      if (signal?.aborted) throw e2;
      throw new Error(`The data host dropped the connection while sending counts for ${cells.length === 1 ? cells[0][0] : `${cells.length} samples`}. Try again, or with fewer cells.`);
    }
  }
  const r = got.res;
  if (r.status === 413 && cells.length > 1) {
    const half = Math.ceil(cells.length / 2);
    return [...(await exportCells(version, cells.slice(0, half), f, signal, authorization)), ...(await exportCells(version, cells.slice(half), f, signal, authorization))];
  }
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new Error(j?.message ?? `The data host answered ${r.status}.`);
  }
  return [await readExport(got.bytes!)];
}

// ── pseudobulk and test ─────────────────────────────────────────────────────

export interface Pseudobulk {
  genes: { id: string; symbol: string }[];
  samples: string[];
  /** samples x genes, row-major */
  sums: Float64Array;
  cells: number[];
}

/** Sum each sample's cells into one profile over a shared gene list (by gene id; the first matrix sets the order). */
export function pseudobulk(mats: CountMatrix[], genes?: { id: string; symbol: string }[]): Pseudobulk {
  const space = genes ?? mats[0]?.genes ?? [];
  const pos = new Map(space.map((g, i) => [g.id, i]));
  const samples: string[] = [];
  const at = new Map<string, number>();
  for (const m of mats) for (const s of m.cellSample) if (!at.has(s)) at.set(s, samples.push(s) - 1);
  const G = space.length;
  const sums = new Float64Array(samples.length * G);
  const cells = new Array<number>(samples.length).fill(0);
  for (const m of mats) {
    const map = m.genes === space ? null : Int32Array.from(m.genes, (g) => pos.get(g.id) ?? -1);
    for (let c = 0; c < m.cellSample.length; c++) {
      const s = at.get(m.cellSample[c])!;
      cells[s]++;
      const base = s * G;
      for (let k = m.colptr[c], e = m.colptr[c + 1]; k < e; k++) {
        const g = map ? map[m.row[k]] : m.row[k];
        if (g >= 0) sums[base + g] += m.val[k];
      }
    }
  }
  return { genes: space, samples, sums, cells };
}

/** Regularized incomplete beta I_x(a, b) by continued fraction (Numerical Recipes betacf). */
function betainc(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lbeta = lgamma(a + b) - lgamma(a) - lgamma(b);
  const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b + lbeta);
  const cf = (aa: number, bb: number, xx: number) => {
    const TINY = 1e-300;
    let c = 1;
    let d = 1 - ((aa + bb) * xx) / (aa + 1);
    if (Math.abs(d) < TINY) d = TINY;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= 300; m++) {
      const m2 = 2 * m;
      let num = (m * (bb - m) * xx) / ((aa + m2 - 1) * (aa + m2));
      d = 1 + num * d;
      if (Math.abs(d) < TINY) d = TINY;
      c = 1 + num / c;
      if (Math.abs(c) < TINY) c = TINY;
      d = 1 / d;
      h *= d * c;
      num = (-(aa + m) * (aa + bb + m) * xx) / ((aa + m2) * (aa + m2 + 1));
      d = 1 + num * d;
      if (Math.abs(d) < TINY) d = TINY;
      c = 1 + num / c;
      if (Math.abs(c) < TINY) c = TINY;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 3e-14) break;
    }
    return h;
  };
  return x < (a + 1) / (a + b + 2) ? (front * cf(a, b, x)) / a : 1 - (front * cf(b, a, 1 - x)) / b;
}

function lgamma(z: number): number {
  const g = 7;
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * z))) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Two-sided p-value of Student's t with df degrees of freedom. */
export function tPvalue(t: number, df: number): number {
  if (!Number.isFinite(t)) return 0;
  return betainc(df / (df + t * t), df / 2, 0.5);
}

/** Benjamini-Hochberg adjusted p-values. */
export function bh(p: number[]): number[] {
  const n = p.length;
  const order = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const out = new Array<number>(n);
  let prev = 1;
  for (let r = n - 1; r >= 0; r--) {
    const i = order[r];
    prev = Math.min(prev, (p[i] * n) / (r + 1));
    out[i] = prev;
  }
  return out;
}

export interface DeRow {
  gene: string;
  gene_id: string;
  log2fc: number;
  t: number;
  p: number;
  padj: number;
  mean_a: number;
  mean_b: number;
}

/** Welch's t-test per gene on log2-CPM pseudobulks: group A (test) against group B (reference). */
export function deWelch(pb: Pseudobulk, groupOf: (sample: string) => 0 | 1 | null, minCount: number): { rows: DeRow[]; n_genes: number; n_a: number; n_b: number } {
  const G = pb.genes.length;
  const S = pb.samples.length;
  const grp = pb.samples.map(groupOf);
  const depth = new Float64Array(S);
  const tot = new Float64Array(G);
  for (let s = 0; s < S; s++) {
    if (grp[s] === null) continue;
    let d = 0;
    for (let g = 0; g < G; g++) {
      const x = pb.sums[s * G + g];
      d += x;
      tot[g] += x;
    }
    depth[s] = d;
  }
  const n1 = grp.filter((x) => x === 0).length;
  const n0 = grp.filter((x) => x === 1).length;
  if (n1 < 2 || n0 < 2) throw new Error(`A pseudobulk test needs at least two samples in each group; the groups have ${n1} and ${n0}.`);
  const rows: DeRow[] = [];
  const ps: number[] = [];
  for (let g = 0; g < G; g++) {
    if (tot[g] < minCount) continue;
    let sa = 0, qa = 0, sb = 0, qb = 0;
    for (let s = 0; s < S; s++) {
      const k = grp[s];
      if (k === null) continue;
      const x = Math.log2((pb.sums[s * G + g] * 1e6) / (depth[s] || 1) + 1);
      if (k === 0) {
        sa += x;
        qa += x * x;
      } else {
        sb += x;
        qb += x * x;
      }
    }
    const ma = sa / n1;
    const mb = sb / n0;
    const va = Math.max(0, (qa - n1 * ma * ma) / (n1 - 1));
    const vb = Math.max(0, (qb - n0 * mb * mb) / (n0 - 1));
    const se2 = va / n1 + vb / n0;
    const diff = ma - mb;
    let t: number;
    let p: number;
    if (se2 <= 1e-12) {
      t = diff === 0 ? 0 : Math.sign(diff) * 1e6;
      p = diff === 0 ? 1 : 1e-12;
    } else {
      t = diff / Math.sqrt(se2);
      const df = (se2 * se2) / ((va / n1) ** 2 / (n1 - 1) + (vb / n0) ** 2 / (n0 - 1) || 1e-300);
      p = tPvalue(t, Math.max(1, df));
    }
    ps.push(p);
    rows.push({ gene: pb.genes[g].symbol, gene_id: pb.genes[g].id, log2fc: diff, t, p, padj: 1, mean_a: ma, mean_b: mb });
  }
  const adj = bh(ps);
  rows.forEach((r, i) => (r.padj = adj[i]));
  rows.sort((a, b) => a.padj - b.padj || a.p - b.p);
  return { rows, n_genes: rows.length, n_a: n1, n_b: n0 };
}
