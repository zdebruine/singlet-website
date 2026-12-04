import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { bh, deWelch, gunzip, parseMtx, pseudobulk, subsample, tPvalue, type CountMatrix } from "@/lib/workspace/engine";
import { checkParams, evalCost, fillMethods, place, toolById, type TargetInfo } from "../../functions/_shared/workspace/tools";
import { fromModel, routeByRules } from "../../functions/_shared/workspace/route";
import { documentPdf, documentTex, textWidth } from "@/lib/workspace/doc";
import { layoutPlot, PRINT_PALETTE, sceneToSvg } from "@/lib/workspace/plot";
import { volcanoSpec } from "@/lib/workspace/de-job";
import type { ResultEnvelope } from "@/lib/workspace/types";
import { toRenderer } from "@/lib/workspace/plot-adapter";
import { safeParseSpec } from "@/plot";

const ctx = { groups: ["A", "B"], results: [] as string[] };

describe("workspace routing", () => {
  it("maps named analyses to tools without a model", () => {
    const r = routeByRules("Differential expression between my groups, 800 cells", ctx);
    expect(r).toMatchObject({ kind: "tool", tool: "de.pseudobulk", source: "rules" });
    if (r?.kind === "tool") expect(r.params.max_cells_per_group).toBe(800);
    expect(routeByRules("cell type composition of each group", ctx)).toMatchObject({ tool: "cells.composition" });
    expect(routeByRules("tissue breakdown", ctx)).toMatchObject({ tool: "cells.composition", params: { field: "tissue" } });
  });
  it("redraws a volcano only when a table exists", () => {
    expect(routeByRules("volcano with padj 0.01 and log2fc 0.5", ctx)).toMatchObject({ tool: "de.pseudobulk" });
    const r = routeByRules("volcano with padj 0.01 and log2fc 0.5, label top 20", { ...ctx, results: ["de.pseudobulk"] });
    expect(r).toMatchObject({ tool: "plot.volcano", params: { padj_max: 0.01, lfc_min: 0.5, label_top: 20 } });
  });
  it("answers unsupported requests plainly", () => {
    expect(routeByRules("make a UMAP", ctx)).toMatchObject({ kind: "unsupported" });
    expect(routeByRules("run this python code", ctx)).toMatchObject({ kind: "unsupported" });
    expect(routeByRules("what is the weather", ctx)).toBeNull();
  });
  it("checks the model's choice against the registry", () => {
    expect(fromModel({ tool: "shell.run", params_json: "{}", reason: "runs code" }, "x")).toMatchObject({ kind: "unsupported" });
    const r = fromModel({ tool: "cells.composition", params_json: '{"field":"sex","top":99,"evil":1}', reason: "" }, "split by sex");
    expect(r).toMatchObject({ kind: "tool", params: { field: "sex", top: 10 } });
    if (r.kind === "tool") expect(r.params).not.toHaveProperty("evil");
  });
});

describe("tool specs", () => {
  it("fills defaults and rejects out-of-range params", () => {
    const de = toolById("de.pseudobulk")!;
    expect(checkParams(de, {}).params).toEqual({ max_cells_per_group: 1500, max_cells_per_sample: 250, min_count: 10 });
    const bad = checkParams(de, { max_cells_per_group: 10 ** 9 });
    expect(bad.errors.length).toBe(1);
    expect(bad.params.max_cells_per_group).toBe(1500);
  });
  it("evaluates cost expressions safely", () => {
    expect(evalCost("0.2 + 2e-5 * cells", { cells: 10000 })).toBeCloseTo(0.4);
    expect(evalCost("alert(1)", { cells: 1 })).toBeNull();
  });
  it("places jobs in the browser when they fit, else gives advice", () => {
    const de = toolById("de.pseudobulk")!;
    const browser: TargetInfo = { kind: "browser", label: "this browser", tools: ["de.pseudobulk@0.1.0"], mem_gb: 8, cores: 8, connected: true, id: "browser" };
    expect(place(de, 3000, [browser])).toMatchObject({ runs: true, target: { kind: "browser" } });
    const big = place(de, 500000, [browser]);
    expect(big.runs).toBe(false);
    expect(big.advice?.options.join(" ")).toMatch(/singlet connect/);
    const summary = toolById("cells.summary")!;
    const conn: TargetInfo = { kind: "connected", label: "clipper", tools: ["cells.summary@0.1.0"], mem_gb: 768, cores: 56, connected: true, id: "t_x" };
    expect(place(summary, 3000, [browser, conn])).toMatchObject({ runs: true, target: { id: "t_x" } });
  });
  it("fills methods from values only", () => {
    const m = fillMethods(toolById("cells.composition")!, { field_name: "tissue", top: 8 });
    expect(m).toContain("per tissue");
    expect(fillMethods(toolById("cells.composition")!, {})).toContain("[field_name]");
  });
});

function matrix(sample: string, cells: number[][], genes: string[]): CountMatrix {
  const colptr = [0];
  const row: number[] = [];
  const val: number[] = [];
  for (const c of cells) {
    c.forEach((v, g) => {
      if (v) {
        row.push(g);
        val.push(v);
      }
    });
    colptr.push(row.length);
  }
  return { genes: genes.map((g) => ({ id: g, symbol: g })), cellSample: cells.map(() => sample), colptr: Uint32Array.from(colptr), row: Uint32Array.from(row), val: Float32Array.from(val) };
}

describe("browser engine", () => {
  it("parses MatrixMarket into CSC by cell", () => {
    const txt = "%%MatrixMarket matrix coordinate integer general\n%c\n3 2 3\n1 1 5\n3 1 2\n2 2 7\n";
    const m = parseMtx(new TextEncoder().encode(txt));
    expect([m.nRows, m.nCols]).toEqual([3, 2]);
    expect(Array.from(m.colptr)).toEqual([0, 2, 3]);
    expect(Array.from(m.row)).toEqual([0, 2, 1]);
    expect(Array.from(m.val)).toEqual([5, 2, 7]);
  });
  it("reads a gzip file of several members", async () => {
    const head = "%%MatrixMarket matrix coordinate integer general\n";
    const body = "3 2 1\n1 1 5\n";
    const two = new Uint8Array([...gzipSync(head), ...gzipSync(body)]);
    expect(new TextDecoder().decode(await gunzip(two))).toBe(head + body);
  });
  it("spreads a subsample over samples", () => {
    const s = subsample([["GSM1", Array.from({ length: 1000 }, (_, i) => i)], ["GSM2", [1, 2, 3]]], 100, 50);
    expect(s.reduce((n, [, c]) => n + c.length, 0)).toBeLessThanOrEqual(50);
    expect(s.find(([g]) => g === "GSM2")![1]).toEqual([1, 2, 3]);
  });
  it("computes p-values and BH like R", () => {
    expect(tPvalue(2.0, 10)).toBeCloseTo(0.07338803, 5); // 2 * pt(-2, 10)
    expect(tPvalue(0, 5)).toBeCloseTo(1, 6);
    // p.adjust(c(0.01, 0.04, 0.03, 0.2), "BH") = 0.04 0.0533 0.0533 0.2
    bh([0.01, 0.04, 0.03, 0.2]).forEach((x, i) => expect(x).toBeCloseTo([0.04, 0.16 / 3, 0.16 / 3, 0.2][i], 10));
  });
  it("finds the gene that differs between groups", () => {
    const genes = ["UP", "FLAT", "DOWN"];
    const mats = [
      matrix("a1", [[50, 100, 5], [40, 90, 6]], genes),
      matrix("a2", [[60, 110, 4], [55, 95, 5]], genes),
      matrix("a3", [[45, 105, 6]], genes),
      matrix("b1", [[5, 100, 50], [6, 95, 45]], genes),
      matrix("b2", [[4, 105, 55]], genes),
      matrix("b3", [[6, 98, 60], [5, 101, 52]], genes),
    ];
    const pb = pseudobulk(mats);
    expect(pb.samples).toEqual(["a1", "a2", "a3", "b1", "b2", "b3"]);
    const de = deWelch(pb, (s) => (s.startsWith("a") ? 0 : 1), 1);
    const up = de.rows.find((r) => r.gene === "UP")!;
    const down = de.rows.find((r) => r.gene === "DOWN")!;
    expect(up.log2fc).toBeGreaterThan(2);
    expect(down.log2fc).toBeLessThan(-2);
    expect(up.padj).toBeLessThan(0.01);
    expect(de.rows[2].gene).toBe("FLAT");
  });
  it("refuses a test with one sample per group", () => {
    const pb = pseudobulk([matrix("a1", [[1, 2]], ["X", "Y"]), matrix("b1", [[2, 1]], ["X", "Y"])]);
    expect(() => deWelch(pb, (s) => (s === "a1" ? 0 : 1), 1)).toThrow(/two samples/);
  });
});

describe("plots and documents", () => {
  const result: ResultEnvelope = {
    status: "done",
    done: "Tested 3 genes between Fibrosis (3 samples) and Control (3 samples).",
    learned: ["1 gene has an adjusted p-value below 0.05."],
    caveats: [],
    artifacts: [
      {
        name: "table",
        kind: "table",
        columns: ["gene", "gene_id", "log2fc", "t", "p", "padj", "mean_a", "mean_b"],
        rows: [
          { gene: "SPP1", gene_id: "E1", log2fc: 3.2, t: 8, p: 1e-6, padj: 3e-6, mean_a: 9, mean_b: 6 },
          { gene: "ACTB", gene_id: "E2", log2fc: 0.1, t: 0.3, p: 0.7, padj: 0.7, mean_a: 12, mean_b: 12 },
          { gene: "SFTPC", gene_id: "E3", log2fc: -2.5, t: -6, p: 1e-4, padj: 1.5e-4, mean_a: 4, mean_b: 7 },
        ],
      },
    ],
    plot_specs: [volcanoSpec("Fibrosis", "Control")],
    methods: "Welch's t-test on log2 CPM pseudobulks (50% of cells & more).",
    next: [],
    provenance: { tool: "de.pseudobulk", tool_version: "0.1.0", params: {}, inputs: {}, data_release: "x", target: { kind: "browser", label: "this browser" }, wall_seconds: 1 },
  };
  it("draws a volcano with labelled genes", () => {
    const svg = sceneToSvg(layoutPlot(result.plot_specs[0], result.artifacts), PRINT_PALETTE);
    expect(svg).toContain(">SPP1<");
    expect(svg).toContain(">SFTPC<");
    expect(svg).not.toContain(">ACTB<");
  });
  it("writes a valid PDF and escaped LaTeX", () => {
    const pdf = documentPdf({ title: "Fibrosis — test", subtitle: "today", pins: [{ id: "p", title: "Volcano", result, pinned_at: "" }] });
    const head = new TextDecoder("latin1").decode(pdf.slice(0, 8));
    expect(head).toBe("%PDF-1.4");
    const tail = new TextDecoder("latin1").decode(pdf.slice(-6));
    expect(tail).toContain("EOF");
    const tex = documentTex({ title: "Fibrosis & co", subtitle: "today", pins: [{ id: "p", title: "Volcano", result, pinned_at: "" }] });
    expect(tex).toContain("Fibrosis \\& co");
    expect(tex).toContain("50\\% of cells \\& more");
    expect(tex).toContain("\\includegraphics[width=\\linewidth]{fig1.pdf}");
  });
  it("maps result specs onto the plot renderer", () => {
    const v = toRenderer(result.plot_specs[0], result.artifacts)!;
    expect(safeParseSpec(v.spec).ok).toBe(true);
    expect(v.spec.template).toBe("volcano");
    expect(v.table.n).toBe(3);
    const comp = toRenderer({ template: "stacked_bar", spec_version: 0, title: "t", data: "c", encoding: {}, params: {} }, [{ name: "c", kind: "table", columns: [], rows: [{ group: "A", value: "T cell", share: 0.6 }, { group: "A", value: "B cell", share: 0.4 }] }])!;
    expect(safeParseSpec(comp.spec).ok).toBe(true);
    expect(comp.spec.template).toBe("composition");
  });
  it("measures Helvetica text", () => {
    expect(textWidth("ii", 10)).toBeCloseTo(4.44, 2);
  });
});
