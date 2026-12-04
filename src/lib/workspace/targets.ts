/**
 * Compute targets. The browser target runs tools with a browser kernel (differential expression in a Web Worker, composition from
 * the cell index, plot redraws); a connected target is a machine the user paired with `singlet connect`, reached through the relay
 * via /api/workspace/targets. Both take a job spec and return a result envelope.
 *
 * The browser kernels are the JavaScript ones in ./engine.ts until the wasm build of the tool library is published; the interface
 * (env report, run) stays the same when they switch.
 */
import { checkParams, fillMethods, toolById, type TargetInfo } from "../../../functions/_shared/workspace/tools";
import { askCells, tidy } from "@/integrations/api/cells";
import { drawCells } from "./engine";
import { volcanoSpec } from "./de-job";
import type { EnvReport, JobSpec, Progress, ResultEnvelope } from "./types";

export interface ComputeTarget {
  env(): EnvReport;
  info(): TargetInfo;
  run(job: JobSpec, onProgress: (p: Progress) => void, ctx: RunContext): Promise<ResultEnvelope>;
}

export interface RunContext {
  /** earlier results of this workspace, by tool id (the latest of each) */
  results: Record<string, ResultEnvelope | undefined>;
  signal?: AbortSignal;
}

const BROWSER_TOOLS = ["de.pseudobulk@0.1.0", "plot.volcano@0.1.0", "cells.composition@0.1.0"];

export function browserEnv(): EnvReport {
  const nav = typeof navigator === "undefined" ? null : (navigator as Navigator & { deviceMemory?: number; gpu?: unknown });
  return {
    target: "browser",
    kind: "browser",
    label: "this browser",
    os: nav?.platform ?? undefined,
    cores: nav?.hardwareConcurrency ?? null,
    mem_gb: nav?.deviceMemory ?? null,
    webgpu: !!nav?.gpu,
    library: { engine: "js-0.1", tools: BROWSER_TOOLS },
  };
}

const FIELD_LABEL: Record<string, string> = { cell_type: "cell type", tissue: "tissue", disease: "disease", sex: "sex", ancestry: "ancestry", study: "study" };

async function composition(job: JobSpec, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<ResultEnvelope> {
  const t0 = performance.now();
  const tool = toolById("cells.composition")!;
  const field = String(job.params.field);
  const top = Number(job.params.top);
  const groups = job.inputs.groups?.groups ?? [];
  onProgress({ stage: "Counting cells", fraction: 0.3 });
  const answers = await Promise.all(groups.map((g) => askCells({ where: g.where, ai: false, limit: 25 }, signal)));
  const rows: Record<string, string | number>[] = [];
  const totals = new Map<string, number>();
  answers.forEach((a, i) => {
    const facet = field === "study" ? a.studies.map((s) => ({ value: s.gse_id, label: s.gse_id, cells: s.cells })) : (a.facets[field] ?? []);
    const total = a.totals.cells || 1;
    for (const v of facet) {
      const label = tidy(v.label ?? v.value);
      rows.push({ group: groups[i].name, value: label, cells: v.cells, share: v.cells / total });
      totals.set(label, (totals.get(label) ?? 0) + v.cells / total);
    }
  });
  const keep = new Set([...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k]) => k));
  const shown = rows.filter((r) => keep.has(String(r.value)));
  return {
    status: "done",
    done: `Composition of ${groups.length} group${groups.length === 1 ? "" : "s"} by ${FIELD_LABEL[field] ?? field}.`,
    learned: groups.map((g, i) => {
      const best = shown.filter((r) => r.group === g.name).sort((a, b) => Number(b.share) - Number(a.share))[0];
      return best ? `${g.name}: ${answers[i].totals.cells.toLocaleString("en-US")} cells, largest ${FIELD_LABEL[field] ?? field} ${best.value} (${Math.round(Number(best.share) * 100)}%).` : `${g.name}: no ${FIELD_LABEL[field] ?? field} recorded.`;
    }),
    caveats: field === "cell_type" ? ["Cell types are labels called from expression; levels below lineage are previews."] : [],
    artifacts: [{ name: "table", kind: "table", columns: ["group", "value", "cells", "share"], rows: shown }],
    plot_specs: [
      {
        template: "stacked_bar",
        spec_version: 0,
        title: `${(FIELD_LABEL[field] ?? field).replace(/^./, (c) => c.toUpperCase())} of each group`,
        data: "table",
        encoding: { x: { field: "share", title: "share of cells" }, y: { field: "group" }, color: { field: "value", title: FIELD_LABEL[field] ?? field } },
        params: { top },
      },
    ],
    methods: fillMethods(tool, { field_name: FIELD_LABEL[field] ?? field, top }),
    next: [],
    provenance: { tool: tool.id, tool_version: tool.version, params: job.params, inputs: job.inputs, data_release: "current", target: { kind: "browser", label: "this browser" }, wall_seconds: Math.round((performance.now() - t0) / 100) / 10 },
  };
}

function redrawVolcano(job: JobSpec, ctx: RunContext): ResultEnvelope {
  const tool = toolById("plot.volcano")!;
  const de = ctx.results["de.pseudobulk"];
  if (!de) throw new Error("There is no differential expression result to redraw yet. Ask for differential expression first.");
  const { params } = checkParams(tool, job.params);
  const old = de.plot_specs[0];
  const spec = volcanoSpec(old?.labels?.a ?? "A", old?.labels?.b ?? "B", params as { padj_max: number; lfc_min: number; label_top: number });
  const rows = de.artifacts[0]?.rows ?? [];
  const n = rows.filter((r) => Number(r.padj) < Number(params.padj_max) && Math.abs(Number(r.log2fc)) > Number(params.lfc_min)).length;
  return {
    ...de,
    done: `Redrew the volcano plot: ${n.toLocaleString("en-US")} genes pass adjusted p < ${params.padj_max} and |log2 fold change| > ${params.lfc_min}.`,
    learned: [],
    plot_specs: [spec],
    methods: `${de.methods} ${fillMethods(tool, params)}`,
    provenance: { ...de.provenance, tool: tool.id, tool_version: tool.version, params: { ...de.provenance.params, ...params } },
  };
}

export class BrowserTarget implements ComputeTarget {
  private worker: Worker | null = null;
  env(): EnvReport {
    return browserEnv();
  }
  info(): TargetInfo {
    const e = this.env();
    return { kind: "browser", label: e.label, tools: e.library.tools, mem_gb: e.mem_gb, cores: e.cores, connected: true, id: "browser" };
  }
  async run(job: JobSpec, onProgress: (p: Progress) => void, ctx: RunContext): Promise<ResultEnvelope> {
    if (job.tool === "plot.volcano") return redrawVolcano(job, ctx);
    if (job.tool === "cells.composition") return composition(job, onProgress, ctx.signal);
    if (job.tool !== "de.pseudobulk") throw new Error(`This browser has no kernel for ${job.tool}.`);
    this.worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const w = this.worker;
    return new Promise<ResultEnvelope>((resolve, reject) => {
      const onAbort = () => {
        w.terminate();
        this.worker = null;
        reject(new Error("Stopped."));
      };
      ctx.signal?.addEventListener("abort", onAbort, { once: true });
      w.onmessage = (e: MessageEvent<{ type: string; progress?: Progress; result?: ResultEnvelope; message?: string }>) => {
        if (e.data.type === "progress" && e.data.progress) onProgress(e.data.progress);
        else if (e.data.type === "result") {
          ctx.signal?.removeEventListener("abort", onAbort);
          resolve(e.data.result!);
        } else if (e.data.type === "error") {
          ctx.signal?.removeEventListener("abort", onAbort);
          reject(new Error(e.data.message));
        }
      };
      w.onerror = (e) => reject(new Error(e.message || "The browser worker stopped."));
      w.postMessage({ job, base: location.origin });
    });
  }
}

// ── connected machines ──────────────────────────────────────────────────────

export interface ConnectedTargetRow {
  target: string;
  label: string;
  connected?: boolean;
  paired?: boolean;
  env?: (Partial<EnvReport> & { library?: { tools?: string[] }; gpus?: { model: string; mem_gb: number; count: number }[]; scheduler?: { type: string } | null; net?: { data_host_mbps?: number } }) | null;
  env_at?: number | null;
  active_jobs?: number;
  error?: string;
}

export async function listConnected(signal?: AbortSignal): Promise<{ signedIn: boolean; targets: ConnectedTargetRow[]; message?: string }> {
  const r = await fetch("/api/workspace/targets", { signal, credentials: "same-origin" });
  if (r.status === 401) return { signedIn: false, targets: [] };
  const j = (await r.json().catch(() => ({}))) as { targets?: ConnectedTargetRow[]; message?: string };
  return { signedIn: true, targets: j.targets ?? [], message: r.ok ? undefined : j.message };
}

export class ConnectedTarget implements ComputeTarget {
  constructor(private row: ConnectedTargetRow) {}
  env(): EnvReport {
    const e = this.row.env ?? {};
    return {
      target: this.row.target,
      kind: "connected",
      label: this.row.label || "connected machine",
      os: e.os,
      cores: e.cores ?? null,
      mem_gb: e.mem_gb ?? null,
      gpus: e.gpus ?? [],
      scheduler: e.scheduler ?? null,
      library: { engine: e.library?.engine, tools: e.library?.tools ?? [] },
    };
  }
  info(): TargetInfo {
    const e = this.env();
    return { kind: "connected", label: e.label, tools: e.library.tools, mem_gb: e.mem_gb, cores: e.cores, connected: !!this.row.connected, id: this.row.target };
  }
  async run(job: JobSpec, onProgress: (p: Progress) => void, ctx: RunContext): Promise<ResultEnvelope> {
    const t0 = performance.now();
    const tool = toolById(job.tool);
    if (!tool) throw new Error(`Unknown tool ${job.tool}.`);
    let inputs: unknown = job.inputs;
    if (tool.inputs.kind === "cells") {
      // a connected tool reads explicit cells: draw them here (at most 3,000 of the first group)
      const g = job.inputs.groups?.groups[0];
      if (!g) throw new Error("Pick a group first.");
      onProgress({ stage: `Finding cells of ${g.name}`, fraction: 0.05 });
      const d = await drawCells("", g.where, { perSample: 500, max: 3000 }, fetch, ctx.signal);
      inputs = { cells: { type: "cells", samples: d.cells } };
    }
    const sub = await fetch(`/api/workspace/targets/${this.row.target}/jobs`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tool: job.tool, params: job.params, inputs }),
      signal: ctx.signal,
    });
    let view = (await sub.json().catch(() => ({}))) as { job?: string; state?: string; seq?: number; result?: Record<string, unknown> | null; refusal?: { reason?: string } | null; progress?: { state?: string; fraction?: number } | null; error?: string; message?: string };
    if (!sub.ok || !view.job) throw new Error(view.message ?? view.error ?? `The machine did not take the job (${sub.status}).`);
    onProgress({ stage: `Sent to ${this.row.label}`, fraction: 0.1 });
    const terminal = new Set(["done", "failed", "refused", "cancelled", "error"]);
    for (let i = 0; i < 120 && !terminal.has(String(view.state)); i++) {
      const r = await fetch(`/api/workspace/targets/${this.row.target}/jobs/${view.job}?wait=20&since=${view.seq ?? 0}`, { credentials: "same-origin", signal: ctx.signal });
      view = (await r.json().catch(() => view)) as typeof view;
      onProgress({ stage: `${this.row.label}: ${view.progress?.state ?? view.state}`, fraction: view.progress?.fraction ?? 0.5 });
    }
    if (view.state !== "done" || !view.result) throw new Error(view.refusal?.reason ? `${this.row.label} refused the job: ${view.refusal.reason}` : `The job ended as ${view.state}.`);
    return fromConnectorResult(tool.id, view.result, job, this.row.label, (performance.now() - t0) / 1000);
  }
}

/** The connector's result envelope, mapped onto the site's (tables to artifacts, a dot plot spec for gene summaries). */
export function fromConnectorResult(toolId: string, r: Record<string, unknown>, job: JobSpec, label: string, wall: number): ResultEnvelope {
  const arts = (Array.isArray(r.artifacts) ? r.artifacts : []) as { name?: string; columns?: string[]; rows?: unknown[]; data?: unknown }[];
  const artifacts = arts
    .filter((a) => Array.isArray(a.rows))
    .map((a) => {
      const cols = a.columns ?? Object.keys((a.rows![0] as object) ?? {});
      const rows = (a.rows as unknown[]).map((row) => (Array.isArray(row) ? Object.fromEntries(cols.map((c, i) => [c, row[i] as string | number])) : (row as Record<string, string | number>)));
      return { name: a.name ?? "table", kind: "table" as const, columns: cols, rows };
    });
  return {
    status: "done",
    done: String(r.done ?? `${toolId} finished on ${label}.`),
    learned: (Array.isArray(r.learned) ? r.learned : []).map(String),
    caveats: (Array.isArray(r.caveats) ? r.caveats : r.caveats ? [r.caveats] : []).map(String),
    artifacts,
    plot_specs: toolId === "cells.summary" && artifacts[0]
      ? [{ template: "top_genes_dot", spec_version: 0, title: "Top genes", data: artifacts[0].name, encoding: { x: { field: "frac_expressing", title: "fraction of cells expressing" }, y: { field: "gene" }, size: { field: "mean", title: "mean count" } }, params: {} }]
      : [],
    methods: typeof r.methods === "string" && r.methods ? r.methods : toolById(toolId) && r.fields && typeof r.fields === "object" ? fillMethods(toolById(toolId)!, r.fields as Record<string, unknown>) : "",
    next: [],
    provenance: { tool: toolId, tool_version: job.tool_version, params: job.params, inputs: job.inputs, data_release: "current", target: { kind: "connected", label }, wall_seconds: Math.round(wall * 10) / 10 },
  };
}
