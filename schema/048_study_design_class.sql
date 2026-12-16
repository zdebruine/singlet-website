-- Study-level determination of whether a study is an intervention experiment (S1, perturbation_status).
-- A sample's perturbation status is `none` only where its study is positively determined to be observational (no intervention to
-- be a control for). Absent sample_perturbation rows prove nothing: they mean either an observational study or an annotator that
-- found nothing, so a study with no row here leaves its rowless samples `unknown`. functions/_shared/cells/sample-facts.ts reads
-- design_class = 'observational' (the table is optional: without it no sample is `none`).
-- Written once by the annotation job from study text and curated designs, about 3,144 rows (one per study, no secondary index:
-- 3,144 rows written). Never inferred from absent perturbation rows. 'perturbation' and 'mixed' are kept so the determination
-- is auditable and reusable; only 'observational' changes a served value.
CREATE TABLE IF NOT EXISTS study_design_class (
  gse_id       TEXT PRIMARY KEY,
  design_class TEXT NOT NULL CHECK (design_class IN ('observational', 'perturbation', 'mixed')),
  source       TEXT NOT NULL CHECK (source IN ('geo', 'pipeline', 'model', 'curated')),
  confidence   REAL NOT NULL,
  evidence     TEXT,                          -- the sentence or design the call rests on
  version      TEXT NOT NULL
) WITHOUT ROWID;
