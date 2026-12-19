/**
 * Whole studies, filtered on the user's own computer (owner decision 2026-12-19; singlet-agents docs/DOWNLOADS_PROPOSAL_2026-12-19.md).
 *
 * The page no longer asks the server to pick cells. It names the samples that hold matching cells (whole sample files download free
 * from data.singlet.bio and are cached by the packages), and writes the filter that keeps the matching cells as code: Python, R, or a
 * request for an assistant that runs code on the user's computer (Claude Code, Codex, Cursor). Sample-level choices (tissue, disease,
 * study, ...) are already settled by which samples are named; only cell-level choices (cell type, sex, ancestry, UMIs, genes) become
 * code. Studies are capped per day: LIMITS.studiesPerDay.
 */
import type { Choices, Cube } from "./cube";
import type { Take } from "./plan";
import { groupSlugs } from "./plan";
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

/** Bytes of a sample's file per called cell, measured on six studies' manifests on 2026-12-19 (4.5-9.8 KB). Until the atlas cube carries
 *  each sample's file size (the manifests have it), the page shows an estimate. */
export const BYTES_PER_CELL = 7000;

/** The cell-level part of a selection, as the packages' per-cell columns see it. */
export interface CellFilter {
  /** kept cell types: a cell whose Cell Ontology path (`cell_type_path`) holds one of these ids is kept */
  typesIn: { id: string; label: string }[];
  /** ...unless its path also holds one of these (subtypes left out below a kept type) */
  typesOut: { id: string; label: string }[];
  /** cells without a cell type call are kept too */
  typesNone: boolean;
  /** kept chromosomal sexes (`sex_chrom`), with or without cells that have no call; null keeps every cell */
  sex: { values: string[]; none: boolean } | null;
  /** kept ancestries (`ancestry_hancestro`) */
  ancestry: { values: { id: string; label: string }[]; none: boolean } | null;
  umi: [number, number] | null;
  genes: [number, number] | null;
}

export interface LocalGroup {
  name: string | null;
  slug: string | null;
  samples: string[];
  cells: number;
  filter: CellFilter;
}

export interface LocalStudy {
  gse: string;
  cells: number;
  samples: number;
  bytes: number;
}

export interface LocalPlan {
  groups: LocalGroup[];
  /** the studies the code loads, most matching cells first */
  studies: LocalStudy[];
  samples: string[];
  cells: number;
  bytes: number;
  /** studies holding matching cells that the cap leaves out, and their cells */
  over: { studies: number; cells: number };
  cap: number;
  /** studies holding matching cells, before the cap */
  of: number;
}

function cellFilter(cube: Cube, c: Choices): CellFilter {
  const w = cube.w;
  const f: CellFilter = { typesIn: [], typesOut: [], typesNone: true, sex: null, ancestry: null, umi: c.umi ? [c.umi[0], c.umi[1]] : null, genes: c.genes ? [c.genes[0], c.genes[1]] : null };
  const ctOut = c.out.cell_type;
  if (ctOut?.size) {
    const kept = (i: number) => !ctOut.has(i);
    const named = (i: number) => ({ id: w.cell_types[i].id as string, label: w.cell_types[i].label });
    const roots: number[] = [];
    w.cell_types.forEach((t, i) => {
      if (t.id === null) f.typesNone = kept(i);
      else if (kept(i) && !(t.parent >= 0 && kept(t.parent))) roots.push(i);
    });
    const under = (i: number): boolean => {
      for (let p = w.cell_types[i].parent; p >= 0; p = w.cell_types[p].parent) if (roots.includes(p)) return true;
      return false;
    };
    f.typesIn = roots.map(named);
    f.typesOut = w.cell_types.map((t, i) => i).filter((i) => w.cell_types[i].id !== null && !kept(i) && under(i)).map(named);
  }
  const sexOut = c.out.sex;
  if (sexOut?.size) f.sex = { values: w.sexes.map((s, i) => ({ s, i })).filter((x) => x.i > 0 && !sexOut.has(x.i)).map((x) => x.s), none: !sexOut.has(0) };
  const ancOut = c.out.ancestry;
  if (ancOut?.size)
    f.ancestry = {
      values: w.ancestries.map((a, i) => ({ a, i })).filter((x) => x.i > 0 && x.a.id && !ancOut.has(x.i)).map((x) => ({ id: x.a.id as string, label: x.a.label })),
      none: !ancOut.has(0),
    };
  return f;
}

const filtersCells = (f: CellFilter) => f.typesIn.length > 0 || !f.typesNone || !!f.sex || !!f.ancestry || !!f.umi || !!f.genes;

/** The studies and samples a selection (or a comparison's groups) needs, within the day's study cap. */
export function planLocal(cube: Cube, takes: Take[], cap: number): LocalPlan {
  const S = cube.nSamples;
  const size = cube.sampleSize();
  const study = cube.w.samples.study;
  const byStudy = new Map<number, { cells: number; samples: Set<number> }>();
  for (let i = 0; i < S; i++) {
    const n = Math.max(0, ...takes.map((t) => t.t.perSample[i] ?? 0));
    if (n <= 0) continue;
    const e = byStudy.get(study[i]) ?? { cells: 0, samples: new Set<number>() };
    e.cells += n;
    e.samples.add(i);
    byStudy.set(study[i], e);
  }
  const ranked = [...byStudy.entries()].sort((a, b) => b[1].cells - a[1].cells || (cube.w.studies[a[0]].gse < cube.w.studies[b[0]].gse ? -1 : 1));
  const taken = ranked.slice(0, cap);
  const left = ranked.slice(cap);
  const inStudy = new Set(taken.map(([s]) => s));
  const gsm = cube.w.samples.gsm;
  const slugs = groupSlugs(takes.map((t) => t.name));
  const groups: LocalGroup[] = takes.map((t, g) => {
    const xs: number[] = [];
    let cells = 0;
    for (let i = 0; i < S; i++)
      if ((t.t.perSample[i] ?? 0) > 0 && inStudy.has(study[i])) {
        xs.push(i);
        cells += t.t.perSample[i];
      }
    return { name: takes.length > 1 ? t.name : null, slug: takes.length > 1 ? slugs[g] : null, samples: xs.map((i) => gsm[i]).sort(), cells: Math.round(cells), filter: cellFilter(cube, t.choices) };
  });
  const sampleIdx = [...new Set(taken.flatMap(([, e]) => [...e.samples]))];
  const studies = taken.map(([s, e]) => ({ gse: cube.w.studies[s].gse, cells: Math.round(e.cells), samples: e.samples.size, bytes: [...e.samples].reduce((a, i) => a + size[i] * BYTES_PER_CELL, 0) }));
  return {
    groups,
    studies,
    samples: sampleIdx.map((i) => gsm[i]).sort(),
    cells: groups.reduce((a, g) => a + g.cells, 0),
    bytes: studies.reduce((a, s) => a + s.bytes, 0),
    over: { studies: left.length, cells: Math.round(left.reduce((a, [, e]) => a + e.cells, 0)) },
    cap,
    of: ranked.length,
  };
}

/** "1.3 GB", "640 MB". */
export function sizeText(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

// ── the filter in words and in code ──────────────────────────────────────────

const names = (xs: { label: string }[]) => xs.map((x) => x.label).join(", ");

/** The cell-level filter in words, one line each. */
export function filterWords(f: CellFilter): string[] {
  const out: string[] = [];
  if (f.typesIn.length) out.push(`Cell type: ${names(f.typesIn)}, with every subtype${f.typesOut.length ? `, except ${names(f.typesOut)}` : ""}${f.typesNone ? ", and cells without a cell type call" : ""}`);
  else if (!f.typesNone) out.push("Cell type: only cells with a cell type call");
  if (f.sex) out.push(`Chromosomal sex: ${[...f.sex.values, ...(f.sex.none ? ["no call"] : [])].join(", ") || "none"}`);
  if (f.ancestry) out.push(`Genetic ancestry: ${[...f.ancestry.values.map((a) => a.label), ...(f.ancestry.none ? ["no call"] : [])].join(", ") || "none"}`);
  if (f.umi) out.push(`UMIs per cell: ${fmt(f.umi[0])} to ${fmt(f.umi[1])}`);
  if (f.genes) out.push(`Genes per cell: ${fmt(f.genes[0])} to ${fmt(f.genes[1])}`);
  return out;
}

const q = (s: string) => JSON.stringify(s);
/** A list of strings, wrapped to a readable width. */
function wrapList(xs: string[], indent: string, open: string, close: string, width = 96): string {
  if (!xs.length) return `${open}${close}`;
  const lines: string[] = [];
  let line = "";
  for (const x of xs.map(q)) {
    const add = line ? `${line}, ${x}` : x;
    if (indent.length + add.length + 1 > width && line) {
      lines.push(`${line},`);
      line = x;
    } else line = add;
  }
  lines.push(line);
  return `${open}\n${lines.map((l) => indent + l).join("\n")}\n${close}`;
}

function pyFilter(f: CellFilter, v: string): string[] {
  const out: string[] = [];
  if (f.typesIn.length || !f.typesNone) {
    out.push(`path = ${v}.obs["cell_type_path"].astype("string").fillna("").str.split(">").apply(set)`);
    if (f.typesIn.length) {
      out.push(`keep &= path.apply(lambda p: bool(p & {${f.typesIn.map((t) => q(t.id)).join(", ")}})${f.typesOut.length ? ` and not (p & {${f.typesOut.map((t) => q(t.id)).join(", ")}})` : ""}${f.typesNone ? ' or p == {""}' : ""})  # ${names(f.typesIn)}${f.typesOut.length ? `, not ${names(f.typesOut)}` : ""}`);
    } else out.push(`keep &= path != {""}  # only cells with a cell type call`);
  }
  if (f.sex) out.push(`keep &= ${v}.obs["sex_chrom"].isin([${f.sex.values.map(q).join(", ")}])${f.sex.none ? ` | ${v}.obs["sex_chrom"].isna()` : ""}`);
  if (f.ancestry) out.push(`keep &= ${v}.obs["ancestry_hancestro"].isin([${f.ancestry.values.map((a) => q(a.id)).join(", ")}])${f.ancestry.none ? ` | ${v}.obs["ancestry_hancestro"].isna()` : ""}  # ${names(f.ancestry.values)}`);
  if (f.umi) out.push(`keep &= (${v}.obs["n_umi_exon"] + ${v}.obs["n_umi_intron"]).between(${f.umi[0]}, ${f.umi[1]})`);
  if (f.genes) out.push(`keep &= ${v}.obs["n_feat_exon"].between(${f.genes[0]}, ${f.genes[1]})  # genes detected in exons`);
  return out;
}

function rFilter(f: CellFilter, v: string): string[] {
  const out: string[] = [];
  const set = (xs: string[]) => `c(${xs.map(q).join(", ")})`;
  if (f.typesIn.length || !f.typesNone) {
    out.push(`path <- strsplit(ifelse(is.na(${v}$cell_type_path), "", ${v}$cell_type_path), ">", fixed = TRUE)`);
    if (f.typesIn.length) {
      const has = (ids: string[]) => `vapply(path, function(p) any(p %in% ${set(ids)}), logical(1))`;
      out.push(`keep <- keep & (${has(f.typesIn.map((t) => t.id))}${f.typesOut.length ? ` & !${has(f.typesOut.map((t) => t.id))}` : ""}${f.typesNone ? " | lengths(path) == 0" : ""})  # ${names(f.typesIn)}`);
    } else out.push("keep <- keep & lengths(path) > 0  # only cells with a cell type call");
  }
  if (f.sex) out.push(`keep <- keep & (${v}$sex_chrom %in% ${set(f.sex.values)}${f.sex.none ? ` | is.na(${v}$sex_chrom)` : ""})`);
  if (f.ancestry) out.push(`keep <- keep & (${v}$ancestry_hancestro %in% ${set(f.ancestry.values.map((a) => a.id))}${f.ancestry.none ? ` | is.na(${v}$ancestry_hancestro)` : ""})  # ${names(f.ancestry.values)}`);
  if (f.umi) out.push(`keep <- keep & dplyr::between(${v}$n_umi_exon + ${v}$n_umi_intron, ${f.umi[0]}, ${f.umi[1]})`);
  if (f.genes) out.push(`keep <- keep & dplyr::between(${v}$n_feat_exon, ${f.genes[0]}, ${f.genes[1]})  # genes detected in exons`);
  return out;
}

export interface CodeOpts {
  /** the packages' modalities (counts, spliced, unspliced, ...) */
  modalities: string[];
}

const modArg = (o: CodeOpts, lang: "python" | "r") =>
  o.modalities.length && !(o.modalities.length === 1 && o.modalities[0] === "counts")
    ? lang === "python"
      ? `, modalities=[${o.modalities.map(q).join(", ")}]`
      : `, modalities = c(${o.modalities.map(q).join(", ")})`
    : "";

/** The Python script: load the samples whole, keep the matching cells, save one AnnData. */
export function pythonCode(p: LocalPlan, o: CodeOpts): string {
  const head = [
    "# pip install -U singlet",
    "import singlet",
    ...(p.groups.length > 1 ? ["import anndata as ad"] : []),
    "",
    `# ${fmt(p.studies.length)} ${p.studies.length === 1 ? "study" : "studies"}, ${fmt(p.samples.length)} samples, about ${sizeText(p.bytes)}. Whole samples download free and stay cached.`,
    `SAMPLES = ${wrapList(p.samples, "    ", "[", "]")}`,
    `adata = singlet.load(SAMPLES${modArg(o, "python")})`,
    "",
  ];
  if (p.groups.length === 1) {
    const g = p.groups[0];
    const f = pyFilter(g.filter, "adata");
    return [
      ...head,
      ...(filtersCells(g.filter) ? ["# keep the matching cells", "keep = adata.obs.index == adata.obs.index", ...f, "adata = adata[keep.to_numpy()].copy()", ""] : []),
      `print(adata)  # about ${fmt(g.cells)} cells`,
      'adata.write_h5ad("singlet_cells.h5ad")',
    ].join("\n");
  }
  return [
    ...head,
    "# keep each group's cells, and name the group in obs",
    "parts = []",
    ...p.groups.flatMap((g) => [
      `# ${g.name}: about ${fmt(g.cells)} cells`,
      `keep = adata.obs["gsm_id"].isin(${wrapList(g.samples, "    ", "[", "]")})`,
      ...pyFilter(g.filter, "adata"),
      "part = adata[keep.to_numpy()].copy()",
      `part.obs["group"] = ${q(g.name ?? "")}`,
      "parts.append(part)",
    ]),
    'cells = ad.concat(parts, merge="same", index_unique="-")',
    "print(cells.obs.groupby(\"group\").size())",
    'cells.write_h5ad("singlet_cells.h5ad")',
  ].join("\n");
}

/** The R script: the same, as a SingleCellExperiment. */
export function rCode(p: LocalPlan, o: CodeOpts): string {
  const head = [
    '# remotes::install_github("Singlet-Bio/singlet", subdir = "r")',
    "",
    `# ${fmt(p.studies.length)} ${p.studies.length === 1 ? "study" : "studies"}, ${fmt(p.samples.length)} samples, about ${sizeText(p.bytes)}. Whole samples download free and stay cached.`,
    `samples <- ${wrapList(p.samples, "  ", "c(", ")")}`,
    `sce <- singlet::singlet_load(samples${modArg(o, "r")})`,
    "",
  ];
  if (p.groups.length === 1) {
    const g = p.groups[0];
    return [
      ...head,
      ...(filtersCells(g.filter) ? ["# keep the matching cells", "keep <- rep(TRUE, ncol(sce))", ...rFilter(g.filter, "sce"), "sce <- sce[, keep]", ""] : []),
      `sce  # about ${fmt(g.cells)} cells`,
      'saveRDS(sce, "singlet_cells.rds")',
    ].join("\n");
  }
  return [
    ...head,
    "# keep each group's cells, and name the group in colData",
    "parts <- list()",
    ...p.groups.flatMap((g) => [
      `# ${g.name}: about ${fmt(g.cells)} cells`,
      `keep <- sce$gsm_id %in% ${wrapList(g.samples, "  ", "c(", ")")}`,
      ...rFilter(g.filter, "sce"),
      "part <- sce[, keep]",
      `part$group <- ${q(g.name ?? "")}`,
      `parts[[${q(g.slug ?? "")}]] <- part`,
    ]),
    "cells <- do.call(cbind, unname(parts))",
    "table(cells$group)",
    'saveRDS(cells, "singlet_cells.rds")',
  ].join("\n");
}

/** A request for an assistant that runs code on the user's computer: what to get, the script that gets it, and what to report. */
export function assistantPrompt(p: LocalPlan, o: CodeOpts, ask: string | null): string {
  const pair = p.groups.length > 1;
  return [
    "Load single-cell data from the singlet.bio atlas on this computer, with the singlet Python package (pip install -U singlet).",
    "",
    pair ? "Two groups of cells:" : "The cells I want:",
    ...p.groups.flatMap((g) => [
      ...(pair ? [`- ${g.name}, about ${fmt(g.cells)} cells:`] : [`- About ${fmt(g.cells)} cells in ${fmt(g.samples.length)} samples from ${fmt(p.studies.length)} studies.`]),
      ...filterWords(g.filter).map((w) => `${pair ? "  " : ""}- ${w}`),
    ]),
    "",
    "Run this script. It downloads whole samples (free, cached) and keeps the matching cells:",
    "",
    "```python",
    pythonCode(p, o),
    "```",
    "",
    pair
      ? "Then compare the groups inside the studies that hold both, with samples as replicates. Tell me the cells, samples and studies in each group, how they differ in composition and quality, and the genes that change most."
      : "Then tell me the number of cells, samples and studies, the composition by cell type, sex and study, and the median UMIs and genes per cell.",
    ...(ask ? ["", `My question: ${ask}`] : []),
  ].join("\n");
}

/** The plan as a file: what to load and how to filter it, for any client. */
export function planFile(p: LocalPlan, o: CodeOpts, origin: string): string {
  return JSON.stringify(
    {
      format: "singlet-plan",
      version: 1,
      source: origin,
      created: new Date().toISOString(),
      modalities: o.modalities,
      studies: p.studies.map((s) => ({ gse: s.gse, samples: s.samples, cells: s.cells })),
      samples: p.samples,
      groups: p.groups.map((g) => ({ name: g.name, samples: g.samples, cells: g.cells, filter: { cell_type_path_any: g.filter.typesIn.map((t) => t.id), cell_type_path_none: g.filter.typesOut.map((t) => t.id), unlabeled: g.filter.typesNone, sex_chrom: g.filter.sex, ancestry_hancestro: g.filter.ancestry && { values: g.filter.ancestry.values.map((a) => a.id), none: g.filter.ancestry.none }, n_umi: g.filter.umi, n_genes: g.filter.genes } })),
    },
    null,
    2
  );
}
