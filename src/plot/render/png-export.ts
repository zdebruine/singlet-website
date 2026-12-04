/** PNG export (browser only): the export SVG drawn onto a canvas at `scale`x. */
import type { Frame } from "../scene";
import { exportSVG } from "./svg";

export async function exportPNG(frame: Frame, scale = 3): Promise<Blob> {
  const svg = await exportSVG(frame, { widthPt: frame.width, dpi: 72 * scale });
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image(); img.decoding = "async"; img.src = url; await img.decode();
    const cv = document.createElement("canvas"); cv.width = Math.round(frame.width * scale); cv.height = Math.round(frame.height * scale);
    const ctx = cv.getContext("2d")!; ctx.fillStyle = frame.theme.bg; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(img, 0, 0, cv.width, cv.height);
    return await new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error("toBlob failed"))), "image/png"));
  } finally { URL.revokeObjectURL(url); }
}
