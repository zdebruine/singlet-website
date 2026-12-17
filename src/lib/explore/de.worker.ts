/** Runs one test off the page's thread. */
import { effectsOnly, pseudobulkDE, type DeInput } from "./de";

self.onmessage = (e: MessageEvent<{ id: number; tested: boolean; x: DeInput & { test: boolean[] } }>) => {
  const { id, tested, x } = e.data;
  try {
    self.postMessage({ id, r: tested ? pseudobulkDE(x) : effectsOnly(x) });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
