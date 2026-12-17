-- Another atlas that holds the same study: one row per study and atlas, with that atlas's id for it. CELLxGENE collections are matched by the
-- DOI of the study's paper (functions/_shared/cells/publications.ts). About 65 rows. Additive.
CREATE TABLE IF NOT EXISTS study_also_in (
  gse_id      TEXT NOT NULL,
  atlas       TEXT NOT NULL,              -- 'CELLxGENE'
  atlas_id    TEXT NOT NULL,              -- collection id at cellxgene.cziscience.com
  PRIMARY KEY (gse_id, atlas)
) WITHOUT ROWID;
