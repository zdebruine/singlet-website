// The search rail's panels: the find box takes synonyms and ids, hits say where they sit, the missing row is listed, bars run
// against recorded cells.
import { describe, expect, it } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Panel, TreePanel, coverText, pctText } from "@/components/find/parts";
import { Cube, NONE, noChoices, type CubeWire } from "@/lib/cube";
import { atlasLevels } from "@/lib/levels";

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
    const row = screen.getByRole("checkbox", { name: /regulatory T cell/ });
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
