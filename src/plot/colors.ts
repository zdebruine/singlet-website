import type { PlotTheme } from "./theme";
import { LIMITS } from "./limits";

export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const h = hex.replace("#", "");
  const v = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
export const rgbToHex = ([r, g, b]: RGB) => "#" + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");

// Interpolate in linear-light RGB so ramps stay even in lightness.
const toLin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const toSrgb = (l: number) => 255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055);

/** A sampled ramp: 256 RGB entries, so per-point lookups cost one index. */
export function rampLUT(stops: string[]): Uint8Array {
  const lin = stops.map((s) => hexToRgb(s).map(toLin));
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = Math.round(toSrgb(lin[k][c] * (1 - f) + lin[k + 1][c] * f));
  }
  return lut;
}
export const lutHex = (lut: Uint8Array, t: number) => { const i = Math.round(Math.max(0, Math.min(1, t)) * 255) * 3; return rgbToHex([lut[i], lut[i + 1], lut[i + 2]]); };

/**
 * Session-wide category colors. A level keeps its slot for the whole session, in every panel, whatever filters change: color follows
 * the entity, never its rank. Slots are handed out in order of first appearance (callers pass levels most-frequent first), and a field
 * holds at most LIMITS.categories colored levels; the rest share the "Other" color.
 */
class CategoryColorRegistry {
  private slots = new Map<string, Map<string, number>>();
  private storageKey = "singlet.plot.category-colors.v1";
  constructor() {
    try {
      const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(this.storageKey) : null;
      if (raw) for (const [f, m] of Object.entries(JSON.parse(raw) as Record<string, Record<string, number>>)) this.slots.set(f, new Map(Object.entries(m)));
    } catch { /* storage unavailable: colors still stable within the page */ }
  }
  /** Slot index for each level (-1 = Other). `levels` most frequent first. */
  assign(field: string, levels: string[]): number[] {
    let m = this.slots.get(field);
    if (!m) { m = new Map(); this.slots.set(field, m); }
    let changed = false;
    for (const l of levels) {
      if (m.has(l)) continue;
      const used = new Set(m.values());
      if (used.size >= LIMITS.categories) break;
      let s = 0;
      while (used.has(s)) s++;
      m.set(l, s);
      changed = true;
    }
    if (changed) this.persist();
    return levels.map((l) => m!.get(l) ?? -1);
  }
  slotOf(field: string, level: string): number { return this.slots.get(field)?.get(level) ?? -1; }
  reset(field?: string) { if (field) this.slots.delete(field); else this.slots.clear(); this.persist(); }
  private persist() {
    try {
      const o: Record<string, Record<string, number>> = {};
      for (const [f, m] of this.slots) o[f] = Object.fromEntries(m);
      sessionStorage.setItem(this.storageKey, JSON.stringify(o));
    } catch { /* ignore */ }
  }
}
export const categoryColors = new CategoryColorRegistry();

export const slotColor = (theme: PlotTheme, slot: number) => (slot < 0 ? theme.other : theme.categorical[slot % theme.categorical.length]);

/** Colors for a categorical field's levels (most frequent first), plus which levels fold into Other. */
export function categoricalScale(theme: PlotTheme, field: string, levelsByFreq: string[]) {
  const slots = categoryColors.assign(field, levelsByFreq);
  const colors = slots.map((s) => slotColor(theme, s));
  return { slots, colors, folded: levelsByFreq.filter((_, i) => slots[i] < 0) };
}

/** Relative luminance-based ink choice for text drawn on a filled color. */
export function inkOn(hex: string, theme: PlotTheme): string {
  const [r, g, b] = hexToRgb(hex).map(toLin);
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.36 ? "#0F1F1D" : theme.mode === "dark" ? "#E6EEEC" : "#FFFFFF";
}
