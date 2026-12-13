-- Authors and PubMed id of each study, for the search page's study table (functions/_shared/cells/atlas-cube.ts).
-- Filled by functions/_shared/cells/authors.ts from PubMed (esummary, the paper's authors) or, for a study with no paper,
-- from GEO's series record (its contributors). A table of its own so the gse full-text triggers are not touched.
CREATE TABLE IF NOT EXISTS gse_authors (
  gse_id     TEXT PRIMARY KEY,
  authors    TEXT,
  n_authors  INTEGER,
  pmid       TEXT,
  source     TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
