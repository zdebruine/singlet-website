/**
 * Browser-side reading of a Visium sample's spatial data from the public data host (CORS is open): the study manifest or the fallback
 * index s1/sp/<GSE>.json for the authors' files, and from the sample object by byte range the spot table (spatial_positions.tsv) and the
 * per-cell cell type label. Nothing here runs until the study page's Spatial section is visible.
 */
import { decompress } from "fzstd";
import { openCells } from "../../functions/_shared/s1-cells";
import { sampleSpatial, type SampleSpatial, type SpatialEntry } from "../../functions/_shared/s1-spatial";

export const DATA = "https://data.singlet.bio";
type Fetcher = typeof fetch;

export interface Spot {
  x: number;
  y: number;
  inTissue: boolean;
  umis: number;
  cellType: string | null;
}
export interface SlideData {
  gsm: string;
  spatial: SampleSpatial;
  spots: Spot[];
  /** Pixels of the low-resolution image per full-resolution pixel; null on the grid layout. */
  lowresScale: number | null;
  spotRadius: number;
  imageUrl: string | null;
  hasCellTypes: boolean;
}
export interface StudySlides {
  samples: { gsm: string; spatial: SampleSpatial; key: string; members: Record<string, { off: number; len: number; out_len?: number }> }[];
}

interface ManifestSample {
  gsm: string;
  key: string;
  members?: Record<string, { off: number; len: number; out_len?: number }>;
  spatial?: SpatialEntry;
}

/** Visium samples of a study with their spatial info; manifest entries first, then the study index. */
export async function loadStudySlides(gse: string, f: Fetcher = fetch, signal?: AbortSignal): Promise<StudySlides> {
  const mr = await f(`${DATA}/s1/m/${gse}.json`, { signal });
  if (!mr.ok) return { samples: [] };
  const manifest = (await mr.json()) as { samples?: ManifestSample[] };
  const visium = (manifest.samples ?? []).filter((s) => s.members && "spatial_positions.tsv" in s.members);
  let index: Record<string, SpatialEntry> | null = null;
  if (visium.some((s) => !s.spatial)) {
    const ir = await f(`${DATA}/s1/sp/${gse}.json`, { signal }).catch(() => null);
    index = ir?.ok ? ((await ir.json()) as { samples?: Record<string, SpatialEntry> }).samples ?? {} : {};
  }
  return { samples: visium.map((s) => ({ gsm: s.gsm, key: s.key, members: s.members!, spatial: sampleSpatial(s.gsm, s.spatial ?? index?.[s.gsm]) })) };
}

const rangeOf = (f: Fetcher, url: string, signal?: AbortSignal) => async (off: number, len: number): Promise<Uint8Array> => {
  const r = await f(url, { headers: { Range: `bytes=${off}-${off + len - 1}` }, signal });
  if (!r.ok) throw new Error(`The data host answered ${r.status}.`);
  return new Uint8Array(await r.arrayBuffer());
};

/** Parses a tab or comma separated table with a header row into rows of strings. */
export function parseTable(text: string, sep: string): { header: string[]; rows: string[][] } {
  const lines = text.split(/\r?\n/).filter((l) => l.length);
  return { header: (lines[0] ?? "").split(sep), rows: lines.slice(1).map((l) => l.split(sep)) };
}

const baseBarcode = (b: string) => b.replace(/-\d+$/, "");

/** Spots of one sample, positioned on the authors' image or on the slide grid, with each spot's cell type when the cells table lines up. */
export async function loadSlide(study: StudySlides["samples"][number], f: Fetcher = fetch, signal?: AbortSignal): Promise<SlideData> {
  const objUrl = `${DATA}/${study.key}`;
  const range = rangeOf(f, objUrl, signal);
  const pm = study.members["spatial_positions.tsv"];
  const text = new TextDecoder().decode(decompress(await range(pm.off, pm.len)));
  const t = parseTable(text, "\t");
  const col = (n: string) => t.header.indexOf(n);
  const [cB, cRow, cCol, cIn, cUmi, cCalled] = ["barcode", "array_row", "array_col", "in_tissue", "umis", "called"].map(col);
  const sp = study.spatial;

  // authors' pixel positions, keyed by barcode without the Space Ranger suffix
  let sf = sp.scalefactors;
  const sfFile = sp.files.find((x) => x.kind === "scalefactors_json");
  if (!sf && sfFile) sf = await (await f(sfFile.url, { signal })).json().catch(() => null);
  const lowres = sp.files.find((x) => x.kind === "tissue_lowres_image");
  const posFile = sp.files.find((x) => x.kind === "tissue_positions");
  const scale = sf?.tissue_lowres_scalef ?? null;
  let author: Map<string, { r: number; c: number; inTissue: boolean }> | null = null;
  if (sp.positions === "authors" && posFile && lowres && scale) {
    const a = parseTable(await (await f(posFile.url, { signal })).text(), ",");
    const h = (n: string) => a.header.indexOf(n);
    const [ab, ai, ar, ac] = [h("barcode"), h("in_tissue"), h("pxl_row_in_fullres"), h("pxl_col_in_fullres")];
    if ([ab, ai, ar, ac].every((i) => i >= 0)) {
      author = new Map(a.rows.map((r) => [baseBarcode(r[ab]), { r: Number(r[ar]), c: Number(r[ac]), inTissue: r[ai] === "1" }]));
    }
  }

  // cell types: the cells table lists the called spots in file order; trust it only when the UMI counts agree
  let types: string[] | null = null;
  try {
    const cm = study.members["cells"] as { off: number; len: number };
    const cells = await openCells((o, l) => range(cm.off + o, l), cm.len);
    if (cells.has("cell_type_label")) {
      const labels = await cells.strings("cell_type_label");
      const exon = await cells.numeric("n_umi_exon");
      const intron = cells.has("n_umi_intron") ? await cells.numeric("n_umi_intron") : null;
      const called = t.rows.filter((r) => r[cCalled] === "1");
      let ok = called.length === labels.length;
      for (let i = 0; ok && i < Math.min(50, called.length); i++) if (Number(called[i][cUmi]) !== exon[i] + (intron ? intron[i] : 0)) ok = false;
      if (ok) types = labels;
    }
  } catch {
    types = null;
  }

  let k = 0;
  const spots: Spot[] = [];
  for (const r of t.rows) {
    const isCalled = r[cCalled] === "1";
    const cellType = types && isCalled ? types[k] || null : null;
    if (isCalled) k++;
    const base = { umis: Number(r[cUmi]) || 0, cellType };
    if (author) {
      const a = author.get(baseBarcode(r[cB]));
      if (a) spots.push({ ...base, x: a.c * scale!, y: a.r * scale!, inTissue: a.inTissue });
    } else {
      // slide grid: odd rows sit in odd columns, so one spot pitch is two columns and a row step is sqrt(3) half-pitches
      spots.push({ ...base, x: Number(r[cCol]), y: Number(r[cRow]) * Math.sqrt(3), inTissue: r[cIn] === "1" });
    }
  }
  const diameter = sf?.spot_diameter_fullres ?? null;
  return {
    gsm: study.gsm,
    spatial: sp,
    spots,
    lowresScale: author ? scale : null,
    spotRadius: author && diameter ? (diameter * scale!) / 2 : 0.95,
    imageUrl: author && lowres ? lowres.url : null,
    hasCellTypes: !!types,
  };
}
