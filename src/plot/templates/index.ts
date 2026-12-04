import type { PlotSpec, PanelsSpec, TemplateName, ViewState } from "../spec";
import type { PlotTheme } from "../theme";
import type { Table } from "../table";
import { emptyFrame, type Frame } from "../scene";
import { type Ctx, type Template } from "./common";
import { embedding } from "./embedding";
import { volcano, ma } from "./de";
import { dotplot, heatmap } from "./grid";
import { violin, composition } from "./distributions";
import { enrichment, line, custom } from "./series";

export const TEMPLATE_FNS: Record<TemplateName, Template> = {
  embedding, trajectory: embedding, volcano, ma, dotplot, violin, heatmap, composition, enrichment, line, custom,
};

/** Default panel size per template (px, before the host resizes it). */
export const DEFAULT_SIZE: Record<TemplateName, [number, number]> = {
  embedding: [620, 460], trajectory: [620, 460], volcano: [560, 440], ma: [560, 420], dotplot: [640, 380], violin: [640, 440],
  heatmap: [600, 560], composition: [620, 400], enrichment: [620, 400], line: [600, 380], custom: [560, 400],
};

export interface RenderInput { spec: PlotSpec; table: Table; theme: PlotTheme; width: number; height: number; view?: ViewState; selected?: Uint8Array | null; forExport?: boolean }

/** Build the scene for one spec. Errors become an empty frame with the message, so one bad spec never breaks a workspace. */
export function buildFrame(inp: RenderInput): Frame {
  const view: ViewState = { ...(inp.spec.view ?? {}), ...(inp.view ?? {}) };
  const ctx: Ctx = { spec: inp.spec, table: inp.table, theme: inp.theme, width: inp.width, height: inp.height, view, selected: inp.selected, forExport: inp.forExport };
  try {
    return TEMPLATE_FNS[inp.spec.template](ctx);
  } catch (e) {
    return emptyFrame(inp.theme, inp.width, inp.height, `Cannot draw this plot: ${(e as Error).message}`);
  }
}

/** Panels laid out on a grid, as one frame (export). Interactive panels render separately and link through a LinkBus. */
export function composePanels(spec: PanelsSpec, frames: Frame[], theme: PlotTheme, width: number, panelH: number): Frame {
  const cols = Math.min(spec.columns, frames.length), rows = Math.ceil(frames.length / cols);
  const gap = 8, titleH = spec.title ? 26 : 0;
  const pw = (width - gap * (cols - 1)) / cols;
  const height = titleH + rows * panelH + (rows - 1) * gap;
  const prims: Frame["prims"] = [{ t: "rect", x: 0, y: 0, w: width, h: height, fill: theme.bg }];
  if (spec.title) prims.push({ t: "text", x: 10, y: 18, text: spec.title, size: 14, fill: theme.ink, weight: 600 });
  frames.forEach((f, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    prims.push({ t: "group", dx: c * (pw + gap), dy: titleH + r * (panelH + gap), clip: { x: 0, y: 0, w: f.width, h: f.height }, children: framePrims(f) });
    // panel letter
    prims.push({ t: "text", x: c * (pw + gap) + 2, y: titleH + r * (panelH + gap) + 12, text: String.fromCharCode(97 + i), size: 13, fill: theme.ink, weight: 700 });
  });
  return { width, height, theme, prims, hits: [], plot: { x: 0, y: 0, w: width, h: height }, alt: frames.map((f) => f.alt).join(" "), notes: frames.flatMap((f) => f.notes) };
}

/** A frame's prims with its points layer folded in as a placeholder group the exporters fill (vector circles or a raster). */
export function framePrims(f: Frame): Frame["prims"] {
  if (!f.points) return f.prims;
  const k = f.underCount ?? f.prims.length;
  return [...f.prims.slice(0, k), { t: "points", layer: f.points, xd: f.xScale!.domain, yd: f.yScale!.domain, plot: f.plot }, ...f.prims.slice(k)];
}

export { buildFrame as render };
