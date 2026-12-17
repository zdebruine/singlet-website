/**
 * What the studies table says about a study besides its counts: the values of a field over the study's samples that are in the
 * selection, most cells first. One field at a time, so a column costs nothing until it is shown or sorted by.
 */
import { ageText, NONE, type Choices, type Cube } from "./cube";

/** Per study (local index), the labels of a field over its selected samples, most cells first. */
export function studyValues(cube: Cube, field: string, perSample: ArrayLike<number>, c?: Choices): Map<number, string[]> {
  const sums = new Map<number, Map<number, number>>();
  const add = (study: number, key: number, n: number) => {
    const m = sums.get(study) ?? sums.set(study, new Map()).get(study)!;
    m.set(key, (m.get(key) ?? 0) + n);
  };
  const study = cube.w.samples.study;
  if (field === "cell_type" || field === "sex" || field === "ancestry") {
    const col = field === "cell_type" ? cube.ct : field === "sex" ? cube.sex : cube.anc;
    const none = field === "cell_type" ? cube.w.cell_types.findIndex((t) => !t.id) : 0;
    const cut = (["cell_type", "sex", "ancestry"] as const).flatMap((f) => (c?.out[f]?.size ? [{ col: f === "cell_type" ? cube.ct : f === "sex" ? cube.sex : cube.anc, out: c.out[f] }] : []));
    for (let r = 0; r < cube.n; r++) {
      const i = cube.s[r];
      if (!(perSample[i] > 0) || col[r] === none || cut.some((x) => x.out.has(x.col[r]))) continue;
      add(study[i], col[r], cube.cells[r]);
    }
  } else {
    const codes = cube.sampleCodes[field];
    if (!codes) return new Map();
    for (let i = 0; i < perSample.length; i++) if (perSample[i] > 0) for (const k of codes[i]) if (k !== NONE) add(study[i], k, perSample[i]);
  }
  return new Map([...sums].map(([s, m]) => [s, [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([k]) => (field === "disease" && cube.label(field, k).startsWith("healthy donors") ? "healthy" : cube.label(field, k)))]));
}

/** Per study, the span of its selected donors' ages, in words and as a number to sort by. */
export function studyAges(cube: Cube, perSample: ArrayLike<number>): Map<number, { text: string; lo: number }> {
  const span = new Map<number, [number, number]>();
  for (let i = 0; i < perSample.length; i++) {
    const a = cube.ages[i];
    if (!(perSample[i] > 0) || Number.isNaN(a)) continue;
    const s = span.get(cube.w.samples.study[i]);
    span.set(cube.w.samples.study[i], s ? [Math.min(s[0], a), Math.max(s[1], a)] : [a, a]);
  }
  return new Map([...span].map(([g, [lo, hi]]) => [g, { text: lo === hi && lo >= 0 ? `${+lo.toFixed(1)} y` : ageText([lo, hi]), lo }]));
}

/** Per study, the median genes per cell of its selected samples, averaged by their cells. */
export function studyGenes(cube: Cube, perSample: ArrayLike<number>): Map<number, number> {
  const col = (cube.w.samples.genes ?? []) as (number | null)[];
  const sum = new Map<number, [number, number]>();
  for (let i = 0; i < perSample.length; i++) {
    const g = Number(col[i]);
    if (!(perSample[i] > 0) || !(g > 0)) continue;
    const s = sum.get(cube.w.samples.study[i]) ?? [0, 0];
    sum.set(cube.w.samples.study[i], [s[0] + g * perSample[i], s[1] + perSample[i]]);
  }
  return new Map([...sum].map(([s, [a, b]]) => [s, a / b]));
}

/** Samples and cells per study. */
export function perStudy(cube: Cube, perSample: ArrayLike<number>): { samples: Uint32Array; cells: Float64Array } {
  const samples = new Uint32Array(cube.nStudies);
  const cells = new Float64Array(cube.nStudies);
  for (let i = 0; i < perSample.length; i++)
    if (perSample[i] > 0) {
      samples[cube.w.samples.study[i]]++;
      cells[cube.w.samples.study[i]] += perSample[i];
    }
  return { samples, cells };
}
