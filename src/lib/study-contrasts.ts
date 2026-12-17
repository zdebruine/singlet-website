/**
 * The study page's contrasts, in plain words: the two sides with their samples, donors and cells in the published file, what else
 * differs between them, how strong the design is, and links that open either side or both in the search page. Pure, so the page and
 * the tests share it. Input is the curated design view (functions/_shared/design-view.ts).
 *
 * Order: biological comparisons first (disease, treatment, genotype, time, ...), then descriptive ones (tissue or site, sorted
 * fraction), then technical ones (preparation, technology, batch), which are labeled as such. Within a group: stated by the authors
 * first, then by grade, then by the smaller side.
 */
import type { DesignContrastView, StudyDesignView } from "../../functions/_shared/design-view";

export type ContrastKind = "biological" | "descriptive" | "technical";

/** A factor about how the samples were handled rather than about the biology. */
const TECHNICAL_TYPES = new Set(["prep_tech"]);
const DESCRIPTIVE_TYPES = new Set(["tissue_site", "cell_fraction"]);
const TECHNICAL_NAME = /\b(batch|chemistry|technolog|platform|protocol|kit|sequencer|sequencing run|library (?:prep|kit)|lane|run|section cut|specimen|preparation|dissociation|fixation)/i;

export function contrastKind(c: Pick<DesignContrastView, "factor" | "factor_type">): ContrastKind {
  if (TECHNICAL_TYPES.has(c.factor_type) || TECHNICAL_NAME.test(c.factor)) return "technical";
  if (DESCRIPTIVE_TYPES.has(c.factor_type)) return "descriptive";
  return "biological";
}

export const KIND_TEXT: Record<ContrastKind, string> = {
  biological: "",
  descriptive: "Compares parts of the tissue, not conditions.",
  technical: "Technical: compares how samples were handled or measured, not a biological condition.",
};

/** The grade in words: what a reader can lean on. */
export const STRENGTH: Record<string, { word: string; text: string }> = {
  A: { word: "Strong design", text: "Three or more donors or cultures on each side, an explicit reference, and nothing else changes with the groups." },
  B: { word: "Fair design", text: "Two on a side, or a minor imbalance between the sides." },
  C: { word: "Weak design", text: "One on a side, or something else changes together with the groups." },
  D: { word: "Unresolved", text: "The group assignments are not settled." },
};

/**
 * Why this contrast has its grade, in words that fit it: the grade's own definition says "two per group" for B, which misleads on a
 * 4 vs 4 comparison graded B for another reason. Names what the row shows (the smaller side, curated confounds, not stated by the
 * authors); falls back to the definition when none applies.
 */
export function strengthText(r: Pick<ContrastRowView, "grade" | "stated" | "confounds" | "test" | "reference">): string {
  const def = (STRENGTH[r.grade] ?? STRENGTH.D).text;
  if (r.grade === "A" || r.grade === "D" || !STRENGTH[r.grade]) return def;
  const units = (s: SideView) => s.donors ?? s.nStudy;
  const n = Math.min(units(r.test), units(r.reference));
  const unit = r.test.donors != null && r.reference.donors != null ? "donor" : "sample";
  const why: string[] = [];
  if (n < 3) why.push(`${n} ${unit}${n === 1 ? "" : "s"} on the smaller side`);
  if (r.confounds.length) why.push("something else changes with the groups (below)");
  if (!r.stated) why.push("the authors did not name this comparison");
  if (!why.length) return def;
  const text = why.join("; ");
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

export interface SideView {
  name: string;
  /** samples of this side in the published file */
  gsms: string[];
  /** samples of this side in the study (published or not) */
  nStudy: number;
  donors: number | null;
  /** cells called in the file over the side's samples; null when no sample has a QC summary */
  cells: number | null;
}

export interface ContrastRowView {
  id: string;
  factor: string;
  kind: ContrastKind;
  grade: string;
  stated: boolean;
  test: SideView;
  reference: SideView;
  /** "smoker vs nonsmoker" */
  title: string;
  confounds: string[];
  differs: DesignContrastView["differs"];
  shared: Record<string, string>;
  pairing: string | null;
  evidence: string | null;
  /** search page links: each side as its samples, both as the curated comparison */
  links: { test: string; reference: string; both: string };
}

/** GSMs of a contrast's sides from the design's levels: test is its level, reference its level or every other level of the factor. */
export function contrastSides(design: StudyDesignView, c: DesignContrastView): { test: string[]; reference: string[] } {
  const f = design.factors.find((x) => x.id === c.factor_id);
  if (!f) return { test: [], reference: [] };
  const find = (idOrName: string | null) => (idOrName == null ? null : f.levels.find((l) => l.id === idOrName || l.standard === idOrName || l.label === idOrName) ?? null);
  const t = find(c.test_level) ?? find(c.test);
  if (!t) return { test: [], reference: [] };
  const r = c.reference_level || c.reference ? find(c.reference_level) ?? find(c.reference) : null;
  const refLevels = r ? [r] : c.reference == null ? f.levels.filter((l) => l.id !== t.id) : [];
  const test = new Set(t.gsms);
  const reference = new Set(refLevels.flatMap((l) => l.gsms));
  // a pooled library listed under both sides belongs to neither
  for (const g of [...test]) if (reference.has(g)) (test.delete(g), reference.delete(g));
  return { test: [...test].sort(), reference: [...reference].sort() };
}

const searchSamples = (gsms: string[]) => `/search?${new URLSearchParams({ f: "1", samples: gsms.join("*") })}`;

/**
 * Every listed contrast as a row, ordered for reading. `inFile`: the page's approved samples; `cellsByGsm`: cells called per sample in
 * the file (the page's per-sample QC), when known.
 */
export function contrastRows(design: StudyDesignView, inFile: Set<string>, cellsByGsm?: Record<string, number | null | undefined>): ContrastRowView[] {
  const rows = [...design.comparisons, ...design.weaker].map((c) => {
    const sides = contrastSides(design, c);
    const side = (name: string, all: string[], donors: number | null): SideView => {
      const gsms = all.filter((g) => inFile.has(g));
      let cells: number | null = null;
      if (cellsByGsm) for (const g of gsms) if (cellsByGsm[g] != null) cells = (cells ?? 0) + (cellsByGsm[g] as number);
      return { name, gsms, nStudy: all.length, donors, cells };
    };
    const test = side(c.test, sides.test, c.donors_test);
    const reference = side(c.reference ?? "the rest", sides.reference, c.donors_reference);
    return {
      id: c.id,
      factor: c.factor,
      kind: contrastKind(c),
      grade: c.grade,
      stated: c.stated,
      test,
      reference,
      title: `${test.name} vs ${reference.name}`,
      confounds: c.confounds,
      differs: c.differs,
      shared: c.shared,
      pairing: c.pairing,
      evidence: c.evidence,
      links: { test: searchSamples(test.gsms), reference: searchSamples(reference.gsms), both: `/search?${new URLSearchParams({ contrast: c.id })}` },
    };
  });
  const kindRank: Record<ContrastKind, number> = { biological: 0, descriptive: 1, technical: 2 };
  const gradeRank = (g: string) => "ABCD".indexOf(g) + 1 || 9;
  const smaller = (r: ContrastRowView) => Math.min(r.test.gsms.length, r.reference.gsms.length);
  return rows.sort((a, b) => kindRank[a.kind] - kindRank[b.kind] || Number(b.stated) - Number(a.stated) || gradeRank(a.grade) - gradeRank(b.grade) || smaller(b) - smaller(a));
}

/** The two sides of a curated contrast for the search page's comparison (`/search?contrast=GSE….c1`), or null when it is not in the view. */
export function curatedComparison(design: StudyDesignView, id: string): { groups: { name: string; gsms: string[]; where: unknown }[]; studies: number } | null {
  const c = [...design.comparisons, ...design.weaker].find((x) => x.id === id);
  if (!c) return null;
  const s = contrastSides(design, c);
  return {
    groups: [
      { name: c.test, gsms: s.test, where: { field: "contrast_group", any: [`${id}:test`] } },
      { name: c.reference ?? "the rest", gsms: s.reference, where: { field: "contrast_group", any: [`${id}:reference`] } },
    ],
    studies: 1,
  };
}

/** A curated contrast id, as the design names them: GSE138867.c1. */
export const CURATED_CONTRAST_RE = /^(GSE\d+|[SED]RP\d+)\.c\d+$/;
