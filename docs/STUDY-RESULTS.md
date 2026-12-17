# Study results: differential expression and the cell map

The study page shows two precomputed results:

- **What changed**: pseudobulk differential expression for every curated contrast and cell lineage.
- **Cells**: one 2-D embedding of the study's cells, colored by lineage or by sample.

Both come from static files on the data host. The page reads them by byte range. Nothing is stored in D1.

The job that writes them is `scripts/study-results/build_study_results.py`. Until the files are uploaded, three example studies read
from the site's own copy in `public/study-results/s1/r/` (see `EXAMPLE_STUDIES` in `src/lib/study-results.ts`):

| Study | What it shows | Blob | Index |
|---|---|---|---|
| GSE138867 | scRNA-seq, smoker vs nonsmoker, 4 vs 4 samples. Lymphocyte and myeloid leukocyte are tested (133 and 3 genes at adjusted p < 0.05). Erythroid is effect sizes only (3 vs 2). | 0.83 MB | 4 KB |
| GSE248205 | Visium thyroid with tissue images. 2 vs 2 and 3 vs 2 samples, so effect sizes only. | 0.76 MB | 8 KB |
| GSE189184 | Visium with tissue images. 7 of 16 samples are in the file, so effect sizes only. Includes a technical contrast (biopsy vs surgical resection). | 3.05 MB | 22 KB |

## Files (format `singlet-study-results/1`)

```
s1/r/<GSE>.json             index: inputs, method, one entry per (contrast, lineage) with byte offsets. Mutable name, cached 5 min.
s1/r/<GSE>/<32 hex>.bin     every block of the study, one zstd frame each, back to back. Named by the first 32 hex
                            of its SHA-256, so it is immutable and cached for a year.
```

`workers/data` serves exactly these two patterns (see `KEY_PATTERNS` in `workers/data/src/handler.ts`). Every other name under
`s1/r/` answers 404.

### Index

```jsonc
{
  "schema": "singlet-study-results/1",
  "study": "GSE138867",
  "built_at": "2026-12-17T01:46:18Z",
  "blob": { "key": "s1/r/GSE138867/254a….bin", "bytes": 826880, "sha256": "…" },
  "inputs": {
    "digest": "eaaee52855ef4022",          // hash of everything below: same digest, same result
    "method": "de-pseudobulk/1;embedding/1",
    "design_rev": "3a5f3bbed9a6c446",      // the curated design's revision
    "design_source": "public view (no donors)",
    "manifest_rev": "c7a5…",
    "labels": "a2026-10;singlet-annotate=0.2.0;celltype=…",   // labeller model versions
    "samples": { "GSM4120733": "35cd…" }   // approved sample -> first 32 hex of its .s1 object's SHA-256
  },
  "lineage_level": "lineage (level 2 of the labeller's cell type path)",
  "thresholds": { "min_cells": 10, "min_units": 3 },
  "de": [{
    "contrast_id": "GSE138867.c1", "factor": "smoking status", "factor_type": "other", "grade": "B", "stated": false,
    "test": "smoker", "reference": "nonsmoker",
    "unit": "sample",                      // "donor" when the design records donors
    "paired": false,
    "gsms": { "test": […], "reference": […] },
    "method": "Counts summed per sample and lineage (at least 10 cells); DESeq2 Wald test …",
    "effect_method": "… log2 ratio of mean counts per million (+1). No test: …",
    "results": [{
      "cell_type": "lymphocyte", "cell_type_id": "CL:0000542",
      "status": "tested",                  // or "effect_only" (with "reason"), or "skipped" (no block, with "reason")
      "n": { "test": 4, "reference": 4 },  // independent units per side
      "cells": { "test": 21248, "reference": 23428 },
      "units": { "test": […], "reference": […] },
      "digest": "8b586ea78a7adfe2",
      "genes": 19072, "n_padj_05": 133,
      "top": { "up": ["GPR15", …], "down": […] },
      "block": { "off": 0, "len": 468726, "out_len": 1573430 }
    }]
  }],
  "embedding": { "n": 20000, "n_total": 49493, "columns": [ … ], "method": "UMAP …", "block": { … } }
}
```

### Blocks

- **DE block**: a UTF-8 TSV with a header. Columns: `gene_id gene log2fc lfc_se stat pvalue padj cpm_test cpm_reference frac_test
  frac_reference`.
  - Tested blocks are sorted by adjusted p, then by |log2fc|.
  - Effect-only blocks leave `lfc_se`, `stat`, `pvalue` and `padj` empty and are sorted by |log2fc|.
  - The page offers this text as the download, unchanged.
- **Embedding block**: column-major binary, read by the plot renderer's `fromBinary` (`src/plot/table.ts`).
  - Columns: `umap_1` and `umap_2` (u16 scaled to 0–1), `lineage` and `sample` (u8 with levels).
  - At most 20,000 cells, sampled evenly. `n_total` says how many there are.

The page reads the index when the study opens, about 4–22 KB. It reads a block only when its section scrolls into view. A DE block is
0.1–0.5 MB compressed. The embedding is about 0.1 MB.

## Method

**Inputs**

- The study's approved samples: the ones the study page lists. They are processed, not low QC, and have counts in the file.
- The curated design. It comes from the design sidecar, which records donors, or else from the public view at `/api/gse/<GSE>/design`.
- The `.s1` sample objects.
- The cell labeller's lineage: level 2 of `cell_type_path`. The levels are compartment > lineage > cell type > subtype.
  - The labeller's per-study accuracy is about 0.84 at level 1, 0.75 at level 2 and 0.43 at level 3.
  - Level 2 is the finest level that holds up. The owner decides whether to go finer.

**Differential expression**

1. The sides of each contrast are its two levels. A reference of "the rest" means every other level. A pooled library listed on both
   sides is dropped.
2. Counts are summed per independent unit and lineage. The unit is the donor when the design records donors, else the sample.
   A unit needs at least 10 cells of the lineage. **Cells are never replicates.**
3. Genes are filtered as in `filterByExpr`: CPM ≥ 10 / median library size × 10⁶ in at least as many units as the smaller side has.
4. With ≥ 3 units on each side and no donor shared between samples, the job runs a DESeq2 Wald test (PyDESeq2).
   - The design is `~ side`, or `~ donor + side` when the contrast is paired.
   - p values are Benjamini–Hochberg adjusted.
5. Otherwise the block holds effect sizes only: log2((mean CPM test + 1) / (mean CPM reference + 1)). The index gives the reason, one
   of these:
   - "fewer than 3 samples on a side";
   - "some samples come from the same donor and the design at hand does not say which";
   - the number of units that had enough cells.
6. A lineage with no unit on one side is listed as `skipped`, with no block.

**Embedding**

1. Sample cells evenly, up to 20,000.
2. Normalize each cell to 10⁴ counts and take log1p.
3. Keep the 2,000 most variable genes and z-score them.
4. Take 30 principal components (SVD).
5. Run UMAP: 15 neighbors, min_dist 0.3, seed 0.

## When results are recomputed

`inputs.digest` covers the method version, the labeller versions, the design revision, the approved sample list and the hash of every
sample object. Each result's `digest` covers its own units and objects.

The job compares the new digest with the published index's (from `--previous` or the data host) and skips studies that match. Any of
these changes the digest, so the study is rebuilt on the next run:

- a corrected or re-processed sample (a new object, so a new hash);
- a sample removed as a duplicate (the approved list changes);
- a library type fixed (the sample is re-processed or leaves the approved list);
- a sex call fixed (a new labeller version);
- a design edit (a new revision).

The open fixes for duplicate samples, library types and sex calls need nothing else from this job.

## Running the job

Requires Python ≥ 3.10, `singlet>=1.4`, numpy, scipy, pandas, zstandard, `pydeseq2>=0.5` and umap-learn.

```bash
pip install "singlet>=1.4" numpy scipy pandas zstandard "pydeseq2>=0.5" umap-learn
```

The dry run reads the manifest, the study record and the design. It prints the plan and writes nothing:

```bash
python scripts/study-results/build_study_results.py GSE138867 GSE248205 --out results/ --dry-run
```

```
GSE138867: 8 approved samples, 325 MB of sample objects; design from public view (no donors)
  GSE138867.c1 [B] smoker vs nonsmoker: 4 vs 4 samples -> tested for each lineage with 10+ cells per sample
  writes s1/r/GSE138867.json and one s1/r/GSE138867/<32 hex>.bin (about 0.2-0.5 MB per tested lineage, 0.1 MB for the embedding)
```

On the cluster, use local copies so that only the study record is fetched:

- `--objects` points at the campaign's `.s1` tree.
- `--designs` points at the design sidecars, which record donors.
- `--manifests` points at local study manifests.

Requests to singlet.bio and data.singlet.bio are spaced 7.5 s apart, so at most 8 a minute, and are never retried in a loop.

```bash
#!/bin/bash
#SBATCH --job-name=study-results
#SBATCH --cpus-per-task=4
#SBATCH --mem=32G
#SBATCH --time=24:00:00
python scripts/study-results/build_study_results.py --studies studies.txt --out "$SCRATCH/study-results" \
  --objects "$S1_ROOT" --designs "$S1_ROOT/d" --manifests "$S1_ROOT/m" \
  --cl-labels src/generated/atlas-snapshot.json
```

Measured on one CPU: GSE138867 (8 samples, 49k cells) took about 3 min, and GSE248205 about 1.5 min. Most of the time goes to UMAP and
PyDESeq2. The full catalog would take roughly 100–150 CPU-hours.

### Upload

Two puts per study. Put the blob first, then the index, so the index never points at a missing blob:

```bash
npx wrangler r2 object put "singlet-beta-data/s1/r/GSE138867/254a67d0dbb23a134a029d6b7f718cf6.bin" --file results/s1/r/GSE138867/254a67d0dbb23a134a029d6b7f718cf6.bin --content-type application/octet-stream --remote
```

```bash
npx wrangler r2 object put "singlet-beta-data/s1/r/GSE138867.json" --file results/s1/r/GSE138867.json --content-type "application/json; charset=utf-8" --remote
```

`workers/data` must be deployed with the `s1/r` patterns first. Once a study's index is on the data host, the page reads it there and
the site's example copy is no longer used. Delete the copy in `public/study-results/` afterwards.

A replaced blob stays in R2 until it is deleted. Its name changes on every rebuild, so old blobs do no harm, but they cost storage.
Delete the previous blob after the new index is live.

## Cost at full catalog size

Assumptions:

- About 3,150 studies.
- 0.8–3.6 MB per study (the three examples). Studies with more lineages or contrasts are larger.
- R2 Standard prices: storage $0.015 per GB-month after 10 GB free; class A (writes) $4.50 per million after 1M free; class B (reads)
  $0.36 per million after 10M free; no egress charge.

| | Volume | Monthly cost |
|---|---|---|
| Storage | 3–11 GB | $0.00–0.02 |
| Writes (class A) | 2 per study per rebuild: about 6,300 for a full rebuild | $0 (inside the free 1M) |
| Reads (class B) | 1 index plus 1–3 blocks per study page view that opens the sections: about 4 per view. 1M views is 4M reads. | $0 up to about 2.5M views a month, then $0.36 per 1M reads |
| D1 rows written | 0 | $0 |
| Workers requests | One `workers/data` request per read above | inside the Workers Paid allowance |

The PubMed lookup for publications with empty fields (`/api/gse/<id>/publication`) writes nothing to D1. It is cached at the edge for 7
days.

## Spatial images

**Stored today.** The authors' Space Ranger files are copied from GEO into R2 under `s1/sp/<GSM>/<hex>.<ext>`: tissue positions, scale
factors, and the low- and high-resolution images. Each sample's `spatial` entry in the study manifest links them. Of 40 spatial studies:

- 24 have author files.
- Most of those have the low-resolution image (0.3–0.8 MB).
- 4 have only the high-resolution one (5–9 MB): GSE181300, GSE189042, GSE228056 and GSE252545.
- The rest have no image. GSE162950, GSE200984 and GSE205354 are among them.

**Where GEO holds them.** GEO keeps them as supplementary files, either per sample (`GSM…_tissue_hires_image.png.gz`) or in a study
archive (`GSE…_RAW.tar`, `spatial.tar.gz`). Full-resolution microscope images (TIFF, often hundreds of MB or more) are deposited for a few studies only. They were not surveyed
here.

**How the viewer uses them**

- It draws the low-resolution image when there is one.
- When only the high-resolution image exists and it is over 3 MB, the viewer loads it only on request.
- With no image, it draws spots on the slide grid at their array positions (100 µm spot pitch), so the scale bar still holds.

**Tiles.** A tile pyramid (256 px WebP tiles) is not needed for the images on GEO today. The high-resolution image is at most 2,000 px
on its long side. A pyramid would be about 1.3 times that image: roughly 10 MB per sample, or about 2 GB for 200 Visium samples. That
is $0.03 a month in storage and about one class B read per tile viewed.

## Known limits

- **Visium spots outside the tissue are counted.** The job sums every spot the pipeline called. The in-tissue flag in the sample
  objects (`spatial_positions.tsv`) cannot be used to filter yet:
  - In GSE248205, GSM7908360 has no called spot marked in tissue.
  - GSM7908361 and GSM7908363 mark every called spot as in tissue.
  - For GSM7908359, the object marks 2,018 called spots in tissue, while the authors' own `tissue_positions` mark 1,302.

  Filtering on the authors' flag, where it exists, is the better rule. It needs the job to read `s1/sp` and is left to the owner.
  The page says that spots outside the tissue are included.
- **Two counts of called cells.** A side's cells on the contrast card come from the catalog (`sample_qc.n_cells_called`, the
  site's rule). The results come from the sample object (`n_called` in the manifest). For Visium they can differ: GSM7908359 has 1,653
  in the catalog and 3,265 in its object. The page labels the result counts as spots on spatial studies.
- **Lineage on Visium is the spot's main label.** A spot holds several cells. Immunoglobulin genes leading "thyroid follicular cell"
  in GSE248205's Hashimoto's contrast come from plasma cells in the same spots.

## Known bug fixed here

Study manifests (`manifest_version` 1) list a sample's `members` as an array of names, without offsets. The old spatial loader tested
`"spatial_positions.tsv" in members`, which is always false for an array. As a result, the Spatial section never appeared on a live study
page. The loader now accepts the array and reads the member offsets from the object's own member table (`src/lib/s1-object.ts`).
