// @vitest-environment node
import { describe, expect, it } from "vitest";
import { emptySamples } from "../../functions/_shared/s1-gates";

describe("publish gate for empty samples (Alpha D3)", () => {
  it("passes samples with called cells and molecules", () => {
    expect(emptySamples({ samples: [{ gsm: "GSM1", n_called: 2472, stats: { median_umi: 11765.5 } }] })).toEqual([]);
  });
  it("refuses no called cells and an empty matrix", () => {
    const got = emptySamples({
      samples: [
        { gsm: "GSM1", n_called: 0, stats: { median_umi: 0 } },
        { gsm: "GSM2", n_called: 512, stats: { median_umi: 0 } },
        { gsm: "GSM3", n_called: 10, stats: { median_umi: 3 } },
        { gsm: "GSM4" },
      ],
    });
    expect(got.map((g) => g.gsm)).toEqual(["GSM1", "GSM2", "GSM4"]);
  });
});
