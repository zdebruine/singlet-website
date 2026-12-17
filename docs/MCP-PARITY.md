# What the site does and the connector tool that does the same

The table in `functions/_shared/mcp-parity.ts` is the source; this is its readable copy. `src/test/mcp-parity.test.ts` lists every
page route in `src/App.tsx` and every route file under `functions/api`, and fails when one is in neither the table nor the list of
exemptions below, when a tool the table names is not on the server, or when a capability here is missing from this file.

Tools are on `https://singlet.bio/mcp`, and every call needs a free account.

## Capabilities

| Capability | What a visitor reads or does | Site | Tools | How |
|---|---|---|---|---|
| atlas-totals | Headline totals and the layers beyond gene counts | `/`, `/api/stats`, `/api/stats/layers` | get_atlas_stats | `layers` in the result |
| study-search | Find studies or samples from a question or filters, with why each matched | `/search`, `/api/search`, `/api/nl-search`, `/api/gse`, `/api/gsm`, `/api/explain` | search_datasets | `level`; `why` per result |
| facet-counts | Studies per organism, tissue, disease, assay, cell type, label and sample type for the current filters | `/api/facets` | search_datasets | `facets: true` |
| cell-search | Count and locate cells by any metadata, broken down by every field; page through them | `/search` (cells), `/api/cells`, `/api/cells/atlas` | search_cells, get_cells_page, list_cell_fields | |
| cell-fields | The cell metadata vocabulary | `/api/cells/fields` | list_cell_fields | |
| cell-export | Matching cells as 10x-style files or per-cell-type summaries | `/api/cells/export` | export_cells | |
| cell-slice | Byte ranges of selected cells inside a sample's file | `/api/cells/slice` | slice_cells, find_cells | |
| contrast | A comparison between two groups of cells | `/api/cells/contrast` | build_contrast | |
| study-page | One study: title, abstract, authors, publications, groups, conditions, completeness, labels called from the cells, file and loaders | `/study/:gse`, `/api/gse/:id` | get_study | `authors`, `labels`, `completeness`, `croissant_url` |
| study-samples | Every sample of a study with its GEO characteristics, structured facts and cells | `/study/:gse`, `/sample/:gsm`, `/api/gsm/:id` | get_study, get_sample_status | `sample_offset` pages past 60; `gsm_ids` picks samples |
| related | Related studies (same paper, or same organism, tissue and disease) | `/api/gse/:id/related` | get_study, find_matched_controls | `include_related: true` |
| design | A study's curated design and its contrasts | `/api/gse/:id/design` | get_design, get_contrast | |
| explore | The study explorer: expression by group and cell type, cell shares, slides and quality, drawn in the browser | `/explore` | get_contrast, build_contrast, export_cells, search_cells, get_sample_qc | The assistant gets the same comparison and the counts; figures are drawn on the page only |
| recurring-contrasts | Contrasts that recur across studies | `/contrasts` | find_contrasts | |
| sample-qc | Per-sample QC and the gates each sample crossed | `/api/bundle/:gse/samples` | get_sample_qc, assess_study | |
| download | The download link, what is in the files, one file of one sample by byte range, the layers present | `/api/bundle/:gse/*`, `/api/manifest` | get_download_url, list_bundle_files, get_partial_download, get_modalities, resolve_features | |
| cohort-manifest | A download manifest for many studies | `/api/cohort/manifest`, `/api/cohort/resolve`, `/api/croissant/studies.csv` | export_manifest | TSV, JSON, curl, wget, Python, R |
| croissant | Croissant metadata for the atlas, a study, a sample, a feature pack | `/croissant.json`, `/api/croissant/*` | get_study, get_atlas_stats, resolve_features | `croissant_url` |
| compare | Compare studies and find matched controls | `/search` | compare_studies, find_matched_controls | |
| cohort | Open a saved cohort, and save one | `/c/:id` | get_cohort, save_cohort | |

## Not offered through the connector

| Site | Reason |
|---|---|
| Docs, known issues, benchmarks, specs, licence, terms, privacy, brand pages | Reading matter, not data. The server's instructions and tool descriptions carry what an assistant needs. |
| Account, sign-in, API keys, connected apps, study folders (`/api/library`) | Managed by the person on the site. Usage is in each result's `_meta.quota`; sets of studies are saved as cohorts. |
| Analysis workspace (`/analyze`, `/api/workspace`) | Runs jobs on the person's own compute; the connector serves data and metadata. |
| Private projects and uploads (`/api/product`, `/api/projects`) | Off the site since 2026-12-14. |
| Owner and operations pages (admin, HPC dashboard, campaign) | Not public. |
| Feedback form, analytics beacon, catalog maintenance and ingest | Not data. |

## Closed in this change

- `get_study` listed the first 60 samples with no way to reach the rest. It now takes `sample_offset` (60 a page, with
  `next_sample_offset`) and `gsm_ids` (one sample's metadata, as `/api/gsm/:id` gives it).
- Each sample in `get_study` now carries its organism, assay, run accessions and the structured facts the study page shows
  (tissue type, cell line, disease, tumour sample type, donor status).
- `get_study` now returns the labels called from the cells (cell type, chromosomal sex, genetic ancestry, with sample counts),
  the authors, the completeness ledger, the annotation state, the study's Croissant URL, and with `include_related` the
  related studies of the study page.
- `search_datasets` takes `facets: true` and returns the filter counts the search page shows for the same filters.
- `get_atlas_stats` returns the layer counts of `/api/stats/layers` and the atlas Croissant URL.
