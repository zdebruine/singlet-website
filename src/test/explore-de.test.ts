import { describe, expect, it } from "vitest";
import { zstdCompressSync } from "node:zlib";
import fx from "./fixtures/explore-de.json";
import { compositionTest, effectsOnly, pseudobulkDE, tCritical } from "@/lib/explore/de";
import { design, geneValues, Groups, planTest, strongest, testInput, unitsOf, effectsOf, type Unit } from "@/lib/explore/model";
import { geneList, openStudy, packBlock, packSlab, Pb1, unpackBlock, unpackSlab, writePb1, type PbHeader } from "@/lib/explore/pb1";

const S = fx.test.length;
const counts = Float64Array.from(fx.counts.flat());
const units = (paired: boolean): Unit[] => fx.test.map((t, i) => ({ id: `u${i}`, gsms: [`GSM${i}`], side: t ? 1 : 0, pair: paired ? `d${i % 6}` : null }));

describe("differential expression against R", () => {
  for (const kind of ["unpaired", "paired"] as const)
    it(`matches limma-trend, ${kind}`, () => {
      const { X, p, k } = design(units(kind === "paired"), kind === "paired");
      const r = pseudobulkDE({ counts, G: fx.counts.length, S, X, p, k, minGroup: 6 });
      const ref = fx[kind] as number[][];
      expect([...r.keep]).toEqual(ref.map((x) => x[0]));
      ref.forEach(([, lfc, t, pv], i) => {
        expect(Math.abs(r.lfc[i] - lfc)).toBeLessThan(1e-3);
        expect(Math.abs(r.t[i] - t)).toBeLessThan(0.02);
        expect(Math.abs(Math.log10(r.p[i]) - Math.log10(pv))).toBeLessThan(0.02);
      });
      // the same genes pass, give or take one at the threshold
      const pass = ref.filter((x) => x[4] < 0.05).length;
      expect(Math.abs([...r.q].filter((q) => q < 0.05).length - pass)).toBeLessThanOrEqual(1);
      // an interval leaves out zero exactly when the unadjusted p passes
      r.p.forEach((pv, i) => expect(Math.abs(r.lfc[i]) > r.half[i]).toBe(pv < 0.05));
    });

  it("gives effects without a test", () => {
    const { X, p, k } = design(units(false), false);
    const a = pseudobulkDE({ counts, G: fx.counts.length, S, X, p, k, minGroup: 6 });
    const b = effectsOnly({ counts, G: fx.counts.length, S, minGroup: 6, test: fx.test });
    b.lfc.forEach((v, i) => expect(v).toBeCloseTo(a.lfc[i], 8));
    expect(Number.isNaN(b.q[0])).toBe(true);
  });

  it("has the critical values of t", () => {
    expect(tCritical(10)).toBeCloseTo(2.228139, 5);
    expect(tCritical(Infinity)).toBeCloseTo(1.959964, 4);
  });

  it("finds a shift in composition", () => {
    const K = 4;
    const cells = Float64Array.from([500, 520, 480, 510, 490, 505, 300, 310, 290, 305, 295, 300, 100, 110, 95, 300, 310, 290, 50, 52, 48, 51, 49, 50]);
    const { X, p, k } = design(fx.test.slice(3, 9).map((t, i) => ({ id: `${i}`, gsms: [], side: t ? 1 : 0, pair: null })), false);
    const r = compositionTest(cells, K, 6, X, p, k);
    expect(r.q[2]).toBeLessThan(0.01);
    expect(r.diff[2]).toBeGreaterThan(0.5);
  });
});

// two samples a side and four samples in all; lymphocytes everywhere, B cells under them, an epithelium too small to compare
const header: PbHeader = {
  schema: "singlet-pb/1",
  study: "GSE1",
  genes: 5,
  samples: ["GSM1", "GSM2", "GSM3", "GSM4"],
  nodes: [
    { id: "CL:0000988", label: "hematopoietic cell", path: [0] },
    { id: "CL:0000542", label: "lymphocyte", path: [0, 1] },
    { id: "CL:0000236", label: "B cell", path: [0, 1, 2] },
    { id: "", label: "no call", path: [3] },
  ],
  groups: { s: [0, 0, 1, 2, 3, 3], n: [1, 2, 1, 1, 1, 3], cells: [20, 10, 30, 40, 5, 9], counts: [1000, 500, 3000, 4000, 100, 50] },
  slabs: [],
};

describe("the expression file", () => {
  const zstd = (b: Uint8Array) => new Uint8Array(zstdCompressSync(b));
  const block = [
    { group: [0, 1, 3], sum: [3, 4, 70_000_000_000], expr: [2, 1, 9] },
    { group: [], sum: [], expr: [] },
  ];
  const slab = [{ s: 0, gene: [0, 4], sum: [7, 200] }, { s: 2, gene: [1], sum: [1] }];

  it("packs and unpacks blocks and slabs", () => {
    expect(unpackBlock(packBlock(block), 2).map((g) => [[...g.group], [...g.sum], [...g.expr]])).toEqual(block.map((g) => [g.group, g.sum, g.expr]));
    expect(unpackSlab(packSlab(slab)).map((x) => ({ s: x.s, gene: [...x.gene], sum: [...x.sum] }))).toEqual(slab);
  });

  it("reads one gene and one cell type with one range each", async () => {
    const { file, headerBytes } = writePb1(header, 2, [packBlock(block), new Uint8Array(0), packBlock([{ group: [5], sum: [1], expr: [1] }])], [{ n: 1, raw: packSlab(slab) }], zstd);
    const asked: [number, number][] = [];
    const pb = await Pb1.open(async (o, l) => (asked.push([o, l]), file.slice(o, o + l)), headerBytes);
    expect([...(await pb.gene(0)).sum]).toEqual([3, 4, 70_000_000_000]);
    expect((await pb.gene(1)).group.length).toBe(0);
    expect((await pb.gene(3)).group.length).toBe(0);
    expect([...(await pb.gene(4)).group]).toEqual([5]);
    expect((await pb.slab(1))[0].gene[1]).toBe(4);
    expect(await pb.slab(0)).toEqual([]);
    expect(asked.length).toBe(4);
    expect(asked.every(([o, l]) => l > 0 && o + l <= file.length)).toBe(true);
  });

  it("opens from the data host, and says null when a study has none", async () => {
    const { file, headerBytes } = writePb1(header, 64, [packBlock([...block, ...Array(3).fill({ group: [], sum: [], expr: [] })])], [], zstd);
    const key = `s1/x/GSE1/${"a".repeat(32)}.pb1`;
    const gk = `s1/ref/${"b".repeat(32)}.genes`;
    const at: Record<string, Uint8Array> = {
      [gk]: zstd(new TextEncoder().encode(JSON.stringify({ ids: ["ENSG1", "ENSG2"], symbols: ["LCN2", ""] }))),
      "s1/x/GSE1.json": new TextEncoder().encode(JSON.stringify({ schema: "singlet-explore/1", study: "GSE1", pb: { key, bytes: file.length, header_bytes: headerBytes }, genes: { key: gk } })),
    };
    const f = (async (u: string, init?: RequestInit) => {
      const k = u.replace("https://data.singlet.bio/", "");
      if (k === key) {
        const [a, b] = /bytes=(\d+)-(\d+)/.exec((init!.headers as Record<string, string>).Range)!.slice(1).map(Number);
        return new Response(file.slice(a, b + 1), { status: 206 });
      }
      return at[k] ? new Response(at[k] as BodyInit) : new Response("", { status: 404 });
    }) as typeof fetch;
    const x = (await openStudy("GSE1", f))!;
    expect(x.genes.find(" lcn2")).toBe(0);
    expect(x.genes.name(1)).toBe("ENSG2");
    expect([...(await x.pb.gene(0)).group]).toEqual([0, 1, 3]);
    expect(await openStudy("GSE2", f)).toBeNull();
  });
});

describe("units and cell types", () => {
  const side = (gsms: string[], donors: number | null = null) => ({ name: "x", gsms, nStudy: gsms.length, donors, cells: null });
  const contrast = (t: string[], r: string[], dt: number | null = null, dr: number | null = null) => ({ test: side(t, dt), reference: side(r, dr) }) as never;
  const rows = (d: (string | null)[]) => d.map((x, i) => ({ gsm_id: `GSM${i + 1}`, donor_id: x, characteristics: null })) as never[];

  it("counts samples when no donor is named, and donors when all are", () => {
    expect(unitsOf(contrast(["GSM3", "GSM4"], ["GSM1", "GSM2"]), rows([null, null, null, null])).kind).toBe("sample");
    const u = unitsOf(contrast(["GSM3", "GSM4"], ["GSM1", "GSM2"]), rows(["a", "b", "c", "c"]));
    expect([u.kind, u.units.length, u.blocked]).toEqual(["donor", 3, null]);
  });
  it("pairs donors seen on both sides, and refuses a few shared ones", () => {
    const u = unitsOf(contrast(["GSM4", "GSM5", "GSM6"], ["GSM1", "GSM2", "GSM3"]), rows(["a", "b", "c", "a", "b", "c"]));
    expect([u.paired, u.units.length]).toEqual([true, 6]);
    const v = unitsOf(contrast(["GSM4", "GSM5", "GSM6"], ["GSM1", "GSM2", "GSM3"]), rows(["a", "b", "c", "a", "e", "f"]));
    expect(v.blocked).toMatch(/both sides/);
  });
  it("offers no test when donors are fewer than samples and unnamed", () => {
    expect(unitsOf(contrast(["GSM3", "GSM4"], ["GSM1", "GSM2"], 1, 2), rows([null, null, null, null])).blocked).toMatch(/does not say/);
    expect(unitsOf(contrast(["GSM3", "GSM4"], ["GSM1", "GSM2"], 2, 2), rows([null, null, null, null])).kind).toBe("donor");
  });
  it("rolls finer calls up, leaves small units out and sums a gene", () => {
    const g = new Groups(header);
    expect(g.at(1, header.samples).map((x) => [header.nodes[x.node].label, x.cells])).toEqual([["lymphocyte", 105]]);
    const u = { units: [["GSM1", 0], ["GSM2", 0], ["GSM3", 1], ["GSM4", 1]].map(([id, s]) => ({ id, gsms: [id], side: s, pair: null })) as Unit[], kind: "sample" as const, paired: false, blocked: null };
    const p = planTest(g, 1, u);
    expect([p.status, p.n]).toEqual(["few", [1, 2]]);
    const [a, , , d] = geneValues(g, { group: Int32Array.of(0, 1), sum: Float64Array.of(3, 12), expr: Float64Array.of(2, 4) }, 1, header.samples.map((s) => [s]));
    expect(a).toEqual({ cells: 30, cpm: 10000, share: 0.2 });
    expect(d.cpm).toBeNull();
    const x = testInput(header, [{ s: 0, gene: Int32Array.of(2), sum: Float64Array.of(9) }], { ...p, units: u.units }, false);
    expect(x.counts[2 * 4]).toBe(9);
  });
  it("ranks by evidence", () => {
    const r = { keep: Int32Array.of(5, 6, 7), lfc: Float64Array.of(1, 4, -2), t: Float64Array.of(9, 3, -5), q: Float64Array.of(0.01, 0.2, 0.03), p: Float64Array.of(0, 0, 0), half: Float64Array.of(0, 0, 0), ave: Float64Array.of(0, 0, 0), dfPrior: 1 };
    const e = effectsOf(r, { status: "tested", units: [], n: [3, 3] });
    expect([e.hits, e.up]).toEqual([2, 1]);
    expect(strongest(e, 5)).toEqual({ up: [0, 1], down: [2] });
  });
  it("finds genes by symbol or id in any case", () => {
    const l = geneList(["ENSG01", "ENSG02"], ["A1", "A1"]);
    expect([l.find("a1"), l.find("ensg02"), l.find("zz")]).toEqual([0, 1, -1]);
  });
});
