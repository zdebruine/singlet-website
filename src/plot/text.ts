/**
 * Text measurement and collision-avoided labels. Widths come from Helvetica's metrics (the PDF base font and the export fallback),
 * which run within a few percent of IBM Plex Sans, so layout is identical in the browser, in Node tests and in exports.
 */
// prettier-ignore
const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];

export function textWidth(s: string, size: number, weight = 400): number {
  let w = 0;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); w += c >= 32 && c <= 126 ? W[c - 32] : 556; }
  return (w / 1000) * size * (weight >= 600 ? 1.06 : 1) * 1.03; // Plex runs ~3% wider than Helvetica
}

export function truncate(s: string, size: number, maxW: number): string {
  if (textWidth(s, size) <= maxW) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (textWidth(s.slice(0, mid) + "…", size) <= maxW) lo = mid; else hi = mid - 1; }
  return lo > 0 ? s.slice(0, lo).trimEnd() + "…" : "…";
}

/** Break a title into at most `maxLines` lines that fit `maxW`. */
export function wrap(s: string, size: number, maxW: number, maxLines = 2): string[] {
  const words = s.split(/\s+/); const lines: string[] = []; let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (textWidth(t, size) <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines) lines[maxLines - 1] = truncate(lines[maxLines - 1] + (words.join(" ").length > lines.join(" ").length ? " …" : ""), size, maxW);
  return lines;
}

export interface Box { x: number; y: number; w: number; h: number }
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface LabelAnchor { x: number; y: number; text: string; r?: number; key?: string }
export interface PlacedLabel { x: number; y: number; text: string; anchor: "start" | "middle" | "end"; box: Box; leader?: [number, number, number, number]; key?: string }

/**
 * Greedy placement in priority order (callers sort anchors most important first). Each label tries eight positions around its
 * point, then the same ring further out with a leader line; a label that fits nowhere is dropped rather than drawn over another.
 * `obstacles` are boxes labels must avoid (legend, other text); `bounds` keeps labels inside the plot.
 */
export function placeLabels(anchors: LabelAnchor[], size: number, bounds: Box, obstacles: Box[] = [], max = Infinity): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const taken: Box[] = [...obstacles];
  const h = size * 1.15;
  for (const a of anchors) {
    if (placed.length >= max) break;
    const w = textWidth(a.text, size);
    const r = (a.r ?? 2) + 2;
    let done = false;
    for (const ring of [0, 1, 2]) {
      const d = r + ring * (h * 1.2);
      const cands: [number, number, "start" | "middle" | "end"][] = [
        [a.x + d, a.y + h * 0.35, "start"], [a.x - d, a.y + h * 0.35, "end"],
        [a.x, a.y - d - 1, "middle"], [a.x, a.y + d + h * 0.8, "middle"],
        [a.x + d * 0.75, a.y - d * 0.75, "start"], [a.x - d * 0.75, a.y - d * 0.75, "end"],
        [a.x + d * 0.75, a.y + d * 0.75 + h * 0.6, "start"], [a.x - d * 0.75, a.y + d * 0.75 + h * 0.6, "end"],
      ];
      for (const [x, y, anchor] of cands) {
        const bx = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
        const box = { x: bx - 1, y: y - h * 0.82, w: w + 2, h };
        if (box.x < bounds.x || box.y < bounds.y || box.x + box.w > bounds.x + bounds.w || box.y + box.h > bounds.y + bounds.h) continue;
        if (taken.some((t) => overlaps(t, box))) continue;
        const lbl: PlacedLabel = { x, y, text: a.text, anchor, box, key: a.key };
        if (ring > 0) {
          const ex = anchor === "start" ? box.x : anchor === "end" ? box.x + box.w : x;
          const ey = Math.max(box.y, Math.min(a.y, box.y + box.h));
          lbl.leader = [a.x, a.y, ex, ey];
        }
        placed.push(lbl); taken.push(box); done = true; break;
      }
      if (done) break;
    }
  }
  return placed;
}

/** Thin out tick labels on a categorical axis so they never overlap (keeps every k-th). */
export function tickStride(labels: string[], size: number, step: number, rotated = false): number {
  const need = rotated ? size * 1.3 : Math.max(...labels.map((l) => textWidth(l, size)), 1) + 6;
  return Math.max(1, Math.ceil(need / Math.max(step, 1)));
}
