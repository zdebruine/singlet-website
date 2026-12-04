/** Scene → SVG markup: the interactive overlay (points skipped, drawn by WebGL underneath) and publication export (points included). */
import type { Frame, Prim } from "../scene";
import type { PlotTheme } from "../theme";
import { framePrims } from "../templates";
import { LIMITS } from "../limits";
import { rasterizePoints } from "./raster";
import { pngDataUrl } from "./png";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (v: number) => (Math.round(v * 100) / 100).toString();

export interface SvgOptions {
  theme: PlotTheme;
  /** "skip": leave a hole for the WebGL layer; otherwise a resolver per points prim (export). */
  points: "skip" | ((p: Extract<Prim, { t: "points" }>) => string);
  image: (p: Extract<Prim, { t: "image" }>) => string;
  hits?: boolean; // emit data-hit attributes for hover
  fontFamily?: string;
}

export function primsToSvg(prims: Prim[], o: SvgOptions): string {
  const out: string[] = [];
  let clipId = 0;
  const walk = (ps: Prim[]) => {
    for (const p of ps) {
      const op = "op" in p && p.op !== undefined && p.op < 1 ? ` opacity="${n(p.op)}"` : "";
      const hit = o.hits && "hit" in p && p.hit !== undefined ? ` data-hit="${p.hit}"` : "";
      switch (p.t) {
        case "rect": out.push(`<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(Math.max(0, p.w))}" height="${n(Math.max(0, p.h))}"${p.rx ? ` rx="${p.rx}"` : ""} fill="${p.fill ?? "none"}"${p.stroke ? ` stroke="${p.stroke}" stroke-width="${p.sw ?? 1}"` : ""}${op}${hit}/>`); break;
        case "line": out.push(`<line x1="${n(p.x1)}" y1="${n(p.y1)}" x2="${n(p.x2)}" y2="${n(p.y2)}" stroke="${p.stroke}" stroke-width="${p.sw ?? 1}"${p.dash ? ` stroke-dasharray="${p.dash.join(" ")}"` : ""}${op}/>`); break;
        case "path": out.push(`<path d="${p.d}" fill="${p.fill ?? "none"}"${p.stroke ? ` stroke="${p.stroke}" stroke-width="${p.sw ?? 1}" stroke-linejoin="round" stroke-linecap="round"` : ""}${p.dash ? ` stroke-dasharray="${p.dash.join(" ")}"` : ""}${op}${hit}/>`); break;
        case "circle": out.push(`<circle cx="${n(p.cx)}" cy="${n(p.cy)}" r="${n(p.r)}" fill="${p.fill ?? "none"}"${p.stroke ? ` stroke="${p.stroke}" stroke-width="${p.sw ?? 1}"` : ""}${op}${hit}/>`); break;
        case "text": {
          const anchor = p.anchor && p.anchor !== "start" ? ` text-anchor="${p.anchor}"` : "";
          const base = p.baseline === "hanging" ? ` dominant-baseline="hanging"` : p.baseline === "middle" ? ` dominant-baseline="middle"` : "";
          const rot = p.rotate ? ` transform="rotate(${p.rotate} ${n(p.x)} ${n(p.y)})"` : "";
          const halo = p.halo ? ` stroke="${p.halo}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"` : "";
          out.push(`<text x="${n(p.x)}" y="${n(p.y)}" font-size="${p.size}"${p.weight && p.weight >= 600 ? ` font-weight="${p.weight}"` : ""} fill="${p.fill}"${anchor}${base}${rot}${halo}>${esc(p.text)}</text>`);
          break;
        }
        case "image": out.push(`<image x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}" preserveAspectRatio="none" style="image-rendering:pixelated" href="${o.image(p)}"${hit}/>`); break;
        case "group": {
          const tr = p.dx || p.dy ? ` transform="translate(${n(p.dx ?? 0)} ${n(p.dy ?? 0)})"` : "";
          if (p.clip) { const id = `c${clipId++}`; out.push(`<g${tr}><clipPath id="${id}"><rect x="${n(p.clip.x)}" y="${n(p.clip.y)}" width="${n(p.clip.w)}" height="${n(p.clip.h)}"/></clipPath><g clip-path="url(#${id})">`); walk(p.children); out.push("</g></g>"); }
          else { out.push(`<g${tr}>`); walk(p.children); out.push("</g>"); }
          break;
        }
        case "points": if (o.points !== "skip") out.push(o.points(p)); break;
      }
    }
  };
  walk(prims);
  return out.join("");
}

export function wrapSvg(inner: string, w: number, h: number, theme: PlotTheme, opts: { widthAttr?: string; heightAttr?: string; title?: string } = {}): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(w)} ${n(h)}" width="${opts.widthAttr ?? n(w)}" height="${opts.heightAttr ?? n(h)}" font-family='${theme.font}'>${opts.title ? `<title>${esc(opts.title)}</title>` : ""}${inner}</svg>`;
}

/** Collect everything an export needs to encode first (rasters), then emit synchronously. */
async function resolveRasters(prims: Prim[], dpiScale: number) {
  const imgs = new Map<object, string>();
  const walk = async (ps: Prim[]) => {
    for (const p of ps) {
      if (p.t === "group") await walk(p.children);
      else if (p.t === "image" && p.pixels && !p.href) imgs.set(p, await pngDataUrl(p.pixels.w, p.pixels.h, p.pixels.data));
      else if (p.t === "points" && p.layer.n > LIMITS.vectorExportPoints) {
        const W = Math.round(p.plot.w * dpiScale), H = Math.round(p.plot.h * dpiScale);
        imgs.set(p, await pngDataUrl(W, H, rasterizePoints(p.layer, p.xd, p.yd, p.plot.w, p.plot.h, dpiScale)));
      }
    }
  };
  await walk(prims);
  return imgs;
}

export function pointsAsCircles(p: Extract<Prim, { t: "points" }>): string {
  const { layer, xd, yd, plot } = p; const kx = plot.w / (xd[1] - xd[0]), ky = plot.h / (yd[1] - yd[0]);
  const parts: string[] = [];
  for (let k = 0; k < layer.n; k++) {
    const a = layer.rgba[k * 4 + 3]; if (!a) continue;
    const cx = plot.x + (layer.x[k] - xd[0]) * kx, cy = plot.y + plot.h - (layer.y[k] - yd[0]) * ky;
    if (cx < plot.x - 3 || cx > plot.x + plot.w + 3 || cy < plot.y - 3 || cy > plot.y + plot.h + 3) continue;
    const hex = "#" + [0, 1, 2].map((c) => layer.rgba[k * 4 + c].toString(16).padStart(2, "0")).join("");
    parts.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(layer.r)}" fill="${hex}"${a < 255 ? ` fill-opacity="${n(a / 255)}"` : ""}/>`);
  }
  return `<g clip-path="none">${parts.join("")}</g>`;
}

/**
 * Publication SVG from a frame (or a composed panels frame). `widthPt` sets the physical width (journal columns: 89, 120, 183 mm);
 * points layers past LIMITS.vectorExportPoints become a raster at `dpi`, everything else stays vector.
 */
export async function exportSVG(frame: Frame, opts: { widthPt?: number; dpi?: number } = {}): Promise<string> {
  const prims = framePrims(frame);
  const physW = opts.widthPt ?? frame.width * 0.75;
  const dpiScale = ((opts.dpi ?? 600) / 72) * (physW / frame.width);
  const imgs = await resolveRasters(prims, dpiScale);
  const inner = primsToSvg(prims, {
    theme: frame.theme,
    points: (p) => imgs.has(p) ? `<image x="${n(p.plot.x)}" y="${n(p.plot.y)}" width="${n(p.plot.w)}" height="${n(p.plot.h)}" preserveAspectRatio="none" href="${imgs.get(p)}"/>` : pointsAsCircles(p),
    image: (p) => p.href ?? imgs.get(p) ?? "",
  });
  const h = frame.height * (physW / frame.width);
  return wrapSvg(inner, frame.width, frame.height, frame.theme, { widthAttr: `${n(physW)}pt`, heightAttr: `${n(h)}pt`, title: frame.alt });
}
