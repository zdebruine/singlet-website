import SNAP from "@/generated/home-snapshot.json";
import { TAB_BASE, type HomeSnapshot, type TabOption } from "@/lib/home-snapshot";

// Every sample of the atlas, as the two figures with controls read it (src/lib/home-snapshot.ts packs it at build): one small
// number per sample for each label. A control keeps a set of a label's values; a sample is in the selection when every control
// keeps its value. Both figures count from this one table, so a number under several controls is a true joint count.

export const snap = SNAP as unknown as HomeSnapshot;
const tab = snap.tab;

const codes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) - TAB_BASE);

export type DimKey = "age" | "sex" | "anc" | "src" | "susp";
export interface Dim {
  key: DimKey;
  title: string;
  /** the search page's name for this label in an address */
  param: string;
  options: TabOption[];
  of: Uint8Array;
}

const pretty = (o: TabOption): TabOption => (o.label === "na" ? { ...o, label: "not applicable" } : o);
export const DIMS: Record<DimKey, Dim> = {
  age: { key: "age", title: "Donor age", param: "age", options: [{ label: "not stated", tokens: [] }, ...tab.ages.map((a) => ({ label: a.label, tokens: [] }))], of: codes(tab.age) },
  sex: { key: "sex", title: "Sex, from reads", param: "sex", options: tab.sexes, of: codes(tab.sex) },
  anc: { key: "anc", title: "Ancestry, from reads", param: "ancestry", options: tab.ancs, of: codes(tab.anc) },
  src: { key: "src", title: "Sample source", param: "sample_source", options: tab.srcs, of: codes(tab.src) },
  susp: { key: "susp", title: "Cells or nuclei", param: "suspension_type", options: tab.susps.map(pretty), of: codes(tab.susp) },
};
export const N = tab.n;
/** Each sample's study, counted from 0. */
export const STUDY = (() => {
  const out = new Uint16Array(N);
  let k = 0;
  tab.runs.forEach((n, st) => {
    for (let j = 0; j < n; j++) out[k++] = st;
  });
  return out;
})();
export const N_STUDIES = tab.runs.length;
/** Each sample's conditions: places in the network's nodes. */
export const COND: Uint8Array[] = tab.cond.split(" ").map(codes);

/** What each control keeps: for a label, whether each of its values is kept. */
export type Kept = Record<DimKey, boolean[]>;
export const keepAll = (): Kept => Object.fromEntries((Object.keys(DIMS) as DimKey[]).map((k) => [k, DIMS[k].options.map(() => true)])) as Kept;
export const allKept = (kept: Kept, keys: DimKey[]) => keys.every((k) => kept[k].every(Boolean));

/**
 * Count under the controls `keys`. `pass(i)`: any further test a sample must meet (the network's chosen conditions). Returns the
 * samples in the selection, and for each control the samples each of its values has under the other controls, which is what
 * choosing that value would give.
 */
export function count(kept: Kept, keys: DimKey[], pass?: (i: number) => boolean) {
  const per = Object.fromEntries(keys.map((k) => [k, new Array<number>(DIMS[k].options.length).fill(0)])) as Record<DimKey, number[]>;
  const inSel = new Uint8Array(N);
  let n = 0;
  for (let i = 0; i < N; i++) {
    if (pass && !pass(i)) continue;
    let failed: DimKey | null = null;
    let fails = 0;
    for (const k of keys)
      if (!kept[k][DIMS[k].of[i]]) {
        failed = k;
        if (++fails > 1) break;
      }
    if (fails > 1) continue;
    if (fails === 1) per[failed!][DIMS[failed!].of[i]]++;
    else {
      n++;
      inSel[i] = 1;
      for (const k of keys) per[k][DIMS[k].of[i]]++;
    }
  }
  return { n, per, inSel };
}

/** The controls as the search page's address states them: a label is named only when some of its values are left out. */
export function linkParams(kept: Kept, keys: DimKey[]): URLSearchParams {
  const p = new URLSearchParams({ f: "1" });
  for (const k of keys) {
    const on = kept[k];
    if (on.every(Boolean)) continue;
    if (k === "age") {
      // the ages kept, as one span from the youngest to the oldest; "not stated" kept or left out
      const bins = tab.ages.filter((_, j) => on[j + 1]);
      if (bins.length) p.set("age", `${bins[0].lo}_${bins[bins.length - 1].hi >= 200 ? 200 : bins[bins.length - 1].hi - 0.0001}`);
      if (!on[0] && bins.length) p.set("no_age", "0");
      continue;
    }
    p.set(DIMS[k].param, DIMS[k].options.flatMap((o, j) => (on[j] ? o.tokens : [])).join("*"));
  }
  return p;
}

/** One control: a label's values as plain checkboxes, each with the samples or studies it would give. */
export function Checks({ dim, kept, counts, unit, onChange }: { dim: Dim; kept: boolean[]; counts: number[]; unit: string; onChange: (next: boolean[]) => void }) {
  const all = kept.every(Boolean);
  return (
    <fieldset className="hk">
      <legend>
        {dim.title}
        <button type="button" className="lnk" onClick={() => onChange(kept.map(() => !all))}>
          {all ? "none" : "all"}
        </button>
      </legend>
      {dim.options.map((o, j) => (
        <label key={o.label} className={kept[j] ? "" : "off"}>
          <input type="checkbox" checked={kept[j]} onChange={() => onChange(kept.map((v, i) => (i === j ? !v : v)))} />
          <span>{o.label}</span>
          <em aria-label={`${counts[j].toLocaleString("en-US")} ${unit}`}>{counts[j].toLocaleString("en-US")}</em>
        </label>
      ))}
    </fieldset>
  );
}
