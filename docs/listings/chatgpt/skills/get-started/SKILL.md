---
name: get-started
description: Find and load public single-cell RNA-seq studies from singlet.bio.
---

# Using singlet.bio

singlet.bio holds public single-cell RNA-seq studies from GEO, reprocessed from raw reads with one pipeline. Data is CC0.

1. Find studies with `search_datasets` (a question, plus filters you are sure of: organism, tissue, disease, assay, cell_type_label).
   Find cells with `search_cells`.
2. Read one study with `get_study` (samples, conditions, completeness, labels) and its QC with `get_sample_qc`.
3. Give the user the loader from the result: `singlet.load("GSE…")` in Python (`pip install singlet`) or `singlet::load("GSE…")` in R,
   or the link from `get_download_url`. For many studies, `export_manifest`; for cells as files, `export_cells`.

Quote the numbers the tools return; they are computed from the catalog. Downloads need no account.
