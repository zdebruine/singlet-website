/**
 * The expression summary of one study: counts and cells expressing per sample, cell type and gene. One index names one immutable file:
 *
 *   s1/x/<GSE>.json          schema singlet-explore/1: the file, its bytes and header size, and the gene list
 *   s1/x/<GSE>/<32hex>.pb1   "SPB1" | u32 header bytes | u32 gene blocks | u32 genes per block | zstd JSON header | u32 block offsets
 *                            | gene blocks (zstd) | slabs (zstd)
 *   s1/ref/<32hex>.genes     zstd JSON { ids, symbols }, shared by every study of one reference
 *
 * A gene block answers "this gene in every sample and cell type"; a slab answers "every gene in this cell type", which is what a test
 * reads. Both are columns of varints. Written by scripts/explore/build.ts, read here with one ranged request per question.
 */
import { decompress } from "fzstd";

export const DATA = "https://data.singlet.bio";
export const INDEX_SCHEMA = "singlet-explore/1";

export interface ExploreIndex {
  schema: string;
  study: string;
  built: string;
  /** release of the cell labels the sums were grouped by */
  labels: string | null;
  pb: { key: string; bytes: number; header_bytes: number };
  genes: { key: string; bytes: number; n: number };
}
export interface CellNode {
  /** Cell Ontology id; "" for cells without a call */
  id: string;
  label: string;
  /** node indexes from the compartment down to this one, itself included */
  path: number[];
}
export interface PbHeader {
  schema: "singlet-pb/1";
  study: string;
  genes: number;
  samples: string[];
  nodes: CellNode[];
  /** one group per sample and called cell type */
  groups: { s: number[]; n: number[]; cells: number[]; counts: number[] };
  /** where each cell type's slab sits, from the start of the slab section */
  slabs: { n: number; off: number; len: number }[];
}
/** one gene's counts and cells expressing, by group index (absent groups are zero) */
export interface GeneGroups {
  group: Int32Array;
  sum: Float64Array;
  expr: Float64Array;
}
export interface SlabSample {
  s: number;
  gene: Int32Array;
  sum: Float64Array;
}

// ── varints ─────────────────────────────────────────────────────────────────

export class VarWriter {
  private b = new Uint8Array(1 << 16);
  private n = 0;
  put(v: number) {
    if (this.n + 8 > this.b.length) {
      const nb = new Uint8Array(this.b.length * 2);
      nb.set(this.b);
      this.b = nb;
    }
    while (v >= 128) {
      this.b[this.n++] = (v % 128) | 128;
      v = Math.floor(v / 128);
    }
    this.b[this.n++] = v;
  }
  bytes() {
    return this.b.slice(0, this.n);
  }
}
class VarReader {
  p = 0;
  constructor(private b: Uint8Array) {}
  get(): number {
    let [v, m] = [0, 1];
    for (;;) {
      if (this.p >= this.b.length) throw new Error("The expression file is cut short.");
      const c = this.b[this.p++];
      v += (c & 127) * m;
      if (c < 128) return v;
      m *= 128;
    }
  }
}

// ── blocks ──────────────────────────────────────────────────────────────────

/** Genes as lists of (group, sum, cells expressing), groups ascending. */
export function packBlock(genes: { group: ArrayLike<number>; sum: ArrayLike<number>; expr: ArrayLike<number> }[]): Uint8Array {
  const w = new VarWriter();
  for (const g of genes) w.put(g.group.length);
  for (const g of genes) for (let i = 0; i < g.group.length; i++) w.put(g.group[i] - (i ? g.group[i - 1] : 0));
  for (const g of genes) for (let i = 0; i < g.group.length; i++) w.put(g.sum[i]);
  for (const g of genes) for (let i = 0; i < g.group.length; i++) w.put(g.expr[i]);
  return w.bytes();
}
export function unpackBlock(raw: Uint8Array, nGenes: number): GeneGroups[] {
  const r = new VarReader(raw);
  const out = Array.from({ length: nGenes }, () => {
    const n = r.get();
    return { group: new Int32Array(n), sum: new Float64Array(n), expr: new Float64Array(n) };
  });
  for (const g of out) for (let i = 0, at = 0; i < g.group.length; i++) g.group[i] = at += r.get();
  for (const g of out) for (let i = 0; i < g.group.length; i++) g.sum[i] = r.get();
  for (const g of out) for (let i = 0; i < g.group.length; i++) g.expr[i] = r.get();
  return out;
}
export function packSlab(samples: { s: number; gene: ArrayLike<number>; sum: ArrayLike<number> }[]): Uint8Array {
  const w = new VarWriter();
  w.put(samples.length);
  for (const x of samples) {
    w.put(x.s);
    w.put(x.gene.length);
  }
  for (const x of samples) for (let i = 0; i < x.gene.length; i++) w.put(x.gene[i] - (i ? x.gene[i - 1] : 0));
  for (const x of samples) for (let i = 0; i < x.gene.length; i++) w.put(x.sum[i]);
  return w.bytes();
}
export function unpackSlab(raw: Uint8Array): SlabSample[] {
  const r = new VarReader(raw);
  const out = Array.from({ length: r.get() }, () => {
    const s = r.get();
    const n = r.get();
    return { s, gene: new Int32Array(n), sum: new Float64Array(n) };
  });
  for (const x of out) for (let i = 0, at = 0; i < x.gene.length; i++) x.gene[i] = at += r.get();
  for (const x of out) for (let i = 0; i < x.gene.length; i++) x.sum[i] = r.get();
  return out;
}

/** The whole file from its parts. `zstd` is the caller's compressor (Node's, in the build script). */
export function writePb1(h: PbHeader, blockGenes: number, blocks: Uint8Array[], slabs: { n: number; raw: Uint8Array }[], zstd: (b: Uint8Array) => Uint8Array): { file: Uint8Array; headerBytes: number } {
  const zs = slabs.map((x) => ({ n: x.n, z: zstd(x.raw) }));
  let off = 0;
  const head: PbHeader = { ...h, slabs: zs.map(({ n, z }) => ({ n, off: (off += z.length) - z.length, len: z.length })) };
  const hz = zstd(new TextEncoder().encode(JSON.stringify(head)));
  const bz = blocks.map((b) => (b.length ? zstd(b) : b));
  const headerBytes = 16 + hz.length + 4 * (bz.length + 1);
  const body = bz.reduce((a, b) => a + b.length, 0);
  const file = new Uint8Array(headerBytes + body + off);
  const v = new DataView(file.buffer);
  file.set(new TextEncoder().encode("SPB1"), 0);
  v.setUint32(4, hz.length, true);
  v.setUint32(8, bz.length, true);
  v.setUint32(12, blockGenes, true);
  file.set(hz, 16);
  let p = 0;
  bz.forEach((b, i) => {
    v.setUint32(16 + hz.length + 4 * i, p, true);
    file.set(b, headerBytes + p);
    p += b.length;
  });
  v.setUint32(16 + hz.length + 4 * bz.length, p, true);
  for (const { z } of zs) {
    file.set(z, headerBytes + p);
    p += z.length;
  }
  return { file, headerBytes };
}

// ── reading ─────────────────────────────────────────────────────────────────

type Range = (off: number, len: number) => Promise<Uint8Array>;

export class Pb1 {
  private cache = new Map<number, Promise<GeneGroups[]>>();
  private slabCache = new Map<number, Promise<SlabSample[]>>();
  private constructor(
    readonly h: PbHeader,
    private offs: Uint32Array,
    private blockGenes: number,
    private at: number,
    private range: Range
  ) {}

  static async open(range: Range, headerBytes: number): Promise<Pb1> {
    const b = await range(0, headerBytes);
    if (new TextDecoder().decode(b.subarray(0, 4)) !== "SPB1") throw new Error("This is not an expression file.");
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const [hl, nb, bg] = [v.getUint32(4, true), v.getUint32(8, true), v.getUint32(12, true)];
    const h = JSON.parse(new TextDecoder().decode(decompress(b.subarray(16, 16 + hl)))) as PbHeader;
    const offs = Uint32Array.from({ length: nb + 1 }, (_, i) => v.getUint32(16 + hl + 4 * i, true));
    return new Pb1(h, offs, bg, headerBytes, range);
  }

  /** One gene in every group. */
  async gene(g: number): Promise<GeneGroups> {
    const k = Math.floor(g / this.blockGenes);
    let block = this.cache.get(k);
    if (!block) {
      const [a, b] = [this.offs[k], this.offs[k + 1]];
      const n = Math.min(this.blockGenes, this.h.genes - k * this.blockGenes);
      block = b > a ? this.range(this.at + a, b - a).then((z) => unpackBlock(decompress(z), n)) : Promise.resolve(Array.from({ length: n }, () => ({ group: new Int32Array(0), sum: new Float64Array(0), expr: new Float64Array(0) })));
      block.catch(() => this.cache.delete(k));
      this.cache.set(k, block);
    }
    return (await block)[g - k * this.blockGenes];
  }

  slabBytes(node: number): number | null {
    return this.h.slabs.find((x) => x.n === node)?.len ?? null;
  }

  /** Every gene of one cell type, by sample. */
  slab(node: number): Promise<SlabSample[]> {
    const d = this.h.slabs.find((x) => x.n === node);
    if (!d) return Promise.resolve([]);
    let s = this.slabCache.get(node);
    if (!s) {
      s = this.range(this.at + this.offs[this.offs.length - 1] + d.off, d.len).then((z) => unpackSlab(decompress(z)));
      s.catch(() => this.slabCache.delete(node));
      this.slabCache.set(node, s);
    }
    return s;
  }
}

export interface GeneList {
  ids: string[];
  symbols: string[];
  /** position of a gene by symbol or Ensembl id, in any case; -1 when the reference has no such gene */
  find(q: string): number;
  name(i: number): string;
}
export function geneList(ids: string[], symbols: string[]): GeneList {
  const at = new Map<string, number>();
  ids.forEach((id, i) => at.set(id.toUpperCase(), i));
  for (let i = symbols.length - 1; i >= 0; i--) if (symbols[i]) at.set(symbols[i].toUpperCase(), i);
  return { ids, symbols, find: (q) => at.get(q.trim().toUpperCase()) ?? -1, name: (i) => symbols[i] || ids[i] };
}

export interface StudyExpression {
  index: ExploreIndex;
  pb: Pb1;
  genes: GeneList;
}

const KEY = /^s1\/(x\/GSE\d+\/[0-9a-f]{32}\.pb1|ref\/[0-9a-f]{32}\.genes)$/;

/** The study's expression summary, or null when none has been built. */
export async function openStudy(gse: string, f: typeof fetch = fetch, signal?: AbortSignal): Promise<StudyExpression | null> {
  const r = await f(`${DATA}/s1/x/${gse}.json`, { signal });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`The data host answered ${r.status}.`);
  const index = (await r.json()) as ExploreIndex;
  if (index.schema !== INDEX_SCHEMA || !KEY.test(index.pb?.key) || !KEY.test(index.genes?.key)) return null;
  const range: Range = async (off, len) => {
    const x = await f(`${DATA}/${index.pb.key}`, { headers: { Range: `bytes=${off}-${off + len - 1}` } });
    if (!x.ok) throw new Error(x.status === 429 ? "This network has used its free data for the month. Sign in to keep going." : `The data host answered ${x.status}.`);
    const b = new Uint8Array(await x.arrayBuffer());
    return x.status === 200 && b.length > len ? b.subarray(off, off + len) : b;
  };
  const [pb, gl] = await Promise.all([
    Pb1.open(range, index.pb.header_bytes),
    f(`${DATA}/${index.genes.key}`, { signal }).then(async (x) => {
      if (!x.ok) throw new Error(`The data host answered ${x.status}.`);
      return JSON.parse(new TextDecoder().decode(decompress(new Uint8Array(await x.arrayBuffer())))) as { ids: string[]; symbols: string[] };
    }),
  ]);
  return { index, pb, genes: geneList(gl.ids, gl.symbols) };
}
