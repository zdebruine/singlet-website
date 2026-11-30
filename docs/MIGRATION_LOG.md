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
