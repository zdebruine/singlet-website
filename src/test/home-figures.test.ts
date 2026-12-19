// The home page's two figures after the wheel (src/components/home/StudyField.tsx, SampleMap.tsx) and the snapshot they draw
// (src/lib/home-snapshot.ts). Every mark is a way to the search page, so each one's address is read back by the search page's own
// code (src/lib/choice-link.ts) and counted by its own cube: the search finds what the figure said, and never nothing.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import SNAP from "@/generated/home-snapshot.json";
import NAMES from "@/generated/home-studies.json";
import { choicesFrom } from "@/lib/choice-link";
import { Cube, type CubeWire } from "@/lib/cube";
import { donorHref, FIELD_BASE, fieldHref, makeHomeSnapshot, packGroups, type HomeSnapshot, type StudyNames } from "@/lib/home-snapshot";
import type { AtlasWire } from "@/lib/atlas-decode";
import { hitTest, isLit } from "@/components/home/StudyField";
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

describe("home snapshot: the studies", () => {
  const f = built.snap.field;

  it("draws every study with cells once, in its group's run of dots", () => {
    expect(f.groups.reduce((n, g) => n + g.n, 0)).toBe(f.n);
    for (const col of [f.x, f.y, f.r, f.src, f.srcs]) expect(col).toHaveLength(f.n);
    expect(f.also.split(" ")).toHaveLength(f.n);
    expect(built.names.gse).toHaveLength(f.n);
    expect(new Set(built.names.gse).size).toBe(f.n);
    expect(f.n).toBe(cube.tally(choicesFrom(cube, new URLSearchParams("f=1"))).studies);
  });

  it("keeps every dot inside the frame and inside its group", () => {
    let at = 0;
    for (const g of f.groups) {
      for (let i = at; i < at + g.n; i++) {
        expect(Math.hypot(f.x[i] - g.x, f.y[i] - g.y)).toBeLessThanOrEqual(g.r + 1);
        expect(f.x[i]).toBeGreaterThanOrEqual(0);
        expect(f.x[i]).toBeLessThanOrEqual(f.w);
        expect(f.y[i]).toBeGreaterThanOrEqual(0);
        expect(f.y[i]).toBeLessThanOrEqual(f.h);
      }
      at += g.n;
    }
    // no two groups overlap
    f.groups.forEach((a, i) => f.groups.slice(i + 1).forEach((b) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r - 2)));
  });

  it("hands each group and each color of the key to a search that finds exactly what it says", () => {
    expect(f.groups.length).toBeGreaterThan(3);
    for (const g of f.groups) {
      const t = ask(fieldHref(g));
      expect(t.studies).toBeGreaterThan(0);
      expect([g.label, t.studies, Math.round(t.cells)]).toEqual([g.label, g.studies, g.cells]);
    }
    for (const s of f.sources.filter((x) => x.studies > 0)) {
      const t = ask(fieldHref({ field: "sample_source", token: s.token }));
      expect([s.label, t.studies, Math.round(t.cells)]).toEqual([s.label, s.studies, s.cells]);
    }
  }, SLOW);

  it("lights the studies a search for the group finds: its own dots and the others with such a sample", () => {
    f.groups.forEach((g, k) => {
      const mark = String.fromCharCode(FIELD_BASE + k);
      let own = 0;
      for (let i = 0, at = 0, j = 0; i < f.n; i++, at++) {
        while (at >= f.groups[j].n) {
          at = 0;
          j++;
        }
        if (j === k) own++;
      }
      expect(own + f.also.split(" ").filter((s) => s.includes(mark)).length).toBe(g.studies);
    });
  });

  it("packs groups without overlap, the one set aside to the right of the rest", () => {
    const radii = [9, 3, 5, 2, 7, 1, 4];
    const pos = packGroups(radii, 1.5, 0);
    radii.forEach((r, i) => radii.slice(i + 1).forEach((q, j) => expect(Math.hypot(pos[i][0] - pos[i + 1 + j][0], pos[i][1] - pos[i + 1 + j][1])).toBeGreaterThanOrEqual(r + q - 1e-6)));
    expect(pos[0][0]).toBeGreaterThan(Math.max(...pos.slice(1).map((p) => p[0])));
  });
});

describe("home snapshot: the samples", () => {
  const d = built.snap.donors;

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
    const f = live.field;
    expect(f.groups.length).toBeGreaterThanOrEqual(10);
    expect(f.groups.reduce((n, g) => n + g.n, 0)).toBe(f.n);
    for (const g of f.groups) {
      expect(g.studies).toBeGreaterThanOrEqual(g.n);
      expect(g.cells).toBeGreaterThan(0);
      expect(fieldHref(g)).toMatch(/^\/search\?f=1&(tissue_general|sample_source)=[\w+-]+$/);
    }
    const names = NAMES as unknown as StudyNames;
    expect(names.gse).toHaveLength(f.n);
    expect(names.title).toHaveLength(f.n);
    for (const g of names.gse) expect(g).toMatch(/^GSE\d+$/);
    const d = live.donors;
    expect(d.tiles.reduce((n, t) => n + t[3], 0)).toBe(d.samples);
    for (const [a, s, o, n, cells] of d.tiles) {
      expect(n).toBeGreaterThan(0);
      if (o >= 0) expect(cells).toBeGreaterThan(0);
      expect(d.cells[a][s]).toBeGreaterThan(0);
      expect(donorHref(d, { a, s, o })).toMatch(/^\/search\?f=1&ancestry=[\w-]+&sex=[\w*]+(&tissue_general=[\w-]+)?$/);
    }
  });

  it("finds the group under a point, and the dot nearest it", () => {
    const f = live.field;
    f.groups.forEach((g, k) => {
      const hit = hitTest(g.x, g.y);
      expect(hit.group).toBe(k);
      expect(isLit(hit.dot, { group: k })).toBe(true);
    });
    expect(hitTest(-500, -500)).toEqual({ group: -1, dot: -1 });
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
