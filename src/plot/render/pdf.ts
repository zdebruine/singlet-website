/**
 * Scene → PDF (1.4), written directly: vector paths, Helvetica text (a base-14 font, so nothing is embedded and the metrics match
 * the layout's), and Flate-compressed RGB images with soft masks for rasters. One page at the requested physical width.
 */
import type { Frame, Prim } from "../scene";
import { framePrims } from "../templates";
import { LIMITS } from "../limits";
import { hexToRgb } from "../colors";
import { textWidth } from "../text";
import { rasterizePoints } from "./raster";
import { deflate } from "./png";

const f = (v: number) => (Math.round(v * 1000) / 1000).toString();
const rgb = (hex: string) => hexToRgb(hex).map((c) => f(c / 255)).join(" ");
// WinAnsi for the few non-ASCII characters plots use.
const WIN: Record<string, number> = { "–": 0x96, "—": 0x97, "…": 0x85, "•": 0x95, "×": 0xd7, "µ": 0xb5, "±": 0xb1, "°": 0xb0, "’": 0x92, "‘": 0x91, "“": 0x93, "”": 0x94 };
const pdfStr = (s: string) => {
  let o = "";
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if (ch === "(" || ch === ")" || ch === "\\") o += "\\" + ch;
    else if (c >= 32 && c < 127) o += ch;
    else if (WIN[ch]) o += "\\" + WIN[ch].toString(8).padStart(3, "0");
    else if (ch === "−") o += "-";
    else if (c >= 160 && c <= 255) o += "\\" + c.toString(8).padStart(3, "0");
    else o += "?";
  }
  return `(${o})`;
};

/** Translate the path subset templates emit (absolute M / L / C / Z) into PDF operators. */
function pathOps(d: string): string {
  const out: string[] = []; const re = /([MLCZ])([^MLCZ]*)/gi; let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    const nums = m[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
    const c = m[1].toUpperCase();
    if (c === "M") for (let i = 0; i + 1 < nums.length; i += 2) out.push(`${f(nums[i])} ${f(nums[i + 1])} ${i ? "l" : "m"}`);
    else if (c === "L") for (let i = 0; i + 1 < nums.length; i += 2) out.push(`${f(nums[i])} ${f(nums[i + 1])} l`);
    else if (c === "C") for (let i = 0; i + 5 < nums.length; i += 6) out.push(`${nums.slice(i, i + 6).map(f).join(" ")} c`);
    else out.push("h");
  }
  return out.join("\n");
}
const K = 0.5523;
const circleOps = (cx: number, cy: number, r: number) =>
  `${f(cx + r)} ${f(cy)} m ${f(cx + r)} ${f(cy + r * K)} ${f(cx + r * K)} ${f(cy + r)} ${f(cx)} ${f(cy + r)} c ${f(cx - r * K)} ${f(cy + r)} ${f(cx - r)} ${f(cy + r * K)} ${f(cx - r)} ${f(cy)} c ${f(cx - r)} ${f(cy - r * K)} ${f(cx - r * K)} ${f(cy - r)} ${f(cx)} ${f(cy - r)} c ${f(cx + r * K)} ${f(cy - r)} ${f(cx + r)} ${f(cy - r * K)} ${f(cx + r)} ${f(cy)} c h`;

interface Img { name: string; w: number; h: number; rgb: Uint8Array; alpha: Uint8Array }

export async function exportPDF(frame: Frame, opts: { widthPt?: number; dpi?: number } = {}): Promise<Uint8Array<ArrayBuffer>> {
  const prims = framePrims(frame);
  const W = opts.widthPt ?? frame.width * 0.75, s = W / frame.width, H = frame.height * s;
  const dpiScale = ((opts.dpi ?? 600) / 72) * s;
  const gs = new Map<string, string>(); // opacity -> name
  const gsName = (fill: number, stroke: number) => { const k = `${f(fill)}/${f(stroke)}`; if (!gs.has(k)) gs.set(k, `G${gs.size}`); return gs.get(k)!; };
  const imgs: Img[] = [];
  const ops: string[] = [`${f(s)} 0 0 ${f(-s)} 0 ${f(H)} cm`, "1 J 1 j"];

  const addImage = (w: number, h: number, px: Uint8ClampedArray) => {
    const rgbB = new Uint8Array(w * h * 3), a = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) { rgbB[i * 3] = px[i * 4]; rgbB[i * 3 + 1] = px[i * 4 + 1]; rgbB[i * 3 + 2] = px[i * 4 + 2]; a[i] = px[i * 4 + 3]; }
    const im = { name: `I${imgs.length}`, w, h, rgb: rgbB, alpha: a }; imgs.push(im); return im.name;
  };
  const drawImage = (name: string, x: number, y: number, w: number, h: number) => ops.push(`q ${f(w)} 0 0 ${f(-h)} ${f(x)} ${f(y + h)} cm /${name} Do Q`);

  const walk = (ps: Prim[]) => {
    for (const p of ps) {
      const op = "op" in p && p.op !== undefined ? p.op : 1;
      switch (p.t) {
        case "rect": case "circle": case "path": {
          const fill = p.fill && p.fill !== "none" ? p.fill : null, stroke = p.stroke ?? null;
          if (!fill && !stroke) break;
          if (op <= 0) break;
          ops.push("q");
          if (op < 1) ops.push(`/${gsName(op, op)} gs`);
          if (fill) ops.push(`${rgb(fill)} rg`);
          if (stroke) ops.push(`${rgb(stroke)} RG ${f(p.sw ?? 1)} w`);
          if ("dash" in p && p.dash) ops.push(`[${p.dash.join(" ")}] 0 d`);
          if (p.t === "rect") ops.push(p.rx && p.rx > 0.5 ? roundRect(p.x, p.y, Math.max(0, p.w), Math.max(0, p.h), Math.min(p.rx, p.w / 2, p.h / 2)) : `${f(p.x)} ${f(p.y)} ${f(Math.max(0, p.w))} ${f(Math.max(0, p.h))} re`);
          else if (p.t === "circle") ops.push(circleOps(p.cx, p.cy, p.r));
          else ops.push(pathOps(p.d));
          ops.push(fill && stroke ? "B" : fill ? "f" : "S", "Q");
          break;
        }
        case "line":
          ops.push("q", ...(op < 1 ? [`/${gsName(op, op)} gs`] : []), `${rgb(p.stroke)} RG ${f(p.sw ?? 1)} w`, ...(p.dash ? [`[${p.dash.join(" ")}] 0 d`] : []), `${f(p.x1)} ${f(p.y1)} m ${f(p.x2)} ${f(p.y2)} l S`, "Q");
          break;
        case "text": {
          const w = textWidth(p.text, p.size, p.weight);
          const dx = p.anchor === "middle" ? -w / 2 : p.anchor === "end" ? -w : 0;
          const dy = p.baseline === "hanging" ? p.size * 0.75 : p.baseline === "middle" ? p.size * 0.35 : 0;
          const font = p.weight && p.weight >= 600 ? "F2" : "F1";
          const a = ((p.rotate ?? 0) * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
          // text matrix: rotate about (x, y), then flip y back (page space is flipped)
          const tm = `${f(c)} ${f(sn)} ${f(sn)} ${f(-c)} ${f(p.x + c * dx - sn * dy)} ${f(p.y + sn * dx + c * dy)} Tm`;
          if (p.halo) ops.push("q", `${rgb(p.halo)} RG 3 w 1 j`, "BT", `/${font} ${f(p.size)} Tf`, "1 Tr", tm, `${pdfStr(p.text)} Tj`, "ET", "Q");
          ops.push("q", `${rgb(p.fill)} rg`, "BT", `/${font} ${f(p.size)} Tf`, tm, `${pdfStr(p.text)} Tj`, "ET", "Q");
          break;
        }
        case "image": if (p.pixels) drawImage(addImage(p.pixels.w, p.pixels.h, p.pixels.data), p.x, p.y, p.w, p.h); break;
        case "group":
          ops.push("q");
          if (p.dx || p.dy) ops.push(`1 0 0 1 ${f(p.dx ?? 0)} ${f(p.dy ?? 0)} cm`);
          if (p.clip) ops.push(`${f(p.clip.x)} ${f(p.clip.y)} ${f(p.clip.w)} ${f(p.clip.h)} re W n`);
          walk(p.children); ops.push("Q");
          break;
        case "points": {
          const { layer, xd, yd, plot } = p;
          if (layer.n > LIMITS.vectorExportPoints) {
            const pw = Math.round(plot.w * dpiScale), ph = Math.round(plot.h * dpiScale);
            drawImage(addImage(pw, ph, rasterizePoints(layer, xd, yd, plot.w, plot.h, dpiScale)), plot.x, plot.y, plot.w, plot.h);
          } else {
            const kx = plot.w / (xd[1] - xd[0]), ky = plot.h / (yd[1] - yd[0]);
            ops.push("q", `${f(plot.x)} ${f(plot.y)} ${f(plot.w)} ${f(plot.h)} re W n`);
            for (let k = 0; k < layer.n; k++) {
              const al = layer.rgba[k * 4 + 3] / 255; if (!al) continue;
              const cx = plot.x + (layer.x[k] - xd[0]) * kx, cy = plot.y + plot.h - (layer.y[k] - yd[0]) * ky;
              ops.push(`/${gsName(al, al)} gs ${f(layer.rgba[k * 4] / 255)} ${f(layer.rgba[k * 4 + 1] / 255)} ${f(layer.rgba[k * 4 + 2] / 255)} rg ${circleOps(cx, cy, layer.r)} f`);
            }
            ops.push("Q");
          }
          break;
        }
      }
    }
  };
  walk(prims);

  // ---- assemble objects ----
  const enc = new TextEncoder();
  const objs: (Uint8Array | string)[] = [];
  const add = (o: Uint8Array | string) => { objs.push(o); return objs.length; };
  const content = await deflate(enc.encode(ops.join("\n")));
  const catalog = add(""), pages = add(""), page = add("");
  const contentId = add(""); objs[contentId - 1] = streamObj(`<< /Length ${content.length} /Filter /FlateDecode >>`, content);
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const imgRefs: string[] = [];
  for (const im of imgs) {
    const a = await deflate(im.alpha); const smask = add(streamObj(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${a.length} >>`, a));
    const c = await deflate(im.rgb); const id = add(streamObj(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask ${smask} 0 R /Length ${c.length} >>`, c));
    imgRefs.push(`/${im.name} ${id} 0 R`);
  }
  const gsDict = [...gs].map(([k, name]) => { const [fa, sa] = k.split("/"); return `/${name} << /Type /ExtGState /ca ${fa} /CA ${sa} >>`; }).join(" ");
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objs[pages - 1] = `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`;
  objs[page - 1] = `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /ExtGState << ${gsDict} >> /XObject << ${imgRefs.join(" ")} >> >> >>`;
  const info = add(`<< /Producer (singlet.bio plot renderer) /Title ${pdfStr(frame.alt.slice(0, 200))} >>`);

  const chunks: Uint8Array[] = [enc.encode("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")];
  const offsets: number[] = []; let pos = chunks[0].length;
  objs.forEach((o, i) => { offsets.push(pos); const head = enc.encode(`${i + 1} 0 obj\n`); const body = typeof o === "string" ? enc.encode(o) : o; const tail = enc.encode("\nendobj\n"); chunks.push(head, body, tail); pos += head.length + body.length + tail.length; });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  chunks.push(enc.encode(xref));
  const out = new Uint8Array(chunks.reduce((t, c) => t + c.length, 0)); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

function streamObj(dict: string, data: Uint8Array): Uint8Array {
  const enc = new TextEncoder(); const a = enc.encode(`${dict}\nstream\n`), b = enc.encode("\nendstream");
  const out = new Uint8Array(a.length + data.length + b.length); out.set(a); out.set(data, a.length); out.set(b, a.length + data.length); return out;
}
function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  return pathOps(`M${x + r} ${y}L${x + w - r} ${y}C${x + w - r + r * K} ${y} ${x + w} ${y + r - r * K} ${x + w} ${y + r}L${x + w} ${y + h - r}C${x + w} ${y + h - r + r * K} ${x + w - r + r * K} ${y + h} ${x + w - r} ${y + h}L${x + r} ${y + h}C${x + r - r * K} ${y + h} ${x} ${y + h - r + r * K} ${x} ${y + h - r}L${x} ${y + r}C${x} ${y + r - r * K} ${x + r - r * K} ${y} ${x + r} ${y}Z`);
}
