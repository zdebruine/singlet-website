/**
 * Browser benchmark behind the render limits (src/plot/limits.ts). Synthetic points only. For each layer and count it pans the view
 * for ~1 s and reports frames per second from requestAnimationFrame, plus the median frame cost measured with a GPU sync, so a
 * throttled background tab still yields comparable numbers.
 */
import { GLPoints } from "./render/gl";
import { rasterizePoints } from "./render/raster";
import type { PointsLayer } from "./scene";

export interface BenchRow { layer: string; n: number; fps: number; frameMs: number; setupMs: number; heapMB?: number }
export interface BenchResult { rows: BenchRow[]; env: string }

const W = 640, H = 460;
function synth(n: number): PointsLayer {
  const x = new Float32Array(n), y = new Float32Array(n), rgba = new Uint8Array(n * 4); let s = 11;
  const r = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < n; i++) { const c = i % 10, a = (c / 10) * Math.PI * 2; x[i] = Math.cos(a) * 10 + (r() + r() + r() - 1.5) * 2.5; y[i] = Math.sin(a) * 10 + (r() + r() + r() - 1.5) * 2.5; rgba[i * 4] = 14 + c * 20; rgba[i * 4 + 1] = 140; rgba[i * 4 + 2] = 126; rgba[i * 4 + 3] = 150; }
  return { n, x, y, rgba, r: n > 500_000 ? 0.8 : 1.2, rows: new Uint32Array(0), selectable: false };
}
const median = (a: number[]) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] ?? 0; };
const raf = () => new Promise<number>((res) => requestAnimationFrame(res));
const heap = () => ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 2 ** 20;

async function loop(durationMs: number, frame: (t: number) => number): Promise<{ fps: number; frameMs: number }> {
  const costs: number[] = []; const t0 = await raf(); let frames = 0, t = t0;
  while (t - t0 < durationMs) { costs.push(frame((t - t0) / durationMs)); t = await raf(); frames++; }
  return { fps: (frames * 1000) / (t - t0), frameMs: median(costs) };
}

export async function runBenchmark(): Promise<BenchResult> {
  const rows: BenchRow[] = [];
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;right:8px;bottom:8px;width:${W}px;height:${H}px;z-index:50;background:#fff;border:1px solid #ccc`;
  document.body.appendChild(host);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  try {
    // WebGL points
    for (const n of [10_000, 100_000, 500_000, 1_000_000, 2_000_000, 4_000_000]) {
      const cv = document.createElement("canvas"); cv.width = W * dpr; cv.height = H * dpr; cv.style.cssText = `width:${W}px;height:${H}px`; host.appendChild(cv);
      const h0 = heap(); const t0 = performance.now();
      const layer = synth(n); const gl = GLPoints.create(cv); if (!gl) { rows.push({ layer: "WebGL points (unavailable)", n, fps: 0, frameMs: 0, setupMs: 0 }); cv.remove(); break; }
      gl.setPoints(layer); gl.finish(); const setupMs = performance.now() - t0;
      const r = await loop(1000, (f) => { const c0 = performance.now(); const d = Math.sin(f * Math.PI * 2) * 4; gl.draw({ x: 0, y: 0, w: cv.width, h: cv.height }, cv.height, [-16 + d, 16 + d], [-12, 12], layer.r * dpr); gl.finish(); return performance.now() - c0; });
      rows.push({ layer: "WebGL points", n, ...r, setupMs, heapMB: heap() - h0 });
      gl.dispose(); cv.remove();
    }
    // Canvas 2D fallback (software raster)
    for (const n of [10_000, 50_000, 200_000, 500_000]) {
      const cv = document.createElement("canvas"); cv.width = W; cv.height = H; host.appendChild(cv); const ctx = cv.getContext("2d")!;
      const t0 = performance.now(); const layer = synth(n); const setupMs = performance.now() - t0;
      const r = await loop(1000, (f) => { const c0 = performance.now(); const d = Math.sin(f * Math.PI * 2) * 4; ctx.putImageData(new ImageData(rasterizePoints(layer, [-16 + d, 16 + d], [-12, 12], W, H, 1), W, H), 0, 0); return performance.now() - c0; });
      rows.push({ layer: "Canvas 2D points", n, ...r, setupMs }); cv.remove();
    }
    // SVG circles (vector points)
    for (const n of [1_000, 2_000, 4_000, 8_000, 16_000]) {
      const layer = synth(n); const t0 = performance.now();
      const ns = "http://www.w3.org/2000/svg"; const svg = document.createElementNS(ns, "svg"); svg.setAttribute("width", String(W)); svg.setAttribute("height", String(H));
      const g = document.createElementNS(ns, "g"); svg.appendChild(g);
      let html = ""; for (let i = 0; i < n; i++) html += `<circle cx="${((layer.x[i] + 16) / 32) * W}" cy="${((12 - layer.y[i]) / 24) * H}" r="2" fill="#0E8C7E" fill-opacity="0.6"/>`;
      g.innerHTML = html; host.appendChild(svg); svg.getBoundingClientRect(); const setupMs = performance.now() - t0;
      const r = await loop(1000, (f) => { const c0 = performance.now(); g.setAttribute("transform", `translate(${Math.sin(f * Math.PI * 2) * 40} 0)`); svg.getBoundingClientRect(); return performance.now() - c0; });
      rows.push({ layer: "SVG circles", n, ...r, setupMs }); svg.remove();
    }
    // SVG marks recolored on hover (heatmap cells)
    for (const n of [2_000, 8_000, 16_000, 32_000]) {
      const ns = "http://www.w3.org/2000/svg"; const svg = document.createElementNS(ns, "svg"); svg.setAttribute("width", String(W)); svg.setAttribute("height", String(H));
      const side = Math.ceil(Math.sqrt(n)), cw = W / side, ch = H / side; let html = "";
      for (let i = 0; i < n; i++) html += `<rect x="${(i % side) * cw}" y="${Math.floor(i / side) * ch}" width="${cw}" height="${ch}" fill="#3FAE9F"/>`;
      const t0 = performance.now(); svg.innerHTML = html; host.appendChild(svg); svg.getBoundingClientRect(); const setupMs = performance.now() - t0;
      const rects = svg.querySelectorAll("rect");
      const r = await loop(800, (f) => { const c0 = performance.now(); const k = Math.floor(f * n); rects[k % n].setAttribute("opacity", "0.4"); svg.style.opacity = f > 0.5 ? "0.99" : "1"; svg.getBoundingClientRect(); return performance.now() - c0; });
      rows.push({ layer: "SVG rects (heatmap)", n, ...r, setupMs }); svg.remove();
    }
  } finally { host.remove(); }
  const gpu = (() => { try { const c = document.createElement("canvas").getContext("webgl"); const ext = c?.getExtension("WEBGL_debug_renderer_info"); return ext ? String(c!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "unknown GPU"; } catch { return "unknown GPU"; } })();
  return { rows, env: `${navigator.hardwareConcurrency} threads, ${(navigator as unknown as { deviceMemory?: number }).deviceMemory ?? "?"} GB reported, device pixel ratio ${dpr}, ${gpu}, ${navigator.userAgent.match(/Chrome\/[\d.]+|Firefox\/[\d.]+|Version\/[\d.]+ Safari/)?.[0] ?? "browser"}` };
}
