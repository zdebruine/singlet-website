/**
 * Render rules. Numbers marked "measured" come from the gallery's benchmark on the reference laptop (Intel i7-1185G7, Iris Xe
 * integrated graphics, 16 GB, Chrome); docs/plot-renderer.md records the runs. The others are readability caps.
 */
export const LIMITS = {
  /** Colored levels per categorical field; further levels fold into "Other" (legend shows them on demand). */
  categories: 10,
  /** Legend rows before "+N more". */
  legendRows: 12,
  /** Direct text labels per panel (top hits only, collision-avoided). */
  labels: 14,
  /** Facets per layout before the template asks for a narrower filter. */
  facets: 12,
  /** Groups on a categorical axis (dot plot, violin, bars) before the rest fold into Other. */
  axisGroups: 24,
  /** Genes on a dot plot / rows on a heatmap. */
  axisGenes: 60,
  heatmapRows: 200,

  /** measured: points drawn as SVG circles still pan at 60 fps; above this a points layer goes to WebGL (or canvas). */
  svgPoints: 4_000,
  /** measured: SVG marks (rects, circles, paths) a non-point template may emit before it switches to a raster image. */
  svgMarks: 8_000,
  /** Points exported as vector circles; above this the points layer is embedded as a 600 dpi raster inside the SVG/PDF. */
  vectorExportPoints: 20_000,
  /**
   * measured: points WebGL draws inside one 60 fps frame on integrated graphics (1M points: 12.6 ms; 2M: 52 ms). Above this a pan
   * or zoom draws every k-th point and the full set returns when the gesture ends.
   */
  glInteractive: 1_000_000,
  /** Same rule for the canvas 2D fallback (no WebGL), whose software raster is far slower than the GPU. */
  canvasInteractive: 100_000,
  /** Points above which a scatter's markers shrink to 1 px and fade so density stays visible. */
  overplot: 50_000,
} as const;

/** Point radius (px) and opacity by count: larger, opaque markers for small sets, fine translucent ones for big ones. */
export function pointStyle(n: number): { r: number; alpha: number } {
  if (n <= 2_000) return { r: 3, alpha: 0.9 };
  if (n <= 10_000) return { r: 2.2, alpha: 0.85 };
  if (n <= LIMITS.overplot) return { r: 1.6, alpha: 0.75 };
  if (n <= 500_000) return { r: 1.1, alpha: 0.6 };
  return { r: 0.8, alpha: 0.45 };
}

/** Time and memory budgets per template, enforced by src/plot/plot.test.ts (CI, scaled by machineSlowdown) and the gallery benchmark (browser). */
export const BUDGETS = {
  /** Scene build (layout, scales, labels, marks) in Node, per template, on the gallery's example tables. ms. */
  sceneMs: 120,
  /** Scene build for a 1M-point embedding (points layer only; no per-point marks). ms. */
  sceneMillionMs: 400,
  /** Extra heap a 1M-point scene may hold (typed arrays for coordinates, colors, order). MB. */
  sceneMillionMB: 64,
  /** SVG export of each example template. ms. */
  svgExportMs: 250,
} as const;

/**
 * Machine-speed calibration for the CI gate. Budgets above are for the reference laptop when idle; a shared CI runner or a busy
 * laptop can be several times slower without anything having regressed. The test times `refWork` (sort 200k doubles) and scales
 * every time budget by max(1, measured / REF_WORK_MS), so the gate catches algorithmic regressions rather than a noisy machine.
 */
export const REF_WORK_MS = 15;
export function refWork(): number {
  const a = new Float64Array(200_000);
  for (let i = 0; i < a.length; i++) a[i] = (Math.sin(i * 12.9898) * 43758.5453) % 1;
  a.sort();
  return a[100];
}
/** Best-of-five slowdown factor versus the reference laptop (at least 1). */
export function machineSlowdown(): number {
  let best = Infinity;
  for (let r = 0; r < 5; r++) { const t = performance.now(); refWork(); best = Math.min(best, performance.now() - t); }
  return Math.max(1, best / REF_WORK_MS);
}
