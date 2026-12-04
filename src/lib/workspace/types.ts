/**
 * The objects that cross the workspace's boundaries, in the shape of the workspace interfaces (draft 0): job spec, environment
 * report and result envelope. Plot specs are declarative (a Vega-Lite-like subset) and bound to result tables by name.
 */
import type { Params, Target } from "../../../functions/_shared/workspace/tools";

export interface GroupInput {
  name: string;
  where: unknown;
}

export interface JobSpec {
  job: string;
  tool: string;
  tool_version: string;
  params: Params;
  inputs: { groups?: { type: "group_set"; groups: GroupInput[] }; table?: { type: "table"; from: string } };
  data_release: string;
  resources: { hint: "auto" };
  cache_key: string;
}

export interface EnvReport {
  target: string;
  kind: Target;
  label: string;
  os?: string;
  cores: number | null;
  mem_gb: number | null;
  gpus?: { model: string; mem_gb: number; count: number }[];
  webgpu?: boolean;
  scheduler?: { type: string } | null;
  library: { engine?: string; tools: string[] };
}

export interface PlotSpec {
  template: "volcano" | "stacked_bar" | "top_genes_dot";
  spec_version: 0;
  title: string;
  /** the result artifact the spec reads */
  data: string;
  encoding: Record<string, { field: string; title?: string; transform?: "neglog10" }>;
  params: Record<string, number | string>;
  labels?: Record<string, string>;
}

export interface Artifact {
  name: string;
  kind: "table";
  columns: string[];
  rows: Record<string, string | number>[];
}

export interface ResultEnvelope {
  status: "done" | "failed" | "advice";
  done: string;
  learned: string[];
  caveats: string[];
  artifacts: Artifact[];
  plot_specs: PlotSpec[];
  methods: string;
  next: string[];
  advice?: { fits: false; need: Record<string, number>; have: Record<string, number | null>; options: string[] };
  provenance: {
    tool: string;
    tool_version: string;
    params: Params;
    inputs: unknown;
    data_release: string;
    target: { kind: Target; label: string };
    wall_seconds: number;
    cells?: number;
  };
}

export interface Progress {
  stage: string;
  fraction?: number;
}
