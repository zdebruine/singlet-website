/**
 * Live totals for the prerendered home page. scripts/prerender.mjs writes the build-time totals into the HTML twice: as the
 * numbers in the text and as `<script id="atlas-stats">` holding the same three values. `fillHomeTotals` swaps both for the live
 * ones, so a reader that runs no JavaScript (a crawler, a link preview) sees current numbers between deploys, and the app, which
 * seeds its first render from that script (src/lib/snapshot.ts), still hydrates against identical text.
 */

export interface HomeTotals {
  cells_in_files: number;
  samples_in_files: number;
  studies_with_files: number;
}

const KEYS: (keyof HomeTotals)[] = ["cells_in_files", "samples_in_files", "studies_with_files"];

/** Same output as fmtCompact in src/lib/catalog-display.ts (a test keeps the two equal). */
export function compact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e9) return (n / 1e9).toFixed(abs >= 1e10 ? 0 : 1).replace(/\.0$/, "") + "B";
  if (abs >= 1e6) return (n / 1e6).toFixed(abs >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (abs >= 1e3) return (n / 1e3).toFixed(abs >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K";
  return n.toLocaleString("en-US");
}

/** The atlas's cell count as the home page writes it: millions with one decimal ("162.7M"). The page imports this, so the two agree. */
export function millions(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : whole(n);
}

/** The cell count as the home hero's sentence writes it: whole millions in words ("193 million"). The hero imports this. */
export function roundMillions(n: number): string {
  return `${Math.round(n / 1e6)} million`;
}

/** Same output as fmtInt in src/lib/catalog-display.ts. */
export function whole(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

const TAG = /<script type="application\/json" id="atlas-stats">([\s\S]*?)<\/script>/;

function readTotals(x: unknown): HomeTotals | null {
  if (!x || typeof x !== "object") return null;
  const r = x as Record<string, unknown>;
  const out = {} as HomeTotals;
  for (const k of KEYS) {
    const v = r[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return null;
    out[k] = v;
  }
  return out;
}

/** The totals the page was built with, or null when the HTML carries none. */
export function builtTotals(html: string): HomeTotals | null {
  const m = TAG.exec(html);
  if (!m) return null;
  try {
    return readTotals(JSON.parse(m[1]));
  } catch {
    return null;
  }
}

/** The HTML with its built totals replaced by `live`. The HTML is returned as it came when it holds no totals or nothing changed. */
export function fillHomeTotals(html: string, live: HomeTotals): string {
  const built = builtTotals(html);
  if (!built) return html;
  let out = html;
  const swap = (from: string, to: string) => {
    if (from !== to) out = out.split(`>${from}<`).join(`>${to}<`);
  };
  swap(compact(built.cells_in_files), compact(live.cells_in_files));
  swap(millions(built.cells_in_files), millions(live.cells_in_files));
  swap(roundMillions(built.cells_in_files), roundMillions(live.cells_in_files));
  swap(whole(built.samples_in_files), whole(live.samples_in_files));
  swap(whole(built.studies_with_files), whole(live.studies_with_files));
  return out.replace(TAG, `<script type="application/json" id="atlas-stats">${JSON.stringify(live)}</script>`);
}

export { readTotals };
