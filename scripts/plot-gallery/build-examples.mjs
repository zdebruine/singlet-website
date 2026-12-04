#!/usr/bin/env node
/**
 * Builds the plot gallery's example tables (public/plot-gallery/) from real atlas cells.
 *
 *   node scripts/plot-gallery/build-examples.mjs --umap <dir holding node_modules/umap-js> <export dir>...
 *
 * Each <export dir> is one unzipped page of /api/cells/export (matrix.mtx.gz, features.tsv.gz, obs.tsv.gz, manifest.json).
 * umap-js (MIT) is only needed here, so it is not a dependency of the site: `npm i --no-save umap-js@1.4.0` in any folder.
 * Gene sets: --genesets <Enrichr text library> (MSigDB Hallmark 2020, CC BY 4.0).
 *
 * Everything is computed from the counts: library-size normalisation, highly variable genes, PCA, a kNN graph, UMAP seeded
 * from PCA, Welch tests between two monocyte groups, hypergeometric enrichment, gene-set scores and a PC1 ordering of B-lineage
 * cells. No value is typed in by hand. The tables are examples for the renderer, not findings.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const umapDir = opt("--umap");
const gsPath = opt("--genesets");
const outDir = opt("--out") ?? "public/plot-gallery";
const dirs = argv;
if (!umapDir || !dirs.length) { console.error("usage: build-examples.mjs --umap <dir> [--genesets file] [--out dir] <export dir>..."); process.exit(2); }
const { UMAP } = createRequire(path.join(path.resolve(umapDir), "x.js"))("umap-js");
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

// Deterministic random numbers (mulberry32).
let seed = 20261204;
const rand = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const randn = () => { const u = 1 - rand(), v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

// ---------- read exports ----------
const findFile = (d, name) => { const direct = path.join(d, name); if (fs.existsSync(direct)) return direct; for (const s of fs.readdirSync(d)) { const p = path.join(d, s, name); if (fs.existsSync(p)) return p; } throw new Error(`${name} not in ${d}`); };
const gunzipText = (p) => zlib.gunzipSync(fs.readFileSync(p)).toString("utf8");

let genes = null; // [{id, symbol}]
const obs = [];
const cellStart = [0]; // CSR over cells
const idxParts = [], valParts = [];
let nnzTotal = 0;
for (const d of dirs) {
  const feats = gunzipText(findFile(d, "features.tsv.gz")).trim().split("\n").map((l) => { const [id, symbol] = l.split("\t"); return { id, symbol }; });
  if (!genes) genes = feats; else if (feats.length !== genes.length || feats[0].id !== genes[0].id) throw new Error("gene spaces differ");
  const obsLines = gunzipText(findFile(d, "obs.tsv.gz")).trim().split("\n");
  const head = obsLines[0].split("\t");
  const rows = obsLines.slice(1).map((l) => { const v = l.split("\t"); const o = {}; head.forEach((h, i) => (o[h] = v[i] ?? "")); return o; });
  // matrix: genes x cells coordinate, parse bytes directly
  const buf = zlib.gunzipSync(fs.readFileSync(findFile(d, "matrix.mtx.gz")));
  let p = 0;
  const line = () => { const s = p; while (buf[p] !== 10) p++; const r = buf.toString("latin1", s, p); p++; return r; };
  let hdr = line(); while (hdr.startsWith("%")) hdr = line();
  const [, nCells, nnz] = hdr.trim().split(/\s+/).map(Number);
  if (nCells !== rows.length) throw new Error(`obs rows ${rows.length} != matrix cells ${nCells}`);
  const gi = new Uint16Array(nnz), cj = new Uint32Array(nnz), vv = new Float32Array(nnz);
  for (let k = 0; k < nnz; k++) {
    let a = 0, b = 0, c = 0, ch;
    while ((ch = buf[p++]) !== 32) a = a * 10 + ch - 48;
    while ((ch = buf[p++]) !== 32) b = b * 10 + ch - 48;
    while ((ch = buf[p++]) !== 10 && ch !== 13) c = c * 10 + ch - 48;
    if (ch === 13) p++;
    gi[k] = a - 1; cj[k] = b - 1; vv[k] = c;
  }
  // bucket by cell
  const cnt = new Uint32Array(nCells + 1);
  for (let k = 0; k < nnz; k++) cnt[cj[k] + 1]++;
  for (let i = 0; i < nCells; i++) cnt[i + 1] += cnt[i];
  const pos = cnt.slice(0, nCells);
  const gi2 = new Uint16Array(nnz), v2 = new Float32Array(nnz);
  for (let k = 0; k < nnz; k++) { const q = pos[cj[k]]++; gi2[q] = gi[k]; v2[q] = vv[k]; }
  for (let i = 0; i < nCells; i++) cellStart.push(nnzTotal + cnt[i + 1]);
  idxParts.push(gi2); valParts.push(v2); nnzTotal += nnz;
  obs.push(...rows);
  log(`read ${d}: ${nCells} cells, ${nnz} nonzeros`);
}
const N = obs.length, G = genes.length;
const gIdx = new Uint16Array(nnzTotal), gVal = new Float32Array(nnzTotal);
{ let o = 0; for (let i = 0; i < idxParts.length; i++) { gIdx.set(idxParts[i], o); gVal.set(valParts[i], o); o += idxParts[i].length; } }
const cs = Uint32Array.from(cellStart);
log(`${N} cells x ${G} genes`);

// ---------- normalise: log1p(counts / total * 1e4) ----------
const total = new Float64Array(N), nGenes = new Uint32Array(N);
for (let i = 0; i < N; i++) { let s = 0; for (let k = cs[i]; k < cs[i + 1]; k++) s += gVal[k]; total[i] = s; nGenes[i] = cs[i + 1] - cs[i]; }
const lv = new Float32Array(nnzTotal);
for (let i = 0; i < N; i++) { const f = 1e4 / Math.max(total[i], 1); for (let k = cs[i]; k < cs[i + 1]; k++) lv[k] = Math.log1p(gVal[k] * f); }
// mitochondrial fraction
const isMt = genes.map((g) => /^MT-/.test(g.symbol));
const mtFrac = new Float32Array(N);
for (let i = 0; i < N; i++) { let m = 0; for (let k = cs[i]; k < cs[i + 1]; k++) if (isMt[gIdx[k]]) m += gVal[k]; mtFrac[i] = m / Math.max(total[i], 1); }

// per-gene stats
const gSum = new Float64Array(G), gSq = new Float64Array(G), gCells = new Uint32Array(G);
for (let k = 0; k < nnzTotal; k++) { const g = gIdx[k]; gSum[g] += lv[k]; gSq[g] += lv[k] * lv[k]; gCells[g]++; }
const gMean = new Float64Array(G), gVar = new Float64Array(G);
for (let g = 0; g < G; g++) { gMean[g] = gSum[g] / N; gVar[g] = Math.max(gSq[g] / N - gMean[g] ** 2, 0); }

// ---------- highly variable genes (binned normalised dispersion) ----------
const cand = [];
for (let g = 0; g < G; g++) if (gCells[g] >= 10 && gMean[g] > 0.0125 && !isMt[g] && !/^(RPL|RPS)\d/.test(genes[g].symbol)) cand.push(g);
const disp = new Map(cand.map((g) => [g, Math.log(gVar[g] / gMean[g] + 1e-12)]));
const sortedByMean = [...cand].sort((a, b) => gMean[a] - gMean[b]);
const nb = 20, zDisp = new Map();
for (let b = 0; b < nb; b++) {
  const part = sortedByMean.slice(Math.floor((b * sortedByMean.length) / nb), Math.floor(((b + 1) * sortedByMean.length) / nb));
  const ds = part.map((g) => disp.get(g)); const m = ds.reduce((s, x) => s + x, 0) / ds.length;
  const sd = Math.sqrt(ds.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(ds.length - 1, 1)) || 1;
  for (const g of part) zDisp.set(g, (disp.get(g) - m) / sd);
}
const hvg = [...cand].sort((a, b) => zDisp.get(b) - zDisp.get(a)).slice(0, 2000);
const H = hvg.length, hvgPos = new Int32Array(G).fill(-1); hvg.forEach((g, j) => (hvgPos[g] = j));
log(`${H} highly variable genes`);

// ---------- scaled dense HVG matrix, PCA by randomised SVD ----------
const hMean = Float64Array.from(hvg, (g) => gMean[g]), hSd = Float64Array.from(hvg, (g) => Math.sqrt(gVar[g]) || 1);
const Z = new Float32Array(N * H);
for (let i = 0; i < N; i++) {
  const row = i * H;
  for (let j = 0; j < H; j++) Z[row + j] = -hMean[j] / hSd[j];
  for (let k = cs[i]; k < cs[i + 1]; k++) { const j = hvgPos[gIdx[k]]; if (j >= 0) Z[row + j] = (lv[k] - hMean[j]) / hSd[j]; }
  for (let j = 0; j < H; j++) { const v = Z[row + j]; if (v > 10) Z[row + j] = 10; }
}
const K = 30, L = K + 10;
const matmulZ = (Om, cols) => { const Y = new Float64Array(N * cols); for (let i = 0; i < N; i++) { const r = i * H, yr = i * cols; for (let j = 0; j < H; j++) { const z = Z[r + j]; if (z === 0) continue; const oj = j * cols; for (let c = 0; c < cols; c++) Y[yr + c] += z * Om[oj + c]; } } return Y; };
const matmulZt = (Q, cols) => { const B = new Float64Array(H * cols); for (let i = 0; i < N; i++) { const r = i * H, qr = i * cols; for (let j = 0; j < H; j++) { const z = Z[r + j]; if (z === 0) continue; const bj = j * cols; for (let c = 0; c < cols; c++) B[bj + c] += z * Q[qr + c]; } } return B; };
const orth = (Y, n, cols) => { for (let c = 0; c < cols; c++) { for (let d = 0; d < c; d++) { let dot = 0; for (let i = 0; i < n; i++) dot += Y[i * cols + c] * Y[i * cols + d]; for (let i = 0; i < n; i++) Y[i * cols + c] -= dot * Y[i * cols + d]; } let nr = 0; for (let i = 0; i < n; i++) nr += Y[i * cols + c] ** 2; nr = Math.sqrt(nr) || 1; for (let i = 0; i < n; i++) Y[i * cols + c] /= nr; } return Y; };
let Om = new Float64Array(H * L).map(() => randn());
let Q = orth(matmulZ(Om, L), N, L);
for (let it = 0; it < 3; it++) { const Bt = orth(matmulZt(Q, L), H, L); Q = orth(matmulZ(Bt, L), N, L); }
const Bt = matmulZt(Q, L); // H x L  (= Z^T Q)
// C = Q^T Z Z^T Q = Bt^T Bt (L x L); eigen-decompose with Jacobi
const C = new Float64Array(L * L);
for (let a = 0; a < L; a++) for (let b = a; b < L; b++) { let s = 0; for (let j = 0; j < H; j++) s += Bt[j * L + a] * Bt[j * L + b]; C[a * L + b] = C[b * L + a] = s; }
const jacobi = (A, n) => { const V = new Float64Array(n * n); for (let i = 0; i < n; i++) V[i * n + i] = 1; for (let sweep = 0; sweep < 100; sweep++) { let off = 0; for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p * n + q] ** 2; if (off < 1e-18) break; for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) { const apq = A[p * n + q]; if (Math.abs(apq) < 1e-300) continue; const th = (A[q * n + q] - A[p * n + p]) / (2 * apq); const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)); const c = 1 / Math.sqrt(t * t + 1), s = t * c; for (let k = 0; k < n; k++) { const akp = A[k * n + p], akq = A[k * n + q]; A[k * n + p] = c * akp - s * akq; A[k * n + q] = s * akp + c * akq; } for (let k = 0; k < n; k++) { const apk = A[p * n + k], aqk = A[q * n + k]; A[p * n + k] = c * apk - s * aqk; A[q * n + k] = s * apk + c * aqk; } for (let k = 0; k < n; k++) { const vkp = V[k * n + p], vkq = V[k * n + q]; V[k * n + p] = c * vkp - s * vkq; V[k * n + q] = s * vkp + c * vkq; } } } return { vals: Array.from({ length: n }, (_, i) => A[i * n + i]), V }; };
const { vals, V } = jacobi(C, L);
const order = vals.map((v, i) => i).sort((a, b) => vals[b] - vals[a]).slice(0, K);
const PC = new Float32Array(N * K); // Q * V[:,order] * S  (scores = U S)
for (let i = 0; i < N; i++) for (let c = 0; c < K; c++) { const e = order[c]; let s = 0; for (let a = 0; a < L; a++) s += Q[i * L + a] * V[a * L + e]; PC[i * K + c] = s * Math.sqrt(Math.max(vals[e], 0)); }
const varExpl = order.map((e) => vals[e]);
log(`PCA done; top variances ${varExpl.slice(0, 5).map((v) => (v / N).toFixed(1)).join(", ")}`);

// ---------- kNN (brute force, k = 15) ----------
const KNN = 15;
const knnI = Array.from({ length: N }, () => new Array(KNN)), knnD = Array.from({ length: N }, () => new Array(KNN));
{
  const bestD = new Float64Array(KNN), bestI = new Int32Array(KNN);
  for (let i = 0; i < N; i++) {
    bestD.fill(Infinity); bestI.fill(-1); let worst = 0;
    const ri = i * K;
    for (let j = 0; j < N; j++) {
      const rj = j * K; let d = 0;
      for (let c = 0; c < K; c++) { const t = PC[ri + c] - PC[rj + c]; d += t * t; if (d >= bestD[worst]) break; }
      if (d < bestD[worst]) { bestD[worst] = d; bestI[worst] = j; worst = 0; for (let w = 1; w < KNN; w++) if (bestD[w] > bestD[worst]) worst = w; }
    }
    const o = [...bestI.keys()].sort((a, b) => bestD[a] - bestD[b]);
    for (let w = 0; w < KNN; w++) { knnI[i][w] = bestI[o[w]]; knnD[i][w] = Math.sqrt(bestD[o[w]]); }
  }
}
log("kNN done");

// ---------- UMAP, seeded from PC1/PC2 ----------
const X = Array.from({ length: N }, (_, i) => Array.from(PC.subarray(i * K, i * K + K)));
const umap = new UMAP({ nComponents: 2, nNeighbors: KNN, minDist: 0.3, nEpochs: 300, random: rand });
umap.setPrecomputedKNN(knnI, knnD);
const nEp = umap.initializeFit(X);
{ let m1 = 0, m2 = 0; for (let i = 0; i < N; i++) { m1 = Math.max(m1, Math.abs(PC[i * K])); m2 = Math.max(m2, Math.abs(PC[i * K + 1])); } for (let i = 0; i < N; i++) { umap.embedding[i][0] = (PC[i * K] / m1) * 10; umap.embedding[i][1] = (PC[i * K + 1] / m2) * 10; } }
for (let e = 0; e < nEp; e++) umap.step();
const emb = umap.getEmbedding();
log("UMAP done");

// ---------- groups ----------
const lineageOf = (ct) => {
  const s = ct.toLowerCase();
  if (/plasma|plasmablast|antibody secreting/.test(s)) return "Plasma cells";
  if (/b cell/.test(s)) return "B cells";
  if (/nk t cell|natural killer t/.test(s)) return "NK T cells";
  if (/natural killer|innate lymphoid/.test(s)) return "NK cells";
  if (/cd8|cytotoxic/.test(s)) return "CD8 T cells";
  if (/t cell|t-helper|thymus-derived|regulatory t/.test(s)) return "CD4 T cells";
  if (/non-classical monocyte|intermediate monocyte/.test(s)) return "CD16 monocytes";
  if (/monocyte/.test(s)) return "CD14 monocytes";
  if (/dendritic/.test(s)) return "Dendritic cells";
  if (/platelet|megakaryocyte/.test(s)) return "Platelets";
  if (/erythro|reticulocyte/.test(s)) return "Erythroid cells";
  if (/neutrophil|granulocyte|basophil|eosinophil|mast/.test(s)) return "Granulocytes";
  if (/progenitor|stem/.test(s)) return "Progenitors";
  return "Other";
};
const lineage = obs.map((o) => lineageOf(o.cell_type || "unknown"));
const symIdx = new Map(genes.map((g, i) => [g.symbol, i]));
const exprOf = (i, g) => { for (let k = cs[i]; k < cs[i + 1]; k++) if (gIdx[k] === g) return lv[k]; return 0; };
// dense per-gene vector helper (cached)
const geneVecCache = new Map();
const geneVec = (g) => { if (geneVecCache.has(g)) return geneVecCache.get(g); const v = new Float32Array(N); for (let i = 0; i < N; i++) for (let k = cs[i]; k < cs[i + 1]; k++) if (gIdx[k] === g) { v[i] = lv[k]; break; } geneVecCache.set(g, v); return v; };

// ---------- differential expression helpers (Welch t on log-normalised values) ----------
const erfc = (x) => { const z = Math.abs(x), t = 1 / (1 + 0.5 * z); const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))); return x >= 0 ? r : 2 - r; };
const logPnorm2 = (z) => { const a = Math.abs(z); if (a < 30) return Math.log(Math.max(erfc(a / Math.SQRT2), 1e-320)); return -a * a / 2 - Math.log(a) - 0.5 * Math.log(2 * Math.PI) + Math.log(2); }; // two-sided log p
const groupStats = (inA, inB) => {
  // per gene: sums of log values and raw normalised values, counts of expressing cells
  const sA = new Float64Array(G), qA = new Float64Array(G), eA = new Float64Array(G), cA = new Uint32Array(G);
  const sB = new Float64Array(G), qB = new Float64Array(G), eB = new Float64Array(G), cB = new Uint32Array(G);
  let nA = 0, nB = 0;
  for (let i = 0; i < N; i++) {
    const a = inA(i), b = !a && inB(i); if (!a && !b) continue; if (a) nA++; else nB++;
    const S = a ? sA : sB, Qs = a ? qA : qB, E = a ? eA : eB, Cn = a ? cA : cB;
    for (let k = cs[i]; k < cs[i + 1]; k++) { const g = gIdx[k], x = lv[k]; S[g] += x; Qs[g] += x * x; E[g] += Math.expm1(x); Cn[g]++; }
  }
  return { sA, qA, eA, cA, sB, qB, eB, cB, nA, nB };
};
const deTable = (st, minPct = 0.05) => {
  const rows = [];
  for (let g = 0; g < G; g++) {
    const pA = st.cA[g] / st.nA, pB = st.cB[g] / st.nB; if (Math.max(pA, pB) < minPct) continue;
    const mA = st.sA[g] / st.nA, mB = st.sB[g] / st.nB;
    const vA = Math.max(st.qA[g] / st.nA - mA * mA, 0) * st.nA / (st.nA - 1), vB = Math.max(st.qB[g] / st.nB - mB * mB, 0) * st.nB / (st.nB - 1);
    const se = Math.sqrt(vA / st.nA + vB / st.nB) || 1e-9; const tstat = (mA - mB) / se;
    const lfc = Math.log2((st.eA[g] / st.nA + 1e-2) / (st.eB[g] / st.nB + 1e-2));
    rows.push({ g, gene: genes[g].symbol, log2fc: lfc, t: tstat, logp: logPnorm2(tstat), pct_a: pA, pct_b: pB, mean_a: mA, mean_b: mB, base_mean: (st.sA[g] + st.sB[g]) / (st.nA + st.nB) });
  }
  // Benjamini-Hochberg in log space
  const m = rows.length; const o = rows.map((r, i) => i).sort((a, b) => rows[b].logp - rows[a].logp);
  let run = 0; for (let r = 0; r < m; r++) { const i = o[r]; const rank = m - r; const q = Math.min(rows[i].logp + Math.log(m / rank), run); run = q; rows[i].logq = Math.min(q, 0); }
  return rows;
};

// contrast: CD14 vs CD16 monocytes
const isL = (name) => (i) => lineage[i] === name;
const mono = deTable(groupStats(isL("CD14 monocytes"), isL("CD16 monocytes")));
log(`DE CD14 vs CD16 monocytes: ${mono.length} genes tested`);

// markers per lineage (vs rest), for dot plot / heatmap
const lineageCounts = new Map(); lineage.forEach((l) => lineageCounts.set(l, (lineageCounts.get(l) ?? 0) + 1));
const mainLineages = [...lineageCounts].filter(([l, n]) => n >= 60 && l !== "Other").sort((a, b) => b[1] - a[1]).map(([l]) => l);
const markers = new Map();
for (const l of mainLineages) {
  const t = deTable(groupStats(isL(l), (i) => lineage[i] !== l), 0.25).filter((r) => r.pct_a >= 0.4 && r.log2fc > 1 && !/^(MT-|RPL|RPS)/.test(r.gene));
  t.sort((a, b) => b.log2fc * b.pct_a - a.log2fc * a.pct_a);
  markers.set(l, t.slice(0, 8));
}
log(`markers for ${mainLineages.length} lineages`);
const groupIdx = new Map(mainLineages.map((l, i) => [l, i]));
const perGroup = (g) => { const s = new Float64Array(mainLineages.length), c = new Float64Array(mainLineages.length), n = new Float64Array(mainLineages.length); const v = geneVec(g); for (let i = 0; i < N; i++) { const gi = groupIdx.get(lineage[i]); if (gi === undefined) continue; n[gi]++; s[gi] += v[i]; if (v[i] > 0) c[gi]++; } return mainLineages.map((l, i) => ({ group: l, mean: s[i] / n[i], frac: c[i] / n[i], n: n[i] })); };

// dot plot: top 3 markers per lineage (unique)
const dotGenes = []; for (const l of mainLineages) for (const r of markers.get(l).slice(0, 3)) if (!dotGenes.includes(r.gene)) dotGenes.push(r.gene);
const dot = []; for (const gene of dotGenes) for (const r of perGroup(symIdx.get(gene))) dot.push({ gene, group: r.group, mean_expr: +r.mean.toFixed(4), frac_expr: +r.frac.toFixed(4), n_cells: r.n });
// heatmap: top 6 markers per lineage
const hmGenes = []; for (const l of mainLineages) for (const r of markers.get(l).slice(0, 6)) if (!hmGenes.includes(r.gene)) hmGenes.push(r.gene);
const heat = []; for (const gene of hmGenes) for (const r of perGroup(symIdx.get(gene))) heat.push({ gene, group: r.group, mean_expr: +r.mean.toFixed(4) });

// violin: one top marker for four large lineages, up to 600 cells per lineage
const violinGenes = mainLineages.slice(0, 5).map((l) => markers.get(l)[0]?.gene).filter(Boolean).slice(0, 4);
const violin = [];
for (const gene of violinGenes) { const v = geneVec(symIdx.get(gene)); for (const l of mainLineages) { const ids = []; for (let i = 0; i < N; i++) if (lineage[i] === l) ids.push(i); for (let s = ids.length - 1; s > 0; s--) { const j = Math.floor(rand() * (s + 1)); [ids[s], ids[j]] = [ids[j], ids[s]]; } for (const i of ids.slice(0, 600)) violin.push({ gene, group: l, expr: +v[i].toFixed(3), cell: obs[i].cell }); } }

// composition: lineage fractions per sample
const samples = [...new Set(obs.map((o) => o.gsm))].sort();
const sampleMeta = new Map(samples.map((s) => { const o = obs.find((r) => r.gsm === s); return [s, { age_years: o.age_years, sex: o.sex }]; }));
const comp = []; for (const s of samples) { const n = obs.filter((o) => o.gsm === s).length; const cnt = new Map(); obs.forEach((o, i) => { if (o.gsm === s) cnt.set(lineage[i], (cnt.get(lineage[i]) ?? 0) + 1); }); for (const [l, c] of cnt) comp.push({ sample: s, group: l, cells: c, fraction: +(c / n).toFixed(5) }); }

// gene sets: hypergeometric enrichment of genes up in CD14 vs CD16 monocytes, and per-cell scores
const lfact = (() => { const a = new Float64Array(N + G + 10); for (let i = 1; i < a.length; i++) a[i] = a[i - 1] + Math.log(i); return (n) => a[n]; })();
const lchoose = (n, k) => lfact(n) - lfact(k) - lfact(n - k);
let sets = [];
if (gsPath) sets = fs.readFileSync(gsPath, "utf8").trim().split("\n").map((l) => { const [name, , ...gs] = l.split("\t"); return { name: name.replace(/\s+/g, " ").trim(), genes: gs.filter(Boolean) }; });
const universe = new Set(mono.map((r) => r.gene));
const upGenes = new Set(mono.filter((r) => r.logq < Math.log(0.05) && r.log2fc > 0.5).sort((a, b) => b.log2fc - a.log2fc).slice(0, 300).map((r) => r.gene));
const downGenes = new Set(mono.filter((r) => r.logq < Math.log(0.05) && r.log2fc < -0.5).sort((a, b) => a.log2fc - b.log2fc).slice(0, 300).map((r) => r.gene));
const enrich = [];
for (const [dir, hits] of [["up in CD14", upGenes], ["up in CD16", downGenes]]) {
  for (const s of sets) {
    const inU = s.genes.filter((g) => universe.has(g)); const K2 = inU.length, n2 = hits.size, M = universe.size; const k = inU.filter((g) => hits.has(g)).length;
    if (K2 < 10) continue;
    let lp = -Infinity; for (let x = k; x <= Math.min(K2, n2); x++) { const t = lchoose(K2, x) + lchoose(M - K2, n2 - x) - lchoose(M, n2); lp = Math.max(lp, t) + Math.log1p(Math.exp(-Math.abs(lp - t))); }
    enrich.push({ direction: dir, term: s.name, overlap: k, set_size: K2, query_size: n2, fold_enrichment: +((k / n2) / (K2 / M)).toFixed(4), log10_p: +(lp / Math.LN10).toFixed(4), genes: inU.filter((g) => hits.has(g)).slice(0, 12).join(",") });
  }
}
for (const dir of ["up in CD14", "up in CD16"]) { const r = enrich.filter((e) => e.direction === dir); const m = r.length; r.sort((a, b) => a.log10_p - b.log10_p).forEach((e, i) => { e.log10_q = +Math.min(0, e.log10_p + Math.log10(m / (i + 1))).toFixed(4); }); }
const scoreSet = (name) => { const s = sets.find((x) => x.name === name); if (!s) return null; const gs = s.genes.map((g) => symIdx.get(g)).filter((g) => g !== undefined && gCells[g] >= 20); const sc = new Float32Array(N); for (const g of gs) { const v = geneVec(g), m = gMean[g], sd = Math.sqrt(gVar[g]) || 1; for (let i = 0; i < N; i++) sc[i] += (v[i] - m) / sd; } for (let i = 0; i < N; i++) sc[i] /= gs.length; return { sc, n: gs.length }; };
const ifn = scoreSet("Interferon Alpha Response");
log(`enrichment rows ${enrich.length}; IFN-alpha score over ${ifn?.n ?? 0} genes`);

// trajectory: B lineage ordered along PC1 of their PCA scores
const bIdx = []; for (let i = 0; i < N; i++) if (lineage[i] === "B cells" || lineage[i] === "Plasma cells") bIdx.push(i);
const traj = { cells: [], lines: [] };
if (bIdx.length > 100) {
  const m = new Float64Array(K); for (const i of bIdx) for (let c = 0; c < K; c++) m[c] += PC[i * K + c] / bIdx.length;
  let w = new Float64Array(K).map(() => randn());
  for (let it = 0; it < 100; it++) { const nw = new Float64Array(K); for (const i of bIdx) { let d = 0; for (let c = 0; c < K; c++) d += (PC[i * K + c] - m[c]) * w[c]; for (let c = 0; c < K; c++) nw[c] += d * (PC[i * K + c] - m[c]); } const nr = Math.hypot(...nw); w = nw.map((x) => x / nr); }
  let proj = bIdx.map((i) => { let d = 0; for (let c = 0; c < K; c++) d += (PC[i * K + c] - m[c]) * w[c]; return d; });
  const plasmaMean = bIdx.reduce((s, i, j) => s + (lineage[i] === "Plasma cells" ? proj[j] : 0), 0) / Math.max(1, bIdx.filter((i) => lineage[i] === "Plasma cells").length);
  if (plasmaMean < 0) proj = proj.map((x) => -x);
  const rk = proj.map((x, j) => j).sort((a, b) => proj[a] - proj[b]); const pt = new Float64Array(bIdx.length); rk.forEach((j, r) => (pt[j] = r / (bIdx.length - 1)));
  bIdx.forEach((i, j) => traj.cells.push({ cell: obs[i].cell, x: +emb[i][0].toFixed(3), y: +emb[i][1].toFixed(3), pseudotime: +pt[j].toFixed(4), cell_type: obs[i].cell_type, lineage: lineage[i] }));
  // genes most correlated with pseudotime (both signs)
  const corr = [];
  for (let g = 0; g < G; g++) { if (gCells[g] < 50 || /^(MT-|RPL|RPS)/.test(genes[g].symbol)) continue; let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = bIdx.length; let any = 0; for (let j = 0; j < n; j++) { const y = exprOf(bIdx[j], g); if (y > 0) any++; const x = pt[j]; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; } if (any < 30) continue; const r = (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy) || 1); corr.push({ gene: genes[g].symbol, g, r }); }
  corr.sort((a, b) => b.r - a.r);
  const chosen = [...corr.slice(0, 3), ...corr.slice(-3).reverse()];
  const nbins = 30;
  for (const c of chosen) for (let b = 0; b < nbins; b++) { const ys = []; bIdx.forEach((i, j) => { if (Math.min(nbins - 1, Math.floor(pt[j] * nbins)) === b) ys.push(exprOf(i, c.g)); }); const mu = ys.reduce((s, y) => s + y, 0) / ys.length; const sd = Math.sqrt(ys.reduce((s, y) => s + (y - mu) ** 2, 0) / Math.max(1, ys.length - 1)); traj.lines.push({ gene: c.gene, pseudotime: +((b + 0.5) / nbins).toFixed(4), mean_expr: +mu.toFixed(4), sem: +(sd / Math.sqrt(ys.length)).toFixed(4), n_cells: ys.length, r: +c.r.toFixed(3) }); }
}
log(`trajectory: ${traj.cells.length} B-lineage cells`);

// ---------- embedding table (binary columns) ----------
const embGenes = [...new Set([...dotGenes, ...violinGenes, "CD3E", "CD8A", "MS4A1", "LYZ", "CD14", "FCGR3A", "NKG7", "PPBP", "HBB", "JCHAIN", "IFI27", "ISG15"])].filter((g) => symIdx.has(g));
const levelsOf = (vals) => { const cnt = new Map(); vals.forEach((v) => cnt.set(v, (cnt.get(v) ?? 0) + 1)); return [...cnt].sort((a, b) => b[1] - a[1]).map(([v]) => v); };
const cols = [];
const addF32 = (name, arr, extra = {}) => cols.push({ name, type: "f32", data: Float32Array.from(arr), ...extra });
const addCat = (name, vals, extra = {}) => { const lv = levelsOf(vals); const m = new Map(lv.map((v, i) => [v, i])); cols.push({ name, type: lv.length < 256 ? "u8" : "u16", levels: lv, data: (lv.length < 256 ? Uint8Array : Uint16Array).from(vals, (v) => m.get(v)), ...extra }); };
const addGene = (gene) => { const v = geneVec(symIdx.get(gene)); let mx = 0; for (const x of v) mx = Math.max(mx, x); const sc = mx / 255 || 1; cols.push({ name: gene, type: "u8", scale: sc, data: Uint8Array.from(v, (x) => Math.round(x / sc)), role: "gene" }); };
addF32("umap_1", emb.map((e) => e[0])); addF32("umap_2", emb.map((e) => e[1]));
addCat("cell_type", obs.map((o) => o.cell_type || "unknown"), { label: "Cell type (atlas label, preview depth)" });
addCat("lineage", lineage, { label: "Lineage (grouped from atlas labels)" });
addCat("sample", obs.map((o) => o.gsm));
addCat("sex", obs.map((o) => o.sex || "unknown"), { label: "Chromosomal sex" });
addF32("n_umi", total); addF32("n_genes", nGenes); addF32("mito_frac", mtFrac);
if (ifn) addF32("ifn_alpha_score", ifn.sc, { label: `Interferon alpha response score (${ifn.n} genes, mean z)` });
for (const g of embGenes) addGene(g);
let off = 0; const metaCols = cols.map((c) => { const m = { name: c.name, type: c.type, offset: off, ...(c.levels ? { levels: c.levels } : {}), ...(c.scale ? { scale: c.scale } : {}), ...(c.label ? { label: c.label } : {}), ...(c.role ? { role: c.role } : {}) }; off += c.data.byteLength; off = Math.ceil(off / 4) * 4; return m; });
const bin = Buffer.alloc(off); cols.forEach((c, i) => Buffer.from(c.data.buffer, c.data.byteOffset, c.data.byteLength).copy(bin, metaCols[i].offset));
const ids = obs.map((o) => o.cell);

// ---------- write ----------
fs.mkdirSync(outDir, { recursive: true });
const studies = [...new Set(obs.map((o) => o.gse))];
const source = { studies, samples, cells: N, genes_tested: universe.size, index_version: JSON.parse(fs.readFileSync(findFile(dirs[0], "manifest.json"), "utf8")).index_version, built: new Date().toISOString().slice(0, 10), gene_sets: gsPath ? "MSigDB Hallmark 2020 (CC BY 4.0), via the Enrichr library file" : null, note: "Example tables computed from real atlas cells to show the renderer. They are not findings." };
const r4 = (x) => +x.toFixed(4);
const write = (name, obj) => { fs.writeFileSync(path.join(outDir, name), JSON.stringify(obj)); log(`wrote ${name} ${(fs.statSync(path.join(outDir, name)).size / 1024).toFixed(0)} KB`); };
fs.writeFileSync(path.join(outDir, "cells.bin"), bin);
write("cells.json", { n: N, id_column: "cell", ids, columns: metaCols, source });
write("de_mono.json", { source, contrast: { a: "CD14 monocytes", b: "CD16 monocytes", test: "Welch t on log-normalised counts, BH", n_a: lineageCounts.get("CD14 monocytes"), n_b: lineageCounts.get("CD16 monocytes") }, rows: mono.map((r) => ({ gene: r.gene, log2fc: r4(r.log2fc), neg_log10_padj: r4(-r.logq / Math.LN10), base_mean: r4(r.base_mean), pct_a: r4(r.pct_a), pct_b: r4(r.pct_b) })) });
write("dotplot.json", { source, groups: mainLineages, genes: dotGenes, rows: dot });
write("heatmap.json", { source, groups: mainLineages, genes: hmGenes, rows: heat });
write("violin.json", { source, genes: violinGenes, groups: mainLineages, rows: violin });
write("composition.json", { source, samples: samples.map((s) => ({ sample: s, ...sampleMeta.get(s) })), rows: comp });
write("enrichment.json", { source, rows: enrich });
write("trajectory.json", { source, cells: traj.cells, lines: traj.lines });
write("source.json", source);
log("done");
