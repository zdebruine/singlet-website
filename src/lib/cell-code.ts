/**
 * The lines that fetch a search's cells from Python and from R, written for the filter at hand, for one set of cells or
 * for several named groups. Python reads the download the site itself offers (standard matrix files) into AnnData; R
 * uses the package's own call. Both are complete: paste and run.
 */
import { API_BASE } from "@/integrations/api/client";
import { R_INSTALL } from "@/lib/install-snippets";
import { SITE_BASE } from "@/lib/channel";

export interface NamedFilter {
  name: string;
  where: unknown;
}

const EXPORT = `${API_BASE || SITE_BASE}/api/cells/export`;
const SLICE = `${API_BASE || SITE_BASE}/api/cells/slice`;
/** The release of the singlet package from which the atlas client is imported as `singlet.atlas`. */
export const ATLAS_SINCE = "1.4.11";

/** A filter as a Python literal. The filter tree holds only strings, numbers, lists and objects, which JSON and Python write alike. */
const py = (where: unknown): string => JSON.stringify(where).replace(/\bnull\b/g, "None").replace(/\btrue\b/g, "True").replace(/\bfalse\b/g, "False");
const pyStr = (s: string): string => JSON.stringify(s);
/** A filter as an R string holding its JSON. */
const rStr = (where: unknown): string => JSON.stringify(JSON.stringify(where));

const PY_HEAD = `# pip install requests pandas scanpy
import io, json, zipfile, requests, pandas as pd, scanpy as sc, anndata as ad`;

// One file carries up to 10,000 cells, sampled across the matching studies and samples (the server's rule is in the file's
// manifest.json). When the cells are spread thin a file of that size can be refused (413); it is then asked for again at half
// the size, as the site's own button does. A file short of max_cells is topped up from its X-Export-Next link, the walk through
// every matching cell in accession order, which starts over: the cells already taken are skipped.
const PY_READ = `def cells(where, max_cells, folder):
    """A sample of the cells a filter matches, spread across its studies, as AnnData: counts in .X, what is known of each cell in .obs."""
    url = "${EXPORT}"
    params = {"where": json.dumps(where), "max_cells": min(max_cells, 10000)}
    parts, seen, got = [], set(), 0
    while url and got < max_cells:
        r = requests.get(url, params=params)
        if r.status_code == 413 and params and params["max_cells"] > 250:
            params["max_cells"] //= 2
            continue
        r.raise_for_status()
        z = zipfile.ZipFile(io.BytesIO(r.content))
        z.extractall(f"{folder}/{len(parts)}")
        path = f"{folder}/{len(parts)}/{z.namelist()[0].split('/')[0]}"
        a = sc.read_10x_mtx(path)
        a.obs = pd.read_csv(f"{path}/obs.tsv.gz", sep="\\t", index_col="cell").loc[a.obs_names]
        a = a[~a.obs_names.isin(seen)].copy()
        seen.update(a.obs_names)
        parts.append(a)
        got += a.n_obs
        url, params = r.headers.get("X-Export-Next"), None
    return (ad.concat(parts) if len(parts) > 1 else parts[0])[:max_cells].copy()`;

const PY_WRITE = `adata.write_h5ad("cells.h5ad")   # or write_loom, write_zarr, write_csvs`;

// More cells than one file carries are streamed by the singlet package instead: the same requests the timings on the
// home page were taken with, many times faster than decoding files. The cells come with their sample and study; the
// file download is the one that adds the full table of labels.
const PY_STREAM_HEAD = `# pip install -U requests anndata singlet   (singlet ${ATLAS_SINCE} or later)
import json, requests, anndata as ad
from singlet import atlas`;

const PY_STREAM = `def cells(where, max_cells):
    \"\"\"The cells a filter matches, as AnnData, streamed by the singlet package.\"\"\"
    parts, cursor, got = [], None, 0
    while got < max_cells:
        params = {"where": json.dumps(where), "page_cells": min(10000, max_cells - got)}
        if cursor:
            params["cursor"] = cursor
        page = requests.get("${SLICE}", params=params).json()
        if not page["cells"]:
            break
        parts.append(atlas.gather(page["cells"]))
        got += parts[-1].n_obs
        cursor = page["next_cursor"]
        if not cursor:
            break
    return ad.concat(parts, join="outer") if len(parts) > 1 else parts[0]`;

/** Names as keys: none empty, none twice ("Healthy", "Healthy 2"). */
function distinctNames(sets: NamedFilter[]): NamedFilter[] {
  const taken = new Set<string>();
  return sets.map((s, i) => {
    const base = s.name.trim() || `Group ${i + 1}`;
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    taken.add(name);
    return { ...s, name };
  });
}

/** One file carries up to this many cells. */
export const FILE_CELLS = 10000;

export function pythonFor(sets: NamedFilter[], maxCells: number): string {
  if (maxCells > FILE_CELLS) {
    if (sets.length === 1) return `${PY_STREAM_HEAD}\n\n${PY_STREAM}\n\nadata = cells(${py(sets[0].where)}, ${maxCells})\n${PY_WRITE}`;
    const named = distinctNames(sets).map((s) => `    ${pyStr(s.name)}: ${py(s.where)},`).join("\n");
    return `${PY_STREAM_HEAD}\n\n${PY_STREAM}\n\ngroups = {\n${named}\n}\nparts = {name: cells(where, ${maxCells}) for name, where in groups.items()}\nadata = ad.concat(parts, label="group", index_unique="-", join="outer")   # .obs["group"] says which group a cell is in\n${PY_WRITE}`;
  }
  if (sets.length === 1) return `${PY_HEAD}\n\n${PY_READ}\n\nadata = cells(${py(sets[0].where)}, ${maxCells}, "cells")\n${PY_WRITE}`;
  const groups = distinctNames(sets).map((s) => `    ${pyStr(s.name)}: ${py(s.where)},`).join("\n");
  return `${PY_HEAD}\n\n${PY_READ}\n\ngroups = {\n${groups}\n}\nparts = {name: cells(where, ${maxCells}, f"group_{i}") for i, (name, where) in enumerate(groups.items())}\nadata = ad.concat(parts, label="group", index_unique="-")   # .obs["group"] says which group a cell is in\nadata.obs["study"] = adata.obs["gse"]\n${PY_WRITE}`;
}

export function rFor(sets: NamedFilter[], maxCells: number): string {
  const head = `# ${R_INSTALL}\nlibrary(singlet)`;
  if (sets.length === 1) return `${head}\n\nwhere <- ${rStr(sets[0].where)}\nsce <- singlet_fetch_cells(where, max_cells = ${maxCells})   # SingleCellExperiment; as = "seurat" for Seurat\nsaveRDS(sce, "cells.rds")`;
  const groups = distinctNames(sets).map((s) => `  ${JSON.stringify(s.name)} = ${rStr(s.where)}`).join(",\n");
  // Which cells of which samples each group holds, then every group's cells in one object, with a group column.
  return `${head}\n\ngroups <- list(\n${groups}\n)\npages <- lapply(groups, singlet_cells_slice, max_cells = ${maxCells})
key <- function(gsm, col) paste(gsm, col, sep = "_")
group_of <- unlist(lapply(names(pages), function(g) {
  k <- unlist(lapply(pages[[g]]$cells, function(cc) key(cc$gsm, cc$columns)))
  setNames(rep(g, length(k)), k)
}))
group_of <- group_of[!duplicated(names(group_of))]
gse <- unlist(unname(lapply(pages, \`[[\`, "gse")))
sce <- singlet_gather(unlist(lapply(pages, \`[[\`, "cells"), recursive = FALSE), gse = gse[!duplicated(names(gse))])
sce$group <- unname(group_of[key(sce$gsm_id, sce$matrix_column - 1L)])   # which group each cell is in
sce$study <- unname(gse[sce$gsm_id])
saveRDS(sce, "groups.rds")   # SingleCellExperiment; singlet_gather(..., as = "seurat") for Seurat`;
}

/** What to say to an assistant that has the connector, to have it fetch the same cells. */
export function promptFor(sets: { name: string; described: string }[], maxCells: number): string {
  if (sets.length === 1) return `With the singlet connector, find ${sets[0].described}, tell me how many there are and which studies they come from, and give me ${maxCells.toLocaleString("en-US")} of them.`;
  return `With the singlet connector, set up a comparison of ${sets.length} groups of cells:\n${sets.map((s) => `- ${s.name}: ${s.described}`).join("\n")}\nTell me how many cells each group has, what differs between the groups besides what I am comparing, and give me ${maxCells.toLocaleString("en-US")} cells from each.`;
}
