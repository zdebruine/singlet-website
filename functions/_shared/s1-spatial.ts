/**
 * Visium spatial data of a study (spec sp1): per sample, the authors' Space Ranger files kept at s1/sp/<GSM>/<32hex>.<ext> and linked
 * from the study manifest (sample.spatial) or, when a manifest could not be republished, from the index s1/sp/<GSE>.json.
 * Shared by the MCP tools, the ingest checks and (types and helpers only) the study page.
 */
import { s1Url } from "./s1-urls";

/** An immutable spatial object: s1/sp/<GSM>/<32hex>.<ext>. The 32 hex digits are the first 16 bytes of the SHA-256. */
export const SPATIAL_KEY_RE = /^s1\/sp\/GSM\d+\/([0-9a-f]{32})\.(csv|json|png|jpg|tif)$/;
const SPATIAL_KEY_SCAN_RE = /s1\/sp\/GSM\d+\/[0-9a-f]{32}\.(?:csv|json|png|jpg|tif)/g;
export const SPATIAL_POSITIONS_MEMBER = "spatial_positions.tsv";

export interface SpatialFileEntry {
  key: string;
  sha256?: string;
  bytes?: number;
  source_file?: string;
  source_url?: string;
  level?: string;
  format?: string;
}
export interface SpatialEntry {
  version?: string;
  library_id?: string;
  positions?: "authors" | "grid" | string;
  in_tissue_source?: "authors" | "singlet" | string;
  scalefactors?: Record<string, number> | null;
  files?: Record<string, SpatialFileEntry>;
  join?: Record<string, number>;
  note?: string;
}

export const SPATIAL_FILE_KINDS = ["tissue_positions", "scalefactors_json", "tissue_hires_image", "tissue_lowres_image"] as const;
const FILE_LABEL: Record<string, string> = {
  tissue_positions: "Tissue positions (CSV)",
  scalefactors_json: "Scale factors (JSON)",
  tissue_hires_image: "Tissue image, high resolution",
  tissue_lowres_image: "Tissue image, low resolution",
};

export interface SpatialFile {
  kind: string;
  name: string;
  url: string;
  bytes: number | null;
  source_url: string | null;
}
export interface SampleSpatial {
  gsm_id: string;
  positions: "authors" | "grid";
  in_tissue_source: string;
  files: SpatialFile[];
  scalefactors: Record<string, number> | null;
  note: string | null;
}

export const spatialFileUrl = (key: string) => s1Url(key);

/** One sample's spatial info from its manifest entry; a Visium sample without an entry is the slide grid with no files. */
export function sampleSpatial(gsm: string, entry: SpatialEntry | null | undefined): SampleSpatial {
  if (!entry) return { gsm_id: gsm, positions: "grid", in_tissue_source: "singlet", files: [], scalefactors: null, note: null };
  const files: SpatialFile[] = [];
  for (const kind of SPATIAL_FILE_KINDS) {
    const f = entry.files?.[kind];
    if (!f || typeof f.key !== "string" || !SPATIAL_KEY_RE.test(f.key)) continue;
    files.push({ kind, name: FILE_LABEL[kind], url: spatialFileUrl(f.key), bytes: typeof f.bytes === "number" ? f.bytes : null, source_url: f.source_url ?? null });
  }
  return {
    gsm_id: gsm,
    positions: entry.positions === "authors" ? "authors" : "grid",
    in_tissue_source: entry.in_tissue_source === "authors" ? "authors" : "singlet",
    files,
    scalefactors: entry.scalefactors ?? null,
    note: entry.note ?? null,
  };
}

/** Reads one JSON object: the R2 binding when there is one, else the public data host. null when absent or unreadable. */
async function readJson(data: { get(key: string): Promise<{ text(): Promise<string> } | null> } | undefined, key: string): Promise<Record<string, unknown> | null> {
  try {
    if (data) {
      const o = await data.get(key);
      return o ? JSON.parse(await o.text()) : null;
    }
    const r = await fetch(s1Url(key));
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

export interface SpatialSource {
  data?: { get(key: string): Promise<{ text(): Promise<string> } | null> };
}

/**
 * Spatial info for a study's Visium samples (those holding spatial_positions.tsv; `visium` lists them). Order of sources: the manifest's
 * sample.spatial, then the index s1/sp/<GSE>.json for samples the manifest does not link. Nothing is read when there are no Visium samples.
 */
export async function studySpatial(src: SpatialSource, gse: string, visium: string[], manifest?: unknown): Promise<SampleSpatial[]> {
  if (!visium.length) return [];
  const m = manifest ?? (await readJson(src.data, `s1/m/${gse}.json`));
  const fromManifest = new Map<string, SpatialEntry>();
  for (const s of (m as { samples?: { gsm?: string; spatial?: SpatialEntry }[] } | null)?.samples ?? []) if (s?.gsm && s.spatial) fromManifest.set(s.gsm, s.spatial);
  let index: Record<string, SpatialEntry> | null = null;
  if (visium.some((g) => !fromManifest.has(g))) index = ((await readJson(src.data, `s1/sp/${gse}.json`))?.samples as Record<string, SpatialEntry> | undefined) ?? {};
  return visium.map((g) => sampleSpatial(g, fromManifest.get(g) ?? index?.[g]));
}

/** What the ingest must find in the bucket for a manifest: every s1/sp/ key it names, with the size and SHA-256 declared beside it. */
export function spatialExpectations(manifest: unknown): { key: string; bytes: number; sha256: string | null }[] {
  const out = new Map<string, { key: string; bytes: number; sha256: string | null }>();
  for (const s of (manifest as { samples?: { spatial?: SpatialEntry }[] } | null)?.samples ?? []) {
    for (const f of Object.values(s?.spatial?.files ?? {})) {
      if (f && typeof f.key === "string") out.set(f.key, { key: f.key, bytes: typeof f.bytes === "number" ? f.bytes : -1, sha256: typeof f.sha256 === "string" ? f.sha256 : null });
    }
  }
  // any other mention of a spatial key (an index or a note) must exist too
  for (const k of new Set(JSON.stringify(manifest ?? {}).match(SPATIAL_KEY_SCAN_RE) ?? [])) if (!out.has(k)) out.set(k, { key: k, bytes: -1, sha256: null });
  return [...out.values()];
}

/** The `spatial` entry of get_modalities. */
export function spatialModality(list: SampleSpatial[], gse: string) {
  const n = (p: string) => list.filter((s) => s.positions === p).length;
  return {
    name: "spatial",
    group: "Spatial",
    kind: "table",
    description: `Visium spots with positions and tissue images. ${n("authors")} sample${n("authors") === 1 ? "" : "s"} with the authors' pixel positions, ${n("grid")} with the slide grid only.`,
    n_samples: list.length,
    per_sample: list.map((s) => ({ gsm_id: s.gsm_id, positions: s.positions, in_tissue_source: s.in_tissue_source, files: s.files.map((f) => f.kind), note: s.note })),
    python: `adata = singlet.load("${gse}")   # obsm["spatial"], uns["spatial"][GSM] (Squidpy layout)`,
    r: `singlet::load("${gse}")   # SpatialExperiment`,
  };
}

/** The samples of a study revision whose object holds spatial_positions.tsv (read from the catalog, no network). */
export async function visiumSamples(db: D1Database, gse: string, rev: string, only?: string): Promise<string[]> {
  try {
    const rs = await db
      .prepare(`SELECT gsm_id FROM s1_sample WHERE gse_id = ? AND rev = ? AND members_json LIKE '%"${SPATIAL_POSITIONS_MEMBER}"%'${only ? " AND gsm_id = ?" : ""} ORDER BY gsm_id LIMIT 500`)
      .bind(...(only ? [gse, rev, only] : [gse, rev]))
      .all<{ gsm_id: string }>();
    return (rs.results ?? []).map((r) => r.gsm_id);
  } catch {
    return [];
  }
}
