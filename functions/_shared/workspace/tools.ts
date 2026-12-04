/**
 * The workspace's tool library: one spec per capability, in the shape of the workspace interfaces (tool spec draft 0).
 *
 * Chat never runs code. A request is mapped to one tool here and its `params` are filled and checked against the tool's JSON Schema;
 * the compute target (the browser, or an instance the user connects) runs the tool's kernel. Each spec carries a cost model used to
 * say where a job can run, a methods template filled from recorded values (no model writes methods text) and the plot templates its
 * output feeds. Shared by the Functions (chat routing) and the site (planning, running, rendering).
 */

export type Target = "browser" | "connected";

export interface JsonSchemaProp {
  type: "integer" | "number" | "string" | "boolean" | "array";
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
  default?: unknown;
  description?: string;
  items?: { type: "string"; pattern?: string };
  maxItems?: number;
}

export interface ToolSpec {
  spec_version: 0;
  id: string;
  version: string;
  title: string;
  /** One line the chat model reads to pick the tool, and the site shows. */
  question: string;
  entry: { targets: Target[] };
  params: { type: "object"; properties: Record<string, JsonSchemaProp> };
  /** What the tool reads: a group set of two named groups, the cells of one group, or an earlier result table. */
  inputs: { kind: "group_set" | "cells" | "table"; min_groups?: number; table_from?: string };
  outputs: Record<string, { type: "table" | "figure"; columns?: string[] }>;
  cost: {
    /** expressions in cells, genes, groups, samples */
    mem_gb?: string;
    seconds?: { browser?: string; cpu?: string };
    browser_max_cells?: number;
  };
  methods: string;
  plots: string[];
  evidence: { status: "draft" | "gated" | "approved"; page: string | null };
  /** words that send a request to this tool without a model call */
  keywords: RegExp[];
}

export const TOOLS: ToolSpec[] = [
  {
    spec_version: 0,
    id: "de.pseudobulk",
    version: "0.1.0",
    title: "Differential expression between two groups",
    question: "Which genes differ between the two groups of cells?",
    entry: { targets: ["browser", "connected"] },
    params: {
      type: "object",
      properties: {
        max_cells_per_group: { type: "integer", minimum: 50, maximum: 5000, default: 1500, description: "cells drawn from each group" },
        max_cells_per_sample: { type: "integer", minimum: 10, maximum: 2000, default: 250, description: "cells drawn from each sample, so many samples contribute" },
        min_count: { type: "integer", minimum: 1, maximum: 1000, default: 10, description: "minimum total count of a gene over all samples" },
      },
    },
    inputs: { kind: "group_set", min_groups: 2 },
    outputs: { table: { type: "table", columns: ["gene", "gene_id", "log2fc", "t", "p", "padj", "mean_a", "mean_b"] } },
    cost: { mem_gb: "0.2 + 2e-5 * cells", seconds: { browser: "4 + 6e-3 * cells", cpu: "5 + 3e-3 * cells" }, browser_max_cells: 10000 },
    methods:
      "Cells were drawn from the singlet.bio atlas (cell index {index_version}): {n_cells_a} cells of {group_a} from {n_rep_a} samples and {n_cells_b} cells of {group_b} from {n_rep_b} samples, at most {max_cells_per_sample} per sample. Gene counts (spliced plus unspliced) were summed per sample into pseudobulk profiles. Genes with fewer than {min_count} counts over all samples were removed, leaving {n_genes} genes. Profiles were scaled to log2 counts per million with a pseudocount of 1, each gene was compared between groups with Welch's t-test, and p-values were adjusted by the Benjamini-Hochberg method. Computed {target_phrase} with the workspace tool de.pseudobulk {version}.",
    plots: ["volcano"],
    evidence: { status: "draft", page: null },
    keywords: [/\bdiff(erential(ly)?)?\b/i, /\bDE\b/, /\bDEGs?\b/, /\bup-?regulated\b/i, /\bdown-?regulated\b/i, /\bgenes? (that )?(differ|change)/i, /\bcompare (the )?(two )?groups\b/i, /\bmarkers? between\b/i],
  },
  {
    spec_version: 0,
    id: "plot.volcano",
    version: "0.1.0",
    title: "Volcano plot of a differential expression table",
    question: "Redraw the volcano plot with other thresholds or labels.",
    entry: { targets: ["browser"] },
    params: {
      type: "object",
      properties: {
        padj_max: { type: "number", minimum: 0, maximum: 1, default: 0.05, description: "adjusted p-value cut" },
        lfc_min: { type: "number", minimum: 0, maximum: 20, default: 1, description: "absolute log2 fold change cut" },
        label_top: { type: "integer", minimum: 0, maximum: 50, default: 12, description: "genes labelled" },
      },
    },
    inputs: { kind: "table", table_from: "de.pseudobulk" },
    outputs: { figure: { type: "figure" } },
    cost: { seconds: { browser: "0.2" }, browser_max_cells: Infinity },
    methods: "Genes with an adjusted p-value below {padj_max} and an absolute log2 fold change above {lfc_min} are colored; the {label_top} genes with the smallest adjusted p-values are labelled.",
    plots: ["volcano"],
    evidence: { status: "draft", page: null },
    keywords: [/\bvolcano\b/i, /\bthreshold\b/i, /\blabel (the )?top\b/i],
  },
  {
    spec_version: 0,
    id: "cells.composition",
    version: "0.1.0",
    title: "Composition of each group",
    question: "What are the groups made of: cell types, tissues, diseases, sex, ancestry or studies?",
    entry: { targets: ["browser"] },
    params: {
      type: "object",
      properties: {
        field: { type: "string", enum: ["cell_type", "tissue", "disease", "sex", "ancestry", "study"], default: "cell_type" },
        top: { type: "integer", minimum: 3, maximum: 25, default: 10 },
      },
    },
    inputs: { kind: "group_set", min_groups: 1 },
    outputs: { table: { type: "table", columns: ["group", "value", "cells", "share"] } },
    cost: { seconds: { browser: "1" }, browser_max_cells: Infinity },
    methods: "Cell counts per {field_name} were read from the singlet.bio cell index for each group; the {top} largest values are shown as shares of each group's cells.",
    plots: ["stacked_bar"],
    evidence: { status: "draft", page: null },
    keywords: [/\bcompos(ition|ed)\b/i, /\bbreak ?down\b/i, /\bproportions?\b/i, /\bmade (up )?of\b/i, /\bwhich cell types\b/i, /\bshares?\b/i],
  },
  {
    spec_version: 0,
    id: "cells.summary",
    version: "0.1.0",
    title: "Per-gene summary of a group's cells",
    question: "Which genes are highest in these cells, and in what fraction of them?",
    entry: { targets: ["connected"] },
    params: {
      type: "object",
      properties: {
        top_n: { type: "integer", minimum: 1, maximum: 500, default: 25 },
        genes: { type: "array", maxItems: 200, items: { type: "string", pattern: "^[A-Za-z0-9._-]{1,32}$" }, default: [] },
      },
    },
    inputs: { kind: "cells" },
    outputs: { gene_summary: { type: "table", columns: ["gene", "gene_id", "mean", "frac_expressing"] } },
    cost: { mem_gb: "0.35 + 5e-5 * cells", seconds: { cpu: "5 + 3e-3 * cells" } },
    methods: "Per-gene mean UMI count and the fraction of cells with at least one UMI were computed over {n_cells} cells from {n_samples} sample(s) read from the public singlet.bio atlas.",
    plots: ["top_genes_dot"],
    evidence: { status: "draft", page: null },
    keywords: [/\btop genes\b/i, /\bhighest(ly)? expressed\b/i, /\bgene summary\b/i, /\bfraction expressing\b/i],
  },
];

export const toolById = (id: string): ToolSpec | undefined => TOOLS.find((t) => t.id === id);

// ── params ──────────────────────────────────────────────────────────────────

export type Params = Record<string, unknown>;

/** Defaults filled, unknown keys dropped, every value checked; `errors` lists what was wrong (the value is then the default). */
export function checkParams(tool: ToolSpec, raw: unknown): { params: Params; errors: string[] } {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Params = {};
  const errors: string[] = [];
  for (const [k, p] of Object.entries(tool.params.properties)) {
    const v = src[k];
    if (v === undefined || v === null || v === "") {
      if (p.default !== undefined) out[k] = p.default;
      continue;
    }
    const bad = (why: string) => {
      errors.push(`${k}: ${why}`);
      if (p.default !== undefined) out[k] = p.default;
    };
    if (p.type === "integer" || p.type === "number") {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) {
        bad("not a number");
        continue;
      }
      const x = p.type === "integer" ? Math.round(n) : n;
      if (p.minimum !== undefined && x < p.minimum) bad(`below ${p.minimum}`);
      else if (p.maximum !== undefined && x > p.maximum) bad(`above ${p.maximum}`);
      else out[k] = x;
    } else if (p.type === "string") {
      const s = String(v);
      if (p.enum && !p.enum.includes(s)) bad(`one of ${p.enum.join(", ")}`);
      else out[k] = s;
    } else if (p.type === "boolean") out[k] = v === true || v === "true";
    else if (p.type === "array") {
      const arr = Array.isArray(v) ? v.map(String) : String(v).split(/[,\s]+/).filter(Boolean);
      const re = p.items?.pattern ? new RegExp(p.items.pattern) : null;
      const okv = arr.filter((s) => !re || re.test(s)).slice(0, p.maxItems ?? 100);
      if (okv.length < arr.length) errors.push(`${k}: some values were not accepted`);
      out[k] = okv;
    }
  }
  return { params: out, errors };
}

// ── cost and placement ──────────────────────────────────────────────────────

/** A cost expression over cells, genes, groups and samples: numbers, those names, + - * / and parentheses only. */
export function evalCost(expr: string | undefined, vars: { cells: number; genes?: number; groups?: number; samples?: number }): number | null {
  if (!expr) return null;
  if (!/^[\d.eE+\-*/() a-z_]*$/.test(expr)) return null;
  const tokens = expr.match(/\d+(\.\d+)?([eE][+-]?\d+)?|[a-z_]+|[+\-*/()]/g) ?? [];
  let i = 0;
  const v: Record<string, number> = { cells: vars.cells, genes: vars.genes ?? 30000, groups: vars.groups ?? 2, samples: vars.samples ?? 10 };
  const atom = (): number => {
    const t = tokens[i++];
    if (t === "(") {
      const x = sum();
      i++;
      return x;
    }
    if (t === "-") return -atom();
    if (t !== undefined && /^[a-z_]+$/.test(t)) return v[t] ?? NaN;
    return Number(t);
  };
  const prod = (): number => {
    let x = atom();
    while (tokens[i] === "*" || tokens[i] === "/") x = tokens[i++] === "*" ? x * atom() : x / atom();
    return x;
  };
  const sum = (): number => {
    let x = prod();
    while (tokens[i] === "+" || tokens[i] === "-") x = tokens[i++] === "+" ? x + prod() : x - prod();
    return x;
  };
  const x = sum();
  return Number.isFinite(x) ? x : null;
}

export interface TargetInfo {
  kind: Target;
  label: string;
  /** tools installed, as "id@version" or "id" */
  tools: string[];
  mem_gb: number | null;
  cores: number | null;
  connected: boolean;
  id?: string;
}

export interface Placement {
  runs: boolean;
  target: TargetInfo | null;
  seconds: number | null;
  mem_gb: number | null;
  /** present when the job was estimated but cannot run anywhere attached */
  advice?: { fits: false; need: Record<string, number>; have: Record<string, number | null>; options: string[] };
  why: string;
}

const hasTool = (t: TargetInfo, tool: ToolSpec) => t.tools.some((x) => x === tool.id || x === `${tool.id}@${tool.version}` || x.startsWith(`${tool.id}@`));

/** Where a job of `cells` cells can run: the browser when the tool has a browser kernel and the cells fit, else a connected target. */
export function place(tool: ToolSpec, cells: number, targets: TargetInfo[], prefer?: Target): Placement {
  const mem = evalCost(tool.cost.mem_gb, { cells });
  const browser = targets.find((t) => t.kind === "browser");
  const connected = targets.filter((t) => t.kind === "connected" && t.connected && hasTool(t, tool));
  const browserFits = !!browser && tool.entry.targets.includes("browser") && cells <= (tool.cost.browser_max_cells ?? 0) && hasTool(browser, tool);
  const conn = connected.find((t) => t.mem_gb === null || mem === null || t.mem_gb >= mem) ?? null;
  const pick = (t: TargetInfo, kind: "browser" | "cpu"): Placement => ({
    runs: true,
    target: t,
    seconds: evalCost(tool.cost.seconds?.[kind] ?? tool.cost.seconds?.cpu, { cells }),
    mem_gb: mem,
    why: t.kind === "browser" ? "Runs in this browser." : `Runs on ${t.label}.`,
  });
  if (prefer === "connected" && conn && tool.entry.targets.includes("connected")) return pick(conn, "cpu");
  if (browserFits) return pick(browser!, "browser");
  if (conn && tool.entry.targets.includes("connected")) return pick(conn, "cpu");
  const options: string[] = [];
  if (tool.entry.targets.includes("browser") && tool.cost.browser_max_cells && cells > tool.cost.browser_max_cells)
    options.push(`use at most ${tool.cost.browser_max_cells.toLocaleString("en-US")} cells to run it in this browser`);
  if (tool.entry.targets.includes("connected")) options.push(connected.length ? "connect an instance with more memory" : "connect a machine with `singlet connect`");
  return {
    runs: false,
    target: null,
    seconds: null,
    mem_gb: mem,
    advice: { fits: false, need: { cells, ...(mem !== null ? { mem_gb: Math.round(mem * 10) / 10 } : {}) }, have: { browser_max_cells: tool.cost.browser_max_cells ?? null, connected: connected.length }, options },
    why: !tool.entry.targets.includes("browser") ? "This tool runs on a connected machine only." : "Too many cells for this browser.",
  };
}

// ── methods ─────────────────────────────────────────────────────────────────

/** The tool's methods template with every {slot} filled from recorded values; a slot with no value stays visible as [slot]. */
export function fillMethods(tool: ToolSpec, values: Record<string, unknown>): string {
  return tool.methods.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = k === "version" ? tool.version : values[k];
    if (v === undefined || v === null || v === "") return `[${k}]`;
    return typeof v === "number" ? (Number.isInteger(v) ? v.toLocaleString("en-US") : String(v)) : String(v);
  });
}

/** What the chat model reads: id, question and the parameter schema of each tool. */
export function registryForModel(): { id: string; question: string; params: ToolSpec["params"] }[] {
  return TOOLS.map((t) => ({ id: t.id, question: t.question, params: t.params }));
}
