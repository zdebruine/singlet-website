/**
 * Points to pixels without a canvas: anti-aliased discs alpha-blended into an RGBA buffer. Used for exports (a 600 dpi raster of a
 * large points layer inside SVG/PDF), for the canvas fallback, and in Node tests. About 40 ns per small point.
 */
import type { PointsLayer } from "../scene";

export function rasterizePoints(layer: PointsLayer, xd: [number, number], yd: [number, number], w: number, h: number, scale: number, rPx = layer.r): Uint8ClampedArray<ArrayBuffer> {
  const W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(h * scale));
  const out = new Float32Array(W * H * 4); // premultiplied
  const kx = W / (xd[1] - xd[0]), ky = H / (yd[1] - yd[0]);
  const r = Math.max(0.6, rPx * scale), r2 = (r + 0.5) ** 2, ri = Math.ceil(r + 0.5);
  const { x, y, rgba, n } = layer;
  for (let k = 0; k < n; k++) {
    const a0 = rgba[k * 4 + 3] / 255; if (a0 === 0) continue;
    const cx = (x[k] - xd[0]) * kx, cy = H - (y[k] - yd[0]) * ky;
    if (cx < -ri || cy < -ri || cx > W + ri || cy > H + ri) continue;
    const cr = rgba[k * 4] / 255, cg = rgba[k * 4 + 1] / 255, cb = rgba[k * 4 + 2] / 255;
    const x0 = Math.max(0, Math.floor(cx - ri)), x1 = Math.min(W - 1, Math.ceil(cx + ri)), y0 = Math.max(0, Math.floor(cy - ri)), y1 = Math.min(H - 1, Math.ceil(cy + ri));
    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx, d2 = dx * dx + dy * dy; if (d2 > r2) continue;
        const cov = Math.min(1, Math.max(0, r + 0.5 - Math.sqrt(d2)));
        const a = a0 * cov, o = (py * W + px) * 4, inv = 1 - a;
        out[o] = cr * a + out[o] * inv; out[o + 1] = cg * a + out[o + 1] * inv; out[o + 2] = cb * a + out[o + 2] * inv; out[o + 3] = a + out[o + 3] * inv;
      }
    }
  }
  const px = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { const a = out[i * 4 + 3]; if (a <= 0) continue; px[i * 4] = (out[i * 4] / a) * 255; px[i * 4 + 1] = (out[i * 4 + 1] / a) * 255; px[i * 4 + 2] = (out[i * 4 + 2] / a) * 255; px[i * 4 + 3] = a * 255; }
  return px;
}

/** Density raster: counts per pixel bin mapped through a ramp (for point sets past the interactive limit while moving). */
export function densityPixels(layer: PointsLayer, xd: [number, number], yd: [number, number], W: number, H: number, lut: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const cnt = new Float32Array(W * H); const kx = W / (xd[1] - xd[0]), ky = H / (yd[1] - yd[0]);
  for (let k = 0; k < layer.n; k++) { if (!layer.rgba[k * 4 + 3]) continue; const px = Math.floor((layer.x[k] - xd[0]) * kx), py = H - 1 - Math.floor((layer.y[k] - yd[0]) * ky); if (px >= 0 && py >= 0 && px < W && py < H) cnt[py * W + px]++; }
  let mx = 0; for (const c of cnt) if (c > mx) mx = c;
  const out = new Uint8ClampedArray(W * H * 4); const lm = Math.log1p(mx) || 1;
  for (let i = 0; i < W * H; i++) { if (!cnt[i]) continue; const t = Math.log1p(cnt[i]) / lm; const k = Math.round(0.25 * 255 + t * 0.75 * 255) * 3; out[i * 4] = lut[k]; out[i * 4 + 1] = lut[k + 1]; out[i * 4 + 2] = lut[k + 2]; out[i * 4 + 3] = 255; }
  return out;
}
