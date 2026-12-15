import { describe, expect, it } from "vitest";
import { acyclicParents } from "../../functions/_shared/cells/ct-tree";
import { snapshotView, type Snapshot } from "@/lib/atlas-snapshot";
import raw from "@/generated/atlas-snapshot.json";

describe("the cell-type tree", () => {
  it("cuts a loop at its most general member", () => {
    const types = [
      { label: "stromal cell", parent: -1 },
      { label: "fibroblast", parent: 2 },
      { label: "subepithelial intestinal fibroblast", parent: 1 },
      { label: "myofibroblast cell", parent: 1 },
    ];
    expect(Array.from(acyclicParents(types))).toEqual([-1, -1, 1, 1]);
  });

  it("keeps a tree without loops as it is", () => {
    const types = [
      { label: "hematopoietic cell", parent: 0 },
      { label: "lymphocyte", parent: 0 },
      { label: "T cell", parent: 1 },
    ];
    expect(Array.from(acyclicParents(types))).toEqual([-1, 0, 1]);
  });

  it("reaches every called cell type from the roots, so the tree counts every cell", () => {
    const s = raw as unknown as Snapshot;
    const { tree } = snapshotView(s);
    const seen = new Set<number>();
    const walk = (k: number) => {
      for (const c of tree.ctKids.get(k) ?? []) {
        seen.add(c);
        walk(c);
      }
    };
    walk(-1);
    expect(seen.size).toBe(s.cell_types.length);
    const reached = [...seen].reduce((n, i) => n + s.ctOwn[i], 0);
    expect(reached).toBe(s.ctOwn.reduce((a, b) => a + b, 0));
  });
});
