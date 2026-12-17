-- One physical library is counted once (schema for the library identity check, singlet-agents hpc/clipper/campaign/library_identity.py).
-- A row with duplicate_of names a served sample whose library another served sample already holds: lanes or runs of one library filed as
-- separate GEO samples, or one library deposited in two series. Both studies list it and link to each other; counts, search and contrasts
-- use the sample in duplicate_of (functions/_shared/withdrawals.ts sampleCountedSql). Additive, a few hundred rows.
CREATE TABLE IF NOT EXISTS sample_identity (
  gsm_id        TEXT PRIMARY KEY,
  duplicate_of  TEXT,              -- the sample that is counted for this library; NULL for a row that only records a refiled series
  class         TEXT NOT NULL,     -- runs_of_one_library | pool_per_donor | same_library_two_studies | wrong_series
  action        TEXT NOT NULL,     -- reprocess_together | keep_primary | one_sample_pooled_donors | refile_series
  served_gse    TEXT,
  geo_gse       TEXT,              -- the series GEO lists the sample under, when it differs from served_gse
  pooled_donors TEXT,              -- JSON list of donor names a pooled capture was filed under
  evidence      TEXT,              -- JSON: shared barcodes and UMI agreement with each partner
  policy        TEXT NOT NULL,     -- e.g. identity-2026-12-17
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_sample_identity_dup ON sample_identity (duplicate_of);
-- year 0 came from CAST('' AS INTEGER): clear it so the ingest fills it from GEO
UPDATE gse_meta SET year = NULL WHERE year = 0;
