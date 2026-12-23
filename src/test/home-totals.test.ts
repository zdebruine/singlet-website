import { describe, expect, it } from "vitest";
import { compact, millions, roundMillions, whole, fillHomeTotals, builtTotals } from "../../functions/_shared/home-totals";
import { fmtCompact, fmtInt } from "@/lib/catalog-display";

const page = (c: number, s: number, st: number) =>
  `<html><head><script type="application/json" id="atlas-stats">${JSON.stringify({ cells_in_files: c, samples_in_files: s, studies_with_files: st })}</script></head><body>` +
  `<dd><span>${fmtCompact(c)}</span></dd><dd><span>${fmtInt(st)}</span></dd><dd><span>${fmtInt(s)}</span></dd><p>${fmtInt(s)} samples</p></body></html>`;

describe("home page totals", () => {
  it("formats as the app does", () => {
    for (const n of [0, 999, 1234, 9876, 12345, 149_400_000, 155_329_221, 1_000_000_000, 22_790]) {
      expect(compact(n)).toBe(fmtCompact(n));
      expect(whole(n)).toBe(fmtInt(n));
    }
  });

  it("swaps the built totals for live ones in the text and in the script", () => {
    const out = fillHomeTotals(page(149_400_000, 21_876, 3_040), { cells_in_files: 155_329_221, samples_in_files: 22_790, studies_with_files: 3_094 });
    expect(out).toBe(page(155_329_221, 22_790, 3_094).replace("<p>22,790 samples</p>", "<p>21,876 samples</p>"));
    expect(builtTotals(out)?.cells_in_files).toBe(155_329_221);
  });

  it("swaps the cell count as the home page writes it, so the app's first draw matches the HTML", () => {
    const html = (c: number) => `<script type="application/json" id="atlas-stats">${JSON.stringify({ cells_in_files: c, samples_in_files: 1500, studies_with_files: 300 })}</script><dd><span>${millions(c)}</span></dd>`;
    expect(millions(158_921_345)).toBe("158.9M");
    expect(fillHomeTotals(html(158_921_345), { cells_in_files: 162_722_942, samples_in_files: 1500, studies_with_files: 300 })).toBe(html(162_722_942));
  });

  it("swaps the hero sentence's whole-million count", () => {
    const html = (c: number) => `<script type="application/json" id="atlas-stats">${JSON.stringify({ cells_in_files: c, samples_in_files: 1500, studies_with_files: 300 })}</script><p>an open atlas of <!-- -->${roundMillions(c)}<!-- --> human cells</p>`;
    expect(roundMillions(187_100_000)).toBe("187 million");
    expect(fillHomeTotals(html(187_100_000), { cells_in_files: 193_064_840, samples_in_files: 1500, studies_with_files: 300 })).toBe(html(193_064_840));
  });

  it("leaves a page without totals, or bad live values, as it is", () => {
    expect(fillHomeTotals("<html></html>", { cells_in_files: 1, samples_in_files: 1, studies_with_files: 1 })).toBe("<html></html>");
    const p = page(149_400_000, 21_876, 3_040);
    expect(fillHomeTotals(p, { cells_in_files: 149_400_000, samples_in_files: 21_876, studies_with_files: 3_040 })).toBe(p);
  });
});
