# Changelog

Changes to what singlet.bio publishes. Newest first.

## 2026-12-17 — New study pages

A study page now opens with what the study compared: one column per sample, the groups, what the record states for each, and
what else differs between the groups. Below it are the cell types in every sample and, for Visium studies, the spots on the
tissue, colored by cell type, quality or any gene. Ready requests for an assistant and the two lines that load the study sit
beside them. The full record stays at the end of the page.

## 2026-12-17 — Study pages readable without JavaScript

The HTML of each study page (/study/GSE…) now carries the study's own title, description, canonical address and
schema.org/Dataset record, and a short summary with the loaders and the MCP connector, so search engines, link previews and
assistants read it without running the app. A study that is withheld or unknown answers 404. The sitemap's last-modified dates
move only when a study's data changes.

## 2026-12-16 — One free monthly amount for everything

Downloads, searches from scripts, the MCP server and AI readings now share one free monthly amount, shown as a percent on the
account page and at `/api/usage`. It replaces the daily limits on cells and AI searches. Signing in (free) raises it about ten
times. A download of more than 100,000 cells and every MCP tool call need an account, including at `/mcp/public`.

## 2026-12-17 — The connector reads everything the study pages show

`get_study` pages through every sample (`sample_offset`, `gsm_ids`) and returns each sample's organism, assay, runs and
structured facts, the labels called from the cells, authors, completeness, the Croissant URL and, on request, related studies.
`search_datasets` returns the search page's filter counts with `facets: true`; `get_atlas_stats` adds the layer counts.
The server describes itself with a description, website and icons (MCP version 1.2.0).

## 2026-12-11 — A simpler home page, and Get started in one card

The home page's first screen fills the window and holds Get started: Claude, ChatGPT, Claude Code, Codex, Cursor, GitHub
Copilot, Gemini CLI, Python and R, each with its steps. A large search bar follows, then three reasons to use singlet (fast
search, one pipeline, labels from the reads) with their numbers and a page for each. The Start page is folded into Get started
(/start now opens it), the new page /fast-search explains search with live timings, and the header keeps only Search and Docs.

## 2026-12-11 — The home page leads with the connector

The home page opens with what singlet.bio is and a button to connect an AI assistant (Claude, Codex, Claude Code, ChatGPT,
Cursor) in three steps: add the connector, sign in with Google or GitHub, ask. The Python and R packages and the search follow.
The suggested citation is now "DeBruine Lab, Grand Valley State University. singlet.bio: public single-cell RNA-seq studies,
reprocessed from raw reads. https://singlet.bio". The data, the license (CC0) and every API are unchanged.

## 2026-10-24 — Genetic sex is counted for human studies only

Every mouse sample's `sex_call.json` reads "unknown": the pipeline matches the chrY and XIST gene names in upper case, so mouse
symbols (Xist, Uty, Ddx3y, …) never match. The file is present, but it holds no call. The layer statistics (`/api/stats/layers`),
the study summaries, the search index export and the docs now count and list genetic sex for human studies only, as they already did for ancestry. Mouse
calls return when the pipeline matches mouse gene names and the files are rebuilt.

## 2026-10-22 — Studies are starting to move to one object per sample

A study can now be stored as one object per sample plus a manifest, instead of one `.singlet` file per study. The first study in this
layout is GSE145370 (14 samples); its page, the API and the MCP server say so. The data and the license are unchanged (CC0). The Python and R
packages read this layout from the release that includes the per-sample reader; older versions keep working for every study that still has
its single file.

What you can see:
- `GET /api/gse/<GSE>` has a `series.v2` block with the manifest URL (`https://data.singlet.bio/v2/m/<GSE>.json`), its revision, and
  whether the old single file still exists. `GET /api/bundle/<GSE>/index` and `/entry` list the sample objects and say where a member's
  bytes are, so one sample or one file of a sample can be read with an HTTP range.
- The MCP server gains `find_cells`, `slice_cells` and `resolve_features` once a study is stored this way, and `get_study`, `get_sample_qc`,
  `list_bundle_files`, `get_modalities` and `get_partial_download` return a `rev` that can be sent back as `known_rev`.
- Partial-download recipes (`/api/bundle/<GSE>/entry` for large members, `get_partial_download`) now carry the file's ETag, and the curl and
  Python lines send it as `If-Match`: if the file is replaced after the recipe was made, the read fails with 412 instead of returning other
  bytes. This also fixes recipes that pointed into the wrong bytes for studies whose file had been re-packed in place.

What does not change yet: a study's single `.singlet` file stays at its URL until the per-sample copy has been verified byte for byte and
a grace period has passed. After that the old URL stops working. The study page, `GET /api/gse/<GSE>`, `search_datasets`, `export_manifest`
and the Browse download links then point at the manifest instead (`legacy_available: false` in the v2 block); a link to
`data/<GSE>/<GSE>.singlet` that you saved will return 404 for such a study, and the manifest lists the files that replace it. Files
downloaded before are not affected.

## 2026-10-20 — Donor-level genotype layers are not part of the public downloads

Layers that carry per-donor germline information were taken out of the public product. This covers the donor SNP
read-depth matrices, per-donor genotype and coverage files, allele-specific expression counts, and per-donor
mitochondrial consensus sequences and variant files. They are no longer listed or served by the site, the API or
the MCP server, and they are no longer counted in the layer statistics or offered as a search filter.

The pipeline still computes these layers. The complete original of each study file is held in private storage
for internal tools and for controlled-access accounts, which are not yet open.

Still public: inferred sex, inferred ancestry as a coarse group with its confidence, donor labels from
demultiplexing, doublet scores, and mitochondrial heteroplasmy.

Status of the stored files: the site, API and MCP changes are in this release. The study files on
data.singlet.bio are re-packed without these members after the private copies have been verified; this entry is
updated with the completion date when that is done. Files downloaded before that date are not recalled.
