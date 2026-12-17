// In-browser reader benchmark page (internal; not linked from the site, not part of the production build).
// URL parameters (all optional): sizes=1000,5000  reps=3  where=main,worker,pool8  hold=1,0  members=exon|both  rank=1  auto=1
//   pool=dense|spread  contig=1  cold=0  cap=1500 (MB)  step=120 (s)  conc=16
import { deStat, environment, loadPool, runBench, type Pool, type RunCfg, type RunResult } from "./engine";

const q = new URLSearchParams(location.search);
const list = (k: string, d: string) => (q.get(k) ?? d).split(",").filter(Boolean);
const $ = (id: string) => document.getElementById(id)!;
const logEl = $("log");
const tbody = $("rows");
const log = (m: string) => {
  logEl.textContent = `${new Date().toISOString().slice(11, 19)} ${m}\n` + logEl.textContent!.slice(0, 6000);
};

type Where = "main" | "worker" | `pool${number}`;
interface Row extends RunResult {
  where_: Where;
  rep: number;
  profile: string;
}
const results: Row[] = [];
(window as unknown as { __results: Row[] }).__results = results;

const POOL_URL = new URL(q.get("pool") === "dense" ? "./pool-dense.json" : "./pool.json", location.href).href;
const PROFILE = q.get("pool") === "dense" ? `dense${q.get("contig") === "1" ? "-contiguous" : ""}` : `spread${q.get("contig") === "1" ? "-contiguous" : ""}`;
let pool: Pool | null = null;
const workers: Worker[] = [];
let msgId = 0;
const pending = new Map<number, (m: Record<string, unknown>) => void>();

function getWorker(i: number): Worker {
  if (!workers[i]) {
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e) => {
      const m = e.data as { id: number; log?: string };
      if (m.log) return log(`[worker ${i}] ${m.log}`);
      pending.get(m.id)?.(e.data);
      pending.delete(m.id);
    };
    workers[i] = w;
  }
  return workers[i];
}
const callWorker = (i: number, msg: Record<string, unknown>) =>
  new Promise<Record<string, unknown>>((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    getWorker(i).postMessage({ id, ...msg });
  });

const f1 = (x: number | null | undefined) => (x === null || x === undefined ? "–" : x.toFixed(1));
const sec = (ms: number) => (ms / 1000).toFixed(2);
function addRow(r: Row) {
  const tr = document.createElement("tr");
  const cells = [
    r.n,
    r.where_,
    r.hold ? "hold" : "stream",
    r.localReads === r.reads ? "local" : r.localReads ? "mixed" : r.cache === "no-store" ? "cold" : "warm",
    r.rep,
    r.cells,
    r.samples,
    f1(r.netBytes / 1048576),
    sec(r.netMs),
    sec(r.decodeMs),
    (r.nnzDecoded / 1e6).toFixed(0),
    sec(r.pseudobulkMs + r.deMs),
    sec(r.scoreMs),
    r.scoreRankMs ? sec(r.scoreRankMs) : "–",
    sec(r.totalMs),
    f1(r.peakLiveMB),
    f1(r.peakHeapMB),
    f1(r.maxBlockMs / 1000),
    r.ceiling ? `${r.ceiling.kind}: ${r.ceiling.stage}` : "",
  ];
  for (const c of cells) {
    const td = document.createElement("td");
    td.textContent = String(c);
    tr.appendChild(td);
  }
  tbody.appendChild(tr);
}

async function runPool(K: number, cfg: RunCfg): Promise<RunResult> {
  const t0 = performance.now();
  const per: RunCfg = { ...cfg, concurrency: Math.max(4, Math.ceil(cfg.concurrency / K) * 2), capBytes: cfg.capBytes / K, probe: false };
  const outs = await Promise.all(
    Array.from({ length: K }, (_, k) => callWorker(k, { type: "run", cfg: { ...per, part: { k, K } }, poolUrl: POOL_URL }))
  );
  const parts = outs.map((o) => {
    if (!o.ok) throw new Error(String(o.error));
    return o.res as RunResult;
  });
  const sum = (f: (r: RunResult) => number) => parts.reduce((a, r) => a + f(r), 0);
  const max = (f: (r: RunResult) => number) => Math.max(...parts.map(f));
  const first = parts[0];
  const res: RunResult = {
    ...first,
    cells: sum((r) => r.cells),
    samples: sum((r) => r.samples),
    reads: sum((r) => r.reads),
    netBytes: sum((r) => r.netBytes),
    wireBytes: sum((r) => r.wireBytes),
    cachedReads: sum((r) => r.cachedReads),
    localReads: sum((r) => r.localReads),
    cpuRefMs: max((r) => r.cpuRefMs),
    retries: sum((r) => r.retries),
    netMs: max((r) => r.netMs),
    decodeMs: max((r) => r.decodeMs),
    decodeSetupMs: max((r) => r.decodeSetupMs),
    compactMs: max((r) => r.compactMs),
    nnzDecoded: sum((r) => r.nnzDecoded),
    nnzKept: sum((r) => r.nnzKept),
    chunks: sum((r) => r.chunks),
    colsDecoded: sum((r) => r.colsDecoded),
    colsUsed: sum((r) => r.colsUsed),
    pseudobulkMs: max((r) => r.pseudobulkMs),
    scoreMs: max((r) => r.scoreMs),
    scoreRankMs: max((r) => r.scoreRankMs),
    peakLiveMB: sum((r) => r.peakLiveMB),
    peakHeapMB: null,
    maxBlockMs: 0,
    ceiling: parts.find((r) => r.ceiling)?.ceiling ?? null,
    pb: undefined,
    repIds: undefined,
  };
  if (!res.ceiling) {
    const m = first.mgenes;
    const R = res.samples;
    const rows: Float32Array[] = new Array(R);
    for (const p of parts) p.repIds!.forEach((g, j) => (rows[g] = p.pb!.subarray(j * m, (j + 1) * m)));
    const repGroup = new Uint8Array(R);
    for (let i = 0; i < R; i++) repGroup[i] = i & 1;
    const t = performance.now();
    const o = deStat(m, rows, repGroup);
    res.deMs = performance.now() - t;
    res.degenesSig = o.sig;
    res.activeRows = o.active;
  }
  // wall clock of the slowest share plus the final test; worker start-up and the link probe are left out
  res.totalMs = max((r) => r.totalMs) + res.deMs;
  void t0;
  return res;
}

async function runOne(where: Where, cfg: RunCfg, rep: number): Promise<Row> {
  let res: RunResult;
  if (where === "main") {
    pool ??= await loadPool(POOL_URL);
    res = await runBench(pool, cfg, log);
  } else if (where === "worker") {
    const m = await callWorker(0, { type: "run", cfg, poolUrl: POOL_URL });
    if (!m.ok) throw new Error(String(m.error));
    res = m.res as RunResult;
  } else {
    res = await runPool(Number(where.slice(4)), cfg);
  }
  const row: Row = { ...res, where_: where, rep, profile: PROFILE };
  results.push(row);
  addRow(row);
  try {
    localStorage.setItem("bench-results", JSON.stringify(results));
  } catch {
    /* storage may be unavailable */
  }
  log(`N=${cfg.n} ${where} ${cfg.hold ? "hold" : "stream"} rep ${rep}: total ${sec(row.totalMs)} s, net ${sec(row.netMs)}, decode ${sec(row.decodeMs)}, peak ${f1(row.peakLiveMB)} MB${row.ceiling ? ", CEILING " + row.ceiling.kind + " at " + row.ceiling.stage : ""}`);
  return row;
}

async function runAll() {
  ($("go") as HTMLButtonElement).disabled = true;
  const sizes = list("sizes", "1000,5000,20000,50000,100000,200000").map(Number);
  const reps = Number(q.get("reps") ?? 3);
  const wheres = list("where", "main") as Where[];
  const holds = list("hold", "1").map((x) => x === "1");
  const members = q.get("members") === "both" ? ["exon_counts.1pz", "intron_counts.1pz"] : ["exon_counts.1pz"];
  const stopAt = new Set<string>();
  for (const hold of holds) {
    for (const where of wheres) {
      for (const n of sizes) {
        const key = `${where}|${hold}`;
        if (stopAt.has(key)) continue;
        for (let rep = 1; rep <= reps; rep++) {
          const cfg: RunCfg = {
            n,
            hold,
            cache: rep === 1 && q.get("cold") !== "0" ? "no-store" : "default",
            members,
            concurrency: Number(q.get("conc") ?? 16),
            batchBytes: 48 * 1048576,
            rankScoring: q.get("rank") === "1",
            contiguous: q.get("contig") === "1",
            capBytes: Number(q.get("cap") ?? 1000) * 1048576,
            capStepMs: Number(q.get("step") ?? 120) * 1000,
            capFetchMs: q.get("fetchcap") ? Number(q.get("fetchcap")) * 1000 : undefined,
            seed: 1,
            replicate: Number(q.get("rep_f") ?? 1),
            source: q.get("replay") === "1" && !(rep === 1 && list("netsizes", "1000,5000,20000").map(Number).includes(n)) ? "fill" : "net",
          };
          let row: Row;
          try {
            row = await runOne(where, cfg, rep);
          } catch (e) {
            log(`run failed: ${e instanceof Error ? e.message : String(e)}`);
            break;
          }
          if (row.ceiling) {
            stopAt.add(key);
            break;
          }
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    }
  }
  log("done");
  $("status").textContent = "done";
  ($("go") as HTMLButtonElement).disabled = false;
}

(async () => {
  const env = await environment();
  (window as unknown as { __env: unknown }).__env = env;
  const w = await callWorker(0, { type: "env" });
  (window as unknown as { __envWorker: unknown }).__envWorker = w.env;
  $("env").textContent = JSON.stringify({ main: env, worker: w.env }, null, 1);
  $("go").addEventListener("click", () => void runAll());
  if (q.get("auto") === "1") void runAll();
})();
