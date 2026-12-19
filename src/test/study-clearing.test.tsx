import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { StudySamplesTable } from "@/components/study/StudySamplesTable";
import { StudyActions } from "@/components/study/StudyActions";
import { Composition, studyFacets } from "@/components/study/Composition";
import { RelatedStudies } from "@/components/study/RelatedStudies";
import type { GsmRow, RelatedStudy, SampleQc } from "@/integrations/api/types";
import { fmtPct, fmtPctPoints } from "@/lib/catalog-display";

const gsm = (id: string, over: Partial<GsmRow> = {}): GsmRow =>
  ({ gsm_id: id, gse_id: "GSE1", status: "DONE", organism: "Homo sapiens", protocol: "10x 3' v3", assay_family: "10x 3'", modality: null, tissue: "brain", cell_type: null, donor_id: null, disease: null, sex: null, n_cells: 100, characteristics: {}, srr_ids: [], title: null, source: null, ...over }) as unknown as GsmRow;

const SAMPLES = [gsm("GSM3", { n_cells: 300, tissue: "liver" }), gsm("GSM1", { n_cells: 100, tissue: "brain" }), gsm("GSM2", { n_cells: 200, tissue: "kidney" })];

beforeEach(() => {
  try {
    window.localStorage.clear();
  } catch {
    /* none */
  }
});

function table() {
  render(
    <MemoryRouter>
      <StudySamplesTable gseId="GSE1" studyTitle="A study" samples={SAMPLES} highlightGsm={null} condition={null} onClearCondition={() => {}} />
    </MemoryRouter>
  );
  return () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[1].textContent?.slice(0, 4));
}

describe("the samples table", () => {
  it("opens sorted by accession, with an arrow on that column only", () => {
    const order = table();
    expect(order()).toEqual(["GSM1", "GSM2", "GSM3"]);
    const sorted = screen.getAllByRole("columnheader").filter((h) => h.getAttribute("aria-sort"));
    expect(sorted).toHaveLength(1);
    expect(sorted[0]).toHaveTextContent("Sample");
    expect(sorted[0]).toHaveAttribute("aria-sort", "ascending");
  });

  it("sorts a number column largest first, and a second click reverses it", () => {
    const order = table();
    fireEvent.click(screen.getByRole("button", { name: "Cells" }));
    expect(order()).toEqual(["GSM3", "GSM2", "GSM1"]);
    expect(screen.getByRole("columnheader", { name: /Cells/ })).toHaveAttribute("aria-sort", "descending");
    fireEvent.click(screen.getByRole("button", { name: /Cells/ }));
    expect(order()).toEqual(["GSM1", "GSM2", "GSM3"]);
  });

  it("sorts a text column A to Z first", () => {
    const order = table();
    fireEvent.click(screen.getByRole("button", { name: /Tissue/ }));
    expect(order()).toEqual(["GSM1", "GSM2", "GSM3"]);
    fireEvent.click(screen.getByRole("button", { name: /Tissue/ }));
    expect(order()).toEqual(["GSM3", "GSM2", "GSM1"]);
  });

  it("offers a phone the same fields and direction rules in one Sort by line", () => {
    const order = table();
    const select = screen.getByRole("combobox", { name: "Sort samples by" });
    expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Sample", "Cells", "Assay", "Tissue · cell type"]);
    fireEvent.change(select, { target: { value: "n_cells" } });
    expect(order()).toEqual(["GSM3", "GSM2", "GSM1"]);
    expect(screen.getByRole("button", { name: /reverse the order/ })).toHaveTextContent("largest first");
    fireEvent.click(screen.getByRole("button", { name: /reverse the order/ }));
    expect(order()).toEqual(["GSM1", "GSM2", "GSM3"]);
    expect(screen.getByRole("button", { name: /reverse the order/ })).toHaveTextContent("smallest first");
    fireEvent.change(select, { target: { value: "tissue" } });
    expect(screen.getByRole("button", { name: /reverse the order/ })).toHaveTextContent("A to Z");
    expect(screen.getByRole("columnheader", { name: /Tissue/ })).toHaveAttribute("aria-sort", "ascending");
  });

  it("shows the file's uniquely mapped share, already a percent, once", () => {
    render(
      <MemoryRouter>
        <StudySamplesTable gseId="GSE1" studyTitle="A study" samples={[gsm("GSM1")]} highlightGsm={null} condition={null} onClearCondition={() => {}} qcByGsm={{ GSM1: { gsm_id: "GSM1", uniquely_mapped_pct: 89.387, exonic_fraction: 0.682 } as unknown as SampleQc }} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByText("GSM1"));
    expect(screen.getByText("Uniquely mapped").nextElementSibling).toHaveTextContent("89.4%");
    expect(screen.getByText("Exonic").nextElementSibling).toHaveTextContent("68.2%");
    expect(screen.queryByText(/8938/)).toBeNull();
  });

  it("opens a sample's record when its row is clicked", () => {
    table();
    fireEvent.click(screen.getByText("GSM2"));
    expect(screen.getByRole("button", { name: "Hide details for GSM2" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("GEO GSM2")).toBeInTheDocument();
  });
});

describe("the action row", () => {
  const actions = (any = true) =>
    render(
      <MemoryRouter>
        <StudyActions gse="GSE1" bundleUrl="https://data.singlet.bio/data/GSE1/GSE1.singlet" bundleBytes={5000} s1={null} made={["GRCh38"]} asks={[{ key: "a", title: "Which genes differ?", how: "Uses comparison", prompt: "Use the singlet connector." }]} any={any} />
      </MemoryRouter>
    );

  it("offers the three ways as words, with the loaders open on arrival", () => {
    actions();
    expect(screen.getByRole("button", { name: "Load in Python or R" })).toHaveAttribute("aria-expanded", "true");
    for (const name of ["Download", "Analyze with AI"]) expect(screen.getByRole("button", { name })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: "Choose cells" })).toHaveAttribute("href", "/search?f=1&studies=GSE1");
    expect(screen.getByText(/adata = singlet\.load\("GSE1"\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load in Python or R" }));
    expect(screen.queryByText(/singlet\.load/)).toBeNull();
  });

  it("opens the loaders in Python and R only, and the file on its own", () => {
    actions();
    expect(screen.getByText(/adata = singlet\.load\("GSE1"\)/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "R" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Files" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByRole("link", { name: /^Download$/ })).toHaveAttribute("href", "https://data.singlet.bio/data/GSE1/GSE1.singlet");
  });

  it("lists the assistant's questions", () => {
    actions();
    fireEvent.click(screen.getByRole("button", { name: "Analyze with AI" }));
    expect(screen.getByText("Which genes differ?")).toBeInTheDocument();
  });

  it("says so when no file exists", () => {
    actions(false);
    expect(screen.getByText(/no published files/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
  });
});

describe("what the study holds", () => {
  it("draws each value's share of the cells and states what every sample shares once", () => {
    const cells: Record<string, number> = { GSM1: 100, GSM2: 200, GSM3: 300 };
    const { facets, same } = studyFacets(SAMPLES, null, null, (g) => cells[g] ?? null, false);
    expect(same).toEqual(["10x 3'"]);
    const tissue = facets.find((f) => f.name === "Tissue")!;
    expect(tissue.parts.map((p) => p.label)).toEqual(["liver", "kidney", "brain"]);
    expect(tissue.parts[0].share).toBeCloseTo(0.5);
    const { container } = render(<Composition facets={facets} same={same} unit="cell" />);
    expect(container.querySelector("li")?.getAttribute("style")).toMatch(/--share: 50\.0%/);
    expect(screen.getByText("10x 3'")).toBeInTheDocument();
  });

  it("counts samples where the cells are not known", () => {
    const { facets } = studyFacets(SAMPLES, null, null, () => null, false);
    expect(facets.find((f) => f.name === "Tissue")!.parts.every((p) => p.cells === null && Math.abs(p.share - 1 / 3) < 1e-9)).toBe(true);
  });
});

describe("related studies", () => {
  it("lists them as rows that open the study", () => {
    const r = { gse_id: "GSE9", title: "Another study", organism_label: "Human", tissue_groups: ["Brain / CNS"], n_cells: 12000, n_done: 4, year: 2024, reason: "same tissue" } as unknown as RelatedStudy;
    render(
      <MemoryRouter>
        <RelatedStudies related={[r]} />
      </MemoryRouter>
    );
    expect(screen.getByRole("link", { name: /Another study/ })).toHaveAttribute("href", "/study/GSE9");
  });
});

describe("percent formatters", () => {
  it("reads a fraction and a value already in percent the same way", () => {
    expect(fmtPct(0.89387)).toBe("89.4%");
    expect(fmtPctPoints(89.387)).toBe("89.4%");
    expect(fmtPctPoints(null)).toBe("—");
    expect(fmtPctPoints(Number.NaN)).toBe("—");
  });
});
