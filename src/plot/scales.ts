/** Minimal scales: linear, log10, band. Each maps a domain to a pixel range and gives readable ticks. */

export interface Scale {
  (v: number): number;
  domain: [number, number];
  range: [number, number];
  invert(px: number): number;
  ticks(count?: number): number[];
  format(v: number): string;
}

const E10 = Math.sqrt(50), E5 = Math.sqrt(10), E2 = Math.sqrt(2);
export function tickStep(lo: number, hi: number, count: number): number {
  const span = Math.abs(hi - lo) || 1;
  const step0 = span / Math.max(1, count);
  const pow = 10 ** Math.floor(Math.log10(step0));
  const err = step0 / pow;
  return pow * (err >= E10 ? 10 : err >= E5 ? 5 : err >= E2 ? 2 : 1);
}
export function niceTicks(lo: number, hi: number, count = 5): number[] {
  if (!isFinite(lo) || !isFinite(hi)) return [];
  if (lo === hi) return [lo];
  const rev = hi < lo; if (rev) [lo, hi] = [hi, lo];
  const step = tickStep(lo, hi, count);
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : +v.toPrecision(12));
  return rev ? out.reverse() : out;
}
export function niceDomain(lo: number, hi: number, count = 5): [number, number] {
  if (lo === hi) { const d = Math.abs(lo) * 0.1 || 1; return [lo - d, hi + d]; }
  const step = tickStep(lo, hi, count);
  return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step];
}

export function formatNumber(v: number, step?: number): string {
  if (!isFinite(v)) return "";
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(a >= 1e6 ? 1 : 0).replace("e+", "e");
  if (a >= 1e4) return (v / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "k";
  const dec = step !== undefined ? Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) : a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return v.toFixed(Math.min(dec, 4)).replace(/^-0$/, "0");
}

export function linear(domain: [number, number], range: [number, number]): Scale {
  const [d0, d1] = domain, [r0, r1] = range;
  const k = (r1 - r0) / (d1 - d0 || 1);
  const s = ((v: number) => r0 + (v - d0) * k) as Scale;
  s.domain = domain; s.range = range;
  s.invert = (px) => d0 + (px - r0) / k;
  s.ticks = (count = 5) => niceTicks(d0, d1, count);
  s.format = (v) => formatNumber(v, tickStep(d0, d1, 5));
  return s;
}

export function log10(domain: [number, number], range: [number, number]): Scale {
  const l0 = Math.log10(Math.max(domain[0], 1e-300)), l1 = Math.log10(Math.max(domain[1], 1e-300));
  const inner = linear([l0, l1], range);
  const s = ((v: number) => inner(Math.log10(Math.max(v, 1e-300)))) as Scale;
  s.domain = domain; s.range = range;
  s.invert = (px) => 10 ** inner.invert(px);
  s.ticks = () => { const out: number[] = []; for (let e = Math.ceil(l0); e <= Math.floor(l1); e++) out.push(10 ** e); return out.length >= 2 ? out : niceTicks(domain[0], domain[1]); };
  s.format = (v) => (v >= 1e4 || v < 1e-2 ? `1e${Math.round(Math.log10(v))}` : formatNumber(v));
  return s;
}

export interface Band {
  (key: string): number; // start of the band
  bandwidth: number;
  step: number;
  domain: string[];
  range: [number, number];
  center(key: string): number;
  indexAt(px: number): number;
}
export function band(domain: string[], range: [number, number], paddingInner = 0.15, paddingOuter = 0.08): Band {
  const n = domain.length || 1;
  const [r0, r1] = range;
  const step = (r1 - r0) / Math.max(1, n - paddingInner + paddingOuter * 2);
  const bw = step * (1 - paddingInner);
  const start = r0 + step * paddingOuter;
  const idx = new Map(domain.map((d, i) => [d, i]));
  const b = ((key: string) => start + (idx.get(key) ?? 0) * step) as Band;
  b.bandwidth = bw; b.step = step; b.domain = domain; b.range = range;
  b.center = (key) => b(key) + bw / 2;
  b.indexAt = (px) => { const i = Math.floor((px - start + (step - bw) / 2) / step); return i >= 0 && i < domain.length ? i : -1; };
  return b;
}

export function extent(values: ArrayLike<number>, mask?: Uint8Array | ((i: number) => boolean)): [number, number] {
  let lo = Infinity, hi = -Infinity;
  if (mask instanceof Uint8Array) { for (let i = 0; i < values.length; i++) { if (!mask[i]) continue; const v = values[i]; if (v < lo) lo = v; if (v > hi) hi = v; } }
  else for (let i = 0; i < values.length; i++) { if (mask && !mask(i)) continue; const v = values[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  return lo <= hi ? [lo, hi] : [0, 1];
}

/** Robust extent: the 0.5th-99.5th percentile, so one outlier cannot flatten a color ramp. */
export function quantileExtent(values: ArrayLike<number>, q = 0.005): [number, number] {
  const n = values.length; if (!n) return [0, 1];
  const step = Math.max(1, Math.floor(n / 20000));
  const tmp: number[] = []; for (let i = 0; i < n; i += step) if (isFinite(values[i])) tmp.push(values[i]);
  const s = Float64Array.from(tmp).sort();
  const lo = s[Math.floor(q * (s.length - 1))], hi = s[Math.ceil((1 - q) * (s.length - 1))];
  return lo < hi ? [lo, hi] : extent(values);
}
