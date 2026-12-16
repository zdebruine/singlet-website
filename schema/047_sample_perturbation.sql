-- One row per agent a sample was exposed to (docs/ONTOLOGY_PROPOSAL.md in singlet-agents, "Perturbation").
-- Filled by scripts/ontology-fields/build.py from the curated study designs (design_level) and the sample's own GEO
-- treatment, genotype, agent and infection fields. Additive: nothing else is rewritten. The old three-value
-- sample_property 'perturbation' stays and the snapshot computes it from these rows where a sample has them.
CREATE TABLE IF NOT EXISTS sample_perturbation (
  gsm_id             TEXT NOT NULL,
  gse_id             TEXT NOT NULL,
  idx                INTEGER NOT NULL,          -- agent order within the sample
  perturbation_type  TEXT NOT NULL,             -- closed list: functions/_shared/perturbation.ts PERTURBATION_TYPES
  type_term_id       TEXT,                      -- EFO / OBI anchor of the type, checked on OLS
  agent              TEXT NOT NULL,             -- display name ("dexamethasone", "TP53", "SARS-CoV-2")
  agent_id           TEXT,                      -- ChEBI, PR, NCBITaxon or Ensembl gene id when resolved; else NULL
  target_gene_id     TEXT,                      -- Ensembl gene id for genetic agents
  target_gene_symbol TEXT,
  dose_value         REAL,
  dose_unit          TEXT,                      -- UO label
  dose_unit_id       TEXT,                      -- UO id
  duration_value     REAL,
  duration_unit      TEXT,
  duration_unit_id   TEXT,
  role               TEXT NOT NULL,             -- perturbed | vehicle control | untreated control | non-targeting guide control | wild-type control | mock control
  display            TEXT NOT NULL,             -- one line: "dexamethasone 100 nM, 24 h"
  source             TEXT NOT NULL CHECK (source IN ('geo', 'pipeline', 'model')),
  confidence         REAL NOT NULL,
  evidence           TEXT,
  version            TEXT NOT NULL,
  PRIMARY KEY (gsm_id, idx)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS sample_perturbation_agent ON sample_perturbation (agent_id);
