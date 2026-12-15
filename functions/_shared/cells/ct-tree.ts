/**
 * The cell-type tree's parents without loops. A tree whose parents loop (A under B and B under A) hides both calls and everything
 * under them: a walk from the roots never reaches them. On 2026-12-15 "fibroblast" and "subepithelial intestinal fibroblast", and
 * "neuron" and "neuroendocrine cell", pointed at each other in the atlas, which left about 19M cells out of the search page's tree.
 */

/** The parents with every loop cut: the loop's most general member (the shortest label) becomes a root. */
export function acyclicParents(types: { label: string; parent: number }[]): Int32Array {
  const n = types.length;
  const p = Int32Array.from(types, (t, i) => (t.parent === i || t.parent < 0 || t.parent >= n ? -1 : t.parent));
  const state = new Uint8Array(n); // 0 not seen, 1 on the path being walked, 2 done
  for (let i = 0; i < n; i++) {
    const path: number[] = [];
    let k = i;
    while (k >= 0 && state[k] === 0) {
      state[k] = 1;
      path.push(k);
      k = p[k];
    }
    if (k >= 0 && state[k] === 1) {
      const loop = path.slice(path.indexOf(k));
      const top = loop.reduce((a, b) => (types[b].label.length < types[a].label.length ? b : a));
      p[top] = -1;
    }
    for (const j of path) state[j] = 2;
  }
  return p;
}
