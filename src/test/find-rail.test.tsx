// The search rail's panels: the find box takes synonyms and ids, hits say where they sit, the missing row is listed, bars run
// against recorded cells.
import { describe, expect, it } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Panel, TreePanel, coverText, pctText } from "@/components/find/parts";
import { Cube, NONE, noChoices, type CubeWire } from "@/lib/cube";
import { atlasLevels } from "@/lib/levels";
import { stageGroups, stageStart } from "../../functions/_shared/life-stages";

const wire = (): CubeWire =>
  ({
    v: 1,
    rows: { s: [0, 0, 0], ct: [0, 1, 2], sex: [0, 0, 0], anc: [0, 0, 0], n: [10, 20, 30] },
    samples: { gsm: ["GSM1"], study: [0] },
    studies: [{ gse: "GSE1", title: null, year: 2021 }],
    terms: {},
    vocab: {},
    cell_types: [
      { id: "CL:1", label: "T cell", parent: -1, depth: 0 },
      { id: "CL:2", label: "regulatory T cell", parent: 0, depth: 1 },
      { id: null, label: "unknown", parent: -1, depth: 0 },
    ],
    cell_type_anc: [[], ["CL:1"], []],
    term_syn: { "CL:2": ["treg", "t reg"] },
    sexes: ["unknown"],
    ancestries: [{ id: null, label: "unknown" }],
    scan: null,
    index_version: "t",
  }) as unknown as CubeWire;

describe("search rail panels", () => {
  it("the cell-type find box takes a synonym and shows the call above the hit", () => {
    const cube = new Cube(wire());
    const rc = cube.recount(noChoices());
    render(
      <MemoryRouter>
        <TreePanel cube={cube} rc={rc} atlasTree={rc.ctTree} atlasOwn={rc.ctOwn} total={rc.cells} onSet={() => {}} opened={new Set()} setOpened={() => {}} fold={{ open: true, onToggle: () => {} }} />
      </MemoryRouter>
    );
    fireEvent.change(screen.getByLabelText("Find a cell type"), { target: { value: "Treg" } });
    const row = screen.getByRole("checkbox", { name: /regulatory T cell/ }).closest<HTMLElement>(".r")!;
    expect(within(row).getByText(/matches “treg”/).textContent).toBe("matches “treg” · T cell");
    expect(within(row).getByText("show")).toBeTruthy();
  });

  it("lists the missing row last, as what it is, with bars against recorded cells", () => {
    const levels = [
      { key: 0, label: "K-562", atlas: 6 },
      { key: NONE, label: "not a cell line", atlas: 94 },
    ];
    const values = levels.map((l) => ({ key: l.key, label: l.label, id: null, cells: l.atlas, out: false }));
    const { container } = render(
      <MemoryRouter>
        <Panel title="Cell line" field="cell_line" source="from GEO" doc="/docs/labels#cell-line" levels={levels} values={values} total={100} atlasTotal={100} onToggle={() => {}} onAll={() => {}} fold={{ open: true, onToggle: () => {} }} />
      </MemoryRouter>
    );
    const rows = [...container.querySelectorAll(".r")] as HTMLElement[];
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("K-562"), expect.stringContaining("not a cell line")]);
    expect(rows[1].className).toContain("nr");
    // K-562 is 6 of 100 cells but all of the 6 recorded: a full bar; the gap runs against all 100
    expect(rows[0].style.getPropertyValue("--w")).toBe("100%");
    expect(rows[1].style.getPropertyValue("--w")).toBe("94%");
  });

  it("draws development stages as a tree in the order of development, with no sort to change it", () => {
    const levels = [
      { key: 0, label: "adult stage", id: "HsapDv:0000258", atlas: 50 },
      { key: 1, label: "60-year-old stage", id: "HsapDv:0000154", atlas: 40 },
      { key: 2, label: "3-month-old stage", id: "HsapDv:0000176", atlas: 5 },
      { key: 3, label: "18th week post-fertilization stage", id: "HsapDv:0000055", atlas: 1 },
      { key: 4, label: "21-year-old stage", id: "HsapDv:0000115", atlas: 30 },
      { key: NONE, label: "not stated by authors", atlas: 100 },
    ];
    const values = levels.map((l) => ({ key: l.key, label: l.label, id: l.id ?? null, cells: l.atlas, out: false }));
    const groups = stageGroups(levels.filter((l) => l.key !== NONE));
    const set: [number[], boolean][] = [];
    const { container } = render(
      <MemoryRouter>
        <Panel title="Age and stage" field="development_stage" source="from GEO" doc="/docs/labels#stage" levels={levels} values={values} total={226} atlasTotal={226} onToggle={() => {}} onAll={() => {}} onSet={(k, on) => set.push([k, on])} groups={groups} groupCells={groups.map(() => 9)} groupCellsIn={groups.map(() => 9)} rank={(l) => stageStart(l.id, l.label)} broad={() => "no exact age"} noun="stage" fold={{ open: true, onToggle: () => {} }} />
      </MemoryRouter>
    );
    const names = () => [...container.querySelectorAll(".r .l")].map((x) => x.textContent);
    expect(names()).toEqual(["prenatal stage", "pediatric stage", "adult stage", "not stated by authors"]);
    expect(screen.queryByLabelText("Sort stage")).toBeNull();
    const row = (name: string) => [...container.querySelectorAll<HTMLElement>(".r")].find((r) => r.querySelector(".l")?.textContent === name)!;
    const open = (name: string) => fireEvent.click(within(row(name)).getByRole("button", { name: /^Show what is under/ }));
    open("adult stage");
    open("late adult stage");
    expect(names()).toEqual(["prenatal stage", "pediatric stage", "adult stage", "no exact age", "young adult stage", "late adult stage", "60-79 year-old stage", "not stated by authors"]);
    fireEvent.click(row("late adult stage"));
    expect(set).toEqual([[[1], false]]);
    // a hit opens every row above it (jsdom has no scrollIntoView)
    Element.prototype.scrollIntoView ??= () => {};
    fireEvent.change(screen.getByLabelText("Find a stage"), { target: { value: "18th week" } });
    fireEvent.click(screen.getByText("show"));
    expect(names().slice(0, 3)).toEqual(["prenatal stage", "fetal stage", "18th week post-fertilization stage"]);
  });

  it("checks a found value alone while nothing is set, puts empty values away, and is one tab stop", () => {
    const levels = [
      { key: 0, label: "lung", atlas: 60 },
      { key: 1, label: "liver", atlas: 30 },
      { key: 2, label: "skin", atlas: 10 },
      ...Array.from({ length: 10 }, (_, i) => ({ key: 3 + i, label: `site ${i}`, atlas: 1 })),
    ];
    const values = levels.map((l) => ({ key: l.key, label: l.label, id: null, cells: l.key === 2 ? 0 : l.atlas, out: false }));
    const only: number[][] = [];
    const toggled: number[] = [];
    const { container } = render(
      <MemoryRouter>
        <Panel title="Tissue" field="tissue" source="from GEO" doc="/docs/labels#tissue" levels={levels} values={values} total={100} atlasTotal={110} onToggle={(k) => toggled.push(k)} onOnly={(k) => only.push(k)} onAll={() => {}} fold={{ open: true, onToggle: () => {} }} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /^lung/ }));
    expect(toggled).toEqual([0]);
    // a value with no cells in the selection is put away until asked for
    expect(screen.queryByRole("checkbox", { name: /^skin/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 1 with no cells in this selection" }));
    expect(screen.getByRole("checkbox", { name: /^skin/ })).toBeTruthy();
    // the list is one tab stop, and the arrows move in it
    const boxes = () => [...container.querySelectorAll<HTMLElement>('.fix [role="checkbox"]')];
    expect(boxes().filter((b) => b.tabIndex === 0)).toHaveLength(1);
    boxes()[0].focus();
    fireEvent.keyDown(boxes()[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(boxes()[1]);
    expect(boxes().map((b) => b.tabIndex).slice(0, 3)).toEqual([-1, 0, -1]);
    fireEvent.change(screen.getByLabelText("Find a tissue"), { target: { value: "liv" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /^liver/ }));
    expect(only).toEqual([[1]]);
    expect(toggled).toEqual([0]);
  });

  it("finds the whole group a name stands for before the value stated only that broadly", () => {
    const L = (key: number, label: string, id: string, atlas: number) => ({ key, label, id, atlas });
    const levels = [L(0, "liver", "UBERON:0002107", 50), L(1, "right lobe of liver", "UBERON:0001114", 5), L(2, "lung", "UBERON:0002048", 40)];
    const only: number[][] = [];
    const { container } = render(
      <MemoryRouter>
        <Panel title="Tissue" field="tissue" source="from GEO" doc="/docs/labels#tissue" levels={levels} values={levels.map((l) => ({ key: l.key, label: l.label, id: l.id, cells: l.atlas, out: false }))} total={95} atlasTotal={95} groups={[{ id: "UBERON:0002107", label: "liver", keys: [0, 1] }]} groupCells={[55]} groupCellsIn={[55]} broad={(l) => `${l}, part not stated`} onToggle={() => {}} onSet={() => {}} onOnly={(k) => only.push(k)} onAll={() => {}} fold={{ open: true, onToggle: () => {} }} />
      </MemoryRouter>
    );
    fireEvent.change(screen.getByLabelText("Find a tissue"), { target: { value: "liver" } });
    expect(container.querySelectorAll(".r")).toHaveLength(3);
    const boxes = screen.getAllByRole("checkbox", { name: /liver/ });
    fireEvent.click(boxes[0]);
    expect(only).toEqual([[0, 1]]);
    fireEvent.click(boxes[1]);
    expect(only[1]).toEqual([0]);
    expect(boxes[1].textContent).toContain("part not stated");
  });

  it("says how many cells have the field on the folded line", () => {
    expect(pctText(0.16)).toBe("16%");
    expect(pctText(0.001)).toBe("under 1%");
    expect(coverText("age", 84, 100)).toBe("recorded for 16% of cells");
    expect(coverText("perturbation", 96, 100)).toBe("applies to 4% of cells");
    expect(coverText("sex", 6, 100)).toBe("called for 94% of cells");
    expect(coverText("tissue", 0, 100)).toBeUndefined();
    expect(atlasLevels(undefined)).toEqual([]);
  });
});
