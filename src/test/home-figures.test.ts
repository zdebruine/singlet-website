// The home page's two figures after the wheel (src/components/home/StudyFlow.tsx, DesignBuilder.tsx) and what they count from
// (src/lib/home-snapshot.ts, home-design.ts). Every mark is a way to the search page. The studies' selections are read back by the search page's
// own code (src/lib/choice-link.ts) and counted by its own cube: the search finds what the figure said, and never nothing.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import FLOW from "@/generated/home-flow.json";
import DESIGN from "@/generated/home-design.json";
import { choicesFrom } from "@/lib/choice-link";
import { Cube, type CubeWire } from "@/lib/cube";
import { contrastsFrom, merge } from "@/lib/contrasts";
import { armGroup, choices, designHref, designTable, groupWords, MAX_ARMS, shared, tally, type Arm, type DesignData, type Group, type Tally } from "@/lib/home-design";
import { makeDesign } from "@/lib/home-design-make";
import { FLOW_OTHER, flowHref, flowTable, flowView, makeStudyFlow, type FlowView, type StudyFlow } from "@/lib/home-snapshot";
import type { AtlasWire } from "@/lib/atlas-decode";
import { flowLayout, parts, stack } from "@/components/home/StudyFlow";
import { armNotes, example } from "@/components/home/DesignBuilder";

const atlas = atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz")).atlas as unknown as AtlasWire;
const cube = new Cube(atlas as unknown as CubeWire);
const built = makeStudyFlow(atlas);
const table = flowTable(built);
const live = FLOW as unknown as StudyFlow;
const liveTable = flowTable(live);
/** Each address is counted by the whole cube, which takes a while when the whole suite runs at once. */
const SLOW = 120000;
/** What the search page counts at an address. */
const ask = (href: string) => {
  expect(href).toMatch(/^\/search\?f=1(&(not\.)?(sample_source|tissue_general|sex|ancestry|disease)=[^&]+)*$/);
  return cube.tally(choicesFrom(cube, new URLSearchParams(href.split("?")[1])));
};
/** A repeatable stream of numbers below one. */
function dice(seed: number) {
  let x = seed;
  return () => ((x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296);
}
/** A selection made the way a visitor could: at each level some of the bands drawn, until a level is left alone. */
function wander(flow: StudyFlow, t: ReturnType<typeof flowTable>, seed: number): FlowView {
  const roll = dice(seed);
  const picks: number[][] = [];
  for (let d = 0; d < flow.levels.length; d++) {
    const bands = flowView(t, flow, picks).columns[d]?.bands ?? [];
    if (!bands.length || (d > 0 && roll() < 0.25)) break;
    const want = 1 + Math.floor(roll() * Math.min(3, bands.length));
    const mine = new Set<number>();
    while (mine.size < want) mine.add(bands[Math.floor(roll() * bands.length)].key);
    picks.push([...mine]);
  }
  return flowView(t, flow, picks);
}
/** A view as it should be, whatever table it was counted from. */
function sound(flow: StudyFlow, v: FlowView) {
  expect(v.studies).toBeGreaterThan(0);
  expect(v.cells).toBeGreaterThan(0);
  expect(v.columns.length).toBe(Math.min(flow.levels.length, v.picks.length + 1));
  v.columns.forEach((col, d) => {
    expect(col.bands.length).toBeGreaterThan(0);
    for (const b of col.bands) {
      // never an empty band
      expect(b.studies).toBeGreaterThan(0);
      expect(b.cells).toBeGreaterThan(0);
      expect(b.label).toBeTruthy();
    }
    // the values with a name come first, then the small ones together, then "not stated"
    const order = col.bands.map((b) => (b.key === 0 ? 2 : b.key === FLOW_OTHER ? 1 : 0));
    expect(order).toEqual([...order].sort());
    expect(new Set(col.bands.map((b) => b.key)).size).toBe(col.bands.length);
    if (d > 0) {
      // every band is reached from a selected band of the column before, and by no fewer studies than it has
      const from = new Set(v.picks[d - 1].map((k) => v.columns[d - 1].bands.findIndex((b) => b.key === k)));
      col.bands.forEach((b, j) => {
        const into = v.links[d].filter((l) => l.to === j);
        expect(into.length).toBeGreaterThan(0);
        for (const l of into) expect(from.has(l.from)).toBe(true);
        expect(into.reduce((n, l) => n + l.studies, 0)).toBeGreaterThanOrEqual(b.studies);
        for (const l of into) expect(l.studies).toBeLessThanOrEqual(b.studies);
      });
    }
  });
}

describe("the studies' flow, counted from the fixture atlas", () => {
  it("holds every study with cells, and splits them first by origin", () => {
    const whole = cube.tally(choicesFrom(cube, new URLSearchParams("f=1")));
    expect(built.studies).toBe(whole.studies);
    expect(built.cells).toBe(Math.round(whole.cells));
    expect(built.levels.map((l) => l.field)).toEqual(["sample_source", "tissue_general", "sex", "ancestry", "disease"]);
    for (const l of built.levels) expect(l.options[0].label).toMatch(/not (stated|called)$/);
    const rest = flowView(table, built, []);
    expect([rest.studies, rest.cells, rest.picks, rest.columns.length]).toEqual([built.studies, built.cells, [], 1]);
    sound(built, rest);
  });

  it(
    "counts each band as a search for it does: one band at a time, down every level",
    () => {
      let asked = 0;
      // each band of the first column, each band under it, and one band in three of each level after
      const walk = (picks: number[][], d: number) => {
        const v = flowView(table, built, picks);
        if (d >= built.levels.length) return;
        v.columns[d].bands.forEach((b, i) => {
          if (d > 1 && (i + d + picks[0][0]) % 3) return;
          const next = flowView(table, built, [...picks, [b.key]]);
          const t = ask(flowHref(built, next));
          asked++;
          expect([flowHref(built, next), t.studies, Math.round(t.cells)]).toEqual([flowHref(built, next), b.studies, Math.round(b.cells)]);
          expect([next.studies, next.cells]).toEqual([b.studies, b.cells]);
          if (asked < 150) walk([...picks, [b.key]], d + 1);
        });
      };
      walk([], 0);
      expect(asked).toBeGreaterThan(40);
    },
    SLOW,
  );

  it(
    "counts several bands of a level together, and levels together, as a search for the whole selection does",
    () => {
      const seen = new Set<string>();
      let many = 0;
      let others = 0;
      for (let seed = 1; seed <= 90; seed++) {
        const v = wander(built, table, seed);
        const href = flowHref(built, v);
        if (seen.has(href)) continue;
        seen.add(href);
        sound(built, v);
        if (v.picks.some((p) => p.length > 1)) many++;
        if (v.picks.some((p) => p.includes(FLOW_OTHER))) others++;
        const t = ask(href);
        expect([href, t.studies, Math.round(t.cells)]).toEqual([href, v.studies, Math.round(v.cells)]);
      }
      expect(seen.size).toBeGreaterThan(50);
      expect(many).toBeGreaterThan(25);
      expect(others).toBeGreaterThan(5);
    },
    SLOW,
  );

  it("asks for several values by name, and for the small ones together as all but the bands left out", () => {
    const col = flowView(table, built, []).columns[0];
    const named = col.bands.filter((b) => b.key > 0);
    expect(named.length).toBeGreaterThan(1);
    const two = flowView(table, built, [[named[0].key, named[1].key]]);
    expect(flowHref(built, two)).toBe(`/search?${new URLSearchParams({ f: "1", sample_source: [named[0], named[1]].map((b) => built.levels[0].options[b.key].tokens[0]).join("*") })}`);
    // a study with samples of both counts once
    expect(two.studies).toBeLessThanOrEqual(named[0].studies + named[1].studies);
    expect(two.studies).toBeGreaterThanOrEqual(Math.max(named[0].studies, named[1].studies));
    expect(two.cells).toBe(named[0].cells + named[1].cells);
    // a selection keeps only bands that are drawn, and nothing after a level left empty
    expect(flowView(table, built, [[99999], [named[0].key]]).picks).toEqual([]);
    expect(flowView(table, built, [[named[0].key, 99999]]).picks).toEqual([[named[0].key]]);
  });
});

describe("the committed table of studies", () => {
  it("is the current shape, lean, with something to search behind every band", () => {
    expect(live.levels.map((l) => l.field)).toEqual(["sample_source", "tissue_general", "sex", "ancestry", "disease"]);
    expect(live.groups).toHaveLength(live.studies);
    expect(liveTable.n).toBeLessThan(40000);
    expect(JSON.stringify(live).length).toBeLessThan(400000);
    expect(liveTable.cells.reduce((p, q) => p + q, 0)).toBe(live.cells);
    const rest = flowView(liveTable, live, []);
    expect(rest.studies).toBe(live.studies);
    expect(rest.columns[0].bands.length).toBeGreaterThanOrEqual(3);
    sound(live, rest);
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const v = wander(live, liveTable, seed);
      sound(live, v);
      const href = flowHref(live, v);
      expect(href).toMatch(/^\/search\?f=1(&(not\.)?(sample_source|tissue_general|sex|ancestry|disease)=[^&]+)*$/);
      expect([...new URLSearchParams(href.split("?")[1]).keys()].length).toBeLessThanOrEqual(v.picks.length + 1);
      seen.add(href);
    }
    expect(seen.size).toBeGreaterThan(100);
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

  it("draws a ribbon from every selected band to every band it reaches, each end inside its band", () => {
    const c0 = flowView(liveTable, live, []).columns[0].bands;
    const c1 = flowView(liveTable, live, [[c0[0].key, c0[1].key]]).columns[1].bands;
    const v = flowView(liveTable, live, [[c0[0].key, c0[1].key], [c1[0].key]]);
    const laid = flowLayout(v, 400, 5, 14);
    expect(laid).toHaveLength(3);
    // the first column flows out of the bar of all studies
    expect(laid[0].ribbons.map((r) => r.from)).toEqual(c0.map(() => -1));
    expect(laid[0].ribbons[0].out[0]).toBe(0);
    expect(laid[0].ribbons[c0.length - 1].out[1]).toBeCloseTo(400, 6);
    laid.forEach((col, d) => {
      expect(col.spans).toHaveLength(v.columns[d].bands.length);
      expect(col.spans[col.spans.length - 1][1]).toBeCloseTo(400, 6);
      if (!d) return;
      expect(col.ribbons).toHaveLength(v.links[d].length);
      for (const r of col.ribbons) {
        const out = laid[d - 1].spans[r.from];
        const into = col.spans[r.to];
        expect(r.out[0]).toBeGreaterThanOrEqual(out[0] - 1e-6);
        expect(r.out[1]).toBeLessThanOrEqual(out[1] + 1e-6);
        expect(r.into[0]).toBeGreaterThanOrEqual(into[0] - 1e-6);
        expect(r.into[1]).toBeLessThanOrEqual(into[1] + 1e-6);
        expect(r.out[1]).toBeGreaterThan(r.out[0]);
      }
    });
    // the second column is reached from both bands selected in the first
    expect(new Set(laid[1].ribbons.map((r) => r.from))).toEqual(new Set([0, 1]));
    expect(new Set(laid[2].ribbons.map((r) => r.from))).toEqual(new Set([0]));
  });
});

describe("the experiment builder's table, made from the fixture atlas", () => {
  const made = makeDesign(cube);
  const dt = designTable(made);
  /** The groups an address opens on the search page, as it counts them: the baseline, then each arm. */
  const opened = (href: string) => {
    expect(href).toMatch(/^\/search\?f=1(&[\w.]+=[^&]+)*$/);
    const p = new URLSearchParams(href.split("?")[1]);
    const bar = choicesFrom(cube, p);
    const { contrasts, more } = contrastsFrom(cube, p, MAX_ARMS);
    expect(more).toBe(0);
    return { base: cube.tally(bar), arms: contrasts.map((x) => ({ a: cube.tally(merge(bar, x.a.c)), b: cube.tally(merge(bar, x.b.c)) })) };
  };
  const same = (mine: { samples: number; cells: number; studies: number }, theirs: { samples: number; cells: number; studies: number }, what: string) =>
    expect([what, mine.samples, Math.round(mine.cells), mine.studies]).toEqual([what, theirs.samples, theirs.cells, theirs.studies]);

  it("holds every sample with cells, under the variables in the order a design is read", () => {
    const whole = cube.tally(choicesFrom(cube, new URLSearchParams("f=1")));
    expect([made.samples, made.cells, made.studies]).toEqual([whole.samples, whole.cells, whole.studies]);
    expect(made.fields.map((f) => f.field)).toEqual(["tissue_general", "sample_source", "disease", "sex", "ancestry", "perturbation", "suspension_type", "assay"]);
    for (const f of made.fields) expect(f.options[0].label).toMatch(/^not (stated|called)$/);
    same(tally(dt, made.fields.map(() => null)), whole, "everything");
  });

  it(
    "counts a baseline and its arms as the search page counts the groups its address opens",
    () => {
      const roll = dice(11);
      let asked = 0;
      let twoArms = 0;
      let anyBase = 0;
      for (let turn = 0; turn < 60; turn++) {
        // a baseline of one to four values, each taken from what the baseline so far still has samples for
        const base: Group = made.fields.map(() => null);
        const want = 1 + Math.floor(roll() * 4);
        for (let k = 0; k < want; k++) {
          const f = Math.floor(roll() * made.fields.length);
          const cs = choices(dt, base, f);
          if (base[f] != null || !cs.length) continue;
          base[f] = cs[Math.floor(roll() * Math.min(cs.length, 6))].v;
        }
        // one or two arms, each another value of one variable
        const arms: Arm[] = [];
        for (let k = 0; k < 1 + Math.floor(roll() * 2); k++) {
          const f = Math.floor(roll() * made.fields.length);
          const cs = choices(dt, base, f).filter((c) => c.v !== base[f] && !arms.some((a) => a.f === f && a.v === c.v));
          if (cs.length) arms.push({ f, v: cs[Math.floor(roll() * Math.min(cs.length, 8))].v });
        }
        const href = designHref(made, base, arms);
        const got = opened(href);
        const mine = tally(dt, base);
        // never an empty group
        expect(mine.samples).toBeGreaterThan(0);
        same(mine, got.base, `${href} baseline`);
        expect(got.arms).toHaveLength(arms.length);
        arms.forEach((a, i) => {
          const arm = tally(dt, armGroup(base, a));
          expect(arm.samples).toBeGreaterThan(0);
          same(arm, got.arms[i].a, `${href} arm ${i + 1}`);
          same(mine, got.arms[i].b, `${href} arm ${i + 1}'s baseline`);
          if (base[a.f] == null) anyBase++;
        });
        asked++;
        if (arms.length === 2) twoArms++;
      }
      expect(asked).toBe(60);
      expect(twoArms).toBeGreaterThan(10);
      expect(anyBase).toBeGreaterThan(10);
    },
    SLOW,
  );

  it("offers a variable's values with the samples each would have, the rest held, most first", () => {
    const base: Group = made.fields.map(() => null);
    const organ = choices(dt, base, 0);
    expect(organ.length).toBeGreaterThan(3);
    expect(organ[organ.length - 1].v).toBe(0);
    const named = organ.filter((c) => c.v > 0);
    expect(named.map((c) => c.samples)).toEqual([...named.map((c) => c.samples)].sort((a, b) => b - a));
    // a sample states one organ or none: the values share out every sample
    expect(organ.reduce((n, c) => n + c.samples, 0)).toBe(made.samples);
    base[0] = named[0].v;
    const sex = choices(dt, base, made.fields.findIndex((f) => f.field === "sex"));
    for (const c of sex) expect(c.samples).toBeLessThanOrEqual(named[0].samples);
    // a sample with cells of both sexes counts under both
    expect(sex.reduce((n, c) => n + c.samples, 0)).toBeGreaterThanOrEqual(named[0].samples);
  });

  it("says what an arm's numbers mean for the experiment", () => {
    const t = (samples: number, studies: number[]): Tally => ({ samples, cells: samples * 100, studies: studies.length, held: Uint8Array.from({ length: 6 }, (_, i) => (studies.includes(i) ? 1 : 0)) });
    expect(armNotes(t(40, [0, 1, 2]), t(50, [1, 2, 3]), false)).toEqual([]);
    expect(armNotes(t(2, [0, 1]), t(50, [1, 2]), false)).toEqual(["few samples"]);
    expect(armNotes(t(1, [0]), t(50, [1, 2]), false)).toEqual(["one sample", "no study has both groups"]);
    expect(armNotes(t(9, [1]), t(50, [1, 2]), false)).toEqual(["one study"]);
    expect(armNotes(t(9, [1, 2]), t(50, [1, 2]), true)).toEqual(["the baseline includes it"]);
    expect(shared(t(1, [0, 2, 4]), t(1, [2, 3, 4]))).toBe(2);
  });
});

describe("the committed table of samples", () => {
  const d = DESIGN as unknown as DesignData;
  const dt = designTable(d);
  it("is lean, whole, and opens on an example with samples in both groups", () => {
    expect(JSON.stringify(d).length).toBeLessThan(500000);
    const whole = tally(dt, d.fields.map(() => null));
    expect([whole.samples, whole.cells, whole.studies]).toEqual([d.samples, d.cells, d.studies]);
    expect(d.index_version).toBe((FLOW as unknown as StudyFlow).index_version);
    const { base, arms } = example();
    expect(groupWords(d, base)).toEqual(["lung", "tissue", "healthy"]);
    expect(arms).toHaveLength(1);
    const b = tally(dt, base);
    const a = tally(dt, armGroup(base, arms[0]));
    expect(b.samples).toBeGreaterThanOrEqual(10);
    expect(a.samples).toBeGreaterThanOrEqual(10);
    expect(shared(a, b)).toBeGreaterThan(0);
    expect(armNotes(a, b, false)).toEqual([]);
    expect(designHref(d, base, arms)).toBe("/search?f=1&tissue_general=UBERON_0002048&sample_source=tissue&disease=PATO_0000461&c1.a.disease=MONDO_0800504&c1.b.disease=PATO_0000461");
    // every variable has values to start from, and every value offered has samples
    d.fields.forEach((_, f) => {
      const cs = choices(dt, d.fields.map(() => null), f);
      expect(cs.filter((c) => c.v > 0).length).toBeGreaterThanOrEqual(2);
      for (const c of cs) expect(c.samples).toBeGreaterThan(0);
    });
  });
});
