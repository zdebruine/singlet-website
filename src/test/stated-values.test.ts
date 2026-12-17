import { describe, expect, it } from "vitest";
import { doseText, genotypeText, sampleSize, timeHours, timeText } from "../../functions/_shared/cells/stated-values";

describe("stated values in one form", () => {
  it("writes one dose one way", () => {
    expect(doseText(100, "nanomolar")).toBe("100 nM");
    expect(doseText(1000, "nanomolar")).toBe(doseText(1, "micromolar"));
    expect(doseText(0.04, "micromolar")).toBe("40 nM");
    expect(doseText(10, "milligram per liter")).toBe(doseText(10, "microgram per milliliter"));
    expect(doseText(3.5, "percent")).toBe("3.5%");
    expect(doseText(18, "gray")).toBe("18 Gy");
    expect(doseText(5, null)).toBeNull();
    expect(doseText(null, "gray")).toBeNull();
  });
  it("folds hours that make whole days, and orders times", () => {
    expect(timeText(72, "hour")).toBe("3 days");
    expect(timeText(24, "hours")).toBe("1 day");
    expect(timeText(36, "hour")).toBe("36 hours");
    expect(timeText(0, null)).toBe("0 (start)");
    expect(timeText(5, null)).toBeNull();
    const xs = ["2 weeks", "0 (start)", "40 minutes", "3 days", "6 hours", "1 month"];
    expect([...xs].sort((a, b) => timeHours(a) - timeHours(b))).toEqual(["0 (start)", "40 minutes", "6 hours", "3 days", "2 weeks", "1 month"]);
    expect(timeHours("no time stated")).toBe(Infinity);
  });
  it("keeps genotypes, in one spelling", () => {
    for (const t of ["WT", "wildtype", "Wild-type", "wild type", "WT cell line"]) expect(genotypeText(t)).toBe("wild type");
    for (const t of ["APOE 3/3", "APOE E3/E3", "E3/E3"]) expect(genotypeText(t)).toBe("APOE 3/3");
    expect(genotypeText("BRAF - V600E")).toBe("BRAF V600E");
    expect(genotypeText("TP53 KO")).toBe("TP53 knockout");
    expect(genotypeText("CTNNB1 WT/WT")).toBe("CTNNB1 WT/WT");
    for (const t of ["GRN-/-", "GRN R493X/R493X", "WT1ko", "VHLmut", "Trisomy 21", "c.5266dupC", "t(8;21)", "RORB-/RORB-", "FLT3-ITD", "PSEN1 E280A"]) expect(genotypeText(t)).not.toBeNull();
  });
  it("leaves out text that is no genotype", () => {
    for (const t of ["XX", "Control", "healthy donor", "Temporal lobe", "Caucasian", "RNA", "Donor 1", "C57BL/6", "H9", "16 hours post infection", "ER/PR+, Her2-", "Retrovirally transduced", "Mutation?", "", null]) expect(genotypeText(t)).toBeNull();
  });
  it("puts a sample's cells in a band", () => {
    expect([0, 499, 500, 2000, 9999, 10000].map(sampleSize)).toEqual([null, "under 500 cells", "500 to 2,000 cells", "2,000 to 5,000 cells", "5,000 to 10,000 cells", "10,000 cells and over"]);
  });
});
