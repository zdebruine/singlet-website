/** Tests in a worker, one at a time, each kept for the visit. */
import { effectsOnly, pseudobulkDE, type DeInput, type DeResult } from "./de";
import { effectsOf, planTest, testInput, type Effects, type Groups, type Plan, type Units } from "./model";
import type { Pb1 } from "./pb1";

type Job = DeInput & { test: boolean[] };
let worker: Worker | null = null;
let n = 0;
const waiting = new Map<number, { ok: (r: DeResult) => void; no: (e: Error) => void }>();

function run(x: Job, tested: boolean): Promise<DeResult> {
  if (typeof Worker === "undefined") return Promise.resolve(tested ? pseudobulkDE(x) : effectsOnly(x));
  if (!worker) {
    worker = new Worker(new URL("./de.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; r?: DeResult; error?: string }>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (e.data.r) w?.ok(e.data.r);
      else w?.no(new Error(e.data.error));
    };
    worker.onerror = () => {
      for (const w of waiting.values()) w.no(new Error("The test could not run in this browser."));
      waiting.clear();
      worker = null;
    };
  }
  const id = ++n;
  return new Promise((ok, no) => {
    waiting.set(id, { ok, no });
    worker!.postMessage({ id, tested, x }, [x.counts.buffer, x.X.buffer]);
  });
}

const CHUNK = 300_000_000;

/** One cell type of one comparison, or null when it has too few cells to compare. */
export async function testCellType(pb: Pb1, g: Groups, node: number, units: Units): Promise<Effects | null> {
  const plan: Plan = planTest(g, node, units);
  if (plan.status === "few") return null;
  if (g.h.genes * plan.units.length * 8 > CHUNK) throw new Error("This comparison is too large to test in a browser.");
  const x = testInput(g.h, await pb.slab(node), plan, units.paired);
  return effectsOf(await run(x, plan.status === "tested"), plan);
}
