import { describe, expect, it } from "vitest";
import { parseSoftSamples } from "../../functions/_shared/beta-catalog";

const SOFT = `^SAMPLE = GSM4288255
!Sample_title = PBMC_CITEseq
!Sample_geo_accession = GSM4288255
!Sample_source_name_ch1 = Peripheral blood mononuclear cells
!Sample_organism_ch1 = Homo sapiens
!Sample_characteristics_ch1 = cell type: PBMCs
!Sample_characteristics_ch1 = donor: D1
!Sample_characteristics_ch1 = donor: D2
!Sample_characteristics_ch1 = untagged value
^SAMPLE = GSM4288256
!Sample_title = second
`;

describe("GEO SOFT sample records", () => {
  it("reads title, source, organism and characteristics per sample", () => {
    const m = parseSoftSamples(SOFT);
    expect([...m.keys()]).toEqual(["GSM4288255", "GSM4288256"]);
    const a = m.get("GSM4288255")!;
    expect(a.title).toBe("PBMC_CITEseq");
    expect(a.source).toBe("Peripheral blood mononuclear cells");
    expect(a.organism).toBe("Homo sapiens");
    expect(a.characteristics).toEqual({ "cell type": "PBMCs", donor: "D1; D2", characteristics: "untagged value" });
    expect(m.get("GSM4288256")!.characteristics).toBeNull();
  });
});
