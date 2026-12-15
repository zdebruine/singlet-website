import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { LEAD_SEARCH } from "@/lib/snapshot";

// The home page's picture of the atlas: one dot for every 50,000 cells, drawn as a map of cell types, the way a single-cell
// study draws its cells. The counts are the atlas's (src/generated/atlas-snapshot.json, made at every build, loaded once the
// page is up); the places are drawn, not computed. The cells of the page's example question are lit.

export const CELLS_PER_DOT = 50_000;

type Snap = { cells: number; cell_types: { label: string; parent: number }[]; ctOwn: number[] };

/**
 * A region of the map: a family of cell types and where it sits (0 to 1 across and down). Its lobes are [across, down, weight,
 * stretch, angle in degrees]: offsets from the middle, a share of the region's dots, and the shape of each island.
 */
type Group = { key: string; label: string; q: string; under: string[]; color: string; at: [number, number]; lobes: [number, number, number, number, number][] };

/** The map's regions. */
const GROUPS: Group[] = [
  { key: "lym", label: "lymphocytes", q: "lymphocytes", under: ["lymphocyte"], color: "#4fe0b5", at: [0.3, 0.34], lobes: [[0, 0, 1, 1.3, -25], [0.1, -0.1, 0.6, 1.7, -40], [-0.15, 0.13, 0.28, 1, 0]] },
  { key: "mye", label: "myeloid cells", q: "myeloid cells", under: ["myeloid leukocyte"], color: "#7cc8ff", at: [0.6, 0.17], lobes: [[0, 0, 1, 1.6, 12], [0.09, 0.07, 0.45, 1.2, 40]] },
  { key: "hem", label: "blood precursors", q: "hematopoietic precursor cells", under: ["hematopoietic precursor cell", "erythroid lineage cell", "megakaryocyte"], color: "#b8a6ff", at: [0.48, 0.43], lobes: [[0, 0, 1, 1.5, 60]] },
  { key: "epi", label: "epithelial cells", q: "epithelial cells", under: ["epithelial cell"], color: "#ffbe5c", at: [0.76, 0.55], lobes: [[0, 0, 1, 1.3, -30], [0.1, -0.08, 0.5, 1.4, -50], [-0.08, 0.1, 0.45, 1.3, 10]] },
  { key: "neu", label: "neural cells", q: "neural cells", under: ["neural cell"], color: "#f2e37a", at: [0.89, 0.22], lobes: [[0, 0, 1, 1.4, 70], [-0.05, 0.09, 0.4, 1.2, 30]] },
  { key: "end", label: "endothelial cells", q: "endothelial cells", under: ["endothelial cell"], color: "#ff9ad5", at: [0.47, 0.73], lobes: [[0, 0, 1, 1.7, -10]] },
  { key: "str", label: "stromal and muscle", q: "stromal cells", under: ["stromal cell", "muscle cell"], color: "#ff8a6e", at: [0.69, 0.87], lobes: [[0, 0, 1, 1.5, 20], [0.09, -0.03, 0.5, 1.3, -20]] },
  { key: "lin", label: "cell lines", q: "", under: ["cultured cell"], color: "#9fb5ae", at: [0.16, 0.74], lobes: [[0, 0, 1, 1.2, 40], [0.1, 0.07, 0.5, 1.3, 0], [-0.04, -0.1, 0.3, 1, 0]] },
];

/** How far a region of n dots spreads. */
const spreadOf = (n: number) => 0.0021 * Math.sqrt(n) + 0.008;

type Dot = { x: number; y: number; g: number; lit: boolean; d: number };

/** A small seeded random source, so the map is the same on every visit. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cells under each region, and the rest (other types, and cells not yet labelled). */
function countGroups(s: Snap): { counts: number[]; rest: number; leadGroup: number } {
  const n = s.cell_types.length;
  const total = new Float64Array(n);
  const kids = new Map<number, number[]>();
  s.cell_types.forEach((t, i) => kids.set(t.parent, [...(kids.get(t.parent) ?? []), i]));
  const sum = (i: number): number => {
    let v = s.ctOwn[i] ?? 0;
    for (const c of kids.get(i) ?? []) v += sum(c);
    total[i] = v;
    return v;
  };
  for (const r of kids.get(-1) ?? []) sum(r);
  const groupOf = new Map<number, number>();
  GROUPS.forEach((g, gi) => s.cell_types.forEach((t, i) => g.under.includes(t.label) && groupOf.set(i, gi)));
  const counts = GROUPS.map((_, gi) => [...groupOf].filter(([, g]) => g === gi).reduce((a, [i]) => a + total[i], 0));
  // the region holding the example's cell type: walk up from it to a region's root
  const want = LEAD_SEARCH.readings.find((r) => r.field === "cell_type")?.label;
  let leadGroup = -1;
  for (let i = s.cell_types.findIndex((t) => t.label === want); i >= 0 && leadGroup < 0; i = s.cell_types[i].parent) leadGroup = groupOf.get(i) ?? -1;
  return { counts, rest: Math.max(0, s.cells - counts.reduce((a, b) => a + b, 0)), leadGroup };
}

function layout(s: Snap): { dots: Dot[]; counts: number[]; rest: number; lit: number } {
  const { counts, rest, leadGroup } = countGroups(s);
  const r = rng(20261215);
  const gauss = () => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
  const dots: Dot[] = [];
  const clamp = (v: number) => Math.min(0.985, Math.max(0.015, v));
  GROUPS.forEach((g, gi) => {
    const n = Math.round(counts[gi] / CELLS_PER_DOT);
    const sd = spreadOf(n);
    const w = g.lobes.reduce((a, l) => a + l[2], 0);
    for (let k = 0; k < n; k++) {
      let pick = r() * w;
      const [dx, dy, wt, stretch, deg] = g.lobes.find((l) => (pick -= l[2]) <= 0) ?? g.lobes[0];
      const s2 = sd * (wt < 1 ? 0.62 : 1);
      const u = gauss() * s2 * stretch;
      const v = (gauss() * s2) / Math.sqrt(stretch);
      const t = (deg * Math.PI) / 180;
      dots.push({ x: clamp(g.at[0] + dx + u * Math.cos(t) - v * Math.sin(t)), y: clamp(g.at[1] + dy + u * Math.sin(t) + v * Math.cos(t)), g: gi, lit: false, d: 0 });
    }
  });
  // everything else (other types, cells not yet labelled): a faint scatter behind the regions
  for (let k = 0, n = Math.round(rest / CELLS_PER_DOT); k < n; k++) dots.push({ x: 0.02 + r() * 0.96, y: 0.02 + r() * 0.96, g: -1, lit: false, d: 0 });
  // the example's cells: the dots of its region nearest one of its islands
  const lit = leadGroup >= 0 ? Math.min(Math.round(LEAD_SEARCH.cells / CELLS_PER_DOT), dots.filter((d) => d.g === leadGroup).length) : 0;
  if (lit) {
    const g = GROUPS[leadGroup];
    const [dx, dy] = g.lobes[1] ?? g.lobes[0];
    const [cx, cy] = [g.at[0] + dx, g.at[1] + dy];
    dots
      .filter((d) => d.g === leadGroup)
      .sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))
      .slice(0, lit)
      .forEach((d) => (d.lit = true));
  }
  for (const d of dots) d.d = Math.hypot(d.x - 0.5, d.y - 0.5);
  return { dots, counts, rest, lit };
}

const fmtM = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : `${Math.round(n / 1e3)}k`);

export function AtlasField({ className }: { className?: string }) {
  const nav = useNavigate();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [map, setMap] = useState<ReturnType<typeof layout> | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const born = useRef(0);

  useEffect(() => {
    let live = true;
    void import("@/generated/atlas-snapshot.json").then((m) => live && setMap(layout((m.default ?? m) as unknown as Snap)));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box || !map) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!born.current) born.current = performance.now() - (still ? 1e5 : 0);
    let raf = 0;
    const draw = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
      const c = el.getContext("2d");
      if (!c) return;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);
      const t = (performance.now() - born.current) / 1000;
      const rad = Math.max(1.6, Math.min(2.6, w / 300));
      const lightUp = Math.min(1, Math.max(0, (t - 1.5) / 0.7));
      for (const d of map.dots) {
        const appear = Math.min(1, Math.max(0, (t * 1.25 - d.d * 1.4) / 0.35));
        if (!appear) continue;
        const x = d.x * w;
        const y = d.y * h;
        if (d.g < 0) {
          c.fillStyle = `rgba(150,170,165,${0.13 * appear})`;
          c.beginPath();
          c.arc(x, y, rad * 0.6, 0, 7);
          c.fill();
          continue;
        }
        const on = hover === null ? true : hover === d.g;
        const lit = d.lit && hover === null;
        c.globalAlpha = appear * (hover === null ? (lit ? 1 : 1 - 0.45 * lightUp * (map.lit ? 1 : 0)) : on ? 1 : 0.22);
        c.fillStyle = lit && lightUp > 0 ? mix(GROUPS[d.g].color, "#ffffff", lightUp * 0.85) : GROUPS[d.g].color;
        c.beginPath();
        c.arc(x, y, rad * (lit ? 1 + 0.25 * lightUp : 1) * (0.4 + 0.6 * appear), 0, 7);
        c.fill();
      }
      c.globalAlpha = 1;
      // region names
      c.font = `500 ${w < 420 ? 10 : 11.5}px "IBM Plex Mono", ui-monospace, monospace`;
      c.textBaseline = "middle";
      c.textAlign = "center";
      GROUPS.forEach((g, gi) => {
        const n = map.counts[gi];
        if (n < CELLS_PER_DOT * 20) return;
        const sd = spreadOf(n / CELLS_PER_DOT);
        const text = `${g.label} ${fmtM(n)}`;
        const half = c.measureText(text).width / 2 + 4;
        const x = Math.min(w - half, Math.max(half, g.at[0] * w));
        const y = Math.max(10, (g.at[1] - sd * 2.5) * h);
        c.globalAlpha = Math.min(1, Math.max(0, t - 1)) * (hover === null || hover === gi ? 0.95 : 0.35);
        // a halo in the ground's colour keeps the name legible over its dots
        c.lineJoin = "round";
        c.lineWidth = 5;
        c.strokeStyle = "rgba(7,11,10,0.92)";
        c.strokeText(text, x, y);
        c.fillStyle = g.color;
        c.fillText(text, x, y);
      });
      c.globalAlpha = 1;
      if (t < 3) raf = requestAnimationFrame(draw);
    };
    draw();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      draw();
    });
    ro?.observe(box);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [map, hover]);

  /** The region under the pointer: the nearest dot within a few pixels. */
  const regionAt = (px: number, py: number): number | null => {
    const box = wrap.current;
    if (!box || !map) return null;
    const w = box.clientWidth;
    const h = box.clientHeight;
    let best = 14 * 14;
    let g: number | null = null;
    for (const d of map.dots) {
      if (d.g < 0) continue;
      const dx = d.x * w - px;
      const dy = d.y * h - py;
      const dd = dx * dx + dy * dy;
      if (dd < best) {
        best = dd;
        g = d.g;
      }
    }
    return g;
  };

  return (
    <div
      ref={wrap}
      className={className}
      style={{ position: "relative", cursor: hover !== null && GROUPS[hover].q ? "pointer" : "default" }}
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const g = regionAt(e.clientX - r.left, e.clientY - r.top);
        setHover(g);
        setTip(g === null ? null : { x: e.clientX - r.left, y: e.clientY - r.top });
      }}
      onMouseLeave={() => (setHover(null), setTip(null))}
      onClick={() => {
        if (hover !== null && GROUPS[hover].q) nav(`/search?q=${encodeURIComponent(GROUPS[hover].q)}`);
      }}
    >
      <canvas ref={canvas} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      {map && hover !== null && tip && (
        <span className={`hp-tip${tip.x > (wrap.current?.clientWidth ?? 0) * 0.55 ? " flip" : ""}`} style={{ left: tip.x > (wrap.current?.clientWidth ?? 0) * 0.55 ? tip.x - 14 : tip.x + 14, top: tip.y - 10 }}>
          <b>{GROUPS[hover].label}</b> {map.counts[hover].toLocaleString("en-US")} cells
          {GROUPS[hover].q && <i> · click to search</i>}
        </span>
      )}
    </div>
  );
}

/** A colour part way to another (hex in, rgb out). */
function mix(a: string, b: string, k: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(",")})`;
}
