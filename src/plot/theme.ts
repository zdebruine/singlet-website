/**
 * Plot themes. Every color a plot draws comes from here, as plain hex, so the same scene renders on screen, in SVG and in PDF.
 * The values follow src/styles/tokens.css (teal #0E8C7E stays the brand color in light mode).
 *
 * Categorical slots were ordered with the dataviz palette validator (adjacent pairs, both modes): worst adjacent CVD ΔE 15.5 light,
 * 13.2 dark; normal-vision ΔE ≥ 17 in both. Under all-pairs (scatter) only the first three slots clear the floors, so scatter plots
 * carry direct labels at group centroids as the secondary encoding, and three light slots under 3:1 contrast get the same relief.
 */
export type ThemeMode = "light" | "dark";

export interface PlotTheme {
  mode: ThemeMode;
  bg: string; // plot surface
  ink: string; // primary text
  ink2: string; // secondary text
  muted: string; // ticks, captions
  grid: string; // recessive grid lines
  axis: string; // axis lines
  accent: string; // brand teal: selection, single-series marks
  categorical: string[];
  other: string; // folded "Other" level, non-significant points
  seq: string[]; // one-hue ramp, near-surface → strong
  div: [string, string, string]; // low pole, neutral midpoint, high pole
  up: string; // positive change (diverging high pole)
  down: string; // negative change (diverging low pole)
  dim: number; // alpha for de-emphasized marks
  font: string;
  mono: string;
}

const FONT = '"IBM Plex Sans", Helvetica, Arial, sans-serif';
const MONO = '"IBM Plex Mono", Menlo, Consolas, monospace';

export const LIGHT: PlotTheme = {
  mode: "light",
  bg: "#FFFFFF",
  ink: "#0F1F1D",
  ink2: "#2B3F3C",
  muted: "#5B6B68",
  grid: "#E9EFED",
  axis: "#93A5A1",
  accent: "#0E8C7E",
  categorical: ["#0E8C7E", "#eda100", "#2a78d6", "#eb6834", "#a05195", "#008300", "#56b4e9", "#e34948", "#6250d6", "#e87ba4"],
  other: "#B5C1BE",
  seq: ["#E3ECEA", "#A9DCD3", "#3FAE9F", "#0B7A6E", "#0A5A52", "#062E2A"],
  div: ["#2a78d6", "#D5DCDA", "#d95926"],
  up: "#d95926",
  down: "#2a78d6",
  dim: 0.16,
  font: FONT,
  mono: MONO,
};

export const DARK: PlotTheme = {
  mode: "dark",
  bg: "#15201E",
  ink: "#E6EEEC",
  ink2: "#C5D2CF",
  muted: "#93A5A1",
  grid: "#20302D",
  axis: "#4A5F5B",
  accent: "#2EBFAE",
  categorical: ["#1fa293", "#c98500", "#3987e5", "#d95926", "#b862a8", "#0ca30c", "#3a92c6", "#e66767", "#9085e9", "#d55181"],
  other: "#4F625E",
  seq: ["#24332F", "#1E5A52", "#1F8A7C", "#2EBFAE", "#8FE0D5", "#E2FAF6"],
  div: ["#3987e5", "#3B4B48", "#e8743e"],
  up: "#e8743e",
  down: "#3987e5",
  dim: 0.14,
  font: FONT,
  mono: MONO,
};

export const themeFor = (mode: ThemeMode): PlotTheme => (mode === "dark" ? DARK : LIGHT);

/** Type scale (px at 1x). Small, consistent sizes keep panels readable at journal widths too. */
export const TYPE = { title: 13, subtitle: 11, label: 11, tick: 10, small: 9, annot: 10 } as const;

/** Spacing for every template: plot margins grow only for axis labels and legends, never per template. */
export const SPACE = { pad: 10, tickLen: 4, tickPad: 3, titleGap: 6, legendGap: 12, legendRow: 16, legendSwatch: 9 } as const;

/** Journal column widths in millimetres (Nature / Cell / Science style figures). */
export const JOURNAL_MM = { single: 89, onehalf: 120, double: 183 } as const;
export const MM_TO_PT = 72 / 25.4;

export function prefersDark(): boolean {
  if (typeof document !== "undefined") {
    const t = document.documentElement.getAttribute("data-theme");
    if (t === "dark") return true;
    if (t === "light") return false;
  }
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
}
