/**
 * Workspace plot renderer: one entry point for the hosts that draw plots (the workspace, the gallery). docs/plot-renderer.md has the
 * spec decision, the measured limits and how the pieces fit.
 */
export { PlotView, useThemeMode, type PlotViewProps } from "./PlotView";
export { TEMPLATES, parseSpec, safeParseSpec, toTemplate, instantiate, type PlotSpec, type PanelsSpec, type AnySpec, type ViewState, type FieldRef, type SavedTemplate, type TemplateName } from "./spec";
export { fromRows, fromBinary, type Table, type Column, type BinaryManifest, type Filter } from "./table";
export { LinkBus, lassoSelect, boxSelect, selectionMask, type CellSelection } from "./interact";
export { buildFrame, composePanels, DEFAULT_SIZE } from "./templates";
export { LIGHT, DARK, themeFor, JOURNAL_MM, type PlotTheme, type ThemeMode } from "./theme";
export { categoryColors } from "./colors";
export { LIMITS, BUDGETS } from "./limits";
export type { Frame } from "./scene";
