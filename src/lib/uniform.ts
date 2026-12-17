/**
 * The site's download as a uniform random sample of the selection: every matching cell has the same chance to be in it, across
 * studies, with no floor per study. It draws from at most DOWNLOAD_STUDIES studies, signed in or not: a selection of more studies
 * draws from that many of them, picked at random with equal chance (pickStudies). There is no cap on cells, so a whole sample or
 * a whole study downloads in full.
 *
 * One file reads a few samples (each costs its headers and cell table, whatever it gives), so the samples are first put in bins a file
 * can read (BIN_STUDIES studies, BIN_SAMPLES samples, BIN_SIZE cells; studies taken in turn so a bin mixes studies). With f = the cells
 * wanted / the matching cells, a bin whose share f x cells fills a file (or all it has) is always drawn and gives that share; any other
 * bin is drawn with chance share / what a file takes from it and then gives a full file. So a cell's chance is f in every bin. The bins
 * drawn are chosen by systematic sampling with a seeded offset, then every bin's cells are scaled so the download holds exactly the
 * number asked. Within a bin the cell index draws the cells (export `sampling: "uniform"`), whole chunks at a time, with a fixed seed.
 *
 * Pure: the page calls drawUniform with the browser's per-sample counts.
 */

/** Studies one download may draw from, signed in or not (owner, 2026-12-15; no cap on cells). The server's DOWNLOAD_STUDIES. */
export const DOWNLOAD_STUDIES = 50;
/** Studies a balanced download draws from, and how many of them one file holds (the server's BALANCED_STUDIES). */
export const BALANCED_MAX = 30;
export const BALANCED_BIN = 6;
/** No limit by the day any more: one monthly allowance replaced it (docs/USAGE-CAP.md), so the page's line about a daily limit never shows. */
export const DAILY_CELLS = { anon: Infinity, signedIn: Infinity };
/** Cells one file holds at most (the export's cap). */
export const FILE_CELLS = 10_000;
export const BIN_STUDIES = 10;
export const BIN_SAMPLES = 16;
/** Cells (all of them, not only the matching ones) of the samples one file reads: what its read budget allows next to 10,000 cells. */
export const BIN_SIZE = 60_000;

export interface UniSample {
  gsm: string;
  study: number;
  organism: number;
  /** matching cells */
  cells: number;
  /** every cell of the sample */
  size: number;
}

export interface Bin {
  samples: UniSample[];
  cells: number;
}

export interface DrawnBin extends Bin {
  /** cells to take from the bin */
  take: number;
  /** its chance to be drawn */
  p: number;
}

/** mulberry32: a small seeded generator in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seed from a string (the selection), so the same selection gives the same draw. */
export function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * The matching samples in bins a file can read: per organism, studies take turns (each study's samples by accession), and a bin closes
 * at BIN_STUDIES studies, BIN_SAMPLES samples or BIN_SIZE cells (a larger sample has a bin to itself).
 */
export function binSamples(samples: UniSample[]): Bin[] {
  const out: Bin[] = [];
  const orgs = [...new Set(samples.filter((s) => s.cells > 0).map((s) => s.organism))].sort((a, b) => a - b);
  for (const org of orgs) {
    const studies = new Map<number, UniSample[]>();
    for (const s of samples) if (s.cells > 0 && s.organism === org) (studies.get(s.study) ?? studies.set(s.study, []).get(s.study)!).push(s);
    const lists = [...studies.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l.sort((a, b) => (a.gsm < b.gsm ? -1 : a.gsm > b.gsm ? 1 : 0)));
    const turns: UniSample[] = [];
    for (let r = 0, more = true; more; r++) {
      more = false;
      for (const l of lists)
        if (r < l.length) {
          turns.push(l[r]);
          more = true;
        }
    }
    let cur: UniSample[] = [];
    let size = 0;
    const close = () => {
      if (cur.length) out.push({ samples: cur, cells: cur.reduce((k, s) => k + s.cells, 0) });
      cur = [];
      size = 0;
    };
    for (const s of turns) {
      const st = new Set(cur.map((x) => x.study));
      const sz = Math.max(s.size, s.cells);
      if (cur.length && (cur.length >= BIN_SAMPLES || (!st.has(s.study) && st.size >= BIN_STUDIES) || size + sz > BIN_SIZE)) close();
      cur.push(s);
      size += sz;
    }
    close();
  }
  return out;
}

/** Whole numbers summing to `total` in proportion to `w`, none above its cap (largest remainder). */
function share(total: number, w: number[], cap: number[]): number[] {
  const out = w.map(() => 0);
  let rest = Math.min(total, cap.reduce((a, b) => a + b, 0));
  for (let guard = 0; rest > 0 && guard < 50; guard++) {
    const open = w.map((_, i) => i).filter((i) => out[i] < cap[i] && w[i] > 0);
    if (!open.length) break;
    const W = open.reduce((a, i) => a + w[i], 0);
    const exact = open.map((i) => Math.min(cap[i] - out[i], (rest * w[i]) / W));
    const base = exact.map(Math.floor);
    open.forEach((i, k) => (out[i] += base[k]));
    let left = rest - base.reduce((a, b) => a + b, 0);
    const order = open.map((i, k) => ({ i, r: exact[k] - base[k] })).sort((a, b) => b.r - a.r || a.i - b.i);
    for (const x of order) {
      if (left <= 0) break;
      if (out[x.i] < cap[x.i]) {
        out[x.i]++;
        left--;
      }
    }
    rest = left;
  }
  return out;
}

/**
 * The common number of cells a drawn bin gives, and what each bin is: "all" bins (f x cells reaches it) give f x cells and are always
 * drawn; "draw" bins (at least that many cells) are drawn with chance f x cells / m and give m; smaller bins are drawn with chance f and
 * give all their cells. m starts at a full file and is lowered until the draw bins' chances add up to a whole number, so systematic
 * sampling draws exactly that many of them (a fixed number keeps every cell's chance at f when the total is made exact below).
 */
function plan(bins: Bin[], f: number): { m: number; kind: ("all" | "draw" | "small")[] } {
  let m = FILE_CELLS;
  const kinds = (mm: number) => bins.map((b) => (f * b.cells >= mm ? "all" : b.cells >= mm ? "draw" : "small"));
  let kind = kinds(m);
  for (let guard = 0; guard < 64; guard++) {
    const R = bins.reduce((k, b, i) => k + (kind[i] === "draw" ? f * b.cells : 0), 0);
    let next: number;
    if (R <= 0) {
      // no bin is large enough: the largest of the small ones sets m
      const small = bins.filter((_, i) => kind[i] === "small").map((b) => b.cells);
      if (!small.length) break;
      next = Math.max(...small);
    } else next = R / Math.ceil(R / FILE_CELLS - 1e-9);
    if (Math.abs(next - m) < 1e-9) break;
    m = next;
    kind = kinds(m);
  }
  return { m, kind };
}

/** Systematic sampling: which of the chances `p` (each at most 1) a random start `u` in [0, 1) picks. */
function systematic(p: number[], u: number): boolean[] {
  let acc = 0;
  return p.map((x) => {
    const hit = Math.floor(acc + x - u + 1e-12) > Math.floor(acc - u + 1e-12);
    acc += x;
    return hit;
  });
}

/** A permutation of `xs` from the seed (Fisher-Yates). */
function shuffled<T>(xs: T[], seed: number): T[] {
  const r = rng(seed);
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The studies a download draws from: all of the selection's studies when there are DOWNLOAD_STUDIES or fewer, otherwise that many
 * picked at random, each study with the same chance (seeded: the same selection picks the same studies). Cells are then drawn at
 * one rate across the picked studies, so every matching cell still has the same chance.
 */
export function pickStudies(samples: UniSample[], seed: number, max = DOWNLOAD_STUDIES): Set<number> {
  const all = [...new Set(samples.filter((s) => s.cells > 0).map((s) => s.study))].sort((a, b) => a - b);
  if (all.length <= max) return new Set(all);
  return new Set(shuffled(all, seed ^ 0x5bd1e995).slice(0, max));
}

/**
 * A balanced download: up to BALANCED_MAX studies (picked as pickStudies does, one species), BALANCED_BIN to a file, each study the same
 * number of cells, or all it has when that is fewer, the others making up the difference within a file's cap.
 */
export function drawBalanced(samples: UniSample[], target: number, seed: number): { files: { samples: UniSample[]; take: number }[]; total: number; studies: number } {
  const per = new Map<number, number>();
  for (const s of samples) if (s.cells > 0) per.set(s.organism, (per.get(s.organism) ?? 0) + s.cells);
  const org = [...per].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
  const mine = samples.filter((s) => s.cells > 0 && s.organism === org);
  const picked = pickStudies(mine, seed, BALANCED_MAX);
  const cells = new Map<number, number>();
  for (const s of mine) if (picked.has(s.study)) cells.set(s.study, (cells.get(s.study) ?? 0) + s.cells);
  // most cells first, so a file's studies can fill about the same share
  const ids = [...cells.keys()].sort((a, b) => cells.get(b)! - cells.get(a)! || a - b);
  const each = Math.floor(FILE_CELLS / BALANCED_BIN);
  const cap = ids.map((g) => Math.min(Math.floor(cells.get(g)!), each));
  const take = share(
    Math.max(0, Math.floor(target)),
    ids.map(() => 1),
    cap
  );
  const files: { samples: UniSample[]; take: number }[] = [];
  for (let i = 0; i < ids.length; i += BALANCED_BIN) {
    const at = new Set(ids.slice(i, i + BALANCED_BIN));
    const n = take.slice(i, i + BALANCED_BIN).reduce((a, b) => a + b, 0);
    if (n > 0) files.push({ samples: mine.filter((s) => at.has(s.study)), take: n });
  }
  return { files, total: files.reduce((a, f) => a + f.take, 0), studies: ids.filter((_, i) => take[i] > 0).length };
}

/** What a download of the selection can hold: the matching cells of the studies it draws from, those studies, and the selection's. */
export function reachOf(samples: UniSample[], seed: number): { cells: number; studies: number; of: number } {
  const picked = pickStudies(samples, seed);
  const of = new Set(samples.filter((s) => s.cells > 0).map((s) => s.study)).size;
  const cells = samples.reduce((k, s) => k + (picked.has(s.study) ? s.cells : 0), 0);
  return { cells, studies: picked.size, of };
}

/**
 * The bins drawn and the cells each gives: exactly min(target, the matching cells of the picked studies) in all, and every matching
 * cell of those studies with the same chance f = that total / their matching cells. Bins with f x cells of a full file or more are always read (f x cells, over several
 * files when needed); smaller bins are drawn (see plan). What the small bins happen to give is balanced by the drawn large ones, whose
 * number is fixed, so the total is exact and each cell's chance stays f on average. `seed` fixes the draw (the page uses the
 * selection's own, so the same selection gives the same cells).
 */
export function drawUniform(samples: UniSample[], target: number, seed: number): { bins: DrawnBin[]; total: number; f: number; studies: number } {
  const picked = pickStudies(samples, seed);
  const bins = binSamples(samples.filter((s) => picked.has(s.study)));
  const C = bins.reduce((k, b) => k + b.cells, 0);
  const T = Math.max(0, Math.min(Math.floor(target), C));
  if (!T) return { bins: [], total: 0, f: 0, studies: 0 };
  const f = T / C;
  const r = rng(seed);
  const { m, kind } = plan(bins, f);
  const p = bins.map((b, i) => (kind[i] === "all" ? 1 : kind[i] === "draw" ? Math.min(1, (f * b.cells) / m) : f));
  const pickSmall = systematic(bins.map((_, i) => (kind[i] === "small" ? p[i] : 0)), r());
  const pickDraw = systematic(bins.map((_, i) => (kind[i] === "draw" ? p[i] : 0)), r());
  const drawn: DrawnBin[] = [];
  let fixed = 0;
  const large: number[] = [];
  bins.forEach((b, i) => {
    if (kind[i] === "all") {
      drawn.push({ ...b, take: f * b.cells, p: 1 });
      fixed += f * b.cells;
    } else if (kind[i] === "small" && pickSmall[i]) {
      drawn.push({ ...b, take: b.cells, p: p[i] });
      fixed += b.cells;
    } else if (kind[i] === "draw" && pickDraw[i]) {
      large.push(drawn.length);
      drawn.push({ ...b, take: m, p: p[i] });
    }
  });
  // the drawn large bins make up what the rest leaves to the total, alike (m on average)
  if (large.length) {
    const each = Math.max(0, (T - fixed) / large.length);
    for (const j of large) drawn[j].take = Math.min(drawn[j].cells, each);
  }
  // whole cells, exactly T (only rounding, unless a large bin could not give its share)
  const take = share(
    T,
    drawn.map((b) => b.take),
    drawn.map((b) => b.cells)
  );
  const out = drawn.map((b, i) => ({ ...b, take: take[i] })).filter((b) => b.take > 0);
  return { bins: out, total: out.reduce((k, b) => k + b.take, 0), f, studies: new Set(out.flatMap((b) => b.samples.map((x) => x.study))).size };
}
