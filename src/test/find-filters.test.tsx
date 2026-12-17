// The search page's filter panels on the atlas fixture: what a click keeps, what is missing is listed last, a find takes synonyms and
// ids and reaches whole groups, stages stay in the order of development, and the light count agrees with the full one.
import { readFileSync } from "node:fs";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { atlasInputs } from "../../scripts/search-eval/cells/atlas-inputs";
import { AllFilters, clearFilter, filterText, FilterPanel, setFilters } from "@/components/find/Filters";
import { coverText, pctText } from "@/components/find/parts";
import { Cube, NONE, noChoices, type Choices, type CubeWire } from "@/lib/cube";
import { filterTree, leftOut, modeOf, nodeCells, nodeState, noneKey, pick, picked, type FilterNode } from "@/lib/filter-tree";

const cube = new Cube(atlasInputs(readFileSync("src/test/fixtures/cell-atlas.bin.gz")).atlas as unknown as CubeWire);
const atlas = cube.recount(noChoices());
const trees = new Map<string, FilterNode[]>();
const tree = (f: string) => trees.get(f) ?? trees.set(f, filterTree(cube, f, atlas)).get(f)!;
const find = (ns: FilterNode[], label: string): FilterNode | undefined => ns.flatMap((n) => [n, ...(find(n.kids, label) ? [find(n.kids, label)!] : [])]).find((n) => n.label === label);
const keep = (f: string, ...labels: string[]): Choices => {
  const sel = labels.reduce<Set<number>>((s, l) => pick(s, find(tree(f), l)!), new Set());
  return { ...noChoices(), out: { [f]: leftOut(cube, f, sel, "keep") } };
};

function Panel({ field, start = noChoices(), onChange }: { field: string; start?: Choices; onChange?: (c: Choices) => void }) {
  const [choices, set] = useState(start);
  onChange?.(choices);
  const p = { cube, atlas, rc: atlas, choices, edit: (f: (c: Choices) => Choices) => set(f), tree, onClose: () => {}, quality: { sample: null, loading: false, ok: false, max: 1500, samples: 22766 } };
  return <MemoryRouter>{field === "more" ? <AllFilters {...p} onField={() => {}} /> : <FilterPanel field={field} {...p} />}</MemoryRouter>;
}
const names = (root: HTMLElement) => [...root.querySelectorAll(".fr .fl")].map((x) => x.firstChild?.textContent);

describe("filter panels", { timeout: 60_000 }, () => {
  it("keeps what is picked and nothing else; taking the last pick away asks for nothing", () => {
    const female = find(tree("sex"), "female")!;
    const one = pick(new Set(), female);
    const out = leftOut(cube, "sex", one, "keep");
    expect(out.has(noneKey(cube, "sex"))).toBe(true);
    expect(modeOf(cube, "sex", out)).toBe("keep");
    expect(picked(cube, "sex", out, "keep")).toEqual(one);
    expect(leftOut(cube, "sex", pick(one, female), "keep").size).toBe(0);
    // left out instead: the cells with none stated stay
    const drop = leftOut(cube, "tissue", pick(new Set(), find(tree("tissue"), "blood")!), "drop");
    expect(drop.has(NONE)).toBe(false);
    expect(modeOf(cube, "tissue", drop)).toBe("drop");
  });

  it("holds every value of a field once at its top level, with the missing one last", () => {
    for (const f of ["tissue", "disease", "development_stage", "assay", "sex", "cell_type", "perturbation_type"]) {
      const top = tree(f);
      expect(top.length, f).toBeGreaterThan(1);
      const none = top.findIndex((n) => n.none);
      if (none >= 0) expect(none, f).toBe(top.length - 1);
      const cells = nodeCells(f, atlas);
      for (const n of top) expect(cells(n), `${f}: ${n.label}`).toBeGreaterThan(0);
    }
  });

  it("gives the light count and the full count the same cells in every sample", () => {
    for (const c of [noChoices(), keep("sex", "female"), keep("disease", "Cancer and tumors"), { ...keep("tissue", "lung"), age: [20, 60] as [number, number], noAge: true, studies: new Set([3, 9]) }]) {
      const t = cube.tally(c);
      const r = cube.recount(c);
      expect([t.cells, t.samples, t.studies]).toEqual([r.cells, r.samples, r.studies]);
      expect(Math.max(...[...t.perSample].map((n, i) => Math.abs(n - r.perSample[i])))).toBeLessThan(1e-6);
    }
  });

  it("starts with empty boxes, opens a group beside its list, and reads back what was picked", () => {
    let now = noChoices();
    const { container } = render(<Panel field="disease" onChange={(c) => (now = c)} />);
    expect([...container.querySelectorAll('[role="checkbox"]')].every((b) => b.getAttribute("aria-checked") === "false")).toBe(true);
    expect(container.querySelectorAll(".fcol")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Show what is under Cancer and tumors" }));
    expect(container.querySelectorAll(".fcol")).toHaveLength(2);
    fireEvent.click(within(container.querySelectorAll<HTMLElement>(".fcol")[1]).getByRole("checkbox", { name: /^lung cancer/ }));
    expect(filterText(cube, now, "disease")).toBe("lung cancer");
    expect(screen.getByRole("checkbox", { name: /^Cancer and tumors/ }).getAttribute("aria-checked")).toBe("mixed");
    expect(screen.getByText("Leave these out instead")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(setFilters(now)).toEqual([]);
  });

  it("leaves out instead of keeping, and the boxes stay on what was picked", () => {
    let now = noChoices();
    render(<Panel field="sex" start={keep("sex", "male")} onChange={(c) => (now = c)} />);
    fireEvent.click(screen.getByText("Leave these out instead"));
    expect(screen.getByRole("checkbox", { name: /^male/ }).getAttribute("aria-checked")).toBe("true");
    expect([...now.out.sex]).toEqual(find(tree("sex"), "male")!.keys);
    expect(screen.getByText(/Everything else stays/)).toBeTruthy();
  });

  it("finds a cell type by a synonym and says where it sits; Enter takes the first", () => {
    let now = noChoices();
    const { container } = render(<Panel field="cell_type" onChange={(c) => (now = c)} />);
    const box = screen.getByLabelText("Find a cell type");
    fireEvent.change(box, { target: { value: "Treg" } });
    const row = [...container.querySelectorAll(".fr")].find((r) => /regulatory T cell/.test(r.textContent ?? ""))!;
    expect(row.querySelector("small")?.textContent).toMatch(/matches “.*treg.*”/i);
    fireEvent.change(box, { target: { value: "macrophage" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(filterText(cube, now, "cell_type")).toBe("macrophage");
  });

  it("finds the whole organ a name stands for first, and checks it alone", () => {
    let now = noChoices();
    const { container } = render(<Panel field="tissue" onChange={(c) => (now = c)} />);
    fireEvent.change(screen.getByLabelText("Find a tissue"), { target: { value: "liver" } });
    const first = container.querySelector<HTMLElement>(".fr .fk")!;
    expect(first.textContent).toMatch(/^liver/);
    fireEvent.click(first);
    const liver = find(tree("tissue"), "liver")!;
    expect(liver.keys.length).toBeGreaterThan(1);
    expect(nodeState(picked(cube, "tissue", now.out.tissue, "keep"), liver)).toBe("on");
  });

  it("keeps development stages in the order of development, with no sort to change it", () => {
    const { container } = render(<Panel field="development_stage" />);
    const top = names(container);
    const at = (l: string) => top.indexOf(l);
    expect(at("prenatal stage")).toBe(0);
    expect(at("pediatric stage")).toBeGreaterThan(0);
    expect(at("adult stage")).toBeGreaterThan(at("pediatric stage"));
    expect(top[top.length - 1]).toBe("not stated by authors");
    expect(screen.queryByLabelText(/^Order of/)).toBeNull();
    expect(container.querySelector('.agechart[aria-label="Age"]')).not.toBeNull();
  });

  it("lists every filter, and searches the values of all of them at once", () => {
    let now = noChoices();
    const { container } = render(<Panel field="more" onChange={(c) => (now = c)} />);
    const listed = [...container.querySelectorAll(".fall section button span")].map((x) => x.textContent);
    for (const t of ["Species", "Disease", "Donor status", "Sex", "Age and stage", "Ancestry", "Cell type", "Tissue", "Sample source", "Sorted population", "Cell line", "Tumor sample", "Perturbed or control", "Perturbation type", "Perturbation agent", "Kind of control", "Assay", "Cells or nuclei", "Genes per cell", "UMIs per cell", "Year"]) expect(listed, t).toContain(t);
    fireEvent.change(screen.getByLabelText("Search every filter"), { target: { value: "hela" } });
    const hela = [...container.querySelectorAll(".fr")].find((r) => /^HeLa/i.test(r.textContent ?? "") && /^Cell line/.test(r.querySelector("small")?.textContent ?? ""))!;
    fireEvent.click(hela.querySelector(".fk")!);
    expect(setFilters(now)).toEqual(["cell_line"]);
    expect(setFilters(clearFilter(now, "cell_line"))).toEqual([]);
  });

  it("says how many cells have the field", () => {
    expect(pctText(0.16)).toBe("16%");
    expect(pctText(0.001)).toBe("under 1%");
    expect(coverText("age", 84, 100)).toBe("recorded for 16% of cells");
    expect(coverText("perturbation", 96, 100)).toBe("applies to 4% of cells");
    expect(coverText("sex", 6, 100)).toBe("called for 94% of cells");
    expect(coverText("tissue", 0, 100)).toBeUndefined();
  });
});
