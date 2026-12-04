// @vitest-environment node
/**
 * Renderer tests and the CI performance gate. Every gallery template builds from the real example tables in light and dark themes
 * within its time budget, exports to SVG and PDF, and a one-million-point embedding stays inside its time and memory budget.
 */
import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { GALLERY, tablesFrom, type GalleryData } from "./gallery-specs";
import { buildFrame, composePanels } from "./templates";
import { LIGHT, DARK } from "./theme";
import { BUDGETS as RAW, LIMITS, machineSlowdown } from "./limits";
import { exportSVG } from "./render/svg";
import { exportPDF } from "./render/pdf";
import { parseSpec, safeParseSpec, toTemplate, instantiate, type PlotSpec } from "./spec";
import { fromRows, type Table } from "./table";
import { categoryColors } from "./colors";
import { placeLabels } from "./text";
import { lassoSelect, PointIndex, LinkBus, selectionMask } from "./interact";

const dir = path.resolve(__dirname, "../../public/plot-gallery");
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
let data: GalleryData;
// time budgets scaled to this machine's speed (see machineSlowdown); memory budgets are not scaled
const slow = machineSlowdown();
const BUDGETS = { ...RAW, sceneMs: RAW.sceneMs * slow, sceneMillionMs: RAW.sceneMillionMs * slow, svgExportMs: RAW.svgExportMs * slow };
const scaled = (v: number) => v * slow;
console.info(`plot gate: machine slowdown x${slow.toFixed(2)} vs the reference laptop`);

beforeAll(() => {
  const bin = fs.readFileSync(path.join(dir, "cells.bin"));
  data = tablesFrom({
    cellsJson: readJson("cells.json"), cellsBin: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength),
    de: readJson("de_mono.json"), dot: readJson("dotplot.json"), heat: readJson("heatmap.json"), violin: readJson("violin.json"),
    comp: readJson("composition.json"), enrich: readJson("enrichment.json"), traj: readJson("trajectory.json"),
  });
});

const time = <T>(f: () => T): [T, number] => { const t0 = performance.now(); const r = f(); return [r, performance.now() - t0]; };
const isError = (alt: string) => alt.startsWith("Cannot draw");

describe("gallery templates", () => {
  for (const g of GALLERY) {
    it(`${g.id}: builds in both themes within ${RAW.sceneMs} ms`, () => {
      const table = data[g.table] as Table;
      buildFrame({ spec: g.spec, table, theme: LIGHT, width: 640, height: 460 }); // warm-up (JIT)
      for (const theme of [LIGHT, DARK]) {
        const runs = [0, 1, 2].map(() => time(() => buildFrame({ spec: g.spec, table, theme, width: 640, height: 460 })));
        const [frame] = runs[0];
        const ms = Math.min(...runs.map((r) => r[1]));
        expect(isError(frame.alt), frame.alt).toBe(false);
        expect(frame.prims.length).toBeGreaterThan(10);
        expect(ms, `${g.id} ${theme.mode} took ${ms.toFixed(1)} ms`).toBeLessThan(BUDGETS.sceneMs);
        // every color drawn comes from the theme's own surface family: the background is the theme's
        expect(frame.prims[0]).toMatchObject({ t: "rect", fill: theme.bg });
        // SVG mark budget: non-point templates stay under the mark cap
        expect(frame.prims.length).toBeLessThan(LIMITS.svgMarks * 1.5);
      }
    }, 30_000);
  }

  it("exports every template to SVG and PDF within budget", async () => {
    for (const g of GALLERY) {
      const frame = buildFrame({ spec: g.spec, table: data[g.table] as Table, theme: LIGHT, width: 640, height: 460, forExport: true });
      const t0 = performance.now();
      const svg = await exportSVG(frame, { widthPt: 89 * (72 / 25.4) });
      const ms = performance.now() - t0;
      expect(svg.startsWith("<svg"), g.id).toBe(true);
      expect(svg).toContain('width="252.28pt"');
      expect(ms, `${g.id} SVG export ${ms.toFixed(0)} ms`).toBeLessThan(BUDGETS.svgExportMs * (frame.points && frame.points.n > LIMITS.vectorExportPoints ? 8 : 1));
      const pdf = await exportPDF(frame, { widthPt: 252 });
      const head = new TextDecoder().decode(pdf.subarray(0, 8)), tail = new TextDecoder().decode(pdf.subarray(pdf.length - 6));
      expect(head).toBe("%PDF-1.4");
      expect(tail.trim()).toBe("%%EOF");
    }
  }, 60_000);

  it("rasterizes large point layers in exports and keeps small ones vector", async () => {
    const emb = GALLERY.find((g) => g.id === "embedding-category")!;
    const big = buildFrame({ spec: emb.spec, table: data.cells, theme: LIGHT, width: 640, height: 460 });
    expect(big.points!.n).toBeGreaterThan(LIMITS.vectorExportPoints);
    expect(await exportSVG(big)).toContain("data:image/png;base64,");
    const small = buildFrame({ spec: { ...emb.spec, view: { filter: [{ field: "lineage", oneOf: ["Plasma cells", "Dendritic cells"] }] } }, table: data.cells, theme: LIGHT, width: 640, height: 460 });
    expect(small.points!.n).toBeLessThan(LIMITS.vectorExportPoints);
    const svg = await exportSVG(small);
    expect(svg).not.toContain("data:image/png");
    expect((svg.match(/<circle/g) ?? []).length).toBeGreaterThan(100);
  }, 30_000);

  it("composes linked panels into one export frame", async () => {
    const frames = GALLERY.slice(0, 4).map((g) => buildFrame({ spec: g.spec, table: data[g.table] as Table, theme: LIGHT, width: 400, height: 320 }));
    const f = composePanels({ template: "panels", columns: 2, panels: GALLERY.slice(0, 4).map((g) => g.spec), link: { selection: true, categories: true } }, frames, LIGHT, 808, 320);
    expect(f.height).toBe(320 * 2 + 8);
    expect(await exportSVG(f)).toContain("clipPath");
  }, 30_000);
});

describe("performance gate: one million points", () => {
  it(`builds a 1M-point embedding scene within ${RAW.sceneMillionMs} ms and ${RAW.sceneMillionMB} MB`, () => {
    // Synthetic benchmark points (not data): 12 Gaussian blobs.
    const n = 1_000_000, x = new Float32Array(n), y = new Float32Array(n), codes = new Uint8Array(n);
    let s = 7; const r = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < n; i++) { const c = i % 12; codes[i] = c; const a = (c / 12) * Math.PI * 2; x[i] = Math.cos(a) * 10 + (r() + r() + r() - 1.5) * 2; y[i] = Math.sin(a) * 10 + (r() + r() + r() - 1.5) * 2; }
    const table: Table = { name: "bench", n, columns: { x: { kind: "num", values: x }, y: { kind: "num", values: y }, group: { kind: "cat", codes, levels: Array.from({ length: 12 }, (_, i) => `group ${i + 1}`) } } };
    const spec = parseSpec({ template: "embedding", data: { table: "bench" }, encoding: { x: { field: "x" }, y: { field: "y" }, color: { field: "group" } } }) as PlotSpec;
    buildFrame({ spec, table, theme: LIGHT, width: 640, height: 460 }); // warm-up
    if (global.gc) global.gc();
    const before = process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers;
    const [frame, ms0] = time(() => buildFrame({ spec, table, theme: LIGHT, width: 640, height: 460 }));
    const after = process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers;
    // best of three, so a busy machine does not fail the gate on one slow run
    const ms = Math.min(ms0, ...[0, 1].map(() => time(() => buildFrame({ spec, table, theme: LIGHT, width: 640, height: 460 }))[1]));
    expect(frame.points!.n).toBe(n);
    expect(ms, `1M scene ${ms.toFixed(0)} ms`).toBeLessThan(BUDGETS.sceneMillionMs);
    expect((after - before) / 2 ** 20, "MB held by the scene").toBeLessThan(BUDGETS.sceneMillionMB);
    // picking and lasso stay fast at this size
    const [idx, msIdx] = time(() => new PointIndex(frame.points!));
    expect(msIdx).toBeLessThan(scaled(250));
    const [hit] = time(() => idx.nearest(10, 0, 0.5, 0.5));
    expect(hit).toBeGreaterThanOrEqual(0);
    const [sel, msLasso] = time(() => lassoSelect(frame.points!, [[8, -2], [12, -2], [12, 2], [8, 2]]));
    expect(sel.length).toBeGreaterThan(10_000);
    expect(msLasso).toBeLessThan(scaled(150));
  }, 60_000);
});

describe("spec", () => {
  it("validates, rejects unknown templates with a readable message, and round-trips templates", () => {
    const bad = safeParseSpec({ template: "pie", data: { table: "x" } });
    expect(bad.ok).toBe(false);
    expect(safeParseSpec({ template: "volcano", data: { table: "x" }, encoding: { x: { field: "log2fc" } } }).ok).toBe(true);
    const v = GALLERY.find((g) => g.id === "volcano")!.spec;
    const t = toTemplate(v, "My volcano");
    expect(t.spec.data.table).toBe("$table");
    expect(t.slots.map((s) => s.channel)).toEqual(["x", "y", "label"]);
    expect(t.spec.view?.labels).toBeUndefined();
    const again = instantiate(t, { table: "de_other", x: "lfc" });
    expect(again.data.table).toBe("de_other");
    expect(again.encoding.x?.field).toBe("lfc");
    expect(again.encoding.y?.field).toBe("neg_log10_padj");
    expect(JSON.parse(JSON.stringify(again))).toEqual(again);
  });
  it("a bad field renders a message instead of throwing", () => {
    const f = buildFrame({ spec: { template: "volcano", data: { table: "t" }, encoding: { x: { field: "nope" } } }, table: fromRows("t", [{ a: 1 }]), theme: LIGHT, width: 300, height: 200 });
    expect(f.alt).toMatch(/nope/);
  });
});

describe("rules", () => {
  it("keeps a category's color fixed across panels and filters", () => {
    categoryColors.reset("demo");
    const a = categoryColors.assign("demo", ["T", "B", "NK"]);
    const b = categoryColors.assign("demo", ["NK", "Mono", "B"]); // other order, one new level
    expect(b[0]).toBe(a[2]); expect(b[2]).toBe(a[1]); expect(b[1]).toBe(3);
  });
  it("folds levels past the color cap into Other", () => {
    categoryColors.reset("many");
    const slots = categoryColors.assign("many", Array.from({ length: 30 }, (_, i) => `L${i}`));
    expect(slots.filter((s) => s >= 0).length).toBe(LIMITS.categories);
    expect(slots.slice(LIMITS.categories).every((s) => s === -1)).toBe(true);
  });
  it("places labels without overlaps and drops what does not fit", () => {
    const anchors = Array.from({ length: 60 }, (_, i) => ({ x: 100 + (i % 6) * 3, y: 100 + Math.floor(i / 6) * 3, text: `GENE${i}` }));
    const placed = placeLabels(anchors, 10, { x: 0, y: 0, w: 300, h: 220 });
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i].box, b = placed[j].box;
      expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
    }
    expect(placed.length).toBeLessThan(60);
  });
  it("links a selection to another table by id", () => {
    const bus = new LinkBus(); let got = 0; bus.onSelection((s) => (got = s?.ids.length ?? 0));
    bus.select({ table: "cells", ids: ["a", "c"], rows: [0, 2], source: "x", how: "lasso", describe: "" });
    expect(got).toBe(2);
    const m = selectionMask(bus.selection, "other", 3, ["c", "b", "a"]);
    expect(Array.from(m!)).toEqual([1, 0, 1]);
  });
});

describe("WebGL shaders", () => {
  it("share no uniform between stages (WebGL 1 rejects a precision mismatch at link time)", async () => {
    const { VS, FS } = await import("./render/gl");
    const uniforms = (src: string) => new Set([...src.matchAll(/uniform\s+(?:\w+\s+)?\w+\s+(\w+)/g)].map((m) => m[1]));
    const shared = [...uniforms(FS)].filter((u) => uniforms(VS).has(u));
    expect(shared).toEqual([]);
  });
});
