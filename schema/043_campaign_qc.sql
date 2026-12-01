-- The campaign's own QC verdict per sample, read from each sample's summary.json (qc_tier, qc_reasons, qc_rules_version) when the
-- catalog indexes it. functions/_shared/qc-rules.ts effectiveTier prefers it over the two-number rule; sample_qc.qc_tier stays the
-- served tier every query filters on. Samples shipped before the campaign wrote these keep NULL here.
ALTER TABLE sample_qc ADD COLUMN qc_tier_campaign INTEGER;
ALTER TABLE sample_qc ADD COLUMN qc_reasons TEXT;
ALTER TABLE sample_qc ADD COLUMN qc_rules_version TEXT;
