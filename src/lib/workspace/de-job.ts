/**
 * de.pseudobulk as the browser runs it: draw each group's cells, read their counts, sum per sample, test. Runs inside the Web Worker
 * (./worker.ts) and directly under tests.
 */
import { fillMethods, toolById } from "../../../functions/_shared/workspace/tools";
import { deWelch, drawCells, exportCells, pseudobulk, type CountMatrix } from "./engine";
import type { JobSpec, PlotSpec, Progress, ResultEnvelope } from "./types";

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export function volcanoSpec(groupA: string, groupB: string, params: { padj_max?: number; lfc_min?: number; label_top?: number } = {}): PlotSpec {
  return {
    template: "volcano",
    spec_version: 0,
    title: `${groupA} versus ${groupB}`,
    data: "table",
    encoding: { x: { field: "log2fc", title: `log2 fold change (${groupA} / ${groupB})` }, y: { field: "padj", transform: "neglog10", title: "−log10 adjusted p" }, label: { field: "gene" } },
    params: { padj_max: params.padj_max ?? 0.05, lfc_min: params.lfc_min ?? 1, label_top: params.label_top ?? 12 },
    labels: { a: groupA, b: groupB },
  };
}

export async function runDe(job: JobSpec, base: string, onProgress: (p: Progress) => void, f: Fetcher = fetch): Promise<ResultEnvelope> {
  const t0 = performance.now();
  const tool = toolById("de.pseudobulk")!;
  const groups = job.inputs.groups?.groups ?? [];
  if (groups.length < 2) throw new Error("Differential expression needs two groups.");
  const [A, B] = groups;
  const perSample = Number(job.params.max_cells_per_sample);
  const max = Number(job.params.max_cells_per_group);
  onProgress({ stage: `Finding cells of ${A.name} and ${B.name}`, fraction: 0.05 });
  const [da, db] = await Promise.all([drawCells(base, A.where, { perSample, max }, f), drawCells(base, B.where, { perSample, max }, f)]);
  if (!da.n || !db.n) throw new Error(`${!da.n ? A.name : B.name} matches no cells.`);
  const overlap = new Set(da.cells.map(([g]) => g));
  const shared = db.cells.filter(([g]) => overlap.has(g)).length;
  onProgress({ stage: `Reading ${(da.n + db.n).toLocaleString("en-US")} cells from ${da.cells.length + db.cells.length} samples`, fraction: 0.2 });
  // one export per sample, three at a time: a single request that decodes many samples can outrun the data host's CPU limit
  const jobs = [...da.cells.map((c) => ({ k: 0, v: da.index_version, c })), ...db.cells.map((c) => ({ k: 1, v: db.index_version || da.index_version, c }))];
  const got: CountMatrix[][][] = [[], []];
  let next = 0;
  let done = 0;
  const lane = async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      got[j.k].push(await exportCells(j.v, [j.c], f));
      done++;
      onProgress({ stage: `Reading counts (${done} of ${jobs.length} samples)`, fraction: 0.2 + 0.6 * (done / jobs.length) });
    }
  };
  await Promise.all([lane(), lane(), lane()]);
  const [ma, mb] = got.map((g) => g.flat());
  onProgress({ stage: "Summing per sample and testing", fraction: 0.85 });
  // a sample in both groups is kept apart by naming it per group
  const tag = (ms: CountMatrix[], k: string) => ms.map((m) => ({ ...m, cellSample: m.cellSample.map((s) => `${k}:${s}`) }));
  const space = ma[0].genes;
  const pb = pseudobulk([...tag(ma, "a"), ...tag(mb, "b")], space);
  const minCount = Number(job.params.min_count);
  const de = deWelch(pb, (s) => (s.startsWith("a:") ? 0 : s.startsWith("b:") ? 1 : null), minCount);
  const cellsOf = (k: string) => pb.samples.reduce((n, s, i) => n + (s.startsWith(k) ? pb.cells[i] : 0), 0);
  const nCellsA = cellsOf("a:");
  const nCellsB = cellsOf("b:");
  const values = {
    index_version: da.index_version,
    group_a: A.name,
    group_b: B.name,
    n_cells_a: nCellsA,
    n_cells_b: nCellsB,
    n_rep_a: de.n_a,
    n_rep_b: de.n_b,
    max_cells_per_sample: perSample,
    min_count: minCount,
    n_genes: de.n_genes,
    target_phrase: "in the browser",
  };
  const sig = de.rows.filter((r) => r.padj < 0.05);
  const up = sig.filter((r) => r.log2fc > 0).length;
  const caveats: string[] = [];
  if (shared) caveats.push(`${shared} sample${shared === 1 ? " is" : "s are"} in both groups; each group's cells were summed separately.`);
  if (da.matched > nCellsA || db.matched > nCellsB) caveats.push(`A subsample was tested: ${nCellsA.toLocaleString("en-US")} of ${da.matched.toLocaleString("en-US")} and ${nCellsB.toLocaleString("en-US")} of ${db.matched.toLocaleString("en-US")} cells read.`);
  if (de.n_a < 3 || de.n_b < 3) caveats.push("Fewer than three samples in a group make the test weak.");
  const top = de.rows.slice(0, 5).map((r) => r.gene);
  return {
    status: "done",
    done: `Tested ${de.n_genes.toLocaleString("en-US")} genes between ${A.name} (${de.n_a} samples) and ${B.name} (${de.n_b} samples).`,
    learned: [`${sig.length.toLocaleString("en-US")} genes have an adjusted p-value below 0.05: ${up} higher in ${A.name}, ${sig.length - up} higher in ${B.name}.`, top.length ? `Strongest: ${top.join(", ")}.` : ""].filter(Boolean),
    caveats,
    artifacts: [
      {
        name: "table",
        kind: "table",
        columns: ["gene", "gene_id", "log2fc", "t", "p", "padj", "mean_a", "mean_b"],
        rows: de.rows.map((r) => ({ ...r })),
      },
    ],
    plot_specs: [volcanoSpec(A.name, B.name)],
    methods: fillMethods(tool, values),
    next: ["Redraw the volcano with other thresholds", "Look at each group's composition"],
    provenance: {
      tool: tool.id,
      tool_version: tool.version,
      params: job.params,
      inputs: { groups: groups.map((g, i) => ({ name: g.name, where: g.where, cells: i === 0 ? da.cells : db.cells })) },
      data_release: da.index_version,
      target: { kind: "browser", label: "this browser" },
      wall_seconds: Math.round((performance.now() - t0) / 100) / 10,
      cells: nCellsA + nCellsB,
    },
  };
}
