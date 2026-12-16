import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpatialSection } from "@/components/study/SpatialSection";
import { colorSpots } from "@/lib/spatial-color";
import type { SlideData } from "@/lib/spatial-data";

const slide = (over: Partial<SlideData> = {}): SlideData => ({
  gsm: "GSM1", spatial: { gsm_id: "GSM1", positions: "grid", in_tissue_source: "singlet", files: [], scalefactors: null, note: null },
  spots: [
    { x: 0, y: 0, inTissue: true, umis: 10, cellType: "T cell" },
    { x: 2, y: 0, inTissue: true, umis: 1000, cellType: "B cell" },
    { x: 4, y: 0, inTissue: false, umis: 5, cellType: null },
  ],
  lowresScale: null, spotRadius: 0.95, imageUrl: null, hasCellTypes: true, ...over,
});

describe("colorSpots", () => {
  it("keeps tissue spots by default, all spots on request, and names the cell types in the legend", () => {
    const a = colorSpots(slide(), "cell_type", false);
    expect(a.points).toHaveLength(2);
    expect(a.legend.map((l) => l.label).sort()).toEqual(["B cell", "T cell"]);
    expect(colorSpots(slide(), "cell_type", true).points).toHaveLength(3);
  });
  it("colors by UMIs on a ramp with the range", () => {
    const u = colorSpots(slide(), "umis", false);
    expect(u.range).toEqual([10, 1000]);
    expect(u.points[0].color).not.toBe(u.points[1].color);
  });
});

describe("SpatialSection", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("fetches nothing until it is visible", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    render(<QueryClientProvider client={new QueryClient()}><SpatialSection gse="GSE1" /></QueryClientProvider>);
    expect(screen.getByText(/loads when this section is in view/)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(f).not.toHaveBeenCalled();
  });
  it("hides itself when the study has no Visium sample", async () => {
    vi.stubGlobal("IntersectionObserver", class { constructor(cb: (e: { isIntersecting: boolean }[]) => void) { cb([{ isIntersecting: true }]); } observe() {} disconnect() {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ samples: [{ gsm: "GSM1", key: "s1/s/GSM1/a.s1", members: { cells: { off: 0, len: 1 } } }] }))));
    render(<QueryClientProvider client={new QueryClient()}><SpatialSection gse="GSE1" /></QueryClientProvider>);
    await waitFor(() => expect(screen.queryByText("Spatial")).toBeNull());
  });
});
