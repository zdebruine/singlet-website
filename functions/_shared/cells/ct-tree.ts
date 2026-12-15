/**
 * The cell-type tree's parents, and without loops. A tree whose parents loop (A under B and B under A) hides both calls and everything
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

/**
 * Each call's parent: its nearest ancestor among the other calls (the candidate with the most ancestors of its own). The index has
 * listed two calls as each other's ancestor; of such a pair the parent is the one more calls list as an ancestor (the more general:
 * "fibroblast" over "subepithelial intestinal fibroblast"), then the one with fewer ancestors. Any loop left is cut.
 */
export function nearestParents(entries: ({ id: string | null; label: string; anc?: string[] } | undefined)[]): Int32Array {
  const local = new Map<string, number>();
  entries.forEach((e, i) => e?.id && local.set(e.id, i));
  const listed = new Map<string, number>();
  for (const e of entries) for (const a of new Set(e?.anc ?? [])) if (local.has(a) && a !== e?.id) listed.set(a, (listed.get(a) ?? 0) + 1);
  const parent = entries.map((e) => {
    let best = -1;
    let bestDepth = -1;
    for (const a of e?.anc ?? []) {
      const j = local.get(a);
      const p = j === undefined ? undefined : entries[j];
      if (j === undefined || p === e) continue;
      if (e?.id && p?.anc?.includes(e.id)) {
        const mine = listed.get(e.id) ?? 0;
        const theirs = listed.get(a) ?? 0;
        if (theirs < mine || (theirs === mine && (p.anc?.length ?? 0) >= (e.anc?.length ?? 0))) continue;
      }
      const d = p?.anc?.length ?? 0;
      if (d > bestDepth) {
        best = j;
        bestDepth = d;
      }
    }
    return best;
  });
  return acyclicParents(entries.map((e, i) => ({ label: e?.label ?? "unknown", parent: parent[i] })));
}
