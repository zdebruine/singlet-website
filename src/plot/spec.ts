/**
 * singlet-plot/1: the declarative plot spec a result envelope carries in `plot_specs[]` (docs/plot-renderer.md has the decision).
 *
 * A spec names a template, binds the template's channels to columns of one result table, and carries view state (filters,
 * highlights, search, hidden levels, zoom, selection) that the language model sets first and the user changes afterwards.
 * Channel names and field types follow Vega-Lite (x, y, color, size, …; quantitative / nominal / ordinal) so specs read the same
 * as Vega-Lite and a `custom` spec is a small layered Vega-Lite subset. Template kinds match the forge figure bundle's kinds.
 * Specs are plain JSON: a saved template is a spec whose table and fields are "$slots".
 */
import { z } from "zod";

// zod 3 infers tuples with a rest element under some compiler settings; pin the plain tuple types
const Pair = z.tuple([z.number(), z.number()]) as unknown as z.ZodType<[number, number]>;
const OpenPair = z.tuple([z.number().nullable(), z.number().nullable()]) as unknown as z.ZodType<[number | null, number | null]>;

export const TEMPLATES = [
  "embedding", // cells on a 2D embedding, colored by a category, a number, a gene or a gene-set score
  "trajectory", // embedding plus an ordering (pseudotime) and its path
  "volcano",
  "ma",
  "dotplot",
  "violin", // violin with box
  "heatmap", // with optional row/column clustering
  "composition", // stacked bars of group fractions
  "enrichment", // bar or lollipop of enrichment results
  "line", // lines with ribbons (trends along pseudotime, time, dose)
  "custom", // layered Vega-Lite subset: point, line, bar, area, rule, text
] as const;
export type TemplateName = (typeof TEMPLATES)[number];

const FieldType = z.enum(["quantitative", "nominal", "ordinal"]);
const ScaleSpec = z.object({
  type: z.enum(["linear", "log", "symlog"]).optional(),
  domain: Pair.optional(),
  zero: z.boolean().optional(),
  reverse: z.boolean().optional(),
}).strict();
export const FieldRef = z.object({
  field: z.string().min(1),
  type: FieldType.optional(),
  title: z.string().optional(),
  scale: ScaleSpec.optional(),
  /** Color only: "categorical" (default for nominal), "sequential", "diverging". */
  palette: z.enum(["categorical", "sequential", "diverging"]).optional(),
  /** Category order, top-to-bottom / left-to-right. */
  sort: z.union([z.array(z.string()), z.enum(["count", "alpha", "value", "cluster"])]).optional(),
}).strict();
export type FieldRef = z.infer<typeof FieldRef>;

const Channel = z.enum(["x", "y", "color", "size", "label", "group", "facet", "value", "detail", "error", "order", "path", "tooltip"]);
export type Channel = z.infer<typeof Channel>;

const FilterSpec = z.object({
  field: z.string(),
  oneOf: z.array(z.union([z.string(), z.number()])).optional(),
  exclude: z.array(z.union([z.string(), z.number()])).optional(),
  range: OpenPair.optional(),
}).strict();

export const ViewState = z.object({
  filter: z.array(FilterSpec).optional(),
  /** Emphasize rows: by level of a field, or by id. Everything else dims. */
  highlight: z.union([
    z.object({ field: z.string(), values: z.array(z.union([z.string(), z.number()])) }).strict(),
    z.object({ ids: z.array(z.string()) }).strict(),
  ]).optional(),
  /** Labels to force on (genes, terms, groups), in addition to the template's top hits. */
  labels: z.array(z.string()).optional(),
  search: z.string().optional(),
  /** Levels the user switched off in the legend, per field. */
  hidden: z.record(z.array(z.string())).optional(),
  zoom: z.object({ x: Pair, y: Pair }).strict().optional(),
  selection: z.object({ ids: z.array(z.string()), name: z.string().optional() }).strict().optional(),
}).strict();
export type ViewState = z.infer<typeof ViewState>;

const Size = z.union([z.number().positive(), z.enum(["single", "onehalf", "double"])]);

const LayerSpec = z.object({
  mark: z.enum(["point", "line", "bar", "area", "rule", "text"]),
  encoding: z.record(Channel, FieldRef),
}).strict();

export const PlotSpec = z.object({
  $schema: z.literal("singlet-plot/1").optional(),
  template: z.enum(TEMPLATES),
  title: z.string().max(140).optional(),
  subtitle: z.string().max(200).optional(),
  caption: z.string().max(600).optional(),
  data: z.object({ table: z.string().min(1), ids: z.string().optional() }).strict(),
  encoding: z.record(Channel, FieldRef).default({}),
  /** custom only */
  layers: z.array(LayerSpec).max(6).optional(),
  /** Template options; each template documents and validates its own. */
  options: z.record(z.unknown()).optional(),
  view: ViewState.optional(),
  layout: z.object({ width: Size.optional(), height: z.number().positive().optional(), aspect: z.number().positive().optional() }).strict().optional(),
  provenance: z.object({ source: z.string().optional(), example: z.boolean().optional(), tool: z.string().optional() }).passthrough().optional(),
}).strict();
export type PlotSpec = z.infer<typeof PlotSpec>;

export const PanelsSpec = z.object({
  $schema: z.literal("singlet-plot/1").optional(),
  template: z.literal("panels"),
  title: z.string().max(140).optional(),
  columns: z.number().int().min(1).max(4).default(2),
  panels: z.array(PlotSpec).min(1).max(12),
  /** Linked selection and legend toggles across panels that share a table. */
  link: z.object({ selection: z.boolean().default(true), categories: z.boolean().default(true) }).strict().default({}),
  layout: z.object({ width: Size.optional(), panelHeight: z.number().positive().optional() }).strict().optional(),
}).strict();
export type PanelsSpec = z.infer<typeof PanelsSpec>;

export type AnySpec = PlotSpec | PanelsSpec;

export function parseSpec(input: unknown): AnySpec {
  const o = input as { template?: string };
  return o?.template === "panels" ? PanelsSpec.parse(input) : PlotSpec.parse(input);
}

export function safeParseSpec(input: unknown): { ok: true; spec: AnySpec } | { ok: false; error: string } {
  const o = input as { template?: string };
  const r = o?.template === "panels" ? PanelsSpec.safeParse(input) : PlotSpec.safeParse(input);
  if (r.success) return { ok: true, spec: r.data };
  return { ok: false, error: r.error.issues.map((i) => `${i.path.join(".") || "spec"}: ${i.message}`).join("; ") };
}

/**
 * Thumbs-up: turn a rendered spec into a reusable template. The table becomes "$table", each bound field becomes a "$slot" named
 * after its channel, and one-off view state (zoom, selection, search) is dropped. Highlights and forced labels are kept only by field.
 */
export interface SavedTemplate { name: string; createdAt: string; slots: { slot: string; channel: string; type?: string; example: string }[]; spec: PlotSpec }
export function toTemplate(spec: PlotSpec, name: string): SavedTemplate {
  const s: PlotSpec = JSON.parse(JSON.stringify(spec));
  const slots: SavedTemplate["slots"] = [];
  s.data = { table: "$table" };
  for (const [ch, ref] of Object.entries(s.encoding ?? {})) {
    if (!ref) continue;
    slots.push({ slot: `$${ch}`, channel: ch, type: ref.type, example: ref.field });
    ref.field = `$${ch}`;
  }
  if (s.view) { delete s.view.zoom; delete s.view.selection; delete s.view.search; delete s.view.labels; if (s.view.highlight && "ids" in s.view.highlight) delete s.view.highlight; }
  delete s.provenance;
  return { name, createdAt: new Date().toISOString(), slots, spec: s };
}

/** Fill a saved template's slots: { table: "de_results", x: "log2fc", ... }. Unfilled slots keep the example field. */
export function instantiate(t: SavedTemplate, bind: Record<string, string>): PlotSpec {
  const s: PlotSpec = JSON.parse(JSON.stringify(t.spec));
  s.data = { table: bind.table ?? bind.$table ?? "" };
  for (const sl of t.slots) {
    const ch = sl.channel as Channel;
    const ref = s.encoding[ch];
    if (ref) ref.field = bind[sl.channel] ?? bind[sl.slot] ?? sl.example;
  }
  return PlotSpec.parse(s);
}
