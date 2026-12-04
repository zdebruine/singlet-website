/**
 * PlotView: one interactive plot. Layers, bottom to top: SVG (background, grid, axes), WebGL points, SVG (labels, legend, marks with
 * hover targets), interaction overlay (lasso path, box). The language model's view state is the starting point; every user change
 * (zoom, legend toggles, search, selection) goes through onViewChange so the host can keep or save it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { PlotSpec, ViewState } from "./spec";
import { toTemplate, type SavedTemplate } from "./spec";
import type { Table } from "./table";
import { themeFor, prefersDark, JOURNAL_MM, MM_TO_PT, type ThemeMode } from "./theme";
import { buildFrame, DEFAULT_SIZE } from "./templates";
import { primsToSvg } from "./render/svg";
import { GLPoints } from "./render/gl";
import { rasterizePoints } from "./render/raster";
import { PointIndex, lassoSelect, boxSelect, selectionMask, type CellSelection, type LinkBus } from "./interact";
import type { Frame, Hit, PointsLayer } from "./scene";
import { LIMITS } from "./limits";

/** Every k-th point of a draw-ordered layer, so a gesture stays smooth above the interactive limit (emphasis order holds). */
function samplePoints(p: PointsLayer, max: number): PointsLayer {
  const k = Math.ceil(p.n / max); if (k <= 1) return p;
  const n = Math.floor(p.n / k), x = new Float32Array(n), y = new Float32Array(n), rgba = new Uint8Array(n * 4);
  for (let j = 0; j < n; j++) { const i = j * k; x[j] = p.x[i]; y[j] = p.y[i]; rgba.set(p.rgba.subarray(i * 4, i * 4 + 4), j * 4); }
  return { ...p, n, x, y, rgba, rows: new Uint32Array(0) };
}

export interface PlotViewProps {
  spec: PlotSpec;
  table: Table;
  width?: number;
  height?: number;
  bus?: LinkBus;
  theme?: "auto" | ThemeMode;
  toolbar?: boolean;
  onSelect?: (s: CellSelection | null) => void;
  onViewChange?: (v: ViewState) => void;
  onSaveTemplate?: (t: SavedTemplate) => void;
  /** Benchmarks read frame timings from here. */
  onFrame?: (f: Frame, ms: number) => void;
  className?: string;
}

export function useThemeMode(pref: "auto" | ThemeMode = "auto"): ThemeMode {
  const [mode, setMode] = useState<ThemeMode>(() => (pref === "auto" ? (prefersDark() ? "dark" : "light") : pref));
  useEffect(() => {
    if (pref !== "auto") { setMode(pref); return; }
    const upd = () => setMode(prefersDark() ? "dark" : "light");
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)"); mq?.addEventListener?.("change", upd);
    const mo = new MutationObserver(upd); mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => { mq?.removeEventListener?.("change", upd); mo.disconnect(); };
  }, [pref]);
  return mode;
}

type Mode = "pan" | "lasso" | "box";

export function PlotView(p: PlotViewProps) {
  const mode = useThemeMode(p.theme);
  const theme = themeFor(mode);
  const hostRef = useRef<HTMLDivElement>(null);
  const [autoW, setAutoW] = useState<number | null>(null);
  useEffect(() => {
    if (p.width || !hostRef.current) return;
    const ro = new ResizeObserver((e) => setAutoW(Math.floor(e[0].contentRect.width)));
    ro.observe(hostRef.current); return () => ro.disconnect();
  }, [p.width]);
  const [dw, dh] = DEFAULT_SIZE[p.spec.template];
  const width = p.width ?? autoW ?? dw;
  const height = p.height ?? Math.round(width * (dh / dw));

  const [view, setView] = useState<ViewState>(() => p.spec.view ?? {});
  useEffect(() => setView(p.spec.view ?? {}), [p.spec]);
  const [hidden, setHidden] = useState<Record<string, string[]>>(() => p.bus?.hidden ?? p.spec.view?.hidden ?? {});
  const [selection, setSelection] = useState<CellSelection | null>(() => p.bus?.selection ?? null);
  useEffect(() => { if (!p.bus) return; const a = p.bus.onHidden(setHidden), b = p.bus.onSelection(setSelection); return () => { a(); b(); }; }, [p.bus]);
  const [tool, setTool] = useState<Mode>("pan");
  const [tip, setTip] = useState<{ x: number; y: number; hit: Hit } | null>(null);
  const [search, setSearch] = useState(view.search ?? "");
  const [liveDomain, setLiveDomain] = useState<{ x: [number, number]; y: [number, number] } | null>(null);

  const selMask = useMemo(() => selectionMask(selection, p.table.name, p.table.n, p.table.ids), [selection, p.table]);
  const effView = useMemo<ViewState>(() => ({ ...view, hidden: { ...(view.hidden ?? {}), ...hidden } }), [view, hidden]);
  const frame = useMemo(() => {
    const t0 = performance.now();
    const f = buildFrame({ spec: p.spec, table: p.table, theme, width, height, view: effView, selected: selMask });
    const ms = performance.now() - t0;
    queueMicrotask(() => p.onFrame?.(f, ms));
    return f;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.spec, p.table, theme, width, height, effView, selMask]);
  const index = useMemo(() => (frame.points && frame.points.n ? new PointIndex(frame.points) : null), [frame.points]);

  const under = frame.underCount ?? frame.prims.length;
  const svgUnder = useMemo(() => primsToSvg(frame.prims.slice(0, under), { theme, points: "skip", image: imageHref }), [frame, under, theme]);
  const svgOver = useMemo(() => primsToSvg(frame.prims.slice(under), { theme, points: "skip", image: imageHref, hits: true }), [frame, under, theme]);

  // ---- points canvas ----
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const glRef = useRef<GLPoints | null | undefined>(undefined);
  // a canvas that held a WebGL context cannot give a 2D one, so the fallback remounts the canvas
  const [glFailed, setGlFailed] = useState(false);
  const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
  useEffect(() => () => { glRef.current?.dispose(); glRef.current = undefined; }, []);
  const liteRef = useRef<PointsLayer | null>(null);
  useEffect(() => { liteRef.current = null; if (glRef.current && frame.points) glRef.current.setPoints(frame.points); }, [frame.points]);
  const drawPoints = useCallback(() => {
    const cv = canvasRef.current, pts = frame.points; if (!cv || !pts || !frame.xScale || !frame.yScale) return;
    if (glRef.current === undefined) {
      glRef.current = glFailed ? null : GLPoints.create(cv);
      if (glRef.current) glRef.current.setPoints(pts);
      else if (!glFailed) { glRef.current = undefined; setGlFailed(true); return; }
    }
    const xd = liveDomain?.x ?? frame.xScale.domain, yd = liveDomain?.y ?? frame.yScale.domain;
    const vp = { x: frame.plot.x * dpr, y: frame.plot.y * dpr, w: frame.plot.w * dpr, h: frame.plot.h * dpr };
    // while a gesture is live, layers above the measured interactive limit draw a sample; the full set returns when it ends
    if (glRef.current) glRef.current.draw(vp, cv.height, xd, yd, pts.r * dpr, liveDomain ? LIMITS.glInteractive : Infinity);
    else {
      const ctx = cv.getContext("2d"); if (!ctx) return;
      ctx.clearRect(0, 0, cv.width, cv.height);
      const px = rasterizePoints(liveDomain && pts.n > LIMITS.canvasInteractive ? (liteRef.current ??= samplePoints(pts, LIMITS.canvasInteractive)) : pts, xd, yd, frame.plot.w, frame.plot.h, dpr);
      ctx.putImageData(new ImageData(px, Math.round(frame.plot.w * dpr), Math.round(frame.plot.h * dpr)), Math.round(vp.x), Math.round(vp.y));
    }
  }, [frame, liveDomain, dpr, glFailed]);
  useEffect(() => { const id = requestAnimationFrame(drawPoints); return () => cancelAnimationFrame(id); }, [drawPoints]);

  // ---- view changes ----
  const commit = useCallback((v: ViewState) => { setView(v); p.onViewChange?.({ ...v, hidden: { ...(v.hidden ?? {}), ...hidden } }); }, [p, hidden]);
  const toggleLevel = (field: string, level: string, isolate: boolean) => {
    const all = frame.legend?.items.filter((i) => !i.folded).map((i) => i.level) ?? [];
    if (level.startsWith("Other (")) return;
    if (p.bus) { if (isolate) p.bus.isolate(field, level, all); else p.bus.toggle(field, level); return; }
    const cur = new Set(hidden[field] ?? []);
    let next: string[];
    if (isolate) { const alone = all.every((l) => (l === level ? !cur.has(l) : cur.has(l))); next = alone ? [] : all.filter((l) => l !== level); }
    else { if (cur.has(level)) cur.delete(level); else cur.add(level); next = [...cur]; }
    const h = { ...hidden, [field]: next }; setHidden(h); p.onViewChange?.({ ...view, hidden: h });
  };
  const emitSelection = (rows: number[], how: CellSelection["how"]) => {
    const pts = frame.points!; const tableRows = rows.map((k) => pts.rows[k]);
    const ids = tableRows.map((r) => (p.table.ids ? String(p.table.ids[r]) : String(r)));
    const s: CellSelection | null = ids.length ? { table: p.table.name, ids, rows: tableRows, source: p.spec.title ?? p.spec.template, how, describe: `${ids.length.toLocaleString()} ${p.spec.template === "volcano" || p.spec.template === "ma" ? "genes" : "cells"} selected with the ${how} in "${p.spec.title ?? p.spec.template}"` } : null;
    if (p.bus) p.bus.select(s); else setSelection(s);
    p.onSelect?.(s);
  };
  const runSearch = (q: string) => {
    const s = q.trim();
    if (!s) { commit({ ...view, search: undefined, highlight: undefined }); return; }
    const lv = frame.legend?.items.find((i) => i.level.toLowerCase() === s.toLowerCase()) ?? frame.legend?.items.find((i) => i.level.toLowerCase().includes(s.toLowerCase()));
    if (lv && frame.legend) { commit({ ...view, search: s, highlight: { field: frame.legend.field, values: [lv.level] } }); return; }
    commit({ ...view, search: s, highlight: undefined, labels: [...new Set([...(view.labels ?? []), s])] });
  };

  // ---- pointer handling ----
  const drag = useRef<{ x0: number; y0: number; xd: [number, number]; yd: [number, number]; poly: [number, number][]; moved: boolean } | null>(null);
  const [overlay, setOverlay] = useState<string>("");
  const local = (e: { clientX: number; clientY: number }) => { const r = hostRef.current!.querySelector("[data-plot-stage]")!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as [number, number]; };
  const inPlot = (x: number, y: number) => x >= frame.plot.x && x <= frame.plot.x + frame.plot.w && y >= frame.plot.y && y <= frame.plot.y + frame.plot.h;
  const toData = (x: number, y: number, xd = frame.xScale!.domain, yd = frame.yScale!.domain): [number, number] => [xd[0] + ((x - frame.plot.x) / frame.plot.w) * (xd[1] - xd[0]), yd[0] + ((frame.plot.y + frame.plot.h - y) / frame.plot.h) * (yd[1] - yd[0])];

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    const [x, y] = local(e);
    if (!frame.zoomable || !inPlot(x, y) || e.button !== 0) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { x0: x, y0: y, xd: frame.xScale!.domain, yd: frame.yScale!.domain, poly: [[x, y]], moved: false };
  };
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    const [x, y] = local(e);
    const d = drag.current;
    if (d) {
      if (Math.hypot(x - d.x0, y - d.y0) > 3) d.moved = true;
      if (tool === "pan" && d.moved) {
        const dx = ((x - d.x0) / frame.plot.w) * (d.xd[1] - d.xd[0]), dy = ((y - d.y0) / frame.plot.h) * (d.yd[1] - d.yd[0]);
        setLiveDomain({ x: [d.xd[0] - dx, d.xd[1] - dx], y: [d.yd[0] + dy, d.yd[1] + dy] });
      } else if (tool === "lasso") { d.poly.push([x, y]); setOverlay(`M${d.poly.map((q) => q.join(" ")).join("L")}Z`); }
      else if (tool === "box") setOverlay(`M${d.x0} ${d.y0}L${x} ${d.y0}L${x} ${y}L${d.x0} ${y}Z`);
      setTip(null); return;
    }
    // hover
    const target = e.target as Element;
    const hitAttr = target.closest?.("[data-hit]")?.getAttribute("data-hit");
    if (hitAttr !== null && hitAttr !== undefined) { const h = frame.hits[Number(hitAttr)]; if (h) { setTip({ x, y, hit: h }); return; } }
    if (index && frame.points && frame.pointTip && inPlot(x, y)) {
      const xd = frame.xScale!.domain, yd = frame.yScale!.domain;
      const [dx, dy] = toData(x, y);
      const rx = ((frame.points.r + 4) / frame.plot.w) * (xd[1] - xd[0]), ry = ((frame.points.r + 4) / frame.plot.h) * (yd[1] - yd[0]);
      const k = index.nearest(dx, dy, rx, ry);
      if (k >= 0) { setTip({ x, y, hit: frame.pointTip(frame.points.rows[k]) }); return; }
    }
    setTip(null);
  };
  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current; drag.current = null; setOverlay("");
    const [x, y] = local(e);
    if (!d) {
      const key = (e.target as Element).closest?.("[data-hit]")?.getAttribute("data-hit");
      const h = key !== null && key !== undefined ? frame.hits[Number(key)] : null;
      if (h?.key?.startsWith("legend:")) { const [, field, ...rest] = h.key.split(":"); toggleLevel(field, rest.join(":"), e.shiftKey || e.detail === 2); }
      return;
    }
    if (!d.moved) { if (tool !== "pan" || selection) { if (p.bus) p.bus.select(null); else setSelection(null); p.onSelect?.(null); } return; }
    if (tool === "pan" && liveDomain) { commit({ ...view, zoom: liveDomain }); setLiveDomain(null); }
    else if (tool === "lasso" && frame.points) emitSelection(lassoSelect(frame.points, d.poly.map(([px, py]) => toData(px, py))), "lasso");
    else if (tool === "box" && frame.points) { const [ax, ay] = toData(d.x0, d.y0), [bx, by] = toData(x, y); emitSelection(boxSelect(frame.points, ax, bx, ay, by), "box"); }
  };
  const wheelTimer = useRef<number>();
  const liveRef = useRef(liveDomain); liveRef.current = liveDomain;
  useEffect(() => {
    const el = hostRef.current?.querySelector("[data-plot-stage]") as HTMLElement | null; if (!el || !frame.zoomable) return;
    const onWheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top;
      if (!inPlot(x, y)) return;
      e.preventDefault();
      const cur = liveRef.current ?? { x: frame.xScale!.domain, y: frame.yScale!.domain };
      const k = Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * 0.0015)));
      const [cx, cy] = toData(x, y, cur.x, cur.y);
      const nd = { x: [cx - (cx - cur.x[0]) * k, cx + (cur.x[1] - cx) * k] as [number, number], y: [cy - (cy - cur.y[0]) * k, cy + (cur.y[1] - cy) * k] as [number, number] };
      setLiveDomain(nd); setTip(null);
      window.clearTimeout(wheelTimer.current);
      wheelTimer.current = window.setTimeout(() => { setView((v) => ({ ...v, zoom: nd })); setLiveDomain(null); }, 180);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame]);

  // ---- export & save ----
  const doExport = async (kind: "svg" | "pdf" | "png", mm?: number) => {
    const exportFrame = buildFrame({ spec: p.spec, table: p.table, theme: themeFor("light"), width, height, view: effView, selected: selMask, forExport: true });
    const widthPt = mm ? mm * MM_TO_PT : undefined;
    const name = (p.spec.title ?? p.spec.template).replace(/[^\w-]+/g, "_").slice(0, 60);
    if (kind === "svg") { const { exportSVG } = await import("./render/svg"); download(new Blob([await exportSVG(exportFrame, { widthPt })], { type: "image/svg+xml" }), `${name}.svg`); }
    else if (kind === "pdf") { const { exportPDF } = await import("./render/pdf"); download(new Blob([await exportPDF(exportFrame, { widthPt })], { type: "application/pdf" }), `${name}.pdf`); }
    else { const { exportPNG } = await import("./render/png-export"); download(await exportPNG(exportFrame, 3), `${name}.png`); }
  };
  const save = () => { const t = toTemplate({ ...p.spec, view: { ...effView } }, p.spec.title ?? p.spec.template); p.onSaveTemplate?.(t); setSaved(true); };
  const [saved, setSaved] = useState(false);
  const [menu, setMenu] = useState(false);

  const live = liveDomain !== null;
  const showSel = selection && (selection.table === p.table.name || selMask);
  return (
    <div ref={hostRef} className={p.className} style={{ width: p.width ?? "100%" }}>
      {p.toolbar !== false && (
        <div className="flex flex-wrap items-center gap-1.5 pb-2 text-[12px]">
          {frame.zoomable && (
            <div className="inline-flex rounded border border-border overflow-hidden" role="group" aria-label="Pointer mode">
              {(["pan", "lasso", "box"] as Mode[]).map((m) => (
                <button key={m} type="button" onClick={() => setTool(m)} aria-pressed={tool === m} className={`px-2 py-1 ${tool === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{m === "pan" ? "Pan / zoom" : m === "lasso" ? "Lasso" : "Box"}</button>
              ))}
            </div>
          )}
          {frame.zoomable && view.zoom && <button type="button" className="px-2 py-1 rounded border border-border text-muted-foreground hover:text-foreground" onClick={() => commit({ ...view, zoom: undefined })}>Reset zoom</button>}
          <form className="inline-flex" onSubmit={(e) => { e.preventDefault(); runSearch(search); }}>
            <input className="w-36 rounded border border-border bg-background px-2 py-1 text-foreground placeholder:text-muted-foreground" list={`plot-search-${p.spec.template}`} placeholder={p.spec.template === "volcano" || p.spec.template === "ma" ? "Find a gene" : "Find a label"} value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search this plot" />
            <datalist id={`plot-search-${p.spec.template}`}>{(frame.searchable ?? []).slice(0, 400).map((s) => <option key={s} value={s} />)}</datalist>
          </form>
          {(view.highlight || view.search) && <button type="button" className="px-2 py-1 rounded border border-border text-muted-foreground hover:text-foreground" onClick={() => { setSearch(""); commit({ ...view, search: undefined, highlight: undefined, labels: p.spec.view?.labels }); }}>Clear</button>}
          <span className="flex-1" />
          <div className="relative">
            <button type="button" className="px-2 py-1 rounded border border-border text-muted-foreground hover:text-foreground" onClick={() => setMenu((m) => !m)} aria-expanded={menu}>Export</button>
            {menu && (
              <div className="absolute right-0 z-20 mt-1 w-56 rounded border border-border bg-card p-1 shadow" onMouseLeave={() => setMenu(false)}>
                {([["single", "SVG, single column (89 mm)"], ["onehalf", "SVG, 1.5 column (120 mm)"], ["double", "SVG, double column (183 mm)"]] as const).map(([k, l]) => <button key={k} type="button" className="block w-full text-left px-2 py-1 rounded hover:bg-muted" onClick={() => { setMenu(false); void doExport("svg", JOURNAL_MM[k]); }}>{l}</button>)}
                {([["single", "PDF, single column"], ["double", "PDF, double column"]] as const).map(([k, l]) => <button key={k} type="button" className="block w-full text-left px-2 py-1 rounded hover:bg-muted" onClick={() => { setMenu(false); void doExport("pdf", JOURNAL_MM[k]); }}>{l}</button>)}
                <button type="button" className="block w-full text-left px-2 py-1 rounded hover:bg-muted" onClick={() => { setMenu(false); void doExport("png"); }}>PNG (3x)</button>
              </div>
            )}
          </div>
          {p.onSaveTemplate && <button type="button" className={`px-2 py-1 rounded border ${saved ? "border-primary text-primary" : "border-border text-muted-foreground hover:text-foreground"}`} onClick={save} aria-label="Save as template" title="Keep this plot as a reusable template">{saved ? "Saved as template" : "👍 Keep as template"}</button>}
        </div>
      )}
      <div data-plot-stage className="relative select-none" style={{ width, height, touchAction: "none", cursor: frame.zoomable ? (tool === "pan" ? "grab" : "crosshair") : "default" }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setTip(null)}>
        <svg className="absolute inset-0" width={width} height={height} viewBox={`0 0 ${width} ${height}`} fontFamily={theme.font} dangerouslySetInnerHTML={{ __html: svgUnder }} aria-hidden="true" />
        {frame.points && <canvas key={glFailed ? "2d" : "gl"} ref={canvasRef} className="absolute inset-0" width={Math.round(width * dpr)} height={Math.round(height * dpr)} style={{ width, height }} />}
        <svg className="absolute inset-0" width={width} height={height} viewBox={`0 0 ${width} ${height}`} fontFamily={theme.font} role="img" aria-label={frame.alt} style={{ opacity: live ? 0.25 : 1 }} dangerouslySetInnerHTML={{ __html: svgOver }} />
        {overlay && <svg className="absolute inset-0 pointer-events-none" width={width} height={height}><path d={overlay} fill={theme.accent} fillOpacity={0.08} stroke={theme.accent} strokeWidth={1.5} strokeDasharray="4 3" /></svg>}
        {tip && <Tooltip tip={tip} width={width} />}
      </div>
      {(showSel || frame.notes.length > 0) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
          {showSel && selection && <span className="rounded border border-primary/40 bg-primary/5 px-2 py-0.5 text-primary">{selection.describe}</span>}
          {showSel && <button type="button" className="underline" onClick={() => { if (p.bus) p.bus.select(null); else setSelection(null); p.onSelect?.(null); }}>Clear selection</button>}
          {frame.notes.map((n) => <span key={n}>{n}</span>)}
        </div>
      )}
    </div>
  );
}

function Tooltip({ tip, width }: { tip: { x: number; y: number; hit: Hit }; width: number }) {
  const left = tip.x > width - 220 ? tip.x - 212 : tip.x + 14;
  return (
    <div className="pointer-events-none absolute z-10 max-w-[210px] rounded border border-border bg-card px-2.5 py-1.5 text-[11.5px] leading-snug shadow-sm" style={{ left, top: Math.max(0, tip.y - 8) }} role="tooltip">
      {tip.hit.title && <div className="font-semibold text-foreground break-words">{tip.hit.title}</div>}
      {tip.hit.rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><span className="text-muted-foreground">{k}</span><span className="tabular-nums text-foreground text-right break-all">{v}</span></div>)}
    </div>
  );
}

const imgCache = new WeakMap<object, string>();
function imageHref(p: { href?: string; pixels?: { w: number; h: number; data: Uint8ClampedArray<ArrayBuffer> } }): string {
  if (p.href) return p.href;
  if (!p.pixels || typeof document === "undefined") return "";
  const c = imgCache.get(p.pixels); if (c) return c;
  const cv = document.createElement("canvas"); cv.width = p.pixels.w; cv.height = p.pixels.h;
  cv.getContext("2d")!.putImageData(new ImageData(p.pixels.data, p.pixels.w, p.pixels.h), 0, 0);
  const url = cv.toDataURL(); imgCache.set(p.pixels, url); return url;
}

function download(blob: Blob, name: string) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
