// @vitest-environment node
// Comparisons on the search page: how one starts, what each group holds, that a link brings them back, and what a download of one is.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import { contrastLimit, contrastParams, contrastsFrom, emptySide, endContrasts, fromSamples, hasChoices, keepOnly, merge, nextContrast, sideName, startContrast, type Contrast } from "../lib/contrasts";
import { choiceParams, withChoices } from "../lib/choice-link";
import { valueNames } from "../lib/choices";
import { Cube, HEALTHY, noChoices, type Choices, type CubeWire } from "../lib/cube";
import { pythonCode, planLocal, rCode } from "../lib/local-plan";
import type { Take } from "../lib/plan";
import { contrastPrompt } from "../lib/prompt";

const cube = new Cube(atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz")).atlas as unknown as CubeWire);
const only = (field: string, ...names: string[]): Choices => keepOnly(cube, field, valueNames(cube, field).filter((v) => v.name !== null && names.includes(v.name)).map((v) => v.key));
const both = (a: Choices, b: Choices): Choices => ({ ...a, out: { ...a.out, ...b.out } });
const COPD = "MONDO:0005002";
const lung = only("tissue", "UBERON:0002048");
const per = (c: Choices) => cube.tally(c);

describe("comparisons", { timeout: 60_000 }, () => {
  it("starts from what is set: the disease becomes A, healthy donors B, the rest stays for both", () => {
    const r = startContrast(cube, both(lung, only("disease", COPD)), 1);
    expect(Object.keys(r.shared.out)).toEqual(["tissue"]);
    expect(r.contrast.a.c.out.disease).toEqual(only("disease", COPD).out.disease);
    expect(r.contrast.b.c.out.disease).toEqual(only("disease", HEALTHY).out.disease);
    expect(sideName(cube, r.contrast.b, "B")).toMatch(/healthy/);
    // removing it puts A back on the page
    expect(endContrasts(r.shared, r.contrast).out).toEqual(both(lung, only("disease", COPD)).out);
  });

  it("starts empty with nothing to tell groups apart, and a second comparison keeps the same B", () => {
    const r = startContrast(cube, noChoices(), 1);
    expect([hasChoices(r.contrast.a.c), hasChoices(r.contrast.b.c)]).toEqual([false, false]);
    const x = startContrast(cube, only("sex", "female"), 1).contrast;
    const y = nextContrast(x, 2);
    expect(hasChoices(y.a.c)).toBe(false);
    expect(y.b.c).toEqual(x.b.c);
  });

  it("gives a group its own filter in place of the bar's, and the bar's for the rest", () => {
    const shared = both(lung, only("sex", "female"));
    const m = merge(shared, only("sex", "male"));
    expect(m.out.sex).toEqual(only("sex", "male").out.sex);
    expect(m.out.tissue).toEqual(lung.out.tissue);
    expect(merge(shared, emptySide().c).out).toEqual(shared.out);
  });

  const x: Contrast = { id: 1, a: { c: only("disease", COPD) }, b: { c: only("disease", HEALTHY) } };
  const y: Contrast = { id: 2, a: { c: only("sex", "female") }, b: { c: noChoices() } };

  it("comes back from a link, with the one shown, up to the limit", () => {
    const own = new URLSearchParams([...choiceParams(cube, lung), ...contrastParams(cube, [x, y], 2)]);
    const link = withChoices(new URLSearchParams("q=lungs"), own);
    expect(link.get("q")).toBe("lungs");
    const r = contrastsFrom(cube, new URLSearchParams(link.toString()), 10);
    expect(r.contrasts.map((c) => [c.a.c.out, c.b.c.out])).toEqual([x, y].map((c) => [c.a.c.out, c.b.c.out]));
    expect([r.active, r.more]).toEqual([2, 0]);
    expect(contrastsFrom(cube, link, 1)).toMatchObject({ active: 1, more: 1 });
    // a page that sets nothing of its own leaves no comparison behind in the address
    expect(withChoices(link, null).toString()).toBe("q=lungs");
    expect([contrastLimit(false), contrastLimit(true)]).toEqual([2, 10]);
  });

  it("names an example's samples in a link instead of listing them", () => {
    const g = cube.w.samples.gsm;
    const named = fromSamples(cube, { groups: [{ name: "treated", gsms: [g[0], g[1]] }, { name: "before", gsms: [g[2]] }] }, 1)!;
    const p = contrastParams(cube, [{ ...named, a: named.b, b: named.a }], 1, named);
    expect(p.get("c1.a.samples")).toBe("named.b");
    expect(p.toString()).not.toContain(g[0]);
    const [back] = contrastsFrom(cube, p, 10, named).contrasts;
    expect([back.a.name, back.a.c.keep, back.b.c.keep]).toEqual(["before", named.b.c.keep, named.a.c.keep]);
  });

  const takes = (shared: Choices): Take[] => [x.a, x.b].map((s, i) => ({ name: i ? "healthy" : "COPD", choices: merge(shared, s.c), t: per(merge(shared, s.c)) }));

  it("plans a comparison as whole samples, with each group's cells named in the code", () => {
    const t = takes(noChoices());
    const p = planLocal(cube, t, 100);
    expect(p.groups.map((g) => g.name)).toEqual(["COPD", "healthy"]);
    expect(p.samples.length).toBeGreaterThan(0);
    for (const g of p.groups) expect(g.samples.every((gsm) => p.samples.includes(gsm))).toBe(true);
    expect(pythonCode(p, { modalities: ["counts"] })).toContain('part.obs["group"] = "healthy"');
    expect(rCode(p, { modalities: ["counts"] })).toContain("part$group <-");
  });

  it("keeps the studies with the most matching cells when the day's cap is short", () => {
    const all = planLocal(cube, takes(noChoices()), 1000);
    const one = planLocal(cube, takes(noChoices()), 1);
    expect(one.studies).toHaveLength(1);
    expect(one.studies[0].gse).toBe(all.studies[0].gse);
    expect(one.over.studies).toBe(all.studies.length - 1);
  });

  it("writes a prompt that keeps every comparison's groups apart", () => {
    const said = (c: Contrast) => ({ a: { name: "a", c: c.a.c, cells: 10 }, b: { name: "b", c: c.b.c, cells: 20 } });
    const p = contrastPrompt(cube, lung, [said(x), said(y)], { amount: 1000, equal: true });
    expect(p).toMatch(/These hold for every group:\n- .*lung/);
    expect(p).toMatch(/Comparison 1:[\s\S]*Comparison 2:/);
    expect(p).toMatch(/the same number from each group/);
  });
});
