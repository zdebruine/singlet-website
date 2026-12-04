/**
 * In-browser reader benchmark: engine shared by the page (main thread) and worker.ts (Web Worker).
 *
 * Reads a cohort of N cells by HTTP range from data.singlet.bio, decodes the pz2 matrix chunks with the site's own decoder
 * (workers/data/src/pz2.ts, `Member`), and runs two compute stand-ins:
 *   (a) pseudobulk sums per replicate (a sample stands in for a donor) and group, then a per-gene Welch t statistic on log2-CPM pseudobulks;
 *   (b) per-cell scoring of 50 gene sets of 100 genes (mean log1p-CPM of the set), and optionally (b2) a rank-based variant (AUCell-like).
 * The statistics are stand-ins that cost about what real kernels cost; they are not validated methods.
 */
import { Member } from "../../workers/data/src/pz2";
import { planGather, FR_PREFIX, FR_RUN, type GatherPlan, type Read } from "../../workers/data/src/gather";
import type { PlanSample } from "../../workers/data/src/cidx";

export const ORIGIN = "https://data.singlet.bio";
export const EXON = "exon_counts.1pz";
export const INTRON = "intron_counts.1pz";

export interface PoolSample {
  gsm: string;
  so: number;
  gse: string;
  key: string;
  organism: string;
  bytes: number;
  n_called: number;
  members: PlanSample["members"];
  cols: number[];
}
export interface Pool {
  version: string;
  where: string;
  samples: PoolSample[];
}

export interface RunCfg {
  n: number;
  /** bytes of the "hold" copy: keep every decoded slab until compute (true), or compute per slab and drop it (false) */
  hold: boolean;
  /** fetch with cache: "no-store" (cold browser cache) or "default" */
  cache: "no-store" | "default";
  /** members to fetch and decode; the compute stages use the first one (exon counts) */
  members: string[];
  concurrency: number;
  /** stream mode: samples are processed in batches of about this many planned bytes */
  batchBytes: number;
  rankScoring: boolean;
  /** take each sample's first cells (contiguous columns, best case for chunked decode) instead of an even stride over its called cells */
  contiguous: boolean;
  capBytes: number;
  capStepMs: number;
  seed: number;
  /** pool mode: run only the k-th of K balanced shares of the cohort's samples and return the partial pseudobulk instead of testing */
  part?: { k: number; K: number };
  /**
   * Load test for big N on a slow link: fetch n/replicate cells once and decode and compute them `replicate` times as distinct cells and
   * replicates. Memory, decode and compute scale as for n distinct cells; network bytes are those of n/replicate cells (scale by hand).
   */
  replicate?: number;
  /** cap on the fetch stage, ms (default none: the link, not the browser, sets it) */
  capFetchMs?: number;
  /** set false to skip the link-speed probe */
  probe?: boolean;
  /** "net" (default): read from the network; "fill": read from the network and store each read in the Cache API; "cache": read from the Cache API (local replay, no network) */
  source?: "net" | "fill" | "cache";
}

export interface RunResult {
  n: number;
  cells: number;
  samples: number;
  studies: number;
  hold: boolean;
  cache: string;
  members: string[];
  where: string;
  reads: number;
  netBytes: number;
  wireBytes: number;
  cachedReads: number;
  netMs: number;
  decodeMs: number;
  decodeSetupMs: number;
  compactMs: number;
  nnzDecoded: number;
  nnzKept: number;
  chunks: number;
  colsDecoded: number;
  colsUsed: number;
  pseudobulkMs: number;
  deMs: number;
  scoreMs: number;
  scoreRankMs: number;
  totalMs: number;
  peakLiveMB: number;
  peakHeapMB: number | null;
  heapAfterMB: number | null;
  mgenes: number;
  degenesSig: number;
  activeRows: number;
  scoreMean: number;
  /** longest stretch without yielding to the event loop, ms (UI freeze when run on the main thread) */
  maxBlockMs: number;
  /** fetches that failed and were retried */
  retries: number;
  /** reads served from the local Cache API instead of the network */
  localReads: number;
  /** ms for a fixed CPU loop just before the run (machine busy-ness reference; 1.0x is the unloaded reading) */
  cpuRefMs: number;
  source: string;
  replicate: number;
  /** MB/s of a 4 MiB reference range read just before the run (link speed at that moment) */
  probeMBps: number | null;
  /** pool mode only: partial pseudobulk, one row of mgenes floats per local replicate, and their global replicate ids */
  pb?: Float32Array;
  repIds?: number[];
  ceiling: null | { kind: "memory" | "time" | "error"; stage: string; detail: string };
  error?: string;
}

// ── small utilities ─────────────────────────────────────────────────────────

const now = () => performance.now();
const MB = 1 << 20;

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function heapMB(): number | null {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return m ? m.usedJSHeapSize / MB : null;
}

const chan = new MessageChannel();
const yieldWaiters: (() => void)[] = [];
chan.port1.onmessage = () => yieldWaiters.shift()?.();
/** Give the event loop a turn (a MessageChannel hop, which a hidden page does not throttle the way it throttles setTimeout). */
const yieldNow = () =>
  new Promise<void>((r) => {
    yieldWaiters.push(r);
    chan.port2.postMessage(0);
  });

class Ceiling extends Error {
  constructor(
    readonly kind: "memory" | "time",
    readonly stage: string,
    readonly detail: string
  ) {
    super(`${kind} ceiling at ${stage}: ${detail}`);
  }
}

// ── cohort selection ────────────────────────────────────────────────────────

export interface Cohort {
  samples: { s: PoolSample; cols: number[] }[];
  cells: number;
}

/** N cells spread over the pool: samples in a fixed shuffled order (so a cohort spans studies), at most max(25, N/8) cells per sample. */
export function selectCohort(pool: Pool, n: number, seed: number, contiguous = false): Cohort {
  const rnd = mulberry32(seed);
  const order = pool.samples.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const cap = Math.max(25, Math.ceil(n / 8));
  const out: Cohort = { samples: [], cells: 0 };
  // two passes: first up to `cap` per sample, then top up from the remainder of the samples taken (so large N is reachable)
  const taken = new Map<number, number[]>();
  let left = n;
  for (const i of order) {
    if (left <= 0) break;
    const s = pool.samples[i];
    const want = Math.min(s.cols.length, cap, left);
    if (want <= 0) continue;
    const step = s.cols.length / want;
    const cols: number[] = [];
    let prev = -1;
    for (let k = 0; k < want; k++) {
      const c = s.cols[contiguous ? k : Math.min(s.cols.length - 1, Math.floor(k * step))];
      if (c !== prev) cols.push(c);
      prev = c;
    }
    taken.set(i, cols);
    left -= cols.length;
  }
  if (left > 0) {
    for (const i of order) {
      if (left <= 0) break;
      const s = pool.samples[i];
      const have = new Set(taken.get(i) ?? []);
      const extra: number[] = [];
      for (const c of s.cols) {
        if (left - extra.length <= 0) break;
        if (!have.has(c)) extra.push(c);
      }
      if (!extra.length) continue;
      const all = [...have, ...extra].sort((a, b) => a - b);
      taken.set(i, all);
      left -= extra.length;
    }
  }
  for (const i of order) {
    const cols = taken.get(i);
    if (!cols?.length) continue;
    out.samples.push({ s: pool.samples[i], cols: cols.sort((a, b) => a - b) });
    out.cells += cols.length;
  }
  return out;
}

// ── compute kernels ─────────────────────────────────────────────────────────

/** Decoded columns of the wanted cells of one chunk, canonical row ids, in CSC form. */
interface Slab {
  nCells: number;
  colptr: Uint32Array;
  idx: Uint32Array;
  val: Uint32Array;
  /** index of each column's cell in the cohort (sample-major order) */
  cell: Uint32Array;
  bytes: number;
}

const N_SETS = 50;
const SET_SIZE = 100;

class Kernels {
  readonly pb: Float32Array;
  readonly scores: Float32Array;
  readonly setStart: Uint32Array; // per gene, offsets into setList (m + 1)
  readonly setList: Uint8Array;
  readonly sets: Uint32Array[]; // gene ids per set
  rankStamp: Uint32Array;
  rankPos: Uint32Array;
  stamp = 0;
  tmp = new Float64Array(4096);
  rankScores: Float32Array | null = null;
  activeRows = 0;
  constructor(
    readonly m: number,
    readonly R: number,
    readonly cellRep: Uint16Array,
    readonly nCells: number,
    seed: number,
    rank: boolean,
    candidates: Uint32Array
  ) {
    this.pb = new Float32Array(R * m);
    this.scores = new Float32Array(nCells * N_SETS);
    const rnd = mulberry32(seed ^ 0x9e3779b9);
    this.sets = [];
    const member = new Map<number, number[]>();
    for (let s = 0; s < N_SETS; s++) {
      const g = new Set<number>();
      while (g.size < SET_SIZE) g.add(candidates[Math.floor(rnd() * candidates.length)]);
      const arr = Uint32Array.from(g);
      this.sets.push(arr);
      for (const x of arr) (member.get(x) ?? member.set(x, []).get(x)!).push(s);
    }
    this.setStart = new Uint32Array(m + 1);
    let tot = 0;
    for (let g = 0; g < m; g++) {
      this.setStart[g] = tot;
      tot += member.get(g)?.length ?? 0;
    }
    this.setStart[m] = tot;
    this.setList = new Uint8Array(tot);
    for (const [g, l] of member) this.setList.set(l, this.setStart[g]);
    this.rankStamp = new Uint32Array(rank ? m : 0);
    this.rankPos = new Uint32Array(rank ? m : 0);
    if (rank) this.rankScores = new Float32Array(nCells * N_SETS);
  }
  get bytes(): number {
    return this.pb.byteLength + this.scores.byteLength + (this.rankScores?.byteLength ?? 0);
  }

  pseudobulk(sl: Slab): void {
    const { colptr, idx, val, cell, nCells } = sl;
    const { pb, m, cellRep } = this;
    for (let c = 0; c < nCells; c++) {
      const base = cellRep[cell[c]] * m;
      for (let t = colptr[c], e = colptr[c + 1]; t < e; t++) pb[base + idx[t]] += val[t];
    }
  }

  score(sl: Slab): void {
    const { colptr, idx, val, cell, nCells } = sl;
    const { scores, setStart, setList } = this;
    for (let c = 0; c < nCells; c++) {
      let depth = 0;
      const a = colptr[c];
      const e = colptr[c + 1];
      for (let t = a; t < e; t++) depth += val[t];
      const f = depth > 0 ? 1e4 / depth : 0;
      const o = cell[c] * N_SETS;
      for (let t = a; t < e; t++) {
        const g = idx[t];
        const s0 = setStart[g];
        const s1 = setStart[g + 1];
        if (s0 === s1) continue;
        const x = Math.log1p(val[t] * f);
        for (let k = s0; k < s1; k++) scores[o + setList[k]] += x;
      }
      for (let s = 0; s < N_SETS; s++) scores[o + s] /= SET_SIZE;
    }
  }

  /** AUCell-like: rank the cell's expressed genes by count, then the area under the recovery curve of each set within the top 5% ranks. */
  scoreRank(sl: Slab): void {
    const { colptr, idx, val, cell, nCells } = sl;
    const { rankScores, sets, rankStamp, rankPos, m } = this;
    const K = Math.floor(0.05 * m);
    for (let c = 0; c < nCells; c++) {
      const a = colptr[c];
      const e = colptr[c + 1];
      const nz = e - a;
      if (this.tmp.length < nz) this.tmp = new Float64Array(Math.max(nz, this.tmp.length * 2));
      const tmp = this.tmp.subarray(0, nz);
      for (let t = 0; t < nz; t++) tmp[t] = val[a + t] * 2097152 + idx[a + t];
      tmp.sort();
      this.stamp++;
      const top = Math.min(K, nz);
      for (let r = 0; r < top; r++) {
        const g = tmp[nz - 1 - r] % 2097152;
        rankStamp[g] = this.stamp;
        rankPos[g] = r;
      }
      const o = cell[c] * N_SETS;
      for (let s = 0; s < N_SETS; s++) {
        const gs = sets[s];
        let auc = 0;
        for (let k = 0; k < gs.length; k++) {
          const g = gs[k];
          if (rankStamp[g] === this.stamp) auc += K - rankPos[g];
        }
        rankScores![o + s] = auc / (K * gs.length);
      }
    }
  }

  de(repGroup: Uint8Array): number {
    const rows: Float32Array[] = [];
    for (let r = 0; r < this.R; r++) rows.push(this.pb.subarray(r * this.m, (r + 1) * this.m));
    const o = deStat(this.m, rows, repGroup);
    this.activeRows = o.active;
    return o.sig;
  }
}

/**
 * Keep rows with at least 10 counts over all replicates, log2-CPM of each replicate's pseudobulk on those, then a Welch t per row
 * between the two groups; returns the number of rows with |t| > 3 and the number of rows kept. A stand-in for a pseudobulk test's cost.
 */
export function deStat(m: number, rows: Float32Array[], repGroup: Uint8Array): { sig: number; active: number } {
  const R = rows.length;
  const tot = new Float64Array(m);
  const depth = new Float64Array(R);
  for (let r = 0; r < R; r++) {
    const x = rows[r];
    let d = 0;
    for (let g = 0; g < m; g++) {
      tot[g] += x[g];
      d += x[g];
    }
    depth[r] = d;
  }
  const keep: number[] = [];
  for (let g = 0; g < m; g++) if (tot[g] >= 10) keep.push(g);
  const G = keep.length;
  const lc = new Float32Array(R * G);
  for (let r = 0; r < R; r++) {
    const f = depth[r] > 0 ? 1e6 / depth[r] : 0;
    const x = rows[r];
    for (let k = 0; k < G; k++) lc[r * G + k] = Math.log2(x[keep[k]] * f + 1);
  }
  let sig = 0;
  for (let k = 0; k < G; k++) {
    let n0 = 0,
      n1 = 0,
      s0 = 0,
      s1 = 0,
      q0 = 0,
      q1 = 0;
    for (let r = 0; r < R; r++) {
      const x = lc[r * G + k];
      if (repGroup[r]) {
        n1++;
        s1 += x;
        q1 += x * x;
      } else {
        n0++;
        s0 += x;
        q0 += x * x;
      }
    }
    if (n0 < 2 || n1 < 2) continue;
    const m0 = s0 / n0;
    const m1 = s1 / n1;
    const v0 = (q0 - n0 * m0 * m0) / (n0 - 1);
    const v1 = (q1 - n1 * m1 * m1) / (n1 - 1);
    const se = Math.sqrt(v0 / n0 + v1 / n1);
    if (se > 0 && Math.abs(m1 - m0) / se > 3) sig++;
  }
  return { sig, active: G };
}

// ── the run ─────────────────────────────────────────────────────────────────

interface SampleBuf {
  /** bytes of the read buffers behind the views below (what the page holds) */
  bytes: number;
  prefix: Map<number, Uint8Array>;
  runs: Map<number, Map<number, Uint8Array>>; // member -> member offset -> bytes
}

export type Log = (msg: string) => void;

let calibMemo: { key: string; rows: Uint32Array } | null = null;

/** Rows detected most often in the first chunks of the pool's first sample: the pool the gene sets are drawn from (not timed). */
async function calibrationRows(pool: Pool): Promise<Uint32Array> {
  const key = pool.version + pool.where;
  if (calibMemo?.key === key) return calibMemo.rows;
  const s = pool.samples[0];
  const m = s.members[EXON];
  const get = async (a: number, len: number) => {
    const r = await fetch(`${ORIGIN}/${s.key}`, { headers: { Range: `bytes=${a}-${a + len - 1}` } });
    return new Uint8Array(await r.arrayBuffer());
  };
  const mem = new Member(await get(m.off, m.prefix!));
  const K = Math.min(mem.h.nChunks, 8);
  const rel0 = m.chunks_at! - m.off + m.coff![0];
  const blob = await get(m.off + rel0, m.coff![K] - m.coff![0]);
  const freq = new Uint32Array(mem.h.m);
  const perm = mem.rowPerm!;
  for (let k = 0; k < K; k++) {
    const ch = mem.decodeChunk(k, blob.subarray(mem.chunksAt + mem.ix.off[k] - rel0, mem.chunksAt + mem.ix.off[k] - rel0 + mem.ix.len[k]), false);
    for (let t = 0; t < ch.idx.length; t++) freq[perm[ch.idx[t]]]++;
  }
  const order = Array.from(freq.keys()).sort((a, b) => freq[b] - freq[a]);
  const rows = Uint32Array.from(order.slice(0, 3000));
  calibMemo = { key, rows };
  return rows;
}

function cpuRef(): number {
  const t = now();
  const a = new Float64Array(1 << 16);
  let x = 0;
  for (let k = 0; k < 200; k++) for (let i = 0; i < a.length; i++) x += (a[i] += i * 1.0001) * 0.5;
  if (x === 0.5) console.log(x);
  return now() - t;
}

async function probeSpeed(pool: Pool): Promise<number | null> {
  try {
    const s = pool.samples[0];
    const m = s.members[EXON];
    const len = 4 * MB;
    const a = m.off + m.prefix!;
    const t = now();
    const r = await fetch(`${ORIGIN}/${s.key}`, { headers: { Range: `bytes=${a}-${a + len - 1}` }, cache: "no-store" });
    const n = (await r.arrayBuffer()).byteLength;
    return n / MB / ((now() - t) / 1000);
  } catch {
    return null;
  }
}

export async function runBench(pool: Pool, cfg: RunCfg, log: Log = () => undefined): Promise<RunResult> {
  const candidates = await calibrationRows(pool);
  const F = Math.max(1, cfg.replicate ?? 1);
  const probe = cfg.probe === false ? null : await probeSpeed(pool);
  const T0 = now();
  const cohort = selectCohort(pool, Math.ceil(cfg.n / F), cfg.seed, cfg.contiguous);
  let samples = cohort.samples;
  let globalIdx = samples.map((_, i) => i);
  if (cfg.part) {
    // balanced shares: biggest samples first, each to the share with the fewest cells so far
    const share = samples.map(() => 0);
    const load = Array.from({ length: cfg.part.K }, () => 0);
    samples
      .map((x, i) => [x.cols.length, i] as const)
      .sort((a, b) => b[0] - a[0] || a[1] - b[1])
      .forEach(([n, i]) => {
        let k = 0;
        for (let j = 1; j < load.length; j++) if (load[j] < load[k]) k = j;
        share[i] = k;
        load[k] += n;
      });
    globalIdx = globalIdx.filter((i) => share[i] === cfg.part!.k);
    samples = globalIdx.map((i) => cohort.samples[i]);
  }
  const members = cfg.members;
  const want = new Map<number, number[]>();
  const plans: PlanSample[] = [];
  // sample-major cell index, replicate = sample index
  const cellBase: number[] = [];
  let nCells = 0;
  samples.forEach(({ s, cols }) => {
    want.set(s.so, cols);
    plans.push({ so: s.so, gsm: s.gsm, gse: s.gse, key: s.key, bytes: s.bytes, n_columns: 0, n_called: s.n_called, organism: s.organism, members: s.members, runs: [] });
    cellBase.push(nCells);
    nCells += cols.length;
  });
  const R = samples.length;
  const nU = nCells;
  const gp: GatherPlan = planGather(plans, want, members, new Set());
  const cellRep = new Uint16Array(nU * F);
  for (let p = 0; p < F; p++) samples.forEach(({ cols }, i) => cellRep.fill(i, p * nU + cellBase[i], p * nU + cellBase[i] + cols.length));
  const repGroup = new Uint8Array(R);
  for (let i = 0; i < R; i++) repGroup[i] = globalIdx[i] & 1;

  const res: RunResult = {
    n: cfg.n,
    cells: nU * F,
    samples: R,
    studies: new Set(samples.map(({ s }) => s.gse)).size,
    hold: cfg.hold,
    cache: cfg.cache,
    members,
    where: pool.where,
    reads: gp.reads.length,
    netBytes: 0,
    wireBytes: 0,
    cachedReads: 0,
    netMs: 0,
    decodeMs: 0,
    decodeSetupMs: 0,
    compactMs: 0,
    nnzDecoded: 0,
    nnzKept: 0,
    chunks: 0,
    colsDecoded: 0,
    colsUsed: 0,
    pseudobulkMs: 0,
    deMs: 0,
    scoreMs: 0,
    scoreRankMs: 0,
    totalMs: 0,
    peakLiveMB: 0,
    peakHeapMB: null,
    heapAfterMB: null,
    mgenes: 0,
    degenesSig: 0,
    activeRows: 0,
    scoreMean: 0,
    maxBlockMs: 0,
    retries: 0,
    localReads: 0,
    cpuRefMs: cpuRef(),
    source: cfg.source ?? "net",
    replicate: F,
    probeMBps: probe,
    ceiling: null,
  };
  let live = 0;
  let lastYield = now();
  const maybeYield = async () => {
    const t = now();
    if (t - lastYield > 25) {
      if (t - lastYield > res.maxBlockMs) res.maxBlockMs = t - lastYield;
      await yieldNow();
      lastYield = now();
    }
  };
  let peak = 0;
  let peakHeap = 0;
  const add = (b: number) => {
    live += b;
    if (live > peak) peak = live;
    const h = heapMB();
    if (h !== null && h > peakHeap) peakHeap = h;
  };
  const guard = (stage: string, extra = 0, stepStart = 0, capMs = cfg.capStepMs) => {
    if (live + extra > cfg.capBytes) throw new Ceiling("memory", stage, `${((live + extra) / MB).toFixed(0)} MB held or needed, cap ${(cfg.capBytes / MB).toFixed(0)} MB`);
    // a step that spans the whole run (T0) is charged without its network wait, which depends on the link, not on the browser
    const el = now() - stepStart - (stepStart === T0 && stage !== "fetch" ? res.netMs : 0);
    if (stepStart && el > capMs) throw new Ceiling("time", stage, `${(el / 1000).toFixed(0)} s, cap ${capMs / 1000} s`);
  };

  // group reads per sample, in plan order
  const readsBySample = new Map<number, Read[]>();
  for (const r of gp.reads) (readsBySample.get(r.sample) ?? readsBySample.set(r.sample, []).get(r.sample)!).push(r);
  const sampleOrder = [...readsBySample.keys()].sort((a, b) => a - b);

  let kern: Kernels | null = null;
  const slabs: Slab[] = [];
  let mGenes = 0;
  const memberIdx = (name: string) => members.indexOf(name);
  const memberUsed = memberIdx(EXON); // compute uses the exon-count member

  const fetchRead = async (r: Read): Promise<Uint8Array> => {
    const url = `${ORIGIN}/${r.key}`;
    const src = cfg.source ?? "net";
    const ckey = `${url}?bench=${r.start}-${r.end}`;
    if (src !== "net") {
      const hit = await (await caches.open("bench-reader-v1")).match(ckey);
      if (hit) {
        const buf = new Uint8Array(await hit.arrayBuffer());
        if (buf.length === r.end - r.start) {
          res.localReads++;
          return buf;
        }
      }
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const res1 = await fetch(url, { headers: { Range: `bytes=${r.start}-${r.end - 1}` }, cache: cfg.cache });
        if (res1.status !== 206) throw new Error(`${url} answered ${res1.status}`);
        const buf = new Uint8Array(await res1.arrayBuffer());
        if (buf.length !== r.end - r.start) throw new Error(`${url}: short read`);
        if (src !== "net") await (await caches.open("bench-reader-v1")).put(ckey, new Response(buf.slice()));
        return buf;
      } catch (e) {
        if (attempt >= 3) throw e;
        res.retries++;
        await new Promise((ok) => setTimeout(ok, 400 * (attempt + 1)));
      }
    }
  };

  // resource-timing accounting of bytes on the wire (transferSize 0 means cache)
  const rt = (performance as Performance).getEntriesByType ? performance : null;
  if (rt && "setResourceTimingBufferSize" in performance) (performance as Performance).setResourceTimingBufferSize(200000);
  const rtStart = rt ? performance.getEntriesByType("resource").length : 0;

  const processSample = async (si: number, buf: SampleBuf, pass = 0): Promise<void> => {
    const { s, cols } = samples[si];
    const base = cellBase[si] + pass * nU;
    for (let mi = 0; mi < members.length; mi++) {
      const pfx = buf.prefix.get(mi);
      const runs = buf.runs.get(mi);
      if (!pfx || !runs) continue;
      const t1 = now();
      const mem = new Member(pfx);
      res.decodeSetupMs += now() - t1;
      res.decodeMs += now() - t1;
      if (mi === memberUsed) {
        if (!kern) {
          mGenes = mem.h.m;
          kern = new Kernels(mGenes, R, cellRep, nU * F, cfg.seed, cfg.rankScoring, candidates);
          add(kern.bytes);
          res.mgenes = mGenes;
        }
      }
      const planRuns = (gp.samples[si].members[members[mi]] as { runs: number[][] }).runs;
      let cp = 0; // pointer into the sample's wanted columns
      for (const [firstCol, endCol, rel] of planRuns) {
        const bytes = runs.get(rel);
        if (!bytes) throw new Error(`${s.gsm}: run at ${rel} was not fetched`);
        let k = mem.chunkOf(firstCol);
        for (; k < mem.h.nChunks && mem.ix.first[k] < endCol; k++) {
          const c0 = mem.ix.first[k];
          const c1 = mem.ix.first[k + 1];
          const nnz = mem.ix.nnzBefore[k + 1] - mem.ix.nnzBefore[k];
          guard("decode", nnz * 8 + (c1 - c0) * 8);
          const off = mem.chunksAt + mem.ix.off[k] - rel;
          const t2 = now();
          const ch = mem.decodeChunk(k, bytes.subarray(off, off + mem.ix.len[k]), false);
          res.decodeMs += now() - t2;
          res.chunks++;
          res.nnzDecoded += nnz;
          res.colsDecoded += c1 - c0;
          if (mi !== memberUsed) continue; // other members are decoded and dropped: they only cost fetch and decode here
          // wanted columns inside this chunk
          const t3 = now();
          while (cp < cols.length && cols[cp] < c0) cp++;
          let q = cp;
          while (q < cols.length && cols[q] < c1) q++;
          const nw = q - cp;
          if (nw) {
            const perm = mem.rowPerm!;
            let sl: Slab;
            if (nw === c1 - c0) {
              // every column of the chunk is wanted: map the ids in place and keep the decoded arrays
              const idx = ch.idx;
              for (let t = 0; t < idx.length; t++) idx[t] = perm[idx[t]];
              const cell = new Uint32Array(nw);
              for (let z = 0; z < nw; z++) cell[z] = base + cp + z;
              sl = { nCells: nw, colptr: ch.colptr, idx, val: ch.val, cell, bytes: ch.colptr.byteLength + idx.byteLength + ch.val.byteLength + cell.byteLength };
            } else {
              let tot = 0;
              for (let z = cp; z < q; z++) tot += ch.colptr[cols[z] - c0 + 1] - ch.colptr[cols[z] - c0];
              const colptr = new Uint32Array(nw + 1);
              const idx = new Uint32Array(tot);
              const val = new Uint32Array(tot);
              const cell = new Uint32Array(nw);
              let o = 0;
              for (let z = 0; z < nw; z++) {
                const j = cols[cp + z] - c0;
                cell[z] = base + cp + z;
                for (let t = ch.colptr[j], e = ch.colptr[j + 1]; t < e; t++, o++) {
                  idx[o] = perm[ch.idx[t]];
                  val[o] = ch.val[t];
                }
                colptr[z + 1] = o;
              }
              sl = { nCells: nw, colptr, idx, val, cell, bytes: colptr.byteLength + idx.byteLength + val.byteLength + cell.byteLength };
            }
            res.nnzKept += sl.idx.length;
            res.colsUsed += nw;
            cp = q;
            res.compactMs += now() - t3;
            res.decodeMs += now() - t3;
            if (cfg.hold) {
              add(sl.bytes);
              slabs.push(sl);
            } else {
              await runKernels(sl);
            }
          } else res.decodeMs += now() - t3;
          await maybeYield();
        }
      }
    }
  };

  const runKernels = async (sl: Slab): Promise<void> => {
    let t = now();
    kern!.pseudobulk(sl);
    res.pseudobulkMs += now() - t;
    t = now();
    kern!.score(sl);
    res.scoreMs += now() - t;
    if (cfg.rankScoring) {
      t = now();
      kern!.scoreRank(sl);
      res.scoreRankMs += now() - t;
    }
    await maybeYield();
  };

  const loadBatch = async (batch: number[]): Promise<Map<number, SampleBuf>> => {
    const out = new Map<number, SampleBuf>();
    const list: Read[] = [];
    for (const si of batch) for (const r of readsBySample.get(si) ?? []) list.push(r);
    let next = 0;
    const t1 = now();
    await Promise.all(
      Array.from({ length: Math.min(cfg.concurrency, list.length) }, async () => {
        while (next < list.length) {
          const r = list[next++];
          guard("fetch", r.end - r.start, T0, cfg.capFetchMs ?? 1e9);
          const data = await fetchRead(r);
          res.netBytes += data.length;
          add(data.length);
          const sb = out.get(r.sample) ?? out.set(r.sample, { bytes: 0, prefix: new Map(), runs: new Map() }).get(r.sample)!;
          sb.bytes += data.length;
          for (const p of r.pieces) {
            const bytes = data.subarray(p.abs - r.start, p.abs - r.start + p.len);
            if (p.kind === FR_PREFIX) sb.prefix.set(p.member, bytes);
            else if (p.kind === FR_RUN) (sb.runs.get(p.member) ?? sb.runs.set(p.member, new Map()).get(p.member)!).set(p.off, bytes);
          }
        }
      })
    );
    res.netMs += now() - t1;
    lastYield = now();
    return out;
  };

  try {
    if (cfg.hold) {
      // fetch everything, then decode everything, then compute
      const buf = await loadBatch(sampleOrder);
      const tDec = now();
      for (const si of sampleOrder) {
        guard("decode", 0, tDec);
        for (let p = 0; p < F; p++) await processSample(si, buf.get(si)!, p);
        // the raw bytes of this sample are no longer needed once decoded
        add(-buf.get(si)!.bytes);
        buf.delete(si);
      }
      if (!kern) throw new Error("no member decoded");
      const tComp = now();
      for (const sl of slabs) {
        guard("pseudobulk", 0, tComp);
        let t = now();
        kern!.pseudobulk(sl);
        res.pseudobulkMs += now() - t;
        t = now();
        guard("score", 0, tComp);
        kern!.score(sl);
        res.scoreMs += now() - t;
        if (cfg.rankScoring) {
          guard("score-rank", 0, tComp);
          t = now();
          kern!.scoreRank(sl);
          res.scoreRankMs += now() - t;
        }
        await maybeYield();
      }
    } else {
      // stream: batches of samples, fetched, decoded, accumulated and dropped
      let i = 0;
      while (i < sampleOrder.length) {
        const batch: number[] = [];
        let planned = 0;
        while (i < sampleOrder.length && (batch.length === 0 || planned < cfg.batchBytes)) {
          const si = sampleOrder[i++];
          batch.push(si);
          for (const r of readsBySample.get(si) ?? []) planned += r.end - r.start;
        }
        guard("stream", planned, T0);
        const buf = await loadBatch(batch);
        for (const si of batch) {
          for (let p = 0; p < F; p++) await processSample(si, buf.get(si)!, p);
          add(-buf.get(si)!.bytes);
        }
        guard("stream", 0, T0);
      }
      if (!kern) throw new Error("no member decoded");
    }
    const k = kern as Kernels;
    if (cfg.part) {
      res.pb = k.pb;
      res.repIds = globalIdx;
    } else {
      const t = now();
      res.degenesSig = k.de(repGroup);
      res.activeRows = k.activeRows;
      res.deMs = now() - t;
    }
    let sum = 0;
    for (let i = 0; i < k.scores.length; i += 997) sum += k.scores[i];
    res.scoreMean = sum / Math.ceil(k.scores.length / 997);
  } catch (e) {
    if (e instanceof Ceiling) res.ceiling = { kind: e.kind, stage: e.stage, detail: e.detail };
    else {
      res.ceiling = { kind: "error", stage: "run", detail: e instanceof Error ? e.message : String(e) };
      res.error = res.ceiling.detail;
    }
  }
  // wire bytes from resource timing (entries added by this run)
  if (rt) {
    const es = performance.getEntriesByType("resource").slice(rtStart) as PerformanceResourceTiming[];
    for (const e of es) {
      if (!e.name.startsWith(ORIGIN)) continue;
      res.wireBytes += e.transferSize;
      if (e.transferSize === 0) res.cachedReads++;
    }
    performance.clearResourceTimings();
  }
  res.totalMs = now() - T0;
  res.peakLiveMB = peak / MB;
  res.peakHeapMB = peakHeap || null;
  res.heapAfterMB = heapMB();
  slabs.length = 0;
  return res;
}

export async function loadPool(url: string): Promise<Pool> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return (await r.json()) as Pool;
}

export async function environment(): Promise<Record<string, unknown>> {
  const nav = navigator as Navigator & { deviceMemory?: number; gpu?: { requestAdapter(): Promise<{ info?: Record<string, string>; features?: Set<string>; limits?: Record<string, number> } | null> } };
  let gpu: unknown = null;
  try {
    if (nav.gpu) {
      const a = await nav.gpu.requestAdapter();
      gpu = a ? { info: a.info ? { vendor: a.info.vendor, architecture: a.info.architecture, description: a.info.description } : null, maxBufferSize: a.limits?.maxBufferSize, maxStorageBufferBindingSize: a.limits?.maxStorageBufferBindingSize } : "adapter null";
    }
  } catch (e) {
    gpu = `error: ${e instanceof Error ? e.message : String(e)}`;
  }
  return {
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: nav.deviceMemory ?? null,
    webgpu: !!nav.gpu,
    gpu,
    crossOriginIsolated: typeof crossOriginIsolated !== "undefined" ? crossOriginIsolated : null,
    jsHeapLimitMB: ((performance as unknown as { memory?: { jsHeapSizeLimit: number } }).memory?.jsHeapSizeLimit ?? 0) / MB || null,
    wasmSimd: typeof WebAssembly === "object",
  };
}
