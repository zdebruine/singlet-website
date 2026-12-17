import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpatialSection } from "@/components/study/SpatialSection";
import { scaleBar } from "@/components/study/SpatialSlide";
import { colorSpots, NO_VALUE } from "@/lib/spatial-color";
import { loadStudySlides, parseGeneExport, type SlideData } from "@/lib/spatial-data";
import { parseMemberTable, readMembers, tableSpan } from "@/lib/s1-object";
import { zipParts } from "@/lib/zip";
import { gzipSync } from "fflate";

const slide = (over: Partial<SlideData> = {}): SlideData => ({
  gsm: "GSM1", spatial: { gsm_id: "GSM1", positions: "grid", in_tissue_source: "singlet", files: [], scalefactors: null, note: null },
  spots: [
    { x: 0, y: 0, inTissue: true, umis: 10, cellType: "T cell", col: 0, genes: 8, mito: 2.5 },
    { x: 2, y: 0, inTissue: true, umis: 1000, cellType: "B cell", col: 1, genes: 400, mito: 10 },
    { x: 4, y: 0, inTissue: false, umis: 5, cellType: null, col: null, genes: null, mito: null },
  ],
  image: null, imageDeferred: false, spotRadius: 0.95, umPerUnit: 50, hasCellTypes: true, hasQuality: true, ...over,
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
  it("colors by a quality measure and draws high values on top", () => {
    const m = colorSpots(slide(), "mito", false);
    expect(m.range).toEqual([2.5, 10]);
    expect(m.unit).toBe("% mitochondrial");
    expect(m.points.map((p) => p.value)).toEqual(["2.5 % mitochondrial", "10 % mitochondrial"]);
  });
  it("colors by one gene through the matrix column, grey where a spot was not called", () => {
    const g = colorSpots(slide(), "gene", true, { name: "TG", counts: Float64Array.from([0, 7]) });
    expect(g.unit).toBe("TG counts per spot");
    expect(g.points.find((p) => p.x === 4)!.color).toBe(NO_VALUE);
    expect(g.points.at(-1)!.value).toBe("7 TG counts");
  });
  it("folds cell types past the palette into one legend row", () => {
    const spots = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 0, inTissue: true, umis: 1, cellType: `type ${i}`, col: i, genes: null, mito: null }));
    const c = colorSpots(slide({ spots }), "cell_type", false);
    expect(c.legend).toHaveLength(12);
    expect(c.legend.at(-1)!.label).toBe("9 more types");
  });
});

describe("scaleBar", () => {
  it("picks a round length of at most 120 px", () => {
    expect(scaleBar(5)).toEqual({ um: 500, px: 100 });
    expect(scaleBar(0.5)).toEqual({ um: 50, px: 100 });
    expect(scaleBar(0)).toBeNull();
  });
});

/** A .s1 object holding the given members, laid out as the format describes. */
function s1Object(members: Record<string, Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const names = Object.keys(members);
  const entries = names.map((n) => 2 + enc.encode(n).length + 50 + 2);
  const tableLen = entries.reduce((a, b) => a + b, 0);
  let off = 64 + tableLen;
  const total = off + names.reduce((a, n) => a + members[n].length, 0);
  const buf = new Uint8Array(total);
  const v = new DataView(buf.buffer);
  buf.set(enc.encode("SINGLET2"));
  v.setUint16(8, 1, true);
  v.setUint32(12, names.length, true);
  v.setUint32(16, 64, true);
  v.setUint32(24, tableLen, true);
  v.setUint32(32, total, true);
  let p = 64;
  for (const n of names) {
    const nb = enc.encode(n);
    v.setUint16(p, nb.length, true);
    buf.set(nb, p + 2);
    p += 2 + nb.length;
    v.setUint8(p, 3);
    v.setUint32(p + 2, off, true);
    v.setUint32(p + 10, members[n].length, true);
    v.setUint32(p + 18, members[n].length * 2, true);
    v.setUint32(p + 46, 2, true);
    buf.set(enc.encode("{}"), p + 50);
    p += 52;
    buf.set(members[n], off);
    off += members[n].length;
  }
  return buf;
}

describe("s1 member table", () => {
  const obj = s1Object({ "spatial_positions.tsv": new Uint8Array(30), cells: new Uint8Array(12) });
  it("reads names, offsets and lengths", () => {
    const t = tableSpan(obj);
    expect(t.n).toBe(2);
    const m = parseMemberTable(obj.subarray(t.off, t.off + t.len), t.n);
    expect(m["spatial_positions.tsv"]).toMatchObject({ kind: 3, len: 30, out_len: 60 });
    expect(m.cells.off).toBe(m["spatial_positions.tsv"].off + 30);
  });
  it("reads the table a second time when the first read was short", async () => {
    const range = vi.fn(async (o: number, l: number) => obj.slice(o, o + l));
    const m = await readMembers(range, 70);
    expect(range).toHaveBeenCalledTimes(2);
    expect(m.cells.len).toBe(12);
  });
  it("refuses other files", () => {
    expect(() => tableSpan(new Uint8Array(64))).toThrow(/magic/);
  });
});

describe("loadStudySlides", () => {
  it("finds Visium samples when the manifest lists members by name", async () => {
    const f = vi.fn(async (url: string) =>
      url.endsWith("/s1/m/GSE1.json")
        ? new Response(JSON.stringify({ samples: [
            { gsm: "GSM1", key: "s1/s/GSM1/a.s1", members: ["counts", "cells", "spatial_positions.tsv"] },
            { gsm: "GSM2", key: "s1/s/GSM2/b.s1", members: ["counts", "cells"] },
          ] }))
        : new Response(JSON.stringify({ samples: {} }))
    );
    const s = await loadStudySlides("GSE1", f as unknown as typeof fetch);
    expect(s.samples.map((x) => x.gsm)).toEqual(["GSM1"]);
    expect(s.samples[0].members).toBeNull();
  });
});

describe("parseGeneExport", () => {
  it("maps the matrix to spot columns by barcode", () => {
    const enc = new TextEncoder();
    const gz = (t: string) => gzipSync(enc.encode(t));
    const cat = (a: Uint8Array, b: Uint8Array) => { const c = new Uint8Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; };
    const parts = zipParts([
      { name: "g/features.tsv.gz", data: gz("ENSG00000042832\tTG\tGene Expression\n") },
      { name: "g/barcodes.tsv.gz", data: gz("GSM1_0\nGSM1_2\nGSM1_3\n") },
      // two gzip members, as the export writes the matrix: header, then entries
      { name: "g/matrix.mtx.gz", data: cat(gz("%%MatrixMarket matrix coordinate integer general\n1 3 2\n"), gz("1 2 5\n1 3 1\n")) },
    ]);
    const zip = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
    let o = 0;
    for (const p of parts) (zip.set(p, o), (o += p.length));
    const g = parseGeneExport(zip, "GSM1", 4, "tg");
    expect(g.gene).toBe("TG");
    expect(Array.from(g.counts)).toEqual([0, 0, 5, 1]);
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
    await waitFor(() => expect(screen.queryByText("On the tissue")).toBeNull());
  });
});
