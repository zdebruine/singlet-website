/**
 * Precomputed study results (format singlet-study-results/1, docs/STUDY-RESULTS.md): pseudobulk differential expression per curated
 * contrast and lineage, and one embedding of the study's cells. Written by scripts/study-results/build_study_results.py; the page only
 * reads them. The index s1/r/<GSE>.json is small; each block is one zstd frame of s1/r/<GSE>/<32 hex>.bin, read by HTTP Range.
 *
 * Until the files are uploaded to the data host, the studies in EXAMPLE_STUDIES are read from the site's own copy (public/study-results).
 */
import { decompress } from "fzstd";
import { fromBinary, type BinaryManifest, type Table } from "@/plot/table";

export const DATA = "https://data.singlet.bio";
/** Studies whose results ship with the site as examples (public/study-results/s1/r/). */
export const EXAMPLE_STUDIES = new Set(["GSE138867", "GSE189184", "GSE248205"]);
const EXAMPLE_BASE = "/study-results";

export interface Block {
  off: number;
  len: number;
  out_len: number;
}

export interface DeResult {
  cell_type: string;
  cell_type_id: string;
  status: "tested" | "effect_only" | "skipped";
  reason?: string;
  n: { test: number; reference: number };
  cells: { test: number; reference: number };
  units: { test: string[]; reference: string[] };
  genes?: number;
  n_padj_05?: number;
  top?: { up: string[]; down: string[] };
  block?: Block;
  digest: string;
}

export interface DeContrast {
  contrast_id: string;
  factor: string;
  factor_type: string;
  grade: string;
  stated: boolean;
  test: string;
  reference: string;
  unit: "sample" | "donor";
  paired: boolean;
  gsms: { test: string[]; reference: string[] };
  method: string;
  effect_method: string;
  results: DeResult[];
}

export interface StudyResults {
  schema: string;
  study: string;
  built_at: string;
  blob: { key: string; bytes: number; sha256: string };
  inputs: { digest: string; method: string; design_rev: string | null; design_source: string; manifest_rev: string | null; labels: string; samples: Record<string, string> };
  thresholds: { min_cells: number; min_units: number };
  de: DeContrast[];
  embedding?: { n: number; n_total: number; columns: BinaryManifest["columns"]; method: string; block: Block };
  /** where the index was read from; blocks are read from the same place */
  base: string;
}

type Fetcher = typeof fetch;

async function indexFrom(base: string, gse: string, f: Fetcher, signal?: AbortSignal): Promise<StudyResults | null> {
  const r = await f(`${base}/s1/r/${gse}.json`, { signal }).catch(() => null);
  if (!r?.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
  const j = (await r.json().catch(() => null)) as Omit<StudyResults, "base"> | null;
  return j && j.schema === "singlet-study-results/1" && j.study === gse ? { ...j, base } : null;
}

/** The study's results index, or null when none was computed. */
export async function loadStudyResults(gse: string, f: Fetcher = fetch, signal?: AbortSignal): Promise<StudyResults | null> {
  return (await indexFrom(DATA, gse, f, signal)) ?? (EXAMPLE_STUDIES.has(gse) ? await indexFrom(EXAMPLE_BASE, gse, f, signal) : null);
}

/** One block's bytes, decompressed: a Range read (a host that ignores Range answers 200 with the whole file, which is sliced). */
export async function readBlock(res: StudyResults, b: Block, f: Fetcher = fetch, signal?: AbortSignal): Promise<Uint8Array> {
  const r = await f(`${res.base}/${res.blob.key}`, { headers: { Range: `bytes=${b.off}-${b.off + b.len - 1}` }, signal });
  if (!r.ok) throw new Error(`The data host answered ${r.status}.`);
  let buf = new Uint8Array(await r.arrayBuffer());
  if (r.status === 200 && buf.length !== b.len) buf = buf.subarray(b.off, b.off + b.len);
  const out = decompress(buf);
  if (out.length !== b.out_len) throw new Error("The result block is damaged.");
  return out;
}

export interface DeRow {
  gene_id: string;
  gene: string;
  log2fc: number;
  lfc_se: number | null;
  pvalue: number | null;
  padj: number | null;
  cpm_test: number;
  cpm_reference: number;
  frac_test: number;
  frac_reference: number;
}

const numOrNull = (s: string | undefined) => (s === undefined || s === "" ? null : Number(s));

/** The rows of a DE block (TSV with a header), in the file's order: by adjusted p, then effect size; effect-only blocks by effect size. */
export function parseDe(bytes: Uint8Array): { text: string; rows: DeRow[] } {
  const text = new TextDecoder().decode(bytes);
  const lines = text.split("\n").filter(Boolean);
  const h = lines[0].split("\t");
  const at = (k: string) => h.indexOf(k);
  const [gi, g, fc, se, pv, pa, ct, cr, ft, fr] = ["gene_id", "gene", "log2fc", "lfc_se", "pvalue", "padj", "cpm_test", "cpm_reference", "frac_test", "frac_reference"].map(at);
  const rows = lines.slice(1).map((l) => {
    const c = l.split("\t");
    return {
      gene_id: c[gi],
      gene: c[g] || c[gi],
      log2fc: Number(c[fc]),
      lfc_se: numOrNull(c[se]),
      pvalue: numOrNull(c[pv]),
      padj: numOrNull(c[pa]),
      cpm_test: Number(c[ct]),
      cpm_reference: Number(c[cr]),
      frac_test: Number(c[ft]),
      frac_reference: Number(c[fr]),
    };
  });
  return { text, rows };
}

/** The embedding block as a plot table (umap_1, umap_2 in 0..1, lineage and sample as categories). */
export function embeddingTable(res: StudyResults, bytes: Uint8Array): Table | null {
  const e = res.embedding;
  if (!e) return null;
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return fromBinary(`${res.study} cells`, { n: e.n, columns: e.columns }, buf);
}

/** Results a page can show for a contrast: the lineages with a block, tested ones first, then by cells on the smaller side. */
export function shownResults(c: DeContrast): DeResult[] {
  return c.results
    .filter((r) => r.block)
    .sort((a, b) => Number(b.status === "tested") - Number(a.status === "tested") || Math.min(b.cells.test, b.cells.reference) - Math.min(a.cells.test, a.cells.reference));
}
