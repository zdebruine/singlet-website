/**
 * The atlas cell index's summary, held in memory by a Pages Function isolate (cell search, ./query.ts).
 *
 * The cell index (singlet-bio docs/format-s1-cell-index.md; served by workers/data at data.singlet.bio/s1/cidx/*) carries a summary table:
 * one row per (sample, cell type, chromosomal sex, genetic ancestry) with the number of cells, 1.5 M rows for the whole atlas in one
 * immutable 6 MB SCX object, plus a sample table (ordinal -> GSM, GSE, per-sample UMI and gene quantiles). Both are read once per isolate
 * through the edge cache (immutable, content-addressed) and decoded into typed arrays, so a cell count over the whole atlas is a scan of
 * memory, never a read of cell data. Only `s1/cidx/current.json` is re-read, at most once a minute, to pick up a new index version.
 */
import { decodeChunk, parseScxHeader } from "../../../workers/data/src/scx";
import { HANCESTRO_LABELS } from "../hancestro";
import { s1Url } from "../s1-urls";

export interface IndexDictEntry {
  code: number;
  id: string | null;
  label: string;
  anc?: string[];
}

interface IndexDirectory {
  format: string;
  format_version: number;
  version: string;
  dicts: Record<"organism" | "cell_type" | "sex" | "ancestry", IndexDictEntry[]>;
  samples: { key: string; rows: number; max_so: number };
  summary: { key: string; rows: number };
  plan: { block_size: number; blocks: Record<string, string> };
  terms?: Record<string, string>;
  totals: Record<string, number>;
  created_at?: string;
}

export interface CellIndex {
  version: string;
  created_at: string | null;
  /** dictionaries of the summary's coded columns (code = position) */
  cellTypes: IndexDictEntry[];
  sexes: IndexDictEntry[];
  ancestries: IndexDictEntry[];
  organisms: IndexDictEntry[];
  /** id -> label of every cell-type dictionary term and every ancestor they list */
  terms: Record<string, string>;
  /** summary rows */
  n: number;
  ct: Uint16Array;
  sex: Uint8Array;
  anc: Uint8Array;
  so: Uint32Array;
  cells: Uint32Array;
  /** sample table, by ordinal: GSM / GSE numbers (0 = no such ordinal), per-sample UMI and gene medians */
  maxSo: number;
  gsmOf: Uint32Array;
  gseOf: Uint32Array;
  umiQ50: Uint32Array;
  genesQ50: Uint32Array;
  /** GSM number -> ordinal */
  soOfGsm: Map<number, number>;
  /** plan blocks (per-sample object keys and matrix chunk offsets, immutable JSON): ordinal / block_size -> key */
  plan: { block_size: number; blocks: Record<string, string> };
  /** what loading cost: bytes and requests (edge-cache reads of immutable objects) */
  load: { bytes: number; requests: number; ms: number };
}

const CURRENT_TTL_MS = 60_000;
/** Each isolate refreshes the pointer 0-20 s late, so isolates that started together do not all re-read it (and all rebuild) on the same tick. */
const CURRENT_JITTER_MS = 20_000;
/** After a failed load the isolate answers "unavailable" at once for this long, so a burst of requests is not a burst of retries. */
const FAIL_COOLDOWN_MS = 5_000;
const FETCH_TIMEOUT_MS = 8_000;
const MAX_RETRIES = 2;
const RETRY_BASE_MS = 200;

/** The index could not be loaded (fetch failed, timed out, or the body was not an index). The routes answer 503 with Retry-After. */
export class IndexUnavailableError extends Error {
  readonly retryAfter: number;
  constructor(message: string, retryAfter = 15, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "IndexUnavailableError";
    this.retryAfter = retryAfter;
  }
}

let current: { at: number; version: string; jitter: number } | null = null;
let currentInflight: Promise<string> | null = null;
let memo: { version: string; index: Promise<CellIndex> } | null = null;
/** the last index that loaded, kept to answer from when a newer version cannot be fetched */
let last: CellIndex | null = null;
let failed: { at: number; error: IndexUnavailableError } | null = null;

/** Test hook. */
export function clearCellIndexMemo(): void {
  current = null;
  currentInflight = null;
  memo = null;
  last = null;
  failed = null;
}

export type Fetcher = (url: string, ttl: number) => Promise<Response>;

const edgeFetch: Fetcher = (url, ttl) =>
  fetch(url, { cf: { cacheEverything: true, cacheTtl: ttl }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) } as RequestInit);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Full-jitter backoff: a random wait in [0, base * 2^attempt), so isolates that failed together do not retry together. */
function backoffMs(attempt: number, random: () => number = Math.random): number {
  return Math.floor(random() * RETRY_BASE_MS * 2 ** attempt);
}

export interface RetryOpts {
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

/** One object from the data service: at most MAX_RETRIES more tries on a network error, timeout, 429 or 5xx (never on a 404 or other 4xx). */
async function fetchOk(f: Fetcher, url: string, ttl: number, o: RetryOpts = {}): Promise<Uint8Array> {
  let err: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) await (o.sleep ?? sleep)(backoffMs(attempt - 1, o.random));
    try {
      const res = await f(url, ttl);
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      err = new Error(`${url} answered ${res.status}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) {
      err = e;
    }
  }
  throw new IndexUnavailableError(err instanceof Error ? err.message : String(err), 15, err);
}

function parseJson<T>(buf: Uint8Array, what: string): T {
  try {
    return JSON.parse(new TextDecoder().decode(buf)) as T;
  } catch (e) {
    throw new IndexUnavailableError(`${what} is not valid JSON`, 15, e);
  }
}

/** Every column of an SCX object, decoded. */
export function decodeScxTable(buf: Uint8Array): Record<string, Uint32Array> {
  const h = parseScxHeader(buf);
  const out: Record<string, Uint32Array> = {};
  h.names.forEach((name, c) => {
    const all = new Uint32Array(h.nRows);
    for (let g = 0; g < h.nGroups; g++) {
      const ch = h.chunks[g][c];
      const n = h.groupRowsN[g];
      const tmp = new Uint32Array(n);
      decodeChunk(ch, n, ch.len ? buf.subarray(ch.off, ch.off + ch.len) : null, tmp);
      all.set(tmp, h.groupFirst[g]);
    }
    out[name] = all;
  });
  return out;
}

async function currentVersion(f: Fetcher, now: number, o: RetryOpts): Promise<string> {
  if (current && now - current.at < CURRENT_TTL_MS + current.jitter) return current.version;
  // one pointer read per isolate at a time, however many requests are waiting
  currentInflight ??= (async () => {
    try {
      const doc = parseJson<{ version?: unknown }>(await fetchOk(f, s1Url("s1/cidx/current.json"), 60, o), "current.json");
      if (typeof doc.version !== "string" || !/^\d{8}T\d{4}Z-[0-9a-f]{8}$/.test(doc.version)) throw new IndexUnavailableError("the cell index has no current version");
      current = { at: now, version: doc.version, jitter: Math.floor((o.random ?? Math.random)() * CURRENT_JITTER_MS) };
      return doc.version;
    } finally {
      currentInflight = null;
    }
  })();
  return currentInflight;
}

async function loadIndex(f: Fetcher, version: string, o: RetryOpts): Promise<CellIndex> {
  const t0 = Date.now();
  let bytes = 0;
  const get = async (key: string, ttl: number) => {
    const b = await fetchOk(f, s1Url(key), ttl, o);
    bytes += b.length;
    return b;
  };
  const d = parseJson<IndexDirectory>(await get(`s1/cidx/v/${version}.json`, 86400), `index ${version}`);
  if (d.format !== "singlet-cidx" || d.format_version > 1) throw new IndexUnavailableError("unsupported cell index format");
  if (!d.summary?.key || !d.samples?.key || !d.dicts || !d.plan) throw new IndexUnavailableError(`index ${version} is missing parts`);
  const [sumBuf, smpBuf] = await Promise.all([get(d.summary.key, 86400), get(d.samples.key, 86400)]);
  let s: Record<string, Uint32Array>;
  let t: Record<string, Uint32Array>;
  try {
    s = decodeScxTable(sumBuf);
    t = decodeScxTable(smpBuf);
  } catch (e) {
    throw new IndexUnavailableError(`index ${version} could not be decoded`, 15, e);
  }
  const maxSo = Math.max(d.samples.max_so ?? 0, ...(t.so.length ? [t.so[t.so.length - 1]] : [0]));
  const gsmOf = new Uint32Array(maxSo + 1);
  const gseOf = new Uint32Array(maxSo + 1);
  const soOfGsm = new Map<number, number>();
  const umiQ50 = new Uint32Array(maxSo + 1);
  const genesQ50 = new Uint32Array(maxSo + 1);
  for (let i = 0; i < t.so.length; i++) {
    const so = t.so[i];
    gsmOf[so] = t.gsm[i];
    gseOf[so] = t.gse[i];
    soOfGsm.set(t.gsm[i], so);
    if (t.umi_q50) umiQ50[so] = t.umi_q50[i];
    if (t.genes_q50) genesQ50[so] = t.genes_q50[i];
  }
  // the directory's ancestry entries carry no names: the labeller's group names (as the data Worker does)
  const ancestries = d.dicts.ancestry.map((e) => (e.id && (!e.label || e.label === e.id) && HANCESTRO_LABELS[e.id] ? { ...e, label: HANCESTRO_LABELS[e.id] } : e));
  const terms = { ...(d.terms ?? {}) };
  for (const [id, name] of Object.entries(HANCESTRO_LABELS)) if (!terms[id] || terms[id] === id) terms[id] = name;
  return {
    version: d.version,
    created_at: d.created_at ?? null,
    cellTypes: d.dicts.cell_type,
    sexes: d.dicts.sex,
    ancestries,
    organisms: d.dicts.organism,
    terms,
    n: s.n.length,
    ct: Uint16Array.from(s.ct),
    sex: Uint8Array.from(s.sex),
    anc: Uint8Array.from(s.anc),
    so: s.sample,
    cells: s.n,
    maxSo,
    gsmOf,
    gseOf,
    umiQ50,
    genesQ50,
    soOfGsm,
    plan: d.plan,
    load: { bytes, requests: 4, ms: Date.now() - t0 },
  };
}

/**
 * The current cell index, decoded (memoised per isolate; a new version is picked up within a minute or so). A failed fetch is retried at
 * most twice with jittered backoff; if the data service stays down the isolate keeps answering from the last index it loaded, and with
 * none it throws IndexUnavailableError (a handled 503 at the routes), remembering the failure for a few seconds.
 */
export async function cellIndex(opts: { fetcher?: Fetcher; now?: number } & RetryOpts = {}): Promise<CellIndex> {
  const f = opts.fetcher ?? edgeFetch;
  const now = opts.now ?? Date.now();
  if (failed && now - failed.at < FAIL_COOLDOWN_MS) {
    if (last) return last;
    throw failed.error;
  }
  try {
    const version = await currentVersion(f, now, opts);
    if (!memo || memo.version !== version) {
      const p = loadIndex(f, version, opts);
      memo = { version, index: p };
      p.then(
        (ix) => {
          last = ix;
        },
        () => {
          if (memo?.index === p) memo = null;
        }
      );
    }
    const ix = await memo.index;
    failed = null;
    return ix;
  } catch (e) {
    const err = e instanceof IndexUnavailableError ? e : new IndexUnavailableError(e instanceof Error ? e.message : String(e), 15, e);
    failed = { at: now, error: err };
    if (last) return last;
    throw err;
  }
}
