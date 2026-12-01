// @vitest-environment node
import { describe, expect, it } from "vitest";
import { shapeSummary, upsertSampleQcStatement } from "../../functions/_shared/bundle-core";
import { ensureSampleQcTable } from "../../functions/_shared/bundle-reader";
import { applyUsableS1 } from "../../functions/_shared/catalog-refresh";
import { campaignTier, effectiveReasons, effectiveTier, tierStatus } from "../../functions/_shared/qc-rules";
import { createTestD1 } from "./helpers/d1-sqlite";

const SUMMARY = { median_genes_per_cell: 900, mapping_rate: 0.8, n_cells_called: 1200 };

describe("campaign QC verdict", () => {
  it("reads qc_tier, qc_reasons and qc_rules_version from summary.json", () => {
    const s = shapeSummary("GSE1", "GSM1", { ...SUMMARY, qc_tier: 1, qc_reasons: ["12 cells called (below 20)"], qc_rules_version: "2026-10-19" });
    expect(s.qc_tier_campaign).toBe(1);
    expect(JSON.parse(s.qc_reasons!)).toEqual(["12 cells called (below 20)"]);
    expect(s.qc_rules_version).toBe("2026-10-19");
  });

  it("leaves samples without the fields (or with a malformed tier) on the computed rule", () => {
    for (const extra of [{}, { qc_tier: 3 }, { qc_tier: "low" }, { qc_tier: null }]) {
      const s = shapeSummary("GSE1", "GSM1", { ...SUMMARY, ...extra, qc_reasons: ["x"] });
      expect(s.qc_tier_campaign).toBeNull();
      expect(s.qc_reasons).toBeNull();
      expect(effectiveTier(s)).toBe(0);
    }
  });

  it("prefers the stored campaign tier and its reasons", () => {
    expect(effectiveTier({ median_genes: 900, mapping_rate: 0.8, qc_tier_campaign: 1 })).toBe(1);
    expect(effectiveTier({ median_genes: 12, mapping_rate: 0.8, qc_tier_campaign: 0 })).toBe(0);
    expect(effectiveTier({ median_genes: 12, mapping_rate: 0.8, qc_tier_campaign: null })).toBe(1);
    expect(effectiveReasons({ median_genes: 900, mapping_rate: 0.8, qc_tier_campaign: 1, qc_reasons: '["few cells"]' })).toEqual(["few cells"]);
    expect(effectiveReasons({ median_genes: 12, mapping_rate: 0.8 })).toEqual(["median 12 genes per cell (below 30)"]);
    expect(tierStatus(effectiveTier({ qc_tier_campaign: 2 }))).toBe("removed");
    expect(campaignTier("1")).toBe(1);
  });

  it("stores the verdict and serves sample_qc.qc_tier from it", async () => {
    const db = createTestD1(`
      CREATE TABLE gse_meta (gse_id TEXT PRIMARY KEY, n_usable_samples INTEGER);
      CREATE TABLE s1_sample (gse_id TEXT, gsm_id TEXT, rev TEXT, members_json TEXT);
      INSERT INTO gse_meta VALUES ('GSE1', 2);
      INSERT INTO s1_sample VALUES ('GSE1', 'GSM1', 'r1', '{"exon_counts.1pz":{"len":5000}}'), ('GSE1', 'GSM2', 'r1', '{"exon_counts.1pz":{"len":5000}}');
    `);
    await ensureSampleQcTable(db);
    for (const c of ["matrix_bytes INTEGER", "usable INTEGER", "qc_tier INTEGER"]) await db.prepare(`ALTER TABLE sample_qc ADD COLUMN ${c}`).run();
    const rows = [
      shapeSummary("GSE1", "GSM1", { ...SUMMARY, qc_tier: 1, qc_reasons: ["12 cells called (below 20)"], qc_rules_version: "2026-10-19" }),
      shapeSummary("GSE1", "GSM2", SUMMARY),
    ];
    await db.batch(rows.map((r) => upsertSampleQcStatement(db, r as unknown as Record<string, unknown>, "t")));
    expect(await applyUsableS1(db, "GSE1", "r1")).toBe(2);
    const got = await db.prepare("SELECT gsm_id, usable, qc_tier, qc_tier_campaign, qc_rules_version FROM sample_qc ORDER BY gsm_id").all();
    expect(got.results).toEqual([
      { gsm_id: "GSM1", usable: 1, qc_tier: 1, qc_tier_campaign: 1, qc_rules_version: "2026-10-19" },
      { gsm_id: "GSM2", usable: 1, qc_tier: 0, qc_tier_campaign: null, qc_rules_version: null },
    ]);
  });
});
