/**
 * Artwork drawn in the language of the logo: a population of square cells with one lit (the field behind the
 * home page's search box), and one small diagram per layer of a sample (/about). Inline SVG coloured from tokens
 * (styles/landing.css), so it follows the colour scheme and costs no requests.
 */
import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Deterministic 0..1 value for a grid position, so the server and the browser draw the same field. */
function noise(x: number, y: number, seed: number): number {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(seed + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * A field of cells that thins out away from a focal point. `lit` cells take the brand teal; a few others breathe.
 */
export function CellField({
  cols,
  rows,
  size = 22,
  gap = 7,
  seed = 7,
  focus = [0.5, 0.5],
  reach = 0.75,
  density = 0.86,
  lit = [],
  live = 0.05,
  className,
  style,
}: {
  cols: number;
  rows: number;
  size?: number;
  gap?: number;
  seed?: number;
  /** Where the field is densest, as a fraction of its width and height. */
  focus?: [number, number];
  /** How far from the focus the cells reach, as a fraction of the diagonal. */
  reach?: number;
  density?: number;
  lit?: [number, number][];
  /** Share of cells that breathe. */
  live?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const step = size + gap;
  const w = cols * step - gap;
  const h = rows * step - gap;
  const diag = Math.hypot(cols, rows);
  // Whole numbers keep the path data short.
  const r = Math.max(1, Math.round(size * 0.16));
  const inner = size - 2 * r;
  // Still cells are merged into one path per tone and opacity step: a rounded square is a smaller square with a
  // round-joined stroke. A field of a thousand cells stays a few kilobytes of markup.
  const groups = new Map<string, string>();
  const living: ReactNode[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const isLit = lit.some(([lx, ly]) => lx === x && ly === y);
      const d = Math.hypot(x - focus[0] * (cols - 1), y - focus[1] * (rows - 1)) / (diag * reach);
      const fade = Math.max(0, 1 - d);
      const n = noise(x, y, seed);
      if (!isLit && (n > density || fade < 0.08)) continue;
      const tone = isLit ? "var(--tile-lit)" : n < 0.5 ? "var(--tile)" : n < 0.76 ? "var(--tile-2)" : "var(--tile-3)";
      const o = isLit ? 1 : Math.max(0.1, Math.round(Math.min(1, fade * 1.25) * 10) / 10);
      if (!isLit && noise(x, y, seed + 31) < live) {
        living.push(
          <rect key={`${x}-${y}`} x={x * step} y={y * step} width={size} height={size} rx={r} fill={tone} className="lp-cell-live" style={{ "--o": o, "--d": `${(noise(x, y, seed + 5) * 5).toFixed(1)}s` } as CSSProperties} />
        );
        continue;
      }
      const key = `${tone}|${o}`;
      groups.set(key, `${groups.get(key) ?? ""}M${x * step + r} ${y * step + r}h${inner}v${inner}h${-inner}z`);
    }
  }
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} style={style} aria-hidden="true" focusable="false" preserveAspectRatio="xMidYMid slice">
      {[...groups].map(([key, d]) => {
        const [tone, o] = key.split("|");
        return <path key={key} d={d} fill={tone} stroke={tone} strokeWidth={2 * r} strokeLinejoin="round" opacity={o === "1" ? undefined : o} />;
      })}
      {living}
    </svg>
  );
}

// ── Layer drawings: one small diagram per layer of a sample ──────────────────────────────────────────────────────────

const LINE = "var(--art-line)";
const SOFT = "var(--art-soft)";
const LIT = "var(--tile-lit)";
const T1 = "var(--tile)";
const T2 = "var(--tile-2)";
const T3 = "var(--tile-3)";

function Glyph({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 240 112" className={cn("block w-full h-auto", className)} aria-hidden="true" focusable="false" fill="none" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

/** A gene: three exons on an intron line. Shared by the splicing drawings. */
function GeneModel({ y = 88 }: { y?: number }) {
  return (
    <>
      <path d={`M14 ${y + 7}H226`} stroke={SOFT} strokeWidth="1.5" />
      {[
        [30, 46],
        [104, 34],
        [172, 44],
      ].map(([x, w]) => (
        <rect key={x} x={x} y={y} width={w} height="14" rx="2" fill={T2} stroke={LINE} strokeWidth="1.5" />
      ))}
    </>
  );
}

/** Reads over exons (spliced, lit) and reads that run into an intron (unspliced, outlined). */
export function GlyphSpliced() {
  return (
    <Glyph>
      <GeneModel />
      {/* spliced read: two blocks joined across the intron */}
      <rect x="44" y="60" width="30" height="8" rx="2" fill={LIT} />
      <rect x="106" y="60" width="26" height="8" rx="2" fill={LIT} />
      <path d="M74 64 L90 54 L106 64" stroke={LIT} strokeWidth="1.5" />
      <rect x="112" y="44" width="24" height="8" rx="2" fill={LIT} />
      <rect x="176" y="44" width="30" height="8" rx="2" fill={LIT} />
      <path d="M136 48 L156 38 L176 48" stroke={LIT} strokeWidth="1.5" />
      <rect x="34" y="28" width="36" height="8" rx="2" fill={LIT} />
      {/* unspliced reads: cross an exon edge or lie in the intron */}
      <rect x="62" y="44" width="34" height="8" rx="2" fill="var(--fig)" stroke={LINE} strokeWidth="1.5" />
      <rect x="142" y="60" width="26" height="8" rx="2" fill="var(--fig)" stroke={LINE} strokeWidth="1.5" />
      <rect x="84" y="28" width="30" height="8" rx="2" fill="var(--fig)" stroke={LINE} strokeWidth="1.5" />
    </Glyph>
  );
}

/** Arcs between exons, thicker where more reads cross the junction. */
export function GlyphJunctions() {
  return (
    <Glyph>
      <GeneModel />
      <path d="M76 86 Q90 44 104 86" stroke={LIT} strokeWidth="5" />
      <path d="M138 86 Q155 50 172 86" stroke={LIT} strokeWidth="3" />
      <path d="M76 86 Q124 -2 172 86" stroke={T3} strokeWidth="1.8" strokeDasharray="1 5" />
      <circle cx="76" cy="86" r="3" fill="var(--fig)" stroke={LINE} strokeWidth="1.5" />
      <circle cx="104" cy="86" r="3" fill="var(--fig)" stroke={LINE} strokeWidth="1.5" />
      <circle cx="138" cy="86" r="3" fill="var(--fig)" stroke={LINE} strokeWidth="1.5" />
      <circle cx="172" cy="86" r="3" fill="var(--fig)" stroke={LINE} strokeWidth="1.5" />
    </Glyph>
  );
}

/** Coverage along a 3' end that stops at two polyadenylation sites. */
export function GlyphPolyA() {
  return (
    <Glyph>
      <path d="M14 95H226" stroke={SOFT} strokeWidth="1.5" />
      <rect x="24" y="88" width="52" height="14" rx="2" fill={T2} stroke={LINE} strokeWidth="1.5" />
      <rect x="76" y="91" width="120" height="8" rx="2" fill={T1} stroke={LINE} strokeWidth="1.5" />
      <path d="M30 80 C52 80 62 34 92 32 C112 31 118 40 128 40 L128 80 Z" fill={T3} />
      <path d="M128 80 L128 54 C146 52 156 60 180 60 L180 80 Z" fill={T2} />
      <path d="M128 22V84" stroke={LIT} strokeWidth="2" strokeDasharray="2 4" />
      <path d="M180 22V84" stroke={LIT} strokeWidth="2" strokeDasharray="2 4" />
      <rect x="121" y="10" width="14" height="14" rx="3" fill={LIT} />
      <rect x="173" y="10" width="14" height="14" rx="3" fill={LIT} />
      <text x="204" y="99" fontFamily="IBM Plex Mono, monospace" fontSize="10" fill={SOFT} stroke="none">
        AAA
      </text>
    </Glyph>
  );
}

/** Copies of repeat families scattered along the genome, reads piled on one family. */
export function GlyphTE() {
  const arrow = (x: number, y: number, fill: string, flip = false) => (
    <path key={`${x}-${flip}`} d={flip ? `M${x + 26} ${y}H${x + 8}L${x} ${y + 7}L${x + 8} ${y + 14}H${x + 26}Z` : `M${x} ${y}H${x + 18}L${x + 26} ${y + 7}L${x + 18} ${y + 14}H${x}Z`} fill={fill} stroke={LINE} strokeWidth="1.5" />
  );
  return (
    <Glyph>
      <path d="M14 95H226" stroke={SOFT} strokeWidth="1.5" />
      {arrow(22, 88, T2)}
      {arrow(64, 88, LIT)}
      {arrow(106, 88, T2, true)}
      {arrow(148, 88, LIT, true)}
      {arrow(190, 88, T2)}
      {[0, 1, 2, 3].map((i) => (
        <rect key={`a${i}`} x={62 + (i % 2) * 6} y={72 - i * 12} width="26" height="7" rx="2" fill={T3} />
      ))}
      {[0, 1, 2].map((i) => (
        <rect key={`b${i}`} x={148 + (i % 2) * 5} y={72 - i * 12} width="24" height="7" rx="2" fill={T3} />
      ))}
      <rect x="24" y="72" width="20" height="7" rx="2" fill={T1} />
      <rect x="192" y="72" width="22" height="7" rx="2" fill={T1} />
    </Glyph>
  );
}

/** V, D and J segments; one of each joined into the receptor a cell uses. */
export function GlyphVDJ() {
  const seg = (x: number, w: number, on: boolean) => <rect key={x} x={x} y="18" width={w} height="16" rx="2" fill={on ? LIT : T2} stroke={LINE} strokeWidth="1.5" />;
  const label = (x: number, t: string) => (
    <text key={t} x={x} y="104" textAnchor="middle" fontFamily="IBM Plex Mono, monospace" fontSize="11" fontWeight="500" fill="var(--foreground)" stroke="none">
      {t}
    </text>
  );
  return (
    <Glyph>
      <path d="M14 26H226" stroke={SOFT} strokeWidth="1.5" />
      {[20, 46, 72, 98].map((x, i) => seg(x, 20, i === 1))}
      {[134, 150, 166].map((x, i) => seg(x, 10, i === 2))}
      {[194, 210].map((x, i) => seg(x, 12, i === 0))}
      <path d="M56 36 C56 58 96 52 96 70" stroke={LINE} strokeWidth="1.5" />
      <path d="M171 36 C171 54 124 54 124 70" stroke={LINE} strokeWidth="1.5" />
      <path d="M200 36 C200 60 146 54 146 70" stroke={LINE} strokeWidth="1.5" />
      <rect x="78" y="70" width="36" height="18" rx="2" fill={LIT} stroke={LINE} strokeWidth="1.5" />
      <rect x="114" y="70" width="20" height="18" fill={T3} stroke={LINE} strokeWidth="1.5" />
      <rect x="134" y="70" width="26" height="18" rx="2" fill={LIT} stroke={LINE} strokeWidth="1.5" />
      {label(96, "V")}
      {label(124, "D")}
      {label(147, "J")}
    </Glyph>
  );
}

/** Most reads map to the host genome; a few belong to microbes. */
export function GlyphNonHost() {
  return (
    <Glyph>
      <rect x="18" y="70" width="128" height="16" rx="2" fill={T2} stroke={LINE} strokeWidth="1.5" />
      {[
        [26, 54, 30],
        [62, 54, 26],
        [96, 54, 34],
        [40, 40, 28],
        [78, 40, 30],
        [56, 26, 26],
      ].map(([x, y, w]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={w} height="7" rx="2" fill={T3} />
      ))}
      <circle cx="186" cy="38" r="17" stroke={LINE} strokeWidth="1.5" fill="var(--fig)" />
      <circle cx="210" cy="78" r="11" stroke={LINE} strokeWidth="1.5" fill="var(--fig)" />
      <circle cx="170" cy="84" r="8" stroke={SOFT} strokeWidth="1.5" fill="var(--fig)" />
      <path d="M176 26 A17 17 0 0 1 201 31" stroke={LIT} strokeWidth="5" />
      <path d="M201 73 A11 11 0 0 1 219 76" stroke={LIT} strokeWidth="4" />
      <path d="M150 78 L160 82" stroke={SOFT} strokeWidth="1.5" strokeDasharray="2 3" />
    </Glyph>
  );
}

/** One drawing per layer, in the order of MODALITIES (Modalities.tsx). */
export const LAYER_ART: ReactNode[] = [<GlyphSpliced key="spliced" />, <GlyphJunctions key="junctions" />, <GlyphPolyA key="polya" />, <GlyphTE key="te" />, <GlyphVDJ key="vdj" />, <GlyphNonHost key="nonhost" />];
