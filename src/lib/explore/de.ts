/**
 * Differential expression on sums per donor or sample, in plain arithmetic that runs in a browser worker: edgeR's filterByExpr and TMM,
 * then limma-trend (log counts per million with prior 3, least squares, moderated t with a trended prior). Any full-rank design works,
 * so a paired design is `~ donor + side`. The same moderated t on logit shares tests composition (propeller's transform). Checked
 * against limma 3.64 and edgeR 4.6 on real studies (src/test/explore-de.test.ts).
 *
 * Counts are Float64Array of G x S, row-major: gene g, unit s at g * S + s.
 */

// ── special functions ──────────────────────────────────────────────────────
function lgamma(x: number) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015;
  for (let j = 0; j < 6; j++) s += c[j] / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}
function digamma(x: number) { let r = 0; while (x < 6) { r -= 1 / x; x += 1; } const f = 1 / (x * x); return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132)))); }
function trigamma(x: number) { let r = 0; while (x < 6) { r += 1 / (x * x); x += 1; } const f = 1 / (x * x); return r + 1 / x + f / 2 + (f / x) * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f / 30))); }
function tetragamma(x: number) { let r = 0; while (x < 6) { r -= 2 / (x * x * x); x += 1; } const f = 1 / (x * x); return r - f - f / x - (f * f) * (0.5 - f * (1 / 6 - f * (1 / 6 - f * 0.3))); }
/** limma::trigammaInverse: Newton iterations on 1/trigamma. */
export function trigammaInverse(x: number) {
  if (x > 1e7) return 1 / Math.sqrt(x);
  if (x < 1e-6) return 1 / x;
  let y = 0.5 + 1 / x;
  for (let i = 0; i < 50; i++) { const tri = trigamma(y); const dif = (tri * (1 - tri / x)) / tetragamma(y); y += dif; if (-dif / y < 1e-8) break; }
  return y;
}
function betacf(a: number, b: number, x: number) {
  const FPMIN = 1e-300; let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - (qab * x) / qap; if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
  for (let m = 1; m <= 300; m++) { const m2 = 2 * m; let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-16) break; }
  return h;
}
function ibeta(a: number, b: number, x: number) { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x)); return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b; }
/** two-sided p of a t statistic; df may be Infinity (normal). */
export function pt2(t: number, df: number): number {
  if (!Number.isFinite(df)) { const z = Math.abs(t) / Math.SQRT2; return erfc(z); }
  return ibeta(df / 2, 0.5, df / (df + t * t));
}
function erfc(x: number) { const z = Math.abs(x), t = 1 / (1 + 0.5 * z); const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))); return x >= 0 ? r : 2 - r; }
export function bh(p: ArrayLike<number>) { const n = p.length, o = Array.from({ length: n }, (_, i) => i).sort((a, b) => p[a] - p[b]), q = new Float64Array(n); let m = 1; for (let k = n - 1; k >= 0; k--) { m = Math.min(m, (p[o[k]] * n) / (k + 1)); q[o[k]] = m; } return q; }

// ── small linear algebra ───────────────────────────────────────────────────
/** Cholesky solve of the p x p system A (row-major, symmetric positive definite); returns the inverse of A. */
function cholInv(A: Float64Array, p: number) {
  const L = new Float64Array(p * p);
  for (let i = 0; i < p; i++) for (let j = 0; j <= i; j++) { let s = A[i * p + j]; for (let k = 0; k < j; k++) s -= L[i * p + k] * L[j * p + k]; if (i === j) { if (s <= 0) throw new Error("design is not of full rank"); L[i * p + i] = Math.sqrt(s); } else L[i * p + j] = s / L[j * p + j]; }
  const Li = new Float64Array(p * p);
  for (let i = 0; i < p; i++) { Li[i * p + i] = 1 / L[i * p + i]; for (let j = 0; j < i; j++) { let s = 0; for (let k = j; k < i; k++) s -= L[i * p + k] * Li[k * p + j]; Li[i * p + j] = s / L[i * p + i]; } }
  const inv = new Float64Array(p * p);
  for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) { let s = 0; for (let k = Math.max(i, j); k < p; k++) s += Li[k * p + i] * Li[k * p + j]; inv[i * p + j] = s; }
  return inv;
}

// ── edgeR pieces ───────────────────────────────────────────────────────────
function quantile7(sorted: ArrayLike<number>, p: number) { const h = (sorted.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h); return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]); }
function ranksAvg(v: ArrayLike<number>) { const n = v.length, o = Array.from({ length: n }, (_, i) => i).sort((a, b) => v[a] - v[b]), r = new Float64Array(n); let i = 0; while (i < n) { let j = i; while (j + 1 < n && v[o[j + 1]] === v[o[i]]) j++; const a = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[o[k]] = a; i = j + 1; } return r; }
/** edgeR::calcNormFactors(method = "TMM") with its defaults. */
export function tmm(counts: Float64Array, G: number, S: number, lib: Float64Array) {
  const keep: number[] = []; for (let g = 0; g < G; g++) { let any = false; for (let s = 0; s < S; s++) if (counts[g * S + s] > 0) { any = true; break; } if (any) keep.push(g); }
  const f75 = new Float64Array(S);
  for (let s = 0; s < S; s++) { const col = keep.map((g) => counts[g * S + s] / lib[s]).sort((a, b) => a - b); f75[s] = quantile7(col, 0.75); }
  const m75 = f75.reduce((a, b) => a + b, 0) / S; let ref = 0; for (let s = 1; s < S; s++) if (Math.abs(f75[s] - m75) < Math.abs(f75[ref] - m75)) ref = s;
  const f = new Float64Array(S);
  for (let s = 0; s < S; s++) {
    const logR: number[] = [], absE: number[] = [], v: number[] = [];
    for (const g of keep) { const o = counts[g * S + s], r = counts[g * S + ref]; if (o <= 0 || r <= 0) continue; const lo = Math.log2(o / lib[s]), lr = Math.log2(r / lib[ref]); const a = (lo + lr) / 2; if (a <= -1e10) continue; logR.push(lo - lr); absE.push(a); v.push((lib[s] - o) / lib[s] / o + (lib[ref] - r) / lib[ref] / r); }
    let mx = 0; for (const x of logR) mx = Math.max(mx, Math.abs(x));
    if (mx < 1e-6) { f[s] = 1; continue; }
    const n = logR.length, loL = Math.floor(n * 0.3) + 1, hiL = n + 1 - loL, loS = Math.floor(n * 0.05) + 1, hiS = n + 1 - loS; const rL = ranksAvg(logR), rS = ranksAvg(absE);
    let num = 0, den = 0; for (let i = 0; i < n; i++) if (rL[i] >= loL && rL[i] <= hiL && rS[i] >= loS && rS[i] <= hiS) { num += logR[i] / v[i]; den += 1 / v[i]; }
    f[s] = Math.pow(2, num / den);
  }
  let gm = 0; for (let s = 0; s < S; s++) gm += Math.log(f[s]); gm = Math.exp(gm / S);
  return f.map((x) => x / gm);
}
/** edgeR::filterByExpr with its defaults; `minGroup` is the smallest group size. Uses raw library sizes, as filterByExpr on a matrix does. */
export function filterByExpr(counts: Float64Array, G: number, S: number, lib: Float64Array, minGroup: number, { minCount = 10, minTotal = 15, largeN = 10, minProp = 0.7 } = {}) {
  const need = minGroup > largeN ? largeN + (minGroup - largeN) * minProp : minGroup;
  const sl = [...lib].sort((a, b) => a - b); const cut = (minCount / quantile7(sl, 0.5)) * 1e6; const keep: number[] = [];
  for (let g = 0; g < G; g++) { let n = 0, tot = 0; for (let s = 0; s < S; s++) { const c = counts[g * S + s]; tot += c; if ((c / lib[s]) * 1e6 >= cut) n++; } if (n >= need - 1e-14 && tot >= minTotal - 1e-14) keep.push(g); }
  return keep;
}

// ── limma pieces ───────────────────────────────────────────────────────────
/** Natural cubic spline basis (ESL 5.4) on knots k[0..K-1]; spans the same space as splines::ns(x, knots = interior, Boundary = ends, intercept = TRUE). */
function nsBasis(x: number, k: number[]) { const K = k.length, out = [1, x]; const d = (j: number) => (Math.max(0, x - k[j]) ** 3 - Math.max(0, x - k[K - 1]) ** 3) / (k[K - 1] - k[j]); const dl = d(K - 2); for (let j = 0; j < K - 2; j++) out.push(d(j) - dl); return out; }
/** limma::fitFDist with a covariate (trend) or without. Returns { df2, s20: Float64Array (per gene) }. */
export function fitFDist(x: Float64Array, df1: number, covariate: Float64Array | null) {
  const n = x.length; const sorted = [...x].map((v) => Math.max(v, 0)).sort((a, b) => a - b); let m = quantile7(sorted, 0.5); if (m === 0) m = 1;
  const e = new Float64Array(n); const adj = -digamma(df1 / 2) + Math.log(df1 / 2); for (let i = 0; i < n; i++) e[i] = Math.log(Math.max(x[i], 1e-5 * m)) + adj;
  const emean = new Float64Array(n); let evar: number;
  if (!covariate) { let mu = 0; for (const v of e) mu += v; mu /= n; let ss = 0; for (const v of e) ss += (v - mu) ** 2; evar = ss / (n - 1); emean.fill(mu); }
  else {
    const cs = [...covariate].sort((a, b) => a - b); const lo = cs[0], hi = cs[n - 1], sc = hi - lo || 1; const kn = [0, (quantile7(cs, 1 / 3) - lo) / sc, (quantile7(cs, 2 / 3) - lo) / sc, 1]; const p = 4;
    const XtX = new Float64Array(p * p), Xty = new Float64Array(p); const B = new Array<number[]>(n);
    for (let i = 0; i < n; i++) { const b = nsBasis((covariate[i] - lo) / sc, kn); B[i] = b; for (let a = 0; a < p; a++) { Xty[a] += b[a] * e[i]; for (let c = 0; c < p; c++) XtX[a * p + c] += b[a] * b[c]; } }
    const inv = cholInv(XtX, p); const beta = new Float64Array(p); for (let a = 0; a < p; a++) for (let c = 0; c < p; c++) beta[a] += inv[a * p + c] * Xty[c];
    let rss = 0; for (let i = 0; i < n; i++) { let f = 0; for (let a = 0; a < p; a++) f += B[i][a] * beta[a]; emean[i] = f; rss += (e[i] - f) ** 2; }
    evar = rss / (n - p);
  }
  evar -= trigamma(df1 / 2);
  if (evar > 0) { const df2 = 2 * trigammaInverse(evar); const a = digamma(df2 / 2) - Math.log(df2 / 2); return { df2, s20: emean.map((v) => Math.exp(v + a)) }; }
  return { df2: Infinity, s20: emean.map((v) => Math.exp(v)) };
}
/** Least squares for every gene. y: G x S row-major; X: S x p row-major; w: optional G x S weights. Returns coef (G x p), sigma2, stdevUnscaled (G x p), Amean, df. */
export function lmFit(y: Float64Array, G: number, S: number, X: Float64Array, p: number, w?: Float64Array) {
  const coef = new Float64Array(G * p), su = new Float64Array(G * p), sigma2 = new Float64Array(G), Amean = new Float64Array(G); const df = S - p;
  let inv0: Float64Array | null = null;
  if (!w) { const XtX = new Float64Array(p * p); for (let s = 0; s < S; s++) for (let a = 0; a < p; a++) for (let c = 0; c < p; c++) XtX[a * p + c] += X[s * p + a] * X[s * p + c]; inv0 = cholInv(XtX, p); }
  const XtX = new Float64Array(p * p), Xty = new Float64Array(p);
  for (let g = 0; g < G; g++) {
    let inv = inv0!; Xty.fill(0); let am = 0;
    if (w) { XtX.fill(0); for (let s = 0; s < S; s++) { const ws = w[g * S + s], ys = y[g * S + s]; am += ys; for (let a = 0; a < p; a++) { const xa = X[s * p + a] * ws; Xty[a] += xa * ys; for (let c = 0; c <= a; c++) XtX[a * p + c] += xa * X[s * p + c]; } } for (let a = 0; a < p; a++) for (let c = a + 1; c < p; c++) XtX[a * p + c] = XtX[c * p + a]; inv = cholInv(XtX, p); }
    else for (let s = 0; s < S; s++) { const ys = y[g * S + s]; am += ys; for (let a = 0; a < p; a++) Xty[a] += X[s * p + a] * ys; }
    for (let a = 0; a < p; a++) { let b = 0; for (let c = 0; c < p; c++) b += inv[a * p + c] * Xty[c]; coef[g * p + a] = b; su[g * p + a] = Math.sqrt(inv[a * p + a]); }
    let rss = 0; for (let s = 0; s < S; s++) { let f = 0; for (let a = 0; a < p; a++) f += X[s * p + a] * coef[g * p + a]; const r = y[g * S + s] - f; rss += (w ? w[g * S + s] : 1) * r * r; }
    sigma2[g] = rss / df; Amean[g] = am / S;
  }
  return { coef, sigma2, stdevUnscaled: su, Amean, df };
}
/** limma::eBayes for coefficient `k`: moderated t, p and BH q per gene. */
export function eBayes(fit: ReturnType<typeof lmFit>, G: number, p: number, k: number, trend: boolean) {
  const { df2, s20 } = fitFDist(fit.sigma2, fit.df, trend ? fit.Amean : null);
  const t = new Float64Array(G), pv = new Float64Array(G), s2post = new Float64Array(G); const dfTotal = Math.min(fit.df + df2, G * fit.df);
  for (let g = 0; g < G; g++) { s2post[g] = Number.isFinite(df2) ? (fit.df * fit.sigma2[g] + df2 * s20[g]) / (fit.df + df2) : s20[g]; t[g] = fit.coef[g * p + k] / (fit.stdevUnscaled[g * p + k] * Math.sqrt(s2post[g])); pv[g] = pt2(t[g], dfTotal); }
  return { t, p: pv, q: bh(pv), dfPrior: df2, dfTotal, s2post };
}
// ── pipelines ──────────────────────────────────────────────────────────────
export interface DeInput {
  counts: Float64Array;
  G: number;
  S: number;
  /** S x p, row-major; coefficient k is test against reference */
  X: Float64Array;
  p: number;
  k: number;
  /** units on the smaller side */
  minGroup: number;
}
export interface DeResult {
  /** index of each tested gene in the input */
  keep: Int32Array;
  lfc: Float64Array;
  /** half the width of the 95% interval */
  half: Float64Array;
  ave: Float64Array;
  t: Float64Array;
  p: Float64Array;
  q: Float64Array;
  dfPrior: number;
}

const prepare = ({ counts, G, S, minGroup }: Pick<DeInput, "counts" | "G" | "S" | "minGroup">) => {
  const lib = new Float64Array(S);
  for (let g = 0; g < G; g++) for (let s = 0; s < S; s++) lib[s] += counts[g * S + s];
  const keep = filterByExpr(counts, G, S, lib, minGroup);
  const n = keep.length;
  const sub = new Float64Array(n * S);
  for (let i = 0; i < n; i++) for (let s = 0; s < S; s++) sub[i * S + s] = counts[keep[i] * S + s];
  const kept = new Float64Array(S);
  for (let i = 0; i < n; i++) for (let s = 0; s < S; s++) kept[s] += sub[i * S + s];
  const nf = tmm(sub, n, S, kept);
  const eff = kept.map((l, s) => l * nf[s]);
  const mean = eff.reduce((a, b) => a + b, 0) / S;
  const pc = eff.map((l) => (l / mean) * 3);
  const y = new Float64Array(n * S);
  for (let i = 0; i < n; i++) for (let s = 0; s < S; s++) y[i * S + s] = Math.log2(((sub[i * S + s] + pc[s]) / (eff[s] + 2 * pc[s])) * 1e6);
  return { keep, n, y };
};

/** limma-trend on sums per unit. */
export function pseudobulkDE(x: DeInput): DeResult {
  const { keep, n, y } = prepare(x);
  if (!n) return { keep: new Int32Array(0), lfc: new Float64Array(0), half: new Float64Array(0), ave: new Float64Array(0), t: new Float64Array(0), p: new Float64Array(0), q: new Float64Array(0), dfPrior: 0 };
  const fit = lmFit(y, n, x.S, x.X, x.p);
  const eb = eBayes(fit, n, x.p, x.k, true);
  const crit = tCritical(eb.dfTotal);
  const lfc = Float64Array.from({ length: n }, (_, i) => fit.coef[i * x.p + x.k]);
  return { keep: Int32Array.from(keep), lfc, half: lfc.map((_, i) => crit * fit.stdevUnscaled[i * x.p + x.k] * Math.sqrt(eb.s2post[i])), ave: fit.Amean, t: eb.t, p: eb.p, q: eb.q, dfPrior: eb.dfPrior };
}

/** The same difference of means without a test, for sides too small to test: q and the interval are NaN. */
export function effectsOnly(x: Omit<DeInput, "X" | "p" | "k"> & { test: boolean[] }): DeResult {
  const { keep, n, y } = prepare(x);
  const none = new Float64Array(n).fill(NaN);
  const lfc = new Float64Array(n);
  const ave = new Float64Array(n);
  const [a, b] = [x.test.filter(Boolean).length, x.test.filter((v) => !v).length];
  for (let i = 0; i < n; i++)
    for (let s = 0; s < x.S; s++) {
      lfc[i] += x.test[s] ? y[i * x.S + s] / a : -y[i * x.S + s] / b;
      ave[i] += y[i * x.S + s] / x.S;
    }
  return { keep: Int32Array.from(keep), lfc, half: none, ave, t: none, p: none, q: none, dfPrior: NaN };
}

/** The two-sided 5% critical value of t. */
export function tCritical(df: number, alpha = 0.05): number {
  let [lo, hi] = [0, 1e4];
  for (let i = 0; i < 80; i++) {
    const m = (lo + hi) / 2;
    if (pt2(m, df) > alpha) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** Composition: cells per (cell type x unit), moderated t on logit shares. */
export function compositionTest(cells: Float64Array, K: number, S: number, X: Float64Array, p: number, k: number): { diff: Float64Array; t: Float64Array; p: Float64Array; q: Float64Array } {
  const y = new Float64Array(K * S);
  const tot = new Float64Array(S);
  for (let c = 0; c < K; c++) for (let s = 0; s < S; s++) tot[s] += cells[c * S + s] + 0.5;
  for (let c = 0; c < K; c++)
    for (let s = 0; s < S; s++) {
      const pr = (cells[c * S + s] + 0.5) / tot[s];
      y[c * S + s] = Math.log(pr / (1 - pr));
    }
  const fit = lmFit(y, K, S, X, p);
  const eb = eBayes(fit, K, p, k, false);
  return { diff: Float64Array.from({ length: K }, (_, i) => fit.coef[i * p + k]), t: eb.t, p: eb.p, q: eb.q };
}
