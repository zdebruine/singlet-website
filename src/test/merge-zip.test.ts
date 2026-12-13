// @vitest-environment node
import { describe, expect, it } from "vitest";
import { gzipSync, gunzipSync, strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { mergeParts, mtxShifter } from "../lib/merge-zip";

// the export writes its gzip files as several members one after another (header, then the lines in blocks)
const members = (...texts: string[]) => {
  const gz = texts.map((t) => gzipSync(strToU8(t)));
  const out = new Uint8Array(gz.reduce((a, g) => a + g.length, 0));
  gz.reduce((o, g) => (out.set(g, o), o + g.length), 0);
  return out;
};

const part = (dir: string, cols: number, lines: string[], obsRows: string[], obsHead = "cell\tgsm\tcolumn", layer = "counts", organism = "Homo sapiens") =>
  new Blob([
    zipSync({
      [`${dir}/matrix.mtx.gz`]: members(`%%MatrixMarket matrix coordinate integer general\n%metadata_json: {}\n3 ${cols} ${lines.length}\n`, ...lines.map((l) => `${l}\n`)),
      [`${dir}/features.tsv.gz`]: gzipSync(strToU8("G1\tA\nG2\tB\nG3\tC\n")),
      [`${dir}/barcodes.tsv.gz`]: gzipSync(strToU8(obsRows.map((r) => r.split("\t")[0]).join("\n") + "\n")),
      [`${dir}/obs.tsv.gz`]: gzipSync(strToU8(`${obsHead}\n${obsRows.join("\n")}\n`)),
      [`${dir}/manifest.json`]: strToU8(JSON.stringify({ modality: layer, cells: cols, nnz: lines.length, genes: { n: 3, gene_space: "g" }, provenance: { sampling: { organism } } })),
    }),
  ]);

describe("one download file from many parts", () => {
  it("shifts each line's column, keeps rows and values, and drops the header", () => {
    const out: string[] = [];
    const sh = mtxShifter(100, (b) => out.push(strFromU8(b)));
    const text = "%%MatrixMarket x\n%c\n3 2 3\n1 1 5\n2 1 7\n3 2 1\n";
    sh.push(strToU8(text.slice(0, 17)));
    sh.push(strToU8(text.slice(17, 30)));
    sh.push(strToU8(text.slice(30)));
    sh.end();
    expect(out.join("")).toBe("1 101 5\n2 101 7\n3 102 1\n");
  });
  it("joins parts into one folder: matrix columns continue, obs and barcodes follow in order", async () => {
    const a = part("p1", 2, ["1 1 5", "3 2 1"], ["c1\tGSM1\t0", "c2\tGSM1\t1"]);
    const b = part("p2", 1, ["2 1 9"], ["c3\tGSM2\t4\tx"], "cell\tgsm\tcolumn\textra");
    const blob = await mergeParts([{ blob: a, layer: "counts" }, { blob: b, layer: "counts" }], "singlet_cells_x.zip");
    const z = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(z).sort()).toEqual(["singlet_cells_x/barcodes.tsv.gz", "singlet_cells_x/features.tsv.gz", "singlet_cells_x/manifest.json", "singlet_cells_x/matrix.mtx.gz", "singlet_cells_x/obs.tsv.gz"]);
    const mtx = strFromU8(gunzipSync(z["singlet_cells_x/matrix.mtx.gz"])).split("\n");
    expect(mtx[2]).toBe("3 3 3");
    expect(mtx.slice(3, 6)).toEqual(["1 1 5", "3 2 1", "2 3 9"]);
    expect(strFromU8(gunzipSync(z["singlet_cells_x/barcodes.tsv.gz"]))).toBe("c1\nc2\nc3\n");
    expect(strFromU8(gunzipSync(z["singlet_cells_x/obs.tsv.gz"]))).toBe("cell\tgsm\tcolumn\textra\nc1\tGSM1\t0\t\nc2\tGSM1\t1\t\nc3\tGSM2\t4\tx\n");
    const m = JSON.parse(strFromU8(z["singlet_cells_x/manifest.json"]));
    expect([m.cells, m.nnz, m.provenance.merged_from.parts]).toEqual([3, 3, 2]);
  });
  it("puts each layer (and species) in its own folder", async () => {
    const a = part("p1", 1, ["1 1 5"], ["c1\tGSM1\t0"]);
    const b = part("p2", 1, ["1 1 2"], ["c1\tGSM1\t0"], undefined, "spliced");
    const c = part("p3", 1, ["1 1 2"], ["m1\tGSM9\t0"], undefined, "counts", "Mus musculus");
    const blob = await mergeParts([{ blob: a, layer: "counts" }, { blob: b, layer: "spliced" }, { blob: c, layer: "counts" }], "s.zip");
    const dirs = new Set(Object.keys(unzipSync(new Uint8Array(await blob.arrayBuffer()))).map((k) => k.split("/").slice(0, -1).join("/")));
    expect([...dirs].sort()).toEqual(["s/counts_homo_sapiens", "s/counts_mus_musculus", "s/spliced_homo_sapiens"]);
  });
});
