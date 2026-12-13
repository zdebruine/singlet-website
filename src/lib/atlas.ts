/**
 * The whole atlas in the browser (functions/_shared/cells/atlas-cube.ts): one request, gzip-compressed binary, decoded into the
 * answer cube's form so the search page opens on every cell and counts every choice without a request.
 */
import { API_BASE } from "@/integrations/api/client";
import { decodeAtlas, type AtlasWire } from "./atlas-decode";

export { decodeAtlas, type AtlasStudy, type AtlasWire } from "./atlas-decode";

/** Fetch and decode the atlas (the address redirects to the current build, which the browser may keep). `onProgress`: share read. */
export async function loadAtlas(signal?: AbortSignal, onProgress?: (done: number) => void): Promise<{ atlas: AtlasWire; bytes: number; ms: number }> {
  const t0 = performance.now();
  const res = await fetch(`${API_BASE}/api/cells/atlas`, { signal });
  if (!res.ok || !res.body) throw new Error(`The atlas did not load (HTTP ${res.status}).`);
  const total = Number(res.headers.get("content-length")) || 2_000_000; // about the size of the current build, when not given
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress?.(Math.min(0.99, got / total));
  }
  const raw = await new Response(new Blob(chunks).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  onProgress?.(1);
  return { atlas: decodeAtlas(raw), bytes: got, ms: performance.now() - t0 };
}
