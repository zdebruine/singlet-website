// @vitest-environment node
// The document's figures come from the plot renderer's PDF export, which needs the platform's CompressionStream (Node, not jsdom).
import { describe, expect, it } from "vitest";
import { documentPdf } from "@/lib/workspace/doc";
import { documentFigures, readFirstPage } from "@/lib/workspace/figures";
import { volcanoSpec } from "@/lib/workspace/de-job";
import type { ResultEnvelope } from "@/lib/workspace/types";

const result: ResultEnvelope = {
  status: "done",
  done: "Tested 3 genes between Fibrosis (3 samples) and Control (3 samples).",
  learned: [],
  caveats: [],
  artifacts: [
    {
      name: "table",
      kind: "table",
      columns: ["gene", "log2fc", "padj"],
      rows: [
        { gene: "SPP1", log2fc: 3.2, padj: 3e-6 },
        { gene: "ACTB", log2fc: 0.1, padj: 0.7 },
        { gene: "SFTPC", log2fc: -2.5, padj: 1.5e-4 },
      ],
    },
  ],
  plot_specs: [volcanoSpec("Fibrosis", "Control")],
  methods: "Welch's t-test.",
  next: [],
  provenance: { tool: "de.pseudobulk", tool_version: "0.1.0", params: {}, inputs: {}, data_release: "x", target: { kind: "browser", label: "this browser" }, wall_seconds: 1 },
};

describe("document figures", () => {
  it("embeds the renderer's figures in the document and the LaTeX bundle", async () => {
    const doc = { title: "Fibrosis", subtitle: "today", pins: [{ id: "p", title: "Volcano", result, pinned_at: "" }] };
    const figs = await documentFigures(doc);
    expect([...figs.keys()]).toEqual(["0-0"]);
    const page = readFirstPage(figs.get("0-0")!);
    expect(page.w).toBeGreaterThan(100);
    expect(page.objs.size).toBeGreaterThan(1); // the form and its fonts
    const pdf = documentPdf(doc, figs);
    const s = new TextDecoder("latin1").decode(pdf);
    expect(s).toContain("/Subtype /Form");
    expect(s).toContain("/X0 Do");
    // every xref offset points at its object
    const xref = Number(s.slice(s.lastIndexOf("startxref") + 9).trim().split(/\s+/)[0]);
    const rows = s.slice(xref).split("\n").slice(3).filter((l) => / 00000 n $/.test(l));
    rows.forEach((r, i) => expect(s.slice(Number(r.slice(0, 10)), Number(r.slice(0, 10)) + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
  });
});
