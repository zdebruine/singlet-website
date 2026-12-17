import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import type { SlidePoint } from "@/lib/spatial-color";

interface Props {
  points: SlidePoint[];
  radius: number;
  /** Background image; points are in its pixels. Without it, points are in grid units. */
  imageUrl?: string | null;
  /** micrometres per data unit, for the scale bar (null: no bar) */
  umPerUnit: number | null;
  label: string;
}

const MAX_ZOOM = 24;
const NICE_UM = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

/** The longest round length that fits in about 120 screen pixels. */
export function scaleBar(umPerPx: number): { um: number; px: number } | null {
  if (!(umPerPx > 0)) return null;
  let best: { um: number; px: number } | null = null;
  for (const um of NICE_UM) if (um / umPerPx <= 120) best = { um, px: um / umPerPx };
  return best && best.px >= 24 ? best : null;
}
const fmtUm = (um: number) => (um >= 1000 ? `${um / 1000} mm` : `${um} µm`);

/**
 * Spots over the tissue image, or on the slide grid when there is no image. Zoom with the buttons, the + and - keys, a pinch or the
 * wheel (with Ctrl, or once the slide has focus); drag or use the arrow keys to move; 0 resets. A scale bar follows the zoom.
 */
export function SpatialSlide({ points, radius, imageUrl, umPerUnit, label }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [cssW, setCssW] = useState(0);
  const [view, setView] = useState<{ z: number; cx: number; cy: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);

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

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const upd = () => setCssW(el.clientWidth);
    upd();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // extent in data units: the image when there is one, else the spots with a margin
  const ext = useMemo(() => {
    if (img) return { x0: 0, y0: 0, w: img.naturalWidth, h: img.naturalHeight };
    if (!points.length) return { x0: 0, y0: 0, w: 1, h: 1 };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const m = radius * 2;
    return { x0: x0 - m, y0: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m };
  }, [img, points, radius]);

  const maxH = typeof window !== "undefined" ? Math.round(window.innerHeight * 0.7) : 600;
  const cssH = Math.max(200, Math.min(maxH, cssW ? (cssW * ext.h) / ext.w : 360));
  const fit = cssW ? Math.min(cssW / ext.w, cssH / ext.h) : 1;
  const v = view ?? { z: 1, cx: ext.x0 + ext.w / 2, cy: ext.y0 + ext.h / 2 };
  const scale = fit * v.z;

  const clampView = useCallback(
    (z: number, cx: number, cy: number) => {
      const zz = Math.max(1, Math.min(MAX_ZOOM, z));
      if (zz === 1) return null;
      return { z: zz, cx: Math.max(ext.x0, Math.min(ext.x0 + ext.w, cx)), cy: Math.max(ext.y0, Math.min(ext.y0 + ext.h, cy)) };
    },
    [ext]
  );
  useEffect(() => setView(null), [ext.x0, ext.y0, ext.w, ext.h]);

  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext?.("2d");
    if (!c || !g || !cssW) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(cssW * dpr);
    c.height = Math.round(cssH * dpr);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (cssW / 2 - v.cx * scale), dpr * (cssH / 2 - v.cy * scale));
    if (img) g.drawImage(img, 0, 0);
    g.globalAlpha = img ? 0.75 : 0.95;
    for (const p of points) {
      g.beginPath();
      g.arc(p.x, p.y, radius, 0, Math.PI * 2);
      g.fillStyle = p.color;
      g.fill();
    }
    g.globalAlpha = 1;
  }, [points, radius, img, cssW, cssH, scale, v.cx, v.cy]);

  const toData = (clientX: number, clientY: number) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: v.cx + (clientX - r.left - cssW / 2) / scale, y: v.cy + (clientY - r.top - cssH / 2) / scale, sx: clientX - r.left, sy: clientY - r.top };
  };
  const zoomAt = (factor: number, at?: { x: number; y: number; sx: number; sy: number }) => {
    const z = Math.max(1, Math.min(MAX_ZOOM, v.z * factor));
    if (!at) return setView(clampView(z, v.cx, v.cy));
    // keep the point under the cursor where it is
    const s2 = fit * z;
    setView(clampView(z, at.x - (at.sx - cssW / 2) / s2, at.y - (at.sy - cssH / 2) / s2));
  };
  const pan = (dxPx: number, dyPx: number) => setView(clampView(v.z, v.cx - dxPx / scale, v.cy - dyPx / scale));

  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1 && (v.z > 1 || e.pointerType === "mouse")) {
      drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      (e.target as Element).setPointerCapture?.(e.pointerId);
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current) zoomAt(d / pinch.current, toData((a.x + b.x) / 2, (a.y + b.y) / 2));
      pinch.current = d;
      return;
    }
    if (drag.current && drag.current.id === e.pointerId) {
      pan(e.clientX - drag.current.x, e.clientY - drag.current.y);
      drag.current = { ...drag.current, x: e.clientX, y: e.clientY };
      return;
    }
    // the spot under the pointer, for the line below the slide
    const p = toData(e.clientX, e.clientY);
    let best: SlidePoint | null = null;
    let bd = (radius * 1.2) ** 2;
    for (const q of points) {
      const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
      if (d < bd) (bd = d), (best = q);
    }
    setHover(best ? best.value : null);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (drag.current?.id === e.pointerId) drag.current = null;
  };
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && document.activeElement !== c) return;
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.0015), toData(e.clientX, e.clientY));
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => c.removeEventListener("wheel", onWheel);
  });
  const onKey = (e: React.KeyboardEvent) => {
    const step = 60;
    const k = e.key;
    if (k === "+" || k === "=") zoomAt(1.5);
    else if (k === "-" || k === "_") zoomAt(1 / 1.5);
    else if (k === "0") setView(null);
    else if (k === "ArrowLeft") pan(step, 0);
    else if (k === "ArrowRight") pan(-step, 0);
    else if (k === "ArrowUp") pan(0, step);
    else if (k === "ArrowDown") pan(0, -step);
    else return;
    e.preventDefault();
  };

  const bar = umPerUnit ? scaleBar(umPerUnit / scale) : null;
  const btn = "inline-flex size-8 items-center justify-center rounded border border-border bg-background text-foreground hover:bg-secondary disabled:opacity-40";
  return (
    <div className="rounded border border-border bg-secondary/40 p-2">
      <div ref={wrap} className="relative w-full">
        <canvas
          ref={ref}
          role="img"
          tabIndex={0}
          aria-label={`${label}. Use + and - to zoom, the arrow keys to move, 0 to reset.`}
          onKeyDown={onKey}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => setHover(null)}
          className="block rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ width: cssW || "100%", height: cssH, touchAction: v.z > 1 ? "none" : "pan-y pinch-zoom", cursor: v.z > 1 ? "grab" : "default" }}
        />
        <div className="absolute right-2 top-2 flex flex-col gap-1">
          <button type="button" className={btn} onClick={() => zoomAt(1.5)} disabled={v.z >= MAX_ZOOM} aria-label="Zoom in">
            <Plus size={15} aria-hidden />
          </button>
          <button type="button" className={btn} onClick={() => zoomAt(1 / 1.5)} disabled={v.z <= 1} aria-label="Zoom out">
            <Minus size={15} aria-hidden />
          </button>
          <button type="button" className={btn} onClick={() => setView(null)} disabled={v.z <= 1} aria-label="Reset the view">
            <RotateCcw size={14} aria-hidden />
          </button>
        </div>
        {bar && (
          <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-background/85 px-1.5 py-1 text-[11px] text-foreground tabular" aria-hidden>
            <div className="h-1 bg-foreground" style={{ width: bar.px }} />
            <div className="mt-0.5">{fmtUm(bar.um)}</div>
          </div>
        )}
      </div>
      <p className="mt-1 min-h-[1.25rem] text-[12px] text-muted-foreground" aria-live="off">
        {hover ?? (focused ? "+ and - zoom, arrow keys move, 0 resets." : v.z > 1 ? `Zoom ${v.z.toFixed(1)}×. Drag to move.` : "Hover a spot for its value. Zoom with the buttons, or Ctrl and the wheel.")}
      </p>
      {failed && <p className="text-[12px] text-muted-foreground">The tissue image did not load.</p>}
    </div>
  );
}
