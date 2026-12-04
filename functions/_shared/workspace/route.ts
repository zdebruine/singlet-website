/**
 * Map one chat message to one library tool and its params. Rules first (free, deterministic); the model only when the rules place
 * nothing, and then only to choose among the tools and fill their schema. A request no tool covers is answered plainly and logged.
 */
import { checkParams, registryForModel, toolById, TOOLS, type Params } from "./tools";

export interface RouteContext {
  groups: string[];
  /** tool ids that already have a result in this workspace */
  results: string[];
}

export type Routed =
  | { kind: "tool"; tool: string; params: Params; source: "rules" | "model"; errors: string[]; note?: string }
  | { kind: "unsupported"; message: string; source: "rules" | "model" }
  | { kind: "help"; message: string };

/** Things people ask for that the library does not do yet, with the plain reason. */
const NOT_YET: [RegExp, string][] = [
  [/\bumap\b|\bt-?sne\b|\bembedding\b/i, "Embeddings (UMAP, t-SNE) are not in the workspace library yet."],
  [/\bcluster(ing|s)?\b|\bleiden\b|\blouvain\b/i, "Clustering is not in the workspace library yet."],
  [/\bgsea\b|\benrichment\b|\bpathways?\b|\bgene ?sets?\b/i, "Gene-set enrichment is not in the workspace library yet."],
  [/\btrajector(y|ies)\b|\bpseudotime\b|\bvelocity\b/i, "Trajectory and velocity analysis are not in the workspace library yet."],
  [/\bcell-?cell communication\b|\bligand\b|\breceptor\b/i, "Cell-cell communication is not in the workspace library yet."],
  [/\bnmf\b|\bpca\b|\bfactori[sz]ation\b/i, "Factorization (PCA, NMF) is not in the workspace library yet."],
  [/\bpython\b|\bcode\b|\bscript\b|\bshell\b|\brun this\b/i, "The workspace runs library tools only; it does not run code."],
];

const num = (s: string | undefined): number | undefined => (s === undefined ? undefined : Number(s.replace(/,/g, "")));

/** Params named in the words: "padj 0.01", "log2fc 0.5", "label 20", "2000 cells", "300 per sample". */
export function paramsFromText(tool: string, text: string): Params {
  const t = text.toLowerCase();
  const out: Params = {};
  if (tool === "plot.volcano" || tool === "de.pseudobulk") {
    const p = /(?:padj|fdr|q|adjusted p(?:-value)?|p)\s*(?:<|<=|below|under|of|=)?\s*(0?\.\d+|1e-\d+)/.exec(t);
    if (p) out.padj_max = Number(p[1]);
    const l = /(?:log2 ?fc|lfc|fold change|log fold change)\s*(?:>|>=|above|over|of|=)?\s*(\d+(?:\.\d+)?)/.exec(t);
    if (l) out.lfc_min = Number(l[1]);
    const k = /(?:label|top)\s*(\d{1,2})\b/.exec(t);
    if (k) out.label_top = Number(k[1]);
  }
  if (tool === "de.pseudobulk") {
    const c = /(\d[\d,]*)\s*cells(?! per sample)/.exec(t);
    if (c) out.max_cells_per_group = num(c[1]);
    const s = /(\d[\d,]*)\s*(?:cells )?per sample/.exec(t);
    if (s) out.max_cells_per_sample = num(s[1]);
  }
  if (tool === "cells.composition") {
    if (/\btissue/.test(t)) out.field = "tissue";
    else if (/\bdisease/.test(t)) out.field = "disease";
    else if (/\bsex\b|\bfemale|\bmale/.test(t)) out.field = "sex";
    else if (/\bancestr/.test(t)) out.field = "ancestry";
    else if (/\bstud(y|ies)\b/.test(t)) out.field = "study";
    else out.field = "cell_type";
    const k = /\btop\s*(\d{1,2})\b/.exec(t);
    if (k) out.top = Number(k[1]);
  }
  if (tool === "cells.summary") {
    const k = /\btop\s*(\d{1,3})\b/.exec(t);
    if (k) out.top_n = Number(k[1]);
  }
  return out;
}

export function routeByRules(text: string, ctx: RouteContext): Routed | null {
  const t = text.trim();
  if (!t) return { kind: "help", message: helpText() };
  if (/^(help|\?|what can you do\??)$/i.test(t)) return { kind: "help", message: helpText() };
  for (const [re, why] of NOT_YET) if (re.test(t)) return { kind: "unsupported", message: `${why} The request is logged so the library can grow where people need it.`, source: "rules" };
  const hits = TOOLS.filter((tool) => tool.keywords.some((re) => re.test(t)));
  let id: string | null = null;
  if (hits.some((h) => h.id === "plot.volcano") && (ctx.results.includes("de.pseudobulk") || !hits.some((h) => h.id === "de.pseudobulk"))) {
    // "volcano" redraws an existing table; with none yet, run the test (its default plot is the volcano)
    id = ctx.results.includes("de.pseudobulk") ? "plot.volcano" : "de.pseudobulk";
  } else if (hits.length) id = hits[0].id;
  if (!id) return null;
  const tool = toolById(id)!;
  const { params, errors } = checkParams(tool, paramsFromText(id, t));
  return { kind: "tool", tool: id, params, source: "rules", errors };
}

export function helpText(): string {
  return [
    "I map a request to one tool from the workspace library and fill its settings. Today the library has:",
    ...TOOLS.map((t) => `• ${t.title} (${t.entry.targets.join(" or ")})`),
    "Try “differential expression between my groups”, “volcano with padj 0.01” or “cell type composition”.",
  ].join("\n");
}

// ── the model ───────────────────────────────────────────────────────────────

export const ROUTE_SYSTEM = [
  "You route requests in a single-cell analysis workspace to a fixed library of tools.",
  "Pick at most one tool whose question matches the request and fill its params from the request, using only the properties in that tool's schema.",
  "Leave a param out when the request does not set it. Never invent tools or write code.",
  'Reply {"tool": "<tool id>", "params_json": "<JSON object of params>", "reason": ""}.',
  'When no tool fits, reply {"tool": "", "params_json": "{}", "reason": "<one short sentence on what was asked>"}.',
].join(" ");

export const ROUTE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    tool: { type: "string", enum: [...TOOLS.map((t) => t.id), ""] },
    params_json: { type: "string" },
    reason: { type: "string" },
  },
  required: ["tool", "params_json", "reason"],
};

export function routeUserPrompt(text: string, ctx: RouteContext): string {
  return JSON.stringify({ request: text.slice(0, 600), groups: ctx.groups.slice(0, 6), results: ctx.results.slice(0, 10), tools: registryForModel() });
}

/** The model's answer, checked: an unknown tool is unsupported; params go through the schema like any other. */
export function fromModel(value: unknown, text: string): Routed {
  const v = value && typeof value === "object" ? (value as { tool?: unknown; params_json?: unknown; params?: unknown; reason?: unknown }) : {};
  let modelParams: unknown = v.params;
  if (typeof v.params_json === "string") {
    try {
      modelParams = JSON.parse(v.params_json);
    } catch {
      modelParams = {};
    }
  }
  const tool = typeof v.tool === "string" ? toolById(v.tool) : undefined;
  if (!tool) {
    const reason = typeof v.reason === "string" && v.reason.trim() ? v.reason.trim().slice(0, 200) : `“${text.slice(0, 80)}”`;
    return { kind: "unsupported", message: `The workspace library has no tool for this yet (${reason.replace(/\.$/, "")}). The request is logged so the library can grow where people need it.`, source: "model" };
  }
  const { params, errors } = checkParams(tool, { ...paramsFromText(tool.id, text), ...(modelParams && typeof modelParams === "object" ? (modelParams as object) : {}) });
  return { kind: "tool", tool: tool.id, params, source: "model", errors };
}
