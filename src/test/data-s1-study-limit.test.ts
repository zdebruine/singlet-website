// @vitest-environment node
import { describe, expect, it } from "vitest";
import { studyCapResponse, studyLimits } from "../../workers/data/src/routes";
import { LIMITS } from "../../functions/_shared/product-limits";

const UNTIL = "2026-12-31T00:00:00Z";
const RELAX = '{"signedOut": 5000, "signedIn": 5000}';
const BASE = { signedOut: LIMITS.studiesPerDay.signedOut, signedIn: LIMITS.studiesPerDay.signedIn };

describe("temporary relief of the daily study limit", () => {
  it("uses the relaxed numbers before the end time", () => {
    expect(studyLimits(UNTIL, RELAX, Date.parse("2026-12-24T12:00:00Z"))).toEqual({ signedOut: 5000, signedIn: 5000 });
    expect(studyLimits(UNTIL, '{"signedOut": 300, "signedIn": 4000}', Date.parse("2026-12-30T23:59:59Z"))).toEqual({ signedOut: 300, signedIn: 4000 });
  });

  it("returns to the constants at and after the end time", () => {
    expect(studyLimits(UNTIL, RELAX, Date.parse(UNTIL))).toEqual(BASE);
    expect(studyLimits(UNTIL, RELAX, Date.parse("2027-01-02T00:00:00Z"))).toEqual(BASE);
  });

  it("keeps the constants when either var is missing or malformed", () => {
    const now = Date.parse("2026-12-24T12:00:00Z");
    expect(studyLimits(null, RELAX, now)).toEqual(BASE);
    expect(studyLimits(UNTIL, undefined, now)).toEqual(BASE);
    expect(studyLimits("", "", now)).toEqual(BASE);
    expect(studyLimits("next week", RELAX, now)).toEqual(BASE);
    for (const bad of ["{", "null", "5000", "[]", '{"signedOut": 5000}', '{"signedOut": "5000", "signedIn": 5000}', '{"signedOut": -1, "signedIn": 5000}', '{"signedOut": 0, "signedIn": 5000}', '{"signedOut": 1.5, "signedIn": 5000}']) {
      expect(studyLimits(UNTIL, bad, now)).toEqual(BASE);
    }
  });

  it("names the signed-in number that applies in the 429 message", async () => {
    const body = (await studyCapResponse(false, 5000, Date.parse("2026-12-24T12:00:00Z"), 5000).json()) as { message: string };
    expect(body.message).toContain("up to 5,000 a day");
    const plain = (await studyCapResponse(false, 100).json()) as { message: string };
    expect(plain.message).toContain(`up to ${BASE.signedIn.toLocaleString("en-US")} a day`);
  });
});
