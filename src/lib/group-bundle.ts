/**
 * The download for groups: one zip in which every group's cells share one matrix, with a `group` and a `study` column in the
 * cell table and a README that says what each group is.
 *
 * The server sends the cells of every group as one export (GET /api/cells/export?groups=…, functions/_shared/cells/export.ts),
 * with the cells of each group listed in manifest.json (provenance.groups), each group a sample spread across its studies
 * (provenance.sampling, which the README quotes). This file turns that zip into the bundle: the matrix,
 * genes and barcodes are kept byte for byte; obs.tsv.gz gains its two columns; groups.tsv, studies.tsv and README.txt are added.
 */
import { SITE_BASE } from "@/lib/channel";
import { readStoredZip, type ZipEntry } from "@/lib/zip";

export const CITATION = "DeBruine, Z. J. singlet.bio: public single-cell RNA-seq studies, reprocessed from raw reads. https://singlet.bio";
export const BUNDLE_FOLDER = "singlet_groups";

/** One group as the server's manifest describes it. */
export interface BundleGroup {
  name: string;
  where: unknown;
  matching: { cells: number; samples: number; studies: number };
  exported_cells: number;
  /** GSE -> cells of this group in the file */
  studies: Record<string, number>;
  /** GSM -> matrix columns */
  cells: Record<string, number[]>;
  /** samples this group's cells come from (exports since the cells are sampled across studies) */
  samples_in_file?: number;
}

/** How the server chose the cells (manifest.json provenance.sampling). */
export interface BundleSampling {
  method?: string;
  rule?: string;
  organism?: string | null;
}

export interface GroupBundle {
  entries: ZipEntry[];
  groups: BundleGroup[];
  /** cells in the matrix */
  cells: number;
  /** cells listed in more than one group (their group column names each, separated by "; ") */
  overlap: number;
}

async function through(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const w = stream.writable.getWriter();
  // not awaited: the readable side is read below while this is written
  const wrote = w.write(data).then(() => w.close());
  const out = new Uint8Array(await new Response(stream.readable).arrayBuffer());
  await wrote;
  return out;
}
export const gunzip = (b: Uint8Array): Promise<Uint8Array> => through(b, new DecompressionStream("gzip"));
export const gzip = (b: Uint8Array): Promise<Uint8Array> => through(b, new CompressionStream("gzip"));

const tsvCell = (v: unknown): string => (v === null || v === undefined ? "" : String(v).replace(/[\t\r\n]+/g, " "));
const fmt = (n: number): string => n.toLocaleString("en-US");

/** The cell table with `group` and `study` after the cell id. Cells are matched by their barcode, <GSM>_<column>. */
export function withGroupColumns(obs: string, groupOf: Map<string, string>): string {
  const lines = obs.split("\n");
  const head = lines[0].split("\t");
  const gse = head.indexOf("gse");
  const out = [[head[0], "group", "study", ...head.slice(1)].join("\t")];
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const cols = line.split("\t");
    out.push([cols[0], groupOf.get(cols[0]) ?? "", gse >= 0 ? cols[gse] : "", ...cols.slice(1)].join("\t"));
  }
  return `${out.join("\n")}\n`;
}

/** Barcode -> group name; a cell in several groups gets every name. */
export function groupIndex(groups: BundleGroup[]): { groupOf: Map<string, string>; overlap: number } {
  const groupOf = new Map<string, string>();
  let overlap = 0;
  for (const g of groups)
    for (const [gsm, cols] of Object.entries(g.cells ?? {}))
      for (const c of cols) {
        const id = `${gsm}_${c}`;
        const had = groupOf.get(id);
        if (had) overlap++;
        groupOf.set(id, had ? `${had}; ${g.name}` : g.name);
      }
  return { groupOf, overlap };
}

/** The README: what each group is, how many cells it gave and from which studies, the files, and how to cite. */
export function groupsReadme(groups: BundleGroup[], o: { when: Date; cells: number; overlap: number; folder: string; sampling?: BundleSampling | null }): string {
  const lines = [
    "singlet.bio: cells in groups, one matrix for all of them (CC0 1.0: no rights reserved)",
    `Downloaded ${o.when.toISOString().slice(0, 10)} from ${SITE_BASE}. ${fmt(o.cells)} cells in ${groups.length} groups.`,
    "",
    "Files (10x Genomics layout, genes x cells; scanpy.read_10x_mtx and Seurat::Read10X open the folder as it is):",
    `  ${o.folder}/matrix.mtx.gz     gene counts (spliced + unspliced), every group together`,
    `  ${o.folder}/features.tsv.gz   gene id, symbol`,
    `  ${o.folder}/barcodes.tsv.gz   cell id <GSM>_<column>`,
    `  ${o.folder}/obs.tsv.gz        one row per cell: group, study, sample, cell type, sex, ancestry, tissue, disease and more`,
    `  ${o.folder}/groups.tsv        each group: cells in this file, cells that match, studies, and its filter`,
    `  ${o.folder}/studies.tsv       cells of each group in each study`,
    `  ${o.folder}/manifest.json     the source samples, and which cells belong to which group`,
    "",
    ...(o.sampling?.rule
      ? [
          "How the cells were chosen: each group's cells are a sample spread across the studies that match it, not its first cells.",
          `  ${o.sampling.rule}`,
          ...(o.sampling.organism ? [`  One organism per file: ${o.sampling.organism}.`] : []),
          "",
        ]
      : []),
    "Groups",
    "",
  ];
  for (const g of groups) {
    const studies = Object.entries(g.studies ?? {}).sort((a, b) => b[1] - a[1]);
    lines.push(`${g.name}`);
    lines.push(`  In this file: ${fmt(g.exported_cells)} cells from ${studies.length} ${studies.length === 1 ? "study" : "studies"}${g.samples_in_file ? ` and ${fmt(g.samples_in_file)} ${g.samples_in_file === 1 ? "sample" : "samples"}` : ""}`);
    lines.push(`  Matching in the atlas: ${fmt(g.matching.cells)} cells, ${fmt(g.matching.samples)} samples, ${fmt(g.matching.studies)} studies`);
    lines.push(`  Filter: ${JSON.stringify(g.where)}`);
    lines.push(`  Studies: ${studies.map(([s, n]) => `${s} (${fmt(n)})`).join(", ") || "none"}`);
    lines.push("");
  }
  const sets = groups.map((g) => new Set(Object.keys(g.studies ?? {})));
  const shared = groups.length > 1 ? [...sets[0]].filter((s) => sets.every((x) => x.has(s))) : [];
  if (groups.length > 1)
    lines.push(
      shared.length
        ? `Studies with cells in every group: ${shared.join(", ")}. Inside each of them the groups were collected and sequenced the same way, so a comparison made within those studies is the cleanest.`
        : "No study in this file has cells in every group, so differences between laboratories cannot be told apart from differences between groups. Correct for study (the study column) in the analysis.",
      ""
    );
  if (o.overlap) lines.push(`${fmt(o.overlap)} cells match more than one group. They appear once, and their group column names every group they are in, separated by "; ".`, "");
  lines.push(
    "Python:  import singlet; adata = singlet.read_cells(\"this file.zip\")   (pip install -U singlet, 1.4.12 or later)",
    "R:       sce <- singlet::read_cells(\"this file.zip\")",
    "",
    "Without the package, from the unzipped folder:",
    "Python:  import scanpy as sc, pandas as pd",
    `         adata = sc.read_10x_mtx("${o.folder}")`,
    `         adata.obs = pd.read_csv("${o.folder}/obs.tsv.gz", sep="\\t", index_col="cell").loc[adata.obs_names]`,
    `R:       m <- Seurat::Read10X("${o.folder}"); obs <- read.delim("${o.folder}/obs.tsv.gz", row.names = 1)`,
    "",
    "Cell types below lineage level are previews. Tissue, disease and stage are facts of each sample, mapped from its GEO record.",
    "",
    "Cite the studies the cells come from (the study column) and singlet.bio:",
    `  ${CITATION}`,
    `  Accessed ${o.when.toISOString().slice(0, 10)}.`,
    ""
  );
  return lines.join("\n");
}

/** The server's export of several groups, turned into the bundle. */
export async function groupBundle(zip: Uint8Array, when = new Date()): Promise<GroupBundle> {
  const all = readStoredZip(zip);
  const named = (file: string) => all.find((e) => e.name.split("/").pop() === file);
  const manifestEntry = named("manifest.json");
  const obsEntry = named("obs.tsv.gz");
  if (!manifestEntry || !obsEntry) throw new Error("The download is missing its cell table.");
  const manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data)) as { provenance?: { groups?: BundleGroup[]; sampling?: BundleSampling }; cells?: number };
  const groups = manifest.provenance?.groups ?? [];
  if (!groups.length) throw new Error("The download does not say which cells are in which group.");
  const { groupOf, overlap } = groupIndex(groups);
  const obs = withGroupColumns(new TextDecoder().decode(await gunzip(obsEntry.data)), groupOf);
  const cells = Math.max(0, obs.split("\n").filter(Boolean).length - 1);
  const enc = new TextEncoder();
  const dir = `${BUNDLE_FOLDER}/`;
  const keep = ["matrix.mtx.gz", "features.tsv.gz", "barcodes.tsv.gz"];
  const entries: ZipEntry[] = [];
  entries.push({ name: `${dir}README.txt`, data: enc.encode(groupsReadme(groups, { when, cells, overlap, folder: BUNDLE_FOLDER, sampling: manifest.provenance?.sampling ?? null })) });
  for (const f of keep) {
    const e = named(f);
    if (!e) throw new Error(`The download is missing ${f}.`);
    entries.push({ name: dir + f, data: e.data });
  }
  entries.push({ name: `${dir}obs.tsv.gz`, data: await gzip(enc.encode(obs)) });
  const groupsTsv = ["group\tcells\tmatching_cells\tmatching_samples\tmatching_studies\tstudies_in_file\tfilter", ...groups.map((g) => [g.name, g.exported_cells, g.matching.cells, g.matching.samples, g.matching.studies, Object.keys(g.studies ?? {}).length, JSON.stringify(g.where)].map(tsvCell).join("\t"))];
  entries.push({ name: `${dir}groups.tsv`, data: enc.encode(`${groupsTsv.join("\n")}\n`) });
  const studyRows = ["study\tgroup\tcells"];
  for (const g of groups) for (const [s, n] of Object.entries(g.studies ?? {}).sort((a, b) => b[1] - a[1])) studyRows.push([s, g.name, n].map(tsvCell).join("\t"));
  entries.push({ name: `${dir}studies.tsv`, data: enc.encode(`${studyRows.join("\n")}\n`) });
  entries.push({ name: `${dir}manifest.json`, data: manifestEntry.data });
  return { entries, groups, cells, overlap };
}
