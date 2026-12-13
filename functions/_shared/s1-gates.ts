/**
 * Publish gate for empty samples (defect D3 of the previous pipeline: 6,321 published samples had nnz = 0). The manifest carries each sample's called-cell
 * count and the median UMIs per called cell; a sample with no called cells, or with called cells whose median is 0, has nothing to serve.
 */
export function emptySamples(manifest: unknown): { gsm: string; problem: string }[] {
  const samples = (manifest as { samples?: { gsm?: string; n_called?: number | null; stats?: { median_umi?: number | null } }[] } | null)?.samples;
  const out: { gsm: string; problem: string }[] = [];
  for (const s of Array.isArray(samples) ? samples : []) {
    const cells = Number(s.n_called ?? 0);
    const umi = Number(s.stats?.median_umi ?? 0);
    if (!(cells > 0)) out.push({ gsm: String(s.gsm ?? "?"), problem: "no called cells" });
    else if (!(umi > 0)) out.push({ gsm: String(s.gsm ?? "?"), problem: `${cells} called cells with median 0 UMIs (empty matrix)` });
  }
  return out;
}
