// Web Worker host for the in-browser reader benchmark: runs the whole pipeline (fetch, decode, compute) off the main thread.
import { environment, loadPool, runBench, type Pool, type RunCfg } from "./engine";

let pool: Pool | null = null;

self.onmessage = async (e: MessageEvent<{ id: number; type: "run" | "env"; cfg?: RunCfg; poolUrl?: string }>) => {
  const { id, type } = e.data;
  try {
    if (type === "env") {
      (self as unknown as Worker).postMessage({ id, ok: true, env: await environment() });
      return;
    }
    if (!pool) pool = await loadPool(e.data.poolUrl!);
    const res = await runBench(pool, e.data.cfg!, (m) => (self as unknown as Worker).postMessage({ id, log: m }));
    (self as unknown as Worker).postMessage({ id, ok: true, res }, res.pb ? [res.pb.buffer] : []);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
