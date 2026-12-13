/// <reference lib="webworker" />
// Runs mergeParts (./merge-zip.ts) off the page's thread, so the page stays responsive while a large download is joined.
import { mergeParts, type PartFile } from "./merge-zip";

self.onmessage = async (e: MessageEvent<{ files: PartFile[]; name: string }>) => {
  try {
    const blob = await mergeParts(e.data.files, e.data.name, (progress) => self.postMessage({ progress }));
    self.postMessage({ blob });
  } catch (err) {
    self.postMessage({ error: (err as Error).message ?? String(err) });
  }
};
