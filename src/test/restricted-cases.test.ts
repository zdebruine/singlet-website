// The restricted-member rule shared with the campaign shipper (singlet-agents hpc/clipper/campaign/restricted_members.py): both test the
// same case list, src/test/fixtures/restricted_member_cases.json, which is kept identical in the two repositories.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isRestrictedMember } from "../../functions/_shared/restricted";

const CASES = JSON.parse(readFileSync("src/test/fixtures/restricted_member_cases.json", "utf8")) as { restricted: string[]; public: string[] };

describe("restricted member cases shared with the shipper", () => {
  it("refuses every restricted name", () => {
    expect(CASES.restricted.filter((n) => !isRestrictedMember(n))).toEqual([]);
  });
  it("allows every public name", () => {
    expect(CASES.public.filter((n) => isRestrictedMember(n))).toEqual([]);
  });
});
