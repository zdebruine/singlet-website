/**
 * Builds the expression summary of studies (src/lib/explore/pb1.ts): counts and cells expressing per sample, called cell type and gene,
 * summed over the called cells of every sample in the study's manifest, exon and intron counts together.
 *
 *   node build.mjs --out DIR --labels cl-labels.json [--release a2026-10] [--objects DIR] [--cache DIR] [--rate 8] GSE138867 GSE214695 ...
 *
 * Writes DIR/s1/x/<GSE>.json, DIR/s1/x/<GSE>/<32hex>.pb1 and DIR/s1/ref/<32hex>.genes, ready to copy to the public bucket as they lie;
 * the index goes last. Sample objects come from --objects (a directory holding the bucket's keys) or by ranged request from the data host,
 * at most --rate requests a minute, each tried once. --cache keeps what was downloaded. A study whose index already names the same inputs
 * is skipped. Bundle with: npx esbuild scripts/explore/build.ts --bundle --platform=node --format=esm --outfile=build.mjs
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { createHash } from "node:crypto";
import { Member, type Chunk } from "../../workers/data/src/pz2";
import { openCells } from "../../functions/_shared/s1-cells";
import { geneRowMap, type GeneRowMap } from "../../functions/_shared/s1-packs";
import { INDEX_SCHEMA, packBlock, packSlab, writePb1, type CellNode, type ExploreIndex, type PbHeader } from "../../src/lib/explore/pb1";

const DATA = "https://data.singlet.bio";
const MIN_CELLS = 10;

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args.splice(i, 2)[1] : null;
};
const OUT = opt("out") ?? "out";
const LABELS = JSON.parse(fs.readFileSync(opt("labels") ?? "cl-labels.json", "utf8")) as Record<string, string>;
/** A page never shows a bare code: a type missing from the list stops the build. */
const labelOf = (id: string) => {
  if (!LABELS[id]) throw new Error(`${id} has no name in the label list`);
  return LABELS[id];
};
const RELEASE = opt("release");
const OBJECTS = opt("objects");
const CACHE = opt("cache");
const RATE = Number(opt("rate") ?? 8);
const force = args.includes("--force");
const studies = args.filter((a) => /^GSE\d+$/.test(a));

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 32);
const zstd = (b: Uint8Array) => new Uint8Array(zlib.zstdCompressSync(b, { params: { [zlib.constants.ZSTD_c_compressionLevel]: b.length > 2e7 ? 12 : 19 } }));

let last = 0;
let requests = 0;
let fetched = 0;
async function read(key: string, off?: number, len?: number): Promise<Uint8Array> {
  if (OBJECTS) {
    const p = path.join(OBJECTS, key);
    if (fs.existsSync(p)) {
      if (off === undefined) return new Uint8Array(fs.readFileSync(p));
      const fd = fs.openSync(p, "r");
      const b = Buffer.alloc(len!);
      fs.readSync(fd, b, 0, len!, off);
      fs.closeSync(fd);
      return new Uint8Array(b.buffer, b.byteOffset, b.length);
    }
  }
  const mutable = /\/m\/|index\.json$/.test(key);
  const cached = CACHE && !mutable ? path.join(CACHE, createHash("sha1").update(`${key}|${off ?? ""}|${len ?? ""}`).digest("hex").slice(0, 20) + ".bin") : null;
  if (cached && fs.existsSync(cached)) return new Uint8Array(fs.readFileSync(cached));
  const wait = last + 60000 / RATE - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const token = process.env.SINGLET_API_KEY;
  const r = await fetch(`${DATA}/${key}`, { headers: { ...(off !== undefined ? { Range: `bytes=${off}-${off + len! - 1}` } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!r.ok) throw new Error(`${key}: HTTP ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  requests++;
  fetched += b.length;
  if (cached) fs.writeFileSync(cached, b);
  return b;
}

/** Walks a matrix column by column, adding each cell's counts to its genes. */
class Cursor {
  private chunk: Chunk | null = null;
  private no = -1;
  private rowGene: Int32Array;
  constructor(private mem: Member, private bytes: Uint8Array, map: GeneRowMap) {
    const { m } = mem.h;
    if (map.rowGene.length !== m) throw new Error(`the matrix has ${m} rows, its feature pack ${map.rowGene.length}`);
    const perm = mem.rowPerm;
    this.rowGene = perm ? Int32Array.from({ length: m }, (_, s) => map.rowGene[perm[s]]) : map.rowGene;
  }
  add(col: number, acc: Float64Array, touched: number[]) {
    const c = this.mem.chunkOf(col);
    if (c !== this.no) {
      const [off, len] = this.mem.chunkRange(c);
      this.chunk = this.mem.decodeChunk(c, this.bytes.subarray(off, off + len), false);
      this.no = c;
    }
    const ch = this.chunk!;
    const j = col - ch.first;
    for (let t = ch.colptr[j]; t < ch.colptr[j + 1]; t++) {
      const g = this.rowGene[ch.idx[t]];
      if (g < 0) continue;
      if (acc[g] === 0) touched.push(g);
      acc[g] += ch.val[t];
    }
  }
}

interface Group {
  s: number;
  n: number;
  cells: number;
  counts: number;
  gene: Uint32Array;
  sum: Float64Array;
  expr: Uint32Array;
}

function put(key: string, b: Uint8Array | string) {
  const p = path.join(OUT, key);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p + ".part", b);
  fs.renameSync(p + ".part", p);
}

async function build(gse: string) {
  const t0 = Date.now();
  const manifestBytes = await read(`s1/m/${gse}.json`);
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as { packs: { exon: string; intron: string }; samples: { gsm: string; key: string; members: Record<string, { off: number; len: number }> }[] };
  const samples = [...manifest.samples].filter((s) => s.members && !Array.isArray(s.members) && s.members["exon_counts.1pz"] && s.members.cells).sort((a, b) => a.gsm.localeCompare(b.gsm));
  if (!samples.length) throw new Error("no sample with counts and a cells table");
  const inputs = sha(new TextEncoder().encode(JSON.stringify([RELEASE, samples.map((s) => s.key)])));
  const indexPath = path.join(OUT, `s1/x/${gse}.json`);
  if (!force && fs.existsSync(indexPath) && JSON.parse(fs.readFileSync(indexPath, "utf8")).inputs === inputs) return console.log(`${gse}: up to date`);

  const pack = (id: string) => read(`s1/ref/${id}.pack`);
  const exon = await geneRowMap(pack, manifest.packs.exon);
  const intron = manifest.packs.intron ? await geneRowMap(pack, manifest.packs.intron) : null;
  const G = exon.gene_ids.length;

  const nodes: CellNode[] = [];
  const nodeAt = new Map<string, number>();
  const node = (p: string[]): number => {
    const id = p[p.length - 1] ?? "";
    const k = nodeAt.get(id);
    if (k !== undefined) return k;
    const up = p.length > 1 ? nodes[node(p.slice(0, -1))].path : [];
    const i = nodes.length;
    nodeAt.set(id, i);
    nodes.push({ id, label: id ? labelOf(id) : "no call", path: [...up, i] });
    return i;
  };

  const groups: Group[] = [];
  const names: string[] = [];
  for (const [si, s] of samples.entries()) {
    names.push(s.gsm);
    const { cells: cm, "exon_counts.1pz": ex, "intron_counts.1pz": ir } = s.members;
    const cb = await read(s.key, cm.off, cm.len);
    const table = await openCells(async (o, l) => cb.subarray(o, o + l), cm.len, { wholeMax: 1 << 30 });
    const called = await table.bool("called");
    const cl = table.has("cell_type_cl") ? await table.strings("cell_type_cl") : null;
    const paths = table.has("cell_type_path") ? await table.strings("cell_type_path") : null;
    const exB = await read(s.key, ex.off, ex.len);
    const inB = ir && intron ? await read(s.key, ir.off, ir.len) : null;
    const cx = new Cursor(new Member(exB), exB, exon);
    const ci = inB ? new Cursor(new Member(inB), inB, intron!) : null;

    const of = new Map<number, number>();
    const mine: { n: number; cells: number; counts: number; sum: Float64Array; expr: Uint32Array }[] = [];
    const acc = new Float64Array(G);
    const touched: number[] = [];
    for (let c = 0; c < called.length; c++) {
      if (!called[c]) continue;
      const p = cl?.[c] ? (paths?.[c] ? paths[c].split(">") : [cl[c]]) : [];
      const n = node(p);
      let g = of.get(n);
      if (g === undefined) {
        of.set(n, (g = mine.length));
        mine.push({ n, cells: 0, counts: 0, sum: new Float64Array(G), expr: new Uint32Array(G) });
      }
      const m = mine[g];
      cx.add(c, acc, touched);
      ci?.add(c, acc, touched);
      m.cells++;
      for (const x of touched) {
        m.sum[x] += acc[x];
        m.expr[x]++;
        m.counts += acc[x];
        acc[x] = 0;
      }
      touched.length = 0;
    }
    for (const m of mine) {
      const gene = Uint32Array.from(m.expr.keys()).filter((x) => m.expr[x] > 0);
      groups.push({ s: si, n: m.n, cells: m.cells, counts: m.counts, gene, sum: Float64Array.from(gene, (x) => m.sum[x]), expr: Uint32Array.from(gene, (x) => m.expr[x]) });
    }
  }

  // gene-major: every gene's groups, ascending
  const start = new Float64Array(G + 1);
  for (const g of groups) for (const x of g.gene) start[x + 1]++;
  for (let g = 0; g < G; g++) start[g + 1] += start[g];
  const pairs = start[G];
  const at = start.slice(0, G);
  const [oGroup, oSum, oExpr] = [new Uint32Array(pairs), new Float64Array(pairs), new Uint32Array(pairs)];
  groups.forEach((g, k) => g.gene.forEach((x, i) => {
    const q = at[x]++;
    oGroup[q] = k;
    oSum[q] = g.sum[i];
    oExpr[q] = g.expr[i];
  }));
  let blockGenes = 64;
  while (blockGenes > 4 && (blockGenes * pairs) / G > 40000) blockGenes /= 2;
  const blocks: Uint8Array[] = [];
  for (let g0 = 0; g0 < G; g0 += blockGenes) {
    const g1 = Math.min(G, g0 + blockGenes);
    blocks.push(start[g1] === start[g0] ? new Uint8Array(0) : packBlock(Array.from({ length: g1 - g0 }, (_, i) => {
      const [a, b] = [start[g0 + i], start[g0 + i + 1]];
      return { group: oGroup.subarray(a, b), sum: oSum.subarray(a, b), expr: oExpr.subarray(a, b) };
    })));
  }

  // cell-type-major: lineages (second step of the path) and the types under them, where two samples hold enough cells
  const slabs: { n: number; raw: Uint8Array }[] = [];
  nodes.forEach((nd, n) => {
    if (nd.path.length !== 2 && nd.path.length !== 3) return;
    const by = new Map<number, Group[]>();
    for (const g of groups) if (nodes[g.n].path.includes(n)) by.set(g.s, [...(by.get(g.s) ?? []), g]);
    if ([...by.values()].filter((gs) => gs.reduce((a, g) => a + g.cells, 0) >= MIN_CELLS).length < 2) return;
    const sum = new Float64Array(G);
    slabs.push({
      n,
      raw: packSlab([...by].sort((a, b) => a[0] - b[0]).map(([s, gs]) => {
        sum.fill(0);
        for (const g of gs) g.gene.forEach((x, i) => (sum[x] += g.sum[i]));
        const gene = Uint32Array.from(sum.keys()).filter((x) => sum[x] > 0);
        return { s, gene, sum: Float64Array.from(gene, (x) => sum[x]) };
      })),
    });
  });

  const header: PbHeader = {
    schema: "singlet-pb/1",
    study: gse,
    genes: G,
    samples: names,
    nodes,
    groups: { s: groups.map((g) => g.s), n: groups.map((g) => g.n), cells: groups.map((g) => g.cells), counts: groups.map((g) => g.counts) },
    slabs: [],
  };
  const { file, headerBytes } = writePb1(header, blockGenes, blocks, slabs, zstd);
  const genes = zstd(new TextEncoder().encode(JSON.stringify({ ids: exon.gene_ids, symbols: exon.symbols })));
  const index: ExploreIndex & { inputs: string } = {
    schema: INDEX_SCHEMA,
    study: gse,
    built: new Date().toISOString().slice(0, 10),
    labels: RELEASE,
    inputs,
    pb: { key: `s1/x/${gse}/${sha(file)}.pb1`, bytes: file.length, header_bytes: headerBytes },
    genes: { key: `s1/ref/${sha(genes)}.genes`, bytes: genes.length, n: G },
  };
  put(index.genes.key, genes);
  put(index.pb.key, file);
  put(`s1/x/${gse}.json`, JSON.stringify(index));
  console.log(JSON.stringify({ gse, samples: samples.length, cells: groups.reduce((a, g) => a + g.cells, 0), groups: groups.length, pairs, block_genes: blockGenes, slabs: slabs.length, header: headerBytes, bytes: file.length, seconds: Math.round((Date.now() - t0) / 1000), requests, fetched }));
}

let failed = 0;
for (const gse of studies)
  await build(gse).catch((e) => {
    failed++;
    console.log(JSON.stringify({ gse, error: String(e?.message ?? e) }));
  });
process.exit(failed ? 1 : 0);
