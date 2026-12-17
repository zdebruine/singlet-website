/**
 * Browser-side reading of a Visium sample's spatial data from the public data host (CORS is open): the study manifest or the fallback
 * index s1/sp/<GSE>.json for the authors' files, and from the sample object by byte range the spot table (spatial_positions.tsv) and the
 * cells table (cell type label, genes and mitochondrial share per spot). Manifests list a sample's members by name; their offsets come
 * from the object's own member table (src/lib/s1-object.ts). Nothing here runs until the study page's Spatial section is visible.
 *
 * One gene per spot comes from the data host's export route (POST /s1/cidx/export, a stored zip of MatrixMarket files), one request per
 * gene asked for.
 */
import { decompress } from "fzstd";
import { Gunzip } from "fflate";
import { openCells } from "../../functions/_shared/s1-cells";
import { sampleSpatial, type SampleSpatial, type SpatialEntry } from "../../functions/_shared/s1-spatial";
import { readMembers, type ObjectMember } from "./s1-object";
import { readStoredZip } from "./zip";

export const DATA = "https://data.singlet.bio";
type Fetcher = typeof fetch;
type Members = Record<string, { off: number; len: number; out_len?: number }>;

/** Visium spot geometry: 55 µm spots, 100 µm apart centre to centre (two array columns). */
export const SPOT_DIAMETER_UM = 55;
export const GRID_UM_PER_UNIT = 50;

export interface Spot {
  x: number;
  y: number;
  inTissue: boolean;
  umis: number;
  cellType: string | null;
  /** column of the spot in the sample's matrix and cells table; null for a spot that was not called */
  col: number | null;
  genes: number | null;
  mito: number | null;
}
export interface SlideImage {
  url: string;
  bytes: number | null;
  /** pixels of this image per full-resolution pixel */
  scale: number;
  kind: "lowres" | "hires";
}
export interface SlideData {
  gsm: string;
  spatial: SampleSpatial;
  spots: Spot[];
  /** the image the spot positions are in (author positions only); null on the slide grid */
  image: SlideImage | null;
  /** load it on request: the low-resolution image is missing and the high-resolution one is large */
  imageDeferred: boolean;
  spotRadius: number;
  /** micrometres per data unit (image pixel or grid unit); null when the scale factors are missing */
  umPerUnit: number | null;
  hasCellTypes: boolean;
  hasQuality: boolean;
}
export interface StudySlides {
  samples: { gsm: string; spatial: SampleSpatial; key: string; members: Members | null }[];
}

interface ManifestSample {
  gsm: string;
  key: string;
  members?: Members | string[];
  spatial?: SpatialEntry;
}

const POSITIONS = "spatial_positions.tsv";
const hasMember = (m: ManifestSample["members"], name: string) => (Array.isArray(m) ? m.includes(name) : !!m && name in m);
/** Above this the high-resolution image is fetched only when asked for. */
export const HIRES_AUTO_BYTES = 3_000_000;

/** Visium samples of a study with their spatial info; manifest entries first, then the study index. */
export async function loadStudySlides(gse: string, f: Fetcher = fetch, signal?: AbortSignal): Promise<StudySlides> {
  const mr = await f(`${DATA}/s1/m/${gse}.json`, { signal });
  if (!mr.ok) return { samples: [] };
  const manifest = (await mr.json()) as { samples?: ManifestSample[] };
  const visium = (manifest.samples ?? []).filter((s) => hasMember(s.members, POSITIONS));
  let index: Record<string, SpatialEntry> | null = null;
  if (visium.some((s) => !s.spatial)) {
    const ir = await f(`${DATA}/s1/sp/${gse}.json`, { signal }).catch(() => null);
    index = ir?.ok ? ((await ir.json()) as { samples?: Record<string, SpatialEntry> }).samples ?? {} : {};
  }
  return {
    samples: visium.map((s) => ({
      gsm: s.gsm,
      key: s.key,
      members: Array.isArray(s.members) ? null : (s.members as Members),
      spatial: sampleSpatial(s.gsm, s.spatial ?? index?.[s.gsm]),
    })),
  };
}

const rangeOf = (f: Fetcher, url: string, signal?: AbortSignal) => async (off: number, len: number): Promise<Uint8Array> => {
  const r = await f(url, { headers: { Range: `bytes=${off}-${off + len - 1}` }, signal });
  if (!r.ok) throw new Error(`The data host answered ${r.status}.`);
  const b = new Uint8Array(await r.arrayBuffer());
  // a host that ignores Range sends the whole object
  return r.status === 200 && b.length > len ? b.subarray(off, off + len) : b;
};

/** Parses a tab or comma separated table with a header row into rows of strings. */
export function parseTable(text: string, sep: string): { header: string[]; rows: string[][] } {
  const lines = text.split(/\r?\n/).filter((l) => l.length);
  return { header: (lines[0] ?? "").split(sep), rows: lines.slice(1).map((l) => l.split(sep)) };
}

const baseBarcode = (b: string) => b.replace(/-\d+$/, "");

/** Spots of one sample, positioned on the authors' image or on the slide grid, with each spot's cell type and quality when the cells table lines up. */
export async function loadSlide(study: StudySlides["samples"][number], f: Fetcher = fetch, signal?: AbortSignal): Promise<SlideData> {
  const objUrl = `${DATA}/${study.key}`;
  const range = rangeOf(f, objUrl, signal);
  const members: Record<string, ObjectMember | Members[string]> = study.members ?? (await readMembers(range));
  const pm = members[POSITIONS];
  if (!pm) throw new Error("The sample object has no spot table.");
  const text = new TextDecoder().decode(decompress(await range(pm.off, pm.len)));
  const t = parseTable(text, "\t");
  const col = (n: string) => t.header.indexOf(n);
  const [cB, cRow, cCol, cIn, cUmi, cCalled] = ["barcode", "array_row", "array_col", "in_tissue", "umis", "called"].map(col);
  const sp = study.spatial;

  // authors' pixel positions, keyed by barcode without the Space Ranger suffix
  let sf = sp.scalefactors;
  const sfFile = sp.files.find((x) => x.kind === "scalefactors_json");
  if (!sf && sfFile) sf = ((await (await f(sfFile.url, { signal })).json().catch(() => null)) as Record<string, number> | null);
  const lowres = sp.files.find((x) => x.kind === "tissue_lowres_image");
  const hires = sp.files.find((x) => x.kind === "tissue_hires_image");
  const posFile = sp.files.find((x) => x.kind === "tissue_positions");
  const image: SlideImage | null =
    lowres && sf?.tissue_lowres_scalef
      ? { url: lowres.url, bytes: lowres.bytes, scale: sf.tissue_lowres_scalef, kind: "lowres" }
      : hires && sf?.tissue_hires_scalef
        ? { url: hires.url, bytes: hires.bytes, scale: sf.tissue_hires_scalef, kind: "hires" }
        : null;
  let author: Map<string, { r: number; c: number; inTissue: boolean }> | null = null;
  if (sp.positions === "authors" && posFile && image) {
    const a = parseTable(await (await f(posFile.url, { signal })).text(), ",");
    const h = (n: string) => a.header.indexOf(n);
    const [ab, ai, ar, ac] = [h("barcode"), h("in_tissue"), h("pxl_row_in_fullres"), h("pxl_col_in_fullres")];
    if ([ab, ai, ar, ac].every((i) => i >= 0)) {
      author = new Map(a.rows.map((r) => [baseBarcode(r[ab]), { r: Number(r[ar]), c: Number(r[ac]), inTissue: r[ai] === "1" }]));
    }
  }

  // the cells table lists the called spots in file order; trust it only when the UMI counts agree
  const called = t.rows.filter((r) => r[cCalled] === "1");
  let types: string[] | null = null;
  let genes: Float64Array | null = null;
  let mito: Float64Array | null = null;
  try {
    const cm = members["cells"] as { off: number; len: number } | undefined;
    if (cm) {
      const cells = await openCells((o, l) => range(cm.off + o, l), cm.len);
      const exon = await cells.numeric("n_umi_exon");
      const intron = cells.has("n_umi_intron") ? await cells.numeric("n_umi_intron") : null;
      let ok = called.length === exon.length;
      for (let i = 0; ok && i < Math.min(50, called.length); i++) if (Number(called[i][cUmi]) !== exon[i] + (intron ? intron[i] : 0)) ok = false;
      if (ok) {
        if (cells.has("cell_type_label")) types = await cells.strings("cell_type_label");
        if (cells.has("n_feat_exon")) genes = Float64Array.from(await cells.numeric("n_feat_exon"));
        if (cells.has("qc_pct_mt")) mito = Float64Array.from(await cells.numeric("qc_pct_mt"));
      }
    }
  } catch {
    types = genes = mito = null;
  }

  let k = 0;
  const spots: Spot[] = [];
  for (const r of t.rows) {
    const isCalled = r[cCalled] === "1";
    const c = isCalled ? k++ : null;
    const base = { umis: Number(r[cUmi]) || 0, cellType: types && c !== null ? types[c] || null : null, col: c, genes: genes && c !== null ? genes[c] : null, mito: mito && c !== null ? mito[c] : null };
    if (author) {
      const a = author.get(baseBarcode(r[cB]));
      if (a) spots.push({ ...base, x: a.c * image!.scale, y: a.r * image!.scale, inTissue: a.inTissue });
    } else {
      // slide grid: odd rows sit in odd columns, so one spot pitch is two columns and a row step is sqrt(3) half-pitches
      spots.push({ ...base, x: Number(r[cCol]), y: Number(r[cRow]) * Math.sqrt(3), inTissue: r[cIn] === "1" });
    }
  }
  const diameter = sf?.spot_diameter_fullres ?? null;
  const onImage = !!author && !!image;
  return {
    gsm: study.gsm,
    spatial: sp,
    spots,
    image: onImage ? image : null,
    imageDeferred: onImage && image!.kind === "hires" && (image!.bytes ?? Infinity) > HIRES_AUTO_BYTES,
    spotRadius: onImage && diameter ? (diameter * image!.scale) / 2 : 0.95,
    umPerUnit: onImage ? (diameter ? SPOT_DIAMETER_UM / (diameter * image!.scale) : null) : GRID_UM_PER_UNIT,
    hasCellTypes: !!types,
    hasQuality: !!genes || !!mito,
  };
}

/** One gene's counts per called spot (indexed by matrix column), from the data host's export. Throws a readable message when the gene is unknown. */
export async function loadGene(gsm: string, nCalled: number, gene: string, f: Fetcher = fetch, signal?: AbortSignal): Promise<{ gene: string; counts: Float64Array }> {
  const r = await f(`${DATA}/s1/cidx/export`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cells: [[gsm, Array.from({ length: nCalled }, (_, i) => i)]], genes: [gene], format: "mtx", name: "g" }),
  });
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as { message?: string };
    throw new Error(j.message ?? `The data host answered ${r.status}.`);
  }
  if (r.headers.get("x-export-genes") === "0") throw new Error(`${gene} is not a gene in this sample's reference.`);
  return parseGeneExport(new Uint8Array(await r.arrayBuffer()), gsm, nCalled, gene);
}

/** Every member of a gzip file: the export writes some files as several members, and gunzipSync stops after the first. */
export function gunzipAll(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  const g = new Gunzip((chunk) => parts.push(chunk));
  g.push(data, true);
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
}

/** The counts of the first gene of an export zip, by matrix column (barcodes are <GSM>_<column>). */
export function parseGeneExport(zip: Uint8Array, gsm: string, nCalled: number, asked: string): { gene: string; counts: Float64Array } {
  const entries = readStoredZip(zip);
  const get = (suffix: string) => entries.find((e) => e.name.endsWith(suffix));
  const text = (suffix: string) => {
    const e = get(suffix);
    if (!e) throw new Error(`The export has no ${suffix}.`);
    return new TextDecoder().decode(gunzipAll(e.data));
  };
  const features = text("features.tsv.gz").split("\n").filter(Boolean);
  if (!features.length) throw new Error(`${asked} is not a gene in this sample's reference.`);
  const symbol = features[0].split("\t")[1] || asked;
  const cols = text("barcodes.tsv.gz").split("\n").filter(Boolean).map((b) => Number(b.slice(gsm.length + 1)));
  const counts = new Float64Array(nCalled);
  let header = true;
  for (const line of text("matrix.mtx.gz").split("\n")) {
    if (!line || line.startsWith("%")) continue;
    if (header) {
      header = false;
      continue;
    }
    const [gi, ci, v] = line.split(" ").map(Number);
    const c = cols[ci - 1];
    if (gi === 1 && c >= 0 && c < nCalled) counts[c] = v;
  }
  return { gene: symbol, counts };
}
