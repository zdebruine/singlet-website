// @vitest-environment node
/** Over the signed-out daily study limit, the generated code sets the account's API key (functions/_shared/local-code.ts). */
import { describe, expect, it } from "vitest";
import { pythonCode, rCode, type LocalPlan } from "../../functions/_shared/local-code";

const plan = (n: number): LocalPlan => {
  const studies = Array.from({ length: n }, (_, i) => ({ gse: `GSE${i + 1}`, cells: 10, samples: 1, bytes: 70_000 }));
  const samples = studies.map((_, i) => `GSM${i + 1}`);
  const filter = { typesIn: [], typesOut: [], typesNone: true, sex: null, ancestry: null, umi: null, genes: null };
  return { groups: [{ name: null, slug: null, samples, cells: 10 * n, filter }], studies, samples, cells: 10 * n, bytes: 70_000 * n, over: { studies: 0, cells: 0 }, cap: 1000, of: n };
};

describe("the API key in the generated code", () => {
  it("is left out up to the signed-out limit", () => {
    expect(pythonCode(plan(100), { modalities: [] })).not.toContain("set_api_key");
    expect(rCode(plan(100), { modalities: [] })).not.toContain("SINGLET_API_KEY");
  });
  it("is set above it, in Python and R", () => {
    expect(pythonCode(plan(101), { modalities: [] })).toContain('singlet.set_api_key("sk_live_...")');
    expect(rCode(plan(101), { modalities: [] })).toContain('Sys.setenv(SINGLET_API_KEY = "sk_live_...")');
  });
});
