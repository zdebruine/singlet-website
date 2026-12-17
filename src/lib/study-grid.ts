/**
 * The study page's design figure: one column per sample, ordered by the factor the study is about, and one row per thing the record
 * states. Every row is a list of runs (consecutive samples with the same value), so a study of eight samples and one of eight hundred
 * draw the same way. Factors come from the curated design, or from the GEO characteristics when a study has none. Pure.
 */
import type { Condition, GsmRow } from "@/integrations/api/types";
import type { StudyDesignView } from "../../functions/_shared/design-view";
import { protocolLabel } from "./catalog-display";
import { contrastKind, contrastRows } from "./study-contrasts";

export interface GridLevel {
  name: string;
  reference: boolean;
  gsms: string[];
}
export interface GridFactor {
  name: string;
  levels: GridLevel[];
}
export interface Run {
  from: number;
  /** exclusive */
  to: number;
  /** null: the record does not say */
  value: string | null;
  /** the level's place in its factor (colors); -1 when the value is null */
  level: number;
}
export interface GridRow {
  label: string;
  runs: Run[];
  /** every sample has the same stated value */
  constant: boolean;
}
export interface StudyGrid {
  /** sample accessions in drawing order */
  columns: string[];
  /** the factor the columns are grouped by, or null when nothing varies */
  main: GridFactor | null;
  /** the rows of the other factors and of what each sample states; the main factor's row comes first */
  rows: GridRow[];
  /** sample facts no sample states */
  missing: string[];
  curated: boolean;
}

const MAX_ROWS = 5;
const num = (g: string) => Number(g.replace(/\D/g, "")) || 0;
const characteristic = (s: GsmRow, re: RegExp) => Object.entries(s.characteristics ?? {}).find(([k, v]) => re.test(k.trim()) && v?.trim())?.[1]?.trim() ?? null;
const SEX = /^(sex|gender)$/i;
const AGE = /^(donor |patient |subject )?age( ?\(.*\))?$/i;
const DONOR = /^(donor|patient|subject|individual|participant)( ?(id|number|no\.?))?$/i;
const TISSUE = /^(tissue|organ|tissue type|source tissue)$/i;
/** A characteristic that describes the sample rather than what was compared. */
const DESCRIBES = /^(sex|gender|.*\bage\b.*|donor.*|patient.*|subject.*|individual.*|batch.*|.*\bid\b|sample.*|library.*|tissue|organ|cell type|strain.*|molecule.*)$/i;

const sexOf = (s: GsmRow) => {
  const v = s.sex ?? characteristic(s, SEX);
  if (!v) return null;
  return /^f(emale)?$/i.test(v) ? "female" : /^m(ale)?$/i.test(v) ? "male" : v.toLowerCase();
};
const FACTS: { label: string; of: (s: GsmRow) => string | null; skip: RegExp }[] = [
  { label: "Tissue", of: (s) => characteristic(s, TISSUE) ?? s.tissue ?? s.tissue_group ?? null, skip: /tissue|site|region|organ/i },
  { label: "Assay", of: (s) => (s.protocol ? protocolLabel(s.protocol) : null), skip: /assay|chemistr|technolog|platform/i },
  { label: "Sex", of: sexOf, skip: /^(sex|gender)$/i },
  { label: "Age", of: (s) => characteristic(s, AGE), skip: /\bage\b/i },
];

/** The factors a study varies, as the curated design has them, the one it is about first. Levels keep only the samples given. */
export function curatedFactors(design: StudyDesignView, inFile: Set<string>): GridFactor[] {
  const rows = contrastRows(design, inFile);
  const first = rows.find((r) => r.kind === "biological") ?? rows[0];
  // the reference is what the levels say, or else the side the comparisons are made against
  const against = new Set([...design.comparisons, ...design.weaker].flatMap((c) => (c.reference_level ? [c.reference_level] : [])));
  const named = (l: { label: string; standard: string }) => !!first && [l.label, l.standard].includes(first.reference.name);
  const order = (name: string, type: string) => (first && name === first.factor ? -1 : { biological: 0, descriptive: 1, technical: 2 }[contrastKind({ factor: name, factor_type: type })]);
  return design.factors
    .map((f) => ({
      at: order(f.name, f.type),
      name: f.name,
      levels: f.levels
        .map((l) => ({ name: l.standard || l.label, reference: l.role === "reference" || (!f.levels.some((x) => x.role === "reference") && (against.size === 1 || f.name !== first?.factor ? against.has(l.id) : named(l))), gsms: l.gsms.filter((g) => inFile.has(g)) }))
        .filter((l) => l.gsms.length)
        .sort((a, b) => Number(b.reference) - Number(a.reference)),
    }))
    .filter((f) => f.levels.length > 1)
    .sort((a, b) => a.at - b.at)
    .map(({ name, levels }) => ({ name, levels }));
}

/** The same from the GEO characteristics: keys that take two to eight values and cover most samples. */
export function depositedFactors(conditions: Condition[], samples: GsmRow[]): GridFactor[] {
  const out: (GridFactor & { describes: boolean })[] = [];
  for (const c of conditions) {
    const by = new Map<string, GridLevel>();
    let stated = 0;
    for (const s of samples) {
      const v = s.characteristics?.[c.key]?.trim();
      if (!v) continue;
      stated++;
      const k = v.toLowerCase();
      if (!by.has(k)) by.set(k, { name: v, reference: /^(controls?|healthy( control| donor)?|normal|wt|wild[ -]?type|untreated|vehicle|no|none|bl|baseline|pre|before|day ?0|d0|0 ?h)$/i.test(v), gsms: [] });
      by.get(k)!.gsms.push(s.gsm_id);
    }
    if (by.size < 2 || by.size > 8 || (by.size === stated && stated > 2) || stated < samples.length / 2) continue;
    out.push({ name: c.key, levels: [...by.values()].sort((a, b) => Number(b.reference) - Number(a.reference)), describes: DESCRIBES.test(c.key.trim()) });
  }
  return out.sort((a, b) => Number(a.describes) - Number(b.describes)).map(({ name, levels }) => ({ name, levels }));
}

function runsOf(columns: string[], valueOf: (g: string) => { value: string | null; level: number }): Run[] {
  const runs: Run[] = [];
  columns.forEach((g, i) => {
    const v = valueOf(g);
    const last = runs[runs.length - 1];
    if (last && last.value?.toLowerCase() === v.value?.toLowerCase() && last.level === v.level) last.to = i + 1;
    else runs.push({ from: i, to: i + 1, ...v });
  });
  return runs;
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function studyGrid(samples: GsmRow[], design: StudyDesignView | null | undefined, conditions: Condition[]): StudyGrid {
  const inFile = new Set(samples.map((s) => s.gsm_id));
  const curated = !!design && design.tier !== "unresolved" && design.factors.length > 0;
  const factors = (curated ? curatedFactors(design!, inFile) : depositedFactors(conditions, samples)).slice(0, MAX_ROWS);
  const at = factors.map((f) => {
    const m = new Map<string, number>();
    f.levels.forEach((l, i) => l.gsms.forEach((g) => m.set(g, m.has(g) ? -2 : i)));
    return m;
  });
  const facts = FACTS.map((f) => ({ ...f, by: new Map(samples.map((s) => [s.gsm_id, f.of(s)])) }));
  const place = (g: string, k: number) => {
    const v = at[k].get(g);
    return v === undefined ? 1e6 : v === -2 ? 1e5 : v;
  };
  const columns = [...inFile].sort((a, b) => {
    for (let k = 0; k < factors.length; k++) if (place(a, k) !== place(b, k)) return place(a, k) - place(b, k);
    for (const f of facts) {
      const c = (f.by.get(a) ?? "￿").localeCompare(f.by.get(b) ?? "￿", undefined, { numeric: true });
      if (c) return c;
    }
    return num(a) - num(b);
  });
  const rows: GridRow[] = factors.map((f, k) => ({
    label: sentence(f.name),
    constant: false,
    runs: runsOf(columns, (g) => {
      const l = at[k].get(g);
      if (l === undefined) return { value: null, level: -1 };
      if (l === -2) return { value: f.levels.filter((x) => x.gsms.includes(g)).map((x) => x.name).join(" + "), level: f.levels.length };
      return { value: f.levels[l].name, level: l };
    }),
  }));
  const missing: string[] = [];
  for (const f of facts) {
    if (factors.some((x) => f.skip.test(x.name))) continue;
    if (![...f.by.values()].some(Boolean)) {
      missing.push(f.label.toLowerCase());
      continue;
    }
    const levels = [...new Set([...f.by.values()].map((v) => v?.toLowerCase()))].filter(Boolean) as string[];
    const runs = runsOf(columns, (g) => {
      const v = f.by.get(g) ?? null;
      return { value: v, level: v ? levels.indexOf(v.toLowerCase()) : -1 };
    });
    rows.push({ label: f.label, runs, constant: runs.length === 1 });
  }
  if (!samples.some((s) => s.donor_id || characteristic(s, DONOR)) && !(curated && [...design!.comparisons, ...design!.weaker].some((c) => c.donors_test != null))) missing.push("donor");
  return { columns, main: factors[0] ?? null, rows, missing, curated };
}

/**
 * What differs between two sides of a comparison besides the comparison itself: every other row whose values are spread differently
 * across the sides (half of the samples or more would have to move to match), with the count of each value. Values the record does not
 * state are left out of the counts.
 */
export function alsoDiffers(g: StudyGrid, factor: string, test: string[], reference: string[]): { label: string; test: string; reference: string }[] {
  const at = new Map(g.columns.map((c, i) => [c, i]));
  const out: { label: string; test: string; reference: string }[] = [];
  for (const r of g.rows) {
    if (r.constant || r.label.toLowerCase() === factor.toLowerCase()) continue;
    const count = (side: string[]) => {
      const m = new Map<string, number>();
      for (const s of side) {
        const i = at.get(s);
        const v = i === undefined ? null : r.runs.find((x) => i >= x.from && i < x.to)?.value;
        if (v) m.set(v, (m.get(v) ?? 0) + 1);
      }
      return m;
    };
    const [a, b] = [count(test), count(reference)];
    const total = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
    const [na, nb] = [total(a), total(b)];
    if (na < 2 || nb < 2) continue;
    let apart = 0;
    for (const v of new Set([...a.keys(), ...b.keys()])) apart += Math.abs((a.get(v) ?? 0) / na - (b.get(v) ?? 0) / nb) / 2;
    if (apart < 0.5) continue;
    const say = (m: Map<string, number>) => {
      const xs = [...m].sort((x, y) => y[1] - x[1]);
      return xs.slice(0, 4).map(([v, n]) => `${v} (${n})`).join(", ") + (xs.length > 4 ? ` and ${xs.length - 4} more` : "");
    };
    out.push({ label: r.label, test: say(a), reference: say(b) });
  }
  return out;
}

const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The figure's title: what is set against what, and what every sample shares. */
export function gridTitle(g: StudyGrid): string {
  const same = g.rows.filter((r) => r.constant).map((r) => r.label.toLowerCase());
  const tail = same.length ? `${list(same)} the same in every sample` : "";
  if (!g.main) return tail ? sentence(tail) : g.columns.length === 1 ? "One sample" : "The record states no groups";
  const names = g.main.levels.map((l) => l.name);
  const ref = g.main.levels.filter((l) => l.reference);
  const what =
    names.length === 2 ? `${names[1]} against ${names[0]}` : names.length <= 4 ? (ref.length === 1 ? `${list(names.slice(1))} against ${names[0]}` : list(names)) : `${names.length} groups by ${g.main.name.toLowerCase()}`;
  return sentence(tail ? `${what}, with ${tail}` : what);
}
