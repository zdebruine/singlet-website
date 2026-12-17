// The search page's download (owner review 2026-12-14, cap changed 2026-12-15): from at most 50 studies for every visitor, no cap on
// cells, drawn as a uniform random sample; chemistry read as 5' and 3'; a different example each visit.
import { describe, expect, it } from "vitest";
import { binSamples, BIN_SAMPLES, BIN_SIZE, BIN_STUDIES, DAILY_CELLS, BALANCED_BIN, BALANCED_MAX, DOWNLOAD_STUDIES, drawBalanced, drawUniform, FILE_CELLS, pickStudies, reachOf, rng, type UniSample } from "../lib/uniform";
import { amountSteps, balancedParts } from "../lib/download";
import { BALANCED_STUDIES, planBalanced, planSpread, refused, takeCells } from "../../functions/_shared/cells/spread";
import { DOWNLOAD_STUDIES as SERVER_STUDIES, parseStudies, parseTotal } from "../../functions/_shared/cells/uniform";
import { parseExportRequest } from "../../functions/_shared/cells/export";
import { DEFAULT_LIMITS } from "../../workers/data/src/limits";
import { QueryError } from "../../functions/_shared/cells/query";
import { chemistryLabel } from "../../functions/_shared/chemistry";
import { protocolLabel } from "../lib/catalog-display";
import { EXAMPLES, offeredExamples, pickExample } from "../lib/examples";

/** A made-up selection: studies of very different sizes, one species, one big sample. */
function selection(nStudies = 40): UniSample[] {
  const r = rng(7);
  const xs: UniSample[] = [];
  let gsm = 0;
  for (let study = 0; study < nStudies; study++) {
    const samples = 1 + Math.floor(r() * 6);
    for (let k = 0; k < samples; k++) {
      const size = 500 + Math.floor(r() * (study % 7 === 0 ? 40_000 : 6_000));
      xs.push({ gsm: `GSM${++gsm}`, study, organism: 0, cells: Math.max(1, Math.floor(size * (0.2 + 0.8 * r()))), size });
    }
  }
  return xs;
}

describe("the download cap", () => {
  it("is 50 studies, the same for every visitor, with no cap on cells", () => {
    expect(DOWNLOAD_STUDIES).toBe(50);
    expect(SERVER_STUDIES).toBe(DOWNLOAD_STUDIES);
    for (const cells of [1, 999, 5_000, 99_999, 100_000, 100_001, 2_500_000, 130_000_000]) {
      const steps = amountSteps(cells);
      expect(steps[steps.length - 1], String(cells)).toBe(cells);
      expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    }
  });

  it("the server takes any number of cells and refuses a chain that says more than 50 studies", () => {
    expect(parseTotal(100_000)).toBe(100_000);
    expect(parseTotal(5_000_000)).toBe(5_000_000);
    expect(parseTotal(undefined)).toBeNull();
    expect(() => parseTotal(0)).toThrow(QueryError);
    expect(parseStudies(50)).toBe(50);
    expect(parseStudies(undefined)).toBeNull();
    expect(() => parseStudies(51)).toThrow(/at most 50 studies/);
    // the request parser takes no identity: the same rule holds for every caller of the site's chain
    const url = new URL("https://singlet.bio/api/cells/export");
    const ask = (body: Record<string, unknown>) => parseExportRequest(url, { cell_type: "T cell", ...body });
    expect(ask({ sampling: "uniform", total_cells: 250_000, max_cells: 10_000, download_studies: 12 })).toMatchObject({ total: 250_000, studies: 12 });
    expect(() => ask({ sampling: "uniform", total_cells: 250_000, max_cells: 10_000, download_studies: 80 })).toThrow(QueryError);
    expect(() => ask({ sampling: "uniform", total_cells: 5_000, max_cells: 6_000 })).toThrow(QueryError);
  });

  it("a uniform draw never holds more than asked, and a selection of 50 studies or fewer can be had whole", () => {
    const xs = selection();
    const all = xs.reduce((k, s) => k + s.cells, 0);
    for (const target of [1, 1_000, 10_000, 55_555, 100_000, 400_000, all]) {
      const d = drawUniform(xs, target, 3);
      expect(d.total, String(target)).toBe(Math.min(target, all));
      for (const b of d.bins) expect(b.take).toBeLessThanOrEqual(b.cells);
    }
  });

  it("a selection of more than 50 studies draws from 50 of them, the same 50 for the same seed", () => {
    const xs = selection(180);
    const picked = pickStudies(xs, 11);
    expect(picked.size).toBe(50);
    expect(pickStudies(xs, 11)).toEqual(picked);
    expect(pickStudies(xs, 12)).not.toEqual(picked);
    const r = reachOf(xs, 11);
    expect(r).toMatchObject({ studies: 50, of: 180 });
    expect(r.cells).toBe(xs.filter((s) => picked.has(s.study)).reduce((k, s) => k + s.cells, 0));
    for (const target of [2_000, 50_000, r.cells, r.cells * 3]) {
      const d = drawUniform(xs, target, 11);
      expect(d.studies).toBeLessThanOrEqual(50);
      expect(d.total).toBe(Math.min(target, r.cells));
      for (const b of d.bins) for (const s of b.samples) expect(picked.has(s.study)).toBe(true);
    }
  });

  it("the page quotes the data Worker's daily allowance", () => {
    expect(DAILY_CELLS).toEqual({ anon: DEFAULT_LIMITS.anon.cellsPerDay, signedIn: DEFAULT_LIMITS.key.cellsPerDay });
  });

  it("each study is picked with the same chance", () => {
    const xs = selection(120);
    const hits = new Map<number, number>();
    const runs = 3_000;
    for (let seed = 1; seed <= runs; seed++) for (const st of pickStudies(xs, seed)) hits.set(st, (hits.get(st) ?? 0) + 1);
    const p = 50 / 120;
    for (let st = 0; st < 120; st++) expect(Math.abs((hits.get(st) ?? 0) / runs - p), String(st)).toBeLessThan(0.04);
  });
});

describe("the balanced draw", () => {
  it("gives every study the same number of cells, at most BALANCED_MAX studies and a file's worth per file", () => {
    const xs = selection();
    const d = drawBalanced(xs, 6_000, 5);
    expect(BALANCED_BIN).toBe(BALANCED_STUDIES);
    expect(d.studies).toBe(BALANCED_MAX);
    expect(d.total).toBe(6_000);
    expect(d.files).toHaveLength(BALANCED_MAX / BALANCED_BIN);
    expect(d.files.every((f) => f.take <= FILE_CELLS && new Set(f.samples.map((s) => s.study)).size <= BALANCED_BIN)).toBe(true);
    expect(drawBalanced(xs, 6_000, 5)).toEqual(d);
    expect(balancedParts(xs, 6_000, null, false).every((p) => p.even && !p.draw)).toBe(true);
  });

  it("is planned as equal shares by the server in two index requests, small studies made up by the others", () => {
    const s = (gse: string, cells: number) => ({ si: 0, gsm: `${gse}1`, gse, cells, budget: cells });
    const [g] = planSpread([[s("GSE1", 50_000), s("GSE2", 4_000), s("GSE3", 100)]], 2_100, { maxStudies: BALANCED_STUDIES, balanced: true });
    expect(Object.fromEntries(g.studies.map((x) => [x.gse, x.quota]))).toEqual({ GSE1: 1_000, GSE2: 1_000, GSE3: 100 });
    const reqs = planBalanced(g.samples);
    expect(reqs.map((r) => [r.samples.map((x) => x.gse), r.n])).toEqual([
      [["GSE2", "GSE3"], 4_100],
      [["GSE1"], 1_300],
    ]);
    // more comes back than is kept: every study is cut to its own share
    const got = new Map(g.samples.map((x) => [x.gsm, Array.from({ length: Math.min(x.cells, 1_500) }, (_, i) => i)]));
    expect([...takeCells(g.samples, got)].map(([, c]) => c.length).sort((a, b) => a - b)).toEqual([100, 1_000, 1_000]);
    const ask = (b: Record<string, unknown>) => parseExportRequest(new URL("https://x/api/cells/export"), { max_cells: 100, ...b });
    expect(ask({ sampling: "balanced" }).sampling).toBe("balanced");
    expect(() => ask({ sampling: "fair" })).toThrow(QueryError);
  });

  it("says in plain words that the day's allowance is spent", () => {
    const e = refused(429, { error: "quota_exceeded", message: "Daily allowance used (2980 cells, 51550170 bytes, 274198172 rows scanned, $0.0058 worst case)" });
    expect(e.detail.status).toBe(429);
    expect(e.message).not.toMatch(/rows|bytes|\$/);
    expect(refused(503, { message: "busy" }).message).toMatch(/busy/);
  });

  it("offers the amount a question named as a step", () => {
    expect(amountSteps(100_000, 3_000)).toContain(3_000);
    expect(amountSteps(2_500, 3_000)).toEqual([1000, 2000, 2500]);
  });
});

describe("the uniform draw", () => {
  it("puts samples in bins a file can read", () => {
    const bins = binSamples(selection());
    for (const b of bins) {
      expect(new Set(b.samples.map((s) => s.study)).size).toBeLessThanOrEqual(BIN_STUDIES);
      expect(b.samples.length).toBeLessThanOrEqual(BIN_SAMPLES);
      if (b.samples.length > 1) expect(b.samples.reduce((k, s) => k + s.size, 0)).toBeLessThanOrEqual(BIN_SIZE);
      expect(new Set(b.samples.map((s) => s.organism)).size).toBe(1);
    }
  });

  it.each([2_000, 20_000, 70_000])("gives every cell the same chance, %i cells (seeded: each bin's mean take over many draws is f x its cells)", (target) => {
    const xs = selection();
    const bins = binSamples(xs);
    const key = (b: { samples: UniSample[] }) => b.samples.map((s) => s.gsm).join(",");
    const at = new Map(bins.map((b, i) => [key(b), i]));
    const sum = bins.map(() => 0);
    const sq = bins.map(() => 0);
    const runs = 12_000;
    let f = 0;
    for (let seed = 1; seed <= runs; seed++) {
      const d = drawUniform(xs, target, seed);
      f = d.f;
      for (const b of d.bins) {
        const i = at.get(key(b))!;
        sum[i] += b.take;
        sq[i] += b.take * b.take;
      }
    }
    expect(f).toBeGreaterThan(0);
    expect(f).toBeLessThan(1);
    // each bin's mean take against f x its cells, in standard errors: an unbiased draw keeps every |z| small and their mean near 0.8
    const z = bins.map((b, i) => {
      const mean = sum[i] / runs;
      const se = Math.sqrt(Math.max(1e-9, sq[i] / runs - mean * mean) / runs);
      return (mean - f * b.cells) / se;
    });
    expect(Math.max(...z.map(Math.abs))).toBeLessThan(4.5);
    expect(z.reduce((k, x) => k + Math.abs(x), 0) / z.length).toBeLessThan(1.3);
    // and the relative error is small where the draw is not too sparse to measure
    const rel = bins.map((b, i) => Math.abs(sum[i] / runs / (f * b.cells) - 1));
    expect(rel.reduce((k, x) => k + x, 0) / rel.length).toBeLessThan(0.05);
  }, 30_000); // 12,000 seeded draws: about 5 s on a laptop, over the default 5 s

  it("the same selection gives the same draw", () => {
    const xs = selection();
    expect(drawUniform(xs, 30_000, 42)).toEqual(drawUniform(xs, 30_000, 42));
  });

  it("spreads a large download over several files of at most 10,000 cells", () => {
    const d = drawUniform(selection(), 100_000, 9);
    expect(d.bins.length).toBeGreaterThan(1);
    for (const b of d.bins) expect(b.take).toBeGreaterThan(0);
    expect(FILE_CELLS).toBe(10_000);
  });
});

describe("chemistry reads 5' and 3'", () => {
  it("names every code of the atlas's vocabulary without 5p or 3p", () => {
    const cases: [string, string][] = [
      ["10xv3", "10x 3' v3"],
      ["10xv2", "10x 3' v2"],
      ["10xv4", "10x 3' v4"],
      ["10xv2-5p", "10x 5' v2"],
      ["10xv3-5p", "10x 5' v3"],
      ["10xv4-5p", "10x 5' v4"],
      ["10x-3p-v2", "10x 3' v2"],
      ["10x-5p", "10x 5'"],
      ["10xv3_5prime", "10x 5'"],
      ["10x-arc-gex", "10x Multiome (gene expression)"],
      ["smartseq2", "Smart-seq2"],
    ];
    for (const [code, label] of cases) {
      expect(chemistryLabel(code), code).toBe(label);
      expect(protocolLabel(code), code).toBe(label);
      expect(label).not.toMatch(/\b[35]p\b/);
    }
    expect(protocolLabel(null)).toBe("—");
  });
});

describe("the example under the search box", () => {
  it("offers at least 12 varied examples", () => {
    expect(EXAMPLES.length).toBeGreaterThanOrEqual(12);
    expect(new Set(EXAMPLES.map((e) => e.q)).size).toBe(EXAMPLES.length);
    expect(new Set(EXAMPLES.map((e) => e.q.split(" ")[0])).size).toBeGreaterThanOrEqual(10);
  });

  it("never shows the same example twice in a row, and varies", () => {
    const list = offeredExamples(undefined);
    let last: string | null = null;
    const seen = new Set<string>();
    const r = rng(11);
    for (let i = 0; i < 200; i++) {
      const e = pickExample(list, last, r());
      expect(e.q).not.toBe(last);
      seen.add(e.q);
      last = e.q;
    }
    expect(seen.size).toBeGreaterThanOrEqual(Math.min(list.length, 12));
  });

  it("offers only the examples the atlas answered at build time", () => {
    const checked = EXAMPLES.slice(0, 3).map((e) => e.q);
    expect(offeredExamples(checked).map((e) => e.q)).toEqual(checked);
    expect(offeredExamples([])).toBe(EXAMPLES);
  });
});
