import { useEffect, useRef, useState } from "react";


import type { SlidePoint } from "@/lib/spatial-color";

interface Props {
  points: SlidePoint[];
  radius: number;
  /** Background image (the low-resolution tissue image); points are in its pixels. Without it, points are in grid units. */
  imageUrl?: string | null;
  label: string;
}

/** Draws spots over the tissue image, or on the slide grid when there is no image. */
export function SpatialSlide({ points, radius, imageUrl, label }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setImg(null);
    setFailed(false);
    if (!imageUrl) return;
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => setImg(el);
    el.onerror = () => setFailed(true);
    el.src = imageUrl;
  }, [imageUrl]);

  // extent in data units: the image when there is one, else the spots with a margin
  const ext = (() => {
    if (img) return { x0: 0, y0: 0, w: img.naturalWidth, h: img.naturalHeight };
    if (!points.length) return { x0: 0, y0: 0, w: 1, h: 1 };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const m = radius * 2;
    return { x0: x0 - m, y0: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m };
  })();

  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext?.("2d");
    if (!c || !g) return;
    const k = img ? 1 : 8; // canvas pixels per data unit
    c.width = Math.max(1, Math.round(ext.w * k));
    c.height = Math.max(1, Math.round(ext.h * k));
    g.clearRect(0, 0, c.width, c.height);
    if (img) g.drawImage(img, 0, 0);
    for (const p of points) {
      g.beginPath();
      g.arc((p.x - ext.x0) * k, (p.y - ext.y0) * k, radius * k, 0, Math.PI * 2);
      g.fillStyle = p.color;
      g.globalAlpha = img ? 0.72 : 0.95;
      g.fill();
    }
    g.globalAlpha = 1;
  }, [points, radius, img, ext.x0, ext.y0, ext.w, ext.h]);

  return (
    <div className="rounded border border-border bg-secondary/40 p-2">
      <canvas
        ref={ref}
        role="img"
        aria-label={label}
        className="block w-full h-auto max-h-[70vh] mx-auto"
        style={{ aspectRatio: `${ext.w} / ${ext.h}`, maxWidth: ext.w >= ext.h ? "100%" : `${Math.round((ext.w / ext.h) * 70)}vh` }}
      />
      {failed && <p className="mt-1 text-[12px] text-muted-foreground">The tissue image did not load.</p>}
    </div>
  );
}
