/**
 * The human developmental stages (HsapDv), in order of development, as the tree the search page shows and as the rule for which of a
 * sample's stage terms to keep. Ids, names and ages are HsapDv's own (checked 2026-12-16): an adult is 15 and over there, and late
 * adult starts at 60. Levels that hold a single child are left out of the tree.
 *
 * An age in a term's name ("45-year-old stage") places it, so no ancestor list is needed and the page can order stages before the
 * atlas has loaded.
 */
const YEAR = 365.25;
const MONTH = YEAR / 12;
/** Days from fertilization to birth, as HsapDv counts them. */
const BIRTH = 266;

export interface LifeStage {
  id: string;
  label: string;
  parent: string | null;
  /** days from birth (negative before it): from, up to */
  from: number;
  to: number;
}

/** The tree's own rows: a stage comes after the one before it in life, and a parent before its stages. */
export const LIFE_STAGES: LifeStage[] = [
  { id: "HsapDv:0000045", label: "prenatal stage", parent: null, from: -BIRTH, to: 0 },
  { id: "HsapDv:0000002", label: "embryonic stage", parent: "HsapDv:0000045", from: -BIRTH, to: 56 - BIRTH },
  { id: "HsapDv:0000037", label: "fetal stage", parent: "HsapDv:0000045", from: 56 - BIRTH, to: 0 },
  { id: "HsapDv:0000264", label: "pediatric stage", parent: null, from: 0, to: 15 * YEAR },
  { id: "HsapDv:0000262", label: "newborn stage (0-28 days)", parent: "HsapDv:0000264", from: 0, to: 28 },
  { id: "HsapDv:0000261", label: "infant stage", parent: "HsapDv:0000264", from: 28, to: YEAR },
  { id: "HsapDv:0000265", label: "child stage (1-4 yo)", parent: "HsapDv:0000264", from: YEAR, to: 5 * YEAR },
  { id: "HsapDv:0000271", label: "juvenile stage (5-14 yo)", parent: "HsapDv:0000264", from: 5 * YEAR, to: 15 * YEAR },
  { id: "HsapDv:0000258", label: "adult stage", parent: null, from: 15 * YEAR, to: Infinity },
  { id: "HsapDv:0000266", label: "young adult stage", parent: "HsapDv:0000258", from: 15 * YEAR, to: 40 * YEAR },
  { id: "HsapDv:0000267", label: "middle aged stage", parent: "HsapDv:0000258", from: 40 * YEAR, to: 60 * YEAR },
  { id: "HsapDv:0000227", label: "late adult stage", parent: "HsapDv:0000258", from: 60 * YEAR, to: Infinity },
  { id: "HsapDv:0000272", label: "60-79 year-old stage", parent: "HsapDv:0000227", from: 60 * YEAR, to: 80 * YEAR },
  { id: "HsapDv:0000095", label: "80 year-old and over stage", parent: "HsapDv:0000227", from: 80 * YEAR, to: Infinity },
];
const BY_ID = new Map(LIFE_STAGES.map((s) => [s.id, s]));

/** The other terms that span several ages: the row each is listed under, and the age it starts at. */
const SPANS: Record<string, [parent: string, from: number]> = {
  // the named stages of the embryo: HsapDv orders them but gives no days, so these are those of the Carnegie stages they begin in
  "HsapDv:0000205": ["HsapDv:0000002", 3 - BIRTH], // morula
  "HsapDv:0000006": ["HsapDv:0000002", 4.5 - BIRTH], // blastula
  "HsapDv:0000010": ["HsapDv:0000002", 13 - BIRTH], // gastrula
  "HsapDv:0000012": ["HsapDv:0000002", 19 - BIRTH], // neurula
  "HsapDv:0000015": ["HsapDv:0000002", 22 - BIRTH], // organogenesis
  "HsapDv:0000260": ["HsapDv:0000264", 0], // nursing stage (0-11 months)
  "HsapDv:0000270": ["HsapDv:0000265", 2 * YEAR], // 2-4 year-old child stage
  "HsapDv:0000226": ["HsapDv:0000258", 15 * YEAR], // prime adult stage (15-59)
  "HsapDv:0000268": ["HsapDv:0000266", 15 * YEAR], // 15-19 year-old
  "HsapDv:0000237": ["HsapDv:0000266", 20 * YEAR], // third decade, and so on
  "HsapDv:0000238": ["HsapDv:0000266", 30 * YEAR],
  "HsapDv:0000239": ["HsapDv:0000267", 40 * YEAR],
  "HsapDv:0000240": ["HsapDv:0000267", 50 * YEAR],
  "HsapDv:0000241": ["HsapDv:0000272", 60 * YEAR],
  "HsapDv:0000242": ["HsapDv:0000272", 70 * YEAR],
  "HsapDv:0000243": ["HsapDv:0000095", 80 * YEAR],
  "HsapDv:0000244": ["HsapDv:0000095", 90 * YEAR],
  "HsapDv:0000245": ["HsapDv:0000095", 100 * YEAR],
  "HsapDv:0000247": ["HsapDv:0000095", 100 * YEAR], // centenarian
  "HsapDv:0000274": ["HsapDv:0000095", 90 * YEAR], // 90 year-old and over stage
};
for (let m = 3; m <= 9; m++) SPANS[`HsapDv:0000${194 + m}`] = ["HsapDv:0000037", [56, 77, 105, 133, 168, 196, 231][m - 3] - BIRTH]; // nth LMP month

/** Days from birth named in a term's label, or null: "45-year-old stage", "3-month-old stage", "18th week post-fertilization stage". */
function labelDays(label: string): number | null {
  const age = /^(\d+)-(year|month)-old\b/i.exec(label);
  if (age) return Number(age[1]) * (age[2].toLowerCase() === "year" ? YEAR : MONTH);
  const week = /^(\d+)(?:st|nd|rd|th) week post-fertilization/i.exec(label);
  if (week) return (Number(week[1]) - 1) * 7 - BIRTH; // the nth week starts after n-1 weeks
  const carnegie = /^Carnegie stage (\d+)/i.exec(label);
  if (carnegie) return (Math.min(Number(carnegie[1]), 23) / 23) * 55 - BIRTH;
  return null;
}

/** Where a stage starts, in days from birth: the order of development. Infinity for a term this module does not know. */
export function stageStart(id: string | null | undefined, label: string): number {
  if (!id?.startsWith("HsapDv:")) return Infinity;
  return BY_ID.get(id)?.from ?? SPANS[id]?.[1] ?? labelDays(label) ?? Infinity;
}

/** The narrowest row of the tree a term belongs to (itself, when it is one); null for a term this module does not know. */
export function stageRow(id: string | null | undefined, label: string): string | null {
  if (!id?.startsWith("HsapDv:")) return null;
  if (BY_ID.has(id)) return id;
  if (SPANS[id]) return SPANS[id][0];
  const d = labelDays(label);
  if (d === null) return null;
  // later rows are narrower than the parents before them; a day's slack keeps 12 months a first birthday
  let at: string | null = null;
  for (const s of LIFE_STAGES) if (d >= s.from - 1e-6 && d < s.to - 1e-6) at = s.id;
  return at;
}

export interface StageGroup {
  id: string;
  label: string;
  /** every value in this row or a row under it, in order of development */
  keys: number[];
  /** index of the row it sits in, in the returned list */
  parent?: number;
}

/** The tree over the stages an atlas holds: rows with nothing under them are left out, and so is a row that would hold only itself. */
export function stageGroups(terms: readonly { key: number; id?: string | null; label: string }[]): StageGroup[] {
  const order = [...terms].sort((a, b) => stageStart(a.id, a.label) - stageStart(b.id, b.label) || a.key - b.key);
  const held = new Map<string, { key: number; id?: string | null }[]>();
  for (const t of order) for (let r = stageRow(t.id, t.label); r; r = BY_ID.get(r)!.parent) held.set(r, [...(held.get(r) ?? []), t]);
  const out: StageGroup[] = [];
  const at = new Map<string, number>();
  for (const s of LIFE_STAGES) {
    const in_ = held.get(s.id) ?? [];
    if (!in_.length || (s.parent && in_.length === 1 && in_[0].id === s.id)) continue;
    at.set(s.id, out.length);
    const parent = s.parent ? at.get(s.parent) : undefined;
    out.push({ id: s.id, label: s.label, keys: in_.map((t) => t.key), ...(parent === undefined ? {} : { parent }) });
  }
  return out;
}

/**
 * A sample's stage terms without the ones that only restate another more broadly. The curation stores a broad stage beside every exact
 * age ("adult stage" with "45-year-old stage"), which counted the sample twice, and "pediatric stage" for anyone under 18, where
 * HsapDv's ends at 15. An exact age wins over every broad stage; of two broad ones the narrower wins.
 */
export function finestStages(ids: readonly string[]): string[] {
  if (ids.length < 2) return [...ids];
  const up = (id: string) => BY_ID.get(id)?.parent ?? SPANS[id]?.[0] ?? null;
  const broad = (id: string) => BY_ID.has(id) || id in SPANS;
  const exact = ids.some((id) => id.startsWith("HsapDv:") && !broad(id));
  if (exact) return ids.filter((id) => !broad(id));
  const above = new Set<string>();
  for (const id of ids) for (let p = up(id); p; p = up(p)) above.add(p);
  return ids.filter((id) => !above.has(id));
}
