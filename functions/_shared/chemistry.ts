/**
 * Readable names for the chemistry codes the pipeline calls from the reads (sample_qc.protocol, the atlas's chemistry vocabulary):
 * 5' and 3' instead of the codes' "5p" / "3p". The codes themselves stay as they are everywhere they are stored or filtered on.
 * Used by the search page (src/lib/cube.ts), study pages (src/lib/catalog-display.ts) and the export's cell table (cells/export.ts).
 */

const NAMED: Record<string, string> = {
  "10x-arc-gex": "10x Multiome (gene expression)",
  "10x-visium": "10x Visium",
  "10x_suspect": "10x (version unconfirmed)",
  "10xv3_5prime": "10x 5'",
  dropseq: "Drop-seq",
  indrop: "inDrop",
  smartseq2: "Smart-seq2",
  smartseq3: "Smart-seq3",
  citeseq: "CITE-seq",
  bd_rhapsody: "BD Rhapsody",
  seqwell: "Seq-Well",
  spatial: "Spatial",
  unknown: "Unknown",
};

/**
 * "10xv3" -> "10x 3' v3", "10xv2-5p" -> "10x 5' v2", "10x-3p-v2" -> "10x 3' v2", "10x-5p" -> "10x 5'". A 10x gene-expression code
 * without an end is 3' (the pipeline marks 5' chemistries). Anything else passes through, with "5p" / "3p" read as 5' / 3'.
 */
export function chemistryLabel(code: string | null | undefined): string {
  if (!code) return "";
  const c = code.trim();
  if (NAMED[c]) return NAMED[c];
  const m = /^10x[-_]?(?:(3|5)p[-_]?)?(v\d(?:\.\d)?)?(?:[-_](3|5)p(?:rime)?)?$/i.exec(c);
  if (m && (m[1] || m[2] || m[3])) {
    const end = m[1] ?? m[3] ?? "3";
    return `10x ${end}'${m[2] ? ` ${m[2].toLowerCase()}` : ""}`;
  }
  return c.replace(/\b([35])p\b/gi, "$1'").replace(/\b([35])\s?prime\b/gi, "$1'");
}
