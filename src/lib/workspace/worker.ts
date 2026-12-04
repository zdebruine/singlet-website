/// <reference lib="webworker" />
/**
 * The browser target's worker: runs a job off the page's thread and posts progress and the result envelope back.
 */
import { runDe } from "./de-job";
import type { JobSpec } from "./types";

self.onmessage = async (e: MessageEvent<{ job: JobSpec; base: string }>) => {
  const { job, base } = e.data;
  try {
    if (job.tool !== "de.pseudobulk") throw new Error(`The browser worker has no kernel for ${job.tool}.`);
    const result = await runDe(job, base, (p) => self.postMessage({ type: "progress", progress: p }));
    self.postMessage({ type: "result", result });
  } catch (err) {
    self.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
