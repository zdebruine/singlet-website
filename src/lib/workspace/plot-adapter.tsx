/**
 * The one place the workspace draws a plot. It renders a declarative plot spec bound to result tables; the page never draws
 * charts by other means. Today it uses the interim renderer in ./plot.ts; when the plot system's renderer is published as a package
 * the import below switches and nothing else changes (same spec, same props).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { layoutPlot, PRINT_PALETTE, sceneToSvg, type Palette } from "./plot";
import type { Artifact, PlotSpec } from "./types";

/** Colors from the page's own tokens, so plots follow the light and dark themes. */
function themePalette(el: HTMLElement | null): Palette {
  if (!el || typeof getComputedStyle === "undefined") return PRINT_PALETTE;
  const cs = getComputedStyle(el);
  const v = (name: string, dflt: string) => cs.getPropertyValue(name).trim() || dflt;
  return {
    ...PRINT_PALETTE,
    fg: v("--ink", PRINT_PALETTE.fg),
    muted: v("--muted-text", PRINT_PALETTE.muted),
    grid: v("--line", PRINT_PALETTE.grid),
    up: v("--teal-500", PRINT_PALETTE.up),
    down: v("--amber", PRINT_PALETTE.down),
    dim: v("--cell", PRINT_PALETTE.dim),
  };
}

export function PlotView({ spec, artifacts, className }: { spec: PlotSpec; artifacts: Artifact[]; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [palette, setPalette] = useState<Palette | null>(null);
  useEffect(() => {
    setPalette(themePalette(ref.current));
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const on = () => setPalette(themePalette(ref.current));
    mq?.addEventListener?.("change", on);
    return () => mq?.removeEventListener?.("change", on);
  }, []);
  const svg = useMemo(() => (palette ? sceneToSvg(layoutPlot(spec, artifacts), palette) : ""), [spec, artifacts, palette]);
  return <div ref={ref} className={className} style={{ width: "100%" }} dangerouslySetInnerHTML={{ __html: svg.replace("<svg ", '<svg style="width:100%;height:auto" ') }} />;
}
