// The home page's two figures after the wheel (src/components/home/StudyFlow.tsx, SampleMap.tsx) and the snapshot they draw
// (src/lib/home-snapshot.ts). Every mark is a way to the search page, so each one's address is read back by the search page's own
// code (src/lib/choice-link.ts) and counted by its own cube: the search finds what the figure said, and never nothing.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import SNAP from "@/generated/home-snapshot.json";
import { choicesFrom } from "@/lib/choice-link";
import { Cube, type CubeWire } from "@/lib/cube";
import { donorHref, FLOW_OTHER, flowHref, flowLabel, makeHomeSnapshot, type FlowNode, type HomeSnapshot, type StudyFlow } from "@/lib/home-snapshot";
import type { AtlasWire } from "@/lib/atlas-decode";
import { flowColumns, parts, stack } from "@/components/home/StudyFlow";
import { sampleCount, sampleMap, squarify } from "@/components/home/SampleMap";

const atlas = atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz")).atlas as unknown as AtlasWire;
const cube = new Cube(atlas as unknown as CubeWire);
const built = makeHomeSnapshot(atlas);
const live = SNAP as unknown as HomeSnapshot;
/** Each address is counted by the whole cube, which takes a while when the whole suite runs at once. */
const SLOW = 60000;
/** What the search page counts at an address. */
const ask = (href: string) => {
  expect(href).toMatch(/^\/search\?f=1&/);
  return cube.tally(choicesFrom(cube, new URLSearchParams(href.split("?")[1])));
};

/** Every path of a flow, from each first band down to each leaf. */
function paths(flow: StudyFlow): number[][] {
  const out: number[][] = [];
  const walk = (kids: FlowNode[], at: number[]) =>
    kids.forEach((k, i) => {
      out.push([...at, i]);
      if (k[3]) walk(k[3], [...at, i]);
    });
  walk(flow.kids, []);
  return out;
}
const nodeAt = (flow: StudyFlow, path: number[]) => path.reduce<FlowNode[]>((kids, i, d) => (d === path.length - 1 ? [kids[i]] : (kids[i][3] ?? [])), flow.kids)[0];
/** A flow as it should be, whatever atlas it was counted from. */
function soundFlow(flow: StudyFlow) {
  expect(flow.levels.map((l) => l.field)).toEqual(["sample_source", "tissue_general", "sex", "ancestry", "disease"]);
  for (const l of flow.levels) expect(l.options[0].label).toMatch(/not (stated|called)$/);
  const all = paths(flow);
  expect(all.length).toBeGreaterThan(flow.kids.length);
  const pattern = /^\/search\?f=1(&(not\.)?(sample_source|tissue_general|sex|ancestry|disease)=[^&]+){1,5}$/;
  for (const p of all) {
    const [o, studies, cells, kids] = nodeAt(flow, p);
    // never an empty band, and never a search for nothing
    expect(studies).toBeGreaterThan(0);
    expect(cells).toBeGreaterThan(0);
    expect(o === FLOW_OTHER || o < flow.levels[p.length - 1].options.length).toBe(true);
    expect(flowLabel(flow, p.length - 1, [o, studies, cells])).toBeTruthy();
    const href = flowHref(flow, p);
    expect(href).toMatch(pattern);
    expect([...new URLSearchParams(href.split("?")[1]).keys()]).toHaveLength(p.length + 1);
    if (kids) {
      // a split never loses a study, and a band never holds more than the one it splits
      expect(kids.length).toBeGreaterThan(0);
      expect(kids.reduce((n, k) => n + k[1], 0)).toBeGreaterThanOrEqual(studies);
      for (const k of kids) expect(k[1]).toBeLessThanOrEqual(studies);
      expect(Math.abs(kids.reduce((n, k) => n + k[2], 0) - cells)).toBeLessThanOrEqual(kids.length);
      // the values with a name come first, then the small ones together, then "not stated"
      const order = kids.map((k) => (k[0] === 0 ? 2 : k[0] === FLOW_OTHER ? 1 : 0));
      expect(order).toEqual([...order].sort());
      expect(new Set(kids.map((k) => k[0])).size).toBe(kids.length);
    }
  }
  return all;
}

describe("home snapshot: the studies", () => {
  const f = built.flow;

  it("splits every study with cells by origin, then organ, sex, ancestry and disease", () => {
    const whole = cube.tally(choicesFrom(cube, new URLSearchParams("f=1")));
    expect(f.studies).toBe(whole.studies);
    expect(f.cells).toBe(Math.round(whole.cells));
    expect(f.kids.reduce((n, k) => n + k[1], 0)).toBeGreaterThanOrEqual(f.studies);
    soundFlow(f);
  });

  it(
    "hands each path to a search that finds exactly the studies and cells the band says",
    () => {
      const all = paths(f);
      // every band of the first two levels, every band of small values together, and one path in nine of the rest
      const some = all.filter((p, i) => p.length <= 2 || nodeAt(f, p)[0] === FLOW_OTHER || i % 9 === 0).slice(0, 260);
      expect(some.length).toBeGreaterThan(20);
      expect(some.some((p) => nodeAt(f, p)[0] === FLOW_OTHER)).toBe(true);
      expect(some.some((p) => p.length === f.levels.length)).toBe(true);
      for (const p of some) {
        const node = nodeAt(f, p);
        const t = ask(flowHref(f, p));
        expect([flowHref(f, p), t.studies, Math.round(t.cells)]).toEqual([flowHref(f, p), node[1], node[2]]);
      }
    },
    SLOW,
  );
});

describe("home snapshot: the samples", () => {
  const d = built.donors;

  it("counts every sample with cells in exactly one tile", () => {
    expect(d.tiles.reduce((n, t) => n + t[3], 0)).toBe(d.samples);
    expect(d.samples).toBe(cube.tally(choicesFrom(cube, new URLSearchParams("f=1"))).samples);
    expect(d.ancs[d.ancs.length - 1].tokens).toEqual(["-"]);
    expect(d.organs[0].tokens).toEqual(["-"]);
  });

  it("hands each tile, ancestry and sex to a search that finds the cells it says, and never none", () => {
    for (const [a, s, o, n, cells] of d.tiles) {
      expect(n).toBeGreaterThan(0);
      const t = ask(donorHref(d, { a, s, o }));
      expect(t.cells).toBeGreaterThan(0);
      if (o >= 0) expect(Math.round(t.cells)).toBe(cells);
      else expect(donorHref(d, { a, s, o })).toBe(donorHref(d, { a, s }));
    }
    d.ancs.forEach((_, a) =>
      d.sexes.forEach((__, s) => {
        expect(Math.round(ask(donorHref(d, { a, s })).cells)).toBe(d.cells[a][s]);
      }),
    );
    d.ancs.forEach((_, a) => expect(Math.round(ask(donorHref(d, { a })).cells)).toBe(d.cells[a].reduce((p, q) => p + q, 0)));
    d.sexes.forEach((_, s) => expect(Math.round(ask(donorHref(d, { s })).cells)).toBe(d.cells.reduce((p, row) => p + row[s], 0)));
  }, SLOW);
});

describe("the committed snapshot", () => {
  it("is the current shape, with something to search behind every mark", () => {
    const all = soundFlow(live.flow);
    expect(live.flow.kids.length).toBeGreaterThanOrEqual(3);
    expect(all.some((p) => p.length === live.flow.levels.length)).toBe(true);
    // lean: a few thousand bands at most
    expect(all.length).toBeLessThan(4000);
    const d = live.donors;
    expect(d.tiles.reduce((n, t) => n + t[3], 0)).toBe(d.samples);
    for (const [a, s, o, n, cells] of d.tiles) {
      expect(n).toBeGreaterThan(0);
      if (o >= 0) expect(cells).toBeGreaterThan(0);
      expect(d.cells[a][s]).toBeGreaterThan(0);
      expect(donorHref(d, { a, s, o })).toMatch(/^\/search\?f=1&ancestry=[\w-]+&sex=[\w*]+(&tissue_general=[\w-]+)?$/);
    }
  });

  it("adds a choice up from its tiles", () => {
    const d = live.donors;
    expect(sampleCount({}).samples).toBe(d.samples);
    expect(d.ancs.reduce((n, _, a) => n + sampleCount({ a }).samples, 0)).toBe(d.samples);
    expect(d.sexes.reduce((n, _, s) => n + sampleCount({ s }).samples, 0)).toBe(d.samples);
    const [a, s, o, n, cells] = d.tiles.find((t) => t[2] > 0)!;
    expect(sampleCount({ a, s, o })).toEqual({ samples: n, cells });
  });
});

describe("the flow's layout", () => {
  it("fills the extent in proportion, with no band shorter than the floor", () => {
    const spans = stack([500, 300, 150, 40, 9, 1], 400, 5, 14);
    expect(spans[0][0]).toBe(0);
    expect(spans[5][1]).toBeCloseTo(400, 6);
    spans.forEach(([a, b], i) => {
      expect(b - a).toBeGreaterThanOrEqual(14 - 1e-9);
      if (i) expect(a - spans[i - 1][1]).toBeCloseTo(5, 6);
    });
    // the bands above the floor keep their proportions
    expect((spans[0][1] - spans[0][0]) / (spans[1][1] - spans[1][0])).toBeCloseTo(500 / 300, 6);
    expect(spans[4][1] - spans[4][0]).toBeCloseTo(14, 6);
    // too many for the floor: they share what there is
    expect(stack([1, 1, 1, 1], 30, 2, 14).map(([a, b]) => +(b - a).toFixed(6))).toEqual([6, 6, 6, 6]);
    expect(stack([], 100, 5, 14)).toEqual([]);
  });

  it("cuts a band into touching parts in proportion", () => {
    expect(parts([10, 110], [1, 3, 6])).toEqual([
      [10, 20],
      [20, 50],
      [50, 110],
    ]);
  });

  it("draws the first split, and one more column for each band on the path that splits", () => {
    const f = live.flow;
    expect(flowColumns(f, [], 400, 5, 14).map((c) => c.kids)).toEqual([f.kids]);
    const deep: number[] = [];
    for (let kids: FlowNode[] | undefined = f.kids; kids; kids = kids[deep[deep.length - 1]][3]) deep.push(Math.max(0, kids.findIndex((k) => k[3])));
    const cols = flowColumns(f, deep, 400, 5, 14);
    expect(cols.length).toBeGreaterThan(2);
    cols.forEach((c, d) => {
      expect(c.d).toBe(d);
      expect(c.spans).toHaveLength(c.kids.length);
      expect(c.spans[c.spans.length - 1][1]).toBeCloseTo(400, 6);
      // each band's ribbon leaves the band it splits: the whole figure first, then the band on the path
      const out = d === 0 ? [0, 400] : cols[d - 1].spans[deep[d - 1]];
      expect(c.from[0][0]).toBeCloseTo(out[0], 6);
      expect(c.from[c.from.length - 1][1]).toBeCloseTo(out[1], 6);
    });
  });
});

describe("the tiles' layout", () => {
  it("gives each value a rectangle of its share of the frame, none outside it and none over another", () => {
    const values = [50, 21, 12, 8, 5, 3, 1];
    const box = { x: 10, y: 20, w: 640, h: 360 };
    const out = squarify(values, box);
    const total = values.reduce((p, q) => p + q, 0);
    out.forEach((r, i) => {
      expect(r.w * r.h).toBeCloseTo((box.w * box.h * values[i]) / total, 3);
      expect(r.x).toBeGreaterThanOrEqual(box.x - 1e-6);
      expect(r.y).toBeGreaterThanOrEqual(box.y - 1e-6);
      expect(r.x + r.w).toBeLessThanOrEqual(box.x + box.w + 1e-6);
      expect(r.y + r.h).toBeLessThanOrEqual(box.y + box.h + 1e-6);
      for (const q of out.slice(i + 1)) expect(Math.max(0, Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x)) * Math.max(0, Math.min(r.y + r.h, q.y + q.h) - Math.max(r.y, q.y))).toBeLessThan(1e-6);
    });
    expect(squarify([], box)).toEqual([]);
    expect(squarify([0, 0], box).every((r) => r.w === 0 && r.h === 0)).toBe(true);
  });

  it("lays every tile inside its ancestry's block, on a wide screen and a narrow one", () => {
    for (const [w, h] of [
      [1300, 520],
      [350, 560],
    ]) {
      const blocks = sampleMap(live.donors, w, h);
      expect(blocks.map((b) => b.a).sort()).toEqual(live.donors.ancs.map((_, a) => a));
      expect(blocks.reduce((n, b) => n + b.tiles.length, 0)).toBe(live.donors.tiles.length);
      for (const b of blocks)
        for (const t of b.tiles) {
          expect(t.x).toBeGreaterThanOrEqual(b.x - 1e-6);
          expect(t.y).toBeGreaterThanOrEqual(b.y + b.head - 1e-6);
          expect(t.x + t.w).toBeLessThanOrEqual(b.x + b.w + 1e-6);
          expect(t.y + t.h).toBeLessThanOrEqual(b.y + b.h + 1e-6);
        }
    }
  });
});
