// The comparison panel's study design (components/search/ContrastDesign.tsx): every control a group has, best first and the best one
// selected, with a plain reason, its caveats and counts; donor pairing, including its "not available" state across studies.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContrastDesign } from "../components/search/ContrastDesign";
import type { ContrastResult } from "../integrations/api/cells";
import type { Group } from "../lib/groups";

afterEach(() => vi.unstubAllGlobals());

const VEHICLE = { field: "perturbation_role", any: ["mock control", "untreated control", "vehicle control"] };
const DONORS = { and: [{ field: "donor_id", any: ["GSE10/D1"] }, { not: { field: "perturbation_agent", any: ["CHEBI:41879"] } }] };
const HEALTHY = { field: "donor_status", any: ["healthy"] };
const CROSS = { available: false as const, status: "unavailable" as const, reason: "A donor recorded in one study cannot be recognised in another.", requires: "A donor-identity key." };

const confound = (id: "study" | "vehicle_exposure" | "donor_pool" | "donor_status_unreliable", severity: "high" | "medium" | "low" = "medium") => ({ id, severity, note: `${id} note` });

function result(over: Partial<ContrastResult> = {}): ContrastResult {
  return {
    groups: [
      { name: "A", where: { field: "perturbation_agent", any: ["CHEBI:41879"] }, cells: 300, samples: 3, studies: 3 },
      { name: "B", where: VEHICLE, cells: 400, samples: 4, studies: 3 },
    ],
    design: "within",
    within_study: { studies: 3, a: { cells: 300, samples: 3 }, b: { cells: 400, samples: 4 }, rows: [], where: null },
    between_study: { a_only_studies: 0, b_only_studies: 0, a: { cells: 0, samples: 0 }, b: { cells: 0, samples: 0 }, rows: [] },
    overlap: { samples: 0 },
    suggested_control: { tier: 3, tier_name: "modality-matched vehicle or non-targeting guide", where: VEHICLE, why: "vehicle, untreated and mock controls", confounds: [confound("vehicle_exposure", "low")] },
    matched_control: null,
    controls: [
      { rank: 1, tier: 3, tier_name: "modality-matched vehicle or non-targeting guide", where: VEHICLE, why: "vehicle, untreated and mock controls", confounds: [confound("vehicle_exposure", "low")], cells: 400, samples: 4, donors: 2, studies: 3, design: "within", shared_studies: 3 },
      { rank: 2, tier: 4, tier_name: "same donor, other arm", where: DONORS, why: "the same donors' other samples, in the same study", confounds: [], cells: 200, samples: 2, donors: 1, studies: 1, design: "mixed", shared_studies: 1 },
      { rank: 3, tier: 5, tier_name: "healthy donors, everything else equal", where: HEALTHY, why: "healthy donors with everything else the same", confounds: [confound("donor_pool"), confound("study", "high")], cells: 100, samples: 1, donors: 0, studies: 1, design: "between", shared_studies: 0 },
      { rank: 4, tier: 6, tier_name: "adjacent normal", where: { field: "tumor_sample_type", any: ["adjacent normal"] }, why: "adjacent normal tissue", confounds: [confound("donor_status_unreliable")], cells: 0, samples: 0, donors: 0, studies: 0, design: "empty", shared_studies: 0 },
    ],
    confounds: [confound("vehicle_exposure", "low")],
    donor_pairing: {
      within_study: {
        available: true,
        donors: 1,
        studies: 1,
        samples: { a: 1, b: 1 },
        coverage: { a_samples: 3, a_samples_with_donor: 1 },
        where: { a: { and: [{ field: "perturbation_agent", any: ["CHEBI:41879"] }, { field: "donor_id", any: ["GSE10/D1"] }] }, b: { and: [VEHICLE, { field: "donor_id", any: ["GSE10/D1"] }] } },
        note: "1 donor recorded by the authors has samples in both groups (1 study); compare each donor with itself.",
      },
      cross_study: CROSS,
    },
    curated: [],
    differences: [],
    notes: ["Group b was suggested: vehicle, untreated and mock controls.", "3 other controls are listed in `controls`, weaker by tier."],
    ...over,
  };
}

function answer(status: number, body: unknown) {
  const calls: { a: unknown; b: unknown }[] = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body ?? "{}")));
    return { ok: status === 200, status, json: async () => body };
  });
  return calls;
}

const group = (name: string, where: unknown): Group => ({ id: name, name, where, cells: 0 });

function panel(groups: Group[]) {
  const onAdd = vi.fn();
  const onSet = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ContrastDesign groups={groups} onAdd={onAdd} onSet={onSet} />
    </QueryClientProvider>,
  );
  return { onAdd, onSet };
}

const DEX = group("Dexamethasone", { perturbation_agent: "dexamethasone" });

describe("ContrastDesign, one group", () => {
  it("lists every control best first with the best one selected, each with a reason, counts and caveats", async () => {
    answer(200, result());
    panel([DEX]);
    const set = await screen.findByRole("group", { name: "Controls for Dexamethasone" });
    const radios = within(set).getAllByRole("radio");
    expect(radios).toHaveLength(4);
    expect(radios[0]).toBeChecked();
    expect(radios.slice(1).every((r) => !(r as HTMLInputElement).checked)).toBe(true);
    // the order is the API's
    const labels = radios.map((r) => r.closest("label")!.textContent!);
    expect(labels[0]).toMatch(/^Vehicle, untreated and mock controls/);
    expect(labels[1]).toMatch(/^The same donors' other samples/);
    expect(labels[0]).toMatch(/best match/);
    expect(labels[0]).toMatch(/Handled the same way, without the active agent/);
    expect(labels[0]).toMatch(/400 cells · 4 samples · 2 donors · 3 studies/);
    expect(labels[0]).toMatch(/Same studies as Dexamethasone/);
    expect(labels[0]).toMatch(/Vehicle exposure/);
    expect(labels[1]).toMatch(/Each donor is compared with themselves/);
    expect(labels[1]).toMatch(/Shares one study with Dexamethasone/);
    expect(labels[2]).toMatch(/no donors recorded/);
    expect(labels[2]).toMatch(/Different donors/);
    expect(labels[2]).toMatch(/Different studies/);
    expect(labels[2]).toMatch(/No study in common with Dexamethasone/);
    // a control with no cells says so and cannot be picked
    expect(labels[3]).toMatch(/No cells in the catalog/);
    expect(radios[3]).toBeDisabled();
  });

  it("adds the selected control: the best by default, another once picked", async () => {
    answer(200, result());
    const { onAdd } = panel([DEX]);
    const add = await screen.findByRole("button", { name: "Add this control" });
    fireEvent.click(add);
    expect(onAdd).toHaveBeenLastCalledWith({ name: "Control", where: VEHICLE });
    fireEvent.click(screen.getAllByRole("radio")[2]);
    expect(screen.getAllByRole("radio")[2]).toBeChecked();
    fireEvent.click(add);
    expect(onAdd).toHaveBeenLastCalledWith({ name: "Control", where: HEALTHY });
  });

  it("shows donor pairing within a study and says it is not available across studies", async () => {
    answer(200, result());
    const { onSet } = panel([DEX]);
    expect(await screen.findByText(/1 donor has samples in both Dexamethasone and the best control/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep only this donor" }));
    const pw = result().donor_pairing.within_study.where!;
    expect(onSet).toHaveBeenCalledWith([{ name: "Dexamethasone", where: pw.a }, { name: "Control", where: pw.b }]);
    expect(screen.getByText(/Across studies: not available/)).toBeInTheDocument();
  });

  it("says how many samples record a donor when no donor is on both sides", async () => {
    const r = result();
    r.donor_pairing.within_study = { ...r.donor_pairing.within_study, available: false, donors: 0, studies: 0, where: null, coverage: { a_samples: 12, a_samples_with_donor: 3 } };
    answer(200, r);
    panel([DEX]);
    expect(await screen.findByText(/No donor has samples in both Dexamethasone and the best control/)).toBeInTheDocument();
    expect(screen.getByText(/3 of 12 samples in Dexamethasone record a donor/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Keep only/ })).toBeNull();
    expect(screen.getByText(/Across studies: not available/)).toBeInTheDocument();
  });

  it("keeps internal terms out of what it shows", async () => {
    answer(200, result());
    panel([DEX]);
    await screen.findByRole("group", { name: "Controls for Dexamethasone" });
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/\btier\b|tier_name|vehicle_exposure|donor_pool|donor_status_unreliable|\bG\d{1,2}\b|`controls`|Group b was suggested/i);
    expect(text).not.toMatch(/modality-matched|declared reference arm/);
  });

  it("asks for a second group when the first has no natural control, and offers a retry when the service fails", async () => {
    answer(400, { error: "bad_query", message: "Group `b` is missing and group `a` names nothing with a natural control." });
    panel([group("Liver", { tissue_general: "liver" })]);
    expect(await screen.findByText(/Nothing in Liver has a natural control. Add a second group to compare./)).toBeInTheDocument();
    expect(screen.queryByText(/not available right now/)).toBeNull();
  });

  it("says so when the group has no cells, rather than offering empty controls", async () => {
    const r = result();
    r.groups[0] = { ...r.groups[0], cells: 0, samples: 0, studies: 0 };
    r.controls = r.controls.map((c) => ({ ...c, cells: 0, samples: 0, donors: 0, studies: 0, design: "empty" as const }));
    answer(200, r);
    panel([DEX]);
    expect(await screen.findByText(/Dexamethasone has no cells/)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByText(/Same donor in both groups/)).toBeNull();
  });

  it("offers a retry when the service fails", async () => {
    answer(503, { error: "unavailable", message: "Cell search could not answer right now." });
    panel([DEX]);
    expect(await screen.findByText(/The design check is not available right now/)).toBeInTheDocument();
    answer(200, result());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("group", { name: "Controls for Dexamethasone" });
  });
});

describe("ContrastDesign, two groups", () => {
  const VEH = group("Vehicle", VEHICLE);
  const two = () =>
    result({
      suggested_control: null,
      confounds: [],
      controls: result().controls.slice(1),
      notes: [],
    });

  it("folds the other controls away and swaps one in for the second group", async () => {
    const calls = answer(200, two());
    const { onSet } = panel([DEX, VEH, group("Third", { sex: "female" })]);
    const toggle = await screen.findByRole("button", { name: /Show other controls for Dexamethasone \(3\)/ });
    expect(calls[0].b).toEqual(VEHICLE);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Each donor is compared with themselves/)).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Each donor is compared with themselves/)).toBeInTheDocument();
    const use = screen.getAllByRole("button", { name: /^Use .* as Vehicle$/ });
    expect(use).toHaveLength(3);
    expect(use[2]).toBeDisabled();
    fireEvent.click(use[1]);
    expect(onSet).toHaveBeenCalledWith([
      { name: "Dexamethasone", where: DEX.where },
      { name: "Vehicle", where: HEALTHY },
      { name: "Third", where: { sex: "female" } },
    ]);
  });

  it("shows donor pairing between the two groups by name", async () => {
    answer(200, two());
    panel([DEX, VEH]);
    expect(await screen.findByText(/1 donor has samples in both Dexamethasone and Vehicle \(one study\)/)).toBeInTheDocument();
    expect(screen.getByText(/Across studies: not available/)).toBeInTheDocument();
  });

  it("names the fields a matched control adds against the group as the server read it, and lists it once", async () => {
    const r = two();
    const read = { and: [{ field: "donor_status", any: ["healthy"] }, { field: "tissue_general", any: ["UBERON:0002048"] }] };
    r.groups[1] = { ...r.groups[1], where: read };
    r.matched_control = { where: { and: [...read.and, { field: "assay", any: ["EFO:0009922"] }] }, why: "group b limited to the assay most of group a has" };
    r.controls = [{ ...r.controls[0], rank: 1, tier: 7, tier_name: "cross-study covariate match", where: r.matched_control.where, why: r.matched_control.why, confounds: [confound("study", "high")] }];
    answer(200, r);
    // the group as kept is in flat form: its fields are still not counted as added
    panel([DEX, group("Healthy lung", { donor_status: "healthy", tissue_general: "lung" })]);
    expect(await screen.findByText(/Healthy lung can be limited to the assay most of Dexamethasone has/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Show other controls/ })).toBeNull();
  });

  it("names a matched control by the fields it adds", async () => {
    const r = two();
    const m = { and: [VEHICLE, { field: "tissue_general", any: ["UBERON:0002048"] }] };
    r.controls = [...r.controls, { ...r.controls[0], rank: 4, tier: 7, tier_name: "cross-study covariate match", where: m, why: "group b limited to the tissue general most of group a has", confounds: [confound("study", "high")] }];
    answer(200, r);
    panel([DEX, VEH]);
    fireEvent.click(await screen.findByRole("button", { name: /Show other controls/ }));
    expect(screen.getByText(/^Matched on organ/)).toBeInTheDocument();
    expect(screen.queryByText(/group b limited/)).toBeNull();
    // the API rates a matched control's study caveat high; the chip follows where the control sits (it shares one study here)
    const item = screen.getByText(/^Matched on organ/).closest("li")!;
    expect(item.textContent).toMatch(/Partly different studies/);
  });
});
