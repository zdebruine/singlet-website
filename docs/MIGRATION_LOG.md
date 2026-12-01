# singlet.bio migration log (D-180)

Running log of the cutover that retires Research Alpha and serves the Beta stack as plain singlet.bio.
Plan: `singlet-agents/docs/SINGLET_BIO_MIGRATION_PLAN.md`. Decision: D-180 (owner, 2026-11-30). Times are UTC.

## Step 1. Archive Alpha's catalog (2026-11-30)

D1 export cannot include FTS5 virtual tables, so the full export lists the 73 ordinary tables of `singlet-catalog`
explicitly and leaves out `fts_gse`, `fts_gsm` and their shadow tables (both are rebuilt from `gse`/`gsm`).

| R2 object (bucket `singlet-beta-private`) | contents | bytes (gz) | MD5 (= R2 etag) |
|---|---|---|---|
| `archive/alpha/singlet-catalog-full-2026-11-30.sql.gz` | all 73 non-FTS tables, schema + data (932,161,895 bytes of SQL) | 98,466,863 | `17173f2446c7d65bbb05db48e9829e06` |
| `archive/alpha/alpha-archive-metadata-2026-11-30.sql.gz` | the alpha archive for later porting: 12 tables, 805,027 rows | 10,998,525 | `70923f4efb6db0d4fe479fec64ae90cb` |

Rows in the metadata archive: `sample_attr` 447,311; `sample_property` 92,816; `sample_term` 81,909; `sample_qc` 72,289;
`study_label` 61,764; `alpha_exclusions` 25,523; `gse_meta` 11,375; `geo_enrich` 7,821; `gse_publication` 1,432;
`alpha_withheld` 1,416; `publications` 1,324; `explanations` 47.

The full dump was streamed through gzip into the scratch directory, uploaded, checked against the R2 etag and deleted.
D1 `singlet-catalog` stays in place until the cutover is done. Restore: `zcat … | sqlite3 alpha.db`.

## Step 2. Non-count assets in R2 `singlet-data`

Top-level prefixes: `meta/`, `reference/`, `s1/` (`a/`, `cidx/`, `ledger/`, `m/`, `ref/`, `s/`), `search-index/`, `v2/` (`ledger/`, `ref/`).

| prefix | what it is | decision |
|---|---|---|
| `s1/ref/*.pack` (161) | side-information packs (splice junction and exon vocabularies) | already in `singlet-beta-data`, same keys and sizes; two packs re-hashed and match their keys |
| `s1/ref/index.json` | list of packs | Beta's listed 6 packs; replaced with Alpha's full list of 161 (every pack it names is in `singlet-beta-data`) |
| `reference/v1/` (manifest + 2 tars, 49.3 GB) | inputs of the portable GPU timing bundle (STAR GRCh38-2024-A index, non-host RefSeq) | **kept in `singlet-data` for now**, see open item below |
| `search-index/v1/` | Alpha's cohort bit index, built from Alpha's catalog | not carried over (Beta builds its own); copy archived |
| `s1/cidx/` | Alpha's cross-study cell index | not carried over (Beta has its own); pointer + directory archived |
| `meta/cell_counter.json`, `v2/ref/index.json`, `v2/ledger/GSE145370.jsonl` | Alpha counters and a legacy v2 index | archived |
| `s1/s/`, `s1/a/`, `s1/m/`, `s1/ledger/` | per-sample count objects, label sidecars, study manifests, processing ledgers of Alpha's pipeline | deleted (step 3) |

Archived small objects: `singlet-beta-private/archive/alpha/r2/<original key>` (cell counter, v2 ref index and ledger,
search-index dictionary and current binary, cell-index pointer and directory, reference manifest).

Open item: the 49 GB reference tars cannot be copied with the access this session has (the REST object API takes one
request body, there is no multipart, and the laptop link is under 1 MB/s). Options: give the Clipper R2 key write access
to `singlet-beta-data` and copy there with `rclone copy`, or keep `singlet-data` holding only `reference/` behind its own
hostname. `singlet-data` cannot be deleted until this is settled.

## Step 3. Delete Alpha's public count data

Deletion runs as an R2 lifecycle rule on `singlet-data` (server-side, no per-object requests, free): rules
`d180-delete-{s1,v2,meta,search-index}` expire every object under those prefixes older than one day. Set 2026-11-30
23:10. `reference/` is excluded until the open item above is settled. Untouched: `singlet-restricted`, every
`singlet-beta-*` bucket, `singlet-user-data`, `singlet-blog`, `s1bench`.

## Step 4. Platform state carried into `singlet-beta-catalog` (2026-12-01 00:01)

`INSERT OR IGNORE` from rows read out of `singlet-catalog` (no id collisions: Beta had only its product-test user and key).
Estimate (`npm run d1:estimate`): 44.8k rows, $0.04. Written: 20,207 rows in one `wrangler d1 execute` (one transaction).

| table | rows copied | | table | rows copied |
|---|---|---|---|---|
| users | 8 | | oauth_tokens | 293 |
| api_keys | 6 | | beta_signups | 7 |
| oauth_clients | 5 | | mcp_usage | 227 |
| oauth_grants | 2 | | cloud_admin / cloud_tool | 1 / 2 |
| oauth_identities | 9 | | sessions (unexpired) | 10 |
| oauth_requests | 4 | | account_preferences | 0 (empty in Alpha) |

GEO and literature tables: `geo_enrich` 7,821, `publications` 1,324 (PubMed ids only: Alpha never filled titles), `explanations` 47.
`gse_publication` references `gse`, so only the 5 links whose study is already in the catalog were inserted; the catalog sync now
writes the links from GEO's own record as each study publishes (step 5d), and the remaining 1,427 stay in the archive.
Spot checks before porting: 20 random `geo_enrich` rows against NCBI esummary (release date, PubMed ids, sample count) and 20 random
`gse_publication` links against GEO's PubMed ids: 20/20 each. Alpha's sample-level metadata was not ported.

## Step 5. Gaps on the new stack

| gap | state | how |
|---|---|---|
| (a) cell index | built daily | Clipper job `cidx-daily` (singlet-agents PR #383): one incremental `annotate_cidx` pass (build, upload through the ingest route, label facts for new samples, capped at 400k D1 rows a pass) and then `load_contrasts`; it queues its next run for 06:00 every day. Chosen over an ingest-path update because the build reads every object (15-60 min of CPU) and the index is versioned as a whole. First catch-up pass (job 832379) started 2026-11-30 20:28 EST over 1,539 studies with a 600k-row cap (about $0.60). |
| (b) reference packs | done | all 161 packs were already in `singlet-beta-data`; `s1/ref/index.json` now lists all 161 (it listed 6). `annotate_cidx` no longer shrinks it. |
| (c) search tables | done | `fts_gse` = `gse` and `fts_gsm` = `gsm` row for row (1,538 / 12,178), kept by the insert/update triggers as the catalog sync writes rows. |
| (d) GEO lookup | done | `beta-catalog.ts` reads NCBI esummary for the series and GEO's SOFT sample records for title, source and characteristics; Alpha's `/api/gse` is gone. 114 studies already synced this way. Also writes `gse_publication`. |
| (e) one channel | done | ingest and designs answer on `CHANNEL=production` and still on `beta`; singlet.bio gets `CHANNEL=production`. beta.singlet.bio keeps forwarding `/api/ingest/*` and every non-GET to the old Pages project (same database and bucket), so the shippers need no change. W3 informed. |
| (f) contrasts | done | display code (PRs 118-120) is in the release. Designs for 1,537 studies loaded (231 today, about 31k rows; plus 3,023 sample-status rows). The 8,300 staged designs stay on Clipper (`work/beta-annot/ctr-stage`) and the daily job attaches each one when its study publishes. |

Found and fixed on the way:
- **Samples missing from the site.** 2,241 published samples in 594 studies had no `sample_qc` row, so the site did not show them.
  Two causes: Beta's D1 lacked `s1_flags.legacy_bundles = 'retired'`, so the crank looked for Alpha-era bundle files and parked the
  studies on HEAD 410/404 (470 park rows); and `index-next` never re-read a study after its first pass. Fix: flag set (1 row), parks
  cleared (470 rows), and `PENDING_S1_SQL` now re-reads a study once per rev when its current rev has samples without QC rows.
  Deployed to the Beta project 2026-12-01 01:00; backfill is running through the 10-minute cron (1,506 left at 02:10).
- `/api/beta/progress` read Alpha's live `/api/stats` for the coverage target; it now carries Alpha's final numbers as a constant
  (6,978 studies, 46,649 samples, 221,161,455 cells).

D1 writes so far today (estimates logged before each): platform copy 20,207; flag + parks about 1k; contrasts about 37k; cell-index
label facts pending (capped at 600k).

## Step 6. Lessons audit

Evidence from code on origin/main (engine `Singlet-Bio/singlet-bio`, campaign `singlet-agents`, site this repo) and a query over all
6,739 samples in the 1,539 published manifests (provenance block of each sample). None of the 25,523 GSMs Alpha excluded and none of
its 1,416 withheld studies is published yet, so the comparison is by mechanism.

| Alpha lesson | enforced by | gate? | published samples |
|---|---|---|---|
| D5 shallow input (first SRR, first 30M reads) | engine reads every run (`--max-reads 0`, `fq/concat.h`); shipper `ship.py readloss()` refuses when pairs processed < 0.98 × listed pairs over all RNA runs | hard, at ship | **flag:** `reads_available` is null in every manifest, so the files cannot show it; asked W3 to record listed pairs in provenance |
| D1 wrong strand / `strand`, `misoriented` | engine strand probe (`pileup_engine.h apply_strand_probe`, rerun on wrong strand); manifest records class and fraction | engine reruns; no publish check | 6,739 / 6,739 class `ok`, none auto-flipped |
| D2 non-RNA libraries / `non_rna` | corpus `lib_type()` drops V(D)J/feature/ATAC-only samples; `protocol_preflight.py` skips atac and feature-barcode reads (score ≥ 0.8); manifest records the verdict | hard, before download | 6,739 / 6,739 `gene_expression` |
| D3 empty matrices / `empty` | **was not enforced.** Added: `s1-publish` refuses a sample with no called cells or median 0 UMIs (`functions/_shared/s1-gates.ts`, 422) | hard, at publish (from the switch) | 0 with no cells, 0 with median UMI 0 |
| `zero_called`, `no_cells_table` | `beta_runtime.py auto_check()` sends a sample to review when the summary lacks a cell count or it is outside [1, max]; missing outputs refused in `ship.py` | hard, at ship | 0 with zero called cells |
| D4 molecule double count | engine counts each (barcode, gene, UMI) once (`pileup_engine.h:320`), thread-independent | engine | all published on 1.4.x |
| D7 false 5' clip | `fq/prefix_probe.h`: clip only with ≥ 80% agreement in both halves and a prefix over 10 bp | engine | n/a |
| D8 Visium as droplets | engine writes `spatial_positions.tsv` with a spot caller; shipper holds Visium until 1.4.10 (`visium_hold()`) | hold, at ship | n/a |
| D6 conservative cell calls | engine `called_v2` (EmptyDrops on the knee), per-barcode flag, barcodes ≥ 100 UMIs kept (D-161) | label | median of median genes 2,187 |
| `qc_removed` / QC tiers | `beta_runtime.py`: tier 2 refused; tier 1 published with a flag (`qc_rules.py` = site `qc-rules.ts`) | hard for tier 2, at ship | 5,250 QC rows, all tier 0 |
| `reference_mismatch` | `species.filter_human()` at admission and `species_listed()` at ship | hard | n/a (human campaign) |
| D9/D10 single broken studies | not published (GSE207310, GSE145370 absent) | n/a | n/a |

Open: (1) reads_available in provenance (W3); (2) the empty-matrix gate goes live with the switch; strand, Visium and cell calls are
engine behaviour with manifest evidence, not publish checks.

## Step 7. Domain switch (2026-12-01 02:00-02:50)

| what | how | check |
|---|---|---|
| data.singlet.bio | six zone routes removed (`v2/*`, `s1/*`, four data-guard routes) and the R2 custom domain taken off `singlet-data`; `workers/data` now owns the hostname as a Workers custom domain over `singlet-beta-data` and `singlet-beta-catalog` | ref index, cell index, manifest 200; 206 range read on a sample object |
| singlet.bio, www | PR #129 merged: the `singlet` Pages project binds `singlet-beta-catalog`, `singlet-beta-data` and the campaign feed, with `CHANNEL=production`; www already 301s to the apex | `/api/stats` 1,538 series, 1,533 downloadable studies |
| beta.singlet.bio | `beta-singlet-proxy`: GET/HEAD outside `/api/ingest/` 301 to singlet.bio; ingest and every other method still forwarded to the old Pages project (same database and bucket), so the shippers need no change | `/search` 301; `POST /api/ingest/hpc` reaches Pages (401 without a token) |
| beta-data.singlet.bio | `singlet-data-beta` now runs the same redirector: 301 (GET/HEAD) or 308 to data.singlet.bio | 301 to the same key |
| cohort index | Alpha served `search-index/v1/` straight from its bucket. The nightly build (`search-index.yml`) was run by hand into the new bucket, and `workers/data` now serves the dictionary and versioned binaries | `/api/cohort/resolve` and `/api/cohort/manifest` 200 |
| retired | `singlet-data-guard` script deleted (no routes left); `alpha-singlet-proxy` was already gone and alpha.singlet.bio does not resolve | |

Smoke on singlet.bio (`scripts/smoke.sh`): 58 passed, 0 failed. By hand with an existing API key: account page and usage 200, MCP lists 25 tools,
`search_datasets` and `search_cells` answer, `export_cells` returns a working link (a 1 MB zip in the 10x layout), study page 200, OAuth
metadata (in the smoke script). Words Alpha and Beta: none on the home page.

`singlet-data` holds only `reference/v1/` now (the lifecycle rules emptied every other prefix; Alpha's last search index expires within a
day). It stays until the reference tars are settled (step 2 open item); nothing serves them meanwhile.

D1 rows written in steps 4-7: platform copy 20,207; flag and parks about 1k; contrasts about 37k; cell-index label facts capped at 600k
(first daily pass). Well under $1 in total.

Open:
1. Settled, see below: the reference tars stay in `singlet-data`.
2. `reads_available` missing from manifest provenance (W3).
3. The shippers and the catalog cron still call beta.singlet.bio, which forwards ingest unchanged (W3 asked to keep it until the old
   project is retired). Moving them needs the owner or the orchestrator to compare the ingest token's digest with the `singlet` project's
   `INGEST_TOKEN_SHA256`.
4. Sample QC backfill: 1,295 samples left at 02:30, read by the 10-minute cron; the per-study rollup follows each study once it is fully read.
5. `sample_status.object_url` still names beta-data.singlet.bio (about 7.5k rows); the 301 covers it.

## Close (2026-12-01)

Known leftover: R2 `singlet-data` stays, holding only `reference/v1/` (manifest and the two tars of the aligner preprint's portable
timing bundle, 49.3 GB, about $0.75 a month). Nothing serves it; its fate is decided with that paper (orchestrator). The four lifecycle
rules are scoped to `s1/`, `v2/`, `meta/` and `search-index/` and cannot touch `reference/`.

Incident: from about 01:22 to 02:00 data.singlet.bio still pointed at `singlet-data` after the lifecycle rules had emptied `s1/`, so
`s1/ref/index.json` and the manifests answered 404 and campaign shipping failed at publish (the packer reads the ref index there). W3
pointed the packer at beta-data.singlet.bio meanwhile. Lesson: switch a hostname to the new bucket before deleting what the old one
serves. `v2/ref/index.json` (the packer's fallback) is not in the new bucket and answers 404; the primary `s1/` path is enough.

New in the campaign (W3): every new sample carries `qc_tier`, `qc_reasons` and `qc_rules_version` in its summary and handoff. The publish
path and catalog do not read them yet; the site still derives the tier from median genes and mapping rate. Follow-up.
